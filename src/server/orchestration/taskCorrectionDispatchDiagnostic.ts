// Diagnostic data only. These records never establish a claim, receipt,
// no-turn result, retry permission, or a live dispatch capability.
import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

export interface CorrectionDispatchDiagnosticScope {
  readonly outputDir: string; readonly runId: string; readonly configSha256: string; readonly bindingHash: string;
}
export type CorrectionDispatchStage = "queue_preflight" | "request" | "observe" | "prepared_worktree" |
  "writer_lock" | "admission" | "scheduler_claim" | "claimed";
export type CorrectionDispatchDisposition = "waiting_scheduler" | "preclaim_blocked" | "claim_unknown";
export interface CorrectionDispatchDiagnostic {
  readonly schema: "negi-task-correction-dispatch-diagnostic/1"; readonly diagnosticOnly: true;
  readonly id: string; readonly at: string; readonly runId: string; readonly configSha256: string; readonly bindingHash: string;
  readonly requestId: string; readonly requestSha256: string | null; readonly sourceSha256: string | null; readonly workId: string; readonly claimKey: string;
  readonly disposition: CorrectionDispatchDisposition; readonly stage: CorrectionDispatchStage; readonly reasonCode: string;
  readonly claimInvoked: boolean; readonly providerStarted: boolean | null;
}
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const digest = (value: unknown) => value === null || typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const stages: CorrectionDispatchStage[] = ["queue_preflight", "request", "observe", "prepared_worktree", "writer_lock", "admission", "scheduler_claim", "claimed"];
const dispositions: CorrectionDispatchDisposition[] = ["waiting_scheduler", "preclaim_blocked", "claim_unknown"];
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
const reason = (disposition: CorrectionDispatchDisposition, stage: CorrectionDispatchStage) =>
  disposition === "waiting_scheduler" ? "scheduler-capacity-unavailable" : disposition === "claim_unknown" ? "claim-result-unconfirmed" : `${stage}-unavailable`;
function check(value: unknown): asserts value { if (!value) throw Error("Correction dispatch diagnostic unavailable"); }
function snapshotScope(scope: CorrectionDispatchDiagnosticScope): CorrectionDispatchDiagnosticScope {
  const fixed = { outputDir: scope.outputDir, runId: scope.runId, configSha256: scope.configSha256, bindingHash: scope.bindingHash };
  check(typeof fixed.outputDir === "string" && fixed.outputDir.length <= 4096 && isAbsolute(fixed.outputDir) && !/[\0\r\n]/.test(fixed.outputDir) &&
    typeof fixed.runId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(fixed.runId) &&
    typeof fixed.configSha256 === "string" && /^[a-f0-9]{64}$/.test(fixed.configSha256) && typeof fixed.bindingHash === "string" && /^[a-f0-9]{64}$/.test(fixed.bindingHash));
  return Object.freeze(fixed);
}

export function createCorrectionDispatchDiagnostic(scope: CorrectionDispatchDiagnosticScope, requestId: string,
  value: Pick<CorrectionDispatchDiagnostic, "disposition" | "stage" | "claimInvoked" | "providerStarted"> &
    Partial<Pick<CorrectionDispatchDiagnostic, "requestSha256" | "sourceSha256">>): CorrectionDispatchDiagnostic {
  scope = snapshotScope(scope);
  value = structuredClone(value);
  check(uuid(requestId) && stages.includes(value.stage) && dispositions.includes(value.disposition));
  check(digest(value.requestSha256 ?? null) && digest(value.sourceSha256 ?? null) && typeof value.claimInvoked === "boolean" &&
    (value.providerStarted === null || typeof value.providerStarted === "boolean"));
  return Object.freeze({ schema: "negi-task-correction-dispatch-diagnostic/1", diagnosticOnly: true, id: randomUUID(), at: new Date().toISOString(),
    runId: scope.runId, configSha256: scope.configSha256, bindingHash: scope.bindingHash, requestId,
    requestSha256: value.requestSha256 ?? null, sourceSha256: value.sourceSha256 ?? null,
    workId: `correction-${requestId}`, claimKey: `model-correction:${requestId}:claim`,
    disposition: value.disposition, stage: value.stage, reasonCode: reason(value.disposition, value.stage),
    claimInvoked: value.claimInvoked, providerStarted: value.providerStarted });
}
async function directory(path: string) {
  const stat = await lstat(path);
  check(stat.isDirectory() && !stat.isSymbolicLink() && normalized(await realpath(path)) === normalized(path));
}
async function directories(scope: CorrectionDispatchDiagnosticScope, requestId: string, create = false) {
  check(uuid(requestId));
  const catalog = join(scope.outputDir, "model-corrections"), root = join(catalog, requestId), diagnostics = join(root, "dispatch-diagnostics");
  for (const path of [scope.outputDir, catalog, root]) await directory(path);
  if (create) { try { await mkdir(diagnostics); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; } }
  await directory(diagnostics); return diagnostics;
}
async function readFile(path: string): Promise<unknown> {
  const before = await lstat(path); check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1 && before.size <= 4_000);
  const file = await open(path, "r");
  try {
    const first = await file.stat(); check(first.dev === before.dev && first.ino === before.ino && first.nlink === 1 && first.size <= 4_000);
    const buffer = Buffer.alloc(4_001); let length = 0;
    while (length < buffer.length) { const part = await file.read(buffer, length, buffer.length - length, length); if (!part.bytesRead) break; length += part.bytesRead; }
    const last = await file.stat(), published = await lstat(path);
    check(length <= 4_000 && first.size === length && first.size === last.size && first.mtimeMs === last.mtimeMs &&
      published.dev === first.dev && published.ino === first.ino && published.nlink === 1 && last.nlink === 1 &&
      !published.isSymbolicLink() && published.size === last.size && published.mtimeMs === last.mtimeMs);
    return JSON.parse(buffer.subarray(0, length).toString("utf8"));
  } finally { await file.close(); }
}
function parsed(raw: unknown, scope: CorrectionDispatchDiagnosticScope, requestId: string, id: string): CorrectionDispatchDiagnostic {
  check(raw && typeof raw === "object" && !Array.isArray(raw));
  const value = raw as CorrectionDispatchDiagnostic;
  const fields = ["schema", "diagnosticOnly", "id", "at", "runId", "configSha256", "bindingHash", "requestId", "requestSha256", "sourceSha256", "workId", "claimKey", "disposition", "stage", "reasonCode", "claimInvoked", "providerStarted"];
  check(Object.keys(value).sort().join() === fields.sort().join() && value.schema === "negi-task-correction-dispatch-diagnostic/1" && value.diagnosticOnly === true &&
    uuid(value.id) && value.id === id && value.requestId === requestId && value.runId === scope.runId && value.configSha256 === scope.configSha256 && value.bindingHash === scope.bindingHash &&
    value.workId === `correction-${requestId}` && value.claimKey === `model-correction:${requestId}:claim` && digest(value.requestSha256) && digest(value.sourceSha256) &&
    dispositions.includes(value.disposition) && stages.includes(value.stage) && value.reasonCode === reason(value.disposition, value.stage) &&
    typeof value.claimInvoked === "boolean" && (value.providerStarted === null || typeof value.providerStarted === "boolean") &&
    typeof value.at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.at) && Number.isFinite(Date.parse(value.at)));
  return Object.freeze({ ...value });
}
/** Untrusted bounded hints for display only; damaged diagnostics cannot change canonical execution state. */
export async function readCorrectionDispatchDiagnostic(scope: CorrectionDispatchDiagnosticScope, requestId?: string): Promise<CorrectionDispatchDiagnostic | null> {
  try {
    scope = snapshotScope(scope);
    const catalog = join(scope.outputDir, "model-corrections"); await directory(scope.outputDir); await directory(catalog);
    const requests = requestId ? [requestId] : (await readdir(catalog)).filter(uuid); check(requests.length <= 100);
    let latest: CorrectionDispatchDiagnostic | null = null;
    for (const request of requests) {
      let path: string; try { path = await directories(scope, request); } catch { continue; }
      const names = await readdir(path); check(names.length <= 100);
      for (const name of names) {
        if (!name.endsWith(".json") || !uuid(name.slice(0, -5))) continue;
        try {
          const value = parsed(await readFile(join(path, name)), scope, request, name.slice(0, -5));
          if (!latest || value.at > latest.at || value.at === latest.at && value.id > latest.id) latest = value;
        } catch { /* Invalid diagnostic data is never authority. */ }
      }
      await directories(scope, request);
    }
    return latest;
  } catch { return null; }
}
export async function persistCorrectionDispatchDiagnostic(scope: CorrectionDispatchDiagnosticScope, value: CorrectionDispatchDiagnostic): Promise<CorrectionDispatchDiagnostic> {
  // Snapshot all caller-owned data before the first await. No field or path is
  // subsequently read from a mutable input, including after deduplication.
  scope = snapshotScope(scope);
  const snapshot = structuredClone(value);
  value = parsed(snapshot, scope, snapshot.requestId, snapshot.id);
  const path = await directories(scope, value.requestId, true), prior = await readCorrectionDispatchDiagnostic(scope, value.requestId);
  const semantic = ({ id: _id, at: _at, ...data }: CorrectionDispatchDiagnostic) => JSON.stringify(data);
  if (prior && semantic(prior) === semantic(value)) return prior;
  check((await readdir(path)).length < 100);
  const bytes = JSON.stringify(value) + "\n"; check(Buffer.byteLength(bytes) <= 4_000);
  const file = await open(join(path, `${value.id}.json`), "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  await directories(scope, value.requestId);
  check(JSON.stringify(parsed(await readFile(join(path, `${value.id}.json`)), scope, value.requestId, value.id)) === JSON.stringify(value));
  return value;
}
export function correctionDispatchDiagnosticNote(value: CorrectionDispatchDiagnostic): string {
  if (value.disposition === "waiting_scheduler") return "修正の実行枠を待っています。空き容量の変更後に再確認します。";
  if (value.disposition === "claim_unknown") return "実行枠の取得結果を確定できません。記録の照合が必要です。自動再送を保留しています。";
  if (value.stage === "prepared_worktree") return "開始前の作業フォルダー照合で停止しました。保存状態を確認してから再開してください。";
  if (value.stage === "request" || value.stage === "observe") return "開始前の修正要求の照合で停止しました。保存済みの要求と承認を確認してください。";
  return "開始前の実行条件の照合で停止しました。設定と保存状態を確認してから再開してください。";
}
