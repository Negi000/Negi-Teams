import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, mkdtemp, open, realpath, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AppServerLaunchHeldError, AppServerProcess, type AppServerProcessOptions, type AppServerProcessOwner } from "./appServerProcess.ts";
import { RESIDENT_DIAGNOSTIC_PROFILE } from "./residentDiagnosticRuntimePackage.ts";
import { directoryChain, pathsOverlap, pathIdentity } from "./accountCandidatePaths.ts";
import { readManagedSubscriptionTaskAccount, type ManagedSubscriptionTaskAccount } from "../orchestration/codexSubscription.ts";
import { readManagedAccountEnrollment } from "../orchestration/codexAccountEnrollment.ts";
import { prepareSelectedAccountTask3Run, readPreparedSelectedAccountRun, releasePreparedSelectedAccountRun } from "../orchestration/selectedAccountSource.ts";

// Keep the launch authority in compiled Core code. The release verifier pins
// the same image independently in scripts/windows-core-planner-assets.json.
const file = "negi-resident-master-app-server-v67.exe";
const imageBytes = 275412992n;
const imageSha256 = "b30a51cbcd6b62bf2089140b0fce6e25af723675005eb9212e9a4dae4ad873bc";
const bundledExecutable = fileURLToPath(new URL("./" + file, import.meta.url));
const checkoutSource = new URL("../../../../src/server/master/task3ResidentPlannerRuntime.ts", import.meta.url);
export const TASK3_RESIDENT_PLANNER_SETTINGS_IMAGE = "sha256:" + imageSha256;
export const TASK3_RESIDENT_PLANNER_V67_LEGACY_EXECUTABLE = join("D:\\NegiTeamsBuild\\resident-connection-boundary-v67-20261022\\native-a2", file);
const abi = "negi-resident-master-app-server/3";
const descriptor = abi + ";" + RESIDENT_DIAGNOSTIC_PROFILE.descriptor.split(";")[1] +
  ";credentials=pinned-readonly-file;account=backend-single-get-v1;turn=opaque-generation-v1;callback=owner-turn-v1";
const registered = new WeakSet<Function>();
export type VerifiedTask3ResidentPlannerRuntime = Readonly<{ executable: string }>;
const verifiedRuntimes = new WeakSet<VerifiedTask3ResidentPlannerRuntime>();
const toolNames = ["negi_list_projects", "negi_propose_task", "negi_read_project"];
type Launch = (options: AppServerProcessOptions) => Promise<AppServerProcessOwner>;
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error("Task3 planning runtime: " + message);
}

export function isTask3ResidentPlannerLaunch(launch: unknown, tools: readonly string[]) {
  return typeof launch === "function" && registered.has(launch) && [...tools].sort().join(",") === toolNames.join(",");
}

export async function verifyTask3ResidentPlannerRuntime() {
  check(process.platform === "win32" && process.arch === "x64", "Windows x64 is required");
  let executable = bundledExecutable;
  const before = await lstat(executable, { bigint: true }).catch(async error => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // Source and in-checkout builds keep their established developer image. A
    // standalone release without its bundled executable must hold planning.
    if (!import.meta.url.endsWith(".ts") && !(await lstat(checkoutSource).catch(() => null))?.isFile()) throw error;
    executable = TASK3_RESIDENT_PLANNER_V67_LEGACY_EXECUTABLE;
    return lstat(executable, { bigint: true });
  });
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size === imageBytes &&
    pathIdentity(await realpath(executable)) === pathIdentity(executable), "original image unavailable");
  const digest = createHash("sha256"); let size = 0;
  for await (const bytes of createReadStream(executable)) {
    size += bytes.length; check(size <= Number(before.size), "image size changed"); digest.update(bytes);
  }
  const after = await lstat(executable, { bigint: true });
  check(size === Number(before.size) && digest.digest("hex") === imageSha256 &&
    (["dev", "ino", "size", "mtimeNs", "ctimeNs", "nlink"] as const).every(key => before[key] === after[key]), "image differs");
  const runtime = Object.freeze({ executable });
  verifiedRuntimes.add(runtime);
  return runtime;
}

async function ensureDirectory(path: string) {
  try { await mkdir(path, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  await directoryChain(path);
}

/** Only the original selected account and the pinned planner executable can
 * create this launcher. Its caller owns the account until stop has drained. */
export function createTask3ResidentPlannerLaunch(runtime: VerifiedTask3ResidentPlannerRuntime, account: ManagedSubscriptionTaskAccount, setupRoot: string,
  masterId: string, expectedAccountRef: string) {
  check(verifiedRuntimes.has(runtime), "verified runtime required");
  const { executable } = runtime;
  const selected = readManagedSubscriptionTaskAccount(account);
  check(/^task3-project-[a-f0-9]{64}$/.test(masterId) && /^account-[a-f0-9]{64}$/.test(expectedAccountRef), "planner identity invalid");
  const parent = "D:\\NegiTeamsData", runtimes = join(parent, "planner-runtime");
  const setup = join(runtimes, createHash("sha256").update(pathIdentity(resolve(setupRoot))).digest("hex").slice(0, 24));
  const root = join(setup, masterId);
  let used = false;
  const accountReference = async (id: string) => {
    selected.assertActive();
    const { authority, source } = await readManagedAccountEnrollment(selected.enrollment);
    const ref = await authority.derive("openai", id);
    check(ref === source.accountRef && ref === expectedAccountRef, "selected planner account changed");
    return ref;
  };
  const launch: Launch = async options => {
    check(!used && pathIdentity(options.executable) === pathIdentity(executable) && options.args.length === 0 &&
      !options.rootAttestation && !options.client?.nativePlanner && !options.signal?.aborted, "unexpected launch options");
    used = true;
    selected.assertActive();
    const { source } = await readManagedAccountEnrollment(selected.enrollment);
    check(source.accountRef === expectedAccountRef, "saved planner uses another account");
    const checkout = await realpath(options.cwd);
    check(!pathsOverlap(root, checkout), "runtime and project must be separate");
    await directoryChain(parent);
    for (const path of [runtimes, setup, root]) await ensureDirectory(path);
    const lock = await open(join(root, "active"), "wx", 0o600);
    let prepared: Awaited<ReturnType<typeof prepareSelectedAccountTask3Run>> | undefined;
    let attempted = false;
    const release = async () => {
      if (prepared) await releasePreparedSelectedAccountRun(prepared);
      const lockPath = join(root, "active"), held = await lock.stat({ bigint: true }), named = await lstat(lockPath, { bigint: true });
      check(named.isFile() && !named.isSymbolicLink() && held.dev === named.dev && held.ino === named.ino, "runtime ownership changed");
      await unlink(lockPath); await lock.close();
    };
    try {
      await lock.writeFile("negi-task3-planner-active/1\n"); await lock.sync();
      const home = join(root, "home"), evidenceRoot = join(root, "runs");
      for (const directory of [home, evidenceRoot]) await ensureDirectory(directory);
      const evidence = await mkdtemp(join(evidenceRoot, "run-"));
      prepared = await prepareSelectedAccountTask3Run(source);
      const { paths } = readPreparedSelectedAccountRun(prepared);
      check(!pathsOverlap(root, paths.codexHome), "runtime must be separate from credentials");
      const assertAccount = async () => { selected.assertActive(); await source.assertUnchanged(); selected.assertActive(); };
      await assertAccount(); check(!options.signal?.aborted, "startup cancelled");
      attempted = true;
      const owner = await AppServerProcess.launchContained({ executable, args: ["--stdio", "--credential-source-home", paths.codexHome, "--runtime-home", home],
        cwd: paths.taskCwd, signal: options.signal, stderrLimitBytes: 0, rootAttestation: { imageSha256, abi, descriptor },
        env: { CODEX_HOME: home, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: paths.runRoot, TMP: paths.runRoot,
          PATH: "C:\\Windows\\System32;C:\\Windows", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows" },
        client: { ...options.client, nativePlanner: { descriptor, home, accountRef: expectedAccountRef, assertAccount } } }, evidence);
      let stopping: Promise<Awaited<AppServerProcess["exited"]>> | undefined;
      return Object.freeze({ client: owner.client, pid: owner.pid, exited: owner.exited, stop: () => stopping ??= (async () => {
        const exit = await owner.finishContained();
        if (exit.error || exit.treeReceipt?.schema !== "negi-windows-job/2" || exit.treeReceipt.activeProcesses !== 0 || exit.code !== 0)
          throw new AppServerLaunchHeldError("計画用ランタイムの終了を照合できません。");
        await source.assertUnchanged(); await release(); return exit;
      })() });
    } catch (error) {
      if (attempted) throw new AppServerLaunchHeldError("計画用ランタイムの起動と終了を照合できません。", { cause: error });
      await release(); throw error;
    }
  };
  registered.add(launch);
  return { executable, launch, accountReference };
}
