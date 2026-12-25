import { lstat, open, unlink } from "node:fs/promises";
import { join } from "node:path";

export class TaskAuthoringWriterHeld extends Error {
  readonly code = "EEXIST";
  constructor(cause: unknown) { super("EEXIST: Task authoring writer lock already exists", { cause }); }
}

/** Same authoring exclusion used by V1 finalization. Unknown ownership is held. */
export async function withTaskAuthoringWriter<T>(authoringRoot: string, operation: () => Promise<T>): Promise<T> {
  const path = join(authoringRoot, "writer.lock"), file = await open(path, "wx", 0o600).catch(error => {
    if (error.code === "EEXIST") throw new TaskAuthoringWriterHeld(error);
    throw error;
  });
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
