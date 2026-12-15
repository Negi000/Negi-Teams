// Storage only. The caller authenticates a committed operation and its exact
// event sequence; this primitive never chooses events or releases old locks.
import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { lstat, open, realpath, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const canonical = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Expected journal append: " + reason); }
// NTFS file IDs can exceed Number.MAX_SAFE_INTEGER even in small directories.
// Read exact OS identities as bigint and serialize normalized decimal strings.
type Identity = { dev: string; ino: string };
export interface ExpectedAppendPlan {
  schema: "negi-expected-journal-append/2"; path: string; file: Identity; parent: Identity;
  baseBytes: number; baseSha256: string; appendText: string; appendSha256: string;
  observedBytes: number; observedSha256: string; finalBytes: number; finalSha256: string;
}
export interface ExpectedAppendCapture {
  raw: Buffer; complete: Buffer; tail: Buffer; file: Identity; parent: Identity;
}
const stamp = (stat: BigIntStats) => JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.nlink].map(n => n.toString()));
const identity = (stat: BigIntStats): Identity => ({ dev: stat.dev.toString(), ino: stat.ino.toString() });
const sameIdentity = (a: Identity, b: Identity) => a.dev === b.dev && a.ino === b.ino;
const LIMIT = 2_000_000;
async function boundedRead(file: Awaited<ReturnType<typeof open>>, size: number) {
  check(size > 0 && size <= LIMIT, "read exceeds bound");
  const buffer = Buffer.alloc(size + 1); let length = 0;
  while (length < buffer.length) { const part = await file.read(buffer, length, buffer.length - length, length); if (!part.bytesRead) break; length += part.bytesRead; }
  check(length === size, "target size changed"); return buffer.subarray(0, length);
}
export async function captureExpectedAppend(path: string): Promise<ExpectedAppendCapture> {
  path = resolve(path);
  const parentPath = dirname(path), parent = await lstat(parentPath, { bigint: true }), before = await lstat(path, { bigint: true });
  check(parent.isDirectory() && !parent.isSymbolicLink() && canonical(await realpath(parentPath)) === canonical(parentPath), "parent alias");
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size > 0n && before.size <= BigInt(LIMIT) &&
    canonical(await realpath(path)) === canonical(path), "target unsafe, absent or oversized");
  const file = await open(path, "r"); let raw: Buffer;
  try { check(stamp(await file.stat({ bigint: true })) === stamp(before), "file changed before read"); raw = await boundedRead(file, Number(before.size));
    check(stamp(await file.stat({ bigint: true })) === stamp(before), "file changed during read"); }
  finally { await file.close(); }
  check(stamp(await lstat(path, { bigint: true })) === stamp(before) && sameIdentity(identity(await lstat(parentPath, { bigint: true })), identity(parent)) &&
    canonical(await realpath(path)) === canonical(path) && canonical(await realpath(parentPath)) === canonical(parentPath), "target replaced during read");
  const end = raw.lastIndexOf(10) + 1, complete = raw.subarray(0, end), text = complete.toString("utf8");
  check(end > 0 && Buffer.from(text, "utf8").equals(complete), "complete prefix invalid UTF-8 or missing");
  return { raw, complete, tail: raw.subarray(end), file: identity(before), parent: identity(parent) };
}
export function expectedAppendPlan(path: string, captured: ExpectedAppendCapture, appendText: string): ExpectedAppendPlan {
  const append = Buffer.from(appendText, "utf8");
  check(append.length > 0 && append.length <= 32_000 && append.at(-1) === 10 &&
    captured.tail.length < append.length && captured.tail.equals(append.subarray(0, captured.tail.length)), "tail differs from expected append");
  const final = Buffer.concat([captured.complete, append]); check(final.length <= LIMIT, "final file exceeds bound");
  return { schema: "negi-expected-journal-append/2", path: resolve(path), file: { ...captured.file }, parent: { ...captured.parent },
    baseBytes: captured.complete.length, baseSha256: hash(captured.complete), appendText, appendSha256: hash(append),
    observedBytes: captured.raw.length, observedSha256: hash(captured.raw), finalBytes: final.length, finalSha256: hash(final) };
}
export function assertExpectedAppendPlan(raw: unknown): asserts raw is ExpectedAppendPlan {
  const p = raw as ExpectedAppendPlan, fields = ["schema", "path", "file", "parent", "baseBytes", "baseSha256", "appendText", "appendSha256", "observedBytes", "observedSha256", "finalBytes", "finalSha256"];
  check(p && Object.keys(p).sort().join() === fields.sort().join() && p.schema === "negi-expected-journal-append/2" &&
    typeof p.path === "string" && resolve(p.path) === p.path && [p.file, p.parent].every(i => i && Object.keys(i).sort().join() === "dev,ino" &&
      [i.dev, i.ino].every(n => typeof n === "string" && /^(0|[1-9][0-9]{0,39})$/.test(n))) &&
    [p.baseSha256, p.appendSha256, p.observedSha256, p.finalSha256].every(s => typeof s === "string" && /^[0-9a-f]{64}$/.test(s)) &&
    [p.baseBytes, p.observedBytes, p.finalBytes].every(n => Number.isSafeInteger(n) && n > 0 && n <= LIMIT) &&
    typeof p.appendText === "string" && Buffer.byteLength(p.appendText) <= 32_000 && p.appendText.endsWith("\n") &&
    p.finalBytes === p.baseBytes + Buffer.byteLength(p.appendText) && p.observedBytes >= p.baseBytes && p.observedBytes < p.finalBytes &&
    hash(p.appendText) === p.appendSha256, "signed plan invalid");
}
/** Returns the signed base for domain-specific proof/reducer validation. */
export function expectedAppendBase(path: string, p: ExpectedAppendPlan, current: ExpectedAppendCapture): Buffer {
  assertExpectedAppendPlan(p);
  check(p.path === resolve(path) && sameIdentity(p.file, current.file) && sameIdentity(p.parent, current.parent) &&
    current.raw.length >= p.observedBytes && current.raw.length <= p.finalBytes, "plan target identity or length changed");
  const base = current.raw.subarray(0, p.baseBytes), suffix = current.raw.subarray(p.baseBytes), append = Buffer.from(p.appendText, "utf8");
  check(base.at(-1) === 10 && hash(base) === p.baseSha256 && suffix.equals(append.subarray(0, suffix.length)) &&
    hash(Buffer.concat([base, append])) === p.finalSha256 &&
    hash(current.raw.subarray(0, p.observedBytes)) === p.observedSha256 &&
    hash(Buffer.concat([base, append.subarray(0, p.observedBytes - p.baseBytes)])) === p.observedSha256,
    "current bytes differ from signed append prefix");
  return base;
}
/** Existing locks are always held. Intent must be independently committed and
 * re-readable before this callback returns a plan. No caller buffer is trusted
 * after an await. The complete final file is replayed before releasing the lock. */
async function materialize<T>(path: string, prepare: (captured: ExpectedAppendCapture) => Promise<ExpectedAppendPlan>,
  validate: (base: Buffer, plan: ExpectedAppendPlan) => Promise<void>, finalRead: () => Promise<T>): Promise<T> {
    path = resolve(path);
    const observed = await captureExpectedAppend(path), saved = structuredClone(await prepare({ ...observed, raw: Buffer.from(observed.raw),
      complete: Buffer.from(observed.complete), tail: Buffer.from(observed.tail), file: { ...observed.file }, parent: { ...observed.parent } }));
    const current = await captureExpectedAppend(path); check(current.raw.equals(observed.raw) && sameIdentity(current.file, observed.file) &&
      sameIdentity(current.parent, observed.parent), "file changed during intent publication");
    const base = expectedAppendBase(path, saved, current); await validate(Buffer.from(base), structuredClone(saved));
    const before = await lstat(path, { bigint: true }); check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n &&
      sameIdentity(identity(before), saved.file) && before.size === BigInt(current.raw.length), "file identity or size changed before positional write");
    const file = await open(path, "r+");
    try {
      check(stamp(await file.stat({ bigint: true })) === stamp(before), "file changed before positional write");
      const reread = await boundedRead(file, Number(before.size)); check(reread.equals(current.raw) && stamp(await file.stat({ bigint: true })) === stamp(before) &&
        stamp(await lstat(path, { bigint: true })) === stamp(before) && sameIdentity(identity(await lstat(dirname(path), { bigint: true })), saved.parent) &&
        canonical(await realpath(path)) === canonical(path) && canonical(await realpath(dirname(path))) === canonical(dirname(path)), "file changed before positional write");
      const append = Buffer.from(saved.appendText, "utf8"); let offset = current.raw.length - saved.baseBytes;
      while (offset < append.length) { const write = await file.write(append, offset, append.length - offset, saved.baseBytes + offset);
        check(write.bytesWritten > 0, "positional write made no progress"); offset += write.bytesWritten; }
      await file.sync();
      check(sameIdentity(identity(await file.stat({ bigint: true })), saved.file), "opened target replaced");
    } finally { await file.close(); }
    const after = await captureExpectedAppend(path); expectedAppendBase(path, saved, after);
    check(after.raw.length === saved.finalBytes && hash(after.raw) === saved.finalSha256, "final file unconfirmed");
    return await finalRead();
}

type Materializer = typeof materialize;
/** Hold every target before classification. An existing lock is never removed.
 * The closure is valid only while these locks are held. */
export async function withExpectedAppendLocks<T>(paths: readonly string[], operation: (repair: Materializer) => Promise<T>): Promise<T> {
  const targets = [...new Set(paths.map(resolvePath => resolve(resolvePath)))].sort(), held: Array<{
    path: string; file: Awaited<ReturnType<typeof open>>; identity: Identity }> = [];
  let active = true;
  try {
    for (const path of targets) {
      const file = await open(path + ".lock", "wx", 0o600);
      try { held.push({ path: path + ".lock", file, identity: identity(await file.stat({ bigint: true })) }); }
      catch (error) { await file.close(); throw error; } // Unknown lock identity stays held.
    }
    const repair: Materializer = (path, prepare, validate, finalRead) => {
      check(active && targets.includes(resolve(path)), "materializer called without its target lock");
      return materialize(path, prepare, validate, finalRead);
    };
    return await operation(repair);
  } finally {
    active = false;
    // Close all owned handles even if one reservation was externally replaced.
    const errors: unknown[] = [];
    for (const owned of held.reverse()) {
      try { await owned.file.close(); const current = await lstat(owned.path, { bigint: true });
        check(current.isFile() && !current.isSymbolicLink() && current.nlink === 1n && sameIdentity(identity(current), owned.identity),
          "repair lock replaced; preserve it"); await unlink(owned.path); }
      catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "Expected journal append: lock cleanup unconfirmed");
  }
}
export async function repairExpectedJournalAppend<T>(path: string, prepare: (captured: ExpectedAppendCapture) => Promise<ExpectedAppendPlan>,
  validate: (base: Buffer, plan: ExpectedAppendPlan) => Promise<void>, finalRead: () => Promise<T>): Promise<T> {
  return withExpectedAppendLocks([path], repair => repair(path, prepare, validate, finalRead));
}
