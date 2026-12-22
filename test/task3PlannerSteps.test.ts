import { test } from "node:test";
import assert from "node:assert/strict";
import { createRoleDefinition, createWorkflowTemplate } from "../src/server/orchestration/executionAssignment.ts";
import { task3NativePolicyFixture } from "./helpers/task3NativePolicyFixture.ts";
import { plannerExecutionSteps, plannerStepSummary } from "../src/server/orchestration/task3PlannerTools.ts";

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

  // The independent branch must not cause the planner to display a different
  // order from the approval screen or introduce an extra dependency.
  const branched = createWorkflowTemplate({ id: "parallel", version: 1, title: "Parallel", steps: [
    ...workflow.steps, { id: "extra", role: ref(inspect), dependsOn: [], contextFrom: [] },
  ] });
  assert.deepEqual(plannerStepSummary(branched, [inspect, edit]).map(s => [s.id, s.dependsOn]), [
    ["inspect", []], ["edit", ["inspect"]], ["extra", []],
  ]);
  assert.throws(() => plannerStepSummary({ ...workflow, steps: workflow.steps.map(step =>
    step.id === "inspect" ? { ...step, dependsOn: ["edit"] } : step) }, [inspect, edit]), /cyclic/);
});

test("planner reports the approved tool ceiling and distinguishes no tools from unknown adapters", () => {
  const tools = (options: Parameters<typeof task3NativePolicyFixture>[0]) =>
    plannerExecutionSteps(task3NativePolicyFixture(options).config.assignment)[0]!.effectiveTools;
  assert.deepEqual(tools({ access: "read-only" }), ["exec_command", "view_image", "write_stdin"]);
  assert.deepEqual(tools({ access: "read-only", policy: { tools: [] } }), []);
  assert.deepEqual(tools({ policy: { tools: ["apply_patch"] } }), ["apply_patch"]);
  assert.equal(tools({ adapterVersion: "negi-codex-adapter.1" }), undefined);
});
