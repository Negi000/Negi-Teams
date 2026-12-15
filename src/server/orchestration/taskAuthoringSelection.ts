// Immutable pre-approval selections. Call publication only inside the shared
// authoring writer; a damaged or incomplete chain is held for inspection.
import { createHash } from "node:crypto";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import type { VersionedTaskApprovalInput } from "./versionedTaskAuthority.ts";

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task model selection: " + reason); }
async function read(root: string, name: string, limit: number) {
  const path = join(root, name), info = await lstat(path);
  check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.size <= limit &&
    normalized(await realpath(path)) === normalized(path), "unsafe or oversized artifact");
  const file = await open(path, "r"); let bytes: Buffer;
  try {
    const first = await file.stat(), buffer = Buffer.alloc(limit + 1); let count = 0;
    check(first.isFile() && first.dev === info.dev && first.ino === info.ino && first.nlink === 1 && first.size <= limit, "artifact identity changed");
    while (count < buffer.length) {
      const value = await file.read(buffer, count, buffer.length - count, count);
      if (!value.bytesRead) break; count += value.bytesRead;
    }
    const last = await file.stat(), published = await lstat(path);
    check(count <= limit && count === first.size && first.size === last.size && first.mtimeMs === last.mtimeMs &&
      last.nlink === 1 && published.dev === first.dev && published.ino === first.ino && published.nlink === 1 &&
      !published.isSymbolicLink() && published.size === last.size && published.mtimeMs === last.mtimeMs, "artifact changed during read");
    bytes = buffer.subarray(0, count);
  } finally { await file.close(); }
  const sha256 = hash(bytes), ref = `${path}#sha256=${sha256}`;
  check((await readTaskArtifactRef(root, ref)).equals(bytes), "artifact publication changed");
  return { bytes, sha256, ref };
}
async function save(root: string, name: string, bytes: string) {
  const ref = `${join(root, name)}#sha256=${hash(bytes)}`;
  try { await readTaskArtifactRef(root, ref); return ref; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const file = await open(join(root, name), "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  await readTaskArtifactRef(root, ref); return ref;
}
function execution(bytes: Buffer, id: string): VersionedTaskApprovalInput {
  const input = JSON.parse(bytes.toString("utf8")) as VersionedTaskApprovalInput;
  check(input.config?.runId === `task-${id}` && input.config?.approvedPlan?.requestId === id, "execution identity differs");
  return input;
}
export async function readTaskAuthoringSelection(root: string, id: string) {
  const info = await lstat(root);
  check(info.isDirectory() && !info.isSymbolicLink() && normalized(await realpath(root)) === normalized(root), "control directory alias");
  const names = (await readdir(root)).filter(name => name.toLowerCase().startsWith("selection-")).sort();
  check(names.length <= 128 && names.every((name, index) => name === `selection-${String(index + 1).padStart(6, "0")}.json`), "selection chain is incomplete");
  let first;
  try { first = await read(root, "execution.json", 32_000); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    check(names.length === 0, "original execution is missing"); return null;
  }
  let input = execution(first.bytes, id), headSha256 = first.sha256;
  for (const name of names) {
    const row = await read(root, name, 4096), value = JSON.parse(row.bytes.toString("utf8"));
    check(value && Object.keys(value).sort().join() === "executionRef,previousSha256,schema" &&
      value.schema === "negi-task-authoring-selection/1" && value.previousSha256 === headSha256 &&
      typeof value.executionRef === "string" && /^.+#sha256=[0-9a-f]{64}$/.test(value.executionRef), "selection chain differs");
    const sha256 = value.executionRef.slice(-64), expected = `${join(root, `execution-${sha256}.json`)}#sha256=${sha256}`;
    check(normalized(value.executionRef) === normalized(expected), "selection artifact path differs");
    const selected = await read(root, `execution-${sha256}.json`, 32_000);
    check(selected.ref === expected && selected.sha256 === sha256, "selection artifact differs");
    input = execution(selected.bytes, id); headSha256 = row.sha256;
  }
  return { input, headSha256, revision: names.length };
}
export async function saveTaskAuthoringSelection(root: string, id: string, input: VersionedTaskApprovalInput) {
  const current = await readTaskAuthoringSelection(root, id), bytes = JSON.stringify(input);
  check(Buffer.byteLength(bytes) <= 32_000, "execution exceeds bound");
  if (!current) await save(root, "execution.json", bytes);
  else if (canonicalTaskBindingJson(current.input) !== canonicalTaskBindingJson(input)) {
    check(current.revision < 128, "selection history capacity reached");
    const executionRef = await save(root, `execution-${hash(bytes)}.json`, bytes);
    await save(root, `selection-${String(current.revision + 1).padStart(6, "0")}.json`, JSON.stringify({
      schema: "negi-task-authoring-selection/1", previousSha256: current.headSha256, executionRef,
    }));
  }
  return (await readTaskAuthoringSelection(root, id))!;
}
