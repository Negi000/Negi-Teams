import { evaluateDecisionsShadow, type DecisionsMock } from "./decisionsShadow.ts";
import type { Task3ExecutionView } from "./task3ExecutionHost.ts";

const criteria = {
  owner_review: "An operator needs to check or act on the task.",
  working: "A runner operation is in progress or waiting for capacity.",
  settled: "The current task operation is settled.",
};
type Category = keyof typeof criteria;
const byPhase = {
  ready: "owner_review", "waiting-for-capacity": "working", "needs-reconciliation": "owner_review",
  failed: "owner_review", interrupted: "owner_review", "awaiting-verification": "owner_review",
  running: "working", stopping: "working", attention: "owner_review", reconciling: "working",
  verifying: "working", review: "owner_review", "verification-failed": "owner_review",
  accepted: "settled", applying: "working", restoring: "working",
} satisfies Record<Task3ExecutionView["phase"], Category>;

const phaseMock: DecisionsMock = ({ model, input, questions }) => {
  const { phase } = JSON.parse(input) as { phase: Task3ExecutionView["phase"] };
  const choice = byPhase[phase];
  return { model, answers: [{ name: questions[0]?.name, type: "choice", choice, confidence: 1,
    probabilities: Object.keys(criteria).map(value => ({ value, probability: value === choice ? 1 : 0 })) }] };
};

export type Task3DecisionAdvisory =
  | { status: "held" }
  | { status: "shadow"; source: "mock"; core: Category; comparison: Category; agrees: boolean };
export type Task3DecisionObserver = (view: Task3ExecutionView) => Task3DecisionAdvisory;

export function createTask3DecisionObserver(mode: string | undefined, mock = phaseMock): Task3DecisionObserver | undefined {
  if (mode === undefined || mode === "" || mode === "off") return undefined;
  if (mode !== "shadow") return () => ({ status: "held" });
  return view => {
    if (!Object.hasOwn(byPhase, view.phase)) return { status: "held" };
    const result = evaluateDecisionsShadow({
      gate: "routing", mode, state: { phase: view.phase }, taskVersion: "task3", rubricVersion: "attention/1",
      questions: { attention: { type: "choice", instructions: "Classify the task phase for the owner.", criteria } },
    }, mock);
    if (result.status !== "shadow") return { status: "held" };
    const answer = result.answers.attention;
    if (answer?.type !== "choice" || !Object.hasOwn(criteria, answer.choice)) return { status: "held" };
    const needsOperator = view.canStart || view.canVerify || view.canApply || view.review?.canAccept ||
      view.recoverySha256 || view.application?.application.status === "held" || view.application?.undo.status === "held";
    const core = needsOperator ? "owner_review" : byPhase[view.phase];
    const comparison = answer.choice as Category;
    return { status: "shadow", source: result.source, core, comparison, agrees: core === comparison };
  };
}
