import type { CodexSubscriptionConnection } from "./codexSubscription.ts";
import type { TypedProviderCatalog } from "./providerExecutionContract.ts";

/** Setup metadata is needed before Task3 storage/hosts exist. These readers
 * still authenticate the selected enrollment and installed worker package.
 * Verifying the planner here grants no runtime, session or dispatch authority. */
export async function readSetupTask3Catalogs(
  subscription: Pick<CodexSubscriptionConnection, "taskExecutionCatalog" | "taskPlanningCatalog"> | null | undefined,
  verifyPlannerRuntime: () => Promise<unknown>,
): Promise<TypedProviderCatalog[]> {
  if (!subscription) return [];
  const openingPlanner = await subscription.taskPlanningCatalog();
  let plannerVerified = false;
  if (openingPlanner) {
    try { await verifyPlannerRuntime(); plannerVerified = true; } catch { /* Keep unavailable planner metadata out of the editor. */ }
  }
  const [workerRead, plannerRead] = await Promise.allSettled([
    Promise.resolve().then(() => subscription.taskExecutionCatalog()),
    Promise.resolve().then(() => plannerVerified ? subscription.taskPlanningCatalog() : null),
  ]);
  if (workerRead.status === "rejected") throw workerRead.reason;
  if (plannerRead.status === "rejected") throw plannerRead.reason;
  const worker = workerRead.value, planner = plannerRead.value;
  // A different/closed account during local verification invalidates this
  // observation. Never retain the earlier planner as a usable fallback.
  if (plannerVerified && (!planner || planner.hash !== openingPlanner!.hash)) return [];
  return [...(worker ? [worker] : []), ...(planner && planner.hash !== worker?.hash ? [planner] : [])];
}
