import { join, resolve } from "node:path";
import { openArchivedTaskProofs } from "./archivedTaskProofs.ts";
import { assertTaskPlannerFinalBinding, parseTaskPlannerDraft, taskPlannerDraftArtifacts } from "./taskPlannerDraft.ts";
import { assertTaskPlannerReceiptBinding, assertTaskPlannerTurnPaths, taskPlannerConversationEvidence } from "./taskPlannerEvidence.ts";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";
import type { ProjectConfiguration } from "./projectConfiguration.ts";
import type { VersionedPlannerAuthorityRequest } from "./versionedTaskAuthority.ts";

const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Archived Task planner: " + reason); }

/** Original planner receipt, roles/catalog, signed indexed conversation and
 * original turn bytes only. No live authority or current model is constructed.
 * A proof of proposal provenance never grants Task/Review/write authority. */
export async function readArchivedTaskPlanner(snapshot: ReadOnlyArchive, raw: VersionedPlannerAuthorityRequest,
  history: readonly ProjectConfiguration[]) {
  snapshot.assertActive();
  const request = structuredClone(raw), setup = snapshot.units[0];
  check(setup?.id === "setup", "original setup unit missing");
  // Existing custom/legacy participants are not server-issued V2 draft proofs.
  if (!request.evidenceRef.startsWith("task-planner:"))
    return Object.freeze({ status: "held_planner_receipt_format" as const, evidenceRef: request.evidenceRef });
  const proofs = await openArchivedTaskProofs(snapshot, join(setup.logicalRoot, "authoring", "approvals"));
  const receipt = await proofs.readTaskPlannerReceipt(request.evidenceRef);
  if (receipt.schema !== "negi-task-planner-receipt/2") {
    snapshot.assertActive();
    return Object.freeze({ status: "held_planner_draft_version" as const, receipt });
  }
  assertTaskPlannerReceiptBinding(request, receipt);
  const data = receipt.data, draft = parseTaskPlannerDraft(JSON.parse(data.draftJson));
  const root = join(setup.logicalRoot, "authoring", "runs", draft.runId);
  for (const [reference, name] of [[draft.rolesRef, "roles.json"], [draft.catalogsRef, "catalogs.json"]])
    check(normalized(reference!.split("#sha256=")[0]!) === normalized(join(root, name!)), "original draft artifact path differs");
  const roleBytes = await snapshot.readArtifact(root, draft.rolesRef, 2_000_000);
  const catalogBytes = await snapshot.readArtifact(root, draft.catalogsRef, 2_000_000);
  const saved = taskPlannerDraftArtifacts(root, draft, roleBytes, catalogBytes, history);
  assertTaskPlannerFinalBinding(draft, request.binding, request.projectExecutionId,
    request.contract.sourceNotes?.filter(note => note.id !== request.contract.vaultId) ?? [], saved, history);
  const turnRoot = join(setup.logicalRoot, "task-state", "master-turns");
  assertTaskPlannerTurnPaths(data, turnRoot, request.binding.planner.masterId);
  const conversation = await snapshot.readConversation(data.masterId, data.conversationRequestId);
  snapshot.assertActive();
  if (conversation.status !== "authenticated_indexed")
    return Object.freeze({ status: "held_planner_conversation" as const, receipt, draft, conversation });
  const requestBytes = await snapshot.readArtifact(turnRoot, data.requestRef, 2_000_000);
  const providerBytes = await snapshot.readArtifact(turnRoot, data.providerRef, 2_000_000);
  const conversationSha256 = taskPlannerConversationEvidence(data, requestBytes, providerBytes, conversation.conversation);
  snapshot.assertActive();
  return Object.freeze({ status: "authenticated_planner_origin" as const, receipt, draft, roles: saved.roles,
    catalogs: saved.catalogs, conversation, conversationSha256, requestSha256: data.turnRequestSha256,
    canExecute: false as const, canAccept: false as const, canApply: false as const, canRollback: false as const });
}
