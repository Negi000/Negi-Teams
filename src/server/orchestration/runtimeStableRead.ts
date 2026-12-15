import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { lstat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { decodeRuntimeInventoryAudit } from "./runtimeJournalInventory.ts";
import { masterStorageChildEnv, masterStorageTicket, withMasterStorageGuard } from "./masterStorageGuard.ts";

/** A single read only. No observation survives the native helper/guard. The
 * callback result remains private until the fresh closing observation passes. */
export async function inspectStableRuntime<T>(registration: { root: string; turnRoot: string; schedulerPath: string },
  snapshot: { path: string; bytes: string }, inspect: () => Promise<T>): Promise<T> {
  const pinned = structuredClone(registration), frozen = structuredClone(snapshot);
  if (process.platform !== "win32" || frozen.path !== pinned.schedulerPath) throw Error("Runtime stable read registration invalid");
  return withMasterStorageGuard(pinned.root, async () => {
    let filename = fileURLToPath(new URL("../../../scripts/negi_runtime_read_session.py", import.meta.url));
    try { await lstat(filename); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      filename = fileURLToPath(new URL("../../../../scripts/negi_runtime_read_session.py", import.meta.url));
    }
    const info = await lstat(filename);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw Error("Runtime stable read helper unavailable");
    const requestId = randomUUID(), request = { schema: "negi-runtime-read-session/1", requestId, root: pinned.root,
      context: { turnRoot: pinned.turnRoot, schedulerPath: pinned.schedulerPath },
      schedulerSha256: createHash("sha256").update(frozen.bytes).digest("hex"), schedulerBytes: Buffer.byteLength(frozen.bytes),
      storageTicket: masterStorageTicket(pinned.root) };
    const input = JSON.stringify(request) + "\n";
    if (Buffer.byteLength(input) > 100_000) throw Error("Runtime stable read input bound");
    const child = spawn("python", ["-B", filename], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: masterStorageChildEnv() });
    return new Promise<T>((accept, reject) => {
      let pending = "", size = 0, phase = 0, closed = false, confirmed = false, failure: unknown;
      let opening: ReturnType<typeof decodeRuntimeInventoryAudit> | undefined, inspecting: Promise<T> | undefined, result: T;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = () => { timer = setTimeout(() => { failure ??= Error("Runtime stable read timed out"); child.kill(); }, 20_000); };
      const fail = (error: unknown) => {
        failure ??= error;
        if (!closed) { child.stdin.end(); if (!timer) deadline(); }
      };
      deadline(); child.stdout.setEncoding("utf8"); child.stderr.resume();
      child.stdout.on("data", (chunk: string) => {
        size += Buffer.byteLength(chunk);
        if (size > 32_000) { fail(Error("Runtime stable read output bound")); child.kill(); return; }
        pending += chunk;
        let end: number;
        while ((end = pending.indexOf("\n")) >= 0) {
          const line = pending.slice(0, end); pending = pending.slice(end + 1);
          try {
            if (failure) throw failure;
            const row = JSON.parse(line);
            if (JSON.stringify(row) !== line || Object.keys(row).sort().join() !== "audit,phase,requestId,schema" ||
                row.schema !== request.schema || row.requestId !== requestId || phase > 1 || row.phase !== (phase ? "closed" : "opened"))
              throw Error("Runtime stable read response invalid");
            const audit = decodeRuntimeInventoryAudit(row.audit);
            if (audit.state !== "clean" || audit.schedulerSha256 !== request.schedulerSha256 || audit.schedulerBytes !== request.schedulerBytes)
              throw Error("Runtime stable read snapshot differs");
            if (phase++ === 0) {
              opening = audit; clearTimeout(timer); timer = undefined;
              inspecting = Promise.resolve().then(inspect);
              void inspecting.then(value => {
                result = value;
                if (!closed && !failure) { confirmed = true; deadline(); child.stdin.end("confirm\n"); }
              }, fail);
            } else if (!confirmed || !inspecting || !isDeepStrictEqual(opening, audit)) throw Error("Runtime stable read closing evidence differs");
          } catch (error) { fail(error); child.kill(); }
        }
      });
      child.on("error", fail); child.stdin.on("error", fail);
      child.on("close", code => {
        closed = true; clearTimeout(timer);
        void Promise.allSettled(inspecting ? [inspecting] : []).then(() => {
          if (failure) throw failure;
          if (code !== 0 || phase !== 2 || pending || !confirmed || !inspecting) throw Error("Runtime stable read held; original evidence preserved");
          accept(result!);
        }).catch(reject);
      });
      child.stdin.write(input);
    });
  }, { createIfMissing: false });
}
