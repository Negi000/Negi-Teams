// OS-neutral file checks only. These snapshots are diagnostics, never launch authority.
// The caller owns one scratch buffer per verification and uses it sequentially.
import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import { constants, type BigIntStats } from "node:fs";
import { dirname } from "node:path";

function pathIdentity(path: string): string { return process.platform === "win32" ? path.replaceAll("\\", "/").toLowerCase() : path; }
export type FileSnapshot = Readonly<{ path: string; identity: string; sha256: string }>;
export type DirectorySnapshot = Readonly<{ path: string; identity: string }>;
function fileIdentity(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
}

export async function canonicalAncestors(path: string): Promise<readonly DirectorySnapshot[]> {
  const result: DirectorySnapshot[] = [];
  for (let current = path, depth = 0; ; depth += 1) {
    if (depth > 64) throw Error("Task3 runtime package ancestry is too deep");
    const info = await lstat(current, { bigint: true });
    if (!info.isDirectory() || info.isSymbolicLink() || pathIdentity(await realpath(current)) !== pathIdentity(current))
      throw Error("Task3 runtime package directory alias rejected");
    result.push(Object.freeze({ path: current, identity: [info.dev, info.ino, info.mode].join(":") }));
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return Object.freeze(result);
}

export async function verifiedFile(buffer: Buffer, path: string, sizeLimit: number, sha256: string, exactSize?: number): Promise<{ snapshot: FileSnapshot; bytes?: Buffer }> {
  if (!buffer.length) throw Error("Task3 runtime package empty read buffer");
  const before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(sizeLimit) ||
      (exactSize !== undefined && before.size !== BigInt(exactSize)) || pathIdentity(await realpath(path)) !== pathIdentity(path))
    throw Error("Task3 runtime package file identity/size invalid");
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (fileIdentity(before) !== fileIdentity(await handle.stat({ bigint: true })))
      throw Error("Task3 runtime package file changed before read");
    const hash = createHash("sha256"), chunks: Buffer[] = [];
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      length += bytesRead;
      if (length > sizeLimit) throw Error("Task3 runtime package file grew during read");
      hash.update(buffer.subarray(0, bytesRead));
      if (sizeLimit <= 16_384) chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    if (fileIdentity(before) !== fileIdentity(after) || fileIdentity(after) !== fileIdentity(named) ||
        BigInt(length) !== after.size || named.isSymbolicLink() || pathIdentity(await realpath(path)) !== pathIdentity(path))
      throw Error("Task3 runtime package file changed during read");
    if (hash.digest("hex") !== sha256) throw Error("Task3 runtime package SHA-256 differs");
    return {
      snapshot: Object.freeze({ path, identity: fileIdentity(after), sha256 }),
      ...(sizeLimit <= 16_384 ? { bytes: Buffer.concat(chunks) } : {}),
    };
  } finally {
    await handle.close();
  }
}

export async function assertSnapshotCurrent(snapshot: FileSnapshot): Promise<void> {
  const current = await lstat(snapshot.path, { bigint: true });
  if (!current.isFile() || current.isSymbolicLink() || current.nlink !== 1n ||
      fileIdentity(current) !== snapshot.identity ||
      pathIdentity(await realpath(snapshot.path)) !== pathIdentity(snapshot.path))
    throw Error("Task3 runtime package file changed before verification completed");
}
