import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { verifyConfiguredCheckout } from "./checkoutVerification.ts";
import { TaskExecutionOwner } from "./taskExecutionOwner.ts";
import type { Task3ExecutionAuthority } from "./task3ExecutionAuthority.ts";
import { claimPreparedTask3Worktree, readTask3PreparedWorktreeDelta, releasePreparedTask3WorktreeClaim,
  Task3WorktreeAuthority } from "./task3WorktreeAuthority.ts";
import { completeTask3CheckoutPreview, task3CheckoutPreviewMissing } from "./task3CheckoutPreview.ts";
import { Task3WorkflowJournal, type Task3WorkflowView } from "./task3WorkflowJournal.ts";
import { takeTask3ClosedStatusConfig } from "./task3StepScheduling.ts";
import { workflowCheck as check } from "./task3Workflow.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { task3ReviewText, type Task3WorktreeDelta } from "./task3WorktreeGit.ts";
import type { TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";
import { captureTask3Application, type captureTaskApplication, type TaskApplicationCaptureInput } from "./versionedTaskApplication.ts";
import { captureVersionedGitResult } from "./versionedTaskReview.ts";

interface CheckoutReview {
  schema: "negi-task3-checkout-review/1";
  configSha256: string;
  outcome: "passed" | "failed";
  delta: Task3WorktreeDelta[];
  preview: { path: string; before: string | null; after: string | null }[];
}
const MAX_RESULT_BYTES = 256_000;
const rawHash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
async function checkout(authority: Task3ExecutionAuthority, id: string, expectedConfigSha256?: string, opened?: Task3WorkflowJournal, status?: Task3WorkflowView) {
  const closed = status && takeTask3ClosedStatusConfig(authority, id, status);
  const config = closed ?? (await authority.readRegistration(id)).config;
  if (expectedConfigSha256 !== undefined) check(config.configSha256 === expectedConfigSha256, "Task3 review registration changed");
  const root = join(authority.root, "runs", id, "workflow");
  if (opened) check(resolve(opened.root) === resolve(root), "Task3 checkout journal path differs");
  const journal = opened ?? await Task3WorkflowJournal.open(root, config, false);
  return { config, journal };
}

export function decodeTask3CheckoutEvidence(config: TypedTaskExecutionConfig, resultBytes: Buffer, verificationBytes: Buffer, deltaSha256: string) {
  const result = JSON.parse(resultBytes.toString("utf8")) as CheckoutReview;
  const verification = JSON.parse(verificationBytes.toString("utf8"));
  check(result.schema === "negi-task3-checkout-review/1" && result.configSha256 === config.configSha256 && hash(result.delta) === deltaSha256 &&
    verification.runId === config.runId && verification.baseSha === config.assignment.baseSha &&
    json(result.preview.map(file => file.path)) === json(result.delta.map(file => file.path)) &&
    (result.outcome === "passed" || result.outcome === "failed") &&
    (result.outcome === "passed") === verification.mechanicalChecksPassed &&
    json(result.delta.map(file => file.path)) === json([...verification.changedPaths].sort()), "fixed verification differs from the reviewed checkout");
  return { result, verification };
}

async function readEvidence(config: TypedTaskExecutionConfig, resultRef: string, verificationRef: string, deltaSha256: string) {
  const result = await readTaskArtifactRef(config.outputDir, resultRef, MAX_RESULT_BYTES);
  const verification = await readTaskArtifactRef(config.outputDir, verificationRef, 128_000);
  return decodeTask3CheckoutEvidence(config, result, verification, deltaSha256);
}

async function completeReview(authority: Task3ExecutionAuthority, id: string, config: TypedTaskExecutionConfig,
  result: CheckoutReview, deltaSha256: string) {
  if (!task3CheckoutPreviewMissing(result.delta, result.preview)) return result;
  const worktrees = new Task3WorktreeAuthority(authority);
  let captured: Awaited<ReturnType<Task3WorktreeAuthority["readClaimedDelta"]>> = null;
  let completed = result;
  try {
    captured = await worktrees.readClaimedDelta(id);
    check(captured, "original worktree unavailable for text review");
    check(captured.source.config.configSha256 === config.configSha256 && hash(captured.delta) === deltaSha256,
      "worktree changed since verification");
    const preview = await completeTask3CheckoutPreview(captured.source.repository, config.checkout, result.delta, result.preview);
    check(hash((await readTask3PreparedWorktreeDelta(captured.prepared, captured.claim)).delta) === deltaSha256,
      "worktree changed during text review");
    completed = { ...result, preview };
  } catch {
    // Historical metadata remains readable when a live checkout no longer
    // matches. Missing text continues to prevent acceptance.
    completed = result;
  } finally {
    if (captured) releasePreparedTask3WorktreeClaim(captured.claim);
    try { await worktrees.close(); } catch { completed = result; }
  }
  return completed;
}

export async function readTask3CheckoutReview(authority: Task3ExecutionAuthority, id: string, configSha256: string, opened?: Task3WorkflowJournal, status?: Task3WorkflowView, expandText = true) {
  const { config, journal } = await checkout(authority, id, configSha256, opened, status);
  const identity = { runId: config.runId, configSha256: config.configSha256, bindingHash: config.assignment.hash };
  const saved = await journal?.readCheckoutEvidence(configSha256);
  if (!saved) return { identity, review: null };
  if (saved.phase !== "recorded") return { identity, review: { phase: "attention" as const } };
  const decoded = decodeTask3CheckoutEvidence(config, saved.resultBytes, saved.verificationBytes, saved.intent.deltaSha256);
  const result = expandText ? await completeReview(authority, id, config, decoded.result, saved.intent.deltaSha256) : decoded.result;
  const verification = decoded.verification;
  const files = result.delta.map((file, index) => ({
    path: file.path, beforeExists: Boolean(file.before), afterExists: Boolean(file.after),
    before: result.preview[index]?.before ?? null, after: result.preview[index]?.after ?? null,
  }));
  return { identity, review: {
    phase: saved.acceptanceId ? "accepted" as const : result.outcome === "passed" ? "review" as const : "verification-failed" as const,
    reviewSha256: saved.resultRef.slice(-64), files,
    record: { projectId: config.assignment.projectId, baseCommit: config.assignment.baseSha, verificationSha256: saved.verificationRef.slice(-64),
      outcome: result.outcome, verifiedAt: saved.verifiedAt, acceptedAt: saved.acceptedAt },
    checks: (verification.checks as Array<{ requirement: string; passed: boolean }>)
      .map(check => ({ requirement: check.requirement, passed: check.passed })),
    canAccept: !saved.acceptanceId && result.outcome === "passed" &&
      files.every(file => (!file.beforeExists || file.before !== null) && (!file.afterExists || file.after !== null)),
  } };
}

/** Exact stored Task3 evidence for the local independent review adapter. */
export async function readTask3ReviewEvidence(authority: Task3ExecutionAuthority, id: string, configSha256?: string, reviewSha256?: string,
  expandText = true) {
  const { config, journal } = await checkout(authority, id, configSha256);
  const saved = await journal?.readCheckoutEvidence(config.configSha256);
  check(saved?.phase === "recorded" && (reviewSha256 === undefined || saved.resultRef.endsWith("#sha256=" + reviewSha256)),
    "original Task3 review revision is unavailable");
  const decoded = decodeTask3CheckoutEvidence(config, saved.resultBytes, saved.verificationBytes, saved.intent.deltaSha256);
  const result = expandText ? await completeReview(authority, id, config, decoded.result, saved.intent.deltaSha256) : decoded.result,
    verification = decoded.verification;
  check(typeof verification.baseMatches === "boolean" && Array.isArray(verification.checks) &&
    verification.checks.every((item: { requirement?: unknown; passed?: unknown }) => item &&
      typeof item.requirement === "string" && typeof item.passed === "boolean"), "invalid original Task3 verification evidence");
  return { taskId: id, projectId: config.assignment.projectId, configSha256: config.configSha256, reviewSha256: saved.resultRef.slice(-64), verificationSha256: saved.verificationRef.slice(-64),
    baseCommit: config.assignment.baseSha, headCommit: verification.baseMatches ? config.assignment.baseSha : null,
    worktreeChangesRecorded: result.delta.length > 0, fixedVerification: result.outcome,
    checks: (verification.checks as { requirement: string; passed: boolean }[]).map(({ requirement, passed }) => ({ requirement, passed })),
    files: result.delta.map((file, index) => {
      const { before, after } = result.preview[index]!;
      if (before !== null) {
        const blob = file.before?.oid, bytes = Buffer.from(before);
        check(blob && createHash(blob.length === 64 ? "sha256" : "sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex") === blob,
          "original Task3 baseline text differs from its Git blob");
      }
      if (after !== null) check(file.after?.sha256 === rawHash(Buffer.from(after)), "original Task3 result text differs from its SHA-256");
      return { path: file.path, beforeOid: file.before?.oid ?? null, afterOid: file.after?.oid ?? null,
        afterSha256: file.after?.sha256 ?? null, before, after };
    }) };
}

export async function readTask3FollowUp(authority: Task3ExecutionAuthority, taskId: string, reviewSha256: string) {
  const evidence = await readTask3ReviewEvidence(authority, taskId, undefined, reviewSha256, false);
  const paths = evidence.files.filter(file => Buffer.byteLength(file.path) <= 256).slice(0, 8).map(file => JSON.stringify(file.path));
  const prefix = ["Task3の後続作業を計画してください。元のTaskは変更せず、現時点の作業ツリーと今回の指示を基準にしてください。",
    `元のTask3: ${taskId}`, `元のレビュー SHA-256: ${evidence.reviewSha256}`, `元の設定 SHA-256: ${evidence.configSha256}`,
    `元の基準コミット: ${evidence.baseCommit}`, `元の固定検証: ${evidence.fixedVerification === "passed" ? "合格" : "不合格"}`,
    `元の変更ファイル: ${evidence.files.length}件（先頭最大8件を参考に表示）`, ...paths,
    "元の差分が反映済みとは仮定しないでください。上のファイル名は参考情報で、今回の権限や対象範囲を決めるものではありません。",
    "", "今回の修正指示:", ""].join("\n");
  return { taskId, reviewSha256: evidence.reviewSha256, projectId: evidence.projectId, prefix };
}

export async function acceptTask3CheckoutReview(authority: Task3ExecutionAuthority, worktrees: Task3WorktreeAuthority, id: string,
  expectedConfig: string, expectedHash: string, assertWritable: () => void) {
  check(worktrees.belongsTo(authority), "original Task3 worktree authority required");
  const initial = await worktrees.readClaimedDelta(id);
  check(initial, "original worktree unavailable for review");
  const { prepared, claim, source, delta } = initial;
  try {
    const config = source.config;
    check(config.configSha256 === expectedConfig, "Task3 review registration changed");
    const journal = await Task3WorkflowJournal.open(join(authority.root, "runs", id, "workflow"), config, false);
    check(journal, "signed Task3 verification unavailable");
    return await journal.acceptCheckoutResult(expectedHash, async ({ resultBytes, verificationBytes, intent }) => {
      check(hash(delta) === intent.deltaSha256, "worktree changed since verification");
      const { result } = decodeTask3CheckoutEvidence(config, resultBytes, verificationBytes, intent.deltaSha256);
      const preview = await completeTask3CheckoutPreview(source.repository, config.checkout, result.delta, result.preview);
      check(result.outcome === "passed" && result.delta.every((file, index) =>
        (!file.before || typeof preview[index]?.before === "string") &&
        (!file.after || typeof preview[index]?.after === "string")), "verified text review required for acceptance");
      check(hash((await readTask3PreparedWorktreeDelta(prepared, claim)).delta) === intent.deltaSha256,
        "worktree changed during text review");
      assertWritable();
      return preview;
    });
  } finally { releasePreparedTask3WorktreeClaim(claim); }
}

type AcceptedCheckout = {
  config: TypedTaskExecutionConfig;
  commands: Awaited<ReturnType<typeof readTask3PreparedWorktreeDelta>>["source"]["verification"];
  recapture: () => ReturnType<typeof captureTaskApplication>;
  assertSource: () => Promise<void>;
};

/** Hold the accepted checkout claim throughout capture and native application. */
export async function withTask3CheckoutApplication<T>(authority: Task3ExecutionAuthority, worktrees: Task3WorktreeAuthority, id: string,
  operation: (accepted: AcceptedCheckout) => Promise<T>) {
  check(worktrees.belongsTo(authority), "original Task3 worktree authority required");
  const initial = await worktrees.readClaimedDelta(id);
  check(initial, "original worktree unavailable for application");
  const { prepared, claim, source, delta } = initial;
  try {
    // The claimed delta has already verified its original signed registration on entry and exit.
    const config = source.config;
    const journal = await Task3WorkflowJournal.open(join(authority.root, "runs", id, "workflow"), config, false);
    const saved = await journal?.readCheckoutResult();
    check(journal && saved?.phase === "recorded" && saved.acceptanceId, "accepted Task3 checkout unavailable");
    check(hash(delta) === saved.intent.deltaSha256, "accepted worktree changed");
    const result = await captureVersionedGitResult(config.checkout);
    const postimages = delta.map(file => ({ path: file.path, sha256: file.after?.sha256 ?? null }));
    check(result.baseSha === config.assignment.baseSha && json(result.files.map(({ path, sha256 }) => ({ path, sha256 }))) === json(postimages),
      "application files differ from accepted worktree");
    const input: TaskApplicationCaptureInput = { repository: source.repository, checkout: config.checkout, result,
      identity: { runId: config.runId, configSha256: config.configSha256, bindingHash: config.assignment.hash, resultRevision: 0,
        resultRef: saved.resultRef, reviewId: "task3-checkout:" + id, artifactSha256: saved.resultRef.slice(-64),
        acceptanceRef: "user:http-review:" + saved.acceptanceId } };
    const assertAcceptance = async () => {
      check(json(await journal.readCheckoutResult()) === json(saved), "signed Task3 acceptance changed");
    };
    const assertSource = async () => {
      await assertAcceptance();
      check(hash((await readTask3PreparedWorktreeDelta(prepared, claim)).delta) === saved.intent.deltaSha256, "accepted worktree changed");
    };
    return await operation({ config, commands: source.verification, assertSource, recapture: async () => {
      // Capture closes with a fresh claimed delta, including for linked Git worktrees.
      const capture = await captureTask3Application(input, prepared, claim, saved.intent.deltaSha256);
      await assertAcceptance();
      return capture;
    } });
  } finally { releasePreparedTask3WorktreeClaim(claim); }
}

/** Verify the existing approved checkout only after every original step settled. */
export async function verifyTask3Checkout(authority: Task3ExecutionAuthority, worktrees: Task3WorktreeAuthority,
  id: string, signal?: AbortSignal) {
  check(!signal?.aborted, "checkout verification stopped");
  const { config, journal } = await checkout(authority, id);
  check(journal && (await journal.status()).phase === "awaiting-verification", "original workflow is not ready for checkout verification");
  const prepared = await worktrees.read(id);
  check(prepared, "original worktree unavailable for verification");
  const claim = claimPreparedTask3Worktree(prepared);
  let owner: TaskExecutionOwner | undefined;
  try {
    const { source, delta } = await readTask3PreparedWorktreeDelta(prepared, claim);
    const deltaSha256 = hash(delta);
    check(source.config.configSha256 === config.configSha256 && !signal?.aborted, "verification scope changed");
    const outputName = await journal.beginCheckoutVerification(deltaSha256);
    // Keep the Windows supervisor path compact under the original signed run.
    if (process.platform === "win32") {
      const original = outputName === "verification.json";
      owner = await TaskExecutionOwner.acquire(join(config.outputDir, original ? "verify" : "v1"), config.runId,
        config.configSha256, config.runId + (original ? ":verification" : ":verification-r1"));
    }
    const result = await verifyConfiguredCheckout({ runId: config.runId, checkout: config.checkout, outputDir: config.outputDir,
      baseSha: config.assignment.baseSha, allowedPaths: source.source.scope.allowedPaths,
      requiredVerification: source.source.verification, commands: source.verification, processOwner: owner }, signal, outputName);
    await owner?.finish();
    owner = undefined;
    check(hash((await readTask3PreparedWorktreeDelta(prepared, claim)).delta) === deltaSha256, "worktree changed during fixed verification");
    const preview: CheckoutReview["preview"] = [];
    let remaining = 60_000;
    for (const file of delta) {
      const text = remaining > 0 ? await task3ReviewText(source.repository, config.checkout, file, Math.min(16_000, remaining >> 1)) :
        { before: null, after: null };
      remaining -= Buffer.byteLength(text.before ?? "") + Buffer.byteLength(text.after ?? "");
      preview.push({ path: file.path, ...text });
    }
    const artifact: CheckoutReview = { schema: "negi-task3-checkout-review/1", configSha256: config.configSha256, outcome: result.outcome, delta, preview };
    const bytes = Buffer.from(json(artifact)), path = join(config.outputDir, "checkout-review.json");
    check(bytes.length <= MAX_RESULT_BYTES, "checkout review exceeds size limit");
    const reference = path + "#sha256=" + rawHash(bytes);
    const handle = await open(path, "wx", 0o600);
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    await readEvidence(config, reference, result.evidenceRef, deltaSha256);
    await journal.finishCheckoutVerification(deltaSha256, reference, result.evidenceRef);
    return result;
  } catch (error) {
    await owner?.hold();
    throw error;
  } finally {
    releasePreparedTask3WorktreeClaim(claim);
  }
}
