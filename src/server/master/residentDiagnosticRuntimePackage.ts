// Code-owned metadata on the application drive; fixed native payload stays on D.
// Package snapshots are diagnostics, never process leases or provider admission.
import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { dirname, join, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";

const manifestSha256 = "fc6bd9ca9cb3606dcaaf117d617e8dbd41002724086afe6d46e5b308b257c84b";
const packageId = "negi-resident-diagnostic-v53-win-x64";
export const RESIDENT_DIAGNOSTIC_PROFILE = Object.freeze({
  profileId: "negi-resident-local-diagnostic-v55",
  imageSha256: "1f92a60c82d0d350dca8c4ea07f259f55550bfd9f99d58d58ea6496d4d1ff464", imageSizeBytes: 275288576,
  abi: "negi-resident-master-app-server/2",
  descriptor: "negi-resident-master-app-server/2;tools=negi_dispatch_task,negi_list_projects,negi_list_task_results,negi_list_tasks,negi_propose_resolution_task,negi_propose_task,negi_propose_task_decomposition,negi_read_integration_sources,negi_read_project,negi_read_task,negi_read_task_feedback,negi_read_task_result;rpc=initialize,config/read;credentials=disabled;execution=held",
  args: Object.freeze(["--stdio"]), inventorySha256: "183700b599b28d5d382f05ffeda8857abd4766cca1496cea2056c87cc2cec871",
});
export function requireResidentDiagnostic(value: unknown, message: string): asserts value { if (!value) throw Error(message); }
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value: object) => Object.keys(value).sort().join(",");
const pathIdentity = (path: string) => path.replaceAll("\\", "/").toLowerCase();
const fileIdentity = (s: BigIntStats) => [s.dev, s.ino, s.mode, s.nlink, s.size, s.mtimeNs, s.ctimeNs].join(":");

/** Pure layout calculation; the returned string grants no filesystem authority. */
export function residentDiagnosticApplicationRoot(moduleUrl: string): string {
  const path = fileURLToPath(moduleUrl), normalized = path.replaceAll("\\", "/");
  const suffix = ["/src/server/master/residentDiagnosticRuntimePackage.ts", "/dist/server/server/master/residentDiagnosticRuntimePackage.js"]
    .find(value => normalized.endsWith(value));
  requireResidentDiagnostic(suffix, "Resident package module layout is unsupported"); return resolve(path.slice(0, -suffix.length));
}
const applicationRoot = residentDiagnosticApplicationRoot(import.meta.url), packageRoot = join(applicationRoot, "tools", "negi-resident-diagnostic");
const location = Object.freeze({ applicationRoot, packageRoot, manifest: join(packageRoot, "manifest.json"), provenanceRoot: join(packageRoot, "provenance") });
export function residentDiagnosticRuntimeLocation(): typeof location { return location; }

type FileSnapshot = Readonly<{ path: string; identity: string; sha256: string }>;
type PackageProfile = Readonly<typeof RESIDENT_DIAGNOSTIC_PROFILE & { executable: string; inventory: string; identityBridge: string }>;
export type VerifiedResidentDiagnosticRuntimePackage = Readonly<{
  packageId: string; profile: PackageProfile; fixtureRoot: string; image: FileSnapshot;
  files: readonly FileSnapshot[]; directories: readonly string[];
}>;
export async function residentDiagnosticAncestors(path: string): Promise<readonly string[]> {
  const rows: string[] = [];
  for (let current = path, depth = 0; ; depth++) {
    requireResidentDiagnostic(depth < 64, "Resident package ancestry too deep");
    const stat = await lstat(current, { bigint: true });
    requireResidentDiagnostic(stat.isDirectory() && !stat.isSymbolicLink() && pathIdentity(await realpath(current)) === pathIdentity(current), "Resident package directory alias rejected");
    rows.push([current, stat.dev, stat.ino, stat.mode].join(":"));
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
  return Object.freeze(rows);
}

/** The bridge records both Windows API representations on one directory handle.
 * A pure match cannot mint a process result and is always given the pinned root. */
export function residentExportIdentityMatches(stat: { dev: bigint; ino: bigint }, bridge: unknown, expectedRoot: string): boolean {
  if (!object(bridge) || keys(bridge) !== "bothWindowsApisObservedOnSameDirectoryHandle,fileId128Hex,fileId64,pythonVolumeSerial64,root,schema,sourceCompiledInventorySha256,windowsVolumeSerial32" ||
      bridge.schema !== "negi-windows-portable-file-identity/1" || bridge.root !== expectedRoot ||
      bridge.sourceCompiledInventorySha256 !== RESIDENT_DIAGNOSTIC_PROFILE.inventorySha256 || bridge.bothWindowsApisObservedOnSameDirectoryHandle !== true) return false;
  const decimal = (value: unknown): value is string => typeof value === "string" && /^(?:0|[1-9][0-9]{0,19})$/.test(value);
  if (!decimal(bridge.pythonVolumeSerial64) || !decimal(bridge.windowsVolumeSerial32) || !decimal(bridge.fileId64) ||
      typeof bridge.fileId128Hex !== "string" || !/^[a-f0-9]{32}$/.test(bridge.fileId128Hex)) return false;
  const volume64 = BigInt(bridge.pythonVolumeSerial64), volume32 = BigInt(bridge.windowsVolumeSerial32), id = BigInt(bridge.fileId64);
  return volume64 > 0n && volume64 < 2n ** 64n && volume32 < 2n ** 32n && id > 0n && id < 2n ** 64n &&
    BigInt("0x" + Buffer.from(bridge.fileId128Hex, "hex").reverse().toString("hex")) === id && stat.dev === volume32 && stat.ino === id;
}

async function verifiedFile(path: string, expectedSha256: string, exactSize: number, capture = false): Promise<{ snapshot: FileSnapshot; bytes: Buffer }> {
  requireResidentDiagnostic(Number.isSafeInteger(exactSize) && exactSize >= 0 && exactSize <= 512 * 1024 * 1024 && (!capture || exactSize <= 32768), "Resident package file bound invalid");
  const before = await lstat(path, { bigint: true });
  requireResidentDiagnostic(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size === BigInt(exactSize) &&
    pathIdentity(await realpath(path)) === pathIdentity(path), "Resident package file identity/size invalid");
  const handle = await open(path, "r");
  try {
    requireResidentDiagnostic(fileIdentity(before) === fileIdentity(await handle.stat({ bigint: true })), "Resident package file replaced before read");
    const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024), chunks: Buffer[] = []; let size = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null); if (!bytesRead) break;
      size += bytesRead; requireResidentDiagnostic(size <= exactSize, "Resident package file grew during read");
      hash.update(buffer.subarray(0, bytesRead)); if (capture) chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    requireResidentDiagnostic(size === exactSize && fileIdentity(before) === fileIdentity(after) && fileIdentity(after) === fileIdentity(named) &&
      !named.isSymbolicLink() && pathIdentity(await realpath(path)) === pathIdentity(path), "Resident package file changed during read");
    requireResidentDiagnostic(hash.digest("hex") === expectedSha256, "Resident package SHA-256 differs");
    return { snapshot: Object.freeze({ path, identity: fileIdentity(after), sha256: expectedSha256 }), bytes: Buffer.concat(chunks) };
  } finally { await handle.close(); }
}

const provenanceNames = Object.freeze({ inventory: "compiled-output-inventory-v53.json", identityBridge: "portable-root-identity.json",
  sourceManifest: "source-manifest.json", license: "UPSTREAM-LICENSE", compileAcceptance: "compile-acceptance-v53.json", nativeAcceptance: "native-synthetic-acceptance-v53.json" });
type ProvenanceKey = keyof typeof provenanceNames;
type ProvenanceRow = { path: string; size: number; sha256: string };

/** Fresh fixed-file verification only. Neither caller inputs nor status receipts
 * select a payload, admit a provider, or substitute for actual root attestation. */
export async function verifyResidentDiagnosticRuntimePackage(): Promise<VerifiedResidentDiagnosticRuntimePackage> {
  requireResidentDiagnostic(arguments.length === 0, "Resident package options are unsupported");
  requireResidentDiagnostic(process.platform === "win32" && process.arch === "x64", "Resident diagnostic package requires Windows x64");
  const directories = [...await residentDiagnosticAncestors(packageRoot), ...await residentDiagnosticAncestors(location.provenanceRoot)];
  const manifest = await verifiedFile(location.manifest, manifestSha256, 2366, true), value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(manifest.bytes));
  requireResidentDiagnostic(object(value) && keys(value) === "abi,accountProvenanceVerified,architecture,args,deployment,descriptor,executable,executionEnabled,fixtureRoot,imageSha256,imageSizeBytes,modelTurnsEnabled,packageId,payloadRoot,platform,provenance,registered,runtimeInstalled,schema" &&
    value.schema === "negi-resident-diagnostic-package/1" && value.packageId === packageId && value.deployment === "candidate" && value.platform === "win32" && value.architecture === "x64" &&
    value.imageSha256 === RESIDENT_DIAGNOSTIC_PROFILE.imageSha256 && value.imageSizeBytes === RESIDENT_DIAGNOSTIC_PROFILE.imageSizeBytes && value.abi === RESIDENT_DIAGNOSTIC_PROFILE.abi &&
    value.descriptor === RESIDENT_DIAGNOSTIC_PROFILE.descriptor && JSON.stringify(value.args) === JSON.stringify(RESIDENT_DIAGNOSTIC_PROFILE.args) &&
    ["registered", "executionEnabled", "modelTurnsEnabled", "runtimeInstalled", "accountProvenanceVerified"].every(key => value[key] === false), "Resident package manifest contract differs");
  requireResidentDiagnostic(typeof value.payloadRoot === "string" && typeof value.fixtureRoot === "string" &&
    [value.payloadRoot, value.fixtureRoot].every(path => /^D:\\/.test(path) && win32.isAbsolute(path) && win32.normalize(path) === path) &&
    value.payloadRoot !== value.fixtureRoot && !pathIdentity(value.fixtureRoot).startsWith(pathIdentity(value.payloadRoot) + "/") &&
    !pathIdentity(value.payloadRoot).startsWith(pathIdentity(value.fixtureRoot) + "/") && value.executable === "negi-resident-master-app-server-v53.exe", "Resident external payload/fixture location invalid");
  requireResidentDiagnostic(object(value.provenance) && keys(value.provenance) === Object.keys(provenanceNames).sort().join(","), "Resident provenance fields differ");
  const provenance = value.provenance as Record<ProvenanceKey, ProvenanceRow>, files: FileSnapshot[] = [manifest.snapshot], captured = new Map<ProvenanceKey, Buffer>();
  for (const key of Object.keys(provenanceNames) as ProvenanceKey[]) {
    const row = provenance[key];
    requireResidentDiagnostic(object(row) && keys(row) === "path,sha256,size" && row.path === "provenance/" + provenanceNames[key] && typeof row.sha256 === "string" && /^[a-f0-9]{64}$/.test(row.sha256) &&
      Number.isSafeInteger(row.size) && row.size >= 0 && row.size <= 4 * 1024 * 1024, "Resident provenance file contract invalid");
    const verified = await verifiedFile(join(packageRoot, row.path), row.sha256, row.size, key === "inventory" || key === "identityBridge");
    files.push(verified.snapshot); if (key === "inventory" || key === "identityBridge") captured.set(key, verified.bytes);
  }
  requireResidentDiagnostic(provenance.inventory.sha256 === RESIDENT_DIAGNOSTIC_PROFILE.inventorySha256, "Resident original inventory differs");
  const inventory: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(captured.get("inventory")!)), bridge: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(captured.get("identityBridge")!));
  directories.push(...await residentDiagnosticAncestors(value.payloadRoot), ...await residentDiagnosticAncestors(dirname(value.fixtureRoot)));
  requireResidentDiagnostic(object(inventory) && inventory.schema === "negi-v53-compiled-output-inventory/1" && inventory.root === value.payloadRoot &&
    Array.isArray(inventory.files) && inventory.files.length === 23 && residentExportIdentityMatches(await lstat(value.payloadRoot, { bigint: true }), bridge, value.payloadRoot), "Resident actual payload root/inventory differs");
  const rows = inventory.files as ProvenanceRow[];
  requireResidentDiagnostic(rows.every(row => object(row) && keys(row) === "path,sha256,size" && typeof row.path === "string" && /^[A-Za-z0-9_.-]+$/.test(row.path) &&
    !/\.(?:dll|local|manifest|pyd|ocx|drv)$/i.test(row.path) && typeof row.sha256 === "string" && /^[a-f0-9]{64}$/.test(row.sha256) && Number.isSafeInteger(row.size) && row.size >= 0) &&
    new Set(rows.map(row => row.path.toLowerCase())).size === 23, "Resident payload namespace contract invalid");
  const names = rows.map(row => row.path).sort(), entries = await readdir(value.payloadRoot, { withFileTypes: true });
  requireResidentDiagnostic(entries.every(entry => entry.isFile() && !entry.isSymbolicLink()) && JSON.stringify(entries.map(entry => entry.name).sort()) === JSON.stringify(names), "Resident payload namespace differs");
  let image: FileSnapshot | null = null;
  for (const row of rows) {
    const verified = await verifiedFile(join(value.payloadRoot, row.path), row.sha256, row.size); files.push(verified.snapshot);
    if (row.path === value.executable) {
      requireResidentDiagnostic(row.sha256 === RESIDENT_DIAGNOSTIC_PROFILE.imageSha256 && row.size === RESIDENT_DIAGNOSTIC_PROFILE.imageSizeBytes, "Resident image contract differs"); image = verified.snapshot;
    }
  }
  requireResidentDiagnostic(image, "Resident executable is absent from inventory");
  const closing = [...await residentDiagnosticAncestors(packageRoot), ...await residentDiagnosticAncestors(location.provenanceRoot),
    ...await residentDiagnosticAncestors(value.payloadRoot), ...await residentDiagnosticAncestors(dirname(value.fixtureRoot))];
  requireResidentDiagnostic(JSON.stringify(directories) === JSON.stringify(closing), "Resident package directory identity changed");
  return Object.freeze({ packageId, profile: Object.freeze({ ...RESIDENT_DIAGNOSTIC_PROFILE, executable: image.path, inventory: join(packageRoot, provenance.inventory.path), identityBridge: join(packageRoot, provenance.identityBridge.path) }),
    fixtureRoot: value.fixtureRoot, image, files: Object.freeze(files), directories: Object.freeze(directories) });
}
export async function assertResidentDiagnosticRuntimePackageUnchanged(previous: VerifiedResidentDiagnosticRuntimePackage): Promise<void> {
  requireResidentDiagnostic(JSON.stringify(previous) === JSON.stringify(await verifyResidentDiagnosticRuntimePackage()), "Resident package changed during session");
}
export async function inspectResidentDiagnosticRuntimePackage(): Promise<Readonly<{
  schema: "negi-resident-diagnostic-package-status/1"; packageId: string; packageVerified: boolean; registered: false; executionEnabled: false;
  modelTurnsEnabled: false; runtimeInstalled: false; accountProvenanceVerified: false; defaultNativeLaunchHold: true; reason: string | null;
}>> {
  let reason: string | null = null;
  try { await verifyResidentDiagnosticRuntimePackage(); } catch (error) { reason = error instanceof Error ? error.message : "Resident package validation failed"; }
  return Object.freeze({ schema: "negi-resident-diagnostic-package-status/1", packageId, packageVerified: reason === null,
    registered: false, executionEnabled: false, modelTurnsEnabled: false, runtimeInstalled: false, accountProvenanceVerified: false, defaultNativeLaunchHold: true, reason });
}
