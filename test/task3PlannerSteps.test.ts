import { test } from "node:test";
import assert from "node:assert/strict";
import { createRoleDefinition, createWorkflowTemplate } from "../src/server/orchestration/executionAssignment.ts";
import { plannerStepSummary } from "../src/server/orchestration/task3PlannerTools.ts";

test("planner sees the registered inspection before editing even when roles were saved in reverse order", () => {
  const shared = { version: 1, requiredInputModalities: ["text"], requiredCapabilities: ["interrupt"] };
  const inspect = createRoleDefinition({ ...shared, id: "inspect", title: "Inspect", instructions: "Check requirements",
    access: "read-only", inputs: ["request"], outputs: ["review"] });
  const edit = createRoleDefinition({ ...shared, id: "edit", title: "Edit", instructions: "Implement",
    access: "workspace-write", inputs: ["review"], outputs: ["diff"] });
  const ref = ({ id, version, hash }: typeof edit) => ({ id, version, hash });
  const workflow = createWorkflowTemplate({ id: "walk", version: 1, title: "Walk", steps: [
    { id: "inspect", role: ref(inspect), dependsOn: [], contextFrom: [] },
    { id: "edit", role: ref(edit), dependsOn: ["inspect"], contextFrom: ["inspect"] },
  ] });
  assert.deepEqual(workflow.steps.map(step => step.id), ["edit", "inspect"]);
  const steps = plannerStepSummary(workflow, [edit, inspect]);
  assert.deepEqual(steps.map(s => [s.position, s.roleId, s.filesystem, s.dependsOn, s.contextFrom]), [
    [1, "inspect", "read-only", [], []], [2, "edit", "workspace-write", ["inspect"], ["inspect"]],
  ]);
  assert.deepEqual(steps[0]!.outputs, steps[1]!.inputs);
  assert.throws(() => plannerStepSummary(workflow, [edit, { ...inspect, version: 2 }]), /role missing/);
});
