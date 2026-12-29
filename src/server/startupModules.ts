// Node can evaluate a whole import graph without polling the listening sockets.
// Let the event loop handle pending HTTP and chat traffic between groups.
import { setImmediate } from "node:timers/promises";

export async function loadRecoveryModules() {
  await setImmediate();
  const { startupInspections } = await import("./orchestration/scheduler.ts");
  await setImmediate();
  const { LocalReviewService } = await import("./orchestration/reviewService.ts");
  await setImmediate();
  const { LocalTaskService, preflightClosureForStartup } = await import("./orchestration/taskService.ts");
  await setImmediate();
  return { startupInspections, LocalReviewService, LocalTaskService, preflightClosureForStartup,
    ...await import("./taskStartupServices.ts") };
}

export async function loadApplicationModules() {
  await setImmediate();
  const application = await import("./applicationServices.ts");
  await setImmediate();
  return { ...application, ...await import("./managementServices.ts") };
}
