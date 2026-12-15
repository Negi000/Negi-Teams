// Candidate-only one-shot diagnostic. This module does not enable a Master turn.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import { join } from "node:path";
import { WindowsProcessTree, bindWindowsRootConnection, verifyWindowsRootConnection, revokeWindowsRootConnection,
  observeWindowsRootLaunch, matchesProcessTreeReceipt, type ProcessTreeReceipt } from "./windowsProcessTree.ts";
import { WINDOWS_ATTESTED_SUPERVISOR, windowsLaunchPathIdentity, type WindowsRootLaunchProof } from "./windowsRootAttestation.ts";
import { windowsJobSource } from "./windowsJobSource.ts";
import { residentDiagnosticAncestors, verifyResidentDiagnosticArtifact, requireResidentDiagnostic as require } from "./residentDiagnosticArtifact.ts";
import { residentDiagnosticRuntimeLocation } from "./residentDiagnosticRuntimePackage.ts";
import { ResidentDiagnosticProtocol } from "./residentDiagnosticProtocol.ts";

export interface ResidentMasterDiagnostic {
  readonly schema: "negi-resident-master-diagnostic/1";
  readonly profileId: string;
  readonly root: Readonly<Pick<WindowsRootLaunchProof, "rootPid" | "supervisorPid" | "startToken" | "imagePath" | "imageSha256" | "imageFileId" | "helperSha256" | "supervisorSourceSha256">>;
  readonly rootReceipt: Readonly<ProcessTreeReceipt>;
  readonly configReads: 2;
  readonly projectionVerified: true;
  readonly processJobAttested: true;
  readonly registered: false; readonly executionEnabled: false; readonly modelTurnsEnabled: false;
  readonly runtimeInstalled: false; readonly accountProvenanceVerified: false;
  readonly brokerSchemaProvenanceVerified: false; readonly callbackProvenanceVerified: false;
  readonly userHomeImmutabilityMeasured: false; readonly osNetworkIsolationAttested: false;
  readonly backendRequestCount: null; readonly backendEgressMeasured: false;
}
const results = new WeakSet<ResidentMasterDiagnostic>();
/** Copies/deserialized JSON are diagnostics, never an in-process attested result. */
export function isResidentMasterDiagnostic(value: unknown): value is ResidentMasterDiagnostic {
  return typeof value === "object" && value !== null && results.has(value as ResidentMasterDiagnostic);
}
/** Fixed artifact/argv/env and fresh private directories; no raw client escapes. */
export async function inspectResidentMasterDiagnostic(options: Readonly<{ signal?: AbortSignal }> = {}): Promise<ResidentMasterDiagnostic> {
  require(options !== null && typeof options === "object" && !Array.isArray(options) && Object.keys(options).every(key => key === "signal") &&
    (options.signal === undefined || options.signal instanceof AbortSignal), "Unsupported resident diagnostic options");
  const signal = options.signal;
  const aborted = () => { if (signal?.aborted) throw Error("Resident diagnostic cancelled"); };
  aborted();
  const artifact = await verifyResidentDiagnosticArtifact(); aborted();
  const profile = artifact.profile, appRoot = residentDiagnosticRuntimeLocation().applicationRoot; await residentDiagnosticAncestors(appRoot);
  const namespace = artifact.fixtureRoot;
  for (const path of [namespace]) {
    try { await mkdir(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    await residentDiagnosticAncestors(path);
  }
  const runRoot = await mkdtemp(join(namespace, "resident-"));
  const home = join(runRoot, "home"), cwd = join(runRoot, "cwd"), evidence = join(runRoot, "evidence"), temp = join(runRoot, "tmp");
  for (const path of [home, cwd, evidence, temp]) await mkdir(path);
  const paths = [home, cwd, evidence, temp], pathBindings = await Promise.all(paths.map(residentDiagnosticAncestors));
  const env = { CODEX_HOME: home, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: temp, TMP: temp,
    PATH: "C:\\Windows\\System32;C:\\Windows", SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows", CODEX_APP_SERVER_MANAGED_CONFIG_PATH: join(home, "managed_config.toml") };
  const envSha256 = createHash("sha256").update(JSON.stringify(Object.keys(env).sort().map(key => [key, env[key as keyof typeof env]]))).digest("hex");
  let tree: WindowsProcessTree | null = null, protocol: ResidentDiagnosticProtocol | null = null;
  let sessionDeadline: NodeJS.Timeout | null = null;
  let stopping: Promise<ProcessTreeReceipt> | null = null, interrupted: Error | null = null;
  const stopOwned = () => stopping ??= tree!.stop(15_000);
  const invalidate = (reason: Error) => { interrupted ??= reason; protocol?.close(interrupted); if (tree) void stopOwned().catch(() => {}); };
  const interrupt = () => invalidate(Error("Resident diagnostic cancelled"));
  signal?.addEventListener("abort", interrupt, { once: true });
  let lease: ReturnType<typeof bindWindowsRootConnection> | null = null;
  const owner = Object.freeze({ kind: "resident-diagnostic-owner" });
  try {
    aborted();
    tree = await WindowsProcessTree.launch({ executable: profile.executable, args: [...profile.args], cwd, env, trustedRoot: evidence,
      rootAttestation: { imageSha256: profile.imageSha256, abi: profile.abi, descriptor: profile.descriptor }, ...(signal ? { signal } : {}) });
    sessionDeadline = setTimeout(() => invalidate(Error("Resident diagnostic session deadline elapsed")), 60_000);
    let stderrBytes = 0;
    tree.child.stderr.on("data", (chunk: Buffer | string) => { stderrBytes += Buffer.byteLength(chunk); if (stderrBytes > 2 * 1024 * 1024) { interrupted ??= Error("Resident stderr exceeded limit"); protocol?.close(interrupted); void stopOwned().catch(() => {}); } });
    const launched = observeWindowsRootLaunch(tree);
    require(launched, "Resident actual root launch unavailable");
    const check = (proof: WindowsRootLaunchProof) => {
      require(proof.schema === "negi-windows-root-launch/2" && proof.imageSha256 === profile.imageSha256 && proof.imageSizeBytes === profile.imageSizeBytes &&
        windowsLaunchPathIdentity(proof.imagePath) === windowsLaunchPathIdentity(profile.executable) && proof.abi === profile.abi && proof.descriptor === profile.descriptor &&
        JSON.stringify(proof.args) === JSON.stringify(profile.args) && windowsLaunchPathIdentity(proof.cwd) === windowsLaunchPathIdentity(cwd) &&
        proof.envPolicy === "direct-sanitized-v1" && proof.envSha256 === envSha256 && proof.helperSha256 === WINDOWS_ATTESTED_SUPERVISOR.sha256 &&
        proof.supervisorSourceSha256 === createHash("sha256").update(windowsJobSource).digest("hex"), "Resident root admission differs");
      if (interrupted) throw interrupted;
    };
    check(launched);
    lease = bindWindowsRootConnection(tree, owner, tree.child.stdout, tree.child.stdin);
    const renew = async () => {
      const proof = await verifyWindowsRootConnection(lease!, owner, tree!.child.stdout, tree!.child.stdin);
      require(proof, "Resident fresh root connection unavailable"); check(proof);
    };
    require(JSON.stringify(await verifyResidentDiagnosticArtifact()) === JSON.stringify(artifact), "Resident artifact changed during launch");
    protocol = new ResidentDiagnosticProtocol(tree.child.stdout, tree.child.stdin, home, join(home, "request-cwd-must-stay-absent"), renew);
    await protocol.inspect(); await renew();
    protocol.beginShutdown(); tree.child.stdin.end();
    const deadline = setTimeout(() => { interrupted ??= Error("Resident EOF shutdown deadline elapsed"); void stopOwned().catch(() => {}); }, 15_000);
    const exit = await tree.exited.finally(() => clearTimeout(deadline));
    require(!interrupted && !exit.error && exit.code === 0 && exit.receipt && exit.receipt.rootCode === 0 &&
      exit.receipt.schema === "negi-windows-job/2" && matchesProcessTreeReceipt(tree.identity, exit.receipt), "Resident signed empty-Job shutdown unavailable");
    protocol.assertShutdown();
    require(JSON.stringify(await verifyResidentDiagnosticArtifact()) === JSON.stringify(artifact), "Resident artifact changed during diagnostic");
    require(JSON.stringify(await Promise.all(paths.map(residentDiagnosticAncestors))) === JSON.stringify(pathBindings) &&
      (await readdir(home)).length === 0 && (await readdir(cwd)).length === 0, "Resident private HOME/cwd changed");
    aborted(); if (interrupted) throw interrupted;
    const root = Object.freeze({ rootPid: launched.rootPid, supervisorPid: launched.supervisorPid, startToken: launched.startToken, imagePath: launched.imagePath,
      imageSha256: launched.imageSha256, imageFileId: launched.imageFileId, helperSha256: launched.helperSha256, supervisorSourceSha256: launched.supervisorSourceSha256 });
    const result: ResidentMasterDiagnostic = Object.freeze({ schema: "negi-resident-master-diagnostic/1", profileId: profile.profileId, root, rootReceipt: Object.freeze({ ...exit.receipt }),
      configReads: 2, projectionVerified: true, processJobAttested: true, registered: false, executionEnabled: false, modelTurnsEnabled: false,
      runtimeInstalled: false, accountProvenanceVerified: false, brokerSchemaProvenanceVerified: false, callbackProvenanceVerified: false,
      userHomeImmutabilityMeasured: false, osNetworkIsolationAttested: false, backendRequestCount: null, backendEgressMeasured: false });
    results.add(result); return result;
  } catch (error) {
    protocol?.close(error instanceof Error ? error : Error("Resident diagnostic failed"));
    if (tree) {
      try { await stopOwned(); }
      catch (cleanupError) { throw new AggregateError([error, cleanupError], "Resident diagnostic failed; owned Job shutdown unconfirmed"); }
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", interrupt);
    if (sessionDeadline) clearTimeout(sessionDeadline);
    protocol?.dispose();
    if (lease) revokeWindowsRootConnection(lease, owner);
  }
}
