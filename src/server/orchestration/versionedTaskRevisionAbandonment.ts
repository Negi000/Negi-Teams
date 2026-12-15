// Immutable disposition of one finished local candidate. These readers never
// read current Task/Review/scheduler state, run commands or infer process exit.
import type { HumanReviewProofStore, HumanReviewReceipt, TaskResultRevisionReceipt } from "./humanReviewProof.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { parseVersionedTaskRevisionJournal, parseVersionedTaskRevisionPayload, type VersionedTaskRevisionContext } from "./versionedTaskRevision.ts";
import type { VerifiedRevisionCandidate } from "./versionedTaskRevisionCandidate.ts";
import { revisionCandidateAbandonId, revisionCommitId } from "./versionedTaskRevisionIdentity.ts";

const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("V2 revision abandonment: " + reason); }
export interface RevisionCandidateAbandonmentDecision {
  requestId: string; resultReceiptRef: string; caseId: string; runId: string;
  artifactSha256: string; verificationRef: string; reason: string;
}
export function revisionCandidateAbandonmentDecision(candidate: VerifiedRevisionCandidate, rawReason: string): RevisionCandidateAbandonmentDecision {
  check(typeof rawReason === "string", "reason invalid");
  const reason = rawReason.trim();
  check(reason.length > 0 && reason.length <= 2000 && !reason.includes("\0"), "reason invalid");
  return { requestId: candidate.request.requestId, resultReceiptRef: candidate.resultReceiptRef,
    caseId: candidate.original.manifest.review.id, runId: candidate.request.runId,
    artifactSha256: candidate.request.source.fromArtifactRef.slice(-64), verificationRef: candidate.request.source.fromEvidenceRef, reason };
}
export interface VerifiedRevisionCandidateAbandonment {
  candidate: VerifiedRevisionCandidate; human: HumanReviewReceipt; authorityRef: string;
  receipt: TaskResultRevisionReceipt | null; evidenceRef: string | null;
}
function scoped(ctx: VersionedTaskRevisionContext, receipt: Pick<TaskResultRevisionReceipt, "runId" | "configSha256" | "bindingHash" | "revision">, revision: number) {
  return receipt.runId === ctx.config.runId && receipt.configSha256 === ctx.configSha256 &&
    receipt.bindingHash === ctx.config.binding.hash && receipt.revision === revision;
}
/** A later candidate may win the same revision after this one was abandoned.
 * Authenticate the signed selection; do not require the revision to stay empty. */
export async function assertRevisionCandidateNotCommitted(ctx: VersionedTaskRevisionContext, proofs: HumanReviewProofStore,
  candidate: VerifiedRevisionCandidate) {
  const revision = candidate.request.source.revision, saved = await proofs.readTaskResultRevisionReceiptById(revisionCommitId(ctx, revision));
  if (!saved) return;
  check(saved.receipt.action === "commit" && scoped(ctx, saved.receipt, revision), "commit authority differs");
  const journal = parseVersionedTaskRevisionJournal(JSON.parse((await readTaskArtifactRef(ctx.config.outputDir, saved.receipt.data.journalRef, 32_000)).toString("utf8")));
  const payload = parseVersionedTaskRevisionPayload(JSON.parse((await readTaskArtifactRef(ctx.config.outputDir, journal.payloadRef, 32_000)).toString("utf8")));
  const verification = await proofs.readTaskResultRevisionReceipt(saved.receipt.data.verificationRef);
  check(scoped(ctx, payload, revision) && verification.action === "verification" && scoped(ctx, verification, revision) &&
    verification.data.journalRef === saved.receipt.data.journalRef && verification.data.evidenceRef === payload.evidenceRef &&
    verification.data.validationWorkId === payload.validation.workId && verification.data.validationClaimKey === payload.validation.claimKey &&
    Date.parse(verification.at) <= Date.parse(saved.receipt.at), "committed selection differs");
  check(payload.validation.resultReceiptRef !== candidate.resultReceiptRef && payload.validation.workId !== candidate.request.work.id,
    "candidate already committed; abandonment forbidden");
}
/** A human-only publication is already a durable adoption fence. The separate
 * server receipt authorizes scheduler settlement after an exact metadata retry. */
export async function readRevisionCandidateAbandonment(ctx: VersionedTaskRevisionContext, proofs: HumanReviewProofStore,
  humanProofs: Pick<HumanReviewProofStore, "read" | "withTaskAuthority">, candidate: VerifiedRevisionCandidate): Promise<VerifiedRevisionCandidateAbandonment | null> {
  return proofs.withTaskAuthority(() => humanProofs.withTaskAuthority(async () => {
    const requestId = candidate.request.requestId;
    const human = await humanProofs.read(revisionCandidateAbandonId(requestId, "human"));
    const saved = await proofs.readTaskResultRevisionReceiptById(revisionCandidateAbandonId(requestId, "server"));
    if (!human) { check(!saved, "server abandonment has no human authority"); return null; }
    check(candidate.candidate.outcome === "passed", "only a finished passed candidate can be abandoned");
    const decision = revisionCandidateAbandonmentDecision(candidate, human.data.reason), authorityRef = "user:http-review:" + human.id;
    check(Object.keys(human).sort().join() === "action,artifactSha256,at,caseId,data,id,runId,schema,source,verificationRef" &&
      human.action === "revision-abandon" && human.id === revisionCandidateAbandonId(requestId, "human") && human.caseId === decision.caseId &&
      human.runId === decision.runId && human.artifactSha256 === decision.artifactSha256 && human.verificationRef === decision.verificationRef &&
      same(human.data, { validationResultRef: decision.resultReceiptRef, reason: decision.reason }) &&
      Date.parse(candidate.completed.at) <= Date.parse(human.at), "human abandonment authority differs");
    if (saved) check(saved.receipt.action === "abandon" && scoped(ctx, saved.receipt, candidate.request.source.revision) &&
      same(saved.receipt.data, { validationResultRef: candidate.resultReceiptRef, validationWorkId: candidate.request.work.id,
        validationClaimKey: candidate.request.claimKey, authorityRef }) && Date.parse(human.at) <= Date.parse(saved.receipt.at), "server abandonment authority differs");
    await assertRevisionCandidateNotCommitted(ctx, proofs, candidate);
    return { candidate, human, authorityRef, receipt: saved?.receipt ?? null, evidenceRef: saved?.evidenceRef ?? null };
  }));
}
