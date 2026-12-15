import { lstat, open, unlink } from "node:fs/promises";
import { join } from "node:path";

/** Same authoring exclusion used by V1 finalization. Unknown ownership is held. */
export async function withTaskAuthoringWriter<T>(authoringRoot: string, operation: () => Promise<T>): Promise<T> {
  const path = join(authoringRoot, "writer.lock"), file = await open(path, "wx", 0o600);
  let pinned: Awaited<ReturnType<typeof file.stat>>;
  try { pinned = await file.stat(); }
  catch {
    try { await file.close(); } catch { /* preserve the recovery lock */ }
    throw Error("approval writer identity unavailable; preserve it for recovery");
  }
  try { return await operation(); }
  finally { try {
    const current = await lstat(path);
    if (current.dev !== pinned.dev || current.ino !== pinned.ino || current.nlink !== 1 || current.isSymbolicLink())
      throw Error("Task approval writer replaced; preserve it");
    await unlink(path);
  } finally { await file.close(); } }
}
