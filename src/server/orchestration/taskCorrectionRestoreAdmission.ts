import { lstat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { captureVersionedTaskRevisionSource, type VersionedTaskRevisionSourceOptions } from "./versionedTaskRevisionSource.ts";
import { captureTaskCorrectionTarget, taskApplicationGitPins } from "./versionedTaskApplication.ts";
import { readCorrectionBeforeBlob } from "./versionedTaskCorrectionSnapshot.ts";
import { readVersionedReviewFile } from "./versionedTaskReview.ts";
import { readCorrectionRestoreOperation } from "./taskCorrectionRestoreStore.ts";
import { correctionRestorePhaseId } from "./taskCorrectionRestoreReceipt.ts";
import { versionedTaskCorrectionRestoreWork, versionedTaskScheduledWork } from "./scheduler.ts";

const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(v: unknown, why: string): asserts v { if (!v) throw Error("Correction restore admission: " + why); }

/** After the native writer releases, Git may refresh index stat caches for
 * recreated files. Accept only those 24 stat bytes per v2/v3 entry for paths
 * whose full raw original is independently checked below. Paths,
 * modes, object IDs, stages, flags, sizes, extensions and every other Git pin
 * must remain exact. Unsupported changed formats and invalid checksums fail. */
export function correctionRestoreGitPinsMatch(current: Array<{ path: string; bytes: string | null }>,
  pinned: Array<{ path: string; bytes: string | null }>, gitDirectory: string, restoredPaths: ReadonlySet<string>) {
  if (same(current, pinned)) return true;
  if (current.length !== pinned.length) return false;
  const refreshedIndex = (a: Buffer, b: Buffer) => {
    const digest = (bytes: Buffer) => createHash("sha1").update(bytes.subarray(0, -20)).digest();
    if (a.length !== b.length || a.length < 32 || !a.subarray(0, 12).equals(b.subarray(0, 12)) ||
      a.subarray(0, 4).toString("ascii") !== "DIRC" || ![2, 3].includes(a.readUInt32BE(4)) ||
      !digest(a).equals(a.subarray(-20)) || !digest(b).equals(b.subarray(-20))) return false;
    const count = a.readUInt32BE(8), end = a.length - 20;
    if (count > 100_000) return false;
    let offset = 12;
    for (let i = 0; i < count; i++) {
      if (offset + 62 > end) return false;
      const flags = a.readUInt16BE(offset + 60), extended = Boolean(flags & 0x4000);
      if (extended && a.readUInt32BE(4) !== 3) return false;
      const nameStart = offset + 62 + (extended ? 2 : 0), nul = a.indexOf(0, nameStart);
      if (nul < nameStart || nul >= end || (flags & 0xfff) !== 0xfff && nul - nameStart !== (flags & 0xfff)) return false;
      const next = offset + Math.ceil((nul + 1 - offset) / 8) * 8;
      if (next > end || !a.subarray(offset + 24, next).equals(b.subarray(offset + 24, next))) return false;
      if (!a.subarray(offset, offset + 24).equals(b.subarray(offset, offset + 24))) {
        const name = a.subarray(nameStart, nul), path = name.toString("utf8");
        if (!Buffer.from(path).equals(name) || !restoredPaths.has(path)) return false;
      }
      offset = next;
    }
    return a.subarray(offset, end).equals(b.subarray(offset, end));
  };
  return current.every((row, i) => row.path === pinned[i].path && (row.bytes === pinned[i].bytes ||
    row.path === join(gitDirectory, "index") && row.bytes !== null && pinned[i].bytes !== null &&
    refreshedIndex(Buffer.from(row.bytes, "base64"), Buffer.from(pinned[i].bytes!, "base64"))));
}

/** Called inside binding admission and the Review source gate. A historical
 * restored receipt alone never authorizes a new model writer in today's checkout. */
export async function requireRestoredCorrectionSource(options: VersionedTaskRevisionSourceOptions, requestId: string,
  current?: Awaited<ReturnType<typeof captureVersionedTaskRevisionSource>>) {
  const { runner } = options, { config, configSha256, proofs } = runner;
  const schedule = (await runner.scheduler.read()).state;
  const entries = schedule?.entries.filter(row => "purpose" in row.work && row.work.purpose === "correction_restore" && row.work.parentId === config.runId) ?? [];
  check(!entries.some(row => ["queued", "running", "needs_reconciliation"].includes(row.status)), "a restore operation remains unresolved");
  let restored: Awaited<ReturnType<typeof readCorrectionRestoreOperation>> | null = null;
  for (const entry of entries.slice().reverse()) {
    const operationId = entry.work.id.slice("correction-restore-".length);
    const intent = await proofs.readTaskCorrectionRestoreReceiptById(correctionRestorePhaseId(operationId, "intent"));
    if (intent?.receipt.requestId !== requestId) continue;
    const expected = versionedTaskCorrectionRestoreWork(versionedTaskScheduledWork(config, configSha256), operationId);
    check(same(entry.work, expected), "restore scheduler identity differs");
    const saved = await readCorrectionRestoreOperation(proofs, { runId: config.runId, configSha256,
      bindingHash: config.binding.hash, requestId, operationId });
    if (saved.status !== "released" || saved.outcome !== "restored") continue;
    check(entry.status === "verified" && entry.evidenceRef === saved.releasedRef, "restore has not released its shared writer");
    restored = saved; break;
  }
  check(restored?.bundle, "authenticated restoration and native release are required");
  const { bundle } = restored, source = current ?? await captureVersionedTaskRevisionSource(options, false);
  check(canonicalTaskBindingHash(source.result) === bundle.plan.originalResultSha256 &&
    canonicalTaskBindingHash(source.previousResult) === bundle.plan.originalResultSha256 &&
    source.source.revision === bundle.plan.source.revision && source.source.fromRevisionRef === bundle.plan.source.fromRevisionRef &&
    source.source.fromArtifactRef === bundle.plan.source.fromArtifactRef && source.source.fromEvidenceRef === bundle.plan.source.fromEvidenceRef &&
    source.source.taskSha256 === bundle.plan.source.taskSha256, "current Task or restored Git result changed");
  const paths = [...new Set([...bundle.snapshot.files.map(row => row.path), ...bundle.input.files.map(row => row.path)])];
  const target = await captureTaskCorrectionTarget(config.checkout, source.result);
  check(target.repository === bundle.plan.target.repository && target.gitDirectory === bundle.plan.target.gitDirectory &&
    target.commonDirectory === bundle.plan.target.commonDirectory && target.identitySha256 === bundle.plan.target.identitySha256 &&
    target.head === bundle.plan.target.head && target.ref === bundle.plan.target.ref &&
    correctionRestoreGitPinsMatch(await taskApplicationGitPins(target), bundle.input.gitPins, target.gitDirectory, new Set(paths)), "restored checkout or Git pins changed");
  const ctx = { config, configSha256, title: options.title, contract: runner.contract };
  for (const path of paths) {
    const original = bundle.snapshot.files.find(row => row.path === path);
    const expected = original ? await readCorrectionBeforeBlob(ctx, requestId, original) : null;
    let actual: Buffer | null;
    try { actual = await readVersionedReviewFile(join(config.checkout, path), 10_000_000); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; actual = null; }
    check(actual === null ? expected === null : expected !== null && actual.equals(expected), "restored raw files changed");
    if (actual === null) {
      // A directory or other object at an absent path is also a conflicting change.
      try { await lstat(join(config.checkout, path)); throw Error("Correction restore admission: absent path became an object"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
  }
  return restored;
}
