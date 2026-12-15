import { createHash } from "node:crypto";
import { isAbsolute, win32 } from "node:path";
import { isDeepStrictEqual } from "node:util";

/** Source consistency only. This proof does not authenticate its producer. */
export interface ProviderMetadataSnapshot {
  version: 1;
  threadId: string;
  rolloutId: string;
  selectedPath: string;
  archived: boolean;
  rootsRevision: string;
  rowMetadataRevision: string;
  selectionGeneration: string;
  historyRevision: string | null;
  modelProvider: string;
  model: string | null;
  reasoningEffort: string | null;
  cwd: string;
  nameOverride: string | null;
}

const keys = ["version", "threadId", "rolloutId", "selectedPath", "archived", "rootsRevision",
  "rowMetadataRevision", "selectionGeneration", "historyRevision", "modelProvider", "model",
  "reasoningEffort", "cwd", "nameOverride"].sort();
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const token = (value: unknown): value is string => typeof value === "string" &&
  value.length > 0 && value.length <= 200 && !/[\x00-\x1f]/.test(value);
const path = (value: unknown): value is string => typeof value === "string" && value.length > 0 &&
  value.length <= 32_768 && !/[\x00-\x1f]/.test(value) &&
  (process.platform === "win32" ? win32.isAbsolute(value) : isAbsolute(value));
const nullableToken = (value: unknown) => value === null || token(value);
const rolloutIdentity = (selectedPath: string, rolloutId: string): boolean => {
  const leaf = selectedPath.replace(/\\/g, "/").split("/").at(-1) ?? "";
  const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
  const match = new RegExp(`^rollout-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-(?:${uuid}_)?(${uuid})\\.jsonl(?:\\.zst)?$`).exec(leaf);
  return match?.[1] === rolloutId;
};

export function metadataPathIdentity(value: string): string {
  if (process.platform !== "win32") return value.replace(/\/$/, "");
  // Native canonical paths can use the extended prefix while App Server's cwd
  // uses an ordinary drive/UNC path. Compare the same host filesystem identity.
  let result = value.replace(/\\/g, "/");
  if (result.startsWith("//?/UNC/")) result = "//" + result.slice(8);
  else if (result.startsWith("//?/")) result = result.slice(4);
  return result.replace(/\/$/, "").toLowerCase();
}

export function parseMetadataSnapshot(raw: unknown, threadId: string, history: boolean): ProviderMetadataSnapshot {
  const value = typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? raw as Record<string, unknown> : null;
  if (!value || !isDeepStrictEqual(Object.keys(value).sort(), keys) || value.version !== 1 ||
      !token(value.threadId) || value.threadId !== threadId || !token(value.rolloutId) ||
      !path(value.selectedPath) || typeof value.archived !== "boolean" ||
      !sha(value.rootsRevision) || !sha(value.rowMetadataRevision) || !sha(value.selectionGeneration) ||
      (history ? !sha(value.historyRevision) : value.historyRevision !== null) ||
      !token(value.modelProvider) || !(value.model === null || typeof value.model === "string" &&
        value.model.length <= 200 && !/[\x00-\x1f]/.test(value.model)) || !nullableToken(value.reasoningEffort) ||
      !path(value.cwd) || !(value.nameOverride === null || typeof value.nameOverride === "string" &&
        value.nameOverride.length <= 65_536 && !value.nameOverride.includes("\0"))) {
    throw new Error("Provider metadata snapshot proof missing or invalid; reconciliation remains required");
  }
  const rowDigest = createHash("sha256").update("negi-metadata-row-v1\0").update(JSON.stringify([
    value.modelProvider, value.model, value.reasoningEffort, value.cwd, value.nameOverride,
  ])).digest("hex");
  if (rowDigest !== value.rowMetadataRevision)
    throw new Error("Provider metadata snapshot row digest differs; reconciliation remains required");
  if (!rolloutIdentity(value.selectedPath as string, value.rolloutId as string))
    throw new Error("Provider metadata snapshot physical rollout identity differs; reconciliation remains required");
  // Copy known primitives; never retain a mutable response object as evidence.
  return Object.fromEntries(keys.map(key => [key, value[key]])) as unknown as ProviderMetadataSnapshot;
}

export function assertSnapshotMetadata(proof: ProviderMetadataSnapshot, raw: unknown): void {
  const thread = typeof raw === "object" && raw !== null ? raw as Record<string, unknown> : null;
  if (!thread || thread.id !== proof.threadId || thread.modelProvider !== proof.modelProvider ||
      thread.model !== proof.model || thread.reasoningEffort !== proof.reasoningEffort ||
      thread.name !== proof.nameOverride || typeof thread.cwd !== "string" ||
      metadataPathIdentity(thread.cwd) !== metadataPathIdentity(proof.cwd) ||
      typeof thread.path !== "string" || metadataPathIdentity(thread.path) !== metadataPathIdentity(proof.selectedPath))
    throw new Error("Provider thread metadata differs from its snapshot proof; reconciliation remains required");
}

/** One RPC chain must retain both the opening source cohort and full history. */
export class MetadataSnapshotChain {
  private base: ProviderMetadataSnapshot | null = null;
  private historyRevision: string | null = null;

  accept(proof: ProviderMetadataSnapshot): void {
    const base = { ...proof, historyRevision: null };
    if (this.base && !isDeepStrictEqual(this.base, base))
      throw new Error("Provider metadata snapshot generation changed during inspection; reconciliation remains required");
    this.base ??= base;
    if (proof.historyRevision !== null) {
      if (this.historyRevision !== null && this.historyRevision !== proof.historyRevision)
        throw new Error("Provider metadata history revision changed during inspection; reconciliation remains required");
      this.historyRevision = proof.historyRevision;
    }
  }

  get snapshot(): ProviderMetadataSnapshot | null {
    return this.base ? { ...this.base, historyRevision: this.historyRevision } : null;
  }
}
