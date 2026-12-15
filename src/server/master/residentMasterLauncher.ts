// Storage/process isolation only. This does not attest a runtime, import
// credentials, authorize tools or release the production Master policy hold.
import { createHash, randomUUID } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { lstat, mkdir, mkdtemp, open, realpath, rename, unlink, type FileHandle } from "node:fs/promises";
import { win32 } from "node:path";
import { AppServerProcess, AppServerLaunchHeldError, type AppServerExit, type AppServerProcessOptions, type AppServerProcessOwner } from "./appServerProcess.ts";
import { RESEARCH_DISABLED_FEATURES } from "./researchToolPolicy.ts";
import { withMasterStorageGuard } from "../orchestration/masterStorageGuard.ts";

export const RESIDENT_MASTER_MANAGED_CONFIG = [
  'model_provider = "openai"', 'forced_login_method = "chatgpt"', 'cli_auth_credentials_store = "file"',
  'web_search = "disabled"', 'sandbox_mode = "read-only"', 'check_for_update_on_startup = false',
  '[sandbox_read_only]', 'network_access = false', '[mcp_servers]', '[features]',
  ...["multi_agent", "multi_agent_v2", ...RESEARCH_DISABLED_FEATURES].map(name => name + " = false"),
  '[otel]', 'exporter = "none"', 'metrics_exporter = "none"', 'log_user_prompt = false', "",
].join("\n");
const configBytes = Buffer.from(RESIDENT_MASTER_MANAGED_CONFIG);
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const retained = new Set<FileHandle>();
const activeHomes = new Set<string>();
const identity = (s: BigIntStats) => [s.dev, s.ino, s.mode, s.nlink, s.size, s.mtimeNs, s.ctimeNs].join(":");
const key = (path: string) => win32.resolve(path).toLowerCase();
const inside = (parent: string, child: string) => key(child) === key(parent) || key(child).startsWith(key(parent) + "\\");
function require(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
function canonical(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) && !/[\0\r\n]/.test(path) &&
    key(path) === path.replaceAll("/", "\\").toLowerCase().replace(/\\$/, "");
}
async function directories(path: string): Promise<string[]> {
  const result: string[] = [];
  for (let current = path, depth = 0; ; depth++) {
    require(depth < 64, "統括の保存場所を照合できません。");
    const stat = await lstat(current, { bigint: true });
    require(stat.isDirectory() && !stat.isSymbolicLink() && key(await realpath(current)) === key(current), "統括の保存場所に別の参照先があります。");
    result.push([key(current), stat.dev, stat.ino, stat.mode].join(":"));
    const parent = win32.dirname(current); if (parent === current) break; current = parent;
  }
  return result;
}
async function fixedFile(path: string, expected: Buffer): Promise<string> {
  const before = await lstat(path, { bigint: true });
  require(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size === BigInt(expected.length) &&
    key(await realpath(path)) === key(path), "統括の固定設定を照合できません。");
  const file = await open(path, "r");
  try {
    require(identity(before) === identity(await file.stat({ bigint: true })), "統括の固定設定が置き換わりました。");
    const bytes = Buffer.alloc(expected.length + 1); let count = 0;
    while (count < bytes.length) {
      const read = await file.read(bytes, count, bytes.length - count, count);
      if (!read.bytesRead) break; count += read.bytesRead;
    }
    require(count === expected.length && bytes.subarray(0, count).equals(expected) &&
      identity(before) === identity(await file.stat({ bigint: true })) && identity(before) === identity(await lstat(path, { bigint: true })), "統括の固定設定が変更されています。");
    return identity(before);
  } finally { await file.close(); }
}
async function createFile(path: string, bytes: Buffer): Promise<void> {
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
}
function jobEmpty(exit: AppServerExit): boolean { return exit.error === null && exit.treeReceipt?.activeProcesses === 0; }

/** The existing native guard duplicates deny-write/delete handles into Node.
 * A path-existence fence alone is insufficient: Node FileHandles share delete. */
async function acquireLiveLease(namespace: string): Promise<() => Promise<void>> {
  const id = key(namespace);
  require(!activeHomes.has(id), "同じ統括の起動中、または前の起動の照合待ちです。");
  activeHomes.add(id);
  let enter!: () => void, fail!: (error: unknown) => void, leave!: () => void;
  const entered = new Promise<void>((yes, no) => { enter = yes; fail = no; });
  const stopped = new Promise<void>(yes => { leave = yes; });
  const done = withMasterStorageGuard(namespace + ".live-owner", async () => { enter(); await stopped; });
  void done.catch(fail);
  try { await entered; }
  catch { throw new AppServerLaunchHeldError("統括の使用権を照合できません。別の起動は保留しています。"); }
  return async () => { leave(); await done; activeHomes.delete(id); };
}

export function createResidentMasterContainedLauncher(input: Readonly<{
  runtimeRoot: string | null; masterId: string; executable: string; args: readonly string[];
}>): (options: AppServerProcessOptions) => Promise<AppServerProcessOwner> {
  const runtimeRoot = input.runtimeRoot, masterId = input.masterId, executable = input.executable, args = [...input.args];
  require(/^[A-Za-z0-9_-]{1,80}$/.test(masterId) && canonical(executable) && args.length <= 64 &&
    args.every(arg => typeof arg === "string" && arg.length <= 4096 && !arg.includes("\0")), "統括の起動条件が無効です。");
  require(runtimeRoot === null || canonical(runtimeRoot), "統括の保存先には絶対パスを指定してください。");
  return async options => {
    require(process.platform === "win32" && runtimeRoot !== null, "統括の専用保存先（NEGI_MASTER_RUNTIME_ROOT）を確認してください。");
    require(key(options.executable) === key(executable) && JSON.stringify(options.args) === JSON.stringify(args) &&
      options.rootAttestation === undefined, "登録していない統括の起動条件は使用できません。");
    const cancelled = () => { if (options.signal?.aborted) throw Error("統括の起動を取り消しました。"); };
    cancelled();
    const rootBinding = await directories(runtimeRoot), checkout = await realpath(options.cwd);
    require(!inside(runtimeRoot, checkout) && !inside(checkout, runtimeRoot) && !inside(runtimeRoot, executable), "統括の保存先を作業場所から分けてください。");
    const namespace = win32.join(runtimeRoot, "master-" + masterId), lockPath = namespace + ".lock";
    const releaseLiveLease = await acquireLiveLease(namespace);
    let lock: FileHandle;
    try { lock = await open(lockPath, "wx+", 0o600); }
    catch {
      try { await releaseLiveLease(); }
      catch { throw new AppServerLaunchHeldError("統括の使用権の終了を照合できません。再起動を保留しています。"); }
      throw Error("同じ統括の起動中、または前の起動の照合待ちです。元の状態を保持しています。");
    }
    retained.add(lock);
    const lockBytes = Buffer.from(JSON.stringify({ schema: "negi-master-home-lease/1", masterId, parentPid: process.pid, nonce: randomUUID() }) + "\n");
    let lockIdentity: string | null = null, attempted = false, raw: AppServerProcess | null = null;
    const release = async () => {
      require(lockIdentity !== null && identity(await lock.stat({ bigint: true })) === lockIdentity &&
        JSON.stringify(await directories(runtimeRoot)) === JSON.stringify(rootBinding), "統括の保存先の終了状態を照合できません。");
      require(await fixedFile(lockPath, lockBytes) === lockIdentity, "統括の起動記録が変更されています。");
      // Uncertain native release must leave the durable fence on disk.
      await releaseLiveLease();
      await unlink(lockPath); await lock.close(); retained.delete(lock);
    };
    let assertPrepared: (() => Promise<void>) | null = null;
    try {
      await lock.writeFile(lockBytes); await lock.sync(); lockIdentity = identity(await lock.stat({ bigint: true }));
      const home = win32.join(namespace, "home"), runs = win32.join(namespace, "runs"), marker = win32.join(namespace, "identity.json");
      const markerBytes = Buffer.from(JSON.stringify({ schema: "negi-master-runtime-home/1", masterId, configSha256: hash(configBytes) }) + "\n");
      let exists = true;
      try { await lstat(namespace); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; exists = false; }
      if (!exists) {
        const stage = await mkdtemp(win32.join(runtimeRoot, ".master-" + masterId + "-init-")), stageHome = win32.join(stage, "home");
        await mkdir(stageHome); await mkdir(win32.join(stage, "runs"));
        await mkdir(win32.join(stageHome, "sessions")); await mkdir(win32.join(stageHome, "archived_sessions"));
        await createFile(win32.join(stageHome, "config.toml"), configBytes);
        await createFile(win32.join(stageHome, "managed_config.toml"), configBytes);
        await createFile(win32.join(stage, "identity.json"), markerBytes);
        require(JSON.stringify(await directories(runtimeRoot)) === JSON.stringify(rootBinding), "統括の保存先が変更されています。");
        await rename(stage, namespace);
      }
      const fixed = [[marker, markerBytes], [win32.join(home, "config.toml"), configBytes], [win32.join(home, "managed_config.toml"), configBytes]] as const;
      // Reject redirected history/output directories before creating any run.
      const persistentPaths = [namespace, home, runs, win32.join(home, "sessions"), win32.join(home, "archived_sessions")];
      const persistentBindings = await Promise.all(persistentPaths.map(directories));
      const fileBindings = await Promise.all(fixed.map(async ([path, bytes]) => [path, await fixedFile(path, bytes)]));
      const run = await mkdtemp(win32.join(runs, "run-"));
      const paths = { bootstrap: win32.join(run, "bootstrap"), temp: win32.join(run, "tmp"), profile: win32.join(run, "profile"),
        appdata: win32.join(run, "appdata"), localappdata: win32.join(run, "localappdata"), evidence: win32.join(run, "evidence") };
      for (const path of Object.values(paths)) await mkdir(path);
      const directoryPaths = [...persistentPaths, ...Object.values(paths)];
      const directoryBindings = [...persistentBindings, ...await Promise.all(Object.values(paths).map(directories))];
      assertPrepared = async () => {
        require(JSON.stringify(await Promise.all(directoryPaths.map(directories))) === JSON.stringify(directoryBindings) &&
          JSON.stringify(await Promise.all(fixed.map(async ([path, bytes]) => [path, await fixedFile(path, bytes)]))) === JSON.stringify(fileBindings),
          "統括の専用設定・保存場所が変更されています。");
      };
      await assertPrepared(); cancelled();
      const env = { CODEX_HOME: home, HOME: home, USERPROFILE: paths.profile, APPDATA: paths.appdata, LOCALAPPDATA: paths.localappdata,
        TEMP: paths.temp, TMP: paths.temp, PSModuleAnalysisCachePath: win32.join(paths.localappdata, "ModuleAnalysisCache"),
        CODEX_APP_SERVER_MANAGED_CONFIG_PATH: win32.join(home, "managed_config.toml"),
        PATH: "C:\\Windows\\System32;C:\\Windows", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows" };
      attempted = true;
      raw = await AppServerProcess.launchContained({ executable, args: [...args], cwd: paths.bootstrap, env,
        signal: options.signal, client: options.client, stderrLimitBytes: 4096 }, paths.evidence);
      await assertPrepared();
      const owner = raw, check = assertPrepared;
      const exited = owner.exited.then(async exit => {
        if (!jobEmpty(exit)) return { ...exit, error: "統括プロセスの終了を照合できません。起動記録を保持しています。" };
        try { await check(); await release(); return exit; }
        catch { return { ...exit, error: "統括の保存先の終了確認が必要です。起動記録を保持しています。" }; }
      });
      return Object.freeze({ client: owner.client, pid: owner.pid, exited, stop: async (graceMs?: number) => {
        await owner.stop(graceMs); const exit = await exited;
        if (exit.error) throw new AppServerLaunchHeldError("統括の終了・保存状態を照合できません。元の起動を保持しています。");
        return exit;
      } });
    } catch {
      let clean = !attempted;
      if (raw) try { clean = jobEmpty(await raw.stop()); if (clean && assertPrepared) await assertPrepared(); } catch { clean = false; }
      if (clean) {
        try { await release(); } catch { throw new AppServerLaunchHeldError("統括の起動記録を照合できません。元の状態を保持しています。"); }
        throw Error("統括の専用設定・起動条件を照合できません。既存の設定と履歴を保持しています。");
      }
      throw new AppServerLaunchHeldError("統括の起動・終了を照合できません。元の起動を保持し、再起動を保留しています。");
    }
  };
}
