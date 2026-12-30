// Only for independent reads during startup. Refill a free slot without waiting
// for the slowest item. A failure stops new reads and drains all open handles.
export async function startupReads<T, R>(items: readonly T[], limit: number, read: (item: T) => Promise<R>) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error("Invalid startup read limit");
  const results: R[] = [];
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      try { results[index] = await read(items[index]!); }
      catch (error) { next = items.length; throw error; }
    }
  }
  const workers = Array.from({ length: Math.min(items.length, limit) }, worker);
  for (const result of await Promise.allSettled(workers))
    if (result.status === "rejected") throw result.reason;
  return results;
}
