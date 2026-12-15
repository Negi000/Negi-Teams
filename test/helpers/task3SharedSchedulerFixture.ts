import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { RuntimeJournalInventory } from "../../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler } from "../../src/server/orchestration/scheduler.ts";
import { withMasterStorageGuard } from "../../src/server/orchestration/masterStorageGuard.ts";
import type { registeredTask3WorkflowFixture } from "./task3WorkflowFixture.ts";

/** Real synthetic fixture ledgers; no provider process or account verification. */
export async function task3SharedSchedulerFixture(f: Awaited<ReturnType<typeof registeredTask3WorkflowFixture>>) {
  await f.brain.stop(); await f.tasks.close();
  const schedulerPath = join(f.root, "scheduler.jsonl"), root = join(f.root, "task-state", "master-conversations"),
    turnRoot = join(f.root, "task-state", "master-turns");
  await mkdir(join(root, "masters", "master"), { recursive: true }); await mkdir(turnRoot);
  await writeFile(join(root, "signing-key.json"), JSON.stringify({ schemaVersion: "negi-master-conversation-key/1", key: randomBytes(32).toString("hex") }) + "\n");
  await withMasterStorageGuard(root, async () => {});
  const inventory = new RuntimeJournalInventory({ root, turnRoot, schedulerPath });
  const preview = await inventory.previewBaseline();
  await inventory.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 });
  const scheduler = new FileScheduler(schedulerPath, { journal: inventory.schedulerJournal() });
  await scheduler.ensureSubscriptionConfiguration({ maxConcurrent: 1, planners: 1, workers: 1 });
  return { scheduler, inventory };
}
