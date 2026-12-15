// One stable owner per project. A changed source/profile must explicitly hand
// off its existing conversation; it cannot evade an unknown turn with a new ID.
import { createHash } from "node:crypto";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { join, resolve, isAbsolute } from "node:path";
import { MasterConversationInventory } from "./masterConversationInventory.ts";
import { withMasterStorageGuard } from "./masterStorageGuard.ts";
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Task3 planner owner: " + message); }
export function task3PlannerMasterId(projectId: string): string {
  check(typeof projectId === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(projectId), "project identity invalid");
  return "task3-project-" + createHash("sha256").update("negi-task3-planner-owner/1\0" + projectId).digest("hex");
}
async function directory(path: string) {
  const info = await lstat(path);
  check(info.isDirectory() && !info.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "canonical directory required");
}
/** Call only inside the selected configuration lease and a normal admitted
 * host. Never initializes the shared authority/index, adopts a stray directory,
 * repairs a failed registration or deletes a partial publication. */
export async function registerTask3PlannerOwner(input: { root: string; originalMasterId: string; projectId: string }) {
  const options = Object.freeze({ ...input, root: resolve(input.root) });
  check(isAbsolute(input.root) && /^[A-Za-z0-9_-]{1,100}$/.test(options.originalMasterId), "host registration invalid");
  const masterId = task3PlannerMasterId(options.projectId);
  return withMasterStorageGuard(options.root, async () => {
    await directory(options.root); const masters = join(options.root, "masters"); await directory(masters);
    const original = new MasterConversationInventory({ root: options.root, masterId: options.originalMasterId });
    check((await original.audit()).state === "clean", "existing stage inventory requires reconciliation");
    const path = join(masters, masterId), inventory = new MasterConversationInventory({ root: options.root, masterId });
    let exists = true;
    try { await lstat(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") exists = false; else throw error; }
    if (exists) {
      await directory(path); check((await inventory.audit()).state === "clean", "existing owner requires reconciliation");
      return { masterId, created: false as const };
    }
    await mkdir(path); await directory(path);
    // Failure leaves the exact empty directory/committed index for explicit
    // inspection. Do not infer non-commit from timeout or repeat register().
    await inventory.registerEmptyMaster();
    check((await inventory.audit()).state === "clean" && (await original.audit()).state === "clean", "registration outcome unconfirmed");
    return { masterId, created: true as const };
  }, { createIfMissing: false });
}
