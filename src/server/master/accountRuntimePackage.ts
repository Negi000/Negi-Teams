import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import type { BigIntStats } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertLocalCanonicalPath, pathsOverlap } from "./accountCandidatePaths.ts";

// Package identity is owned by this module, never by cwd, an environment variable,
// a manifest-supplied command, or an install/status receipt.
const manifestSha256 = "dc321ca522b739ef7f96908e548c90bae1466a78e273b352e3cac8d36e18c6a1";
const expectedManifest = Object.freeze({
  "schema": "negi-account-runtime-package/1",
  "packageId": "negi-account-v14-win-x64",
  "platform": "win32",
  "architecture": "x64",
  "executable": "bin/negi-account-host.exe",
  "imageSha256": "429b406de351ed4b0fbc0ab681f9ab4b1ece51343f64aadbe899ee6f1fec6b7a",
  "imageSizeBytes": 274948608,
  "upstreamCommit": "740e5af33c71225640e0c1c1555c514c2c93ab74",
  "cargoLockSha256": "5b11bc0ebc63fbb19d3337c6df4958d9efa5484fbce037aaafea29056a7f5e9f",
  "protocolAbi": "negi-isolated-app-server/3",
  "descriptor": "negi-isolated-app-server/3;tools=;metadata=current-selection-v1;account=backend-single-get-v1",
  "args": [
    "--tools",
    "[]",
    "--verify-account"
  ],
  "capabilities": [
    "account-identity-single-get"
  ],
  "modelTurnsEnabled": false,
  "provenance": [
    {
      "path": "provenance/source-manifest.json",
      "sha256": "782a8393d3c8d5ca0ad9a61b423ffbdcc784bd6b2e03da055d316533d9e27e10",
      "sizeBytes": 1804222
    },
    {
      "path": "provenance/source-delta-manifest.json",
      "sha256": "1aad9e1f1dd560caaffe74f9c1de44a0b78dbcf56334db237d40fcac2fa0b1a9",
      "sizeBytes": 5530
    },
    {
      "path": "provenance/fork-verification.json",
      "sha256": "aeeb644ebbe7171b7ca180216f143e3c0a759ab965a4b3400d127c04d49e7259",
      "sizeBytes": 1823
    },
    {
      "path": "provenance/build-record.json",
      "sha256": "c5abae7cc17ef3ca5f0e832055093cacd1d991df90abdbd592c30045486f2ae4",
      "sizeBytes": 9279
    },
    {
      "path": "provenance/UPSTREAM-LICENSE",
      "sha256": "d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc",
      "sizeBytes": 10926
    }
  ]
});

export const ACCOUNT_RUNTIME_PROFILE = Object.freeze({
  packageId: expectedManifest.packageId, imageSha256: expectedManifest.imageSha256, imageSizeBytes: expectedManifest.imageSizeBytes,
  abi: expectedManifest.protocolAbi, descriptor: expectedManifest.descriptor, args: Object.freeze([...expectedManifest.args]),
});

function ownedApplicationRoot(): string {
  const modulePath = fileURLToPath(import.meta.url), normalized = modulePath.replaceAll("\\", "/");
  const suffix = ["/src/server/master/accountRuntimePackage.ts", "/dist/server/server/master/accountRuntimePackage.js"]
    .find(value => normalized.endsWith(value));
  if (!suffix) throw Error("Account package module layout is not supported");
  return resolve(modulePath.slice(0, -suffix.length));
}
const applicationRoot = ownedApplicationRoot();
const configuredRoot = process.env.NEGI_ACCOUNT_RUNTIME_ROOT?.replaceAll("/", "\\");
let externalPackageRoot: string | null = null;
if (configuredRoot !== undefined) {
  try {
    assertLocalCanonicalPath(configuredRoot);
    if (configuredRoot.length > 3 && !configuredRoot.endsWith("\\")) externalPackageRoot = configuredRoot;
  } catch { /* A bad override holds the account runtime without aborting Core. */ }
}
const packageRoot = externalPackageRoot ?? join(applicationRoot, "tools", "negi-account-runtime");
const location = Object.freeze({
  applicationRoot, packageRoot, externalPackageRoot, executable: join(packageRoot, "bin", "negi-account-host.exe"),
  manifest: join(packageRoot, "manifest.json"), provenance: join(packageRoot, "provenance", "source-manifest.json"),
  license: join(packageRoot, "provenance", "UPSTREAM-LICENSE"),
  fixtureRoot: join(applicationRoot, ".ebi-team", "account-observation-fixtures"),
});
/** Paths are diagnostic values. They do not admit a process or grant a result brand. */
export function accountRuntimeLocation(): typeof location { return location; }

export function assertExternalAccountRuntimeDisjoint(...roots: string[]): void {
  if (externalPackageRoot && roots.some(root => pathsOverlap(externalPackageRoot, resolve(root))))
    throw Error("Account runtime package overlaps protected or model writable storage");
}

function pathIdentity(path: string): string { return path.replaceAll("\\", "/").toLowerCase(); }
type FileSnapshot = Readonly<{ path: string; identity: string; sha256: string }>;
type DirectorySnapshot = Readonly<{ path: string; identity: string }>;
export type VerifiedAccountRuntimePackage = Readonly<{
  packageId: string; manifest: FileSnapshot; image: FileSnapshot; provenance: readonly FileSnapshot[];
  directories: readonly DirectorySnapshot[];
}>;
function fileIdentity(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
}
async function canonicalAncestors(path: string): Promise<readonly DirectorySnapshot[]> {
  const result: DirectorySnapshot[] = [];
  for (let current = path, depth = 0; ; depth++) {
    if (depth > 64) throw Error("Account package ancestry is too deep");
    const info = await lstat(current, { bigint: true });
    if (!info.isDirectory() || info.isSymbolicLink() || pathIdentity(await realpath(current)) !== pathIdentity(current))
      throw Error("Account package directory alias rejected");
    result.push(Object.freeze({ path: current, identity: [info.dev, info.ino, info.mode].join(":") }));
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
  return Object.freeze(result);
}
async function verifiedFile(path: string, sizeLimit: number, sha256: string, exactSize?: number): Promise<{ snapshot: FileSnapshot; bytes?: Buffer }> {
  const before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(sizeLimit) ||
      (exactSize !== undefined && before.size !== BigInt(exactSize)) || pathIdentity(await realpath(path)) !== pathIdentity(path))
    throw Error("Account package file identity/size invalid");
  const handle = await open(path, "r");
  try {
    if (fileIdentity(before) !== fileIdentity(await handle.stat({ bigint: true }))) throw Error("Account package file changed before read");
    const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024), chunks: Buffer[] = [];
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null); if (!bytesRead) break;
      length += bytesRead; if (length > sizeLimit) throw Error("Account package file grew during read");
      hash.update(buffer.subarray(0, bytesRead)); if (sizeLimit <= 16_384) chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    if (fileIdentity(before) !== fileIdentity(after) || fileIdentity(after) !== fileIdentity(named) || BigInt(length) !== after.size ||
        named.isSymbolicLink() || pathIdentity(await realpath(path)) !== pathIdentity(path)) throw Error("Account package file changed during read");
    if (hash.digest("hex") !== sha256) throw Error("Account package SHA-256 differs");
    return { snapshot: Object.freeze({ path, identity: fileIdentity(after), sha256 }),
      ...(sizeLimit <= 16_384 ? { bytes: Buffer.concat(chunks) } : {}) };
  } finally { await handle.close(); }
}

/** Performs fresh I/O on fixed files. Its ordinary return value is not a capability. */
export async function verifyAccountRuntimePackage(): Promise<VerifiedAccountRuntimePackage> {
  if (process.platform !== "win32" || process.arch !== "x64") throw Error("Account runtime package requires Windows x64");
  if (configuredRoot !== undefined && !externalPackageRoot) throw Error("Account runtime package root is invalid");
  const roots = [packageRoot, dirname(location.executable), dirname(location.provenance)];
  const directories = (await Promise.all(roots.map(canonicalAncestors))).flat();
  const manifest = await verifiedFile(location.manifest, 16_384, manifestSha256);
  if (JSON.stringify(JSON.parse(manifest.bytes!.toString("utf8"))) !== JSON.stringify(expectedManifest))
    throw Error("Account runtime package manifest fields differ");
  const provenance: FileSnapshot[] = [];
  for (const item of expectedManifest.provenance) {
    provenance.push((await verifiedFile(join(packageRoot,item.path),2*1024*1024,item.sha256,item.sizeBytes)).snapshot);
  }
  const image = await verifiedFile(location.executable,expectedManifest.imageSizeBytes,expectedManifest.imageSha256,expectedManifest.imageSizeBytes);
  const closing = (await Promise.all(roots.map(canonicalAncestors))).flat();
  if(JSON.stringify(directories)!==JSON.stringify(closing))throw Error("Account runtime package ancestry changed");
  return Object.freeze({packageId:expectedManifest.packageId,manifest:manifest.snapshot,image:image.snapshot,
    provenance:Object.freeze(provenance),directories:Object.freeze(directories)});
}

export async function assertAccountRuntimePackageUnchanged(previous: VerifiedAccountRuntimePackage): Promise<void> {
  const current = await verifyAccountRuntimePackage();
  if (JSON.stringify(previous) !== JSON.stringify(current)) throw Error("Account package identity changed during session");
}

/** Read-only readiness. Account, dispatch, registry, and production admission remain separate. */
export async function inspectAccountRuntimePackage(): Promise<Readonly<{
  schema: "negi-account-runtime-status/1"; packageId: string; packageVerified: boolean;
  registered: false; executionEnabled: false; accountProvenanceVerified: false; defaultNativeLaunchHold: true; reason: string | null;
}>> {
  let reason: string | null = null;
  try { await verifyAccountRuntimePackage(); } catch { reason = "Account runtime package is unavailable or changed"; }
  return Object.freeze({ schema: "negi-account-runtime-status/1", packageId: expectedManifest.packageId, packageVerified: reason === null,
    registered: false, executionEnabled: false, accountProvenanceVerified: false, defaultNativeLaunchHold: true, reason });
}
