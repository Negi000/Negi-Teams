import { createHash } from "node:crypto";
import { isAbsolute, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { openArchivedTaskProofs } from "./archivedTaskProofs.ts";
import type { readArchivedProjectConfigurationEvidence } from "./archivedProjectConfiguration.ts";
import { assertSourcedAssignmentSavedSettings } from "./sourcedExecutionAssignment.ts";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";
import type { Task3ExecutionApprovalSubject } from "./task3ExecutionAuthority.ts";
import { task3PlannerMasterId } from "./task3PlannerOwners.ts";
import { assertTask3PlannerSavedSettings, task3PlannerConversationEvidence, task3PlannerInputPrefix } from "./task3PlannerSourceEvidence.ts";
import { workflowCheck as check } from "./task3Workflow.ts";
import { assertTask3PlannerEvidence, assertTask3PlannerPreparedSource, assertTask3PreparationReceipt, parseTask3PreparationPublication,
  task3InputNames, TASK3_PREPARATION_MAX_BYTES } from "./taskExecutionAssignmentEvidence.ts";
import { canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { assertTaskPlannerTurnPaths } from "./taskPlannerEvidence.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const normalize = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
const held = (reason: string) => ({ status: "held_planner_origin" as const, reason });

export async function readArchivedTask3Planner(snapshot: ReadOnlyArchive, setup: string, subject: Task3ExecutionApprovalSubject,
  approvedSnapshot: Buffer, settings: () => ReturnType<typeof readArchivedProjectConfigurationEvidence>) {
  const { preparation, config } = subject, { requestId: id, assignment } = preparation;
  const root = join(setup, "authoring", "task3-preparations"), approvals = join(root, "approvals");
  const publication = join(root, id + ".json"), inputRoot = join(root, "inputs", id);
  const publicationInfo = await snapshot.stat(publication);
  if (!publicationInfo) return held("preparation_publication_missing");
  const publicationBytes = await snapshot.readFile(publication, TASK3_PREPARATION_MAX_BYTES);
  const original = parseTask3PreparationPublication(publicationBytes, id);
  check(isDeepStrictEqual(original.preview, preparation), "archived preparation differs from execution approval");
  if (await snapshot.stat(join(root, id + ".pending.json"))) return held("preparation_publication_pending");
  if (!await snapshot.stat(join(approvals, "server-signing-key"))) return held("preparation_proof_missing");
  const proof = await (await openArchivedTaskProofs(snapshot, approvals)).read(id);
  if (!proof) return held("preparation_proof_missing");
  assertTask3PreparationReceipt(preparation, proof, sha(publicationBytes));

  const input = async (key: keyof typeof task3InputNames, limit = TASK3_PREPARATION_MAX_BYTES) => {
    const reference = preparation.artifacts[key], path = reference.slice(0, reference.lastIndexOf("#sha256="));
    check(normalize(path) === normalize(join(inputRoot, task3InputNames[key])), "archived preparation input slot differs");
    return await snapshot.stat(path) ? snapshot.readArtifact(inputRoot, reference, limit) : null;
  };
  const plannerEvidenceRef = await input("plannerEvidenceRef"), planRef = await input("planRef"), proposalRef = await input("proposalRef");
  const task = await input("taskRef"), context = await input("contextRef"), source = await input("sourceRef", 2_000_000);
  check(config.contract.path + "#sha256=" + config.contract.sha256 === preparation.artifacts.taskRef &&
    config.context.path + "#sha256=" + config.context.sha256 === preparation.artifacts.contextRef, "archived contract input differs");
  if (source) check(approvedSnapshot.equals(Buffer.from(json({ schema: "negi-task-contract/3", preparationHash: preparation.hash,
    assignment, source: JSON.parse(source.toString("utf8")), verification: subject.verification }))), "archived contract snapshot differs from preparation");
  if (!plannerEvidenceRef || !planRef || !proposalRef || !task || !context || !source) return held("planner_inputs_missing");
  const bytes = { plannerEvidenceRef, planRef, proposalRef };
  assertTask3PlannerEvidence(preparation, bytes);
  const evidence = JSON.parse(plannerEvidenceRef.toString("utf8"));
  if (evidence.schema !== "negi-task3-planner-evidence/2") return held("independent_planner_proof_unavailable");
  const proofRoot = join(setup, "authoring", "task3-planner-proofs");
  if (!await snapshot.stat(join(proofRoot, "server-signing-key")) || !await snapshot.stat(join(proofRoot, "task-planner-" + id + ".json")))
    return held("planner_source_proof_missing");
  const { data } = await (await openArchivedTaskProofs(snapshot, proofRoot)).readTask3PlannerSourceReceipt(evidence.sourceProofRef);
  assertTask3PlannerPreparedSource(assignment, data, bytes);
  const { history, executionSettings } = await settings();
  const saved = executionSettings.find(row => isDeepStrictEqual(row.source, data.settingsSource));
  check(saved, "archived planner settings source differs");
  assertSourcedAssignmentSavedSettings(assignment, saved);
  assertTask3PlannerSavedSettings(data, saved);
  const projectAt = (version: typeof data.configuration) => history
    .find(row => row.hash === version.hash && row.version === version.version)?.projects
    .find(row => row.id === data.projectId && row.executionId === data.projectExecutionId);
  const proposalProject = projectAt(data.configuration), approvedProject = projectAt(assignment.configuration);
  check(proposalProject && approvedProject && proposalProject.preview.hash === approvedProject.preview.hash &&
    isDeepStrictEqual(subject.verification, approvedProject.preview.settings.verification) &&
    config.vault === approvedProject.preview.settings.vault, "archived planner project registration differs");
  const proposal = readTaskPlannerProposal(JSON.parse(data.argumentsJson)).task;
  const plan = { title: proposal.title, steps: proposal.implementationPlan, requestId: data.context.conversationRequestId,
    masterId: data.context.masterId };
  if (plan.masterId !== "negi-master" && plan.masterId !== task3PlannerMasterId(data.projectId))
    return { ...held("unsupported_planner_registration"), plan };
  const turnRoot = join(setup, "task-state", "master-turns");
  const conversation = await snapshot.readConversation(plan.masterId, plan.requestId);
  if (conversation.status !== "authenticated_indexed") return { ...held(conversation.status), plan };
  assertTaskPlannerTurnPaths({ ...data.context }, turnRoot, plan.masterId);
  const request = await snapshot.readArtifact(turnRoot, data.context.requestRef);
  const provider = await snapshot.readArtifact(turnRoot, data.context.providerRef);
  const text = JSON.parse(request.toString("utf8")).text;
  check(typeof text === "string", "archived planner input missing");
  const header = JSON.parse(text.split("\n\n", 1)[0]);
  check(header?.schema === "negi-task3-planner-input/1" || header?.schema === "negi-task3-planner-input/2", "archived planner input version differs");
  const version = header.schema === "negi-task3-planner-input/2" ? 2 : 1;
  check(text.startsWith(task3PlannerInputPrefix(saved, data.projectId, version)) &&
    (version === 1 || isAbsolute(data.observation.cwd) &&
      normalize(data.observation.cwd) === normalize(proposalProject.preview.settings.repository)), "archived planner input or checkout differs");
  task3PlannerConversationEvidence(data, request, provider, conversation.conversation);
  return { status: "authenticated_planner_origin" as const, plan };
}
