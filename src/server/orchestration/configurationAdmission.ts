import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { masterStorageChildEnv, masterStorageHelperSources, startNativeLeaseSession } from "./masterStorageGuard.ts";

const helperName = "negi_configuration_admission";
const helperSha256 = "bc6d0078b5b3347f509cb268e75f75e80e69b11543f3e7c01a76701169c778a7";
const leases = new Set<string>();
export class ConfigurationAdmissionHeldError extends Error {
  constructor() { super("設定の照合が進行中か、保存状態の確認が必要です。"); this.name = "ConfigurationAdmissionHeldError"; }
}
function check(value: unknown): asserts value { if (!value) throw new ConfigurationAdmissionHeldError(); }
const bootstrap = `import json,sys,types
rows=json.loads(sys.stdin.buffer.readline(300001))
for row in rows:
    module=sys.modules["__main__"] if row["name"]=="negi_configuration_admission" else types.ModuleType(row["name"])
    module.__file__=row["filename"]
    sys.modules[row["name"]]=module
    exec(compile(row["source"],row["filename"],"exec"),module.__dict__)
`;

/** Preparation has no child/native side effects. A failure here cannot transfer
 * handles and must not leave an in-process admission registration behind. */
async function prepareConfigurationAdmission(request: Record<string, unknown>) {
  const input = JSON.stringify(request) + "\n"; check(Buffer.byteLength(input) <= 24000);
  let filename = fileURLToPath(new URL("../../../scripts/negi_configuration_admission.py", import.meta.url));
  try { await lstat(filename); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    filename = fileURLToPath(new URL("../../../../scripts/negi_configuration_admission.py", import.meta.url));
  }
  const info = await lstat(filename);
  check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && info.size < 100000);
  const source = (await readFile(filename, "utf8")).replace(/\r\n/g, "\n");
  check(createHash("sha256").update(source).digest("hex") === helperSha256);
  const sources = JSON.stringify([...await masterStorageHelperSources(dirname(filename)), { name: helperName, filename, source }]) + "\n";
  check(Buffer.byteLength(sources) <= 300000);
  return sources + input;
}

async function invokePrepared(input: string): Promise<Record<string, unknown>> {
  const output = await new Promise<string>((accept, reject) => {
    const child = spawn("python", ["-I", "-B", "-c", bootstrap], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: masterStorageChildEnv() });
    let stdout = "", size = 0, failure: Error | null = null;
    const timer = setTimeout(() => { failure = new ConfigurationAdmissionHeldError(); child.kill(); }, 10000);
    child.stdout.setEncoding("utf8"); child.stderr.resume();
    child.stdout.on("data", (chunk: string) => { size += Buffer.byteLength(chunk); if (size > 24000) { failure = new ConfigurationAdmissionHeldError(); child.kill(); } else stdout += chunk; });
    child.on("error", error => { failure = error; }); child.stdin.on("error", error => { failure ??= error; });
    child.on("close", code => { clearTimeout(timer); if (failure || code !== 0) reject(failure ?? new ConfigurationAdmissionHeldError()); else accept(stdout); });
    child.stdin.end(input);
  });
  return parseResponse(output);
}

function parseResponse(output: string): Record<string, unknown> {
  const result: unknown = JSON.parse(output);
  check(result && typeof result === "object" && !Array.isArray(result) && JSON.stringify(result) + "\n" === output);
  return result as Record<string, unknown>;
}

/** Verified snapshots only; no native helper receives provider/control secrets. */
export async function invokeConfigurationAdmission(request: Record<string, unknown>) {
  check(request.action === "acquire" || request.action === "release");
  return invokePrepared(await prepareConfigurationAdmission(request));
}

/** Dedicated settings lease, not the root-wide runtime guard. A callback may
 * perform provider I/O without preventing Task readers from making progress.
 * No retry/queue: unknown transfer/release leaves this registration held until
 * Node exits. Native handles then delete only the file created by this lease. */
export async function withConfigurationAdmission<T>(root: string, configurationHash: string, operation: () => Promise<T>,
  options: { requireIdleSetup?: boolean } = {}): Promise<T> {
  check(process.platform === "win32" && isAbsolute(root) && /^[0-9a-f]{64}$/.test(configurationHash));
  const canonical = resolve(root);
  check(!leases.has(canonical));
  const prepared = await prepareConfigurationAdmission({ action: "acquire-session", root: canonical, configurationHash,
    ...(options.requireIdleSetup ? { requireIdleSetup: true } : {}) });
  // Another caller may have acquired during asynchronous source preparation.
  check(!leases.has(canonical)); leases.add(canonical);
  const session = startNativeLeaseSession(prepared, ["-I", "-B", "-c", bootstrap], () => new ConfigurationAdmissionHeldError());
  try {
    const raw = parseResponse(await session.opening);
    if (Object.keys(raw).join() === "notAcquired" && raw.notAcquired === true) {
      check(await session.finish(false) === "");
      leases.delete(canonical); throw new ConfigurationAdmissionHeldError();
    }
    check(Object.keys(raw).sort().join() === "configurationHash,handles,identities,ownerSha256,pid,root,schema,startToken" &&
      raw.schema === "negi-configuration-admission-lease/1" && raw.root === canonical && raw.pid === process.pid && raw.configurationHash === configurationHash &&
      typeof raw.ownerSha256 === "string" && /^[0-9a-f]{64}$/.test(raw.ownerSha256) &&
      typeof raw.startToken === "string" && /^[0-9]{1,30}$/.test(raw.startToken) &&
      Array.isArray(raw.handles) && raw.handles.length === 2 && new Set(raw.handles).size === 2 && raw.handles.every(value => typeof value === "string" && /^[0-9]{1,20}$/.test(value) && BigInt(value) > 0n && BigInt(value) < (1n << 64n)) &&
      Array.isArray(raw.identities) && raw.identities.length === 2 && raw.identities.every(row => Array.isArray(row) && row.length === 3 && row.every(value => Number.isInteger(value) && value >= 0 && value <= 0xffffffff)));
    session.assertLive();
    try { return await operation(); }
    finally {
      const released = parseResponse(await session.finish(true));
      check(Object.keys(released).join() === "released" && released.released === true);
      leases.delete(canonical);
    }
  } finally { session.abort(); }
}
