import { AsyncLocalStorage } from "node:async_hooks";
import type { MasterInventoryLatestStage as Stage } from "./masterConversationInventory.ts";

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
    // One scheduler wave has at most four independent registrations. Do not
    // wait for a full wave: other registrations can belong to different owners.
    setTimeout(() => {
      queues.delete(key);
      void run(group, observe).catch(error => group.forEach(entry => entry.reject(error)));
    }, 15);
  });
  return result.then(rows => ({ ...rows, value }));
}

async function run(group: Item[], observe: Observe) {
  if (group.length > 4) throw Error("Unexpected historical stage batch size");
  const {opening, closing} = await observe(group.map(item => item.id), async rows => {
    const all = await Promise.allSettled(group.map(async (item, i) => item.inspect(rows[i]!)));
    for (const result of all) if (result.status === "rejected") throw result.reason;
  });
  for (const [i,item] of group.entries()) item.resolve({opening: opening[i]!, closing: closing[i]!});
}
