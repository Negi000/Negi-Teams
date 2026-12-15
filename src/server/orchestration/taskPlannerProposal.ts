// A planner receipt authorizes the complete original tool proposal, not merely
// a repeated implementation-plan string. Host settings remain separate authority.
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import type { VersionedContractRef } from "./versionedTaskLedger.ts";
import type { TaskPlanFields } from "./taskAuthoring.ts";
export class PlannerProposalInputError extends Error {
  constructor(readonly reason: "shape" | "content" | "references" | "limits" | "scope") {
    super("Planner proposal differs from approved contract");
  }
}
function check(value: unknown, reason?: PlannerProposalInputError["reason"]): asserts value {
  if (!value) throw reason ? new PlannerProposalInputError(reason) : Error("Planner proposal differs from approved contract");
}
function object(value: unknown, reason: "shape" | "references" = "shape"): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value), reason); return value as Record<string, unknown>;
}
function text(value: unknown, limit: number): string {
  check(typeof value === "string" && value.trim().length > 0 && value.length <= limit && !/[\0]/.test(value) && !value.includes("```"), "content");
  return value.trim();
}
function list(value: unknown, limit = 300): string[] {
  check(Array.isArray(value) && value.length > 0 && value.length <= 20, "content");
  const result = value.map(item => text(item, limit)); check(new Set(result).size === result.length, "content"); return result;
}
export function readTaskPlannerProposal(raw: unknown): { profile_id: string; task: TaskPlanFields } {
  const args = object(raw);
  // Accepted integration baselines need their own original-draft authority.
  check(Object.keys(args).sort().join() === "profile_id,task" && typeof args.profile_id === "string" && /^[a-zA-Z0-9._-]{1,100}$/.test(args.profile_id), "shape");
  const row = object(args.task);
  check(Object.keys(row).sort().join() === ["title", "objective", "inScope", "outOfScope", "allowedPaths", "invariants", "acceptance",
    "escalation", "implementationPlan", "references", "maxAttempts", "timeLimitMinutes"].sort().join(), "shape");
  check(Array.isArray(row.references) && row.references.length > 0 && row.references.length <= 50, "references");
  const references = row.references.map(value => {
    const ref = object(value, "references");
    check(Object.keys(ref).sort().join() === "id,sha256,version" && typeof ref.id === "string" && /^[a-zA-Z0-9._-]{1,100}$/.test(ref.id) &&
      Number.isSafeInteger(ref.version) && Number(ref.version) > 0 && typeof ref.sha256 === "string" && /^[0-9a-f]{64}$/.test(ref.sha256), "references");
    return { id: ref.id, version: ref.version as number, sha256: ref.sha256 };
  });
  check(new Set(references.map(ref => ref.id)).size === references.length, "references");
  check(Number.isSafeInteger(row.maxAttempts) && Number(row.maxAttempts) >= 1 && Number(row.maxAttempts) <= 3 &&
    Number.isSafeInteger(row.timeLimitMinutes) && Number(row.timeLimitMinutes) >= 1 && Number(row.timeLimitMinutes) <= 480, "limits");
  const task = { title: text(row.title, 160), objective: text(row.objective, 2000), inScope: list(row.inScope), outOfScope: list(row.outOfScope),
    allowedPaths: list(row.allowedPaths), invariants: list(row.invariants), acceptance: list(row.acceptance), escalation: list(row.escalation),
    implementationPlan: list(row.implementationPlan, 500), references, maxAttempts: row.maxAttempts as number, timeLimitMinutes: row.timeLimitMinutes as number };
  check(task.implementationPlan.join("\n").length <= 4000, "content");
  return { profile_id: args.profile_id, task };
}
export function assertTaskPlannerProposal(raw: unknown, projectExecutionId: string, contract: VersionedContractRef, plan: string): void {
  const proposal = readTaskPlannerProposal(raw), task = proposal.task;
  const equal = (left: unknown, right: unknown) => canonicalTaskBindingJson(left) === canonicalTaskBindingJson(right);
  const sourceNotes = contract.sourceNotes?.filter(note => note.id !== contract.vaultId).map(({ id, version, sha256 }) => ({ id, version, sha256 }));
  const sorted = (refs: Array<{ id: string; version: number; sha256: string }>) => [...refs].sort((a, b) => a.id.localeCompare(b.id));
  check(proposal.profile_id === projectExecutionId && task.objective === contract.objective &&
    equal({ in: task.inScope, out: task.outOfScope, allowedPaths: task.allowedPaths }, contract.scope) &&
    equal(task.invariants, contract.invariants) && equal(task.acceptance, contract.acceptance) && equal(task.escalation, contract.escalation) &&
    equal({ maxAttempts: task.maxAttempts, timeLimitMinutes: task.timeLimitMinutes }, contract.limits) &&
    task.implementationPlan.join("\n") === plan && sourceNotes && equal(sorted(task.references), sorted(sourceNotes)));
}
