import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateDecisionsShadow, type DecisionsMock } from "../src/server/orchestration/decisionsShadow.ts";
import { createTask3DecisionObserver } from "../src/server/orchestration/task3DecisionShadow.ts";
import type { Task3ExecutionView } from "../src/server/orchestration/task3ExecutionHost.ts";
import type { JevRequest } from "../src/server/orchestration/jevShadow.ts";

const request: Omit<JevRequest, "reviewedForExternalTransmission"> = {
  gate: "routing", mode: "shadow", state: { phase: "ready" }, taskVersion: "task3", rubricVersion: "test/1",
  questions: {
    safe: { type: "noul", instructions: "Is the state safe?" },
    next: { type: "choice", instructions: "Choose a route.", criteria: { wait: "Wait", check: "Check" } },
    priority: { type: "score", instructions: "Rate priority.", criteria: ["low", "high"] },
    unclear: { type: "noul", instructions: "Classify the missing evidence." },
  },
};
const answers = [
  { name: "priority", type: "score", score: 0.75, confidence: 0.75,
    probabilities: [{ label: "high", value: 1, probability: 0.75 }, { label: "low", value: 0, probability: 0.25 }] },
  { name: "unclear", type: "refusal", rawText: "private" },
  { name: "safe", type: "predicate", probability: 0.8 },
  { name: "next", type: "choice", choice: "wait", confidence: 0.9,
    probabilities: [{ value: "wait", probability: 0.9 }, { value: "check", probability: 0.1 }] },
];

test("Decisions mock maps all legacy question types and preserves a partial refusal", () => {
  let wire: unknown;
  const result = evaluateDecisionsShadow(request, input => {
    wire = input;
    return { model: input.model, answers };
  });
  assert.deepEqual(wire, { model: "gpt-6-luna", input: '{"phase":"ready"}', questions: [
    { name: "safe", type: "predicate", instructions: "Is the state safe?" },
    { name: "next", type: "choice", instructions: "Choose a route.", choices: [{ value: "wait", description: "Wait" }, { value: "check", description: "Check" }] },
    { name: "priority", type: "score", instructions: "Rate priority.", levels: [{ label: "low" }, { label: "high" }] },
    { name: "unclear", type: "predicate", instructions: "Classify the missing evidence." },
  ] });
  assert.deepEqual(result, { status: "shadow", source: "mock", answers: {
    safe: { type: "predicate", probability: 0.8 },
    next: { type: "choice", choice: "wait", confidence: 0.9 },
    priority: { type: "score", score: 0.75, confidence: 0.75 },
    unclear: { type: "refusal" },
  } });
});

test("Decisions disabled modes do not invoke a transport, and invalid shadow results are held", () => {
  let calls = 0;
  const broken: DecisionsMock = () => { calls++; throw Error("private"); };
  assert.deepEqual(evaluateDecisionsShadow({ ...request, mode: "off" }, broken), { status: "off" });
  assert.deepEqual(evaluateDecisionsShadow({ ...request, mode: "active" }, broken), { status: "held" });
  assert.equal(calls, 0);
  assert.deepEqual(evaluateDecisionsShadow(request, broken), { status: "held" });
  assert.equal(calls, 1);
  const [score, refusal, safe, choice] = answers;
  for (const invalid of [
    [score, refusal, safe],
    [score, refusal, safe, safe],
    [{ ...score, score: 1.01 }, refusal, safe, choice],
    [{ ...score, probabilities: [{ value: 1, label: "low", probability: 1 }, { value: 0, label: "high", probability: 0 }] }, refusal, safe, choice],
    [score, refusal, { ...safe, probability: NaN }, choice],
    [score, refusal, safe, { ...choice, choice: "foreign" }],
    [score, refusal, safe, { ...choice, probabilities: [{ value: "wait", probability: 0.5 }, { value: "wait", probability: 0.5 }] }],
    [score, refusal, safe, { ...choice, probabilities: [{ value: "wait", probability: 0.5 }, { value: "check", probability: 0.6 }] }],
  ]) assert.deepEqual(evaluateDecisionsShadow(request, ({ model }) => ({ model, answers: invalid })), { status: "held" });
});

test("Task3 uses only the local phase mock in shadow mode and reports differences from Core flags", () => {
  const view: Task3ExecutionView = { schema: "negi-task3-execution-view/1", id: "fixture", configSha256: "a".repeat(64),
    phase: "accepted", canStart: false, canApply: true };
  assert.equal(createTask3DecisionObserver(undefined), undefined);
  assert.equal(createTask3DecisionObserver("off"), undefined);
  for (const mode of ["active", "unexpected"]) {
    const observer = createTask3DecisionObserver(mode, () => assert.fail("mode must stay held"));
    assert.deepEqual(observer?.(view), { status: "held" });
  }
  const observer = createTask3DecisionObserver("shadow");
  assert.deepEqual(observer?.(view), { status: "shadow", source: "mock", core: "owner_review", comparison: "settled", agrees: false });
  assert.deepEqual(observer?.({ ...view, canApply: false }), { status: "shadow", source: "mock", core: "settled", comparison: "settled", agrees: true });
  assert.deepEqual(observer?.({ ...view, canApply: false, application: {
    schema: "negi-task-application-action-state/1", runId: view.id, operationId: view.id, configSha256: view.configSha256,
    application: { status: "applied", holdReason: null, note: "" }, undo: { status: "held", note: "" }, canInspectUndo: false,
  } }), { status: "shadow", source: "mock", core: "owner_review", comparison: "settled", agrees: false });
});
