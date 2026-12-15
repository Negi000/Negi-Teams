// Versioned Task registration. Parsing authenticates no receipt and starts no
// provider; the Task writer must wait for every V2 participant to be connected.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { parseFinalizedRunBinding, type FinalizedRunBinding } from "./taskModelBinding.ts";
import { parseVaultRunConfig, parseVaultRunSupport, type VaultRunConfig, type VerificationCommand } from "./vaultRunConfig.ts";

export interface VersionedTaskExecutionConfig {
  schema: "negi-task-execution/2";
  runId: string;
  checkout: string;
  vault: string;
  snapshot: string;
  outputDir: string;
  schedulerPath: string;
  adapterLaunch: { adapterId: string; adapterVersion: string; executable: string };
  contextPack: { path: string; sha256: string };
  binding: FinalizedRunBinding;
  verification: VerificationCommand[];
  resources: string[];
  approvedPlan: { proofDirectory: string; requestId: string };
}
const sha = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Task execution object required");
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, expected: string[]) {
  if (Object.keys(value).sort().join() !== [...expected].sort().join()) throw Error("Task execution fields invalid");
}
function absolutePath(value: unknown): string {
  if (typeof value !== "string" || !isAbsolute(value) || value.length > 2048 || /[\0\r\n]/.test(value))
    throw Error("Task execution context path invalid");
  return value;
}
export function parseVersionedTaskExecutionConfig(value: unknown): VersionedTaskExecutionConfig {
  const row = object(value);
  keys(row, ["schema", "runId", "checkout", "vault", "snapshot", "outputDir", "schedulerPath",
    "adapterLaunch", "contextPack", "binding", "verification", "resources", "approvedPlan"]);
  if (row.schema !== "negi-task-execution/2") throw Error("Task execution schema unsupported");
  const launch = object(row.adapterLaunch), context = object(row.contextPack);
  keys(launch, ["adapterId", "adapterVersion", "executable"]); keys(context, ["path", "sha256"]);
  const binding = parseFinalizedRunBinding(row.binding);
  const worker = binding.roles.implementer.profile;
  if (launch.adapterId !== worker.adapterId || launch.adapterVersion !== worker.adapterVersion)
    throw Error("Task execution adapter differs from fixed profile");
  if (!sha(context.sha256) || context.sha256 !== binding.contextSha256)
    throw Error("Task execution context differs from fixed binding");
  if (!Array.isArray(row.verification) || !row.verification.length) throw Error("Task execution fixed verification required");
  for (const command of row.verification) keys(object(command), ["requirement", "program", "args", "timeoutMs"]);
  for (const name of ["checkout", "vault", "snapshot", "outputDir", "schedulerPath"])
    if (typeof row[name] === "string" && /[\0\r\n]/.test(row[name])) throw Error("Task execution path invalid");
  const common = parseVaultRunSupport({ ...row, executable: launch.executable });
  if (new Set(common.verification.map(command => command.requirement)).size !== common.verification.length)
    throw Error("Task execution verification requirement repeated");
  if (common.runId !== binding.runId || !common.approvedPlan)
    throw Error("Task execution run identity or signed plan missing");
  // No astra/sol/luna aliases: historical readers must reject this shape rather
  // than drop its model/profile/account pins and execute a legacy registration.
  return structuredClone({ schema: "negi-task-execution/2", runId: common.runId,
    checkout: common.checkout, vault: common.vault, snapshot: common.snapshot,
    outputDir: common.outputDir, schedulerPath: common.schedulerPath,
    adapterLaunch: { adapterId: worker.adapterId, adapterVersion: worker.adapterVersion, executable: common.executable },
    contextPack: { path: absolutePath(context.path), sha256: context.sha256 }, binding,
    verification: common.verification, resources: common.resources, approvedPlan: common.approvedPlan });
}
/** A discriminator for future V2 participants, not the legacy execution entry. */
export function parseTaskExecutionConfig(value: unknown): VaultRunConfig | VersionedTaskExecutionConfig {
  return object(value).schema === "negi-task-execution/2" ? parseVersionedTaskExecutionConfig(value) : parseVaultRunConfig(value);
}
/** Includes the complete immutable binding and exact snapshot bytes digest.
 * The caller must canonicalize registered paths and authenticate the approval. */
export function taskExecutionConfigSha256(config: VersionedTaskExecutionConfig, snapshotSha256: string): string {
  if (!sha(snapshotSha256)) throw Error("Task execution snapshot hash invalid");
  return createHash("sha256").update(JSON.stringify({ config: parseVersionedTaskExecutionConfig(config), snapshotSha256 })).digest("hex");
}
