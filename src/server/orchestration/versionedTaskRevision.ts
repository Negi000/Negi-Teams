// Immutable local revision evidence. This reader grants neither a model turn
// nor a revision writer; model correction requires its own dispatch authority.
import { join, resolve } from "node:path";
import { HumanReviewProofStore, isReviewRequestId, type TaskResultRevisionReceipt } from "./humanReviewProof.ts";
import { canonicalTaskBindingJson, canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { parseVersionedTaskExecutionConfig, type VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { parseVersionedTaskContract, type VersionedContractRef, type VersionedTaskVerifier } from "./versionedTaskLedger.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { readOriginalVersionedTaskReview, readVersionedReviewFile, parseVersionedGitResult,
  assertVersionedVerificationSummary, versionedTaskReviewContent, type VersionedGitResult } from "./versionedTaskReview.ts";
import { reduceReview, type ReviewArtifact, type ReviewEvent, type ReviewState } from "./reviewChain.ts";
import { readReviewFeedback, reviewFeedbackSourceHash, type RegisteredReviewCase } from "./reviewService.ts";
import { versionedTaskScheduledWork, versionedTaskRevisionWorkFromId, versionedTaskSchedulerEvent,
  type VersionedSchedulerRevisionVerifier, type VersionedSchedulerCandidateAbandonVerifier } from "./scheduler.ts";
import { pathsOutsideScope } from "./vaultTaskContract.ts";
import { readVersionedTaskRevisionCandidate, adoptedRevisionEvidence, type VerifiedRevisionCandidate } from "./versionedTaskRevisionCandidate.ts";
import { revisionCommitId, revisionAdoptionPhaseId } from "./versionedTaskRevisionIdentity.ts";
import { readRevisionCandidateAbandonment, type VerifiedRevisionCandidateAbandonment } from "./versionedTaskRevisionAbandonment.ts";

const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("V2 Task revision: " + reason); }
function fields(raw: unknown, keys: string[]) {
  check(raw && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).sort().join() === keys.sort().join(), "fields invalid");
  return raw as Record<string, unknown>;
}
const digest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 4096 && !/[\0\r\n]/.test(value);
const ref = (value: unknown): value is string => text(value) && /^.+#sha256=[a-f0-9]{64}$/.test(value);
const pathOf = (reference: string) => reference.slice(0, reference.lastIndexOf("#sha256="));
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function named(reference: string, root: string, name: string) { check(pathOf(reference) === join(root, name), "immutable file name differs"); }

export interface VersionedTaskRevisionPayload {
  schema: "negi-task-revision-payload/2" | "negi-task-revision-payload/3"; adoptionRequestId?: string; mode: "local_adoption" | "model_correction";
  modelCorrectionResultRef?: string;
  runId: string; configSha256: string; bindingHash: string; revision: number;
  originalManifestRef: string; fromRevisionRef: string | null; fromArtifactRef: string; fromEvidenceRef: string;
  pin: { profileHash: string; accountRef: string; permissionPolicySha256: string; baseSha: string };
  feedback: { prefixRef: string; sha256: string; ids: string[] };
  resultRef: string; artifactRef: string; evidenceRef: string;
  validation: { workId: string; claimKey: string; resultReceiptRef?: string };
}
export interface VersionedTaskRevisionJournal {
  schema: "negi-task-revision-journal/2"; payloadRef: string; adoptionRef: string;
}
export function parseVersionedTaskRevisionPayload(raw: unknown): VersionedTaskRevisionPayload {
  const row = fields(raw, ["schema", "mode", "runId", "configSha256", "bindingHash", "revision", "originalManifestRef", "fromRevisionRef",
    "fromArtifactRef", "fromEvidenceRef", "pin", "feedback", "resultRef", "artifactRef", "evidenceRef", "validation",
    ...((raw as VersionedTaskRevisionPayload)?.schema === "negi-task-revision-payload/3" ? ["adoptionRequestId"] : []),
    ...((raw as VersionedTaskRevisionPayload)?.mode === "model_correction" ? ["modelCorrectionResultRef"] : [])]);
  check(["negi-task-revision-payload/2", "negi-task-revision-payload/3"].includes(row.schema as string) &&
    (row.mode === "local_adoption" || row.mode === "model_correction" && row.schema === "negi-task-revision-payload/3" && ref(row.modelCorrectionResultRef)), "revision mode or model evidence unsupported");
  check(text(row.runId) && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(row.runId) && digest(row.configSha256) && digest(row.bindingHash) &&
    Number.isSafeInteger(row.revision) && Number(row.revision) >= 1 && Number(row.revision) <= 99 &&
    [row.originalManifestRef, row.fromArtifactRef, row.resultRef, row.artifactRef, row.evidenceRef].every(ref) &&
    (row.fromRevisionRef === null || ref(row.fromRevisionRef)) && text(row.fromEvidenceRef), "identity or reference invalid");
  const pin = fields(row.pin, ["profileHash", "accountRef", "permissionPolicySha256", "baseSha"]);
  check(digest(pin.profileHash) && digest(pin.permissionPolicySha256) && typeof pin.accountRef === "string" && /^account-[a-f0-9]{64}$/.test(pin.accountRef) &&
    typeof pin.baseSha === "string" && /^[a-f0-9]{40}$/.test(pin.baseSha), "fixed pin invalid");
  const feedback = fields(row.feedback, ["prefixRef", "sha256", "ids"]), validation = fields(row.validation, ["workId", "claimKey", ...(row.schema === "negi-task-revision-payload/3" ? ["resultReceiptRef"] : [])]);
  if (row.schema === "negi-task-revision-payload/3") check(isReviewRequestId(row.adoptionRequestId) && row.adoptionRequestId === row.adoptionRequestId.toLowerCase() &&
    text(validation.resultReceiptRef), "candidate adoption identity missing");
  check(ref(feedback.prefixRef) && digest(feedback.sha256) && Array.isArray(feedback.ids) && feedback.ids.length > 0 && feedback.ids.length <= 20 &&
    feedback.ids.every(text) && same(feedback.ids, [...new Set(feedback.ids)].sort()), "correction set invalid");
  const validationPrefix = `${row.runId}:local-revision-${row.revision}`;
  check(text(validation.workId) && (validation.workId === validationPrefix || validation.workId.startsWith(validationPrefix + "-check-") &&
    /^([1-9]|[1-9][0-9])$/.test(validation.workId.slice((validationPrefix + "-check-").length))) && text(validation.claimKey), "validation identity invalid");
  return structuredClone(row) as unknown as VersionedTaskRevisionPayload;
}
export function parseVersionedTaskRevisionJournal(raw: unknown): VersionedTaskRevisionJournal {
  const row = fields(raw, ["schema", "payloadRef", "adoptionRef"]);
  check(row.schema === "negi-task-revision-journal/2" && ref(row.payloadRef) && text(row.adoptionRef), "journal invalid");
  return structuredClone(row) as unknown as VersionedTaskRevisionJournal;
}
export interface VersionedTaskRevisionContext {
  config: VersionedTaskExecutionConfig; configSha256: string; title: string; contract: VersionedContractRef;
}
export interface VersionedTaskRevisionReader {
  verifyTask: VersionedTaskVerifier;
  verifyScheduler: VersionedSchedulerRevisionVerifier;
  verifySchedulerCandidateAbandon: VersionedSchedulerCandidateAbandonVerifier;
  readCandidateAbandonment(resultReceiptRef: string): Promise<VerifiedRevisionCandidateAbandonment | null>;
  read(journalRef: string, verificationRef: string): Promise<VerifiedVersionedTaskRevision>;
  /** Static signed commit authentication before any metadata replay. */
  readCommitted(commitRef: string): Promise<VerifiedVersionedTaskRevision>;
}
export interface VerifiedVersionedTaskRevision {
  payload: VersionedTaskRevisionPayload; journal: VersionedTaskRevisionJournal; journalRef: string;
  verificationRef: string; verification: TaskResultRevisionReceipt; candidate?: VerifiedRevisionCandidate;
  /** Derived from signed immutable evidence; never overwrites the first manifest. */
  manifest: VersionedTaskRevisionReviewManifest; result: VersionedGitResult; artifacts: ReviewArtifact[];
}
export interface VersionedTaskRevisionReviewManifest {
  schema: "negi-task-revision-review/2"; runId: string; configSha256: string; bindingHash: string; revision: number;
  journalRef: string; adoptionRef: string; verificationRef: string; resultRef: string; artifactRef: string;
  review: RegisteredReviewCase;
}
export function versionedTaskRevisionReader(options: {
  proofs: HumanReviewProofStore;
  humanProofs: Pick<HumanReviewProofStore, "read" | "withTaskAuthority">;
  /** Must authenticate original signed registration/config/contract/plan. It
   * must not read the scheduler or resolve today's model defaults. */
  loadRun(runId: string): Promise<VersionedTaskRevisionContext>;
}): VersionedTaskRevisionReader { return implementation(Object.freeze({ ...options })); }

function implementation(options: {
  proofs: HumanReviewProofStore; humanProofs: Pick<HumanReviewProofStore, "read" | "withTaskAuthority">;
  loadRun(runId: string): Promise<VersionedTaskRevisionContext>;
}) {
  const withAuthority = <T>(operation: () => Promise<T>) => options.proofs.withTaskAuthority(() => options.humanProofs.withTaskAuthority(operation));
  async function context(runId: string) {
    const value = await options.loadRun(runId), config = parseVersionedTaskExecutionConfig(value.config);
    check(config.runId === runId && digest(value.configSha256) && text(value.title) && value.title.length <= 200 &&
      resolve(config.approvedPlan.proofDirectory) === resolve(options.proofs.root), "original context or proof authority differs");
    return { ...value, config, contract: parseVersionedTaskContract(value.contract, config.binding) };
  }
  async function scope(receipt: TaskResultRevisionReceipt, ctx: VersionedTaskRevisionContext, revision: number, action: TaskResultRevisionReceipt["action"]) {
    check(receipt.action === action && receipt.runId === ctx.config.runId && receipt.configSha256 === ctx.configSha256 &&
      receipt.bindingHash === ctx.config.binding.hash && receipt.revision === revision, "receipt scope differs");
  }
  async function readPrefix(payload: VersionedTaskRevisionPayload, ctx: VersionedTaskRevisionContext, original: Awaited<ReturnType<typeof readOriginalVersionedTaskReview>>,
    previous: { artifactRef: string; evidenceRef: string }, verification: TaskResultRevisionReceipt, published: boolean) {
    const snapshot = fields(JSON.parse((await readTaskArtifactRef(ctx.config.outputDir, payload.feedback.prefixRef, 200_000)).toString("utf8")), ["schema", "events"]);
    check(snapshot.schema === "negi-task-review-prefix/2" && Array.isArray(snapshot.events) && snapshot.events.length >= 3 && snapshot.events.length <= 1000,
      "review prefix invalid");
    const events = snapshot.events as ReviewEvent[];
    let state: ReviewState | null = null;
    const seen = new Set<string>();
    for (const event of events) {
      check(!seen.has(event.key) && !["accept", "revoke"].includes(event.action.type), "accepted, revoked or duplicate review prefix");
      seen.add(event.key); state = reduceReview(state, event);
    }
    const manifest = original.manifest;
    check(state && state.caseId === manifest.review.id && state.runId === ctx.config.runId && state.artifacts.length === payload.revision &&
      state.artifacts[0].sha256 === manifest.review.verifiedArtifactSha256 && state.artifacts[0].ref === pathOf(manifest.artifactRef) &&
      state.artifacts.every(artifact => artifact.objectiveId === ctx.config.runId) && state.artifacts.at(-1)!.ref === pathOf(previous.artifactRef) &&
      state.artifacts.at(-1)!.sha256 === previous.artifactRef.slice(-64) && state.verification?.outcome === "passed" &&
      state.verification.artifactSha256 === previous.artifactRef.slice(-64) && state.verification.evidenceRef === pathOf(previous.evidenceRef),
      "review prefix differs from previous result");
    if (published) {
    const current = (await readVersionedReviewFile(manifest.review.ledgerPath, 2_000_000)).toString("utf8");
    check(current.endsWith("\n"), "review history has incomplete tail");
    const actual = current.split("\n").filter(Boolean).map(line => JSON.parse(line) as ReviewEvent);
    check(same(actual.slice(0, events.length), events), "adopted review prefix replaced or removed");
    const revise = actual[events.length], verified = actual[events.length + 1];
    check(revise?.key === `task-revision:${payload.revision}:review` && revise.at === verification.at &&
      same(revise.action, { type: "revise", fromSha256: previous.artifactRef.slice(-64), feedbackIds: payload.feedback.ids,
        sameObjective: true, artifact: { ref: pathOf(payload.artifactRef), sha256: payload.artifactRef.slice(-64), objectiveId: ctx.config.runId } }) &&
      verified?.key === `task-revision:${payload.revision}:verify` && verified.at === verification.at &&
      same(verified.action, { type: "verify", artifactSha256: payload.artifactRef.slice(-64), evidenceRef: pathOf(payload.evidenceRef), outcome: "passed" }),
      "revision publication missing or feedback changed before publication");
    }
    const views: Array<Awaited<ReturnType<typeof readReviewFeedback>>> = [];
    const byId = new Map(events.flatMap(event => event.action.type === "feedback" ? [[event.action.feedback.id, event] as const] : []));
    for (const entry of state.feedback) views.push(await readReviewFeedback(options.humanProofs, entry, manifest.review, state.runId, byId.get(entry.id)));
    check(reviewFeedbackSourceHash(state.caseId, state, views) === payload.feedback.sha256, "adopted feedback bytes or authority changed");
    const pending = state.feedback.filter(entry => entry.targetSha256 === previous.artifactRef.slice(-64) && entry.kind === "correction" &&
      (entry.source === "agent" || entry.scope === "current_task"));
    check(same(pending.map(entry => entry.id).sort(), payload.feedback.ids) && pending.every(entry => {
      const view = views.find(view => view.id === entry.id)!;
      return view.text !== null && (entry.source === "agent" || view.authenticated);
    }) && !state.feedback.some(entry => entry.targetSha256 === previous.artifactRef.slice(-64) && entry.kind === "new_requirement" && entry.scope === "current_task"),
      "unresolved corrections or new requirements differ; new contract required");
  }
  async function readChain(journalRef: string, verificationRef: string, ctx: VersionedTaskRevisionContext, depth = 0, published = true): Promise<VerifiedVersionedTaskRevision> {
    check(depth < 99, "revision chain exceeds bound");
    const journal = parseVersionedTaskRevisionJournal(JSON.parse((await readTaskArtifactRef(ctx.config.outputDir, journalRef, 32_000)).toString("utf8")));
    const payload = parseVersionedTaskRevisionPayload(JSON.parse((await readTaskArtifactRef(ctx.config.outputDir, journal.payloadRef, 32_000)).toString("utf8")));
    const config = ctx.config, binding = config.binding;
    check(payload.runId === config.runId && payload.configSha256 === ctx.configSha256 && payload.bindingHash === binding.hash &&
      same(payload.pin, { profileHash: binding.roles.implementer.profile.hash, accountRef: binding.roles.implementer.profile.accountRef,
        permissionPolicySha256: binding.permissionPolicy.sha256, baseSha: binding.baseSha }), "original fixed pin differs");
    const artifactRoot = payload.schema === "negi-task-revision-payload/3" ? join(config.outputDir, "revision-adoptions", payload.adoptionRequestId!) : config.outputDir;
    named(payload.originalManifestRef, config.outputDir, "review-manifest.json");
    for (const [reference, name] of [[journalRef, `revision-journal-r${payload.revision}.json`], [journal.payloadRef, `revision-payload-r${payload.revision}.json`],
      [payload.feedback.prefixRef, `review-prefix-r${payload.revision}.json`], [payload.resultRef, `verified-git-result-r${payload.revision}.json`],
      [payload.artifactRef, `review-result-r${payload.revision}.md`], [payload.evidenceRef, `verification-r${payload.revision}.json`]]) named(reference, artifactRoot, name);
    const adoption = await options.proofs.readTaskResultRevisionReceipt(journal.adoptionRef);
    const verification = await options.proofs.readTaskResultRevisionReceipt(verificationRef);
    await scope(adoption, ctx, payload.revision, "adoption"); await scope(verification, ctx, payload.revision, "verification");
    check(adoption.data.payloadRef === journal.payloadRef && same(verification.data, { journalRef, evidenceRef: payload.evidenceRef,
      validationWorkId: payload.validation.workId, validationClaimKey: payload.validation.claimKey }) && Date.parse(adoption.at) <= Date.parse(verification.at),
      "signed adoption or verification relation differs");
    const original = await readOriginalVersionedTaskReview(config, ctx.configSha256, ctx.title, ctx.contract, options.proofs);
    check(same(JSON.parse((await readTaskArtifactRef(config.outputDir, payload.originalManifestRef, 16_000)).toString("utf8")), original.manifest),
      "original manifest differs");
    let previous = { artifactRef: original.manifest.artifactRef,
      evidenceRef: `${original.manifest.review.evidencePath}#sha256=${original.manifest.review.evidenceSha256}`, verificationRef: original.verificationRef };
    let artifacts: ReviewArtifact[] = [{ ref: pathOf(previous.artifactRef), sha256: previous.artifactRef.slice(-64), objectiveId: config.runId }];
    if (payload.revision > 1) {
      check(payload.fromRevisionRef, "previous revision missing");
      const prior = await readChain(payload.fromRevisionRef, payload.fromEvidenceRef, ctx, depth + 1, published);
      check(prior.payload.revision + 1 === payload.revision && prior.payload.originalManifestRef === payload.originalManifestRef, "revision gap, fork or rollback");
      previous = { artifactRef: prior.payload.artifactRef, evidenceRef: prior.payload.evidenceRef, verificationRef: prior.verificationRef };
      artifacts = prior.artifacts;
    } else check(payload.fromRevisionRef === null, "first revision cannot have a predecessor");
    check(payload.fromArtifactRef === previous.artifactRef && payload.fromEvidenceRef === previous.verificationRef &&
      payload.artifactRef.slice(-64) !== previous.artifactRef.slice(-64), "previous result or evidence differs");
    const authorityId = /^user:http-review:([a-f0-9-]{36})$/.exec(adoption.data.authorityRef)?.[1];
    const human = authorityId ? await options.humanProofs.read(authorityId) : null;
    check(human && human.action === "revision-adopt" && human.caseId === original.manifest.review.id && human.runId === config.runId &&
      human.artifactSha256 === previous.artifactRef.slice(-64) && human.verificationRef === previous.verificationRef &&
      same(human.data, { payloadRef: journal.payloadRef }) && Date.parse(human.at) <= Date.parse(adoption.at), "human adoption authority missing or differs");
    const result = parseVersionedGitResult(JSON.parse((await readTaskArtifactRef(config.outputDir, payload.resultRef, 200_000)).toString("utf8")));
    check(result.baseSha === binding.baseSha && result.files.length > 0 && !pathsOutsideScope(result.files.map(file => file.path), ctx.contract.scope!.allowedPaths).length,
      "cumulative result escaped original base or scope");
    const candidate = payload.schema === "negi-task-revision-payload/3" ?
      await readVersionedTaskRevisionCandidate(ctx, options.proofs, options.humanProofs, payload.validation.resultReceiptRef!) : undefined;
    if (candidate) {
      check(!await readRevisionCandidateAbandonment(ctx, options.proofs, options.humanProofs, candidate), "candidate abandoned; adoption forbidden");
      const source = candidate.request.source;
      check(candidate.candidate.outcome === "passed" && source.revision === payload.revision && source.fromRevisionRef === payload.fromRevisionRef &&
        source.fromArtifactRef === payload.fromArtifactRef && source.fromEvidenceRef === payload.fromEvidenceRef &&
        source.feedbackSha256 === payload.feedback.sha256 && same(source.feedbackIds, payload.feedback.ids) &&
        candidate.request.work.id === payload.validation.workId && candidate.request.claimKey === payload.validation.claimKey &&
        (await readTaskArtifactRef(config.outputDir, payload.resultRef, 200_000)).equals(candidate.resultBytes) &&
        (await readTaskArtifactRef(config.outputDir, payload.feedback.prefixRef, 200_000)).equals(candidate.prefixBytes) &&
        Date.parse(candidate.completed.at) <= Date.parse(human.at) &&
        (payload.mode === "model_correction" ? candidate.correction?.resultReceiptRef === payload.modelCorrectionResultRef : !candidate.correction), "adopted candidate differs");
      check(adoption.id === revisionAdoptionPhaseId(payload.adoptionRequestId!, "adoption") &&
        verification.id === revisionAdoptionPhaseId(payload.adoptionRequestId!, "verification"), "adoption publication identity differs");
      const prepared = await options.proofs.readTaskResultRevisionReceiptById(revisionAdoptionPhaseId(payload.adoptionRequestId!, "prepared"));
      check(prepared, "signed preparation missing"); await scope(prepared.receipt, ctx, payload.revision, "prepared");
      named(prepared.receipt.data.preparedRef, artifactRoot, "prepared.json");
      const preparedRecord = JSON.parse((await readTaskArtifactRef(config.outputDir, prepared.receipt.data.preparedRef, 32_000)).toString("utf8"));
      check(same(preparedRecord, { schema: "negi-task-revision-prepared/1", adoptionRequestId: payload.adoptionRequestId, runId: config.runId,
        configSha256: ctx.configSha256, bindingHash: binding.hash, revision: payload.revision,
        candidateResultReceiptRef: candidate.resultReceiptRef, payloadRef: journal.payloadRef }) &&
        Date.parse(candidate.completed.at) <= Date.parse(prepared.receipt.at) && Date.parse(prepared.receipt.at) <= Date.parse(human.at), "signed preparation differs");
      const committed = await options.proofs.readTaskResultRevisionReceiptById(revisionCommitId(ctx, payload.revision));
      check(committed, "signed commit missing"); await scope(committed.receipt, ctx, payload.revision, "commit");
      check(same(committed.receipt.data, { journalRef, verificationRef }) && Date.parse(verification.at) <= Date.parse(committed.receipt.at), "signed commit differs");
    }
    const evidence = await readTaskArtifactRef(config.outputDir, payload.evidenceRef);
    if (candidate) check(evidence.equals(adoptedRevisionEvidence(candidate)), "canonical candidate evidence differs");
    const summary = assertVersionedVerificationSummary(config, ctx.contract, result, evidence);
    check(summary.resultSha256 === payload.resultRef.slice(-64) && summary.validationWorkId === payload.validation.workId &&
      summary.validationClaimKey === payload.validation.claimKey && summary.modelTurnStarted === (payload.mode === "model_correction") &&
      (payload.mode !== "model_correction" || summary.modelCorrectionResultRef === payload.modelCorrectionResultRef), "fixed revision verification differs");
    check((await readTaskArtifactRef(config.outputDir, payload.artifactRef, 100_000)).toString("utf8") ===
      versionedTaskReviewContent(config, ctx.title, { contract: ctx.contract }, result, evidence), "revision preview differs from fixed result");
    await readPrefix(payload, ctx, original, previous, verification, published);
    const manifest: VersionedTaskRevisionReviewManifest = { schema: "negi-task-revision-review/2", runId: config.runId,
      configSha256: ctx.configSha256, bindingHash: binding.hash, revision: payload.revision, journalRef, adoptionRef: journal.adoptionRef,
      verificationRef, resultRef: payload.resultRef, artifactRef: payload.artifactRef,
      review: { ...original.manifest.review, verifiedArtifactSha256: payload.artifactRef.slice(-64),
        evidencePath: pathOf(payload.evidenceRef), evidenceSha256: payload.evidenceRef.slice(-64) } };
    return { payload, journal, journalRef, verificationRef, verification, manifest, result, ...(candidate ? { candidate } : {}),
      artifacts: [...artifacts, { ref: pathOf(payload.artifactRef), sha256: payload.artifactRef.slice(-64), objectiveId: config.runId }] };
  }
  const read = async (journalRef: string, verificationRef: string) => withAuthority(async () => {
    const receipt = await options.proofs.readTaskResultRevisionReceipt(verificationRef);
    return readChain(journalRef, verificationRef, await context(receipt.runId));
  });
  const verifyTask: VersionedTaskVerifier = async ({ state, event, events }) => {
    if (!state || event.action.type !== "reverify_result") return false;
    const action = event.action;
    return withAuthority(async () => {
      const ctx = await context(state.runId), value = await readChain(action.revisionRef, action.evidenceRef, ctx), payload = value.payload;
      return state.status === "ready_for_review" && state.acceptedBy === null && same(state.binding, ctx.config.binding) &&
        state.configSha256 === ctx.configSha256 && same(state.contract, ctx.contract) && payload.revision === (state.resultRevisions?.length ?? 0) + 1 &&
        payload.fromRevisionRef === (state.resultRevisions?.at(-1)?.revisionRef ?? null) && payload.fromEvidenceRef === state.verification?.evidenceRef &&
        action.fromEvidenceRef === payload.fromEvidenceRef && (!value.candidate || canonicalTaskBindingHash(events) === value.candidate.request.source.taskSha256) &&
        event.at === value.verification.at && event.key === `task-revision:${payload.revision}:verify`;
    });
  };
  const verifyScheduler: VersionedSchedulerRevisionVerifier = async ({ path, state, event }) => withAuthority(async () => {
    const verification = await options.proofs.readTaskResultRevisionReceipt(event.action.evidenceRef), ctx = await context(event.action.workId);
    const value = await readChain(verification.data.journalRef, event.action.evidenceRef, ctx), payload = value.payload;
    const parent = state.entries.find(entry => entry.work.id === ctx.config.runId), child = state.entries.find(entry => entry.work.id === payload.validation.workId);
    const expected = versionedTaskScheduledWork(ctx.config, ctx.configSha256);
    return normalized(path) === normalized(ctx.config.schedulerPath) && parent?.status === "verified" && same(parent.work, expected) && parent.evidenceRef === payload.fromEvidenceRef &&
      child?.status === "running" && child.claimKey === payload.validation.claimKey && same(child.work, versionedTaskRevisionWorkFromId(expected, payload.validation.workId)) &&
      event.action.validationWorkId === payload.validation.workId && event.at === value.verification.at && event.key === `task-revision:${payload.revision}:revalidate`;
  });
  const readCommitted = (commitRef: string) => withAuthority(async () => {
    const commit = await options.proofs.readTaskResultRevisionReceipt(commitRef), ctx = await context(commit.runId);
    await scope(commit, ctx, commit.revision, "commit");
    check(commit.id === revisionCommitId(ctx, commit.revision), "commit publication identity differs");
    const value = await readChain(commit.data.journalRef, commit.data.verificationRef, ctx, 0, false);
    check(value.payload.schema === "negi-task-revision-payload/3" && value.payload.revision === commit.revision, "committed revision identity differs");
    return value;
  });
  const readCandidateAbandonment = (resultReceiptRef: string) => withAuthority(async () => {
    const receipt = await options.proofs.readTaskResultRevisionReceipt(resultReceiptRef), ctx = await context(receipt.runId);
    const candidate = await readVersionedTaskRevisionCandidate(ctx, options.proofs, options.humanProofs, resultReceiptRef);
    return readRevisionCandidateAbandonment(ctx, options.proofs, options.humanProofs, candidate);
  });
  const verifySchedulerCandidateAbandon: VersionedSchedulerCandidateAbandonVerifier = async ({ path, state, event }) => withAuthority(async () => {
    const receipt = await options.proofs.readTaskResultRevisionReceipt(event.action.evidenceRef), ctx = await context(receipt.runId);
    await scope(receipt, ctx, receipt.revision, "abandon");
    const candidate = await readVersionedTaskRevisionCandidate(ctx, options.proofs, options.humanProofs, receipt.data.validationResultRef);
    const abandoned = await readRevisionCandidateAbandonment(ctx, options.proofs, options.humanProofs, candidate);
    const parent = state.entries.find(entry => entry.work.id === ctx.config.runId), child = state.entries.find(entry => entry.work.id === candidate.request.work.id);
    const expected = versionedTaskScheduledWork(ctx.config, ctx.configSha256);
    return Boolean(normalized(path) === normalized(ctx.config.schedulerPath) && parent && same(parent.work, expected) && child &&
      ["running", "needs_reconciliation"].includes(child.status) && child.claimKey === candidate.request.claimKey && same(child.work, candidate.request.work) &&
      same(child.work, versionedTaskRevisionWorkFromId(expected, child.work.id)) && abandoned?.evidenceRef === event.action.evidenceRef &&
      abandoned.receipt && same(event, versionedTaskSchedulerEvent(candidate.request.work, `revision-validation:${candidate.request.requestId}:abandon`, abandoned.receipt.at,
        { type: "abandon_revision_candidate", workId: child.work.id, evidenceRef: abandoned.evidenceRef! })));
  });
  return { read, readCommitted, verifyTask, verifyScheduler, readCandidateAbandonment, verifySchedulerCandidateAbandon };
}
