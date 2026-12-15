// Private undo preparation. Ready is a point-in-time observation; a later
// authenticated undo needs a separate confirmation and new mutation guards.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { lstat } from "node:fs/promises";
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readReleasedApplication } from "./taskApplicationStore.ts";
import { applicationPathSafe, taskApplicationGitPins } from "./versionedTaskApplication.ts";
import { captureVersionedGitResult, versionedGitReadEnvironment, VERSIONED_GIT_READ_OPTIONS } from "./versionedTaskReview.ts";
import { withTaskApplicationInspection, TASK_APPLICATION_INSPECTION_HELPER_SHA256, TASK_APPLICATION_INSPECTION_SCHEMA,
  type TaskApplicationInspection } from "./taskApplicationInspectionNative.ts";
import { TASK_APPLICATION_NATIVE_HELPER_SHA256, TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256 } from "./taskApplicationNative.ts";

export interface TaskApplicationUndoPreview {
  schema: "negi-task-application-undo-preview/1";
  runId: string; operationId: string;
  status: "ready" | "unavailable" | "held";
  note: string; canRollback: false;
  previewSha256: string | null;
  resultRef: string | null;
  plan: { files: Array<{ path: string; action: "remove_added_file" | "restore_original_object" | "restore_original_bytes" }>;
    /** Historical evidence does not identify which parents this writer created. */
    removeDirectories: false } | null;
}
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const normalized = (path: string) => resolve(path).toLowerCase();
function check(v: unknown, why: string): asserts v { if (!v) throw Error("Task application undo preview: " + why); }
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Compare complete live target ancestor chains to the signed terminal chains.
 * Fresh before/after equality alone cannot authorize a replaced ancestor. */
export function assertApplicationInspectionParents(postimage: { files: Array<{ path: string; parents: Array<{ path: string; dev: string; ino: string }> }> },
  inspection: TaskApplicationInspection) {
  const live = new Map<string, TaskApplicationInspection["parents"][number]>();
  for (const parent of inspection.parents) {
    const key = normalized(parent.path); check(!live.has(key), "duplicate inspected ancestor"); live.set(key, parent);
  }
  for (const file of postimage.files) {
    let path = dirname(join(inspection.state.repository, file.path));
    const expected = [];
    for (;;) {
      const parent = live.get(normalized(path)); check(parent && parent.path === path, "inspected ancestor missing or aliased"); expected.push(parent);
      if (normalized(path) === normalized(inspection.state.repository)) break;
      const next = dirname(path); check(next !== path, "ancestor outside target"); path = next;
    }
    check(same(expected, file.parents), "ancestor differs from signed terminal state");
  }
  return live;
}
function registration(repository: string) {
  const git = (args: string[]) => execFileSync("git", [...VERSIONED_GIT_READ_OPTIONS, ...args], { cwd: repository,
    env: versionedGitReadEnvironment(), windowsHide: true, encoding: "utf8", timeout: 20_000, maxBuffer: 1_000_000 }).trim();
  let ref: string | null;
  try { ref = git(["symbolic-ref", "-q", "HEAD"]); }
  catch (error) {
    const failed = error as { status?: number; signal?: string; stderr?: Buffer | string };
    if (failed.status !== 1 || failed.signal || String(failed.stderr ?? "").trim()) throw error;
    ref = null;
  }
  check(ref === null || ref.startsWith("refs/") && applicationPathSafe(ref), "branch unavailable");
  return { repository: resolve(git(["rev-parse", "--show-toplevel"])), gitDirectory: resolve(git(["rev-parse", "--path-format=absolute", "--git-dir"])),
    commonDirectory: resolve(git(["rev-parse", "--path-format=absolute", "--git-common-dir"])), head: git(["rev-parse", "HEAD"]), ref };
}
/** Fixed Git/registration reader usable while the native undo owns its guard.
 * It cannot create another inspection session or grant mutation authority. */
export async function assertApplicationUndoHostState(history: Awaited<ReturnType<typeof readReleasedApplication>>, side: "applied" | "restored") {
  const { intent } = history, target = intent.manifest.target;
  const currentRegistration = registration(target.repository);
  check(same(currentRegistration, { repository: target.repository, gitDirectory: target.gitDirectory, commonDirectory: target.commonDirectory,
    head: target.head, ref: target.ref }), "Git registration or HEAD changed");
  check(same(await taskApplicationGitPins(target), intent.gitPins), "Git pins differ from signed intent");
  const identities = [];
  for (const path of [target.repository, target.gitDirectory, target.commonDirectory]) {
    const stat = await lstat(path, { bigint: true }); check(stat.isDirectory() && !stat.isSymbolicLink(), "registered directory unsafe");
    identities.push({ path, dev: String(stat.dev), ino: String(stat.ino) });
  }
  const marker = intent.gitPins.find(pin => pin.path === join(target.repository, ".git"));
  check(canonicalTaskBindingHash({ identities, marker: marker?.bytes === undefined || marker.bytes === null ? null : hash(Buffer.from(marker.bytes, "base64")) }) === target.identitySha256,
    "registered directory identity changed");
  const current = await captureVersionedGitResult(target.repository);
  const expected = side === "applied" ? intent.manifest.files.map(file => ({ path: file.path, sha256: file.after?.sha256 ?? null })) : [];
  check(current.baseSha === target.head && same(current.files.map(({ path, sha256 }) => ({ path, sha256 })), expected), "target contains foreign changes");
  return { registration: currentRegistration, result: current };
}
/** No writes, repairs, verification reruns or provider turns occur here. */
export async function captureApplicationUndoPreview(proofs: HumanReviewProofStore, runId: string, operationId: string): Promise<TaskApplicationUndoPreview> {
  const held: TaskApplicationUndoPreview = { schema: "negi-task-application-undo-preview/1", runId, operationId, status: "held",
    note: "保存済みの反映結果と現在の内容を照合できません。編集と退避内容を保持しています。", canRollback: false,
    previewSha256: null, resultRef: null, plan: null };
  try {
    const history = await readReleasedApplication(proofs, runId, operationId);
    const { intent, terminalObjectState } = history;
    if (history.result.data.outcome !== "applied" || terminalObjectState === null) return { ...held, status: "unavailable",
      note: "この記録には、反映後のundoに必要な元objectの証拠がありません。" };
    const { manifest } = intent, target = manifest.target;
    const expectedRegistration = { repository: target.repository, gitDirectory: target.gitDirectory, commonDirectory: target.commonDirectory,
      head: target.head, ref: target.ref };
    const beforeRegistration = registration(target.repository);
    check(same(beforeRegistration, expectedRegistration), "Git registration or HEAD changed");
    check(same(await taskApplicationGitPins(target), intent.gitPins), "Git pins differ from signed intent");
    const before = await captureVersionedGitResult(target.repository);
    const expectedFiles = manifest.files.map(file => ({ path: file.path, sha256: file.after?.sha256 ?? null }));
    check(before.baseSha === target.head && same(before.files.map(({ path, sha256 }) => ({ path, sha256 })), expectedFiles), "target contains foreign changes");
    return await withTaskApplicationInspection({ manifest, stateRoot: intent.root, state: terminalObjectState, gitPins: intent.gitPins }, async inspection => {
      const live = assertApplicationInspectionParents(history.postimage, inspection);
      const identities = [target.repository, target.gitDirectory, target.commonDirectory].map(path => {
        const identity = live.get(normalized(path)); check(identity && identity.path === path, "registered directory missing"); return identity;
      });
      const marker = intent.gitPins.find(pin => pin.path === join(target.repository, ".git"));
      check(canonicalTaskBindingHash({ identities, marker: marker?.bytes === undefined || marker.bytes === null ? null : hash(Buffer.from(marker.bytes, "base64")) }) === target.identitySha256,
        "registered directory identity changed");
      check(same(registration(target.repository), beforeRegistration) && same(await taskApplicationGitPins(target), intent.gitPins) &&
        same(await captureVersionedGitResult(target.repository), before), "target changed during inspection");
      // Persisted parents prove where a file lived, not which directories the
      // writer created. A future undo preserves every parent directory.
      const plan: NonNullable<TaskApplicationUndoPreview["plan"]> = { files: manifest.files.map(file => ({ path: file.path,
        action: file.operation === "add" ? "remove_added_file" : file.operation === "delete" ? "restore_original_object" : "restore_original_bytes" })), removeDirectories: false };
      const previewSha256 = canonicalTaskBindingHash({ schema: held.schema, runId, operationId, outcome: history.result.data.outcome,
        intentRef: intent.evidenceRef, resultRef: history.signed.evidenceRef, releasedRef: history.released.evidenceRef,
        inspector: { schema: TASK_APPLICATION_INSPECTION_SCHEMA, helperSha256: TASK_APPLICATION_INSPECTION_HELPER_SHA256,
          applicationSha256: TASK_APPLICATION_NATIVE_HELPER_SHA256, ownerSha256: TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256 },
        inspection, gitPins: intent.gitPins, registration: beforeRegistration, result: before, plan });
      return { ...held, status: "ready" as const, note: "現在の反映内容と退避した元objectを照合しました。戻す操作はまだ利用できません。",
        previewSha256, resultRef: history.signed.evidenceRef, plan };
    });
  } catch { return held; }
}
