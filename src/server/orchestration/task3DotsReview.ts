import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import type { readTask3ReviewEvidence } from "./task3CheckoutVerification.ts";
import type { TaskStorageRegistration } from "./taskService.ts";

export type Task3DotsEvidence = Awaited<ReturnType<typeof readTask3ReviewEvidence>>;
export type Task3DotsSource = (id: string, configSha256?: string, reviewSha256?: string) => Promise<Task3DotsEvidence>;
export const task3DotsFileId = (path: string) => createHash("sha256").update(path).digest("hex");
export const task3DotsIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function localTask3DotsSource(setupRoot: string, registration: TaskStorageRegistration): Task3DotsSource {
  if (![setupRoot, registration.root, registration.turnRoot, registration.schedulerPath].every(isAbsolute)) {
    throw Error("Task3 Dots review paths must be absolute");
  }
  const paths = { ...registration };
  return async (id, configSha256, reviewSha256) => {
    if (!task3DotsIdPattern.test(id)) throw Error("Task3 review ID is invalid");
    const [{ LocalProjectConfiguration }, { LocalProjectSetup }, { existingTask3SchedulerHistory }, { readTask3ReviewEvidence }] = await Promise.all([
      import("./projectConfiguration.ts"), import("./projectSetup.ts"), import("./task3AuthoringStartup.ts"), import("./task3CheckoutVerification.ts"),
    ]);
    const configuration = await LocalProjectConfiguration.openExisting(await LocalProjectSetup.openExisting(setupRoot));
    const { task3Authority } = await existingTask3SchedulerHistory(configuration, paths);
    if (!task3Authority) throw Error("Registered Task3 review storage is unavailable");
    return readTask3ReviewEvidence(task3Authority, id, configSha256, reviewSha256);
  };
}

export async function previewTask3DotsReview(source: Task3DotsSource, id: string) {
  const evidence = await source(id);
  return { scope: { schema_version: "negi-dots-review-scope/1", tasks: [], task3_reviews: [{ task_id: evidence.taskId,
    config_sha256: evidence.configSha256, review_sha256: evidence.reviewSha256, file_ids: [] }] },
  available: evidence.files.map(file => ({ id: task3DotsFileId(file.path), path: file.path, before_oid: file.beforeOid, after_oid: file.afterOid,
    after_sha256: file.afterSha256, before_text_available: file.before !== null, after_text_available: file.after !== null })) };
}
