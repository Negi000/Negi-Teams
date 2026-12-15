import { join } from "node:path";
import { task3PlannerSourceFixture, type NativeTask3FixtureOptions } from "./task3PlannerSourceFixture.ts";
import { HumanReviewProofStore } from "../../src/server/orchestration/humanReviewProof.ts";
import { Task3PreparationInputs } from "../../src/server/orchestration/task3PreparationInputs.ts";
import { TaskExecutionAssignmentPreparation } from "../../src/server/orchestration/taskExecutionAssignmentPreparation.ts";
import { Task3ExecutionAuthority } from "../../src/server/orchestration/task3ExecutionAuthority.ts";
import { Task3PlanningRequests } from "../../src/server/orchestration/task3PlanningRequests.ts";
import { task3PlannerInput } from "../../src/server/orchestration/task3PlannerSourceEvidence.ts";

/** Uses the real synthetic planner, preparation, human approval and registration path. */
export async function registeredTask3WorkflowFixture(mode = "stable", syntheticAccountReference?: (opaqueId: string) => Promise<string>,
  nativeOptions?: NativeTask3FixtureOptions, planning?: { requestId: string; text: string }) {
  const fixture = await task3PlannerSourceFixture(mode, undefined, syntheticAccountReference, nativeOptions);
  try {
    if (planning) {
      const requests = await Task3PlanningRequests.open(join(fixture.configuration.setup.root, "authoring", "task3-planning-requests"));
      if (!await requests.claim({ schema: "negi-task3-planning-intent/2", ...planning, previousRequestId: null, choice: fixture.getChoice() }))
        throw Error("Synthetic planning request already exists");
    }
    const reply = await fixture.finish(planning && task3PlannerInput(fixture.saved, fixture.getChoice().projectId, planning.text), planning?.requestId);
    if (reply.result.success !== true) throw Error(fixture.failures.join("\n"));
    const sourceProofRef = JSON.parse(reply.result.contentItems[0].text).plannerEvidenceRef as string;
    await HumanReviewProofStore.open(join(fixture.configuration.setup.root, "knowledge"));
    const inputs = new Task3PreparationInputs({ configuration: fixture.configuration, planner: fixture.provenance });
    const preparation = await TaskExecutionAssignmentPreparation.open(fixture.configuration, {
      verifyPlanner: fixture.provenance.verifyPreparation,
      verifyInputs: inputs.verifyInputs,
      ...(nativeOptions?.indexedPlanner ? { withPlannerObservation: fixture.provenance.withPreparationObservation } : {}),
    });
    const request = await inputs.stage(sourceProofRef, (await fixture.configuration.current())!.hash);
    const prepared = await preparation.preview(request);
    await preparation.confirm(request, prepared.hash);
    const authority = await Task3ExecutionAuthority.open(fixture.configuration, preparation, "initialize",
      nativeOptions?.indexedPlanner ? (read, reuseHelper) => fixture.conversations.withStorage(read, reuseHelper) : undefined);
    const review = await authority.preview(request.requestId);
    const approved = await authority.confirm(request.requestId, review.hash);
    const registration = await authority.register(request.requestId, approved.config.configSha256);
    return { ...fixture, inputs, preparation, authority, request, prepared, registration,
      id: request.requestId, config: registration.config };
  } catch (error) {
    await fixture.close();
    throw error;
  }
}
