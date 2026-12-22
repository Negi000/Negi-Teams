// Host-selected executables only. A probe is never an account, catalog or task grant.
import { execFile, spawn } from "node:child_process";
import { lstat, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { AppServerTransport } from "../master/appServerTransport.ts";
import { BACKEND_TRAITS } from "./profiles.ts";
import type { BackendId } from "./types.ts";

const exec = promisify(execFile);
const formats: Record<BackendId, RegExp> = {
  codex: /^codex-cli (\d+\.\d+\.\d+)$/,
  claude: /^(\d+\.\d+\.\d+) \(Claude Code\)$/,
  gemini: /^(\d+\.\d+\.\d+)$/,
};

export function officialVersion(id: BackendId, output: string): string | undefined {
  const version = formats[id].exec(output.trim())?.[1];
  return version?.split(".").every(n => Number.isSafeInteger(+n) && String(+n) === n) ? version : undefined;
}

export function codexConnectionArgs() {
  return ["app-server", "--listen", "stdio://", "-c", 'cli_auth_credentials_store="file"',
    "-c", 'model_provider="openai"', "-c", 'web_search="disabled"',
    ...["shell_tool", "unified_exec", "apps", "plugins", "hooks", "multi_agent"].flatMap(f => ["--disable", f])];
}

export function codexInitialize() {
  return { clientInfo: { name: "negi_teams_connection", title: "Negi-Teams", version: "0.1.0" },
    capabilities: { experimentalApi: false } };
}

export function matchesCodexVersion(agent: unknown, version: string) {
  return typeof agent === "string" && agent.split(" ", 1)[0] === codexInitialize().clientInfo.name + "/" + version;
}

export function cliEnvironment(executable: string, home: string, temp: string): NodeJS.ProcessEnv {
  return { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
    PATH: [dirname(executable), process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32") : "/usr/bin"].join(delimiter),
    CODEX_HOME: home, HOME: home, USERPROFILE: home, APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"), TEMP: temp, TMP: temp, RUST_LOG: "off", OTEL_SDK_DISABLED: "true" };
}

type Probe = { ok: true; version: string; level: "version" | "initialize" }
  | { ok: false; reason: "executable" | "version" | "initialize" | "cleanup" | "version-policy" };

async function handshake(path: string, cwd: string, env: NodeJS.ProcessEnv, version: string) {
  const child = spawn(path, codexConnectionArgs(), { cwd, env, windowsHide: true, stdio: "pipe" });
  const closed = new Promise<boolean>(resolve => child.once("close", code => resolve(code === 0)));
  child.stderr.resume();
  let unexpected = false;
  const rpc = new AppServerTransport(child.stdout, child.stdin, { timeoutMs: 5000,
    onServerRequest() { unexpected = true; rpc.close(); } });
  child.once("error", () => rpc.close());
  let matched = false;
  try {
    const response = await rpc.request("initialize", codexInitialize()) as { userAgent?: unknown };
    matched = matchesCodexVersion(response?.userAgent, version);
    if (matched) rpc.notify("initialized", {});
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
    try { matched = await closed && matched; }
    finally { clearTimeout(timer); rpc.close(); }
  }
  return matched && !unexpected;
}

// Only run trusted native binaries. Temporary homes isolate configuration, not hostile code.
export async function probeOfficialCli(id: BackendId, path: string, newerThan?: string): Promise<Probe> {
  let root: string | undefined;
  let reason: Extract<Probe, { ok: false }>["reason"] = "executable";
  try {
    if (!isAbsolute(path) || !(await lstat(path)).isFile()) return { ok: false, reason };
    root = await mkdtemp(join(tmpdir(), "negi-probe-"));
    const home = join(root, "home"), cwd = join(root, "work");
    await mkdir(home); await mkdir(cwd);
    const env = cliEnvironment(path, home, root);
    reason = "version";
    const nodeEntry = id === "gemini" && path.endsWith(".js");
    const args = [...BACKEND_TRAITS[id].preflight.versionArgs];
    if (nodeEntry) args.unshift(path);
    const { stdout } = await exec(nodeEntry ? process.execPath : path, args,
      { cwd, env, timeout: id === "gemini" ? 20000 : 4000, killSignal: "SIGKILL", maxBuffer: 8192, windowsHide: true });
    const version = officialVersion(id, stdout);
    if (!version) return { ok: false, reason };
    if (id !== "codex") return { ok: true, version, level: "version" };
    if (newerThan) {
      const [a, b, c] = newerThan.split(".").map(Number);
      const [x, y, z] = version.split(".").map(Number);
      if (a !== x || y < b || y === b && z <= c) return { ok: false, reason: "version-policy" };
    }
    reason = "initialize";
    if (!await handshake(path, cwd, env, version)) return { ok: false, reason };
    return { ok: true, version, level: "initialize" };
  } catch { return { ok: false, reason }; }
  finally {
    if (root) {
      try { await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
      catch { return { ok: false, reason: "cleanup" }; }
    }
  }
}

// The operator supplies both trusted paths. Only choose before opening the managed home.
export async function selectCodexConnection(baseline: string, candidate: string) {
  const base = await probeOfficialCli("codex", baseline);
  if (!base.ok) throw Error("Codex baseline failed: " + base.reason);
  const next = await probeOfficialCli("codex", candidate, base.version);
  if (next.ok) return { executable: candidate, version: next.version, decision: "upgrade" as const };
  if (next.reason === "cleanup") throw Error("Codex probe cleanup failed");
  return { executable: baseline, version: base.version, decision: next.reason };
}
