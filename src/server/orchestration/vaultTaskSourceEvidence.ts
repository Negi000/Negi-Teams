// Shared declared-source checks only. Callers authenticate the enclosing
// snapshot and supply bounded reads. This does not prove the original mandatory
// inventory, invoke a compiler, or grant Task execution authority.
import { createHash } from "node:crypto";
import type { VaultTaskContract } from "./vaultTaskContract.ts";

export type VaultTaskSource = VaultTaskContract["sourceNotes"][number];
export interface VaultTaskSourceMetadata {
  id: string | null; kind: string | null; version: string | number | null;
  status: string | null; project: string | null;
  sensitivity: string | null; approvalRef: string | null;
}
/** Only the caller's authenticated, supported compiler policy may supply this.
 * Omission preserves the existing live/legacy scalar checks. */
export type VaultTaskSourceInterpreter = (source: VaultTaskSource, bytes: Buffer) => VaultTaskSourceMetadata;

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}
function strings(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50 ||
      !value.every((item) => typeof item === "string" && item.trim().length > 0 && item.length <= 1000)) {
    throw new Error(`Task Contract ${name} invalid`);
  }
  return value as string[];
}
function plainPath(path: string): boolean {
  return path.length > 0 && !path.startsWith("/") && !path.includes("\\") &&
    !path.includes(":") && !path.split("/").some((part) => !part || part === "." || part === "..");
}
function frontmatterField(data: string, key: string): string | null {
  const front = data.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  if (!front) return null;
  const raw = front.match(new RegExp(`^${key}:[ \\t]*(.*?)\\r?$`, "m"))?.[1]?.trim();
  if (raw === undefined) return null;
  // Match the Vault compiler's supported scalar strings, including server-authored notes.
  if (raw.startsWith('"')) {
    try { const value:unknown=JSON.parse(raw);return typeof value==="string"?value:null; } catch { return null; }
  }
  if (raw.startsWith("'")&&raw.endsWith("'")&&raw.length>=2) return raw.slice(1,-1).replaceAll("''","'");
  return raw;
}


/** Declared source hash and metadata only; not a complete Vault parse/export. */
export function vaultTaskSourceNoteEvidence(source:VaultTaskSource,bytes:Buffer,project:string,
  interpret?:VaultTaskSourceInterpreter):VaultTaskSourceMetadata {
  if (createHash("sha256").update(bytes).digest("hex") !== source.sha256) {
    throw new Error(`Task Contract source changed: ${source.id}`);
  }
  const text = bytes.toString("utf8");
  const metadata = interpret ? interpret(source, bytes) : {
    id: frontmatterField(text, "id"), kind: frontmatterField(text, "kind"),
    version: frontmatterField(text, "version"), status: frontmatterField(text, "status"),
    project: frontmatterField(text, "project"), sensitivity: frontmatterField(text, "sensitivity"),
    approvalRef: frontmatterField(text, "approval_ref"),
  };
  if (metadata.id !== source.id || metadata.kind !== source.kind ||
      (metadata.version !== source.version && metadata.version !== String(source.version)) ||
      metadata.status !== "active") {
    throw new Error(`Task Contract source metadata changed: ${source.id}`);
  }
  const sourceProject = metadata.project;
  if (sourceProject !== project && sourceProject !== "global") {
    throw new Error(`Task Contract source project mismatch: ${source.id}`);
  }
  return metadata;
}

export function vaultTaskSourcePath(path:unknown):path is string {return typeof path==="string"&&plainPath(path);}

export async function readVaultTaskSourceEvidence(raw:Buffer,readSource:(source:VaultTaskSource)=>Promise<Buffer>,
  interpret?:VaultTaskSourceInterpreter):Promise<VaultTaskContract> {
  if (raw.length > 2_000_000) throw new Error("Task Contract snapshot too large");
  const data = object(JSON.parse(raw.toString("utf8")));
  const scope = object(data?.scope);
  const limits = object(data?.limits);
  if (data?.schemaVersion !== "negi-task-contract/1" ||
      typeof data.vaultId !== "string" || !data.vaultId ||
      !Number.isSafeInteger(data.version) || (data.version as number) < 1 ||
      typeof data.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(data.sha256) ||
      typeof data.project !== "string" || !data.project ||
      (data.taskClass !== undefined && (typeof data.taskClass !== "string" || !/^[a-z][a-z0-9_.-]{0,79}$/.test(data.taskClass))) ||
      typeof data.objective !== "string" || !data.objective.trim() ||
      typeof data.baseSha !== "string" || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(data.baseSha) ||
      !scope || !limits || !Array.isArray(data.sourceNotes) || data.sourceNotes.length < 1 ||
      !Number.isSafeInteger(limits.maxAttempts) || !Number.isSafeInteger(limits.timeLimitMinutes)) {
    throw new Error("Task Contract snapshot schema mismatch");
  }
  strings(data.acceptance, "acceptance");
  strings(scope.in, "scope.in");
  strings(scope.out, "scope.out");
  const allowed = strings(scope.allowedPaths, "scope.allowedPaths");
  if (!allowed.every(plainPath)) throw new Error("Task Contract allowed path invalid");
  strings(data.invariants, "invariants");
  strings(data.verification, "verification");
  strings(data.escalation, "escalation");
  if ((limits.maxAttempts as number) < 1 || (limits.maxAttempts as number) > 3 ||
      (limits.timeLimitMinutes as number) < 1 || (limits.timeLimitMinutes as number) > 480) {
    throw new Error("Task Contract limits invalid");
  }
  const sources = data.sourceNotes as unknown[];
  const ids = new Set<string>();
  let taskFound = false;
  for (const entry of sources) {
    const source = object(entry);
    if (!source || typeof source.id !== "string" || !source.id ||
        typeof source.kind !== "string" ||
        !Number.isSafeInteger(source.version) ||
        typeof source.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(source.sha256) ||
        typeof source.path !== "string" || !plainPath(source.path) ||
        ids.has(source.id.toLowerCase())) {
      throw new Error("Task Contract source manifest invalid");
    }
    ids.add(source.id.toLowerCase());
    const bytes = await readSource(source as unknown as VaultTaskSource);
    const metadata = vaultTaskSourceNoteEvidence(source as unknown as VaultTaskSource,bytes,data.project as string,interpret);
    if (source.id === data.vaultId) {
      taskFound = source.kind === "Task" && source.version === data.version &&
        source.sha256 === data.sha256 &&
        source.path.startsWith("80_Tasks/") &&
        metadata.sensitivity === "local" && metadata.approvalRef?.startsWith("user:") === true;
    }
  }
  if (!taskFound) throw new Error("Task Contract active approved Task source missing");
  return data as unknown as VaultTaskContract;
}

/** Original Context Pack manifest/required-source coverage checks only.
 * Full body rendering, compiler semantics and historical completeness remain
 * independent checks. */
export function vaultTaskContextManifest(content:string,contract:VaultTaskContract,role:"astra"|"sol"|"luna") {
  const match = content.match(/<!-- manifest: (\{[^\r\n]*\}); estimated_tokens=\d+ -->\r?\n?$/);
  const manifest = match ? object(JSON.parse(match[1])) : null;
  if (manifest?.project !== contract.project || manifest.role !== role ||
      manifest.task_class !== (contract.taskClass ?? null) ||
      typeof manifest.compiler_version !== "string" || !Array.isArray(manifest.sources)) {
    throw new Error(`Context Pack manifest invalid for ${role}`);
  }
  const sources = manifest.sources.map(object);
  for (const required of contract.sourceNotes) {
    if (!sources.some((source) => source?.id === required.id && source.version === required.version &&
        source.sha256 === required.sha256 && source.path === required.path &&
        source.fidelity === "full")) {
      throw new Error(`Context Pack missing full required source: ${required.id}`);
    }
  }
  return manifest!;
}

/** A manifest candidate is a final footer line, not a marker quoted in a note.
 * Parsing/coverage of a present candidate remains a separate required check. */
export function hasVaultTaskContextManifest(content:string){
  return /(?:^|\r?\n)<!-- manifest: (\{[^\r\n]*\}); estimated_tokens=\d+ -->\r?\n?$/.test(content);
}
