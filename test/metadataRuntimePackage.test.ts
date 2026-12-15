import assert from "node:assert/strict";
import { test } from "node:test";
import { copyFile, link, mkdir, mkdtemp, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { metadataRuntimeLocation } from "../src/server/master/metadataRuntimePackage.ts";
import { isAttestedMetadataCandidateInspection } from "../src/server/master/appServerProcess.ts";

const applicationRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const sourceRoot = join(applicationRoot, "tools", "negi-metadata-runtime");
const windows = { skip: process.platform !== "win32" || process.arch !== "x64" };
async function fixture() {
  const parent = join(applicationRoot, ".ebi-team", "metadata-package-tests"); await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, "unit-")), module = join(root, "src", "server", "master", "metadataRuntimePackage.ts");
  const packageRoot = join(root, "tools", "negi-metadata-runtime");
  await mkdir(dirname(module), { recursive: true }); await mkdir(join(packageRoot, "bin"), { recursive: true });
  await mkdir(join(packageRoot, "provenance"));
  await copyFile(join(applicationRoot, "src", "server", "master", "metadataRuntimePackage.ts"), module);
  await copyFile(join(sourceRoot, "manifest.json"), join(packageRoot, "manifest.json"));
  await copyFile(join(sourceRoot, "provenance", "source-manifest.json"), join(packageRoot, "provenance", "source-manifest.json"));
  await copyFile(join(sourceRoot, "provenance", "UPSTREAM-LICENSE"), join(packageRoot, "provenance", "UPSTREAM-LICENSE"));
  const loaded: typeof import("../src/server/master/metadataRuntimePackage.ts") = await import(pathToFileURL(module).href);
  return { root, packageRoot, loaded, image: join(packageRoot, "bin", "negi-metadata-host.exe") };
}

test("metadata package and fixture roots belong to the loaded source module", () => {
  const location = metadataRuntimeLocation();
  assert.equal(location.applicationRoot, applicationRoot); assert(Object.isFrozen(location));
  assert.equal(location.packageRoot, sourceRoot);
  assert.equal(location.fixtureRoot, join(applicationRoot, ".ebi-team", "metadata-fixtures"));
  assert(!location.executable.includes(".qa-temp"));
});

test("missing payload reports a held diagnostic and cannot mint a session result", windows, async () => {
  const { loaded, root } = await fixture();
  assert.equal(loaded.metadataRuntimeLocation().applicationRoot, root);
  const status = await loaded.inspectMetadataRuntimePackage();
  assert.equal(status.packageVerified, false); assert.equal(status.registered, false); assert.equal(status.executionEnabled, false);
  assert.equal(status.accountProvenanceVerified, false); assert.equal(status.defaultNativeLaunchHold, true); assert(status.reason);
  assert(Object.isFrozen(status)); assert(!isAttestedMetadataCandidateInspection(status));
  assert(!isAttestedMetadataCandidateInspection(structuredClone(status)));
});

test("manifest bytes with an added field reject before payload inspection", windows, async () => {
  const { loaded, packageRoot } = await fixture(), manifest = join(packageRoot, "manifest.json");
  const parsed = JSON.parse(await readFile(manifest, "utf8")); parsed.registered = true;
  await writeFile(manifest, JSON.stringify(parsed));
  await assert.rejects(loaded.verifyMetadataRuntimePackage(), /SHA-256/);
});

test("short payload and a hardlinked payload reject on identity before hashing", windows, async () => {
  const short = await fixture(); await writeFile(short.image, "partial installation");
  await assert.rejects(short.loaded.verifyMetadataRuntimePackage(), /identity\/size/);
  const hard = await fixture(), source = join(hard.root, "foreign-image.exe");
  await writeFile(source, "untrusted"); await link(source, hard.image);
  await assert.rejects(hard.loaded.verifyMetadataRuntimePackage(), /identity\/size/);
});

test("missing or altered upstream license invalidates package readiness", windows, async () => {
  const { loaded, packageRoot } = await fixture(), license = join(packageRoot, "provenance", "UPSTREAM-LICENSE");
  await rename(license, join(packageRoot, "provenance", "preserved-license.txt"));
  await assert.rejects(loaded.verifyMetadataRuntimePackage(), { code: "ENOENT" });
  await writeFile(license, "altered license");
  await assert.rejects(loaded.verifyMetadataRuntimePackage(), /SHA-256/);
});

test("junction package ancestry and hardlinked manifest reject", windows, async () => {
  const aliased = await fixture();
  // A new module-owned app can contain an alias, but verification must reject it.
  const shadow = join(aliased.root, "shadow"); await mkdir(join(shadow, "src", "server", "master"), { recursive: true });
  await mkdir(join(shadow, "tools"));
  await copyFile(join(applicationRoot, "src", "server", "master", "metadataRuntimePackage.ts"), join(shadow, "src", "server", "master", "metadataRuntimePackage.ts"));
  await symlink(aliased.packageRoot, join(shadow, "tools", "negi-metadata-runtime"), "junction");
  const loaded = await import(pathToFileURL(join(shadow, "src", "server", "master", "metadataRuntimePackage.ts")).href);
  await assert.rejects(loaded.verifyMetadataRuntimePackage(), /alias rejected/);
  const linked = await fixture(), extraManifest = join(linked.packageRoot, "bin", "negi-metadata-host.exe");
  // Hardlinking a manifest is equally disallowed without relying on symlink privileges.
  await link(join(linked.packageRoot, "manifest.json"), extraManifest);
  await assert.rejects(linked.loaded.verifyMetadataRuntimePackage(), /identity\/size/);
});
