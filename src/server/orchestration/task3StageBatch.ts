import { AsyncLocalStorage } from "node:async_hooks";
import { TaskExecutionTrace } from "../taskExecutionTrace.ts";
import type { MasterInventoryLatestStage as Stage } from "./masterConversationInventory.ts";

// Must match the bounded latest_rows input in negi_master_conversation_inventory.py.
export const startupStageBatchSize = 8;
const trace = new TaskExecutionTrace();
type Observe = (ids: string[], inspect: (rows: Stage[]) => Promise<void>) =>
  Promise<{ opening: Stage[]; closing: Stage[] }>;
type Item = { id: string; inspect: (stage: Stage) => Promise<void>;
  resolve: (result: { opening: Stage; closing: Stage }) => void; reject: (reason: unknown) => void };
const passes = new AsyncLocalStorage<Map<string, Item[]>>();

/** A distinct queue for each side of a scheduler replay. Never retain results. */
export function withStageBatch<T>(read: () => Promise<T>) {
  return passes.run(new Map(), read);
}

export function batchHistoricalStage<T>(key: string, id: string, inspect: (stage: Stage) => Promise<T>, observe: Observe) {
  const queues = passes.getStore();
  if (!queues) return undefined;
  let value: T;
  const result = new Promise<{opening: Stage; closing: Stage}>((resolve, reject) => {
    const item: Item = { id, resolve, reject,
      inspect: AsyncLocalStorage.bind(async stage => { value = await inspect(stage); }) };
    const pending = queues.get(key);
    if (pending) { pending.push(item); return; }
    const group = [item];
    queues.set(key, group);
    // Never wait for a full group. Other readers can have different owners.
    setTimeout(() => {
      queues.delete(key);
      void trace.measure("task3-stage-batch", () => run(group, observe)).catch(error => group.forEach(entry => entry.reject(error)));
    }, 15);
  });
  return result.then(rows => ({ ...rows, value }));
}

async function run(group: Item[], observe: Observe) {
  if (group.length > startupStageBatchSize) throw Error("Unexpected historical stage batch size");
  const {opening, closing} = await observe(group.map(item => item.id), async rows => {
    const all = await Promise.allSettled(group.map(async (item, i) => item.inspect(rows[i]!)));
    for (const result of all) if (result.status === "rejected") throw result.reason;
  });
  for (const [i,item] of group.entries()) item.resolve({opening: opening[i]!, closing: closing[i]!});
}
