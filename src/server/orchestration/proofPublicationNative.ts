// Host-only publication for the application/restore receipt namespaces that
// predate the packaged Master helper's allowlist. Reuse its exact native guard
// and the frozen owner helper's pinned-handle, no-replace rename primitive.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MasterStorageHeldError, masterStorageChildEnv, masterStorageHelperSources, masterStorageTicket } from "./masterStorageGuard.ts";
import { TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256 } from "./taskApplicationNative.ts";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const FINAL = new RegExp(String.raw`^task-(?:application(?:-undo)?|correction-restore|account-admission)-${UUID}\.json$`);
const MAX_BYTES = 2_000_000;
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
function check(value: unknown): asserts value { if (!value) throw new MasterStorageHeldError("署名の保存状態を確認してください。"); }

const bootstrap = String.raw`import hashlib,json,sys,types
from pathlib import Path
def require(ok):
    if not ok: raise ValueError("proof publication held")
def unique(pairs):
    value={}
    for name,item in pairs:
        require(name not in value);value[name]=item
    return value
source_line=sys.stdin.buffer.readline(300001)
require(source_line.endswith(b"\n") and len(source_line)<=300000)
rows=json.loads(source_line,object_pairs_hook=unique)
require(isinstance(rows,list) and len(rows)==3)
modules={}
for row in rows:
    require(isinstance(row,dict) and set(row)=={"name","filename","source","sha256"})
    require(row["name"] in ("negi_recover_writer","negi_master_storage_guard","proof_owner_snapshot") and row["name"] not in modules)
    require(hashlib.sha256(row["source"].encode()).hexdigest()==row["sha256"])
    module=types.ModuleType(row["name"]);module.__file__=row["filename"];sys.modules[row["name"]]=module
    exec(compile(row["source"],row["filename"],"exec"),module.__dict__)
    modules[row["name"]]=module
guard=modules["negi_master_storage_guard"];owner=modules["proof_owner_snapshot"]
raw=sys.stdin.buffer.read(24001);require(len(raw)<=24000)
request=json.loads(raw,object_pairs_hook=unique)
require(isinstance(request,dict) and set(request)=={"schema","root","rootIdentity","pending","final","sha256","bytes","storageTicket"})
require(request["schema"]=="negi-policy-proof-publication/1")
import re
uuid=r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
require(isinstance(request["final"],str) and re.fullmatch(r"task-(?:application(?:-undo)?|correction-restore|account-admission)-"+uuid+r"\.json",request["final"]))
require(isinstance(request["pending"],str) and re.fullmatch(re.escape(request["final"])+r"\.pending-"+uuid,request["pending"]))
require(isinstance(request["sha256"],str) and re.fullmatch(r"[0-9a-f]{64}",request["sha256"]))
require(type(request["bytes"]) is int and 0<request["bytes"]<=2000000)
require(isinstance(request["rootIdentity"],dict) and set(request["rootIdentity"])=={"dev","ino"})
require(all(isinstance(v,str) and re.fullmatch(r"(?:0|[1-9][0-9]{0,20})",v) for v in request["rootIdentity"].values()))
root=guard.root_path(request["root"])
with guard.storage_guard(root,request["storageTicket"]):
    folder,initial=owner._open_directory(str(root),str(root.parent))
    source=None
    try:
        require(str(initial.dev)==request["rootIdentity"]["dev"] and str(initial.ino)==request["rootIdentity"]["ino"])
        source=owner._open_file(str(root/request["pending"]),owner.GENERIC_READ|owner.DELETE_ACCESS,owner.FILE_SHARE_READ,2000000,str(root),False)
        require(len(source.data)==request["bytes"] and hashlib.sha256(source.data).hexdigest()==request["sha256"])
        source.refresh(str(root));owner._refresh_directory(folder,str(root),initial,str(root.parent))
        try:
            owner._rename_no_replace(source.handle,str(root/request["final"]))
        except owner.LifecycleError:
            if owner._last_error() not in (80,183): raise
            result={"schema":request["schema"],"status":"exists","root":str(root),"final":request["final"],"sha256":request["sha256"],"bytes":request["bytes"]}
        else:
            data,meta=owner._read_handle(source.handle,str(root/request["final"]),str(root),2000000)
            require(data==source.data and (meta.dev,meta.ino,meta.links,meta.size)==(source.meta.dev,source.meta.ino,1,request["bytes"]))
            owner._refresh_directory(folder,str(root),initial,str(root.parent))
            result={"schema":request["schema"],"status":"published","root":str(root),"final":request["final"],"sha256":request["sha256"],"bytes":request["bytes"]}
    finally:
        if source is not None: source.close()
        folder.close()
sys.stdout.buffer.write((json.dumps(result,separators=(",",":"),ensure_ascii=False)+"\n").encode("utf-8"))
sys.stdout.buffer.flush()
`;

async function sources() {
  let filename = fileURLToPath(new URL("../../../scripts/negi_task_owner_lifecycle.py", import.meta.url));
  try { await lstat(filename); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    filename = fileURLToPath(new URL("../../../../scripts/negi_task_owner_lifecycle.py", import.meta.url));
  }
  const info = await lstat(filename);
  check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.size < 100_000);
  const source = (await readFile(filename, "utf8")).replace(/\r\n/g, "\n");
  check(hash(source) === TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256);
  const storage = await masterStorageHelperSources(dirname(filename));
  return [...storage.map(row => ({ ...row, sha256: hash(row.source) })),
    { name: "proof_owner_snapshot", filename, source, sha256: TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256 }];
}

/** Caller must own this root's existing native guard. Complete staging bytes
 * are pinned/read through one Windows handle and atomically renamed without
 * replacement. No model input, secret, file-copy fallback, or callback retry. */
export async function publishProtectedTaskProof(root: string, pending: string, final: string, bytes: Buffer): Promise<void> {
  check(process.platform === "win32" && isAbsolute(root) && resolve(root) === root &&
    typeof final === "string" && FINAL.test(final) && typeof pending === "string" &&
    new RegExp(String.raw`^${final.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\.pending-${UUID}$`).test(pending) &&
    Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_BYTES);
  const ticket = masterStorageTicket(root); check(ticket);
  const info = await lstat(root, { bigint: true });
  check(info.isDirectory() && !info.isSymbolicLink() && await realpath(root) === root);
  const input = JSON.stringify({ schema: "negi-policy-proof-publication/1", root,
    rootIdentity: { dev: info.dev.toString(), ino: info.ino.toString() }, pending, final,
    sha256: hash(bytes), bytes: bytes.length, storageTicket: ticket }) + "\n";
  const sourceRows = JSON.stringify(await sources()) + "\n";
  check(Buffer.byteLength(input) <= 24_000 && Buffer.byteLength(sourceRows) <= 300_000);
  const output = await new Promise<string>((accept, reject) => {
    const child = spawn("python", ["-I", "-B", "-c", bootstrap], { windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"], env: masterStorageChildEnv() });
    let stdout = "", length = 0, failure: Error | null = null;
    const timer = setTimeout(() => { failure = new MasterStorageHeldError(); child.kill(); }, 10_000);
    child.stdout.setEncoding("utf8"); child.stderr.resume();
    child.stdout.on("data", (chunk: string) => {
      length += Buffer.byteLength(chunk);
      if (length > 24_000) { failure = new MasterStorageHeldError(); child.kill(); } else stdout += chunk;
    });
    child.on("error", error => { failure = error; }); child.stdin.on("error", error => { failure ??= error; });
    child.on("close", code => {
      clearTimeout(timer);
      if (failure || code !== 0) reject(failure ?? new MasterStorageHeldError()); else accept(stdout);
    });
    child.stdin.end(sourceRows + input);
  });
  const result: unknown = JSON.parse(output);
  check(result && typeof result === "object" && !Array.isArray(result) && JSON.stringify(result) + "\n" === output);
  const row = result as Record<string, unknown>;
  check(Object.keys(row).sort().join() === "bytes,final,root,schema,sha256,status" && row.schema === "negi-policy-proof-publication/1" &&
    row.root === root && row.final === final && row.sha256 === hash(bytes) && row.bytes === bytes.length);
  if (row.status === "exists") throw Object.assign(new Error("Protected proof already published"), { code: "EEXIST" });
  check(row.status === "published");
}
