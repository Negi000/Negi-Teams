import assert from "node:assert/strict";
import { test } from "node:test";
import { copyFile, link, mkdir, mkdtemp, readFile, symlink, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  RESIDENT_DIAGNOSTIC_PROFILE,
  residentDiagnosticApplicationRoot,
  residentDiagnosticRuntimeLocation,
} from "../src/server/master/residentDiagnosticRuntimePackage.ts";
import { isResidentMasterDiagnostic } from "../src/server/master/residentMasterDiagnostic.ts";

type ResidentDiagnosticRuntimePackageModule = typeof import("../src/server/master/residentDiagnosticRuntimePackage.ts");
type Manifest = { provenance: Record<string, { path: string }> };

const applicationRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const sourceModule = join(applicationRoot, "src", "server", "master", "residentDiagnosticRuntimePackage.ts");
const sourcePackage = join(applicationRoot, "tools", "negi-resident-diagnostic");
const windows = { skip: process.platform !== "win32" || process.arch !== "x64" };

async function copyPackageMetadata(destination: string): Promise<void> {
  await mkdir(join(destination, "provenance"), { recursive: true });
  const manifestPath = join(sourcePackage, "manifest.json");
  await copyFile(manifestPath, join(destination, "manifest.json"));
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
  for (const row of Object.values(manifest.provenance)) {
    const target = join(destination, row.path);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(sourcePackage, row.path), target);
  }
}

async function fixture(withMetadata = false) {
  const parent = join(tmpdir(), "negi-resident-package-tests");
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, "resident-unit-"));
  const module = join(root, "src", "server", "master", "residentDiagnosticRuntimePackage.ts");
  await mkdir(dirname(module), { recursive: true });
  await mkdir(join(root, "tools"), { recursive: true });
  await copyFile(sourceModule, module);
  const loaded: ResidentDiagnosticRuntimePackageModule = await import(
    `${pathToFileURL(module).href}?fixture=${encodeURIComponent(root)}`
  );
  const location = loaded.residentDiagnosticRuntimeLocation();
  if (withMetadata) await copyPackageMetadata(location.packageRoot);
  return { root, loaded, location } as const;
}

test("resident package application-root calculation is pure for source and dist layouts", () => {
  const sourceUrl = pathToFileURL(sourceModule).href;
  const distUrl = pathToFileURL(join(applicationRoot, "dist", "server", "server", "master", "residentDiagnosticRuntimePackage.js")).href;
  assert.equal(residentDiagnosticApplicationRoot(sourceUrl), applicationRoot);
  assert.equal(residentDiagnosticApplicationRoot(distUrl), applicationRoot);
  assert.throws(
    () => residentDiagnosticApplicationRoot(pathToFileURL(join(applicationRoot, "src", "server", "master", "other.ts")).href),
    /unsupported/i,
  );
});

test("resident package profile is frozen and contains no machine paths", () => {
  const location = residentDiagnosticRuntimeLocation();
  assert.equal(location.applicationRoot, applicationRoot);
  assert.equal(location.packageRoot, join(applicationRoot, "tools", "negi-resident-diagnostic"));
  assert.equal(location.manifest, join(location.packageRoot, "manifest.json"));
  assert.equal(location.provenanceRoot, join(location.packageRoot, "provenance"));
  assert(Object.isFrozen(location));
  assert(Object.isFrozen(RESIDENT_DIAGNOSTIC_PROFILE));
  assert(Object.isFrozen(RESIDENT_DIAGNOSTIC_PROFILE.args));
  assert.equal(RESIDENT_DIAGNOSTIC_PROFILE.profileId, "negi-resident-local-diagnostic-v55");
  assert.equal(RESIDENT_DIAGNOSTIC_PROFILE.abi, "negi-resident-master-app-server/2");
  assert.deepEqual(RESIDENT_DIAGNOSTIC_PROFILE.args, ["--stdio"]);
  assert.equal(RESIDENT_DIAGNOSTIC_PROFILE.imageSha256, "1f92a60c82d0d350dca8c4ea07f259f55550bfd9f99d58d58ea6496d4d1ff464");
  assert.equal(RESIDENT_DIAGNOSTIC_PROFILE.imageSizeBytes, 275288576);
  assert.equal(RESIDENT_DIAGNOSTIC_PROFILE.inventorySha256, "183700b599b28d5d382f05ffeda8857abd4766cca1496cea2056c87cc2cec871");
  assert.equal(Object.prototype.hasOwnProperty.call(RESIDENT_DIAGNOSTIC_PROFILE, "executable"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(RESIDENT_DIAGNOSTIC_PROFILE, "inventory"), false);
  assert(!/[A-Za-z]:[\\/]/.test(JSON.stringify(RESIDENT_DIAGNOSTIC_PROFILE)));
});

test("missing resident package stays held and cannot mint a diagnostic result", windows, async () => {
  const f = await fixture();
  assert.equal(f.loaded.residentDiagnosticRuntimeLocation().applicationRoot, f.root);
  const status = await f.loaded.inspectResidentDiagnosticRuntimePackage();
  assert.equal(status.schema, "negi-resident-diagnostic-package-status/1");
  assert.equal(status.packageId, "negi-resident-diagnostic-v53-win-x64");
  assert.equal(status.packageVerified, false);
  assert.equal(status.registered, false);
  assert.equal(status.executionEnabled, false);
  assert.equal(status.modelTurnsEnabled, false);
  assert.equal(status.runtimeInstalled, false);
  assert.equal(status.accountProvenanceVerified, false);
  assert.equal(status.defaultNativeLaunchHold, true);
  assert(status.reason);
  assert(Object.isFrozen(status));
  assert.equal(isResidentMasterDiagnostic(status), false);
  assert.equal(isResidentMasterDiagnostic(structuredClone(status)), false);
});

test("manifest schema and an alternate D payload root reject before payload inspection", windows, async () => {
  for (const [label, from, to] of [
    ["deployment", '"candidate"', '"candidatz"'],
    ["payload root", "resident-stdio-native-output-v53-20261017-a1", "resident-stdio-native-output-v53-20261017-z1"],
  ] as const) {
    const f = await fixture(true);
    const manifest = await readFile(f.location.manifest, "utf8");
    assert.equal(manifest.length, manifest.replace(from, to).length, label);
    await writeFile(f.location.manifest, manifest.replace(from, to));
    await assert.rejects(f.loaded.verifyResidentDiagnosticRuntimePackage(), /SHA-256 differs|manifest contract differs/i, label);
  }
});

test("resident provenance mutation and missing license fail before payload inspection", windows, async () => {
  const changed = await fixture(true);
  const inventory = join(changed.location.provenanceRoot, "compiled-output-inventory-v53.json");
  const bytes = Buffer.from(await readFile(inventory));
  bytes[0] ^= 0xff;
  await writeFile(inventory, bytes);
  await assert.rejects(changed.loaded.verifyResidentDiagnosticRuntimePackage(), /SHA-256 differs/i);

  const missing = await fixture(true);
  await unlink(join(missing.location.provenanceRoot, "UPSTREAM-LICENSE"));
  await assert.rejects(missing.loaded.verifyResidentDiagnosticRuntimePackage(), /ENOENT/i);
});

test("hardlinked resident manifest and provenance files are rejected", windows, async () => {
  for (const [name, relative] of [
    ["manifest", "manifest.json"],
    ["inventory", join("provenance", "compiled-output-inventory-v53.json")],
  ] as const) {
    const f = await fixture(true);
    await link(join(f.location.packageRoot, relative), join(f.root, `foreign-${name}`));
    await assert.rejects(f.loaded.verifyResidentDiagnosticRuntimePackage(), /identity\/size invalid/i, name);
  }
});

test("resident package junction ancestry is rejected before payload inspection", windows, async () => {
  const f = await fixture();
  const foreignPackage = join(f.root, "foreign-resident-package");
  await copyPackageMetadata(foreignPackage);
  await symlink(foreignPackage, f.location.packageRoot, "junction");
  await assert.rejects(f.loaded.verifyResidentDiagnosticRuntimePackage(), /directory alias rejected/i);
});

test("resident verifier rejects caller-supplied options before any I/O", windows, async () => {
  const f = await fixture();
  const verify = f.loaded.verifyResidentDiagnosticRuntimePackage as unknown as (options: unknown) => Promise<unknown>;
  await assert.rejects(verify({ payloadRoot: "D:\\foreign" }), /options are unsupported/i);
});

test("resident unchanged assertion re-verifies the package instead of trusting a caller snapshot", windows, async () => {
  const f = await fixture();
  await assert.rejects(
    f.loaded.assertResidentDiagnosticRuntimePackageUnchanged({} as never),
    /ENOENT|identity\/size invalid/i,
  );
});
