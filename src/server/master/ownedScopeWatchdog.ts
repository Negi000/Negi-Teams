/** Internal lifecycle utility. Both synchronous freshness exceptions and async
 * rejections close the watch and request disposal exactly once. No authority
 * to sign, select accounts, launch processes or call a provider is granted. */
export function startOwnedScopeWatchdog(refresh: () => Promise<unknown>, dispose: () => void | Promise<unknown>, intervalMs = 2000) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1) throw Error("Owned scope watch interval invalid");
  let closed = false, refreshing = false;
  const close = () => { closed = true; clearInterval(timer); };
  const timer = setInterval(() => {
    if (closed || refreshing) return;
    refreshing = true;
    void Promise.resolve().then(refresh).catch(() => {
      if (closed) return;
      close();
      // The owner retains its disposal promise/evidence. Failure must never
      // resume refreshing or report successful termination.
      return Promise.resolve().then(dispose).catch(() => {});
    }).finally(() => { refreshing = false; });
  }, intervalMs);
  timer.unref();
  // The owner can report a freshly completed observation of the same scope.
  // Refreshing the timer preserves the interval and never revives a close.
  const rechecked = () => { if (!closed) timer.refresh(); };
  return Object.freeze({ close, rechecked });
}
