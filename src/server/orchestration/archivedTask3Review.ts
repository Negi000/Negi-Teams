import { createHash } from "node:crypto";
import { join } from "node:path";
import { openArchivedTaskProofs } from "./archivedTaskProofs.ts";
import { readArchivedTask3Workflow } from "./archivedTask3Workflow.ts";
import { readArchivedTask3Scheduler } from "./archivedTask3Scheduler.ts";
import { readArchivedTask3Planner } from "./archivedTask3Planner.ts";
import { readArchivedTaskApplications, type ArchivedTask3ApplicationInput } from "./archivedTaskApplications.ts";
import { readArchivedProjectConfigurationEvidence } from "./archivedProjectConfiguration.ts";
import { withReadOnlyArchive, type ReadOnlyArchive } from "./storageArchiveSession.ts";
import { task3PreparationRequestId } from "./taskExecutionAssignmentEvidence.ts";
import { assertTask3ExecutionReceipt, parseTask3ExecutionApprovalSubject, task3RegistrationRecord } from "./task3ExecutionAuthority.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { createTypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";
import { decodeTask3CheckoutEvidence } from "./task3CheckoutVerification.ts";
import { task3StepIdentity, workflowCheck as check } from "./task3Workflow.ts";

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const sha = /^[a-f0-9]{64}$/;
const equalBytes = (bytes: Buffer, value: unknown) => bytes.equals(Buffer.from(json(value)));
const historicalOnly = { mode: "archive_only", canExecute: false, canAccept: false, canApply: false, canRollback: false } as const;

/** Read the records explicitly bound to the original Task3 ID and two original
 * signing domains. Archived receipt scope is independent of live admission. */
export async function readArchivedTask3Review(snapshot: ReadOnlyArchive, rawId: string) {
  const id = task3PreparationRequestId(rawId);
  snapshot.assertActive();
  const setup = snapshot.units[0];
  check(setup?.id === "setup", "archived setup unit unavailable");
  const root = join(setup.logicalRoot, "authoring", "task3-execution");
  const run = join(root, "runs", id), approvalRoot = join(root, "approval-proofs");
  const registeredPath = join(root, "registered", id + ".json");
  for (const phase of ["approved", "registered"]) {
    check(!await snapshot.stat(join(root, phase, id + ".pending.json")), "archived Task3 publication needs reconciliation");
  }
  const subjectBytes = await snapshot.readFile(join(root, "approved", id + ".json"), 2_000_000);
  const subject = parseTask3ExecutionApprovalSubject(JSON.parse(subjectBytes.toString("utf8")));
  const approvalIdentity = { proofDirectory: approvalRoot, path: join(approvalRoot, id + ".json"), requestId: id };
  check(equalBytes(subjectBytes, subject) && subject.preparation.requestId === id && json(subject.approvalIdentity) === json(approvalIdentity) &&
    subject.config.snapshot === join(run, "contract.json") && subject.config.outputDir === join(run, "output") &&
    subject.config.catalog.reference.path === join(run, "catalog.json") && subject.config.schedulerPath === join(root, "scheduler3.jsonl"),
  "archived Task3 approval namespace differs");
  const approval = await (await openArchivedTaskProofs(snapshot, approvalRoot)).readTaskAuthorityReceipt(id);
  check(approval, "archived Task3 approval missing");
  const subjectSha = hash(subject);
  assertTask3ExecutionReceipt(approval.receipt, id, subject.config.runId, "task3-execution-approval/1", subjectSha,
    { preparationHash: subject.preparation.hash, subjectSha256: subjectSha });
  const config = createTypedTaskExecutionConfig({ ...subject.config, approvedPlan: { ...approvalIdentity, sha256: digest(approval.bytes) } });
  check(equalBytes(await snapshot.readFile(join(run, "execution.json"), 2_000_000), config), "archived Task3 config differs");
  const registration = task3RegistrationRecord(id, config), registered = await snapshot.readFile(registeredPath, 24_000);
  check(equalBytes(registered, registration), "archived Task3 registration differs");
  const signed = await (await openArchivedTaskProofs(snapshot, join(root, "registration-proofs"))).read(id);
  check(signed, "archived Task3 registration receipt missing");
  assertTask3ExecutionReceipt(signed, id, config.runId, "task3-registration/1", digest(registered), { approvalRef: registration.approvalRef });
  const contractSnapshot = await snapshot.readArtifact(run, config.snapshot + "#sha256=" + subject.snapshotSha256, 2_000_000);
  await snapshot.readArtifact(run, config.catalog.reference.path + "#sha256=" + config.catalog.reference.sha256, 2_000_000);
  let configurationEvidence: ReturnType<typeof readArchivedProjectConfigurationEvidence> | undefined;
  const settings = () => configurationEvidence ??= readArchivedProjectConfigurationEvidence(snapshot);
  const planner = await readArchivedTask3Planner(snapshot, setup.logicalRoot, subject, contractSnapshot, settings);

  const workflow = join(run, "workflow");
  const proofs = await snapshot.stat(join(workflow, "server-signing-key")) ? await openArchivedTaskProofs(snapshot, workflow) : null;
  const { terminals, ...execution } = await readArchivedTask3Workflow(snapshot, run, config, proofs);
  const sharedSlots = await readArchivedTask3Scheduler(snapshot, setup.logicalRoot, run, config, terminals, {
    claimedSteps: execution.status === "verified_workflow_journal" ? execution.steps.filter(step => step.status !== "waiting").map(step => step.id) : [],
    held: execution.status === "held_workflow",
  });
  const record = { ...historicalOnly, taskId: id, projectId: config.projectId, configSha256: config.configSha256,
    registration: "signed" as const, baseCommit: config.assignment.baseSha, projectConfigurationSha256: config.assignment.configuration.hash,
    planner, execution, sharedSlots };
  const applicationHistory = async (accepted: ArchivedTask3ApplicationInput["accepted"]) => {
    const { status, entries, missingChecks } = await readArchivedTaskApplications(snapshot, { task3Id: id, runId: config.runId,
      configSha256: config.configSha256, bindingHash: config.assignment.hash, baseSha: config.assignment.baseSha,
      verificationRequirements: subject.verification.map(command => command.requirement), accepted,
      async repository() {
        const pinned = config.assignment.configuration;
        const original = (await settings()).history.find(row => row.hash === pinned.hash && row.version === pinned.version);
        const project = original?.projects.find(row => row.id === config.projectId);
        check(project && json(project.preview.settings.verification) === json(subject.verification), "archived Task3 project or verification differs");
        return project.preview.settings.repository;
      } });
    return { applicationHistory: { status, entries, missingChecks },
      unchecked: [...(planner.status === "held_planner_origin" ? ["planner_provenance"] : []),
        ...(execution.status === "held_workflow" ||
          execution.status === "verified_workflow_journal" && execution.phase === "needs-reconciliation" ? ["workflow_terminal"] : []),
        ...(sharedSlots.status === "held_shared_slots" ? ["shared_execution_slots"] : []),
        ...(status === "held_application_history" ? ["application_undo"] : [])] };
  };
  if (!proofs) return { ...record, ...await applicationHistory(null), review: null };
  const resultId = task3StepIdentity(config, ":checkout-result", "outcome");
  const acceptanceId = task3StepIdentity(config, ":checkout-accept", "outcome");
  const savedResult = await proofs.readTaskExecutionReceiptById(resultId);
  const acceptance = await proofs.read(acceptanceId);
  const intentPath = join(run, "checkout-verification-intent.json");
  if (!await snapshot.stat(intentPath)) {
    check(!savedResult && !acceptance, "archived Task3 review intent missing");
    return { ...record, ...await applicationHistory(null), review: null };
  }
  const intentBytes = await snapshot.readFile(intentPath, 4096);
  const intent = JSON.parse(intentBytes.toString("utf8"));
  const legacy = intent?.legacyVerification;
  check(intent && Object.keys(intent).sort().join() === (legacy === undefined ? "configSha256,deltaSha256,schema,terminalSha256"
    : "configSha256,deltaSha256,legacyVerification,schema,terminalSha256") &&
    intent.schema === "negi-task3-checkout-intent/1" && intent.configSha256 === config.configSha256 &&
    typeof intent.terminalSha256 === "string" && sha.test(intent.terminalSha256) &&
    typeof intent.deltaSha256 === "string" && sha.test(intent.deltaSha256) &&
    equalBytes(intentBytes, intent) && (legacy === undefined || legacy && Object.keys(legacy).sort().join() === "ownerSha256,verificationSha256" &&
      typeof legacy.verificationSha256 === "string" && sha.test(legacy.verificationSha256) &&
      typeof legacy.ownerSha256 === "string" && sha.test(legacy.ownerSha256)), "archived Task3 review intent invalid");
  if (execution.status === "verified_workflow_journal")
    check(execution.terminalSha256 === intent.terminalSha256, "archived Task3 review terminal workflow differs");
  if (!savedResult) {
    check(!acceptance, "archived Task3 acceptance without a result");
    return { ...record, ...await applicationHistory(null), review: null };
  }
  const { id: receiptId, at: _at, source: _source, schema: _schema, ...payload } = savedResult.receipt;
  const { resultRef, verificationRef } = payload.data;
  const verificationLeaf = legacy ? "verification-r1.json" : "verification.json";
  const resultPath = join(config.outputDir, "checkout-review.json"), verificationPath = join(config.outputDir, verificationLeaf);
  const validRef = (ref: unknown, path: string): ref is string =>
    typeof ref === "string" && ref === path + "#sha256=" + ref.slice(-64) && sha.test(ref.slice(-64));
  check(receiptId === resultId && validRef(resultRef, resultPath) && validRef(verificationRef, verificationPath) &&
    json(payload) === json({ runId: config.runId, configSha256: config.configSha256, bindingHash: config.assignment.hash,
      attemptId: "task3-checkout-" + resultId, intentId: resultId, action: "result", data: { resultRef, verificationRef } }),
  "archived Task3 review receipt scope differs");
  const resultBytes = await snapshot.readArtifact(config.outputDir, resultRef, 256_000);
  const verificationBytes = await snapshot.readArtifact(config.outputDir, verificationRef, 128_000);
  const { result, verification } = decodeTask3CheckoutEvidence(config, resultBytes, verificationBytes, intent.deltaSha256);
  check(Array.isArray(verification.checks) && verification.checks.every((row: { requirement?: unknown; passed?: unknown }) =>
    row && typeof row.requirement === "string" && typeof row.passed === "boolean"), "archived Task3 verification checks invalid");
  if (acceptance) {
    const { at: _accepted, source, schema, ...decision } = acceptance;
    check(source === "authenticated-browser" && schema === "negi-human-review/1" && result.outcome === "passed" &&
      json(decision) === json({ id: acceptanceId, action: "accept", caseId: "task3-checkout:" + config.runId, runId: config.runId,
        artifactSha256: digest(resultBytes), verificationRef, data: { domain: "task3-checkout/1" } }), "archived Task3 acceptance differs");
  }
  snapshot.assertActive();
  return { ...record, ...await applicationHistory(acceptance ? { resultRef, id: acceptance.id, at: acceptance.at, delta: result.delta } : null),
    review: { sha256: digest(resultBytes), recordedVerification: result.outcome, acceptanceRecorded: acceptance !== null,
    files: result.preview, checks: (verification.checks as Array<{ requirement: string; passed: boolean }>)
      .map(({ requirement, passed }) => ({ requirement, passed })) } };
}

export function readRestoredTask3Review(archive: string, digest: string, id: string) {
  task3PreparationRequestId(id);
  return withReadOnlyArchive(archive, digest, snapshot => readArchivedTask3Review(snapshot, id));
}
