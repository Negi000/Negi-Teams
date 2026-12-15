import { parseTask3MobileProgress, task3StartHoldLabels, type Task3MobileProgress, type Task3StartHold } from "../../shared/task3MobileProgress.ts";
import type { Task3Authoring } from "./task3Authoring.ts";
import type { Task3ExecutionHost } from "./task3ExecutionHost.ts";
import { task3LiveStageLabels, type Task3LiveStage } from "./task3LiveStage.ts";

export type MobileStartupStage = Task3LiveStage["phase"];
export type MobileExecutionDetail = { elapsedSeconds?: number; startHold?: Task3StartHold };
export type Task3MobileProgressDetail = Task3MobileProgress & MobileExecutionDetail & { startupStage?: MobileStartupStage; processExitConfirmed?: true };

const elapsedPhases = new Set<Task3MobileProgress["phase"]>(["running", "stopping", "reconciling", "verifying", "applying", "restoring"]);

export function parseMobileExecutionDetail({ elapsedSeconds, startHold }: { elapsedSeconds?: unknown; startHold?: unknown },
  progress: Task3MobileProgress | null): MobileExecutionDetail {
  const result: MobileExecutionDetail = {};
  if (elapsedSeconds !== undefined) {
    if (!progress || !elapsedPhases.has(progress.phase) || typeof elapsedSeconds !== "number" ||
        !Number.isSafeInteger(elapsedSeconds) || elapsedSeconds < 0) throw Error("Invalid Task3 elapsed time");
    result.elapsedSeconds = elapsedSeconds;
  }
  if (startHold !== undefined) {
    if ((progress?.phase !== "ready" && progress?.phase !== "waiting-for-capacity") ||
        typeof startHold !== "string" || !Object.hasOwn(task3StartHoldLabels, startHold)) throw Error("Invalid Task3 start hold");
    result.startHold = startHold as Task3StartHold;
  }
  return result;
}

export function parseMobileStartupStage(value: unknown, progress: Task3MobileProgress | null): MobileStartupStage | undefined {
  if (value === undefined) return undefined;
  if ((progress?.phase !== "running" && progress?.phase !== "stopping") ||
      (progress.phase === "stopping" && value !== "draining-runtime") ||
      typeof value !== "string" || !Object.hasOwn(task3LiveStageLabels, value)) throw Error("Invalid Task3 startup stage");
  return value as MobileStartupStage;
}

export function parseMobileProcessExit(value: unknown, progress: Task3MobileProgress | null): true | undefined {
  if (value === undefined) return undefined;
  if (value !== true || progress?.phase !== "needs-reconciliation" || progress.nativePhase === null)
    throw Error("Invalid Task3 process exit observation");
  return true;
}

/** Reduce the existing authenticated views before returning anything to the Worker. */
export function readTask3MobileProgress(authoring: Pick<Task3Authoring, "status">, execution: Pick<Task3ExecutionHost, "status"> | null) {
  return async (draftId: string): Promise<Task3MobileProgressDetail> => {
    const plan = await authoring.status(draftId);
    if (plan.id !== draftId) throw Error("Task3 plan identity differs");
    if (!plan.registered || !execution) return parseTask3MobileProgress({ phase: plan.phase, nativePhase: null });
    const job = await execution.status(draftId);
    if (job.id !== draftId || !plan.configSha256 || job.configSha256 !== plan.configSha256) throw Error("Task3 execution identity differs");
    let phase: Task3MobileProgress["phase"] = job.phase;
    if (job.phase === "accepted") {
      if (job.application?.undo.status === "rolled_back") phase = "rolled-back";
      else if (job.application?.application.status === "applied") phase = "applied";
    }
    const base = parseTask3MobileProgress({ phase, nativePhase: job.nativeProgress?.phase ?? null });
    const live = job.liveStage?.phase;
    const useSigned = live === "connecting-model" && base.nativePhase !== null && base.nativePhase !== "process-bound";
    const startupStage = phase === "running" || phase === "stopping" ? parseMobileStartupStage(useSigned ? undefined : live, base) : undefined;
    const processExitConfirmed = phase === "needs-reconciliation" && job.nativeProgress?.processExitConfirmed === true;
    return { ...base, ...(startupStage ? { startupStage } : {}), ...(processExitConfirmed ? { processExitConfirmed: true } : {}),
      ...parseMobileExecutionDetail(job, base) };
  };
}
