import { createHash } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import type { BigIntStats } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Package identity is owned by this module, never by cwd, an environment variable,
// a manifest-supplied command, or an install/status receipt.
const manifestSha256 = "88370dc9285d8b689b77104cf94cddcdf193e54fe49d8dae6a80a9440bbe3b54";
const expectedManifest = Object.freeze({
  schema: "negi-metadata-runtime-package/1", packageId: "negi-metadata-v8-win-x64",
  platform: "win32", architecture: "x64", executable: "bin/negi-metadata-host.exe",
  imageSha256: "2505ab604f317a853fb43eddc3bf809077262a41bf48753b0ec7cf23b93e8190",
  imageSizeBytes: 275523584, upstreamCommit: "740e5af33c71225640e0c1c1555c514c2c93ab74",
  buildProfile: "dev-small", patchSha256: "aedf29c3a952c3b86477890eb010da010ac4f54209de4ccb1184d54f7f0ea6d9",
  cargoLockSha256: "5b11bc0ebc63fbb19d3337c6df4958d9efa5484fbce037aaafea29056a7f5e9f",
  sourceManifestSha256: "95d65caa9d6acbd4f1ed11bb831ad92b37d0f72b617d007b472b5e115bc7ca23",
  upstreamLicenseSha256: "d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc",
  protocolAbi: "negi-isolated-app-server/2",
  descriptor: "negi-isolated-app-server/2;tools=;metadata=current-selection-v1",
  args: Object.freeze(["--tools", "[]"]), capabilities: Object.freeze(["metadata-readonly"]), modelTurnsEnabled: false,
});

function ownedApplicationRoot(): string {
  const modulePath = fileURLToPath(import.meta.url), normalized = modulePath.replaceAll("\\", "/");
  const suffix = ["/src/server/master/metadataRuntimePackage.ts", "/dist/server/server/master/metadataRuntimePackage.js"]
    .find(value => normalized.endsWith(value));
  if (!suffix) throw Error("Metadata package module layout is not supported");
  return resolve(modulePath.slice(0, -suffix.length));
}
const applicationRoot = ownedApplicationRoot();
const packageRoot = join(applicationRoot, "tools", "negi-metadata-runtime");
const location = Object.freeze({
  applicationRoot, packageRoot, executable: join(packageRoot, "bin", "negi-metadata-host.exe"),
  manifest: join(packageRoot, "manifest.json"), provenance: join(packageRoot, "provenance", "source-manifest.json"),
  license: join(packageRoot, "provenance", "UPSTREAM-LICENSE"),
  fixtureRoot: join(applicationRoot, ".ebi-team", "metadata-fixtures"),
});
/** Paths are diagnostic values. They do not admit a process or grant a result brand. */
export function metadataRuntimeLocation(): typeof location { return location; }

function pathIdentity(path: string): string { return path.replaceAll("\\", "/").toLowerCase(); }
type FileSnapshot = Readonly<{ path: string; identity: string; sha256: string }>;
type DirectorySnapshot = Readonly<{ path: string; identity: string }>;
export type VerifiedMetadataRuntimePackage = Readonly<{
  packageId: string; manifest: FileSnapshot; image: FileSnapshot; provenance: FileSnapshot; license: FileSnapshot;
  directories: readonly DirectorySnapshot[];
}>;
function fileIdentity(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
}
async function canonicalAncestors(path: string): Promise<readonly DirectorySnapshot[]> {
  const result: DirectorySnapshot[] = [];
  for (let current = path, depth = 0; ; depth++) {
    if (depth > 64) throw Error("Metadata package ancestry is too deep");
    const info = await lstat(current, { bigint: true });
    if (!info.isDirectory() || info.isSymbolicLink() || pathIdentity(await realpath(current)) !== pathIdentity(current))
      throw Error("Metadata package directory alias rejected");
    result.push(Object.freeze({ path: current, identity: [info.dev, info.ino, info.mode].join(":") }));
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
  return Object.freeze(result);
}
async function verifiedFile(path: string, sizeLimit: number, sha256: string, exactSize?: number): Promise<{ snapshot: FileSnapshot; bytes?: Buffer }> {
  const before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(sizeLimit) ||
      (exactSize !== undefined && before.size !== BigInt(exactSize)) || pathIdentity(await realpath(path)) !== pathIdentity(path))
    throw Error("Metadata package file identity/size invalid");
  const handle = await open(path, "r");
  try {
    if (fileIdentity(before) !== fileIdentity(await handle.stat({ bigint: true }))) throw Error("Metadata package file changed before read");
    const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024), chunks: Buffer[] = [];
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null); if (!bytesRead) break;
      length += bytesRead; if (length > sizeLimit) throw Error("Metadata package file grew during read");
      hash.update(buffer.subarray(0, bytesRead)); if (sizeLimit <= 16_384) chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    if (fileIdentity(before) !== fileIdentity(after) || fileIdentity(after) !== fileIdentity(named) || BigInt(length) !== after.size ||
        named.isSymbolicLink() || pathIdentity(await realpath(path)) !== pathIdentity(path)) throw Error("Metadata package file changed during read");
    if (hash.digest("hex") !== sha256) throw Error("Metadata package SHA-256 differs");
    return { snapshot: Object.freeze({ path, identity: fileIdentity(after), sha256 }),
      ...(sizeLimit <= 16_384 ? { bytes: Buffer.concat(chunks) } : {}) };
  } finally { await handle.close(); }
}

/** Performs fresh I/O on fixed files. Its ordinary return value is not a capability. */
export async function verifyMetadataRuntimePackage(): Promise<VerifiedMetadataRuntimePackage> {
  if (process.platform !== "win32" || process.arch !== "x64") throw Error("Metadata runtime package requires Windows x64");
  const directories = [
    ...await canonicalAncestors(packageRoot), ...await canonicalAncestors(dirname(location.executable)),
    ...await canonicalAncestors(dirname(location.provenance)),
  ];
  const manifest = await verifiedFile(location.manifest, 16_384, manifestSha256);
  if (JSON.stringify(JSON.parse(manifest.bytes!.toString("utf8"))) !== JSON.stringify(expectedManifest))
    throw Error("Metadata package manifest schema/fields differ");
  const provenance = await verifiedFile(location.provenance, 1024 * 1024, expectedManifest.sourceManifestSha256);
  const license = await verifiedFile(location.license, 1024 * 1024, expectedManifest.upstreamLicenseSha256);
  const image = await verifiedFile(location.executable, expectedManifest.imageSizeBytes, expectedManifest.imageSha256, expectedManifest.imageSizeBytes);
  const closingDirectories = [
    ...await canonicalAncestors(packageRoot), ...await canonicalAncestors(dirname(location.executable)),
    ...await canonicalAncestors(dirname(location.provenance)),
  ];
  if (JSON.stringify(directories) !== JSON.stringify(closingDirectories)) throw Error("Metadata package directory identity changed");
  return Object.freeze({ packageId: expectedManifest.packageId, manifest: manifest.snapshot, image: image.snapshot,
    provenance: provenance.snapshot, license: license.snapshot, directories: Object.freeze(directories) });
}

export async function assertMetadataRuntimePackageUnchanged(previous: VerifiedMetadataRuntimePackage): Promise<void> {
  const current = await verifyMetadataRuntimePackage();
  if (JSON.stringify(previous) !== JSON.stringify(current)) throw Error("Metadata package identity changed during session");
}

/** Read-only readiness. Account, dispatch, registry, and production admission remain separate. */
export async function inspectMetadataRuntimePackage(): Promise<Readonly<{
  schema: "negi-metadata-runtime-status/1"; packageId: string; packageVerified: boolean;
  registered: false; executionEnabled: false; accountProvenanceVerified: false; defaultNativeLaunchHold: true; reason: string | null;
}>> {
  let reason: string | null = null;
  try { await verifyMetadataRuntimePackage(); } catch (error) { reason = error instanceof Error ? error.message : "Package validation failed"; }
  return Object.freeze({ schema: "negi-metadata-runtime-status/1", packageId: expectedManifest.packageId, packageVerified: reason === null,
    registered: false, executionEnabled: false, accountProvenanceVerified: false, defaultNativeLaunchHold: true, reason });
}
