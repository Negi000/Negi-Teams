// Immutable historical evidence only. A ledger status is not scheduler/owner
// authority and never enables execution, acceptance, application or undo.
import { createHash } from "node:crypto";
import { isAbsolute, join, relative, resolve } from "node:path";
import { readArchivedTaskFixedContract } from "./archivedTaskContract.ts";
import { openArchivedTaskProofs, type ArchivedTaskProofReader } from "./archivedTaskProofs.ts";
import { isReviewRequestId, taskReceiptReference } from "./humanReviewProof.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import { parseVersionedTaskExecutionConfig, type VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { CODE_TASK_PERMISSION_POLICY } from "./taskExecutionPolicy.ts";
import { taskExecutionEvidence } from "./taskExecutionReceipts.ts";
import { FileReviewChain, reduceReview, type ReviewEvent, type ReviewState } from "./reviewChain.ts";
import { readReviewFeedback, verifyReviewApprovalEvidence } from "./reviewService.ts";
import { VersionedFileTaskLedger, assertVersionedTaskEvent, reduceVersionedTask, type VersionedContractRef,
  type VersionedTaskEvent, type VersionedTaskSnapshot } from "./versionedTaskLedger.ts";
import { verifyVersionedTaskBindingEvidence, verifyVersionedTaskDispatchEvidence,
  verifyVersionedTaskHumanDecisionEvidence, versionedTaskDispatchEnvelope } from "./versionedTaskLedgerEvidence.ts";
import { verifyVersionedTaskReview, type VersionedReviewReadIO, type VersionedTaskReviewManifest } from "./versionedTaskReview.ts";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";
import { readArchivedRuntimeScheduler, bindArchivedTaskScheduler } from "./archivedRuntimeScheduler.ts";
import { readArchivedTaskOwner } from "./archivedTaskOwner.ts";
import { readArchivedTaskApplications } from "./archivedTaskApplications.ts";

export const ARCHIVED_TASK_LEDGER_BUDGET = Object.freeze({ maxEvents: 512, maxLedgerBytes: 4_000_000,
  maxReviewBytes: 2_000_000, maxBytes: 24_000_000, maxReads: 2048 });
const capabilities = { canExecute: false, canAccept: false, canApply: false, canRollback: false } as const;
const hash = (raw: Buffer) => createHash("sha256").update(raw).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Archived Task ledger/review: " + reason); }
class HeldEvidence extends Error {
  constructor(readonly reason: string, readonly reference: string | null = null) { super(reason); }
}
const humanId = (ref: string) => {
  const id = ref.match(/^user:http-review:(.+)$/)?.[1];
  return isReviewRequestId(id) ? id.toLowerCase() : null;
};
function fields(value: unknown, names: string[]): boolean {
  check(value && typeof value === "object" && !Array.isArray(value) && names.every(name => Object.hasOwn(value, name)), "journal fields invalid");
  return Object.keys(value).every(name => names.includes(name));
}
function journalRows(bytes: Buffer, maxEvents: number): unknown[] {
  const text = bytes.toString("utf8");
  check(Buffer.from(text).equals(bytes), "journal UTF-8 invalid");
  check(!text || text.endsWith("\n"), "incomplete journal tail; no automatic repair");
  const lines = text.split("\n").filter(Boolean);
  if (lines.length > maxEvents) throw new HeldEvidence("held_proof_budget");
  const rows = lines.map(line => JSON.parse(line)), keys = new Set<string>();
  for (const row of rows) {
    check(row && typeof row === "object" && !Array.isArray(row) && typeof row.key === "string", "journal event invalid");
    check(!keys.has(row.key), "duplicate event key"); keys.add(row.key);
  }
  return rows;
}
function reviewRows(bytes: Buffer): ReviewEvent[] {
  const rows = journalRows(bytes, ARCHIVED_TASK_LEDGER_BUDGET.maxEvents);
  const specs = { create: ["caseId", "runId", "artifact"], feedback: ["feedback"],
    revise: ["artifact", "fromSha256", "feedbackIds", "sameObjective"], verify: ["artifactSha256", "evidenceRef", "outcome"],
    accept: ["artifactSha256", "approvalRef"], revoke: ["reasonRef"] };
  let unsupported = false;
  const text = (value: unknown) => typeof value === "string" && value.length > 0;
  const sha = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
  for (const raw of rows) {
    const row = raw as Record<string, unknown>;
    unsupported = !fields(row, ["key", "at", "action"]) || unsupported;
    check(text(row.key) && typeof row.at === "string" && Number.isFinite(Date.parse(row.at)), "Review event identity invalid");
    const action = row.action as Record<string, unknown>;
    check(action && typeof action === "object" && !Array.isArray(action), "Review action invalid");
    const type = action.type; check(text(type), "Review action identity invalid");
    if (!Object.hasOwn(specs, type as string)) { unsupported = true; continue; }
    unsupported = !fields(action, ["type", ...specs[type as keyof typeof specs]]) || unsupported;
    if (type === "create" || type === "revise") {
      const artifact = action.artifact as Record<string, unknown>;
      unsupported = !fields(artifact, ["ref", "sha256", "objectiveId"]) || unsupported;
      check(text(artifact.ref) && sha(artifact.sha256) && text(artifact.objectiveId), "Review artifact invalid");
    }
    if (type === "create") check(text(action.caseId) && text(action.runId), "Review create identity invalid");
    if (type === "revise") check(sha(action.fromSha256) && Array.isArray(action.feedbackIds) && action.feedbackIds.length > 0 &&
      action.feedbackIds.every(text) && new Set(action.feedbackIds).size === action.feedbackIds.length && typeof action.sameObjective === "boolean", "Review revision invalid");
    if (type === "feedback") {
      const f = action.feedback as Record<string, unknown>;
      unsupported = !fields(f, ["id", "source", "kind", "targetSha256", "textRef", "scope"]) || unsupported;
      check(text(f.id) && text(f.textRef) && ["user", "agent"].includes(f.source as string) &&
        ["praise", "correction", "new_requirement", "unclear"].includes(f.kind as string) &&
        ["current_task", "future_preference", "unspecified"].includes(f.scope as string) &&
        (f.targetSha256 === null || sha(f.targetSha256)), "Review feedback invalid");
      if (f.source === "user") check(humanId(f.textRef as string), "human decision reference invalid");
    }
    if (type === "verify") check(sha(action.artifactSha256) && text(action.evidenceRef) &&
      ["passed", "failed"].includes(action.outcome as string), "Review verification invalid");
    if (type === "accept") check(sha(action.artifactSha256) && typeof action.approvalRef === "string" &&
      humanId(action.approvalRef), "human decision reference invalid");
    if (type === "revoke") check(typeof action.reasonRef === "string" && humanId(action.reasonRef), "human decision reference invalid");
  }
  // Unknown actions can change transition semantics. Validate every known row's
  // payload first, retain the whole journal, and do not guess the missing rules.
  if (unsupported) throw new HeldEvidence("held_unknown_review_schema");
  let state: ReviewState | null = null;
  for (const raw of rows) state = reduceReview(state, raw as ReviewEvent);
  return rows as ReviewEvent[];
}
function boundedArchive(snapshot: ReadOnlyArchive) {
  let bytesRead = 0, reads = 0;
  const cache = new Map<string, Buffer>();
  const readFile = async (path: string, limit: number) => {
    snapshot.assertActive();
    const cached = cache.get(path);
    if (cached) { check(cached.length <= limit, "cached file exceeds read bound"); return Buffer.from(cached); }
    const info = await snapshot.stat(path); snapshot.assertActive();
    if (info === null) throw new HeldEvidence("held_missing_evidence", path);
    check(info.kind === "file" && info.size !== null && info.size <= limit, "file kind or size invalid");
    if (++reads > ARCHIVED_TASK_LEDGER_BUDGET.maxReads || bytesRead + info.size > ARCHIVED_TASK_LEDGER_BUDGET.maxBytes)
      throw new HeldEvidence("held_proof_budget", path);
    bytesRead += info.size;
    const raw = await snapshot.readFile(path, limit); snapshot.assertActive();
    check(raw.length === info.size && hash(raw) === info.sha256, "archive file bytes differ");
    cache.set(path, Buffer.from(raw)); return raw;
  };
  const readArtifact = async (root: string, ref: string, limit = 2_000_000) => {
    snapshot.assertActive(); const at = ref.lastIndexOf("#sha256="), path = ref.slice(0, at), sha = ref.slice(at + 8);
    check(at > 0 && /^[0-9a-f]{64}$/.test(sha) && isAbsolute(path) && isAbsolute(root), "artifact reference invalid");
    const rel = relative(resolve(root), resolve(path));
    check(rel && !rel.startsWith("..") && !isAbsolute(rel), "artifact outside original logical root");
    const raw = await readFile(path, limit); check(hash(raw) === sha, "artifact digest differs"); return raw;
  };
  const io: ReadOnlyArchive = { ...snapshot, readFile, readArtifact };
  return { io, budget: () => Object.freeze({ bytesRead, reads }) };
}
type ArchivedLedgerInput = {
  config: VersionedTaskExecutionConfig; configSha256: string; contract: VersionedContractRef;
  plan: { text: string; outputRef: string }; context: Buffer; title: string;
};

/** Trusted composition/test boundary. Its fixed inputs must first be checked
 * against the original human/configuration authority. The public full reader
 * below always does that; this evidence component makes no operational claim. */
export async function readArchivedTaskLedgerReviewEvidence(snapshot: ReadOnlyArchive, raw: ArchivedLedgerInput) {
  snapshot.assertActive();
  const input = { ...structuredClone(raw), config: parseVersionedTaskExecutionConfig(raw.config), context: Buffer.from(raw.context) };
  const { config, configSha256, contract, plan, title } = input, setupRoot = snapshot.units[0]?.logicalRoot;
  check(setupRoot && title.length > 0 && title.length <= 200 && !/[\0\r\n]/.test(title), "original setup or title invalid");
  check(/^[0-9a-f]{64}$/.test(configSha256) && hash(input.context) === config.binding.contextSha256, "fixed input hash differs");
  const { io, budget } = boundedArchive(snapshot), taskPath = join(config.outputDir, "run.jsonl"), reviewPath = join(config.outputDir, "review.jsonl");
  let ledgerBytes: Buffer | null = null, reviewBytes: Buffer | null = null;
  const captured = () => ({ ledgerBytes, ledgerSha256: ledgerBytes ? hash(ledgerBytes) : null,
    reviewBytes, reviewSha256: reviewBytes ? hash(reviewBytes) : null, budget: budget() });
  try {
    const registrationPath = join(setupRoot, "task-state", "versioned-tasks", config.runId, "registration.json");
    const registration = JSON.parse((await io.readFile(registrationPath, 64_000)).toString("utf8"));
    check(same(registration, { schema: "negi-task-service-registration/2", config, configSha256, title }), "original registration differs");
    ledgerBytes = await io.readFile(taskPath, ARCHIVED_TASK_LEDGER_BUDGET.maxLedgerBytes);
    const rows = journalRows(ledgerBytes, ARCHIVED_TASK_LEDGER_BUDGET.maxEvents);
    if (rows.some(row => (row as { schema?: unknown }).schema !== "negi-task-event/2")) throw new HeldEvidence("held_unknown_task_schema", taskPath);
    // Validate the complete known lifecycle before any unsupported authority
    // can hold it. A later malformed transition must never disappear in a hold.
    let structural: VersionedTaskSnapshot | null = null;
    for (const row of rows) {
      assertVersionedTaskEvent(row); const event = row as VersionedTaskEvent;
      check(verifyVersionedTaskBindingEvidence(config, { configSha256, contract, plan }, { event, state: structural, events: [] }), "fixed binding differs");
      structural = reduceVersionedTask(structural, event);
    }
    if (!structural) throw new HeldEvidence("held_empty_task_ledger", taskPath);
    if (await io.stat(reviewPath) !== null) {
      reviewBytes = await io.readFile(reviewPath, ARCHIVED_TASK_LEDGER_BUDGET.maxReviewBytes);
      reviewRows(reviewBytes);
    }
    if (!same(config.binding.permissionPolicy, CODE_TASK_PERMISSION_POLICY)) throw new HeldEvidence("held_unknown_dispatch_policy");
    if (await io.stat(config.approvedPlan.proofDirectory) === null) throw new HeldEvidence("held_missing_evidence", config.approvedPlan.proofDirectory);
    const originalProofs = await openArchivedTaskProofs(io, config.approvedPlan.proofDirectory);
    const proofs: ArchivedTaskProofReader = { ...originalProofs, async readTaskExecutionReceipt(ref) {
      const { id } = taskReceiptReference("execution", ref);
      await io.readFile(join(originalProofs.root, `task-execution-${id}.json`), 24_000);
      return originalProofs.readTaskExecutionReceipt(ref);
    } };
    let humanProofs: ArchivedTaskProofReader | null = null;
    const humans = async () => {
      if (!humanProofs) {
        const root = join(setupRoot, "reviews");
        if (await io.stat(root) === null) throw new HeldEvidence("held_missing_evidence", root);
        humanProofs = await openArchivedTaskProofs(io, root);
      }
      return humanProofs;
    };
    const readHuman = async (ref: string) => {
      const id = humanId(ref); check(id, "human decision reference invalid");
      const proof = await humans(), receipt = await proof.read(id);
      if (!receipt) throw new HeldEvidence("held_missing_human_receipt", ref); return receipt;
    };
    const readIO: VersionedReviewReadIO = { readFile: io.readFile, readArtifact: io.readArtifact,
      async assertDirectory(path) { const info = await io.stat(path); io.assertActive();
        if (info === null) throw new HeldEvidence("held_missing_evidence", path);
        check(info.kind === "directory", "original directory invalid"); } };
    const manifests = new Map<string, VersionedTaskReviewManifest>();
    const manifestFor = async (state: VersionedTaskSnapshot) => {
      if (state.resultRevisions?.length) throw new HeldEvidence("held_result_revision_authority");
      const key = state.verification?.evidenceRef ?? "";
      const old = manifests.get(key); if (old) return old;
      const manifest = await verifyVersionedTaskReview(config, configSha256, title, state, proofs, false, readIO);
      manifests.set(key, manifest); return manifest;
    };
    const envelope = versionedTaskDispatchEnvelope(config, configSha256, contract, plan.text, input.context.toString("utf8"));
    const execution = taskExecutionEvidence(proofs, join(config.outputDir, "artifacts"), config.outputDir, io.readArtifact);
    const ledger = new VersionedFileTaskLedger(taskPath, { ...execution,
      async verifyBinding(review) {
        io.assertActive();
        if (!verifyVersionedTaskBindingEvidence(config, { configSha256, contract, plan }, review)) return false;
        const action = review.event.action; if (action.type !== "dispatch_intent") return true;
        check(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(action.attemptId), "dispatch artifact identity invalid");
        const saved = JSON.parse((await io.readFile(join(config.outputDir, "artifacts", `${action.attemptId}.request.json`), 32_000)).toString("utf8"));
        const receipt = await proofs.readTaskExecutionReceipt(saved.evidenceRef);
        return verifyVersionedTaskDispatchEvidence(config, configSha256, envelope.request, saved, receipt, review);
      },
      async verifyAcceptance(review) {
        check(review.state, "Task human decision lacks state");
        const action = review.event.action; check(action.type === "accept" || action.type === "revoke_acceptance", "Task human action invalid");
        const ref = action.type === "accept" ? action.reviewer : action.reasonRef;
        return verifyVersionedTaskHumanDecisionEvidence(config.runId, (await manifestFor(review.state)).review, await readHuman(ref), review);
      },
      async verifyReconciliation(review) {
        if (review.event.action.type !== "fail_attempt") throw new HeldEvidence("held_provider_reconciliation_authority");
        return execution.verifyReconciliation!(review);
      },
      async verifyOperationApproval() { throw new HeldEvidence("held_operation_approval_authority"); },
      async verifyResultRevision() { throw new HeldEvidence("held_result_revision_authority"); },
      async verifyProviderObservation() { throw new HeldEvidence("held_provider_observation_authority"); },
    });
    const replayed = await ledger.readCompleteBytes(ledgerBytes), state = replayed.state!;
    let manifest: VersionedTaskReviewManifest | null = null, reviewState: ReviewState | null = null;
    let applicationReviewEvents:ReviewEvent[]=[];
    const feedback: Awaited<ReturnType<typeof readReviewFeedback>>[] = [], holds = new Set<string>();
    if (state.verification?.outcome === "passed") {
      manifest = await manifestFor(state);
      if (reviewBytes === null) throw new HeldEvidence("held_missing_evidence", reviewPath);
      const events = reviewRows(reviewBytes);
      applicationReviewEvents=events;
      if (events.some(event => event.action.type === "revise")) throw new HeldEvidence("held_result_revision_authority", reviewPath);
      const chain = new FileReviewChain(reviewPath, async ({ event, state }) => {
        await readHuman(event.action.type === "accept" ? event.action.approvalRef : event.action.type === "revoke" ? event.action.reasonRef : "");
        return verifyReviewApprovalEvidence(await humans(), manifest!.review, event, state);
      });
      reviewState = (await chain.readCompleteBytes(reviewBytes)).state;
      const artifactPath = manifest.artifactRef.slice(0, manifest.artifactRef.lastIndexOf("#sha256="));
      check(reviewState && reviewState.caseId === manifest.review.id && reviewState.runId === config.runId &&
        same(reviewState.artifacts, [{ ref: artifactPath, sha256: manifest.review.verifiedArtifactSha256, objectiveId: config.runId }]), "Review differs from pinned original result");
      for (const event of events) {
        if (event.action.type === "verify") check(event.action.artifactSha256 === manifest.review.verifiedArtifactSha256 &&
          event.action.evidenceRef === manifest.review.evidencePath && event.action.outcome === "passed", "Review verification differs from original result");
        if (event.action.type !== "feedback") continue;
        const f = event.action.feedback;
        if (f.source === "user") {
          await readHuman(f.textRef);
          const value = await readReviewFeedback(await humans(), f, manifest.review, config.runId, event);
          check(value.authenticated, "human feedback scope differs"); feedback.push(value);
        } else {
          const ref = f.textRef.match(/^local-agent:(.+)#sha256=([0-9a-f]{64})$/i);
          let text: string | null = null;
          if (ref) {
            try { const bytes = await io.readArtifact(config.outputDir, `${ref[1]}#sha256=${ref[2]}`, 12_000);
              text = bytes.toString("utf8"); check(Buffer.from(text).equals(bytes), "agent feedback UTF-8 invalid"); }
            catch (error) { if (!(error instanceof HeldEvidence)) throw error; holds.add(error.reason); }
          } else holds.add("held_agent_feedback_reference");
          feedback.push({ ...f, text, authenticated: false });
        }
      }
      for (const event of replayed.events) {
        const action = event.action; if (action.type !== "accept" && action.type !== "revoke_acceptance") continue;
        const ref = action.type === "accept" ? action.reviewer : action.reasonRef;
        if (!events.some(saved => saved.at === event.at && (action.type === "accept" ?
          saved.action.type === "accept" && saved.action.approvalRef === ref : saved.action.type === "revoke" && saved.action.reasonRef === ref)))
          holds.add("held_review_notification_pending");
      }
      const expectedReviewer = reviewState.revoked ? null : reviewState.acceptance?.approvalRef ?? null;
      if (state.acceptedBy !== expectedReviewer || replayed.events.some(event => event.action.type === "revoke_acceptance") !== Boolean(reviewState.revoked))
        holds.add("held_review_notification_pending");
      if (!reviewState.verification) holds.add("held_review_publication_pending");
    } else if (await io.stat(reviewPath) !== null) throw new HeldEvidence("held_review_without_passing_task", reviewPath);
    if (state.status === "needs_reconciliation" || state.approvals.some(row => row.decision === "pending")) holds.add("held_task_reconciliation");
    const runtimeScheduler=io.readRuntime?bindArchivedTaskScheduler(await readArchivedRuntimeScheduler(io,config.schedulerPath),config,configSha256,state,replayed.events):null;
    if(runtimeScheduler&&runtimeScheduler.status!=="authenticated_task_scheduler")holds.add(runtimeScheduler.status);
    const taskOwner=runtimeScheduler?await readArchivedTaskOwner(io,config,configSha256,state,proofs,runtimeScheduler):null;
    if(taskOwner&&taskOwner.status!=="authenticated_task_owner_finished")holds.add(taskOwner.status);
    const applications=await readArchivedTaskApplications(snapshot,{config,configSha256,manifest,reviewEvents:applicationReviewEvents});
    if(applications.status!=="authenticated_application_history")holds.add(applications.status);
    io.assertActive();
    return Object.freeze({ mode: "archive_only" as const, authentication: "ledger_review_inputs_only" as const,
      status: holds.size ? "held_ledger_review_inputs" as const : "authenticated_ledger_review_inputs" as const,
      semanticState: "held" as const, ...capabilities, ledgerState: state, operationalState: null,
      manifest, reviewState, feedback: Object.freeze(feedback), runtimeScheduler,taskOwner,applications,
      missingChecks: Object.freeze([...(runtimeScheduler?.status==="authenticated_task_scheduler"?[]:["original_runtime_scheduler_owner"]),
        ...(taskOwner?.status==="authenticated_task_owner_finished"?[]:["original_task_execution_owner"]),
        ...(applications.status==="authenticated_application_history"?[]:["application_undo_history",...applications.missingChecks]), ...holds]), ...captured() });
  } catch (error) {
    if (!(error instanceof HeldEvidence)) throw error;
    snapshot.assertActive();
    return Object.freeze({ mode: "archive_only" as const, authentication: "fixed_inputs_only" as const,
      status: error.reason, semanticState: "held" as const, ...capabilities, ledgerState: null, operationalState: null,
      manifest: null, reviewState: null, feedback: Object.freeze([]), runtimeScheduler:null,taskOwner:null,applications:null, reference: error.reference,
      missingChecks: Object.freeze(["task_ledger_review", "original_runtime_scheduler_owner", "original_task_execution_owner", "application_undo_history", error.reason]), ...captured() });
  }
}

/** Authenticate fixed inputs first, then replay the original Task and Review.
 * Unsupported authority remains explicit; no current root is substituted. */
export async function readArchivedTaskLedgerReview(snapshot: ReadOnlyArchive, raw: VersionedTaskExecutionConfig) {
  const fixed = await readArchivedTaskFixedContract(snapshot, raw);
  if (!fixed.contract || !fixed.plan || !fixed.proposal) return Object.freeze({ ...fixed, ledgerReview: null });
  const config = fixed.approval.scope.config, title = readTaskPlannerProposal(fixed.proposal).task.title;
  const ledgerReview = await readArchivedTaskLedgerReviewEvidence(snapshot, { config, configSha256: fixed.approval.data.configSha256,
    contract: fixed.contract, plan: fixed.plan, context: fixed.approval.context, title });
  snapshot.assertActive();
  return Object.freeze({ ...fixed, ledgerReview,
    missingChecks: Object.freeze([...new Set([...fixed.missingChecks, ...ledgerReview.missingChecks])]) });
}
