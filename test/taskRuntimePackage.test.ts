import assert from "node:assert/strict";
import { test } from "node:test";
import { copyFile, link, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  TASK_RUNTIME_PROFILE,
  taskRuntimeLocation,
} from "../src/server/master/taskRuntimePackage.ts";

const app = dirname(dirname(fileURLToPath(import.meta.url)));
const sourceModule = join(app, "src", "server", "master", "taskRuntimePackage.ts");
const template = join(app, "tools", "negi-task-runtime", "manifest.template.json");
const nativePackageUnsupported = process.platform !== "win32" || process.arch !== "x64";

async function fixture(options: { provenanceAlias?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), "negi-task-runtime-package-"));
  const module = join(root, "src", "server", "master", "taskRuntimePackage.ts");
  const pkg = join(root, "tools", "negi-task-runtime");
  const provenance = join(pkg, "provenance");
  await mkdir(dirname(module), { recursive: true });
  await mkdir(join(pkg, "bin"), { recursive: true });
  await mkdir(pkg, { recursive: true });
  await copyFile(sourceModule, module);
  await copyFile(template, join(pkg, "manifest.json"));
  if (options.provenanceAlias) {
    const target = join(root, "foreign-provenance");
    await mkdir(target);
    await symlink(target, provenance, process.platform === "win32" ? "junction" : "dir");
  } else {
    await mkdir(provenance);
  }
  const loaded: typeof import("../src/server/master/taskRuntimePackage.ts") =
    await import(`${pathToFileURL(module).href}?fixture=${encodeURIComponent(root)}`);
  return { root, pkg, image: join(pkg, "bin", "negi-task-host.exe"), loaded } as const;
}

test("Task profile uses the owned source layout and fixed /4 argument codec", () => {
  const location = taskRuntimeLocation();
  assert.equal(location.applicationRoot, app);
  assert(location.packageRoot.endsWith(join("tools", "negi-task-runtime")));
  assert.equal(location.executable, join(location.packageRoot, "bin", "negi-task-host.exe"));
  assert(Object.isFrozen(TASK_RUNTIME_PROFILE));
  assert(Object.isFrozen(TASK_RUNTIME_PROFILE.args));
  assert(Object.isFrozen(TASK_RUNTIME_PROFILE.argCodec));
  assert(Object.isFrozen(TASK_RUNTIME_PROFILE.argCodec.fixedFlags));
  assert(Object.isFrozen(TASK_RUNTIME_PROFILE.argCodec.dynamicValues));
  assert.equal(TASK_RUNTIME_PROFILE.abi, "negi-task-app-server/1");
  assert.equal(TASK_RUNTIME_PROFILE.descriptor,
    "negi-task-app-server/1;tools=apply_patch,exec_command,view_image,write_stdin;account=backend-single-get-v1;state=split-home-v1;read=checkout-mxc-deny-v1;image=checkout-noalias-v1;execution=held-admission-v1");
  assert.deepEqual(TASK_RUNTIME_PROFILE.args, ["--runtime-home", "--checkout"]);
  assert.deepEqual(TASK_RUNTIME_PROFILE.argCodec, {
    schema: "negi-task-runtime-argv/1",
    fixedFlags: ["--runtime-home", "--checkout"],
    dynamicValues: ["runtimeHome", "checkout"],
    sourceEnv: "CODEX_HOME",
  });
  assert.equal(TASK_RUNTIME_PROFILE.modelTurnsEnabled, false);
});

test("missing Task package remains held with a generic redacted reason", async () => {
  const f = await fixture();
  const status = await f.loaded.inspectTaskRuntimePackage();
  assert.equal(status.packageVerified, false);
  assert.equal(status.registered, false);
  assert.equal(status.executionEnabled, false);
  assert.equal(status.taskModelTurnsEnabled, false);
  assert.equal(status.accountProvenanceVerified, false);
  assert.equal(status.liveAdmissionConnected, false);
  assert.equal(status.defaultNativeLaunchHold, true);
  assert.equal(status.reason, "Task runtime package is unavailable or changed");
});

test("manifest tampering is rejected before any package payload is considered", { skip: nativePackageUnsupported }, async () => {
  const f = await fixture();
  const path = join(f.pkg, "manifest.json");
  const manifest = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  manifest.modelTurnsEnabled = true;
  await writeFile(path, JSON.stringify(manifest));
  await assert.rejects(f.loaded.verifyTaskRuntimePackage(), /SHA-256/);
});

test("missing image is held before provenance reads", { skip: nativePackageUnsupported }, async () => {
  const f = await fixture();
  await assert.rejects(f.loaded.verifyTaskRuntimePackage(), /identity\/size|ENOENT|requires Windows x64/);
});

test("hardlinked valid package files are rejected independently of size and hash", { skip: nativePackageUnsupported }, async () => {
  const f = await fixture();
  const manifest = join(f.pkg, "manifest.json");
  await link(manifest, join(f.root, "foreign-manifest.json"));
  // These bytes already have the correct size/hash. Without link rejection,
  // verification would proceed and fail at the absent image instead.
  await assert.rejects(f.loaded.verifyTaskRuntimePackage(), /identity\/size/);
});

test("junction or directory aliases are rejected by fresh ancestry checks", { skip: nativePackageUnsupported }, async () => {
  const f = await fixture({ provenanceAlias: true });
  await assert.rejects(f.loaded.verifyTaskRuntimePackage(), /directory alias|requires Windows x64/);
});

test("unchanged assertion performs fresh I/O and fails closed when the image is absent", { skip: nativePackageUnsupported }, async () => {
  const f = await fixture();
  const previous = {
    packageId: TASK_RUNTIME_PROFILE.packageId,
    manifest: { path: join(f.pkg, "manifest.json"), identity: "fixture", sha256: "0".repeat(64) },
    image: { path: f.image, identity: "fixture", sha256: TASK_RUNTIME_PROFILE.imageSha256 },
    provenance: [],
    directories: [],
  } as never;
  await assert.rejects(f.loaded.assertTaskRuntimePackageUnchanged(previous), /identity\/size|ENOENT|requires Windows x64/);
});
