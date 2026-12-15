// Trusted, versioned interpretation of authenticated archive bytes. Never
// executes retained Python or opens an original source/reference path.
import { createHash } from "node:crypto";
import { win32, posix } from "node:path";
import type { ArchivedTaskCompilerInventory } from "./archivedTaskCompiler.ts";
import type { TaskDependencyInventory, TaskDependencyRow } from "./taskDependencyInventory.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import type { VaultTaskContract } from "./vaultTaskContract.ts";
import { parseVaultNoteBytes, renderVaultContextPack, pythonStrip, pythonCasefold, pythonLexicalCompare,
  UnsupportedVaultNoteError, type ParsedVaultNote } from "./vaultNoteBytes.ts";

// These source identities describe the reviewed native policy, not files to
// execute. An unknown saved implementation/runtime remains readable and held.
export const ARCHIVED_NOTE_POLICY = Object.freeze({
  id: "negi-archive-note-contract-context/1",
  vaultSha256: "de16eb362d0ea6cd4e4f7f63344e4e91a1182554cfd591f5fe5d0042218c5e26",
  contractSha256: "61ddf50df0c88428dcac400e7aeb78140abe60ba87400206664b5c4ec07c3073",
  compilerVersion: "phase2-3",
});
export const ARCHIVED_NOTE_BUDGET=Object.freeze({maxNotes:128,maxBytes:16_000_000,
  maxInventoryRows:32,maxInventoryBytes:8_000_000,maxRenderAttempts:32});
export interface ArchivedNoteBytes { id: string; path: string; sha256: string; bytes: Buffer }
export interface ArchivedNoteSemanticsInput {
  compiler: ArchivedTaskCompilerInventory | null;
  source: VaultTaskContract;
  context: Buffer;
  taskClass: string;
  notes: ReadonlyArray<ArchivedNoteBytes>;
  inventory: TaskDependencyInventory | null;
}
const hash = (raw: Buffer | string) => createHash("sha256").update(raw).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const key = (row: Pick<ArchivedNoteBytes, "id" | "path" | "sha256">) => JSON.stringify([row.id, row.path, row.sha256]);
function check(value: unknown, reason: string): asserts value {
  if (!value) throw Error("Archived Task note semantics: " + reason);
}
export function supportsArchivedTaskNotePolicy(compiler: ArchivedTaskCompilerInventory | null) {
  return compiler?.runtime.implementation === "cpython" && compiler.runtime.cacheTag === "cpython-312" &&
    /^3\.12\./.test(compiler.runtime.version) &&
    compiler.files.some(row => row.name === "negi_vault.py" && row.sha256 === ARCHIVED_NOTE_POLICY.vaultSha256) &&
    compiler.files.some(row => row.name === "negi_task_contract.py" && row.sha256 === ARCHIVED_NOTE_POLICY.contractSha256);
}

// JSON.parse first establishes JSON syntax. Scan decoded top-level keys so an
// escaped duplicate cannot disappear before the native unique_pairs check.
function uniqueTaskJson(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  check(parsed !== null && typeof parsed === "object" && !Array.isArray(parsed), "Task JSON is not an object");
  const keys = new Set<string>(); let depth = 0, expectingKey = false, currentField = "";
  for (let at = 0; at < raw.length; at++) {
    const char = raw[at];
    if (char === '"') {
      const start = at++;
      while (at < raw.length) { if (raw[at] === "\\") at += 2; else if (raw[at] === '"') break; else at++; }
      if (depth === 1 && expectingKey) {
        const field: string = JSON.parse(raw.slice(start, at + 1));
        check(!keys.has(field), "duplicate Task JSON key"); keys.add(field); expectingKey = false; currentField = field;
      }
    } else if (char === "{" || char === "[") { depth++; if (depth === 1) expectingKey = true; }
    else if (char === "}" || char === "]") depth--;
    else if (char === "," && depth === 1) expectingKey = true;
    else if (char === ":" && depth === 1 && ["max_attempts", "time_limit_minutes"].includes(currentField)) {
      const numeric = /^[ \t\r\n]*(-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/.exec(raw.slice(at + 1))?.[1];
      check(!numeric || !/[.eE]/.test(numeric), "Task limit must be a native JSON integer");
    }
  }
  return parsed as Record<string, unknown>;
}
function taskStrings(value: unknown, name: string): string[] {
  check(Array.isArray(value) && value.length > 0 && value.length <= 50 && value.every(item =>
    typeof item === "string" && pythonStrip(item) && [...item].length <= 1000) && new Set(value).size === value.length,
  `Task ${name} list invalid`);
  return value as string[];
}
function taskSnapshot(task: ParsedVaultNote, source: VaultTaskContract) {
  const p = task.properties;
  check(p.kind === "Task" && p.status === "active" && p.project === source.project && p.sensitivity === "local" &&
    task.path.split("/")[0] === "80_Tasks" && typeof p.approval_ref === "string" && p.approval_ref.startsWith("user:"),
  "active approved local Task missing");
  // Explicit LF line boundaries match Python's multiline grammar; JavaScript
  // multiline anchors also treat bare CR/U+2028 as boundaries, which Python does not.
  const blocks = [...task.body.matchAll(/(?:^|\n)```negi-task-contract[ \t]*\r?\n([\s\S]*?)(?:^|\n)```[ \t]*\r?(?=\n|$)/g)];
  check(blocks.length === 1, "Task contract block count differs");
  const data = uniqueTaskJson(blocks[0]![1]!);
  check(Object.keys(data).sort().join() === "acceptance,allowed_paths,base_sha,escalation,in_scope,invariants,max_attempts,objective,out_of_scope,time_limit_minutes,verification",
    "Task contract fields differ");
  check(typeof data.objective === "string" && pythonStrip(data.objective) && [...data.objective].length <= 2000 &&
    typeof data.base_sha === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(data.base_sha), "Task objective or base SHA invalid");
  for (const name of ["in_scope", "out_of_scope", "invariants", "acceptance", "verification", "escalation"]) taskStrings(data[name], name);
  const paths = taskStrings(data.allowed_paths, "allowed_paths");
  check(paths.every(path => !path.startsWith("/") && !/[\\:*?\[\]{}]/.test(path) &&
    !path.split("/").some(part => !part || part === "." || part === "..")), "Task allowed paths invalid");
  check(Number.isInteger(data.max_attempts) && Number(data.max_attempts) >= 1 && Number(data.max_attempts) <= 3 &&
    Number.isInteger(data.time_limit_minutes) && Number(data.time_limit_minutes) >= 1 && Number(data.time_limit_minutes) <= 480,
    "Task limits invalid");
  return { schemaVersion: "negi-task-contract/1", vaultId: task.id, version: task.version,
    sha256: task.sha256, project: source.project, objective: data.objective, acceptance: data.acceptance,
    baseSha: data.base_sha.toLowerCase(), scope: { in: data.in_scope, out: data.out_of_scope, allowedPaths: paths },
    invariants: data.invariants, verification: data.verification, escalation: data.escalation,
    limits: { maxAttempts: data.max_attempts, timeLimitMinutes: data.time_limit_minutes }, sourceNotes: source.sourceNotes,
    ...(p.task_class ? { taskClass: p.task_class } : {}) };
}
function compareRow(note: ParsedVaultNote, row: TaskDependencyRow) {
  const p = note.properties;
  const metadata = { id: note.id, kind: p.kind, version: note.version, path: note.path, sha256: note.sha256,
    project: p.project, scope: p.scope, status: p.status, sensitivity: p.sensitivity, required: p.required ?? false,
    dependsOn: [...new Set((p.depends_on as string[]).map(pythonCasefold))].sort(pythonLexicalCompare), taskClasses: p.task_classes,
    sourceVersions: p.source_versions, sourceRefs: p.source_refs, approvalRef: p.approval_ref ?? null, taskClass: p.task_class ?? null };
  const { eligible: _eligible, lessonApplies: _applies, ...original } = row;
  check(same(metadata, original), `parsed inventory metadata differs: ${row.id}`);
}

/** The caller supplies original human-authenticated inputs, byte-authenticated
 * retained compiler inventory and mapped note bytes from one archive session.
 * Selected rendering and available universe grammar are independent evidence;
 * Knowledge authority, original local-reference targets and the full compiler/
 * planner/ledger remain separate. This result grants no operation capability. */
export function archivedTaskNoteSemantics(input: ArchivedNoteSemanticsInput) {
  try { return knownNoteSemantics(input); }
  catch (error) {
    if (!(error instanceof UnsupportedVaultNoteError)) throw error;
    return Object.freeze({ status: "held_native_note_representation" as const, policy: ARCHIVED_NOTE_POLICY.id,
      reason: error.message, inventoryStatus: "held" as const, missingOriginalRows: Object.freeze([] as string[]),
      localReferences: Object.freeze([] as string[]) });
  }
}
function knownNoteSemantics(input: ArchivedNoteSemanticsInput) {
  if (!supportsArchivedTaskNotePolicy(input.compiler)) return Object.freeze({ status: "held_unknown_note_policy" as const,
    policy: null, inventoryStatus: "held" as const, missingOriginalRows: Object.freeze([] as string[]),
    localReferences: Object.freeze([] as string[]) });
  const budgetHold=(reason:string)=>Object.freeze({status:"held_note_proof_budget" as const,policy:ARCHIVED_NOTE_POLICY.id,
    reason,inventoryStatus:"held" as const,missingOriginalRows:Object.freeze([] as string[]),localReferences:Object.freeze([] as string[])});
  if(input.notes.length>ARCHIVED_NOTE_BUDGET.maxNotes||input.notes.reduce((sum,row)=>sum+row.bytes.length,0)>ARCHIVED_NOTE_BUDGET.maxBytes)
    return budgetHold("original note proof exceeds notes/bytes budget");
  const parsed = new Map<string, ParsedVaultNote>();
  for (const row of input.notes) {
    check(hash(row.bytes) === row.sha256, `original note digest differs: ${row.id}`);
    const note = parseVaultNoteBytes(row.bytes, row.path);
    check(note.id === row.id && note.sha256 === row.sha256, "original note identity differs");
    const previous = parsed.get(key(row));
    check(!previous || same(previous.properties, note.properties) && previous.body === note.body, "duplicate original note differs");
    parsed.set(key(row), note);
  }
  const task = parsed.get(key({ id: input.source.vaultId, path: input.source.sourceNotes.find(row => row.id === input.source.vaultId)!.path,
    sha256: input.source.sha256 }));
  check(task && same(taskSnapshot(task, input.source), input.source), "raw Task export differs from original source");
  const text = input.context.toString("utf8"); check(Buffer.from(text).equals(input.context), "context is not UTF-8");
  const footer = /<!-- manifest: (\{[^\r\n]*\}); estimated_tokens=\d+ -->\r?\n?$/.exec(text);
  check(footer, "original context footer missing");
  const manifest = JSON.parse(footer[1]!);
  check(manifest.compiler_version === ARCHIVED_NOTE_POLICY.compilerVersion && manifest.project === input.source.project &&
    manifest.role === "sol" && manifest.query === input.source.objective && manifest.task_class === input.taskClass &&
    Array.isArray(manifest.sources), "original context rendering policy differs");
  const selected = manifest.sources.map((row: Record<string, unknown>) => {
    const note = parsed.get(key(row as unknown as ArchivedNoteBytes));
    check(note && row.id === note.id && row.kind === note.properties.kind && row.version === note.version, "selected original note missing");
    return note;
  });
  check(new Set(selected.map((note: ParsedVaultNote) => note.id.toLowerCase())).size === selected.length, "context duplicate source");
  for (const row of input.source.sourceNotes) {
    const note = parsed.get(key(row)); check(note && note.properties.kind === row.kind && note.version === row.version, "declared original note missing");
  }
  // Native build_pack can promote dependencies of optional candidates into
  // its full mandatory prefix. Conditional Lessons render fully even in the
  // remaining suffix. Reconstruct the recorded rendering without inventing a
  // candidate ranking/Knowledge decision; those remain compiler semantics.
  const required = new Set(input.source.sourceNotes.map(row => row.id.toLowerCase()));
  let rendered = false,attempts=0;
  for (let count = 0; count <= selected.length; count++) {
    const prefix = selected.slice(0, count) as ParsedVaultNote[];
    if (manifest.sources.slice(0, count).some((row: Record<string, unknown>) => row.fidelity !== "full")) break;
    if ([...required].some(id => !prefix.some(note => note.id.toLowerCase() === id))) continue;
    if(++attempts>ARCHIVED_NOTE_BUDGET.maxRenderAttempts)return budgetHold("original context prefix proof exceeds rendering budget");
    const candidate = renderVaultContextPack(selected, prefix.map(note => note.id), {
      project: input.source.project, role: "sol", query: input.source.objective, taskClass: input.taskClass });
    if (Buffer.from(candidate, "utf8").equals(input.context)) { rendered = true; break; }
  }
  check(rendered, "original context body rendering differs");
  const missing = new Set<string>();
  if (input.inventory) for (const row of [...input.inventory.currentRows, ...input.inventory.effectiveRows]) {
    const note = parsed.get(key(row)); if (note) compareRow(note, row); else missing.add(key(row));
  }
  const localReferences = [...new Set([...parsed.values()].flatMap(note => (note.properties.source_refs as string[])
    .filter(ref => win32.isAbsolute(ref.split("#", 1)[0]!) || posix.isAbsolute(ref.split("#", 1)[0]!))))].sort();
  return Object.freeze({ status: "authenticated_note_contract_context" as const, policy: ARCHIVED_NOTE_POLICY.id,
    contextSha256: hash(input.context), parsedNotes: parsed.size,
    selectionStatus: "recorded_manifest_only" as const,
    inventoryStatus: input.inventory && missing.size === 0 ? "authenticated_raw_metadata" as const : "held" as const,
    missingOriginalRows: Object.freeze([...missing].sort()), localReferences: Object.freeze(localReferences) });
}
