// Original-attempt terminal publication only. It never calls a provider, runs a
// check, admits a new attempt, or changes the original model binding.
import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import { join } from "node:path";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { inspectVersionedTaskExecutionOwner, type VersionedExecutionRole, type VersionedTaskExecutionIdentity } from "./taskExecutionOwner.ts";
import { inspectVersionedTaskOwnerExitEvidence } from "./versionedTaskOwnerExitEvidence.ts";
import { openVersionedTaskLedger, type VersionedTaskRunnerOptions } from "./versionedTaskRunner.ts";
import { versionedTaskScheduledWork, versionedTaskSchedulerEvent } from "./scheduler.ts";
import { nativeOwnerBytes, publishNativeTaskOwner, type NativeOwnerSource, type NativeOwnerRecord } from "./taskOwnerLifecycle.ts";

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Original Task recovery held: " + message); }
const metadata = (record: NativeOwnerRecord) => ({ leaf: record.leaf, identity: record.identity, sha256: record.sha256 });
type SourceMetadata = { rootIdentity: NativeOwnerSource["rootIdentity"]; records: ReturnType<typeof metadata>[]; jobs: ReturnType<typeof metadata>[] };
const sourceMetadata = (source: NativeOwnerSource): SourceMetadata => ({ rootIdentity: source.rootIdentity,
  records: source.records.map(metadata), jobs: source.jobs.map(metadata).sort((a, b) => a.leaf.localeCompare(b.leaf)) });
interface FinishPlan {
  schema: "negi-task-owner-finish-plan/1"; identity: VersionedTaskExecutionIdentity;
  requestedSourceSha256: string; nativeSourceSha256: string; source: SourceMetadata;
  terminalSha256: string; finishedText: string;
}
function validateFinishedText(text: string, ownerId: string) {
  check(typeof text === "string" && Buffer.byteLength(text) <= 32_000, "finished text exceeds bound");
  const value = JSON.parse(text);
  check(value && Object.keys(value).sort().join() === "at,ownerId" && value.ownerId === ownerId &&
    typeof value.at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.at) &&
    value.at.slice(0, 4) !== "0000" &&
    Number.isFinite(Date.parse(value.at)) && new Date(value.at).toISOString() === value.at &&
    JSON.stringify({ ownerId, at: value.at }) + "\n" === text, "finished text is not canonical UTC");
}
function validatePlan(plan: FinishPlan, identity: VersionedTaskExecutionIdentity, digest: string, terminalSha256: string) {
  check(plan && Object.keys(plan).sort().join() === "finishedText,identity,nativeSourceSha256,requestedSourceSha256,schema,source,terminalSha256" &&
    plan.schema === "negi-task-owner-finish-plan/1" && same(plan.identity, identity) && plan.requestedSourceSha256 === digest &&
    plan.terminalSha256 === terminalSha256 && typeof plan.nativeSourceSha256 === "string" && /^[a-f0-9]{64}$/.test(plan.nativeSourceSha256), "prepared plan differs");
}
export interface OriginalTaskOwnerRecoveryInspection {
  schema: "negi-task-owner-recovery/1"; runId: string; configSha256: string;
  ownerStatus: "held" | "ended" | "finished"; reason: string; sourceSha256: string | null;
  outcome: "verified" | "failed"; evidenceRef: string; requiredRoles: VersionedExecutionRole[];
}
async function capture(path: string, limit = 2_000_000) {
  const before = await lstat(path, { bigint: true });
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size <= BigInt(limit) &&
    await realpath(path) === path, "source file identity");
  const file = await open(path, "r");
  const matches = (value: typeof before) => before.dev === value.dev && before.ino === value.ino && before.size === value.size &&
    before.mtimeNs === value.mtimeNs && before.ctimeNs === value.ctimeNs && value.nlink === 1n;
  try {
    check(matches(await file.stat({ bigint: true })), "source replaced");
    const bytes = await file.readFile();
    check(bytes.length <= limit && matches(await file.stat({ bigint: true })) && matches(await lstat(path, { bigint: true })), "source changed");
    return bytes;
  } finally { await file.close(); }
}
async function dossier(options: VersionedTaskRunnerOptions, bytes?: Buffer) {
  const config = options.config, ledger = await openVersionedTaskLedger(options);
  const raw = bytes ?? await capture(join(config.outputDir, "run.jsonl"));
  const saved = await ledger.readCompleteBytes(raw), state = saved.state, attempt = state?.attempts.at(-1);
  check(state && attempt && state.attempts.length === 1 && !state.resultRevisions?.length && state.acceptedBy === null &&
    state.runId === config.runId && state.configSha256 === options.configSha256 && state.binding.hash === config.binding.hash,
    "one original unaccepted attempt required");
  const work = versionedTaskScheduledWork(config, options.configSha256), entry = (await options.scheduler.read()).state?.entries.find(row => row.work.id === work.id);
  check(entry && same(entry.work, work) && entry.claimKey && ["running", "needs_reconciliation", "verified", "failed"].includes(entry.status),
    "original scheduler claim required");
  const identity: VersionedTaskExecutionIdentity = { runId: config.runId, configSha256: options.configSha256,
    bindingHash: config.binding.hash, claimKey: entry.claimKey, attemptId: attempt.id, intentId: attempt.dispatch.intentId };
  let outcome: "verified" | "failed", evidenceRef: string, terminalAt: string;
  const requiredRoles: VersionedExecutionRole[] = ["implementer"];
  if (attempt.state === "completed") {
    check(state.status === "ready_for_review" || state.status === "blocked", "terminal verification state required");
    check(state.verification && ["passed", "failed"].includes(state.verification.outcome) && attempt.providerReceipts.completion,
      "signed fixed verification required");
    outcome = state.verification.outcome === "passed" ? "verified" : "failed";
    check(state.status === (outcome === "verified" ? "ready_for_review" : "blocked"), "verification state differs");
    evidenceRef = state.verification.evidenceRef;
    const receipt = await options.proofs.readTaskExecutionReceipt(evidenceRef);
    terminalAt = receipt.at;
    check(receipt.action === "verification" && typeof receipt.data.evidenceRef === "string", "verification receipt required");
    const artifact = JSON.parse((await readTaskArtifactRef(config.outputDir, receipt.data.evidenceRef)).toString("utf8"));
    const commands = [...config.verification, { requirement: "git diff --check", program: "git", args: ["diff", "--check"], timeoutMs: 30_000 }];
    check(artifact && artifact.runId === config.runId && artifact.baseSha === config.binding.baseSha &&
      same(artifact.requiredVerification, options.contract.verification) && artifact.stoppedDuringVerification === false &&
      artifact.mechanicalChecksPassed === (outcome === "verified") && artifact.humanAcceptance === null &&
      same(artifact.processOwnership, { directory: config.outputDir, scope: "Windows Job membership; external brokers are not contained" }) &&
      Array.isArray(artifact.checks) && artifact.checks.length === commands.length, "original check artifact required");
    for (const [index, command] of commands.entries()) {
      const row = artifact.checks[index];
      check(row && Object.keys(row).sort().join() === "args,outputSha256,passed,program,requirement,stderrSha256" &&
        row.program === command.program && row.requirement === command.requirement && same(row.args, command.args) && typeof row.passed === "boolean",
        "fixed command differs");
      if (row.outputSha256 === null && row.stderrSha256 === null) check(row.passed === false && outcome === "failed", "unstarted successful check");
      else {
        check([row.outputSha256, row.stderrSha256].every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)), "check digest required");
        check(outcome === "failed" || row.passed === true, "passed result has failed check");
        requiredRoles.push(`verification-${index}`);
      }
    }
  } else {
    check(attempt.state === "failed" && state.status === "blocked" && state.verification === null && attempt.threadId === null &&
      attempt.turnId === null && attempt.outputRef === null && Object.values(attempt.providerReceipts).every(value => value === null),
      "known pre-turn failure required");
    const failure = saved.events.at(-1)?.action;
    check(failure?.type === "fail_attempt" && failure.attemptId === attempt.id, "original terminal failure required");
    const receipt = await options.proofs.readTaskExecutionReceipt(failure.evidenceRef);
    terminalAt = receipt.at;
    check(receipt.action === "failure" && same(receipt.data, { knownNoTurn: true, reasonCode: failure.reason }), "signed no-turn failure required");
    outcome = "failed"; evidenceRef = failure.evidenceRef;
  }
  const terminalSha256 = canonicalTaskBindingHash({ identity, ledgerSha256: hash(raw), outcome, evidenceRef, requiredRoles });
  return { identity, work, entry, outcome, evidenceRef, terminalAt, requiredRoles, terminalSha256, ledger };
}
const phaseId = (identity: VersionedTaskExecutionIdentity, sourceSha256: string) => {
  const h = canonicalTaskBindingHash({ schema: "negi-task-owner-finish-phase/1", identity, sourceSha256 }).slice(0, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/** Reader for an explicit trusted-host recovery operation; UI may display the
 * digest but cannot supply expected roles, commands, identities or outcomes. */
export async function inspectOriginalTaskOwnerRecovery(raw: VersionedTaskRunnerOptions): Promise<OriginalTaskOwnerRecoveryInspection> {
  const options = { ...raw, config: structuredClone(raw.config), contract: structuredClone(raw.contract), plan: structuredClone(raw.plan) };
  return options.proofs.withTaskAuthority(async () => {
    const saved = await dossier(options), owner = await inspectVersionedTaskOwnerExitEvidence(options.config.outputDir, saved.identity, saved.requiredRoles);
    return { schema: "negi-task-owner-recovery/1", runId: saved.identity.runId, configSha256: saved.identity.configSha256,
      ownerStatus: owner.status, reason: owner.reason, sourceSha256: owner.sourceSha256,
      outcome: saved.outcome, evidenceRef: saved.evidenceRef, requiredRoles: saved.requiredRoles };
  });
}

/** Shared original-attempt publication. Only the separate trusted recovery
 * path settles scheduler under a parent-owned native lease. */
async function publishOriginalOwner(raw: VersionedTaskRunnerOptions, expectedSourceSha256: string, settle: boolean) {
  check(typeof expectedSourceSha256 === "string" && /^[a-f0-9]{64}$/.test(expectedSourceSha256), "inspected owner digest required");
  const options = { ...raw, config: structuredClone(raw.config), contract: structuredClone(raw.contract), plan: structuredClone(raw.plan) };
  return options.proofs.withTaskAuthority(async () => {
    const original = await dossier(options), id = phaseId(original.identity, expectedSourceSha256), root = options.config.outputDir;
    const prepared = await options.proofs.readTaskExecutionReceiptById(id);
    let plan: FinishPlan | null = null, planRef: string | null = null;
    if (prepared) {
      const receipt = prepared.receipt;
      check(receipt.action === "owner-finish" && receipt.runId === original.identity.runId && receipt.configSha256 === original.identity.configSha256 &&
        receipt.bindingHash === original.identity.bindingHash && receipt.attemptId === original.identity.attemptId && receipt.intentId === original.identity.intentId &&
        receipt.data.ownerSourceSha256 === expectedSourceSha256 && receipt.data.terminalSha256 === original.terminalSha256 && typeof receipt.data.planRef === "string",
        "prepared authority differs");
      planRef = receipt.data.planRef;
      plan = JSON.parse((await readTaskArtifactRef(join(root, "artifacts"), planRef, 32_000)).toString("utf8"));
      validatePlan(plan!, original.identity, expectedSourceSha256, original.terminalSha256);
    }
    let phaseRef = prepared?.evidenceRef ?? null, schedulerChanged = false;
    const finished = await publishNativeTaskOwner(root, original.identity, async (source, sourceSha256, assertHeld) => {
      const current = await dossier(options, nativeOwnerBytes(source.records[4]));
      const ownerRecord = JSON.parse(nativeOwnerBytes(source.records[0]).toString("utf8"));
      check(current.terminalSha256 === original.terminalSha256 && same(current.identity, original.identity), "terminal source changed");
      const owner = await inspectVersionedTaskOwnerExitEvidence(root, current.identity, current.requiredRoles);
      assertHeld();
      check(owner.status !== "held" && owner.allRegisteredJobsEnded && owner.ownerProcess === "dead" &&
        owner.recordedExitCount === current.requiredRoles.length, "native original owner/Job exits required");
      // A passed check also requires its own durable Job root exit code.
      if (current.outcome === "verified") check(owner.jobs.filter(job => job.role !== "implementer").every(job => job.receipt.rootCode === 0), "check Job failed");
      if (plan) {
        validateFinishedText(plan.finishedText, ownerRecord.id);
        const currentMeta = sourceMetadata(source), prior = plan.source;
        check(same(currentMeta.rootIdentity, prior.rootIdentity) && same(currentMeta.jobs, prior.jobs), "native source identity changed");
        for (const index of [0, 1, 4]) check(same(currentMeta.records[index], prior.records[index]), "original source record changed");
        check(source.records[2].bytes === null || same(currentMeta.records[2], prior.records[2]), "original guard changed");
        if (source.records[3].bytes === null) check(prior.records[3].identity === null && owner.sourceSha256 === expectedSourceSha256 && sourceSha256 === plan.nativeSourceSha256,
          "unpublished source differs");
        else check(nativeOwnerBytes(source.records[3]).toString("utf8") === plan.finishedText, "finished bytes differ from prepared phase");
      } else {
        check(owner.sourceSha256 === expectedSourceSha256 && ["running", "needs_reconciliation"].includes(current.entry.status), "inspection stale");
        // An unsigned crash-gap plan cannot choose a new observation time.
        // Derive a new marker from the original signed terminal receipt.
        const finishedText = source.records[3].bytes === null ? JSON.stringify({ ownerId: ownerRecord.id, at: current.terminalAt }) + "\n" :
          nativeOwnerBytes(source.records[3]).toString("utf8");
        const path = join(root, "artifacts", `owner-finish-${id}.json`);
        let bytes: Buffer;
        // A crash before receipt publication may leave a complete immutable
        // plan. It is reused only against this still-unmodified native source.
        try { bytes = await capture(path, 32_000); }
        catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          bytes = Buffer.from(JSON.stringify({ schema: "negi-task-owner-finish-plan/1", identity: current.identity,
            requestedSourceSha256: expectedSourceSha256, nativeSourceSha256: sourceSha256, source: sourceMetadata(source),
            terminalSha256: current.terminalSha256, finishedText } satisfies FinishPlan) + "\n");
          const file = await open(path, "wx", 0o600);
          try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
        }
        plan = JSON.parse(bytes.toString("utf8")) as FinishPlan;
        validatePlan(plan, current.identity, expectedSourceSha256, current.terminalSha256);
        validateFinishedText(plan.finishedText, ownerRecord.id);
        check(plan.finishedText === finishedText, "unsigned finished text differs from original signed terminal");
        check(plan.schema === "negi-task-owner-finish-plan/1" && same(plan.identity, current.identity) &&
          plan.requestedSourceSha256 === expectedSourceSha256 && plan.nativeSourceSha256 === sourceSha256 &&
          same(plan.source, sourceMetadata(source)) && plan.terminalSha256 === current.terminalSha256 && typeof plan.finishedText === "string",
          "unsigned plan differs");
        planRef = `${path}#sha256=${hash(bytes)}`;
        await readTaskArtifactRef(join(root, "artifacts"), planRef, 32_000);
        assertHeld();
        phaseRef = (await options.proofs.withTaskExecutionPublication(() => options.proofs.createTaskExecutionReceipt({ runId: current.identity.runId, configSha256: current.identity.configSha256,
          bindingHash: current.identity.bindingHash, attemptId: current.identity.attemptId, intentId: current.identity.intentId,
          action: "owner-finish", data: { planRef: planRef!, ownerSourceSha256: expectedSourceSha256, terminalSha256: current.terminalSha256 } }, id))).evidenceRef;
      }
      check(plan && phaseRef, "prepared phase missing");
      assertHeld();
      return plan.finishedText;
    }, async (published, assertHeld, lease) => {
      check(plan && phaseRef && published.finishedSha256 === hash(plan.finishedText) &&
        published.ownerId === JSON.parse(plan.finishedText).ownerId, "native finished differs");
      const current = await dossier(options);
      check(current.terminalSha256 === original.terminalSha256 && same(current.identity, original.identity), "finished Task terminal differs");
      if (settle) {
        check(lease, "parent-owned native lease required");
        await lease.verify();
      } else {
        const owner = await inspectVersionedTaskExecutionOwner(root, current.identity, current.requiredRoles);
        const mechanical = await inspectVersionedTaskOwnerExitEvidence(root, current.identity, current.requiredRoles);
        assertHeld();
        check(owner.status === "finished" && owner.jobExit === "confirmed" && owner.guardPresent === false &&
          mechanical.status === "finished" && mechanical.ownerProcess === "dead", "finished Task gate differs");
      }
      if (current.entry.status === current.outcome) { check(current.entry.evidenceRef === current.evidenceRef, "settled evidence differs"); return; }
      check(["running", "needs_reconciliation"].includes(current.entry.status), "scheduler no longer active");
      const receipt = await options.proofs.readTaskExecutionReceipt(phaseRef!);
      await readTaskArtifactRef(join(root, "artifacts"), planRef!, 32_000);
      assertHeld();
      check(receipt.action === "owner-finish" && receipt.data.terminalSha256 === current.terminalSha256, "prepared terminal authority differs");
      if (settle) {
        const action = current.entry.status === "running" ? "settle" : "reconcile";
        await options.scheduler.append(versionedTaskSchedulerEvent(current.work, `${current.work.id}:owner-recovery:${id}`, receipt.at,
          { type: action, workId: current.work.id, outcome: current.outcome, evidenceRef: current.evidenceRef, actualCostUsd: null }), async snapshot => {
          const entry = snapshot.state?.entries.find(row => row.work.id === current.work.id);
          check(entry && same(entry.work, current.work) && entry.claimKey === current.identity.claimKey &&
            entry.status === current.entry.status, "original scheduler claim changed");
          await lease!.verify(); assertHeld(); return true;
        });
        schedulerChanged = true;
      }
    }, { parentLease: settle });
    return { runId: original.identity.runId,
      outcome: original.outcome, evidenceRef: original.evidenceRef, phaseRef: phaseRef!, finishedSha256: finished.finishedSha256,
      schedulerChanged };
  });
}

/** Bounded publication retains the original scheduler slot. */
export async function publishOriginalTaskOwnerFinish(raw: VersionedTaskRunnerOptions, expectedSourceSha256: string) {
  const result = await publishOriginalOwner(raw, expectedSourceSha256, false);
  return { schema: "negi-task-owner-finish-publication/1" as const, ...result,
    capacityReleased: false as const, schedulerMutationEnabled: false as const };
}

/** Trusted host only. Original authenticated terminal and parent-owned native
 * reservations span scheduler commit; neither providers nor checks rerun. */
export async function recoverOriginalTaskOwner(raw: VersionedTaskRunnerOptions, expectedSourceSha256: string) {
  const result = await publishOriginalOwner(raw, expectedSourceSha256, true);
  return { schema: "negi-task-owner-recovery-result/1" as const, ...result,
    capacityReleased: true as const, schedulerMutationEnabled: true as const };
}
