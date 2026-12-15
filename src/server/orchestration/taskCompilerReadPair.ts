import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { dirname, isAbsolute } from "node:path";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";

const schema = "negi-task-compiler-read-pair/1";
const auditedClosure = "f2e66b65e5a6d632371c2bcf71e2e07629a50b5110db426fc3b81c117032dc36";
const names = ["negi_context_cache.py", "negi_knowledge.py", "negi_recover_writer.py", "negi_task_authoring_v2.py", "negi_task_contract.py", "negi_vault.py"];
const failure = (message: string) => Error("Retained compiler read pair: " + message);
const keys = (value: object) => Object.keys(value).sort().join();
const heldCleanup = new Set<ReadPairProcess>();
/** A failed cleanup is held globally until its actual close event. The promise
 * is host recovery evidence, not a staging result or permission to resend. */
export class CompilerReadPairCleanupHeldError extends Error {
  constructor(readonly terminal: Promise<void>) {
    super("Retained compiler read pair: terminal unconfirmed; new pairs held");
    this.name = "CompilerReadPairCleanupHeldError";
  }
}

/** A routing hint only. The Python worker independently checks actual bytes
 * and runtime before importing retained code, on every stage invocation. */
async function eligible(args: readonly string[]): Promise<boolean> {
  if (args[0] !== "stage" || !args.includes("--published") || args.includes("--current") || args.includes("--capture-dependency-inventory")) return false;
  const index = args.indexOf("--manifest-ref"), ref = index >= 0 ? args[index + 1] : undefined;
  const match = ref?.match(/^(.+)#sha256=[0-9a-f]{64}$/);
  if (!match || !isAbsolute(match[1]!)) return false;
  try {
    const manifest = JSON.parse((await readTaskArtifactRef(dirname(match[1]!), ref!, 64_000)).toString("utf8"));
    if (manifest?.schema !== "negi-task-compiler-bundle/1" || !Array.isArray(manifest.files) || manifest.files.length !== names.length) return false;
    const files: Record<string, string> = {};
    for (const [index, row] of manifest.files.entries()) {
      if (row?.name !== names[index] || typeof row.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(row.sha256)) return false;
      files[row.name] = row.sha256;
    }
    return createHash("sha256").update(canonicalTaskBindingJson({ files, runtime: manifest.runtime })).digest("hex") === auditedClosure;
  } catch { return false; } // Before dispatch only; old staging still authenticates.
}

class ReadPairProcess {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly nonce = randomUUID();
  private phase: "ready" | "idle" | "reply" | "closing" | "closed" = "ready";
  private error: Error | null = null;
  private buffer = Buffer.alloc(0);
  private stderrBytes = 0;
  private stderr = Buffer.alloc(0);
  private count = 0;
  private readyResolve!: () => void;
  private readyReject!: (error: Error) => void;
  private readonly ready = new Promise<void>((resolve, reject) => { this.readyResolve = resolve; this.readyReject = reject; });
  private closedResolve!: () => void;
  private readonly closed = new Promise<void>(resolve => { this.closedResolve = resolve; });
  private terminal = false;
  private pending: { id: number; resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> } | null = null;
  private readonly lifetime: ReturnType<typeof setTimeout>;

  constructor(script: string, args: readonly string[], private readonly limit: number) {
    this.child = spawn("python", ["-I", script, "read-pair", "--nonce", this.nonce, ...args.slice(1)], {
      windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: withoutControlPlaneEnv(),
    });
    void this.ready.catch(() => {});
    this.lifetime = setTimeout(() => this.abort(failure("lifetime exceeded")), 100_000);
    this.child.stdout.on("data", (chunk: Buffer) => this.receive(chunk));
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.stderrBytes += chunk.length;
      this.stderr = Buffer.concat([this.stderr, chunk]).subarray(-2000);
      if (this.stderrBytes > this.limit) this.abort(failure("stderr exceeds bound"));
    });
    this.child.stdin.on("error", () => this.abort(failure("input pipe failed")));
    this.child.on("error", () => this.abort(failure("process failed")));
    this.child.on("close", (code, signal) => {
      this.terminal = true; clearTimeout(this.lifetime);
      heldCleanup.delete(this);
      if (code !== 0 || signal !== null || this.phase !== "closing" || this.buffer.length || this.pending)
        this.abort(failure("process did not close cleanly" + (this.stderr.length ? ": " + this.stderr.toString("utf8") : "")));
      this.phase = "closed"; this.closedResolve();
    });
  }
  abort(error: Error): void {
    this.error ??= error; this.readyReject(this.error);
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(this.error); this.pending = null; }
    if (!this.terminal) this.child.kill();
  }
  private receive(chunk: Buffer): void {
    if (this.error) return;
    if (this.phase !== "ready" && this.phase !== "reply") { this.abort(failure("unexpected output")); return; }
    if (this.buffer.length + chunk.length > this.limit + 1024) { this.abort(failure("stdout exceeds bound")); return; }
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const end = this.buffer.indexOf(10);
    if (end < 0) return;
    const line = this.buffer.subarray(0, end), remainder = this.buffer.subarray(end + 1);
    try {
      if (remainder.length || !Buffer.from(line.toString("utf8"), "utf8").equals(line)) throw failure("extra or invalid UTF-8 output");
      const row = JSON.parse(line.toString("utf8"));
      if (!row || typeof row !== "object" || Array.isArray(row) || row.schema !== schema || row.nonce !== this.nonce) throw failure("response identity differs");
      this.buffer = Buffer.alloc(0);
      if (this.phase === "ready") {
        if (keys(row) !== "nonce,ready,schema" || row.ready !== true) throw failure("ready response differs");
        this.phase = "idle"; this.readyResolve();
      } else {
        const pending = this.pending;
        if (!pending || keys(row) !== "id,nonce,schema,value" || row.id !== pending.id ||
            Buffer.byteLength(JSON.stringify(row.value)) + 1 > this.limit) throw failure("stage response differs or exceeds bound");
        clearTimeout(pending.timer); this.pending = null; this.phase = "idle"; pending.resolve(row.value);
      }
    } catch (error) {
      this.abort(error instanceof Error && error.message.startsWith("Retained compiler read pair:") ? error : failure("response invalid"));
    }
  }
  read(): Promise<unknown> {
    if (this.error) return Promise.reject(this.error);
    if (this.pending || this.count >= 2 || this.phase === "closing" || this.phase === "closed") {
      const error = failure("only two ordered reads are allowed"); this.abort(error); return Promise.reject(error);
    }
    const id = ++this.count; this.stderrBytes = 0;
    return new Promise((resolve, reject) => {
      // Starts on admission, including startup wait. Concurrent reads are
      // rejected rather than queued past the existing per-call25s deadline.
      const timer = setTimeout(() => this.abort(failure("stage timed out")), 25_000);
      this.pending = { id, resolve, reject, timer };
      void this.ready.then(() => {
        if (this.error || !this.pending || this.pending.id !== id) return;
        this.phase = "reply";
        this.child.stdin.write(JSON.stringify({ schema, nonce: this.nonce, id }) + "\n");
      }, error => { this.abort(error); });
    });
  }
  async close(): Promise<void> {
    if (this.pending) this.abort(failure("owner returned with a pending read"));
    if (!this.error && !this.terminal) { this.phase = "closing"; this.child.stdin.end(); }
    const wait = async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([this.closed.then(() => true), new Promise<boolean>(resolve => {
          timer = setTimeout(() => resolve(false), 5000);
        })]);
      } finally { if (timer) clearTimeout(timer); }
    };
    if (!this.terminal && !await wait()) {
      this.abort(failure("process exit timed out"));
      // kill() is a request, not terminal evidence. Wait separately after it;
      // unresolved ownership quarantines new pairs until the real close event.
      if (!this.terminal) {
        heldCleanup.add(this);
        if (!await wait()) throw new CompilerReadPairCleanupHeldError(this.closed);
      }
    }
    if (this.terminal) heldCleanup.delete(this);
    if (this.error) throw this.error;
    if (!this.terminal) throw failure("process terminal was not observed");
  }
}

/** Host-only, one authentication's before/after staging. A process is never
 * reused across authentications, old closures, writers or readonly callbacks. */
export async function withCompilerReadPair<T>(options: { script: string; args: readonly string[]; limit: number;
  fresh(args: string[]): Promise<unknown> }, operation: (read: (args: string[]) => Promise<unknown>) => Promise<T>): Promise<T> {
  if (!isAbsolute(options.script) || ![500_000, 3_000_000].includes(options.limit)) throw failure("host launch bounds invalid");
  if (heldCleanup.size) throw failure("previous compiler cleanup remains held");
  const bound = [...options.args], identity = JSON.stringify(bound), supported = await eligible(bound);
  let active = true, calls = 0, pending = false, error: Error | null = null, process: ReadPairProcess | undefined;
  const read = async (args: string[]) => {
    if (!active) throw failure("read callback expired");
    if (error) throw error;
    if (pending || calls >= 2 || JSON.stringify(args) !== identity) {
      error = failure("request count, ordering or arguments differ"); process?.abort(error); throw error;
    }
    calls++; pending = true;
    try {
      // Eligibility and the owner callback can await before first dispatch.
      // Recheck synchronously here, for both retained and fresh launches;
      // the catch below makes a rejection sticky even if the owner catches it.
      if (heldCleanup.size) throw failure("previous compiler cleanup remains held");
      if (!supported) return await options.fresh([...bound]);
      process ??= new ReadPairProcess(options.script, bound, options.limit);
      return await process.read();
    } catch (cause) { error = cause instanceof Error ? cause : failure("read failed"); process?.abort(error); throw error; }
    finally { pending = false; }
  };
  try {
    const value = await operation(read);
    if (error || calls !== 2 || pending) throw error ?? failure("two completed reads are required");
    return value;
  } finally { active = false; await process?.close(); }
}
