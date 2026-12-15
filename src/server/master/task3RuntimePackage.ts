// Fixed /3 Windows package, independent of the legacy /2 v24 package.
// Only authored hashes admit these files. JSON/env/caller paths cannot select a runtime.
import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import type { BigIntStats } from "node:fs";
import { dirname, join } from "node:path";

const manifestSha256 = "c5b058f61d0a027086b14d401e00ea175a49408aee475374abc4c8f67ec1ffc7";
const expectedManifest = Object.freeze({
  "architecture": "x64",
  "cargoLockSha256": "0dce8d0df1fe4fca7548761c2e78c8d74eb150978d5919ccd5d68622206b419a",
  "executable": "bin/negi-task3-app-server.exe",
  "imageSha256": "85adf98f048e0241ae801a5b3319fc3cf347e1693e7ea52124268b82267aec71",
  "imageSizeBytes": 279047680,
  "modelTurnsEnabled": true,
  "packageId": "negi-task3-win-x64-node-read-20261108",
  "platform": "win32",
  "protocolAbi": "negi-task3-app-server/1",
  "provenance": [
    {
      "path": "provenance/native-inputs.json",
      "sha256": "13ee77cdb408080edc0d69c551f3659ff6a5bd4f5dc120db6006feae9a6d1ba9",
      "sizeBytes": 1716248
    },
    {
      "path": "provenance/build.json",
      "sha256": "8ef180b0eb4a70986fbb1d79f75e6281478cad89c3a5c1b814f9656ebab4408b",
      "sizeBytes": 1406
    },
    {
      "path": "provenance/native-smoke.json",
      "sha256": "ae0492c72d7ee8b17ef3497658c1bb377f3a910a582d2a3fd8ab6a4ae8f7266f",
      "sizeBytes": 2290
    },
    {
      "path": "provenance/Cargo.lock",
      "sha256": "0dce8d0df1fe4fca7548761c2e78c8d74eb150978d5919ccd5d68622206b419a",
      "sizeBytes": 410176
    },
    {
      "path": "provenance/LICENSE",
      "sha256": "d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc",
      "sizeBytes": 10926
    },
    {
      "path": "provenance/entrypoint-scope.patch",
      "sha256": "cedbce0e8977ecadd875fd98deb1c9bb5de34844007e3dd9e01ceb980f80dcdc",
      "sizeBytes": 33487
    },
    {
      "path": "provenance/signed-startup.patch",
      "sha256": "7a34399e7004dbabe31da6005591aceb777997968f412868a1d85844a5f2aa46",
      "sizeBytes": 26964
    },
    {
      "path": "provenance/admission-challenge.patch",
      "sha256": "1f655a10036269aa6fe5e6ebcda3e61b33d57d6716f57ed4176565e95961beab",
      "sizeBytes": 40641
    },
    {
      "path": "provenance/native-sampling.patch",
      "sha256": "05b31e08ec9848c97b23fca3c9ade3f83227eeb689ff2a8441751968e222c5de",
      "sizeBytes": 94343
    },
    {
      "path": "provenance/native-model-gate.patch",
      "sha256": "8a2546e1254b44940eb54c5f0d1d3382249498da5611b835303fa76c323f5c4e",
      "sizeBytes": 11986
    },
    {
      "path": "provenance/native-exact-feature-ceiling.patch",
      "sha256": "1c784306d46021047baba014f12d6636a74c849d27f17cc3ef7f63c5e1a880d6",
      "sizeBytes": 3226
    },
    {
      "path": "provenance/native-task3-https-first.patch",
      "sha256": "b8e04647051add85038fefc4e133d4fd76eeb6b403f4df95cfd98ac487e2fcaf",
      "sizeBytes": 2250
    },
    {
      "path": "provenance/native-task3-sampling-trace.patch",
      "sha256": "ad78437c8bcbab9ba42ca6a8b8aca791b9edd6b95b767fd6c2fb796d4491d1bd",
      "sizeBytes": 6221
    },
    {
      "path": "provenance/native-task3-workspace-routing.patch",
      "sha256": "83080149552e4f907fdbf3ce77a135ed949691ef358a98325eb22285f40e35c7",
      "sizeBytes": 9615
    },
    {
      "path": "provenance/native-task3-direct-tools.patch",
      "sha256": "b02f80a4ba604d3343c16c5124b4c0474ca5b24c9f0428acdb7d436cc5232351",
      "sizeBytes": 4719
    },
    {
      "path": "provenance/native-task3-git-toolchain.patch",
      "sha256": "bba0f2f1f4ad5a87070fb5e30e184524aa1fd3a5f758cfa2d4810e34b4f1089d",
      "sizeBytes": 11157
    },
    {
      "path": "provenance/git-toolchain-windows-probe.json",
      "sha256": "8193d6febe584d4c582e414f8fdf1e151d6b13a6338125eeac8bf520beae1671",
      "sizeBytes": 1140
    },
    {
      "path": "provenance/native-task3-node-toolchain.patch",
      "sha256": "4f217baa6ba7ff428980c3f560c717aad2052f6cd010a9475833a6dfd1404105",
      "sizeBytes": 7790
    },
    {
      "path": "provenance/node-toolchain-windows-probe.json",
      "sha256": "fcbe5c39e0f062ac902fd936982ce72b7e6f17f382cbc58a5375b7040c28e732",
      "sizeBytes": 1331
    },
    {
      "path": "provenance/native-task3-node-read.patch",
      "sha256": "22c0c22077bf04be8ec783379bef0e4c333fcfdee7050f1085769bf7fe133adf",
      "sizeBytes": 10775
    },
    {
      "path": "provenance/node-psec-windows-probe.json",
      "sha256": "f17c01650782461888c55dd9b050063913401a77146f7d158f96209daf5ee41b",
      "sizeBytes": 1027
    }
  ],
  "schema": "negi-task3-runtime-package/1",
  "sourceFiles": 9018
});
const packageRoot = "D:\\NegiTeamsRuntime\\task3-win-x64-node-read-20261108";
const location = Object.freeze({ packageRoot, executable: join(packageRoot, expectedManifest.executable), manifest: join(packageRoot, "manifest.json") });
export const TASK3_RUNTIME_PROFILE = Object.freeze({ packageId: expectedManifest.packageId, imageSha256: expectedManifest.imageSha256,
  imageSizeBytes: expectedManifest.imageSizeBytes, abi: expectedManifest.protocolAbi, modelTurnsEnabled: expectedManifest.modelTurnsEnabled });
export function task3RuntimeLocation() { return location; }
export function task3RuntimeDescriptor(tools: readonly string[]): string {
  const allowed = ["apply_patch", "exec_command", "view_image", "write_stdin"];
  if (!Array.isArray(tools) || tools.length > 4 || new Set(tools).size !== tools.length || tools.some(tool => !allowed.includes(tool)) ||
      JSON.stringify(tools) !== JSON.stringify([...tools].sort())) throw Error("Task3 runtime tools unsupported");
  return "negi-task3-app-server/1;tools=" + tools.join(",") + ";account=backend-single-get-v1;state=split-home-v1;policy=raw-sha256-v1;startup=ed25519-sha256-v1;admission=nonce-ed25519-v1;execution=single-turn-admission-v1";
}

function pathIdentity(path: string): string { return path.replaceAll("\\", "/").toLowerCase(); }
type FileSnapshot = Readonly<{ path: string; identity: string; sha256: string }>;
type DirectorySnapshot = Readonly<{ path: string; identity: string }>;
export type VerifiedTask3RuntimePackage = Readonly<{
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
    if (depth > 64) throw Error("Task3 runtime package ancestry is too deep");
    const info = await lstat(current, { bigint: true });
    if (!info.isDirectory() || info.isSymbolicLink() || pathIdentity(await realpath(current)) !== pathIdentity(current))
      throw Error("Task3 runtime package directory alias rejected");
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
    throw Error("Task3 runtime package file identity/size invalid");
  const handle = await open(path, "r");
  try {
    if (fileIdentity(before) !== fileIdentity(await handle.stat({ bigint: true })))
      throw Error("Task3 runtime package file changed before read");
    const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024), chunks: Buffer[] = [];
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      length += bytesRead;
      if (length > sizeLimit) throw Error("Task3 runtime package file grew during read");
      hash.update(buffer.subarray(0, bytesRead));
      if (sizeLimit <= 16_384) chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    if (fileIdentity(before) !== fileIdentity(after) || fileIdentity(after) !== fileIdentity(named) ||
        BigInt(length) !== after.size || named.isSymbolicLink() || pathIdentity(await realpath(path)) !== pathIdentity(path))
      throw Error("Task3 runtime package file changed during read");
    if (hash.digest("hex") !== sha256) throw Error("Task3 runtime package SHA-256 differs");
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
    throw Error("Task3 runtime package file changed before verification completed");
}

/** Performs fresh I/O on fixed files. The ordinary return is diagnostics, not a capability. */
export async function verifyTask3RuntimePackage(): Promise<VerifiedTask3RuntimePackage> {
  if (process.platform !== "win32" || process.arch !== "x64") throw Error("Task3 runtime package requires Windows x64");
  const roots = [packageRoot, dirname(location.executable), join(packageRoot, "provenance")];
  const directories = (await Promise.all(roots.map(canonicalAncestors))).flat();
  const manifest = await verifiedFile(location.manifest, 16_384, manifestSha256);
  let parsed: unknown;
  try { parsed = JSON.parse(manifest.bytes!.toString("utf8")); } catch { throw Error("Task3 runtime package manifest is invalid"); }
  if (JSON.stringify(parsed) !== JSON.stringify(expectedManifest))
    throw Error("Task3 runtime package manifest fields differ");
  const image = await verifiedFile(location.executable, expectedManifest.imageSizeBytes, expectedManifest.imageSha256, expectedManifest.imageSizeBytes);
  const provenance: FileSnapshot[] = [];
  for (const item of expectedManifest.provenance)
    provenance.push((await verifiedFile(join(packageRoot, item.path), 4 * 1024 * 1024, item.sha256, item.sizeBytes)).snapshot);
  // Recheck earlier files after the final provenance read. This is freshness
  // evidence only; a later launch still needs its own native pinned-file proof.
  await Promise.all([manifest.snapshot, image.snapshot, ...provenance].map(assertSnapshotCurrent));
  const closing = (await Promise.all(roots.map(canonicalAncestors))).flat();
  if (JSON.stringify(directories) !== JSON.stringify(closing)) throw Error("Task3 runtime package ancestry changed");
  return Object.freeze({
    packageId: expectedManifest.packageId,
    manifest: manifest.snapshot,
    image: image.snapshot,
    provenance: Object.freeze(provenance),
    directories: Object.freeze(directories),
  });
}

export async function assertTask3RuntimePackageUnchanged(previous: VerifiedTask3RuntimePackage): Promise<void> {
  const current = await verifyTask3RuntimePackage();
  if (JSON.stringify(previous) !== JSON.stringify(current)) throw Error("Task3 runtime package identity changed during session");
}
