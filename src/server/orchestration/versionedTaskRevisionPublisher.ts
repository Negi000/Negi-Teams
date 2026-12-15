// Trusted host local-adoption producer. Browser/model input cannot supply a
// config, command, profile or receipt writer. Human adoption remains external.
import { createHash } from "node:crypto";
import { TaskExecutionTrace } from "../taskExecutionTrace.ts";
import type { BigIntStats } from "node:fs";
import { link, lstat, mkdir, open, readdir, realpath, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isReviewRequestId, type HumanReviewReceipt } from "./humanReviewProof.ts";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { parseVersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { openVersionedTaskLedger, type VersionedTaskRunnerOptions } from "./versionedTaskRunner.ts";
import { assertVersionedTaskEvent, reduceVersionedTask, versionedTaskEvent, type VersionedTaskEvent, type VersionedTaskSnapshot } from "./versionedTaskLedger.ts";
import { versionedTaskScheduledWork, versionedTaskSchedulerEvent } from "./scheduler.ts";
import { FileReviewChain, type ReviewEvent } from "./reviewChain.ts";
import { readVersionedReviewFile, versionedTaskReviewContent } from "./versionedTaskReview.ts";
import { type LocalReviewService } from "./reviewService.ts";
import { parseVersionedTaskRevisionPayload, type VersionedTaskRevisionContext,
  type VersionedTaskRevisionReader, type VerifiedVersionedTaskRevision } from "./versionedTaskRevision.ts";
import { adoptedRevisionEvidence, readVersionedTaskRevisionCandidate, type VerifiedRevisionCandidate } from "./versionedTaskRevisionCandidate.ts";
import { versionedTaskRevisionValidator } from "./versionedTaskRevisionValidation.ts";
import { revisionAdoptionPhaseId, revisionCommitId } from "./versionedTaskRevisionIdentity.ts";
import { revisionCandidateAbandonId, revisionPublicationRepairId } from "./versionedTaskRevisionIdentity.ts";
import { assertRevisionCandidateNotCommitted, readRevisionCandidateAbandonment, revisionCandidateAbandonmentDecision } from "./versionedTaskRevisionAbandonment.ts";
import { captureExpectedAppend, expectedAppendBase, expectedAppendPlan, assertExpectedAppendPlan, withExpectedAppendLocks,
  type ExpectedAppendCapture, type ExpectedAppendPlan } from "./expectedJournalAppend.ts";
import type { TaskRevisionPublicationRepairInspection } from "../../shared/taskRevisionPublicationRepairs.ts";

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const pathOf = (ref: string) => ref.slice(0, ref.lastIndexOf("#sha256="));
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const reference = (path: string, value: Buffer) => `${path}#sha256=${hash(value)}`;
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("V2 revision publication: " + reason); }
function uuid(value: string) { check(isReviewRequestId(value) && value === value.toLowerCase(), "adoption ID invalid"); }
async function directory(path: string) {
  const stat = await lstat(path), actual = await realpath(path), expected = resolve(path);
  check(stat.isDirectory() && !stat.isSymbolicLink() && (process.platform === "win32" ? actual.toLowerCase() === expected.toLowerCase() : actual === expected), "directory alias");
}
async function reservedFile(path: string, links: number) {
  const before = await lstat(path, { bigint: true }), actual = await realpath(path), expected = resolve(path);
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === BigInt(links) && before.size <= 200_000n &&
    (process.platform === "win32" ? actual.toLowerCase() === expected.toLowerCase() : actual === expected), "publication reservation unsafe");
  const file = await open(path, "r");
  const equal = (stat: BigIntStats) => stat.isFile() && stat.dev === before.dev && stat.ino === before.ino && stat.nlink === BigInt(links) &&
    stat.size === before.size && stat.mtimeNs === before.mtimeNs && stat.ctimeNs === before.ctimeNs;
  let content: Buffer;
  try {
    check(equal(await file.stat({ bigint: true })), "publication reservation changed");
    const buffer = Buffer.alloc(200_001); let length = 0;
    while (length < buffer.length) { const part = await file.read(buffer, length, buffer.length - length, length); if (!part.bytesRead) break; length += part.bytesRead; }
    check(length === Number(before.size), "publication reservation size changed"); content = buffer.subarray(0, length);
    check(equal(await file.stat({ bigint: true })), "publication reservation changed");
  }
  finally { await file.close(); }
  const after = await lstat(path, { bigint: true });
  check(!after.isSymbolicLink() && equal(after) && await realpath(path) === actual, "publication reservation changed");
  return { stat: before, content };
}
async function removeReservation(path: string, saved: Awaited<ReturnType<typeof reservedFile>>, links: number) {
  const current = await reservedFile(path, links);
  check(current.stat.dev === saved.stat.dev && current.stat.ino === saved.stat.ino && current.content.equals(saved.content), "publication reservation changed before cleanup");
  await unlink(path);
}
/** The source gate owns this deterministic reservation. Repair only exact
 * expected bytes or an interrupted prefix; unknown files remain a hold. */
async function publishFile(path: string, value: Buffer) {
  check(value.length <= 200_000, "publication file exceeds bound");
  const temporary = path + ".pending";
  let final: BigIntStats | null = null;
  try { final = await lstat(path, { bigint: true }); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  if (final?.nlink === 2n) {
    const committed = await reservedFile(path, 2), pending = await reservedFile(temporary, 2);
    check(committed.stat.dev === pending.stat.dev && committed.stat.ino === pending.stat.ino && committed.content.equals(value) &&
      pending.content.equals(value), "publication link reservation differs");
    await removeReservation(temporary, pending, 2);
  } else if (!final) {
    let pending: Awaited<ReturnType<typeof reservedFile>> | null = null;
    try { pending = await reservedFile(temporary, 1); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (pending && !pending.content.equals(value)) {
      check(pending.content.length < value.length && pending.content.equals(value.subarray(0, pending.content.length)), "publication reservation conflicts");
      await removeReservation(temporary, pending, 1); pending = null;
    }
    if (!pending) {
      const file = await open(temporary, "wx", 0o600);
      try { await file.writeFile(value); await file.sync(); } finally { await file.close(); }
    }
    const saved = await reservedFile(temporary, 1); check(saved.content.equals(value), "publication reservation differs");
    await link(temporary, path);
    const linked = await reservedFile(temporary, 2), committed = await reservedFile(path, 2);
    check(linked.stat.dev === saved.stat.dev && linked.stat.ino === saved.stat.ino && committed.stat.dev === linked.stat.dev &&
      committed.stat.ino === linked.stat.ino && linked.content.equals(value) && committed.content.equals(value), "publication link changed");
    await removeReservation(temporary, linked, 2);
  }
  check((await readVersionedReviewFile(path, 200_000)).equals(value), "immutable file conflicts; reconciliation required");
  return reference(path, value);
}
interface PreparedRevision {
  schema: "negi-task-revision-prepared/1"; adoptionRequestId: string; runId: string; configSha256: string; bindingHash: string;
  revision: number; candidateResultReceiptRef: string; payloadRef: string;
}
interface PublicationRepairPlan {
  schema: "negi-task-revision-publication-repair/1"; commitRef: string; targetKind: "review" | "task";
  eventKeys: string[]; append: ExpectedAppendPlan;
}
export interface VersionedTaskRevisionPublicationView {
  adoptionRequestId: string; revision: number; payloadRef: string; preparedRef: string; preparedReceiptRef: string;
  validationWorkId: string; status: "prepared" | "published"; commitRef: string | null;
  humanAdoption: string | null; modelTurnStarted: boolean;
  /** The Review identity authenticated by committed publication recovery. */
  reviewId: string | null;
}
function derivation(ctx: VersionedTaskRevisionContext, adoptionRequestId: string, candidate: VerifiedRevisionCandidate) {
  uuid(adoptionRequestId); const revision = candidate.request.source.revision, source = candidate.request.source;
  const root = join(ctx.config.outputDir, "revision-adoptions", adoptionRequestId), evidence = adoptedRevisionEvidence(candidate);
  const resultRef = reference(join(root, `verified-git-result-r${revision}.json`), candidate.resultBytes);
  const evidenceRef = reference(join(root, `verification-r${revision}.json`), evidence);
  const prefixRef = reference(join(root, `review-prefix-r${revision}.json`), candidate.prefixBytes);
  const artifact = Buffer.from(versionedTaskReviewContent(ctx.config, ctx.title, { contract: ctx.contract }, candidate.result, evidence));
  const artifactRef = reference(join(root, `review-result-r${revision}.md`), artifact), binding = ctx.config.binding;
  const originalManifestBytes = bytes(candidate.original.manifest);
  const payload = parseVersionedTaskRevisionPayload({ schema: "negi-task-revision-payload/3", mode: candidate.correction ? "model_correction" : "local_adoption", adoptionRequestId,
    ...(candidate.correction ? { modelCorrectionResultRef: candidate.correction.resultReceiptRef } : {}),
    runId: ctx.config.runId, configSha256: ctx.configSha256, bindingHash: binding.hash, revision,
    originalManifestRef: reference(join(ctx.config.outputDir, "review-manifest.json"), originalManifestBytes),
    fromRevisionRef: source.fromRevisionRef, fromArtifactRef: source.fromArtifactRef, fromEvidenceRef: source.fromEvidenceRef,
    pin: { profileHash: binding.roles.implementer.profile.hash, accountRef: binding.roles.implementer.profile.accountRef,
      permissionPolicySha256: binding.permissionPolicy.sha256, baseSha: binding.baseSha },
    feedback: { prefixRef, sha256: source.feedbackSha256, ids: source.feedbackIds }, resultRef, artifactRef, evidenceRef,
    validation: { workId: candidate.request.work.id, claimKey: candidate.request.claimKey, resultReceiptRef: candidate.resultReceiptRef } });
  const payloadBytes = bytes(payload), payloadRef = reference(join(root, `revision-payload-r${revision}.json`), payloadBytes);
  check(payloadBytes.length <= 32_000, "revision payload exceeds reader bound");
  const prepared: PreparedRevision = { schema: "negi-task-revision-prepared/1", adoptionRequestId, runId: ctx.config.runId,
    configSha256: ctx.configSha256, bindingHash: binding.hash, revision, candidateResultReceiptRef: candidate.resultReceiptRef, payloadRef };
  check(bytes(prepared).length <= 32_000 && evidence.length <= 200_000 && candidate.prefixBytes.length <= 200_000 &&
    candidate.resultBytes.length <= 200_000 && artifact.length <= 100_000, "revision preparation exceeds reader bound");
  const files: Array<[string, Buffer]> = [[resultRef, candidate.resultBytes], [prefixRef, candidate.prefixBytes], [evidenceRef, evidence],
    [artifactRef, artifact], [payloadRef, payloadBytes], [reference(join(root, "prepared.json"), bytes(prepared)), bytes(prepared)]];
  return { root, payload, payloadRef, prepared, preparedRef: files.at(-1)![0], files };
}
type PublisherOptions = { runner: VersionedTaskRunnerOptions; title: string; reviews: LocalReviewService; revisionReader: VersionedTaskRevisionReader;
  /** Wake the shared queue after a signed abandonment settles its own child.
   * This callback must not publish a new Task result or human acceptance. */
  candidateCapacityReleased: () => Promise<void> | void;
  /** Use the ordinary Task service's acknowledgeResultRevision(runId,
   * verificationRef), outside the source gate, to await authenticated current
   * Review installation and track origin notification separately. */
  registerCurrentReview: (revision: VerifiedVersionedTaskRevision) => Promise<void> };

export function versionedTaskRevisionPublisher(raw: PublisherOptions) {
  const trace = new TaskExecutionTrace();
  const options = { ...raw, runner: { ...raw.runner, config: parseVersionedTaskExecutionConfig(raw.runner.config),
    contract: structuredClone(raw.runner.contract), plan: structuredClone(raw.runner.plan), verifyResultRevision: raw.revisionReader.verifyTask } };
  const { runner, reviews, revisionReader } = options, { config, proofs, scheduler } = runner;
  check([revisionReader.read, revisionReader.readCommitted, revisionReader.readCandidateAbandonment, revisionReader.verifyTask,
    revisionReader.verifyScheduler, revisionReader.verifySchedulerCandidateAbandon, options.registerCurrentReview, options.candidateCapacityReleased]
    .every(value => typeof value === "function"), "matching revision readers and publication callback required");
  const ctx: VersionedTaskRevisionContext = { config, configSha256: runner.configSha256, contract: runner.contract, title: options.title };
  const humanProofs = reviews.revisionAuthority(), validator = versionedTaskRevisionValidator({ runner, title: options.title, reviews, revisionReader });
  const authority = <T>(operation: () => Promise<T>) => runner.admit(() => proofs.withTaskAuthority(() => humanProofs.withTaskAuthority(operation)));
  const receiptInput = (revision: number) => ({ runId: config.runId, configSha256: runner.configSha256, bindingHash: config.binding.hash, revision });
  const scoped = (receipt: { runId: string; configSha256: string; bindingHash: string; revision: number }, revision: number) => same(
    { runId: receipt.runId, configSha256: receipt.configSha256, bindingHash: receipt.bindingHash, revision: receipt.revision }, receiptInput(revision));
  async function prepared(adoptionRequestId: string) {
    return trace.measure("revision-prepared", () => preparedOnce(adoptionRequestId));
  }
  async function preparedOnce(adoptionRequestId: string) {
    uuid(adoptionRequestId);
    const signed = await proofs.readTaskResultRevisionReceiptById(revisionAdoptionPhaseId(adoptionRequestId, "prepared"));
    if (!signed) return null;
    check(signed.receipt.action === "prepared" && scoped(signed.receipt, signed.receipt.revision), "prepared authority differs");
    const saved = JSON.parse((await readTaskArtifactRef(config.outputDir, signed.receipt.data.preparedRef, 32_000)).toString("utf8")) as PreparedRevision;
    const candidate = await readVersionedTaskRevisionCandidate(ctx, proofs, humanProofs, saved.candidateResultReceiptRef);
    check(candidate.candidate.outcome === "passed", "failed candidate cannot be adopted");
    const value = derivation(ctx, adoptionRequestId, candidate);
    check(same(saved, value.prepared) && signed.receipt.revision === saved.revision && signed.receipt.data.preparedRef === value.preparedRef &&
      Date.parse(candidate.completed.at) <= Date.parse(signed.receipt.at), "prepared record differs");
    for (const [ref, expected] of value.files) check((await readTaskArtifactRef(config.outputDir, ref, 200_000)).equals(expected), "prepared bytes differ");
    await readTaskArtifactRef(config.outputDir, value.payload.originalManifestRef, 16_000);
    return { ...value, candidate, signed };
  }
  function view(value: NonNullable<Awaited<ReturnType<typeof prepared>>>): VersionedTaskRevisionPublicationView {
    return { adoptionRequestId: value.prepared.adoptionRequestId, revision: value.payload.revision, payloadRef: value.payloadRef,
      preparedRef: value.preparedRef, preparedReceiptRef: value.signed.evidenceRef, validationWorkId: value.payload.validation.workId,
      status: "prepared", commitRef: null, humanAdoption: null, modelTurnStarted: value.payload.mode === "model_correction", reviewId: null };
  }
  async function prepare(adoptionRequestId: string, resultReceiptRef: string) {
    uuid(adoptionRequestId);
    const saved = await authority(() => reviews.withResultSource(async () => {
      const value = await prepared(adoptionRequestId);
      if (value) check(!await readRevisionCandidateAbandonment(ctx, proofs, humanProofs, value.candidate), "candidate abandoned; adoption forbidden");
      return value;
    }));
    if (saved) { check(saved.candidate.resultReceiptRef === resultReceiptRef, "adoption ID reused for a different candidate"); return view(saved); }
    return validator.withCurrentCandidate(resultReceiptRef, async (candidate, checkAgain) => {
      const value = derivation(ctx, adoptionRequestId, candidate);
      await mkdir(join(config.outputDir, "revision-adoptions"), { recursive: true }); await directory(join(config.outputDir, "revision-adoptions"));
      const catalog = await readdir(join(config.outputDir, "revision-adoptions"));
      check(catalog.every(name => isReviewRequestId(name) && name === name.toLowerCase()) &&
        (catalog.length < 100 || catalog.length === 100 && catalog.includes(adoptionRequestId)), "adoption catalog bound or identity invalid");
      await mkdir(value.root, { recursive: true }); await directory(value.root);
      for (const [ref, expected] of value.files) await publishFile(pathOf(ref), expected);
      await checkAgain();
      await proofs.createTaskResultRevisionReceipt({ ...receiptInput(value.payload.revision), action: "prepared", data: { preparedRef: value.preparedRef } },
        revisionAdoptionPhaseId(adoptionRequestId, "prepared"));
      const completed = await prepared(adoptionRequestId); check(completed, "prepared publication missing"); return view(completed);
    });
  }
  async function human(value: NonNullable<Awaited<ReturnType<typeof prepared>>>, authorityRef: string): Promise<HumanReviewReceipt> {
    return trace.measure("revision-human", async () => {
      const id = /^user:http-review:([a-f0-9-]{36})$/.exec(authorityRef)?.[1], receipt = id ? await humanProofs.read(id) : null;
      check(receipt && receipt.action === "revision-adopt" && receipt.caseId === value.candidate.original.manifest.review.id && receipt.runId === config.runId &&
        receipt.artifactSha256 === value.payload.fromArtifactRef.slice(-64) && receipt.verificationRef === value.payload.fromEvidenceRef &&
        same(receipt.data, { payloadRef: value.payloadRef }) && Date.parse(value.signed.receipt.at) <= Date.parse(receipt.at), "human adoption authority missing or differs");
      return receipt;
    });
  }
  function reviewEvents(value: VerifiedVersionedTaskRevision): ReviewEvent[] {
    const p = value.payload, at = value.verification.at;
    return [{ key: `task-revision:${p.revision}:review`, at, action: { type: "revise", fromSha256: p.fromArtifactRef.slice(-64), feedbackIds: p.feedback.ids,
      sameObjective: true, artifact: { ref: pathOf(p.artifactRef), sha256: p.artifactRef.slice(-64), objectiveId: config.runId } } },
      { key: `task-revision:${p.revision}:verify`, at, action: { type: "verify", artifactSha256: p.artifactRef.slice(-64), evidenceRef: pathOf(p.evidenceRef), outcome: "passed" } }];
  }
  function publicationTaskEvent(value: VerifiedVersionedTaskRevision) {
    const p = value.payload;
    return versionedTaskEvent({ runId: config.runId, configSha256: runner.configSha256, binding: config.binding },
      `task-revision:${p.revision}:verify`, value.verification.at,
      { type: "reverify_result", fromEvidenceRef: p.fromEvidenceRef, evidenceRef: value.verificationRef, revisionRef: value.journalRef });
  }
  async function repairContext(revision: number, adoptionRequestId?: string) {
    check(Number.isSafeInteger(revision) && revision >= 1 && revision <= 99, "revision invalid");
      const commit = await proofs.readTaskResultRevisionReceiptById(revisionCommitId(ctx, revision));
      if (!commit) return null;
      check(commit.receipt.action === "commit" && scoped(commit.receipt, revision), "repair commit authority differs");
      const value = await revisionReader.readCommitted(commit.evidenceRef), saved = await prepared(value.payload.adoptionRequestId!);
      check(value.candidate && saved && saved.payloadRef === value.journal.payloadRef &&
        (!adoptionRequestId || saved.prepared.adoptionRequestId === adoptionRequestId), "repair candidate or preparation differs");
      const candidate = value.candidate, taskEvent = publicationTaskEvent(value), expected = reviewEvents(value),
        taskPath = join(config.outputDir, "run.jsonl"), reviewPath = value.manifest.review.ledgerPath;
      const ledger = await openVersionedTaskLedger(runner), chain = new FileReviewChain(reviewPath);
      const taskEvents = (raw: Buffer) => {
        const events = raw.toString("utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as VersionedTaskEvent);
        let state: VersionedTaskSnapshot | null = null; const keys = new Set<string>();
        for (const event of events) { assertVersionedTaskEvent(event); check(!keys.has(event.key), "repair Task duplicate key");
          keys.add(event.key); state = reduceVersionedTask(state, event); }
        return events;
      };
      const reviewRemainder = async (base: Buffer) => {
        const { events } = await chain.readCompleteBytes(base), suffix = events.slice(candidate.events.length);
        check(same(events.slice(0, candidate.events.length), candidate.events) && suffix.length < 2 &&
          same(suffix, expected.slice(0, suffix.length)), "repair Review base changed");
        return expected.slice(suffix.length).map(event => bytes(event).toString("utf8")).join("");
      };
      return { commit, value, saved, candidate, taskEvent, expected, taskPath, reviewPath, ledger, chain, taskEvents, reviewRemainder };
  }
  /** Shared classification for preview and write, always under both leaf locks. */
  async function observePublication(context: NonNullable<Awaited<ReturnType<typeof repairContext>>>) {
        const { commit, value, saved, candidate, taskEvent, expected, taskPath, reviewPath, ledger, chain, taskEvents } = context;
        // Before any mutation, the signed source hash and ordinary reducers
        // classify Task causality. Full proof replay follows restored Review.
        const task = await captureExpectedAppend(taskPath), review = await captureExpectedAppend(reviewPath),
          events = taskEvents(task.complete), done = events.find(event => event.key === taskEvent.key);
        let suffix: ReviewEvent[] = [], remaining = "";
        if (done) {
          check(same(done, taskEvent) && task.tail.length === 0 && review.tail.length === 0, "committed publication cannot repair a later tail");
          await ledger.read(); await revisionReader.read(value.journalRef, value.verificationRef);
        } else {
        check(canonicalTaskBindingHash(events) === candidate.request.source.taskSha256 &&
          task.tail.equals(bytes(taskEvent).subarray(0, task.tail.length)) && task.tail.length < bytes(taskEvent).length, "repair Task source or tail changed");
        const currentReview = await chain.readCompleteBytes(review.complete); suffix = currentReview.events.slice(candidate.events.length);
        check(same(currentReview.events.slice(0, candidate.events.length), candidate.events) && suffix.length <= 2 &&
          same(suffix, expected.slice(0, suffix.length)), "repair Review source or suffix changed");
        remaining = expected.slice(suffix.length).map(event => bytes(event).toString("utf8")).join("");
        check(review.tail.length === 0 || remaining.length > 0 && review.tail.length < Buffer.byteLength(remaining) &&
          review.tail.equals(Buffer.from(remaining).subarray(0, review.tail.length)), "repair Review tail changed");
        }
        const target = (kind: "task" | "review", captured: ExpectedAppendCapture, append: Buffer) => {
          const final = append.length ? Buffer.concat([captured.complete, append]) : captured.raw;
          check(final.length <= 2_000_000 && append.length <= 32_000, "repair preview exceeds append bound");
          return { kind, observedBytes: captured.raw.length, completeBytes: captured.complete.length,
            partialBytes: captured.tail.length, bytesToAppend: final.length - captured.raw.length, finalSha256: hash(final) };
        };
        const existingIntent = async (kind: "review" | "task", captured: ExpectedAppendCapture) => {
          const path = kind === "review" ? reviewPath : taskPath, planPath = join(saved.root, `repair-${kind}.json`),
            signed = await proofs.readTaskResultRevisionReceiptById(revisionPublicationRepairId(commit.evidenceRef, kind));
          let raw: Buffer | null = null, planRef: string | null = null;
          if (signed) {
            check(signed.receipt.action === "publication-repair" && scoped(signed.receipt, value.payload.revision) &&
              signed.receipt.data.commitRef === commit.evidenceRef && signed.receipt.data.targetKind === kind &&
              pathOf(signed.receipt.data.planRef) === planPath && Date.parse(signed.receipt.at) >= Date.parse(commit.receipt.at), "repair receipt differs");
            planRef = signed.receipt.data.planRef; raw = await readTaskArtifactRef(config.outputDir, planRef, 100_000);
          } else {
            try { raw = await readVersionedReviewFile(planPath, 100_000); planRef = reference(planPath, raw); }
            catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
          }
          if (!raw) return null;
          const plan = JSON.parse(raw.toString("utf8")) as PublicationRepairPlan;
          check(plan && Object.keys(plan).sort().join() === "append,commitRef,eventKeys,schema,targetKind" &&
            plan.schema === "negi-task-revision-publication-repair/1" && plan.commitRef === commit.evidenceRef &&
            plan.targetKind === kind && Array.isArray(plan.eventKeys), "repair plan identity differs");
          assertExpectedAppendPlan(plan.append);
          check(same(plan.eventKeys, plan.append.appendText.split("\n").filter(Boolean).map(line => JSON.parse(line).key)), "repair event keys differ");
          if (!done) {
            if (!signed) check(plan.append.observedBytes === captured.raw.length && plan.append.observedSha256 === hash(captured.raw), "unsigned repair observation changed");
            const base = expectedAppendBase(path, plan.append, captured), expectedText = kind === "review" ?
              await context.reviewRemainder(base) : bytes(taskEvent).toString("utf8");
            check(plan.append.appendText === expectedText, "repair append differs from committed events");
            if (kind === "task") check(canonicalTaskBindingHash(taskEvents(base)) === candidate.request.source.taskSha256, "repair Task proof prefix changed");
          }
          return { planRef, receiptRef: signed?.evidenceRef ?? null };
        };
        // Inspect both immutable plans before either target can be appended.
        const intents = [await existingIntent("review", review), await existingIntent("task", task)];
        const projection = { schema: "negi-task-revision-publication-repair-inspection/1" as const, runId: config.runId,
          configSha256: runner.configSha256, bindingHash: config.binding.hash, adoptionRequestId: saved.prepared.adoptionRequestId,
          revision: value.payload.revision, status: done ? "published" as const : "repairable" as const,
          targets: [target("review", review, Buffer.from(remaining)), target("task", task, done ? Buffer.alloc(0) : bytes(taskEvent))],
          modelTurnStarted: false as const, checksRerun: false as const };
        // Physical identities and signed intent identity are in the digest only;
        // the client cannot substitute a path or construct append authority.
        const inspection: TaskRevisionPublicationRepairInspection = { ...projection, previewSha256: canonicalTaskBindingHash({ projection,
          commitRef: commit.evidenceRef, payloadRef: saved.payloadRef, intents,
          observed: [task, review].map(captured => ({ file: captured.file, parent: captured.parent, sha256: hash(captured.raw) })) }) };
        return { task, review, done, suffix, remaining, inspection };
  }
  async function inspectAdoption(adoptionRequestId: string) {
    uuid(adoptionRequestId);
    return authority(() => reviews.withResultSource(async () => {
      const saved = await prepared(adoptionRequestId); check(saved, "prepared adoption unavailable");
      const context = await repairContext(saved.payload.revision);
      if (!context) return { revision: saved.payload.revision, status: "prepared" as const, inspection: null };
      // A retained preparation can share a revision number with a later winner.
      // Authenticate that winner, but never turn it into this adoption's authority.
      if (context.saved.prepared.adoptionRequestId !== adoptionRequestId)
        return { revision: saved.payload.revision, status: "superseded" as const, inspection: null };
      return withExpectedAppendLocks([context.taskPath, context.reviewPath], async () =>
        { const inspection = (await observePublication(context)).inspection;
          return { revision: saved.payload.revision, status: inspection.status, inspection }; });
    }));
  }
  /** Explicit host repair of this committed publication only. Existing locks,
   * later partial events and indexed scheduler bytes remain separate holds. */
  async function repair(revision: number, expectedPreviewSha256?: string, adoptionRequestId?: string): Promise<VersionedTaskRevisionPublicationView | null> {
    check(expectedPreviewSha256 === undefined || /^[0-9a-f]{64}$/.test(expectedPreviewSha256), "repair preview identity invalid");
    const exists = await authority(() => reviews.withResultSource(async () => {
      const context = await repairContext(revision, adoptionRequestId); if (!context) return false;
      const { commit, value, saved, candidate, taskEvent, expected, taskPath, reviewPath, ledger, chain, reviewRemainder } = context;
      return withExpectedAppendLocks([taskPath, reviewPath], async materialize => {
        const { task, done, suffix, remaining, inspection } = await observePublication(context);
        check(expectedPreviewSha256 === undefined || inspection.previewSha256 === expectedPreviewSha256, "repair preview changed; inspect again");
        if (done) return true;
        const finish = async (kind: "review" | "task", path: string, appendText: string) => {
          const validate = async (base: Buffer, plan: ExpectedAppendPlan) => {
            const expectedText = kind === "review" ? await reviewRemainder(base) : bytes(taskEvent).toString("utf8");
            check(plan.appendText === expectedText, "repair append differs from committed events");
            if (kind === "task") {
              const original = await ledger.readCompleteBytes(base);
              check(canonicalTaskBindingHash(original.events) === candidate.request.source.taskSha256, "repair Task proof prefix changed");
              await ledger.readCompleteBytes(Buffer.concat([base, Buffer.from(expectedText)]));
            }
          };
          const planPath = join(saved.root, `repair-${kind}.json`), receiptId = revisionPublicationRepairId(commit.evidenceRef, kind);
          const preparePlan = async (captured: ExpectedAppendCapture) => {
            const signed = await proofs.readTaskResultRevisionReceiptById(receiptId);
            let plan: PublicationRepairPlan, planRef: string;
            if (signed) {
              check(signed.receipt.action === "publication-repair" && scoped(signed.receipt, revision) &&
                signed.receipt.data.commitRef === commit.evidenceRef && signed.receipt.data.targetKind === kind &&
                pathOf(signed.receipt.data.planRef) === planPath && Date.parse(signed.receipt.at) >= Date.parse(commit.receipt.at), "repair receipt differs");
              planRef = signed.receipt.data.planRef;
              plan = JSON.parse((await readTaskArtifactRef(config.outputDir, planRef, 100_000)).toString("utf8"));
            } else {
              let existing: Buffer | null = null;
              try { existing = await readVersionedReviewFile(planPath, 100_000); }
              catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
              plan = existing ? JSON.parse(existing.toString("utf8")) : { schema: "negi-task-revision-publication-repair/1",
                commitRef: commit.evidenceRef, targetKind: kind, eventKeys: (kind === "review" ? expected.slice(suffix.length) : [taskEvent]).map(event => event.key),
                append: expectedAppendPlan(path, captured, appendText) };
              planRef = reference(planPath, existing ?? bytes(plan));
              // Unsigned intent never authorizes target writes or a changed observation.
              check(plan.append?.observedBytes === captured.raw.length && plan.append.observedSha256 === hash(captured.raw), "unsigned repair observation changed");
            }
            check(plan && Object.keys(plan).sort().join() === "append,commitRef,eventKeys,schema,targetKind" &&
              plan.schema === "negi-task-revision-publication-repair/1" && plan.commitRef === commit.evidenceRef && plan.targetKind === kind &&
              Array.isArray(plan.eventKeys), "repair plan identity differs");
            assertExpectedAppendPlan(plan.append);
            const base = expectedAppendBase(path, plan.append, captured); await validate(base, plan.append);
            check(same(plan.eventKeys, plan.append.appendText.split("\n").filter(Boolean).map(line => JSON.parse(line).key)), "repair event keys differ");
            if (!signed) {
              await publishFile(planPath, bytes(plan));
              await proofs.createTaskResultRevisionReceipt({ ...receiptInput(revision), action: "publication-repair",
                data: { planRef, commitRef: commit.evidenceRef, targetKind: kind } }, receiptId);
            }
            // Independently durable proof and exact plan must be re-readable.
            const confirmed = await proofs.readTaskResultRevisionReceiptById(receiptId);
            check(confirmed && confirmed.receipt.action === "publication-repair" && scoped(confirmed.receipt, revision) &&
              same(confirmed.receipt.data, { planRef, commitRef: commit.evidenceRef, targetKind: kind }) &&
              (await readTaskArtifactRef(config.outputDir, planRef, 100_000)).equals(bytes(plan)), "repair intent publication unconfirmed");
            return plan.append;
          };
          await materialize(path, preparePlan, validate, async () => { if (kind === "review") await chain.read(); else await ledger.read(); });
        };
        if (remaining) await finish("review", reviewPath, remaining);
        await revisionReader.read(value.journalRef, value.verificationRef);
        // Normal signed replay must succeed before writing Task's missing bytes.
        await ledger.readCompleteBytes(task.complete);
        await finish("task", taskPath, bytes(taskEvent).toString("utf8"));
        return true;
      });
    }));
    return exists ? recover(revision) : null;
  }
  async function repairAdoption(adoptionRequestId: string, previewSha256: string) {
    uuid(adoptionRequestId); check(/^[0-9a-f]{64}$/.test(previewSha256), "repair preview identity invalid");
    const saved = await authority(() => prepared(adoptionRequestId)); check(saved, "prepared adoption unavailable");
    const restored = await repair(saved.payload.revision, previewSha256, adoptionRequestId);
    check(restored, "committed adoption unavailable"); return restored;
  }
  async function replay(commitRef: string) {
    return trace.measure("revision-replay", () => replayOnce(commitRef));
  }
  async function replayOnce(commitRef: string) {
    return reviews.withResultSource(async () => {
      // Borrow the connection only for a pure read. No scoped ledger or binding
      // escapes a callback; every writer uses the original runner after closing.
      const readScope = <T>(read: (scoped: VersionedTaskRunnerOptions) => Promise<T>): Promise<T> =>
        runner.withConnectedRead ? runner.withConnectedRead(binding => read({ ...runner, ...binding })) : read(runner);
      const { value, taskEvent, savedTask, suffix, expected } = await readScope(async scoped => {
        const value = await revisionReader.readCommitted(commitRef);
        check(value.candidate, "candidate authority missing");
        const currentTask = await (await openVersionedTaskLedger(scoped)).read();
        const taskEvent = publicationTaskEvent(value);
        const savedTask = currentTask.events.find(event => event.key === taskEvent.key);
        if (savedTask) check(same(savedTask, taskEvent), "Task publication event differs");
        else check(canonicalTaskBindingHash(currentTask.events) === value.candidate.request.source.taskSha256, "Task prefix changed; reconciliation required");
        const actual = (await readVersionedReviewFile(value.manifest.review.ledgerPath, 2_000_000)).toString("utf8");
        check(actual.endsWith("\n"), "Review tail incomplete; reconciliation required");
        const events = actual.split("\n").filter(Boolean).map(line => JSON.parse(line) as ReviewEvent), prefix = value.candidate.events, expected = reviewEvents(value);
        check(same(events.slice(0, prefix.length), prefix), "Review prefix changed; reconciliation required");
        const suffix = events.slice(prefix.length);
        if (!savedTask) check(suffix.length <= 2 && same(suffix, expected.slice(0, suffix.length)), "Review suffix changed; reconciliation required");
        else check(same(suffix.slice(0, 2), expected), "Review publication changed");
        return { value, taskEvent, savedTask, suffix, expected };
      });
      const p = value.payload, chain = new FileReviewChain(value.manifest.review.ledgerPath);
      if (suffix.length < 2) for (const event of expected.slice(suffix.length)) await chain.append(event);
      // Full reader now proves Review publication. Close before Task/scheduler writes.
      await readScope(() => revisionReader.read(value.journalRef, value.verificationRef));
      const ledger = await openVersionedTaskLedger(runner);
      if (!savedTask) await ledger.append(taskEvent);
      const parentWork = versionedTaskScheduledWork(config, runner.configSha256);
      await scheduler.append(versionedTaskSchedulerEvent(parentWork, `task-revision:${p.revision}:revalidate`, value.verification.at,
        { type: "revalidate", workId: config.runId, evidenceRef: value.verificationRef, validationWorkId: p.validation.workId }));
      await scheduler.append(versionedTaskSchedulerEvent(value.candidate!.request.work, `task-revision:${p.revision}:settle`, value.verification.at,
        { type: "settle", workId: p.validation.workId, outcome: "verified", evidenceRef: value.verificationRef, actualCostUsd: null }));
      const current = await readScope(async scoped => {
        const after = await (await openVersionedTaskLedger(scoped)).read();
        return after.state?.resultRevisions?.at(-1)?.evidenceRef === value.verificationRef;
      });
      return { value, current };
    });
  }
  async function recover(revision: number): Promise<VersionedTaskRevisionPublicationView | null> {
    return trace.measure("revision-recover", () => recoverOnce(revision));
  }
  async function recoverOnce(revision: number): Promise<VersionedTaskRevisionPublicationView | null> {
    check(Number.isSafeInteger(revision) && revision >= 1 && revision <= 99, "revision invalid");
    const result = await authority(async () => {
      const commit = await proofs.readTaskResultRevisionReceiptById(revisionCommitId(ctx, revision));
      if (!commit) return null;
      check(commit.receipt.action === "commit" && scoped(commit.receipt, revision), "commit authority differs");
      const committed = await trace.measure("revision-read-committed", () => revisionReader.readCommitted(commit.evidenceRef)),
        saved = await prepared(committed.payload.adoptionRequestId!);
      check(saved && saved.payloadRef === committed.journal.payloadRef, "committed preparation differs");
      const restored = await replay(commit.evidenceRef);
      return { restored, view: { ...view(saved), status: "published" as const, commitRef: commit.evidenceRef,
        reviewId: restored.value.manifest.review.id,
        humanAdoption: (await proofs.readTaskResultRevisionReceipt(restored.value.journal.adoptionRef)).data.authorityRef } };
    });
    if (!result) return null;
    if (result.restored.current) await trace.measure("revision-review-registration", () => options.registerCurrentReview(result.restored.value));
    return result.view;
  }
  async function publish(adoptionRequestId: string, authorityRef: string) {
    return trace.measure("revision-publish", () => publishOnce(adoptionRequestId, authorityRef));
  }
  async function publishOnce(adoptionRequestId: string, authorityRef: string) {
    uuid(adoptionRequestId);
    const saved = await authority(() => prepared(adoptionRequestId)); check(saved, "prepared adoption missing");
    await authority(() => human(saved, authorityRef));
    const already = await trace.measure("revision-commit-lookup", () =>
      authority(() => proofs.readTaskResultRevisionReceiptById(revisionCommitId(ctx, saved.payload.revision))));
    let fresh: { prepared: NonNullable<Awaited<ReturnType<typeof prepared>>>;
      adoption: Awaited<ReturnType<typeof proofs.createTaskResultRevisionReceipt>>;
      committed: Awaited<ReturnType<typeof proofs.createTaskResultRevisionReceipt>>;
      restored: Awaited<ReturnType<typeof replay>> } | null = null;
    if (already) {
      const value = await trace.measure("revision-read-committed", () => authority(() => revisionReader.readCommitted(already.evidenceRef)));
      check(value.journal.payloadRef === saved.payloadRef && (await authority(() => proofs.readTaskResultRevisionReceipt(value.journal.adoptionRef))).data.authorityRef === authorityRef,
        "revision already committed to a different adoption");
    } else fresh = await trace.measure("revision-current-candidate", () => validator.withCurrentCandidate(saved.candidate.resultReceiptRef, async (_candidate, checkAgain) => {
      const current = await prepared(adoptionRequestId); check(current && current.payloadRef === saved.payloadRef, "prepared adoption changed");
      await human(current, authorityRef);
      const adoption = await trace.measure("revision-adoption-receipt", () => proofs.createTaskResultRevisionReceipt({ ...receiptInput(saved.payload.revision), action: "adoption",
        data: { payloadRef: saved.payloadRef, authorityRef } }, revisionAdoptionPhaseId(adoptionRequestId, "adoption")));
      const journal = { schema: "negi-task-revision-journal/2", payloadRef: saved.payloadRef, adoptionRef: adoption.evidenceRef };
      check(bytes(journal).length <= 32_000, "revision journal exceeds reader bound");
      const journalRef = await trace.measure("revision-journal-publish", () => publishFile(join(saved.root, `revision-journal-r${saved.payload.revision}.json`), bytes(journal)));
      const verification = await trace.measure("revision-verification-receipt", () => proofs.createTaskResultRevisionReceipt({ ...receiptInput(saved.payload.revision), action: "verification",
        data: { journalRef, evidenceRef: saved.payload.evidenceRef, validationWorkId: saved.payload.validation.workId, validationClaimKey: saved.payload.validation.claimKey } },
        revisionAdoptionPhaseId(adoptionRequestId, "verification")));
      await checkAgain();
      const committed = await trace.measure("revision-commit-receipt", () => proofs.createTaskResultRevisionReceipt({ ...receiptInput(saved.payload.revision), action: "commit",
        data: { journalRef, verificationRef: verification.evidenceRef } }, revisionCommitId(ctx, saved.payload.revision)));
      const restored = await replay(committed.evidenceRef);
      return { prepared: current, adoption, committed, restored };
    }));
    // This result exists only after the first authenticated replay and the
    // enclosing admission's closing check both returned successfully. Retry,
    // partial publication and lost acknowledgements keep the full recover path.
    if (fresh) {
      const { prepared: current, adoption, committed, restored } = fresh, value = restored.value;
      check(same(value.payload, current.payload) && value.payload.adoptionRequestId === adoptionRequestId &&
        value.journal.payloadRef === current.payloadRef && value.journal.adoptionRef === adoption.evidenceRef &&
        adoption.receipt.action === "adoption" && scoped(adoption.receipt, current.payload.revision) &&
        same(adoption.receipt.data, { payloadRef: current.payloadRef, authorityRef }) &&
        committed.receipt.action === "commit" && scoped(committed.receipt, current.payload.revision) &&
        same(committed.receipt.data, { journalRef: value.journalRef, verificationRef: value.verificationRef }),
        "fresh committed publication differs");
      if (restored.current) await trace.measure("revision-review-registration", () => options.registerCurrentReview(value));
      return { ...view(current), status: "published" as const, commitRef: committed.evidenceRef,
        reviewId: value.manifest.review.id, humanAdoption: adoption.receipt.data.authorityRef };
    }
    const result = await recover(saved.payload.revision); check(result, "signed commit missing"); return result;
  }
  async function abandon(resultReceiptRef: string, reason: string) {
    const value = await authority(() => reviews.withResultSource(async () => {
      const candidate = await readVersionedTaskRevisionCandidate(ctx, proofs, humanProofs, resultReceiptRef);
      check(candidate.candidate.outcome === "passed", "only a finished passed candidate can be abandoned");
      const decision = Object.freeze(revisionCandidateAbandonmentDecision(candidate, reason));
      const assertLease = async () => {
        const current = await readVersionedTaskRevisionCandidate(ctx, proofs, humanProofs, resultReceiptRef);
        check(same(revisionCandidateAbandonmentDecision(current, decision.reason), decision), "abandonment decision changed");
        await assertRevisionCandidateNotCommitted(ctx, proofs, current);
        const abandoned = await readRevisionCandidateAbandonment(ctx, proofs, humanProofs, current);
        if (abandoned) check(abandoned.human.data.reason === decision.reason, "abandonment request already owns a different reason");
        const schedule = (await scheduler.read()).state, child = schedule?.entries.find(entry => entry.work.id === current.request.work.id);
        check(schedule?.entries.some(entry => same(entry.work, versionedTaskScheduledWork(config, runner.configSha256))) && child &&
          same(child.work, current.request.work) && child.claimKey === current.request.claimKey &&
          (["running", "needs_reconciliation"].includes(child.status) || child.status === "cancelled" && abandoned?.evidenceRef && child.evidenceRef === abandoned.evidenceRef),
          "abandonment candidate lease differs");
        return { current, abandoned, child };
      };
      await assertLease();
      await reviews.recordRevisionCandidateAbandonment(candidate, decision.reason, async pinned => {
        check(same(pinned, decision), "human abandonment decision differs"); await assertLease();
      });
      // Scheduler actors need not own the Review gate. Recheck after the human
      // fence, before the server authority and again in the append verifier.
      await assertLease();
      const signed = await proofs.createTaskResultRevisionReceipt({ ...receiptInput(candidate.request.source.revision), action: "abandon",
        data: { validationResultRef: candidate.resultReceiptRef, validationWorkId: candidate.request.work.id,
          validationClaimKey: candidate.request.claimKey, authorityRef: "user:http-review:" + revisionCandidateAbandonId(candidate.request.requestId, "human") } },
        revisionCandidateAbandonId(candidate.request.requestId, "server"));
      const abandoned = await readRevisionCandidateAbandonment(ctx, proofs, humanProofs, candidate);
      check(abandoned?.evidenceRef === signed.evidenceRef && abandoned.receipt, "signed abandonment unavailable");
      const event = versionedTaskSchedulerEvent(candidate.request.work, `revision-validation:${candidate.request.requestId}:abandon`, signed.receipt.at,
        { type: "abandon_revision_candidate", workId: candidate.request.work.id, evidenceRef: signed.evidenceRef });
      try { await scheduler.append(event); }
      catch (error) {
        const observed = await scheduler.read();
        check(observed.events.some(saved => same(saved, event)), "abandonment append unconfirmed: " + (error instanceof Error ? error.message : String(error)));
      }
      const after = await assertLease(); check(after.child.status === "cancelled", "abandonment settlement unconfirmed");
      return { requestId: candidate.request.requestId, revision: candidate.request.source.revision, checkAttempt: candidate.request.checkAttempt,
        validationWorkId: candidate.request.work.id, resultReceiptRef: candidate.resultReceiptRef, reason: decision.reason,
        humanAbandonment: abandoned.authorityRef, evidenceRef: signed.evidenceRef, status: "abandoned" as const, modelTurnStarted: false as const };
    }));
    await options.candidateCapacityReleased();
    return value;
  }
  return { prepare, publish, recover, repair, inspectAdoption, repairAdoption, abandon };
}
