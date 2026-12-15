// Trusted Windows participant. Python receives only verified source snapshots
// and Task pins; no provider/configuration authority is inherited in its env.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { masterStorageChildEnv } from "./masterStorageGuard.ts";
import type { VersionedTaskExecutionIdentity } from "./taskExecutionOwner.ts";

export interface NativeOwnerRecord {
  leaf: string;
  identity: { dev: string; ino: string } | null;
  sha256: string | null;
  bytes: string | null;
}
export interface NativeOwnerSource {
  schema: "negi-task-owner-lifecycle/1"; phase: "source"; root: string;
  rootIdentity: { dev: string; ino: string };
  records: NativeOwnerRecord[]; jobs: NativeOwnerRecord[];
}
export interface NativeOwnerFinished {
  schema: "negi-task-owner-lifecycle/1"; phase: "finished";
  ownerId: string; finishedSha256: string; guardPresent: false;
}
interface NativeOwnerLeaseTicket {
  schema: "negi-task-owner-lease/1"; root: string; pid: number; startToken: string;
  identity: VersionedTaskExecutionIdentity; sourceSha256: string; ownerId: string; finishedSha256: string;
  pins: { leaf: string; handle: string; identity: { dev: string; ino: string }; sha256: string | null }[];
}
/** Private trusted-host capability, never an HTTP/body value. Parent-owned
 * native handles protect source and exact reservations through async fsync. */
export interface NativeOwnerLeaseControl {
  readonly publisherPid: number;
  assertHeld(): void;
  verify(): Promise<void>;
  /** Stop only this owned protocol child and await actual close. Parent pins
   * remain held. This never stops a Task/provider or addresses a raw PID. */
  stopPublisher(): Promise<void>;
}
const parentLeases = new Set<string>();
const schema = "negi-task-owner-lifecycle/1";
export const TASK_OWNER_LIFECYCLE_HELPER_SHA256 = "d774594c23ca8d393d74838f549a8d0ea19c3b670222b89cb884ae883415b2b7";
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const check = (value: unknown, message = "Task owner lifecycle held"): void => { if (!value) throw Error(message); };
const fields = (value: unknown, keys: string[]) => Boolean(value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).sort().join() === [...keys].sort().join());
const physical = (value: unknown): value is { dev: string; ino: string } => fields(value, ["dev", "ino"]) &&
  Object.values(value as object).every(item => typeof item === "string" && /^(?:0|[1-9][0-9]{0,20})$/.test(item));
const leaves = ["execution-owner.json", "execution-children.jsonl", "execution-guard.lock", "execution-finished.json", "run.jsonl"];

export function nativeOwnerBytes(record: NativeOwnerRecord): Buffer {
  check(record.bytes !== null); return Buffer.from(record.bytes!, "base64");
}
function validRecord(record: NativeOwnerRecord, limit: number, optional: boolean) {
  if (!fields(record, ["leaf", "identity", "sha256", "bytes"])) return false;
  if (record.bytes === null) return optional && record.identity === null && record.sha256 === null;
  if (typeof record.bytes !== "string" || record.bytes.length > Math.ceil(limit / 3) * 4 || !physical(record.identity) ||
      typeof record.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(record.sha256)) return false;
  const bytes = Buffer.from(record.bytes, "base64");
  return bytes.length <= limit && bytes.toString("base64") === record.bytes && hash(bytes) === record.sha256;
}
async function validateSource(source: NativeOwnerSource, root: string) {
  check(fields(source, ["schema", "phase", "root", "rootIdentity", "records", "jobs"]) &&
    source.schema === schema && source.phase === "source" && source.root === root && physical(source.rootIdentity) &&
    Array.isArray(source.records) && source.records.length === leaves.length && Array.isArray(source.jobs) &&
    source.jobs.length >= 1 && source.jobs.length <= 12);
  const info = await lstat(root, { bigint: true });
  check(info.isDirectory() && !info.isSymbolicLink() && await realpath(root) === root &&
    String(info.dev) === source.rootIdentity.dev && String(info.ino) === source.rootIdentity.ino);
  source.records.forEach((record, index) => check(record.leaf === leaves[index] &&
    validRecord(record, index === 4 ? 2_000_000 : 32_000, index === 2 || index === 3)));
  const seen = new Set<string>();
  source.jobs.forEach(record => {
    check(/^job-exit-[a-f0-9-]{36}\.json$/.test(record.leaf) && !seen.has(record.leaf) && validRecord(record, 64_000, false));
    seen.add(record.leaf);
  });
}
async function helperSource() {
  let filename = fileURLToPath(new URL("../../../scripts/negi_task_owner_lifecycle.py", import.meta.url));
  try { await lstat(filename); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    filename = fileURLToPath(new URL("../../../../scripts/negi_task_owner_lifecycle.py", import.meta.url));
  }
  const info = await lstat(filename);
  check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.size < 100_000);
  const source = (await readFile(filename, "utf8")).replace(/\r\n/g, "\n");
  check(hash(source) === TASK_OWNER_LIFECYCLE_HELPER_SHA256, "Task owner lifecycle helper fingerprint differs");
  return JSON.stringify({ filename, source }) + "\n";
}
const bootstrap = `import json,sys,os
raw=bytearray()
while len(raw)<150001:
    part=os.read(sys.stdin.fileno(),1)
    if not part: break
    raw.extend(part)
    if part==b"\\n": break
if not raw.endswith(b"\\n") or len(raw)>150000: raise ValueError("source header invalid")
row=json.loads(raw)
__file__=row["filename"]
exec(compile(row["source"],row["filename"],"exec"),globals())
`;

async function invokeLease(sources: string, action: "verify-lease" | "release-lease", ticket: NativeOwnerLeaseTicket) {
  const input = JSON.stringify({ schema, action, ticket }) + "\n";
  check(Buffer.byteLength(input) <= 24_000);
  const raw = await new Promise<string>((accept, reject) => {
    const child = spawn("python", ["-I", "-B", "-c", bootstrap], {
      windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: masterStorageChildEnv() });
    let output = "", size = 0, failure: Error | null = null;
    const timer = setTimeout(() => { failure = Error("Task owner lease response deadline"); child.kill(); }, 15_000);
    child.stdout.setEncoding("utf8"); child.stderr.resume();
    child.stdout.on("data", (chunk: string) => {
      size += Buffer.byteLength(chunk);
      if (size > 24_000) { failure = Error("Task owner lease output exceeds bound"); child.kill(); } else output += chunk;
    });
    child.on("error", error => { failure ??= error; }); child.stdin.on("error", error => { failure ??= error; });
    child.on("close", code => { clearTimeout(timer); if (failure || code !== 0) reject(failure ?? Error("Task owner lease held")); else accept(output); });
    child.stdin.end(sources + input);
  });
  const value = JSON.parse(raw);
  check(fields(value, ["schema", "phase"]) && value.schema === schema &&
    value.phase === (action === "verify-lease" ? "lease-verified" : "lease-released") && JSON.stringify(value) + "\n" === raw,
    "Task owner lease response differs");
}

function validateLease(ticket: NativeOwnerLeaseTicket, source: NativeOwnerSource, sourceSha256: string,
  identity: VersionedTaskExecutionIdentity, finished: NativeOwnerFinished) {
  check(fields(ticket, ["schema", "root", "pid", "startToken", "identity", "sourceSha256", "ownerId", "finishedSha256", "pins"]) &&
    ticket.schema === "negi-task-owner-lease/1" && ticket.root === source.root && ticket.pid === process.pid &&
    typeof ticket.startToken === "string" && /^[1-9][0-9]{0,29}$/.test(ticket.startToken) &&
    fields(ticket.identity, Object.keys(identity)) && Object.entries(identity).every(([key, value]) => ticket.identity[key as keyof typeof identity] === value) &&
    ticket.sourceSha256 === sourceSha256 && ticket.ownerId === finished.ownerId && ticket.finishedSha256 === finished.finishedSha256 && Array.isArray(ticket.pins),
    "Task owner parent lease differs");
  const originals = [source.records[0], source.records[1], source.records[4]];
  const jobs = [...source.jobs].sort((a, b) => a.leaf.localeCompare(b.leaf));
  const expected = [".", "process-trees", ...originals.map(row => row.leaf), "execution-finished.json",
    ...jobs.map(row => "process-trees/" + row.leaf), "execution-recovery.lock", "execution-finished.json.pending", "execution-guard.lock"];
  check(ticket.pins.length === expected.length && ticket.pins.every((pin, index) => fields(pin, ["leaf", "handle", "identity", "sha256"]) &&
    pin.leaf === expected[index] && typeof pin.handle === "string" && /^[1-9][0-9]{0,19}$/.test(pin.handle) && physical(pin.identity) &&
    (index < 2 ? pin.sha256 === null : typeof pin.sha256 === "string" && /^[a-f0-9]{64}$/.test(pin.sha256))) &&
    new Set(ticket.pins.map(pin => pin.handle)).size === expected.length, "Task owner lease pins differ");
  check(JSON.stringify(ticket.pins[0].identity) === JSON.stringify(source.rootIdentity), "Task owner root lease differs");
  originals.forEach((record, index) => check(JSON.stringify(ticket.pins[index + 2].identity) === JSON.stringify(record.identity) &&
    ticket.pins[index + 2].sha256 === record.sha256, "Task owner original lease differs"));
  check(ticket.pins[5].sha256 === finished.finishedSha256, "Task owner finished lease differs");
  jobs.forEach((record, index) => check(JSON.stringify(ticket.pins[index + 6].identity) === JSON.stringify(record.identity) &&
    ticket.pins[index + 6].sha256 === record.sha256, "Task owner Job lease differs"));
}

/** Default publication holds native child pins. Atomic recovery additionally
 * transfers them and owned reservations into this parent before consume.
 * Ambiguous transfer/release keeps registration held until parent exit. */
export async function publishNativeTaskOwner(root: string, identity: VersionedTaskExecutionIdentity,
  validate: (source: NativeOwnerSource, sourceSha256: string, assertHeld: () => void) => Promise<string>,
  consume: (finished: NativeOwnerFinished, assertHeld: () => void, lease?: NativeOwnerLeaseControl) => Promise<void>,
  options: { parentLease?: boolean } = {}): Promise<NativeOwnerFinished> {
  check(process.platform === "win32" && isAbsolute(root) && resolve(root) === root);
  check(!parentLeases.has(root), "Task owner parent lease is held");
  const sources = await helperSource(), input = JSON.stringify({ schema, root, identity: structuredClone(identity),
    ...(options.parentLease ? { lease: "parent-held/1" } : {}) }) + "\n";
  check(Buffer.byteLength(input) <= 24_000);
  return new Promise((accept, reject) => {
    const child = spawn("python", ["-I", "-B", "-c", bootstrap], {
      windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: masterStorageChildEnv() });
    let buffer = Buffer.alloc(0), size = 0, lines = 0, failure: Error | null = null;
    let finished: NativeOwnerFinished | null = null, operation = Promise.resolve(), released = false, closed = false;
    let source: NativeOwnerSource | null = null, sourceSha256: string | null = null, ticket: NativeOwnerLeaseTicket | null = null;
    const fail = (error: unknown) => { failure ??= error instanceof Error ? error : Error("Task owner lifecycle held"); child.stdin.end(); };
    const assertHeld = () => { if (failure) throw failure; check(!released && (ticket ? parentLeases.has(root) : !closed), "Task owner native gate closed"); };
    // Stop only this owned protocol child on a response deadline, then await
    // actual close. Partial/published files are preserved; no retry is started.
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => {
      fail(Error("Task owner lifecycle response deadline")); child.kill();
    }, 30_000); };
    arm(); child.stderr.resume(); child.stdin.on("error", error => { if (!ticket) fail(error); }); child.on("error", fail);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 6_000_000) { fail(Error("Task owner lifecycle output exceeds bound")); return; }
      buffer = Buffer.concat([buffer, chunk]);
      for (let end; (end = buffer.indexOf(10)) >= 0;) {
        const raw = buffer.subarray(0, end + 1); buffer = buffer.subarray(end + 1); const index = lines++;
        clearTimeout(timer);
        operation = operation.then(async () => {
          if (failure) throw failure;
          const text = new TextDecoder("utf-8", { fatal: true }).decode(raw), value = JSON.parse(text);
          check(Buffer.from(text).equals(raw) && text.endsWith("\n") && !text.slice(0, -1).includes("\n"));
          if (index === 0) {
            await validateSource(value, root);
            source = structuredClone(value); sourceSha256 = hash(raw);
            const finishedText = await validate(structuredClone(value), hash(raw), assertHeld);
            check(typeof finishedText === "string" && Buffer.byteLength(finishedText) <= 32_000);
            if (failure) throw failure;
            if (options.parentLease) { check(!parentLeases.has(root)); parentLeases.add(root); }
            child.stdin.write(JSON.stringify({ schema, phase: "validated", sourceSha256: hash(raw), finishedText }) + "\n"); arm();
          } else if (index === 1) {
            check(fields(value, ["schema", "phase", "ownerId", "finishedSha256", "guardPresent", ...(options.parentLease ? ["lease"] : [])]) &&
              value.schema === schema && value.phase === "finished" && typeof value.ownerId === "string" &&
              typeof value.finishedSha256 === "string" && /^[a-f0-9]{64}$/.test(value.finishedSha256) && value.guardPresent === false);
            finished = { schema, phase: "finished", ownerId: value.ownerId, finishedSha256: value.finishedSha256, guardPresent: false };
            let lease: NativeOwnerLeaseControl | undefined;
            if (options.parentLease) {
              check(source && sourceSha256);
              validateLease(value.lease, source!, sourceSha256!, identity, finished);
              ticket = structuredClone(value.lease);
              lease = { publisherPid: child.pid!, assertHeld, verify: async () => {
                assertHeld(); await invokeLease(sources, "verify-lease", ticket!); assertHeld();
              }, stopPublisher: async () => {
                assertHeld(); if (closed) return;
                await new Promise<void>((accept, reject) => {
                  child.once("close", () => accept());
                  if (!child.kill()) reject(Error("Owned publisher stop was not confirmed"));
                });
                assertHeld();
              } };
              await lease.verify();
            }
            await consume(structuredClone(finished), assertHeld, lease);
            assertHeld(); released = true;
            if (!closed) { child.stdin.end(JSON.stringify({ schema, phase: "release", finishedSha256: value.finishedSha256 }) + "\n"); arm(); }
          } else throw Error("Task owner lifecycle extra response");
        }).catch(fail);
      }
    });
    child.on("close", code => {
      closed = true; clearTimeout(timer);
      // A complete lease response can be queued behind async validation when
      // the publisher exits. Authenticate that ticket before deciding whether
      // transferred parent pins still authorize consume. Partial output holds.
      if (!released && !ticket && !(options.parentLease && lines === 2 && buffer.length === 0))
        failure ??= Error("Task owner native gate closed before release");
      void operation.then(async () => {
        if (ticket) {
          try { await invokeLease(sources, "release-lease", ticket); parentLeases.delete(root); }
          catch (error) { failure ??= error instanceof Error ? error : Error("Task owner parent lease held"); }
        }
        if (failure || (!ticket && code !== 0) || !released || lines !== 2 || buffer.length || !finished) reject(failure ?? Error("Task owner lifecycle held"));
        else accept(finished);
      }, reject);
    });
    child.stdin.write(sources + input);
  });
}
