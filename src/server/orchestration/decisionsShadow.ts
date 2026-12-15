import { validateJevRequest, type JevQuestion, type JevRequest } from "./jevShadow.ts";

const model = "gpt-6-luna";
type Question = { name: string; instructions: string } & (
  | { type: "predicate" }
  | { type: "choice"; choices: { value: string; description: string }[] }
  | { type: "score"; levels: { label: string }[] }
);
type Answer =
  | { type: "predicate"; probability: number }
  | { type: "choice"; choice: string; confidence: number }
  | { type: "score"; score: number; confidence: number }
  | { type: "refusal" };
export type DecisionsMock = (request: { model: string; input: string; questions: Question[] }) => unknown;
export type DecisionsShadowResult =
  | { status: "off" | "held" }
  | { status: "shadow"; source: "mock"; answers: Record<string, Answer> };

function wireQuestion(name: string, question: JevQuestion): Question {
  const base = { name, instructions: question.instructions };
  switch (question.type) {
    case "noul": return { ...base, type: "predicate" };
    case "choice": return { ...base, type: "choice",
      choices: Object.entries(question.criteria).map(([value, description]) => ({ value, description })) };
    case "score": return { ...base, type: "score", levels: question.criteria.map(label => ({ label })) };
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function inRange(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;
}

function validDistribution(value: unknown, keys: Map<string | number, string | undefined>): boolean {
  if (!Array.isArray(value) || value.length !== keys.size) return false;
  let total = 0;
  for (const row of value) {
    if (!record(row) || (typeof row.value !== "string" && typeof row.value !== "number") ||
        !keys.has(row.value) || !inRange(row.probability, 1)) return false;
    const label = keys.get(row.value);
    if (label !== undefined && row.label !== label) return false;
    keys.delete(row.value);
    total += row.probability;
  }
  return Math.abs(total - 1) <= 0.001;
}

function readAnswer(answer: Record<string, unknown>, question: Question): Answer | null {
  if (answer.type === "refusal") return { type: "refusal" };
  if (answer.type !== question.type) return null;
  if (question.type === "predicate") return inRange(answer.probability, 1)
    ? { type: "predicate", probability: answer.probability } : null;
  if (!inRange(answer.confidence, 1)) return null;
  if (question.type === "choice") {
    const keys = new Map(question.choices.map(({ value }) => [value, undefined]));
    if (typeof answer.choice === "string" && keys.has(answer.choice) && validDistribution(answer.probabilities, keys)) {
      return { type: "choice", choice: answer.choice, confidence: answer.confidence };
    }
  } else if (inRange(answer.score, question.levels.length - 1) &&
      validDistribution(answer.probabilities, new Map(question.levels.map(({ label }, index) => [index, label])))) {
    return { type: "score", score: answer.score, confidence: answer.confidence };
  }
  return null;
}

/** The only transport is an in-process mock. Active mode is reserved for a separately authorized integration. */
export function evaluateDecisionsShadow(request: Omit<JevRequest, "reviewedForExternalTransmission">, mock: DecisionsMock): DecisionsShadowResult {
  if (request.mode === "off") return { status: "off" };
  if (request.mode !== "shadow") return { status: "held" };
  try {
    validateJevRequest({ ...request, reviewedForExternalTransmission: false });
    const questions = Object.entries(request.questions).map(([name, question]) => wireQuestion(name, question));
    if (questions.some(question => question.type === "choice" && question.choices.length > 255)) return { status: "held" };
    const result = mock({ model, input: JSON.stringify(request.state) ?? "null", questions });
    if (!record(result) || result.model !== model || !Array.isArray(result.answers) ||
        result.answers.length !== questions.length) return { status: "held" };
    const pending = new Map(questions.map(question => [question.name, question]));
    const answers = new Map<string, Answer>();
    for (const row of result.answers) {
      if (!record(row) || typeof row.name !== "string") return { status: "held" };
      const question = pending.get(row.name);
      const answer = question && readAnswer(row, question);
      if (!answer) return { status: "held" };
      pending.delete(row.name);
      answers.set(row.name, answer);
    }
    return { status: "shadow", source: "mock", answers: Object.fromEntries(answers) };
  } catch {
    return { status: "held" };
  }
}
