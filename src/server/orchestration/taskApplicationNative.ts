// The application writer is a private Windows host capability.  Its input is
// a host captured byte bundle; it is never an HTTP, provider, or model field.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { masterStorageChildEnv } from "./masterStorageGuard.ts";
import type { TaskApplicationObjectState } from "./taskApplicationObjectEvidence.ts";

export interface TaskApplicationNativeInput {
  operationId: string;
  repository: string;
  gitDirectory: string;
  commonDirectory: string;
  stateRoot: string;
  gitPins: Array<{ path: string; bytes: string | null }>;
  files: Array<{ path: string; before: string | null; after: string | null }>;
}

export type TaskApplicationNativeOutcome = "applied" | "rolled_back" | "held";

/** Produced only by this fixed-source bridge after the same child's normal
 * finish frame, actual exit zero and fully drained stdout have been observed.
 * PIDs are provenance, never a substitute for that live ChildProcess handle. */
export interface TaskApplicationNativeCompletion {
  schema: "negi-task-application-native-completion/1";
  operationId: string; nativeSchema: NativeSchema; packetSha256: string;
  sources: { ownerSha256: string; applicationSha256: string; undoSha256: string | null };
  outcome: "applied" | "rolled_back"; journalRef: string;
  objectStateRef: string | null; quarantineRef: string | null;
  finishedFrameSha256: string; stdoutSha256: string; stdoutBytes: number;
  parent: { pid: number; startToken: string }; childPid: number; exitCode: 0;
}
export type TaskApplicationNativeFinished = (completion: TaskApplicationNativeCompletion) => Promise<void>;
export interface TaskApplicationNativeCheckpoint {
  schema: "negi-task-application-native-checkpoint/1";
  operationId: string; nativeSchema: NativeSchema; packetSha256: string;
  sources: TaskApplicationNativeCompletion["sources"];
  readyFrame: string;
}
export interface TaskApplicationNativeCheckpointBinding {
  readonly checkpoint: TaskApplicationNativeCheckpoint;
  bindIntent(nativeReadyRef: string, intentRef: string): Promise<void>;
}
export type TaskApplicationNativeCheckpointControl = TaskApplicationNativeEvidenceControl & TaskApplicationNativeCheckpointBinding;
export type TaskApplicationNativeUndoCheckpointControl = TaskApplicationNativeUndoControl & TaskApplicationNativeCheckpointBinding;

export interface TaskApplicationNativeResult {
  outcome: TaskApplicationNativeOutcome;
  journalRef: string;
}

export interface TaskApplicationNativeEvidenceResult extends TaskApplicationNativeResult {
  objectStateRef: string | null;
}

export interface TaskApplicationNativeControl {
  apply(): Promise<TaskApplicationNativeResult>;
  rollback(): Promise<TaskApplicationNativeResult>;
  finish(onFinished?: TaskApplicationNativeFinished): Promise<void>;
  assertHeld(): void;
}

export interface TaskApplicationNativeEvidenceControl extends TaskApplicationNativeControl {
  readonly originalObjectStateRef: string;
  apply(): Promise<TaskApplicationNativeEvidenceResult>;
  rollback(): Promise<TaskApplicationNativeEvidenceResult>;
}
export interface TaskApplicationNativeUndoData {
  applicationRoot: string;
  beforeState: TaskApplicationObjectState;
  appliedState: TaskApplicationObjectState;
  parents: Array<{ path: string; parents: Array<{ path: string; dev: string; ino: string }> }>;
}
export interface TaskApplicationNativeUndoResult extends TaskApplicationNativeEvidenceResult { quarantineRef: string | null; }
export interface TaskApplicationNativeUndoControl {
  readonly originalObjectStateRef: string;
  rollback(): Promise<TaskApplicationNativeUndoResult>;
  finish(onFinished?: TaskApplicationNativeFinished): Promise<void>;
  assertHeld(): void;
}

export const TASK_APPLICATION_NATIVE_SCHEMA = "negi-task-application-native/1" as const;
export const TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA = "negi-task-application-native/2" as const;
export const TASK_APPLICATION_NATIVE_UNDO_SCHEMA = "negi-task-application-undo-native/1" as const;
export const TASK_APPLICATION_NATIVE_CHECKPOINT_SCHEMA = "negi-task-application-native/3" as const;
export const TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA = "negi-task-application-undo-native/2" as const;
export const TASK_APPLICATION_NATIVE_LEGACY_UNDO_HELPER_SHA256 = "d418b7e5e4b8c252b18a5f4d0313d78c93b7a3d89feed57242bf47cc0764abf1";
export const TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256 = "e5f113e64627a529a9de606a00fa6ac484223833c0d85b4766646bd223fecfbf";
type NativeSchema = typeof TASK_APPLICATION_NATIVE_SCHEMA | typeof TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA | typeof TASK_APPLICATION_NATIVE_UNDO_SCHEMA |
  typeof TASK_APPLICATION_NATIVE_CHECKPOINT_SCHEMA | typeof TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA;
export const TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256 =
  "d774594c23ca8d393d74838f549a8d0ea19c3b670222b89cb884ae883415b2b7";
export const TASK_APPLICATION_NATIVE_LEGACY_OWNER_HELPER_SHA256 =
  "f61b94223b798afb245c470c67f64940703e533747f69b763f61074e20c9e74e";
// This is the SHA-256 of the normalized LF source below.  Keeping it in the
// bridge makes an edited on-disk helper fail closed before Python starts.
export const TASK_APPLICATION_NATIVE_LEGACY_HELPER_SHA256 =
  "0f403eee3afcebcbb565dfb73ec67bccea7128b98f90bae51f00a72fa86d03b5";
export const TASK_APPLICATION_NATIVE_HELPER_SHA256 = "d6a4c238d81fcb2b56c7f4e1dfb2709db183652c82a4266e2b48709b7a00765d";
export const TASK_APPLICATION_NATIVE_LOCK_LEAF = "negi-task-application.lock";

const MAX_FILES = 100;
const MAX_BUNDLE_BYTES = 20_000_000;
const MAX_GIT_PIN_BYTES = 10_000_000;
const MAX_INPUT_BYTES = 48_000_000;
const OP_RE = /^[A-Za-z0-9._-]{1,100}$/u;
const SHA_RE = /^[a-f0-9]{64}$/u;
const OBJECT_STATE_LEAF = { before: "object-before.json", applied: "object-applied.json", rolled_back: "object-rolled-back.json" } as const;
const helperPath = fileURLToPath(new URL("../../../scripts/negi_task_application.py", import.meta.url));
const helperFallbackPath = fileURLToPath(new URL("../../../../scripts/negi_task_application.py", import.meta.url));
const ownerPath = fileURLToPath(new URL("../../../scripts/negi_task_owner_lifecycle.py", import.meta.url));
const ownerFallbackPath = fileURLToPath(new URL("../../../../scripts/negi_task_owner_lifecycle.py", import.meta.url));
const undoPath = fileURLToPath(new URL("../../../scripts/negi_task_application_undo.py", import.meta.url));
const undoFallbackPath = fileURLToPath(new URL("../../../../scripts/negi_task_application_undo.py", import.meta.url));

const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const fields = (value: unknown, keys: string[]) => Boolean(value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).sort().join() === [...keys].sort().join());
const fail: (value: unknown, message: string) => asserts value = (value, message) => { if (!value) throw Error(message); };
const normalizedPath = (value: string) => resolve(value).replace(/[\\/]+$/u, "").toLowerCase();
const samePath = (left: string, right: string) => normalizedPath(left) === normalizedPath(right);

function decodeBase64(value: string, allowEmpty = true): Buffer {
  fail(typeof value === "string" && (allowEmpty || value.length > 0) && value.length % 4 !== 1, "Task application base64 is invalid");
  const bytes = Buffer.from(value, "base64");
  fail(bytes.toString("base64") === value, "Task application base64 is not canonical");
  return bytes;
}

function validRelativePath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 4096 || value.includes("\\") || value.includes(":")) return false;
  if (value.startsWith("/") || value.includes("\0")) return false;
  return value.split("/").every(part => part.length > 0 && part.length <= 255 && ![".", "..", ".git"].includes(part.toLowerCase()) &&
    !/[. ]$/u.test(part) && !/[\u0000-\u001f\u007f]/u.test(part) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(part));
}

async function regularDirectory(path: string): Promise<{ path: string; dev: string; ino: string }> {
  fail(isAbsolute(path) && resolve(path) === path && !path.includes("\0"), "Task application path is not canonical");
  const info = await lstat(path, { bigint: true });
  fail(info.isDirectory() && !info.isSymbolicLink(), "Task application directory is not regular");
  fail(resolve(await realpath(path)) === resolve(path), "Task application directory alias is unsafe");
  return { path: resolve(path), dev: String(info.dev), ino: String(info.ino) };
}

export function taskApplicationVolumeHold<T extends bigint | string>(
  repository: T, git: T, common: T, storage: T, allowSeparate: boolean,
): "git-volume" | "state-volume" | null {
  // A checkpoint can keep every rename in target-volume state storage while
  // holding the linked repository's external Git pins/lock on their own volume.
  if (git !== common || repository !== git && !(allowSeparate && repository === storage)) return "git-volume";
  if (repository !== storage && !allowSeparate) return "state-volume";
  return null;
}

function validateInput(raw: TaskApplicationNativeInput): TaskApplicationNativeInput {
  fail(fields(raw, ["operationId", "repository", "gitDirectory", "commonDirectory", "stateRoot", "gitPins", "files"]), "Task application input fields differ");
  fail(OP_RE.test(raw.operationId), "Task application operation id is invalid");
  for (const path of [raw.repository, raw.gitDirectory, raw.commonDirectory, raw.stateRoot]) {
    fail(typeof path === "string" && isAbsolute(path) && resolve(path) === path && !path.includes("\0"), "Task application root is invalid");
  }
  fail(Array.isArray(raw.gitPins) && raw.gitPins.length <= 40, "Task application Git pin count is invalid");
  fail(Array.isArray(raw.files) && raw.files.length > 0 && raw.files.length <= MAX_FILES, "Task application file count is invalid");
  const paths = new Set<string>();
  let total = 0;
  for (const pin of raw.gitPins) {
    fail(fields(pin, ["path", "bytes"]) && typeof pin.path === "string" && isAbsolute(pin.path) && resolve(pin.path) === pin.path,
      "Task application Git pin is invalid");
    const key = normalizedPath(pin.path);
    fail(!paths.has(key), "Task application Git pin is duplicated");
    paths.add(key);
    if (pin.bytes !== null) fail(typeof pin.bytes === "string" && decodeBase64(pin.bytes).length <= MAX_GIT_PIN_BYTES, "Task application Git pin bytes are invalid");
  }
  const fileKeys: string[] = [];
  for (const file of raw.files) {
    fail(fields(file, ["path", "before", "after"]) && validRelativePath(file.path), "Task application file is invalid");
    const key = file.path.normalize("NFC").toLowerCase();
    fail(!fileKeys.some(other => key === other || key.startsWith(other + "/") || other.startsWith(key + "/")),
      "Task application file paths collide");
    fileKeys.push(key);
    fail(file.before !== null || file.after !== null, "Task application file has no bytes");
    const before = file.before === null ? null : decodeBase64(file.before);
    const after = file.after === null ? null : decodeBase64(file.after);
    total += (before?.length ?? 0) + (after?.length ?? 0);
    fail(total <= MAX_BUNDLE_BYTES, "Task application byte bundle exceeds bound");
  }
  return structuredClone(raw);
}

async function sourceSnapshot(path: string, expected: string, limit = 100_000): Promise<{ filename: string; source: string; sha256: string }> {
  const info = await lstat(path);
  fail(info.isFile() && !info.isSymbolicLink() && Number(info.nlink) === 1 && info.size < limit, "Native helper source is unsafe");
  const source = (await readFile(path, "utf8")).replace(/\r\n/g, "\n");
  const sha256 = hash(source);
  fail(sha256 === expected, "Native helper fingerprint differs");
  return { filename: path, source, sha256 };
}

async function helperSourcePath(primary: string, fallback: string): Promise<string> {
  try {
    await lstat(primary);
    return primary;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return fallback;
  }
}

const bootstrap = String.raw`import json,sys,types,hashlib
def _line(limit):
    raw=sys.stdin.buffer.readline(limit+1)
    if not raw or not raw.endswith(b"\n") or len(raw)>limit: raise ValueError("source snapshot missing")
    return json.loads(bytes(raw))
owner=_line(300000)
application=_line(300000)
for row in (owner,application):
    if not isinstance(row,dict) or set(row.keys())!={"filename","source","sha256"}: raise ValueError("source snapshot invalid")
    if hashlib.sha256(row["source"].encode("utf-8")).hexdigest()!=row["sha256"]: raise ValueError("source snapshot fingerprint invalid")
owner_module=types.ModuleType("negi_task_owner_lifecycle_snapshot")
owner_module.__file__=owner["filename"]
sys.modules[owner_module.__name__]=owner_module
exec(compile(owner["source"],owner["filename"],"exec"),owner_module.__dict__,owner_module.__dict__)
main_module=sys.modules["__main__"]
main_module.__file__=application["filename"]
for key,value in owner_module.__dict__.items():
    if key not in ("__name__","__file__","__package__","__spec__"): main_module.__dict__[key]=value
exec(compile(application["source"],application["filename"],"exec"),main_module.__dict__,main_module.__dict__)
`;
const undoBootstrap = String.raw`import json,sys,types,hashlib
def _line(limit):
    raw=sys.stdin.buffer.readline(limit+1)
    if not raw or not raw.endswith(b"\n") or len(raw)>limit: raise ValueError("undo source snapshot missing")
    return json.loads(raw)
owner,application,undo=(_line(300000) for _ in range(3))
for row,limit in ((owner,100000),(application,110000),(undo,40000)):
    if not isinstance(row,dict) or set(row)!={"filename","source","sha256"}: raise ValueError("undo snapshot fields differ")
    source=row["source"].encode("utf-8")
    if len(source)>=limit or hashlib.sha256(source).hexdigest()!=row["sha256"]: raise ValueError("undo snapshot fingerprint differs")
previous={}
for name,row in (("negi_undo_owner_snapshot",owner),("negi_undo_application_snapshot",application),("__main__",undo)):
    module=sys.modules["__main__"] if name=="__main__" else types.ModuleType(name)
    module.__file__=row["filename"]
    sys.modules[name]=module
    module.__dict__.update({key:value for key,value in previous.items() if key not in ("__name__","__file__","__package__","__spec__")})
    exec(compile(row["source"],row["filename"],"exec"),module.__dict__,module.__dict__)
    previous=module.__dict__
`;

interface NativeLeasePin {
  path: string;
  kind: string;
  handle: string | null;
  identity: { dev: string; ino: string };
  sha256: string | null;
}
interface NativeLease {
  schema: "negi-task-application-native-lease/1";
  pid: number;
  startToken: string;
  operationId: string;
  pins: NativeLeasePin[];
}
interface ReadyMessage {
  schema: NativeSchema;
  phase: "ready";
  operationId: string;
  journalRef: string;
  lease: NativeLease;
  objectStateRef?: string;
  helper?: { pid: number; startToken: string };
}

function validJournalRef(value: unknown, stateRoot: string): value is string {
  if (typeof value !== "string") return false;
  const marker = value.lastIndexOf("#sha256=");
  if (marker <= 0 || !SHA_RE.test(value.slice(marker + 8))) return false;
  return samePath(value.slice(0, marker), join(stateRoot, "application.journal.jsonl"));
}

function validObjectStateRef(value: unknown, stateRoot: string, phase: keyof typeof OBJECT_STATE_LEAF): value is string {
  if (typeof value !== "string") return false;
  const marker = value.lastIndexOf("#sha256=");
  return marker > 0 && SHA_RE.test(value.slice(marker + 8)) && samePath(value.slice(0, marker), join(stateRoot, OBJECT_STATE_LEAF[phase]));
}

function validateLease(value: unknown, operationId: string): NativeLease {
  fail(fields(value, ["schema", "pid", "startToken", "operationId", "pins"]), "Native application lease fields differ");
  const lease = value as NativeLease;
  fail(lease.schema === "negi-task-application-native-lease/1" && lease.pid === process.pid && lease.operationId === operationId,
    "Native application lease identity differs");
  fail(typeof lease.startToken === "string" && /^[1-9][0-9]{0,29}$/u.test(lease.startToken), "Native application parent token invalid");
  fail(Array.isArray(lease.pins) && lease.pins.length > 0 && lease.pins.length <= 400, "Native application lease pins invalid");
  const handles = new Set<string>();
  for (const pin of lease.pins) {
    fail(fields(pin, ["path", "kind", "handle", "identity", "sha256"]) && typeof pin.path === "string" && isAbsolute(pin.path) &&
      (pin.handle === null || typeof pin.handle === "string" && /^[1-9][0-9]{0,19}$/u.test(pin.handle)) &&
      fields(pin.identity, ["dev", "ino"]) && Object.values(pin.identity).every(item => typeof item === "string" && /^(?:0|[1-9][0-9]{0,20})$/u.test(item)) &&
      (pin.sha256 === null || SHA_RE.test(pin.sha256)), "Native application lease pin invalid");
    if (pin.handle !== null) { fail(!handles.has(pin.handle), "Native application lease handle duplicated"); handles.add(pin.handle); }
  }
  return structuredClone(lease);
}

function validateReady(value: unknown, input: TaskApplicationNativeInput, evidence = false,
  schema: NativeSchema = evidence ? TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA : TASK_APPLICATION_NATIVE_SCHEMA): ReadyMessage {
  const checkpoint = schema === TASK_APPLICATION_NATIVE_CHECKPOINT_SCHEMA || schema === TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA;
  fail(fields(value, [...(evidence ? ["schema", "phase", "operationId", "journalRef", "lease", "objectStateRef"] : ["schema", "phase", "operationId", "journalRef", "lease"]), ...(checkpoint ? ["helper"] : [])]), "Native application ready fields differ");
  const ready = value as ReadyMessage;
  fail(ready.schema === schema && ready.phase === "ready" && ready.operationId === input.operationId,
    "Native application ready identity differs");
  fail(validJournalRef(ready.journalRef, input.stateRoot), "Native application journal reference differs");
  if (evidence) fail(validObjectStateRef(ready.objectStateRef, input.stateRoot, "before"), "Native application object state reference differs");
  if (checkpoint) fail(fields(ready.helper, ["pid", "startToken"]) && Number.isSafeInteger(ready.helper!.pid) && ready.helper!.pid > 0 &&
    typeof ready.helper!.startToken === "string" && /^[1-9][0-9]{0,29}$/.test(ready.helper!.startToken), "Native helper identity invalid");
  return { ...ready, lease: validateLease(ready.lease, input.operationId) };
}

function validateResult(value: unknown, input: TaskApplicationNativeInput, evidence = false,
  schema: NativeSchema = evidence ? TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA : TASK_APPLICATION_NATIVE_SCHEMA): TaskApplicationNativeResult | TaskApplicationNativeEvidenceResult | TaskApplicationNativeUndoResult {
  const undo = schema === TASK_APPLICATION_NATIVE_UNDO_SCHEMA || schema === TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA;
  fail(fields(value, evidence ? ["schema", "phase", "operationId", "outcome", "journalRef", "lease", "objectStateRef", ...(undo ? ["quarantineRef"] : [])] : ["schema", "phase", "operationId", "outcome", "journalRef", "lease"]), "Native application outcome fields differ");
  const result = value as Record<string, unknown>;
  fail(result.schema === schema && result.phase === "outcome" && result.operationId === input.operationId,
    "Native application outcome identity differs");
  fail(result.outcome === "applied" || result.outcome === "rolled_back" || result.outcome === "held", "Native application outcome invalid");
  fail(validJournalRef(result.journalRef, input.stateRoot), "Native application outcome journal differs");
  validateLease(result.lease, input.operationId);
  if (evidence) {
    const phase = result.outcome === "applied" ? "applied" : "rolled_back";
    fail(result.objectStateRef === null || validObjectStateRef(result.objectStateRef, input.stateRoot, phase), "Native application object state result differs");
    fail(result.outcome !== "held" ? result.objectStateRef !== null : result.objectStateRef === null, "Native application object state nullability differs");
    const base = { outcome: result.outcome as TaskApplicationNativeOutcome, journalRef: result.journalRef as string, objectStateRef: result.objectStateRef as string | null };
    if (undo) {
      fail(result.outcome !== "applied" && (result.outcome === "held" ? result.quarantineRef === null :
        typeof result.quarantineRef === "string" && result.quarantineRef.startsWith(join(input.stateRoot, "undo-quarantine.json") + "#sha256=") &&
        SHA_RE.test(result.quarantineRef.slice(result.quarantineRef.lastIndexOf("#sha256=") + 8))), "Native undo quarantine reference differs");
      return { ...base, quarantineRef: result.quarantineRef as string | null };
    }
    return base;
  }
  return { outcome: result.outcome as TaskApplicationNativeOutcome, journalRef: result.journalRef as string };
}

function validateFinished(value: unknown, input: TaskApplicationNativeInput, schema: NativeSchema): void {
  fail(fields(value, ["schema", "phase", "operationId", "journalRef"]), "Native application finish fields differ");
  const result = value as Record<string, unknown>;
  fail(result.schema === schema && result.phase === "finished" && result.operationId === input.operationId,
    "Native application finish identity differs");
  fail(validJournalRef(result.journalRef, input.stateRoot), "Native application finish journal differs");
}

class LineReader {
  private buffer = Buffer.alloc(0);
  private lines: Buffer[] = [];
  private pending: Array<{ resolve: (line: Buffer) => void; reject: (error: Error) => void }> = [];
  private closed: Error | null = null;
  private failed: Error | null = null;
  private size = 0;
  private readonly digest = createHash("sha256");
  constructor(child: ChildProcessWithoutNullStreams) {
    child.stdout.on("data", chunk => this.push(Buffer.from(chunk)));
    child.stdout.on("error", error => this.close(error, true));
    // A write callback can precede the stream's error event. Keep a listener
    // for the child's lifetime even after a one-shot write listener is removed.
    child.stdin.on("error", error => this.close(error, true));
    child.on("error", error => this.close(error, true));
    child.on("close", code => this.close(Error(`Native application helper closed (${code ?? "unknown"})`)));
  }
  private push(chunk: Buffer) {
    this.digest.update(chunk);
    this.size += chunk.length;
    if (this.size > 2_000_000) { this.close(Error("Native application helper output exceeds bound"), true); return; }
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const end = this.buffer.indexOf(10);
      if (end < 0) return;
      const line = this.buffer.subarray(0, end + 1);
      this.buffer = this.buffer.subarray(end + 1);
      const next = this.pending.shift();
      if (next) next.resolve(line);
      else this.lines.push(line);
    }
  }
  private close(error: Error, failed = false) {
    if (failed) this.failed ??= error;
    if (this.closed) return;
    this.closed = error;
    for (const next of this.pending.splice(0)) next.reject(error);
  }
  next(): Promise<Buffer> {
    if (this.failed) return Promise.reject(this.failed);
    const line = this.lines.shift();
    if (line) return Promise.resolve(line);
    if (this.closed) return Promise.reject(this.closed);
    return new Promise((resolveNext, rejectNext) => this.pending.push({ resolve: resolveNext, reject: rejectNext }));
  }
  assertDrained() {
    if (this.failed) throw this.failed;
    fail(this.lines.length === 0 && this.buffer.length === 0, "Native application emitted extra output");
  }
  output() { this.assertDrained(); return { sha256: this.digest.copy().digest("hex"), bytes: this.size }; }
}

interface NativeSession {
  input: TaskApplicationNativeInput;
  schema: NativeSchema;
  evidence: boolean;
  packetSha256: string;
  child: ChildProcessWithoutNullStreams;
  reader: LineReader;
  ready: ReadyMessage;
  readyFrame: string;
  failure: Error | null;
  finished: boolean;
  detached: boolean;
  send(action: "apply" | "rollback" | "finish" | "bind-intent", data?: Record<string, string>): Promise<unknown>;
  waitForExit(): Promise<number>;
  detach(): void;
}

const heldSessions = new Map<string, NativeSession>();

async function snapshotSources(undo = false): Promise<string> {
  const owner = await sourceSnapshot(await helperSourcePath(ownerPath, ownerFallbackPath), TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256);
  const application = await sourceSnapshot(await helperSourcePath(helperPath, helperFallbackPath), TASK_APPLICATION_NATIVE_HELPER_SHA256, 110_000);
  let rows = JSON.stringify(owner) + "\n" + JSON.stringify(application) + "\n";
  if (undo) rows += JSON.stringify(await sourceSnapshot(await helperSourcePath(undoPath, undoFallbackPath), TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256, 40_000)) + "\n";
  fail(Buffer.byteLength(rows) < (undo ? 800_000 : 500_000), "Native helper source snapshots exceed bound");
  return rows;
}

async function startSession(input: TaskApplicationNativeInput, evidence = false, undo?: TaskApplicationNativeUndoData, checkpoint = false): Promise<NativeSession> {
  fail(process.platform === "win32", "Task application native writer is Windows-only");
  validateInput(input);
  const [repository, git, common, storage] = await Promise.all([regularDirectory(input.repository), regularDirectory(input.gitDirectory),
    regularDirectory(input.commonDirectory), regularDirectory(input.stateRoot)]);
  const hold = taskApplicationVolumeHold(repository.dev, git.dev, common.dev, storage.dev, checkpoint);
  fail(hold === null, hold === "git-volume" ? "Task application Git roots are on different volumes" :
    "Task application changes require same-volume storage");
  const sourceRows = await snapshotSources(Boolean(undo));
  const schema = undo ? checkpoint ? TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA : TASK_APPLICATION_NATIVE_UNDO_SCHEMA :
    checkpoint ? TASK_APPLICATION_NATIVE_CHECKPOINT_SCHEMA : evidence ? TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA : TASK_APPLICATION_NATIVE_SCHEMA;
  const packet = JSON.stringify({ schema, ...input, ...(undo ?? {}) }) + "\n";
  fail(Buffer.byteLength(packet) <= MAX_INPUT_BYTES, "Task application protocol input exceeds bound");
  const child = spawn("python", ["-I", "-B", "-c", undo ? undoBootstrap : bootstrap], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: masterStorageChildEnv(),
  });
  const reader = new LineReader(child);
  child.stderr.resume();
  const helperExit = new Promise<number>((resolveExit, rejectExit) => {
    child.once("error", rejectExit);
    child.once("close", code => code === 0 ? resolveExit(0) : rejectExit(Error(`Native application helper closed (${code ?? "unknown"})`)));
  });
  void helperExit.catch(() => {});
  const session: NativeSession = {
    input,
    schema,
    evidence,
    packetSha256: hash(packet.slice(0, -1)),
    child,
    reader,
    ready: undefined as unknown as ReadyMessage,
    readyFrame: "",
    failure: null,
    finished: false,
    detached: false,
    async send(action, data = {}) {
      if (this.failure) throw this.failure;
      const line = JSON.stringify({ schema: this.schema, action, ...data }) + "\n";
      fail(Buffer.byteLength(line) < 16_000, "Native application command is too large");
      await new Promise<void>((resolveWrite, rejectWrite) => {
        const onError = (error: Error) => { child.stdin.off("error", onError); rejectWrite(error); };
        child.stdin.once("error", onError);
        child.stdin.write(line, error => { child.stdin.off("error", onError); if (error) rejectWrite(error); else resolveWrite(); });
      });
      const raw = await this.reader.next();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
      fail(Buffer.from(text).equals(raw) && text.endsWith("\n") && text.indexOf("\n") === text.length - 1,
        "Native application response encoding differs");
      return JSON.parse(text);
    },
    waitForExit() {
      return helperExit;
    },
    detach() {
      if (this.detached || this.finished) return;
      this.detached = true;
      heldSessions.set(input.operationId, this);
      (child.stdin as unknown as { unref?: () => void }).unref?.();
      (child.stdout as unknown as { unref?: () => void }).unref?.();
      (child.stderr as unknown as { unref?: () => void }).unref?.();
      child.unref();
    },
  };
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolveWrite, rejectWrite) => {
      const onError = (error: Error) => { child.stdin.off("error", onError); rejectWrite(error); };
      child.stdin.once("error", onError);
      child.stdin.write(sourceRows + packet, error => {
        child.stdin.off("error", onError);
        if (error) rejectWrite(error); else resolveWrite();
      });
    });
    const raw = await Promise.race([
      reader.next(),
      new Promise<never>((_, reject) => {
        readyTimer = setTimeout(() => reject(Error("Native application ready deadline")), 30_000);
      }),
    ]);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    fail(Buffer.from(text).equals(raw) && text.endsWith("\n"), "Native application ready encoding differs");
    session.ready = validateReady(JSON.parse(text), input, evidence, schema);
    session.readyFrame = text;
    if (checkpoint) fail(session.ready.helper!.pid === child.pid && session.ready.helper!.pid !== process.pid, "Native helper differs from direct child");
    return session;
  } catch (error) {
    session.failure = error instanceof Error ? error : Error("Native application acquisition held");
    session.detach();
    throw session.failure;
  } finally {
    if (readyTimer !== undefined) clearTimeout(readyTimer);
  }
}

async function withTaskApplicationNativeMode<T>(
  input: TaskApplicationNativeInput,
  run: (control: TaskApplicationNativeControl | TaskApplicationNativeEvidenceControl) => Promise<T>,
  evidence: boolean,
  undo?: TaskApplicationNativeUndoData,
  checkpoint = false,
): Promise<T> {
  const session = await startSession(input, evidence, undo, checkpoint);
  let terminalOutcome: TaskApplicationNativeResult | TaskApplicationNativeEvidenceResult | null = undo ? { outcome: "applied", journalRef: session.ready.journalRef } : null;
  let finishCalled = false;
  let commandInFlight = false;
  let completion: TaskApplicationNativeCompletion | null = null;
  let intentBound = !checkpoint;
  const assertHeld = () => {
    if (session.failure) throw session.failure;
    fail(!session.finished, "Task application native guard is no longer held");
  };
  const command = async (action: "apply" | "rollback" | "finish" | "bind-intent", data?: Record<string, string>) => {
    assertHeld();
    fail(!commandInFlight, "Task application native command is already running");
    fail(action === "bind-intent" || intentBound, "Signed intent must be bound before native mutation");
    commandInFlight = true;
    try {
      const value = await session.send(action, data);
      if (action === "bind-intent") {
        fail(fields(value, ["schema", "phase", "operationId", "nativeReadyRef", "intentRef", "journalRef"]), "Native intent binding fields differ");
        const binding = value as Record<string, string>;
        fail(binding.schema === session.schema && binding.phase === "intent-bound" && binding.operationId === input.operationId &&
          binding.nativeReadyRef === data?.nativeReadyRef && binding.intentRef === data?.intentRef && validJournalRef(binding.journalRef, input.stateRoot), "Native intent binding differs");
        intentBound = true; return;
      }
      if (action === "finish") {
        validateFinished(value, input, session.schema);
        fail(terminalOutcome !== null && (value as { journalRef: string }).journalRef === terminalOutcome.journalRef,
          "Native application finish journal differs from terminal outcome");
        let exitTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            session.waitForExit(),
            new Promise<never>((_, reject) => {
              exitTimer = setTimeout(() => reject(Error("Native application finish exit deadline")), 30_000);
            }),
          ]);
          session.reader.assertDrained();
          const output = session.reader.output();
          fail(Number.isSafeInteger(session.child.pid) && session.child.pid! > 0, "Native application child identity missing");
          completion = { schema: "negi-task-application-native-completion/1", operationId: input.operationId,
            nativeSchema: session.schema, packetSha256: session.packetSha256,
            sources: { ownerSha256: TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256, applicationSha256: TASK_APPLICATION_NATIVE_HELPER_SHA256,
              undoSha256: undo ? TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256 : null },
            outcome: terminalOutcome.outcome as "applied" | "rolled_back", journalRef: terminalOutcome.journalRef,
            objectStateRef: "objectStateRef" in terminalOutcome ? terminalOutcome.objectStateRef : null,
            quarantineRef: "quarantineRef" in terminalOutcome ? (terminalOutcome as TaskApplicationNativeUndoResult).quarantineRef : null,
            finishedFrameSha256: hash(JSON.stringify(value)), stdoutSha256: output.sha256, stdoutBytes: output.bytes,
            parent: { pid: session.ready.lease.pid, startToken: session.ready.lease.startToken }, childPid: session.child.pid!, exitCode: 0 };
        } finally {
          if (exitTimer !== undefined) clearTimeout(exitTimer);
        }
      }
      else {
        const outcome = validateResult(value, input, session.evidence, session.schema);
        terminalOutcome = outcome;
        if (outcome.outcome === "held") session.failure = Error("Task application native operation is held");
        return outcome;
      }
    } catch (error) {
      session.failure = error instanceof Error ? error : Error("Task application native operation held");
      throw session.failure;
    } finally {
      commandInFlight = false;
    }
  };
  const baseControl = {
    apply: async () => {
      fail(!undo && !terminalOutcome, "Task application apply cannot be retried");
      const result = await command("apply");
      return result as TaskApplicationNativeResult | TaskApplicationNativeEvidenceResult;
    },
    rollback: async () => {
      fail(terminalOutcome?.outcome === "applied", "Task application rollback requires an applied outcome");
      const result = await command("rollback");
      return result as TaskApplicationNativeResult | TaskApplicationNativeEvidenceResult;
    },
    finish: async (onFinished?: TaskApplicationNativeFinished) => {
      fail(terminalOutcome !== null && terminalOutcome.outcome !== "held", "Task application finish requires a safe outcome");
      await command("finish");
      finishCalled = true;
      session.finished = true;
      heldSessions.delete(input.operationId);
      // Persistence can fail after native release. It cannot turn that finished
      // child back into a live held session or authorize a second command.
      fail(completion, "Native application completion observation missing");
      if (onFinished) await onFinished(structuredClone(completion));
    },
    assertHeld,
  };
  const originalObjectStateRef = session.ready.objectStateRef;
  if (evidence) fail(typeof originalObjectStateRef === "string", "Native application original object state is missing");
  const checkpointBinding: TaskApplicationNativeCheckpointBinding = {
    get checkpoint() { return structuredClone({ schema: "negi-task-application-native-checkpoint/1" as const, operationId: input.operationId,
      nativeSchema: session.schema, packetSha256: session.packetSha256, sources: { ownerSha256: TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,
        applicationSha256: TASK_APPLICATION_NATIVE_HELPER_SHA256, undoSha256: undo ? TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256 : null }, readyFrame: session.readyFrame }); },
    async bindIntent(nativeReadyRef, intentRef) {
      fail(checkpoint && !intentBound, "Native intent binding cannot be retried");
      const prefix = undo ? "task-application-undo:" : "task-application:";
      fail([nativeReadyRef, intentRef].every(ref => typeof ref === "string" && new RegExp("^"+prefix+"[a-f0-9-]{36}#sha256=[a-f0-9]{64}$").test(ref)), "Native signed binding references invalid");
      await command("bind-intent", { nativeReadyRef, intentRef, readyFrameSha256: hash(session.readyFrame) });
    },
  };
  const control = (evidence ? { ...baseControl, originalObjectStateRef, ...(checkpoint ? checkpointBinding : {}) } : baseControl) as TaskApplicationNativeControl | TaskApplicationNativeEvidenceControl;
  try {
    const result = await run(control);
    if (!finishCalled) throw Error("Task application native finish was not called; guard remains held");
    return result;
  } catch (error) {
    session.failure = error instanceof Error ? error : Error("Task application native operation held");
    session.detach();
    throw session.failure;
  }
}

export async function withTaskApplicationNative<T>(
  input: TaskApplicationNativeInput,
  run: (control: TaskApplicationNativeControl) => Promise<T>,
): Promise<T> {
  return withTaskApplicationNativeMode(input, run, false);
}

export async function withTaskApplicationNativeEvidence<T>(
  input: TaskApplicationNativeInput,
  run: (control: TaskApplicationNativeEvidenceControl) => Promise<T>,
): Promise<T> {
  return withTaskApplicationNativeMode(input, run as (control: TaskApplicationNativeControl | TaskApplicationNativeEvidenceControl) => Promise<T>, true);
}
/** Private fixed-source capability, never a provider/configuration field. */
export async function withTaskApplicationNativeUndo<T>(input: TaskApplicationNativeInput, undo: TaskApplicationNativeUndoData,
  run: (control: TaskApplicationNativeUndoControl) => Promise<T>, checkpoint = false): Promise<T> {
  fail(fields(undo, ["applicationRoot", "beforeState", "appliedState", "parents"]), "Native undo input fields differ");
  fail(input.stateRoot === join(undo.applicationRoot, "undo") && undo.beforeState.operationId === input.operationId &&
    undo.appliedState.operationId === input.operationId, "Native undo operation differs");
  return withTaskApplicationNativeMode(input, control => run({ originalObjectStateRef: (control as TaskApplicationNativeEvidenceControl).originalObjectStateRef,
    rollback: async () => await control.rollback() as TaskApplicationNativeUndoResult, finish: control.finish, assertHeld: control.assertHeld,
    ...(checkpoint ? { checkpoint: (control as TaskApplicationNativeCheckpointControl).checkpoint, bindIntent: (control as TaskApplicationNativeCheckpointControl).bindIntent } : {}) }), true, structuredClone(undo), checkpoint);
}
export async function withTaskApplicationNativeCheckpoint<T>(input: TaskApplicationNativeInput,
  run: (control: TaskApplicationNativeCheckpointControl) => Promise<T>): Promise<T> {
  return withTaskApplicationNativeMode(input, control => run(control as TaskApplicationNativeCheckpointControl), true, undefined, true);
}
export async function withTaskApplicationNativeUndoCheckpoint<T>(input: TaskApplicationNativeInput, undo: TaskApplicationNativeUndoData,
  run: (control: TaskApplicationNativeUndoCheckpointControl) => Promise<T>): Promise<T> {
  return withTaskApplicationNativeUndo(input, undo, control => run(control as TaskApplicationNativeUndoCheckpointControl), true);
}
