// Private read-only Windows inspection. Its handles expire at callback finish;
// this is a point-in-time preview, never an application/undo mutation lease.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { masterStorageChildEnv } from "./masterStorageGuard.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { TASK_APPLICATION_NATIVE_HELPER_SHA256, TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256 } from "./taskApplicationNative.ts";
import { validateApplicationObjectState, type TaskApplicationObjectState } from "./taskApplicationObjectEvidence.ts";
import type { TaskApplicationManifest } from "../../shared/taskApplication.ts";

export const TASK_APPLICATION_INSPECTION_SCHEMA = "negi-task-application-inspection/1" as const;
export const TASK_APPLICATION_INSPECTION_HELPER_SHA256 = "e41b7fbc2c2e6d93647ac6a51a050450d837518e5c51bea79c48afbc956abee1";
export interface TaskApplicationInspectionInput {
  manifest: TaskApplicationManifest;
  stateRoot: string;
  state: TaskApplicationObjectState;
  gitPins: Array<{ path: string; bytes: string | null }>;
}
export interface TaskApplicationInspection {
  schema: typeof TASK_APPLICATION_INSPECTION_SCHEMA;
  operationId: string;
  state: TaskApplicationObjectState;
  parents: Array<{ path: string; dev: string; ino: string }>;
  captureSha256: string;
}
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const fields = (v: unknown, keys: string[]) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).sort().join() === keys.sort().join();
function check(v: unknown, why: string): asserts v { if (!v) throw Error("Task application inspection: " + why); }
async function snapshot(leaf: string, fingerprint: string, limit: number) {
  const candidates = [new URL("../../../scripts/" + leaf, import.meta.url), new URL("../../../../scripts/" + leaf, import.meta.url)];
  let path = fileURLToPath(candidates[0]);
  try { await lstat(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; path = fileURLToPath(candidates[1]); }
  const stat = await lstat(path);
  check(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size < limit, "helper source unsafe");
  const source = (await readFile(path, "utf8")).replace(/\r\n/g, "\n");
  check(hash(source) === fingerprint, "helper fingerprint differs");
  return { filename: path, source, sha256: fingerprint };
}
const bootstrap = String.raw`import json,sys,types,hashlib
def source_module(name, inherited=None):
    raw=sys.stdin.buffer.readline(300001)
    if not raw.endswith(b"\n") or len(raw)>300000: raise ValueError("snapshot bound")
    row=json.loads(raw)
    if not isinstance(row,dict) or set(row)!={"filename","source","sha256"} or hashlib.sha256(row["source"].encode()).hexdigest()!=row["sha256"]: raise ValueError("snapshot differs")
    module=types.ModuleType(name);module.__file__=row["filename"];sys.modules[name]=module
    if inherited:
        for key,value in inherited.__dict__.items():
            if key not in ("__name__","__file__","__package__","__spec__"): module.__dict__[key]=value
    exec(compile(row["source"],row["filename"],"exec"),module.__dict__,module.__dict__)
    return module
owner=source_module("inspection_owner_snapshot")
application=source_module("inspection_application_snapshot",owner)
inspection=source_module("inspection_reader_snapshot",application)
raise SystemExit(inspection.main())
`;

export async function withTaskApplicationInspection<T>(raw: TaskApplicationInspectionInput,
  run: (capture: TaskApplicationInspection) => Promise<T>): Promise<T> {
  check(process.platform === "win32", "Windows required");
  const input = structuredClone(raw), { manifest, state } = input;
  validateApplicationObjectState(manifest, state.operationId, "applied", state);
  for (const path of [manifest.target.repository, manifest.target.gitDirectory, manifest.target.commonDirectory, input.stateRoot]) {
    const stat = await lstat(path);
    check(isAbsolute(path) && resolve(path) === path && stat.isDirectory() && !stat.isSymbolicLink() && resolve(await realpath(path)) === path, "root unsafe");
  }
  const sources = await Promise.all([
    snapshot("negi_task_owner_lifecycle.py", TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256, 100_000),
    snapshot("negi_task_application.py", TASK_APPLICATION_NATIVE_HELPER_SHA256, 110_000),
    snapshot("negi_task_application_inspect.py", TASK_APPLICATION_INSPECTION_HELPER_SHA256, 40_000),
  ]);
  const sourceRows = sources.map(row => JSON.stringify(row) + "\n").join("");
  check(Buffer.byteLength(sourceRows) < 800_000, "source rows exceed bound");
  const packet = JSON.stringify({ schema: TASK_APPLICATION_INSPECTION_SCHEMA, operationId: state.operationId,
    repository: manifest.target.repository, gitDirectory: manifest.target.gitDirectory, commonDirectory: manifest.target.commonDirectory,
    stateRoot: input.stateRoot, gitPins: input.gitPins, state }) + "\n";
  check(Buffer.byteLength(packet) <= 16_000_000, "packet exceeds bound");
  const child = spawn("python", ["-I", "-B", "-c", bootstrap], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: masterStorageChildEnv() });
  let buffer = Buffer.alloc(0), output = 0, failure: Error | null = null;
  const queued: Buffer[] = [], readers: Array<{ resolve: (v: Buffer) => void; reject: (e: Error) => void }> = [];
  const fail = (error: Error) => { failure ??= error; for (const reader of readers.splice(0)) reader.reject(failure); };
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.length;
    if (output > 4_001_000) { fail(Error("inspection output exceeds bound")); child.kill(); return; }
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const end = buffer.indexOf(10); if (end < 0) break;
      const line = buffer.subarray(0, end + 1); buffer = buffer.subarray(end + 1);
      const reader = readers.shift(); if (reader) reader.resolve(line); else queued.push(line);
    }
  });
  child.stderr.resume();
  const exited = new Promise<void>((resolveExit, rejectExit) => {
    child.once("error", error => { fail(error); rejectExit(error); });
    child.once("close", code => {
      if (code === 0 && buffer.length === 0) resolveExit(); else rejectExit(Error("inspection exit unconfirmed"));
      fail(Error("inspection helper closed"));
    });
  });
  void exited.catch(() => {});
  const next = () => queued.length ? Promise.resolve(queued.shift()!) : failure ? Promise.reject(failure) :
    new Promise<Buffer>((resolveLine, rejectLine) => readers.push({ resolve: resolveLine, reject: rejectLine }));
  const parse = (line: Buffer) => {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(line);
    check(Buffer.from(text).equals(line) && text.endsWith("\n") && text.indexOf("\n") === text.length - 1, "response encoding differs");
    return JSON.parse(text);
  };
  const write = (text: string) => new Promise<void>((resolveWrite, rejectWrite) => {
    child.stdin.write(text, error => error ? rejectWrite(error) : resolveWrite());
  });
  child.stdin.on("error", fail);
  // The only process stopped by this deadline is this fixed, read-only helper.
  // A failure is an unavailable preview, never a terminal application/retry.
  const timer = setTimeout(() => { fail(Error("inspection deadline")); child.kill(); }, 60_000);
  try {
    await write(sourceRows + packet);
    const line = await next(), ready = parse(line);
    check(fields(ready, ["schema", "phase", "capture"]) && ready.schema === TASK_APPLICATION_INSPECTION_SCHEMA && ready.phase === "ready", "ready differs");
    const capture = ready.capture;
    check(fields(capture, ["schema", "operationId", "state", "parents"]) && capture.schema === TASK_APPLICATION_INSPECTION_SCHEMA &&
      capture.operationId === state.operationId && Array.isArray(capture.parents) && capture.parents.length > 0 && capture.parents.length <= 400 &&
      capture.parents.every((p: any) => fields(p, ["path", "dev", "ino"]) && typeof p.path === "string" && isAbsolute(p.path) && resolve(p.path) === p.path &&
        typeof p.dev === "string" && /^(?:0|[1-9][0-9]{0,19})$/.test(p.dev) && typeof p.ino === "string" && /^[1-9][0-9]{0,19}$/.test(p.ino)), "capture differs");
    validateApplicationObjectState(manifest, state.operationId, "applied", capture.state);
    check(canonicalTaskBindingJson(capture.state) === canonicalTaskBindingJson(state), "terminal state differs");
    const captureSha256 = hash(line);
    const result = await run({ ...capture, captureSha256 });
    await write(JSON.stringify({ schema: TASK_APPLICATION_INSPECTION_SCHEMA, action: "finish", captureSha256 }) + "\n");
    const finished = parse(await next());
    check(fields(finished, ["schema", "phase", "operationId", "captureSha256"]) && finished.schema === TASK_APPLICATION_INSPECTION_SCHEMA &&
      finished.phase === "finished" && finished.operationId === state.operationId && finished.captureSha256 === captureSha256, "finish differs");
    await exited;
    check(queued.length === 0, "unexpected inspection frames");
    return result;
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    // Callback failure cancels only this read-only inspection and releases its
    // local handles; it cannot release an application's guard or mutate files.
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited.catch(() => {});
  }
}
