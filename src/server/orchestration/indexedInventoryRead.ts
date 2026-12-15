import { spawn } from "node:child_process";
import { lstat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { decodeMasterInventoryAudit, decodeMasterInventoryLatestStage,
  type MasterInventoryAudit, type MasterInventoryLatestStage } from "./masterConversationInventory.ts";
import { decodeRuntimeInventoryAudit, type RuntimeInventoryAudit } from "./runtimeJournalInventory.ts";
import { masterStorageChildEnv, masterStorageTicket, withMasterStorageGuard } from "./masterStorageGuard.ts";
import { observeRuntimeHelper } from "./runtimeHelperObservation.ts";

export type InventoryReadOrder = "runtime-stage" | "stage-runtime";
export type InventoryStageRead = { action: "audit" } | { action: "latestStage"; requestId: string };
export interface IndexedInventoryRegistration {
  root: string; masterId: string; context: { turnRoot: string; schedulerPath: string };
}
interface Snapshot { runtime: RuntimeInventoryAudit; stage: MasterInventoryAudit | MasterInventoryLatestStage }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Indexed inventory read: " + reason); }
function fields(value: Record<string, unknown>, expected: string[]) {
  check(Object.keys(value).sort().join() === [...expected].sort().join(), "result fields invalid");
}
function selector(stage: InventoryStageRead, order: InventoryReadOrder): void {
  check(order === "runtime-stage" || order === "stage-runtime", "read order invalid");
  check(stage && typeof stage === "object" && !Array.isArray(stage), "stage selection invalid");
  fields(stage, stage.action === "audit" ? ["action"] : ["action", "requestId"]);
  check(stage.action === "audit" || stage.action === "latestStage" && uuid.test(stage.requestId), "stage selection invalid");
}

/** Every row is decoded by the same validators as the original single helper.
 * An echo of the fixed registration/order alone is never sufficient evidence. */
export function decodeIndexedInventoryRead(output: string, registration: IndexedInventoryRegistration,
    stageRequest: InventoryStageRead, order: InventoryReadOrder): Snapshot {
  selector(stageRequest, order);
  const value: unknown = JSON.parse(output);
  check(value && typeof value === "object" && !Array.isArray(value) && JSON.stringify(value) + "\n" === output, "noncanonical helper result");
  const row = value as Record<string, unknown>;
  fields(row, ["schema", "root", "context", "masterId", "order", "stageRequest", "runtime", "stage"]);
  check(row.schema === "negi-inventory-read-batch-result/1" && row.root === registration.root && row.masterId === registration.masterId &&
    isDeepStrictEqual(row.context, registration.context) && row.order === order && isDeepStrictEqual(row.stageRequest, stageRequest), "helper registration mismatch");
  return { runtime: decodeRuntimeInventoryAudit(row.runtime), stage: stageRequest.action === "audit" ?
    decodeMasterInventoryAudit(row.stage, registration.masterId) : decodeMasterInventoryLatestStage(row.stage, registration.masterId, stageRequest.requestId) };
}

/** One fresh child per observation. No cache, mutation, migration or provider I/O.
 * Two observations around another read remain separate calls in the caller. */
export class IndexedInventoryRead {
  private readonly registration: Readonly<IndexedInventoryRegistration>;
  constructor(options: { root: string; turnRoot: string; schedulerPath: string; masterId: string }) {
    check([options.root, options.turnRoot, options.schedulerPath].every(isAbsolute) && /^[a-zA-Z0-9_-]{1,100}$/.test(options.masterId), "absolute server registration required");
    this.registration = Object.freeze({ root: resolve(options.root), masterId: options.masterId,
      context: Object.freeze({ turnRoot: resolve(options.turnRoot), schedulerPath: resolve(options.schedulerPath) }) });
  }
  private async invoke(stage: InventoryStageRead, order: InventoryReadOrder): Promise<Snapshot> {
    const stageRequest = structuredClone(stage);
    selector(stageRequest, order);
    return withMasterStorageGuard(this.registration.root, async () => {
      let filename = fileURLToPath(new URL("../../../scripts/negi_inventory_read_batch.py", import.meta.url));
      try { await lstat(filename); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        filename = fileURLToPath(new URL("../../../../scripts/negi_inventory_read_batch.py", import.meta.url));
      }
      const info = await lstat(filename);
      check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1, "fixed helper unavailable");
      const input = JSON.stringify({ schema: "negi-inventory-read-batch/1", ...this.registration, order, stage: stageRequest,
        storageTicket: masterStorageTicket(this.registration.root) }) + "\n";
      check(Buffer.byteLength(input) <= 100_000, "input too large");
      const child = spawn("python", ["-S", "-B", filename], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
        env: { ...masterStorageChildEnv(), PYTHONIOENCODING: "utf-8" } });
      // Preserve the combined standalone read budget (20s + 30s), both output
      // limits and the envelope overhead. Guard release always awaits close.
      const output = await observeRuntimeHelper(child, input, true, 50_000, 16_001_024);
      return decodeIndexedInventoryRead(output, this.registration, stageRequest, order);
    }, { createIfMissing: false });
  }
  async audit(): Promise<{ runtime: RuntimeInventoryAudit; stage: MasterInventoryAudit }> {
    return this.invoke({ action: "audit" }, "runtime-stage");
  }
  async latestStage(requestId: string, order: InventoryReadOrder): Promise<{ runtime: RuntimeInventoryAudit; stage: MasterInventoryLatestStage }> {
    const result = await this.invoke({ action: "latestStage", requestId }, order);
    return { runtime: result.runtime, stage: result.stage as MasterInventoryLatestStage };
  }
}
