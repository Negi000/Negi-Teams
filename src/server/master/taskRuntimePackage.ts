import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import type { BigIntStats } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Package identity is authored into this module from the reviewed v24 packet.
// Runtime JSON, a QA record, cwd, and environment variables never define it.
const manifestSha256 = "976f9a2317fc305588c8b4f2675182e0bca930d17a5f1367aee01ed95ba4f68f";
const expectedManifest = Object.freeze({
  schema: "negi-task-runtime-package/1",
  packageId: "negi-task-v24-win-x64",
  platform: "win32",
  architecture: "x64",
  executable: "bin/negi-task-host.exe",
  imageSha256: "0e628c380447466bca633f57ef322594fc213cdc5c972b637f79ad8d42d38008",
  imageSizeBytes: 278096384,
  sourceBase: "upstream-task-v23",
  sourceCandidate: "upstream-task-v24",
  candidateRecordSha256: "299eef901620999a8a4bf01cf4106304cb26321d6f397a113cc064fda7d802ff",
  fullSourceManifestSha256: "09adc4bfaeb8683501f616833451175fdb674855c7d7de0ffb443d9a227310fa",
  sourceDeltaManifestSha256: "80e28d1b288c88d5c48d44e02f74978fef9da165e782c7b138d7ae68f4af9939",
  cargoLockSha256: "5b11bc0ebc63fbb19d3337c6df4958d9efa5484fbce037aaafea29056a7f5e9f",
  protocolAbi: "negi-task-app-server/1",
  descriptor: "negi-task-app-server/1;tools=apply_patch,exec_command,view_image,write_stdin;account=backend-single-get-v1;state=split-home-v1;read=checkout-mxc-deny-v1;image=checkout-noalias-v1;execution=held-admission-v1",
  // These are the only fixed argv tokens. The later owned Task factory encodes
  // the runtime-home and checkout values and supplies CODEX_HOME separately.
  args: Object.freeze(["--runtime-home", "--checkout"]),
  argCodec: Object.freeze({
    schema: "negi-task-runtime-argv/1",
    fixedFlags: Object.freeze(["--runtime-home", "--checkout"]),
    dynamicValues: Object.freeze(["runtimeHome", "checkout"]),
    sourceEnv: "CODEX_HOME",
  }),
  modelTurnsEnabled: false,
  provenance: Object.freeze([
    Object.freeze({ path: "provenance/candidate-record.json", sha256: "299eef901620999a8a4bf01cf4106304cb26321d6f397a113cc064fda7d802ff", sizeBytes: 121809 }),
    Object.freeze({ path: "provenance/full-source-manifest-a3.json", sha256: "09adc4bfaeb8683501f616833451175fdb674855c7d7de0ffb443d9a227310fa", sizeBytes: 1805043 }),
    Object.freeze({ path: "provenance/source-delta-manifest-final.json", sha256: "80e28d1b288c88d5c48d44e02f74978fef9da165e782c7b138d7ae68f4af9939", sizeBytes: 7096 }),
    Object.freeze({ path: "provenance/UPSTREAM-LICENSE", sha256: "d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc", sizeBytes: 10926 }),
  ]),
});

export const TASK_RUNTIME_PROFILE = Object.freeze({
  packageId: expectedManifest.packageId,
  imageSha256: expectedManifest.imageSha256,
  imageSizeBytes: expectedManifest.imageSizeBytes,
  abi: expectedManifest.protocolAbi,
  descriptor: expectedManifest.descriptor,
  args: expectedManifest.args,
  argCodec: expectedManifest.argCodec,
  modelTurnsEnabled: expectedManifest.modelTurnsEnabled,
});

function ownedApplicationRoot(): string {
  const modulePath = fileURLToPath(import.meta.url), normalized = modulePath.replaceAll("\\", "/");
  const suffix = ["/src/server/master/taskRuntimePackage.ts", "/dist/server/server/master/taskRuntimePackage.js"]
    .find(value => normalized.endsWith(value));
  if (!suffix) throw Error("Task runtime package module layout is not supported");
  return resolve(modulePath.slice(0, -suffix.length));
}

const applicationRoot = ownedApplicationRoot();
const packageRoot = join(applicationRoot, "tools", "negi-task-runtime");
const location = Object.freeze({
  applicationRoot,
  packageRoot,
  executable: join(packageRoot, "bin", "negi-task-host.exe"),
  manifest: join(packageRoot, "manifest.json"),
  provenance: join(packageRoot, "provenance", "candidate-record.json"),
  license: join(packageRoot, "provenance", "UPSTREAM-LICENSE"),
});
/** Paths are diagnostics only. They never admit a process or grant a result brand. */
export function taskRuntimeLocation(): typeof location { return location; }

function pathIdentity(path: string): string { return path.replaceAll("\\", "/").toLowerCase(); }
type FileSnapshot = Readonly<{ path: string; identity: string; sha256: string }>;
type DirectorySnapshot = Readonly<{ path: string; identity: string }>;
export type VerifiedTaskRuntimePackage = Readonly<{
  packageId: string;
  manifest: FileSnapshot;
  image: FileSnapshot;
  provenance: readonly FileSnapshot[];
  directories: readonly DirectorySnapshot[];
}>;

function fileIdentity(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
}

async function canonicalAncestors(path: string): Promise<readonly DirectorySnapshot[]> {
  const result: DirectorySnapshot[] = [];
  for (let current = path, depth = 0; ; depth += 1) {
    if (depth > 64) throw Error("Task runtime package ancestry is too deep");
    const info = await lstat(current, { bigint: true });
    if (!info.isDirectory() || info.isSymbolicLink() || pathIdentity(await realpath(current)) !== pathIdentity(current))
      throw Error("Task runtime package directory alias rejected");
    result.push(Object.freeze({ path: current, identity: [info.dev, info.ino, info.mode].join(":") }));
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return Object.freeze(result);
}

async function verifiedFile(path: string, sizeLimit: number, sha256: string, exactSize?: number): Promise<{ snapshot: FileSnapshot; bytes?: Buffer }> {
  const before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(sizeLimit) ||
      (exactSize !== undefined && before.size !== BigInt(exactSize)) || pathIdentity(await realpath(path)) !== pathIdentity(path))
    throw Error("Task runtime package file identity/size invalid");
  const handle = await open(path, "r");
  try {
    if (fileIdentity(before) !== fileIdentity(await handle.stat({ bigint: true })))
      throw Error("Task runtime package file changed before read");
    const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024), chunks: Buffer[] = [];
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      length += bytesRead;
      if (length > sizeLimit) throw Error("Task runtime package file grew during read");
      hash.update(buffer.subarray(0, bytesRead));
      if (sizeLimit <= 16_384) chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    if (fileIdentity(before) !== fileIdentity(after) || fileIdentity(after) !== fileIdentity(named) ||
        BigInt(length) !== after.size || named.isSymbolicLink() || pathIdentity(await realpath(path)) !== pathIdentity(path))
      throw Error("Task runtime package file changed during read");
    if (hash.digest("hex") !== sha256) throw Error("Task runtime package SHA-256 differs");
    return {
      snapshot: Object.freeze({ path, identity: fileIdentity(after), sha256 }),
      ...(sizeLimit <= 16_384 ? { bytes: Buffer.concat(chunks) } : {}),
    };
  } finally {
    await handle.close();
  }
}

async function assertSnapshotCurrent(snapshot: FileSnapshot): Promise<void> {
  const current = await lstat(snapshot.path, { bigint: true });
  if (!current.isFile() || current.isSymbolicLink() || current.nlink !== 1n ||
      fileIdentity(current) !== snapshot.identity ||
      pathIdentity(await realpath(snapshot.path)) !== pathIdentity(snapshot.path))
    throw Error("Task runtime package file changed before verification completed");
}

/** Performs fresh I/O on fixed files. The ordinary return is diagnostics, not a capability. */
export async function verifyTaskRuntimePackage(): Promise<VerifiedTaskRuntimePackage> {
  if (process.platform !== "win32" || process.arch !== "x64") throw Error("Task runtime package requires Windows x64");
  const roots = [packageRoot, dirname(location.executable), dirname(location.provenance)];
  const directories = (await Promise.all(roots.map(canonicalAncestors))).flat();
  const manifest = await verifiedFile(location.manifest, 16_384, manifestSha256);
  let parsed: unknown;
  try { parsed = JSON.parse(manifest.bytes!.toString("utf8")); } catch { throw Error("Task runtime package manifest is invalid"); }
  if (JSON.stringify(parsed) !== JSON.stringify(expectedManifest))
    throw Error("Task runtime package manifest fields differ");
  const image = await verifiedFile(location.executable, expectedManifest.imageSizeBytes, expectedManifest.imageSha256, expectedManifest.imageSizeBytes);
  const provenance: FileSnapshot[] = [];
  for (const item of expectedManifest.provenance)
    provenance.push((await verifiedFile(join(packageRoot, item.path), 4 * 1024 * 1024, item.sha256, item.sizeBytes)).snapshot);
  // Recheck earlier files after the final provenance read. This is freshness
  // evidence only; a later launch still needs its own native pinned-file proof.
  await Promise.all([manifest.snapshot, image.snapshot, ...provenance].map(assertSnapshotCurrent));
  const closing = (await Promise.all(roots.map(canonicalAncestors))).flat();
  if (JSON.stringify(directories) !== JSON.stringify(closing)) throw Error("Task runtime package ancestry changed");
  return Object.freeze({
    packageId: expectedManifest.packageId,
    manifest: manifest.snapshot,
    image: image.snapshot,
    provenance: Object.freeze(provenance),
    directories: Object.freeze(directories),
  });
}

export async function assertTaskRuntimePackageUnchanged(previous: VerifiedTaskRuntimePackage): Promise<void> {
  const current = await verifyTaskRuntimePackage();
  if (JSON.stringify(previous) !== JSON.stringify(current)) throw Error("Task runtime package identity changed during session");
}

/** Read-only package inspection. All execution and live admission flags stay held. */
export async function inspectTaskRuntimePackage(): Promise<Readonly<{
  schema: "negi-task-runtime-status/1";
  packageId: string;
  packageVerified: boolean;
  registered: false;
  executionEnabled: false;
  taskModelTurnsEnabled: false;
  accountProvenanceVerified: false;
  liveAdmissionConnected: false;
  defaultNativeLaunchHold: true;
  reason: string | null;
}>> {
  let reason: string | null = null;
  try { await verifyTaskRuntimePackage(); } catch { reason = "Task runtime package is unavailable or changed"; }
  return Object.freeze({
    schema: "negi-task-runtime-status/1" as const,
    packageId: expectedManifest.packageId,
    packageVerified: reason === null,
    registered: false as const,
    executionEnabled: false as const,
    taskModelTurnsEnabled: false as const,
    accountProvenanceVerified: false as const,
    liveAdmissionConnected: false as const,
    defaultNativeLaunchHold: true as const,
    reason,
  });
}
