import { lstat, realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";

// Advisory metadata only. A wake cannot authenticate a journal, free a claim,
// or restore dispatch intent. Consumers must use the original scheduler reader.
type Listener = () => void;
type Resource = { listeners: Set<Listener>; ready: Promise<void>; closed: boolean;
  timer?: ReturnType<typeof setTimeout>; stamp: string | null };
const resources = new Map<string, Resource>();
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
async function unlocked(path: string): Promise<boolean> {
  try { await lstat(path + ".lock"); return false; }
  catch (error) { return missing(error); }
}
async function stamp(path: string): Promise<string | null> {
  try {
    if (!await unlocked(path)) return null;
    const parent = dirname(path), directory = await lstat(parent, { bigint: true });
    if (!directory.isDirectory() || directory.isSymbolicLink() || normalized(await realpath(parent)) !== normalized(parent)) return null;
    let target: string;
    try {
      const file = await lstat(path, { bigint: true });
      if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1n || file.size > 64_000_000n) return null;
      target = [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(":");
    } catch (error) { if (!missing(error)) return null; target = "missing"; }
    const after = await lstat(parent, { bigint: true });
    if (directory.dev !== after.dev || directory.ino !== after.ino || !await unlocked(path)) return null;
    return [directory.dev, directory.ino, target].join(":");
  } catch { return null; } // Keep the last stamp across transient I/O/lock errors.
}
function notify(resource: Resource): void {
  for (const listener of [...resource.listeners]) {
    if (resource.closed) return;
    if (!resource.listeners.has(listener)) continue;
    try { void Promise.resolve(listener()).catch(() => {}); } catch { /* Listener failure is not a scheduler mutation. */ }
  }
}

/** One non-overlapping metadata poll per normalized path, only while subscribed.
 * No initial notification, content read, lock acquisition or on-disk sidecar.
 * Polling also survives absent/replaced files and parent directories. It avoids
 * depending on OS watch event delivery; normal append writers change file size.
 * A lock-absence check is advisory, never a substitute for verified read/claim.
 */
export async function subscribeSchedulerExternalChanges(path: string, listener: Listener): Promise<() => void> {
  const registered = resolve(path), key = normalized(registered);
  if (typeof listener !== "function") throw Error("scheduler external change listener invalid");
  let resource = resources.get(key);
  if (!resource) {
    const current: Resource = { listeners: new Set(), ready: Promise.resolve(), closed: false, stamp: null };
    const schedule = () => {
      if (current.closed) return;
      current.timer = setTimeout(() => { void poll(); }, 1000); current.timer.unref();
    };
    const poll = async () => {
      try {
        const next = await stamp(registered);
        if (!current.closed && next !== null && next !== current.stamp) { current.stamp = next; notify(current); }
      } finally { schedule(); }
    };
    current.ready = stamp(registered).then(initial => { current.stamp = initial; schedule(); });
    resources.set(key, current); resource = current;
  }
  // Distinct wrappers preserve independent duplicate-function subscriptions.
  const subscription = () => listener(); resource.listeners.add(subscription);
  await resource.ready;
  let subscribed = true;
  return () => {
    if (!subscribed) return; subscribed = false;
    resource.listeners.delete(subscription);
    if (!resource.listeners.size) {
      resource.closed = true; clearTimeout(resource.timer);
      if (resources.get(key) === resource) resources.delete(key);
    }
  };
}
