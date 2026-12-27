import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { applyCoreLaunchProfile, readCoreLaunchProfile } from "../src/server/coreLaunchProfile.ts";

test("a launch profile reuses existing data without reading or changing credentials", async () => {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-launch-profile-"));
  assert.equal(dirname(root), parent);
  const stateRoot = join(root, "Core state"), setupRoot = join(root, "Task setup"), codexConnectionRoot = join(root, "Codex connection");
  const path = join(root, "launch.json");
  try {
    await Promise.all([stateRoot, setupRoot, codexConnectionRoot].map(path => mkdir(path)));
    const files = [join(stateRoot, ".env"), join(setupRoot, "notes.txt"), join(codexConnectionRoot, "credentials.placeholder")];
    for (const file of files) await writeFile(file, "synthetic existing bytes\n");
    const source = { schema: "negi-core-launch/1", stateRoot, setupRoot, codexConnectionRoot, storageMode: "indexed", versionedTasks: "saved-setup/1" };
    await writeFile(path, JSON.stringify(source));
    const profile = readCoreLaunchProfile(path), env = { EBI_AUTH_TOKEN: "unchanged-test-token", EBI_PORT: "8788" };
    assert.equal(Object.isFrozen(profile), true);
    assert.deepEqual(profile, source);
    applyCoreLaunchProfile(profile, env);
    assert.deepEqual(env, { EBI_AUTH_TOKEN: "unchanged-test-token", EBI_PORT: "8788", NEGI_SETUP_ROOT: setupRoot,
      NEGI_CODEX_CONNECTION_ROOT: codexConnectionRoot, NEGI_STORAGE_MODE: "indexed", NEGI_VERSIONED_TASKS: "saved-setup/1" });
    applyCoreLaunchProfile(profile, env); // matching inherited choices remain valid
    for (const file of files) assert.equal(await readFile(file, "utf8"), "synthetic existing bytes\n");
    assert.equal(await readFile(path, "utf8"), JSON.stringify(source));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("profile conflicts stop atomically and unspecified launch settings retain priority", () => {
  const path = process.cwd(), profile = { schema: "negi-core-launch/1", stateRoot: path, setupRoot: join(path, "setup"),
    storageMode: "indexed", versionedTasks: "saved-setup/1" } as const;
  for (const conflict of [{ NEGI_STORAGE_MODE: "legacy" }, { NEGI_VERSIONED_TASKS: "unexpected" }, { NEGI_SETUP_ROOT: path }]) {
    const env = { EBI_AUTH_TOKEN: "unchanged-test-token", ...conflict }, before = { ...env };
    assert.throws(() => applyCoreLaunchProfile(profile, env), /conflicts with NEGI_/);
    assert.deepEqual(env, before);
  }
  const env = { NEGI_STORAGE_MODE: "legacy", NEGI_CODEX_CONNECTION_ROOT: join(path, "existing-connection") };
  applyCoreLaunchProfile({ schema: "negi-core-launch/1", stateRoot: path, setupRoot: join(path, "setup") }, env);
  assert.equal(env.NEGI_STORAGE_MODE, "legacy");
  assert.equal(env.NEGI_CODEX_CONNECTION_ROOT, join(path, "existing-connection"));
});

test("File Bridge launch choices reuse separate existing folders and reject inherited conflicts atomically", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "negi-launch-bridge-"));
  const [stateRoot, setupRoot, codexConnectionRoot, fileBridgeRoot, fileBridgeSourceRoot] =
    ["core", "setup", "connection", "packages", "inbox"].map(name => join(root, name));
  const path = join(root, "launch.json");
  try {
    await Promise.all([stateRoot, setupRoot, codexConnectionRoot, fileBridgeRoot, fileBridgeSourceRoot].map(p => mkdir(p)));
    const source = { schema: "negi-core-launch/1", stateRoot, setupRoot, codexConnectionRoot, fileBridgeRoot, fileBridgeSourceRoot };
    const text = JSON.stringify(source); await writeFile(path, text);
    const profile = readCoreLaunchProfile(path), env: NodeJS.ProcessEnv = { EBI_AUTH_TOKEN: "synthetic-token" };
    assert.deepEqual(profile, source); applyCoreLaunchProfile(profile, env);
    assert.equal(env.NEGI_FILE_BRIDGE_ROOT, fileBridgeRoot); assert.equal(env.NEGI_FILE_BRIDGE_SOURCE_ROOT, fileBridgeSourceRoot);
    applyCoreLaunchProfile(profile, env); assert.equal(env.EBI_AUTH_TOKEN, "synthetic-token");
    for (const name of ["NEGI_FILE_BRIDGE_ROOT", "NEGI_FILE_BRIDGE_SOURCE_ROOT"]) {
      const conflict = { EBI_AUTH_TOKEN: "synthetic-token", [name]: setupRoot }, before = { ...conflict };
      assert.throws(() => applyCoreLaunchProfile(profile, conflict), /conflicts with NEGI_FILE_BRIDGE/);
      assert.deepEqual(conflict, before);
    }
    const { fileBridgeSourceRoot: _input, ...readOnly } = source; await writeFile(path, JSON.stringify(readOnly));
    const browseEnv: NodeJS.ProcessEnv = {}; applyCoreLaunchProfile(readCoreLaunchProfile(path), browseEnv);
    assert.equal(browseEnv.NEGI_FILE_BRIDGE_ROOT, fileBridgeRoot); assert.equal(browseEnv.NEGI_FILE_BRIDGE_SOURCE_ROOT, undefined);
    await writeFile(path, text); assert.equal(await readFile(path, "utf8"), text);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("invalid profiles cannot create storage or select aliases and secret fields", async t => {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-launch-invalid-"));
  assert.equal(dirname(root), parent);
  const stateRoot = join(root, "state"), setupRoot = join(root, "setup"), path = join(root, "launch.json");
  try {
    await mkdir(stateRoot); await mkdir(setupRoot);
    const bridge = join(root, "bridge"), inbox = join(root, "inbox"), connection = join(root, "connection");
    await Promise.all([bridge, inbox, connection].map(path => mkdir(path))); await mkdir(join(bridge, "nested"));
    const base = { schema: "negi-core-launch/1", stateRoot, setupRoot };
    for (const [name, value] of Object.entries({
      "unknown schema": { ...base, schema: "other" }, "secret field": { ...base, EBI_AUTH_TOKEN: "never-accepted" },
      "relative root": { ...base, stateRoot: "relative" }, "missing directory": { ...base, setupRoot: join(root, "absent") },
      "same data directories": { ...base, setupRoot: stateRoot }, "connection overlaps state": { ...base, codexConnectionRoot: stateRoot },
      "connection contains setup": { ...base, codexConnectionRoot: root }, "invalid storage": { ...base, storageMode: "automatic" },
      "invalid activation": { ...base, versionedTasks: true }, "not an object": [base],
      "bridge input without packages": { ...base, fileBridgeSourceRoot: inbox },
      "missing bridge folder": { ...base, fileBridgeRoot: join(root, "missing-bridge") },
      "bridge overlaps Core": { ...base, fileBridgeRoot: stateRoot },
      "bridge input overlaps setup": { ...base, fileBridgeRoot: bridge, fileBridgeSourceRoot: setupRoot },
      "bridge overlaps connection": { ...base, codexConnectionRoot: connection, fileBridgeRoot: connection },
      "bridge contains protected data": { ...base, fileBridgeRoot: root },
      "bridge input equals packages": { ...base, fileBridgeRoot: bridge, fileBridgeSourceRoot: bridge },
      "bridge input nested in packages": { ...base, fileBridgeRoot: bridge, fileBridgeSourceRoot: join(bridge, "nested") },
      "bridge packages nested in input": { ...base, fileBridgeRoot: join(bridge, "nested"), fileBridgeSourceRoot: bridge },
      "bridge at volume root": { ...base, fileBridgeRoot: dirname(root).slice(0, process.platform === "win32" ? 3 : 1) },
    })) await t.test(name, async () => {
      await writeFile(path, JSON.stringify(value));
      assert.throws(() => readCoreLaunchProfile(path));
    });
    await assert.rejects(readFile(join(root, "absent")), { code: "ENOENT" });
    await t.test("bounded and redacted parsing", async () => {
      await writeFile(path, "sensitive-placeholder");
      assert.throws(() => readCoreLaunchProfile(path), error => error instanceof Error && error.message === "Core launch profile JSON is invalid.");
      await writeFile(path, " ".repeat(16_385));
      assert.throws(() => readCoreLaunchProfile(path), /bounded local file/);
    });
    await t.test("directory alias", async () => {
      const alias = join(root, "alias");
      await symlink(setupRoot, alias, process.platform === "win32" ? "junction" : "dir");
      await writeFile(path, JSON.stringify({ ...base, setupRoot: alias }));
      assert.throws(() => readCoreLaunchProfile(path), /canonical directories/);
      await writeFile(path, JSON.stringify({ ...base, fileBridgeRoot: alias }));
      assert.throws(() => readCoreLaunchProfile(path), /canonical directories/);
    });
    await t.test("hardlinked profile", async () => {
      await writeFile(path, JSON.stringify(base));
      await link(path, join(root, "launch-copy.json"));
      assert.throws(() => readCoreLaunchProfile(path), /bounded local file/);
    });
  } finally { await rm(root, { recursive: true, force: true }); }
});
test("explicit launch phases reuse data without editing the saved profile or authentication", () => {
  const stateRoot = process.cwd(), profile = Object.freeze({ schema: "negi-core-launch/1", stateRoot,
    setupRoot: join(stateRoot, "setup"), codexConnectionRoot: join(stateRoot, "codex"), storageMode: "legacy" } as const);
  for (const phase of ["storage-maintenance", "task3"] as const) {
    const env = { EBI_AUTH_TOKEN: "unchanged-test-token", EBI_PORT: "8787" };
    applyCoreLaunchProfile(profile, env, phase);
    assert.deepEqual(env, { EBI_AUTH_TOKEN: "unchanged-test-token", EBI_PORT: "8787", NEGI_SETUP_ROOT: profile.setupRoot,
      NEGI_CODEX_CONNECTION_ROOT: profile.codexConnectionRoot, NEGI_STORAGE_MODE: "indexed", NEGI_VERSIONED_TASKS: "saved-setup/1",
      NEGI_STORAGE_MAINTENANCE: phase === "storage-maintenance" ? "1" : "0" });
    assert.equal(profile.storageMode, "legacy"); assert.equal("versionedTasks" in profile, false);
  }
  for (const conflict of [{ NEGI_STORAGE_MODE: "legacy" }, { NEGI_VERSIONED_TASKS: "other" },
    { NEGI_STORAGE_MAINTENANCE: "1" }, { NEGI_SETUP_ROOT: stateRoot }]) {
    const env = { EBI_AUTH_TOKEN: "unchanged-test-token", ...conflict }, before = { ...env };
    assert.throws(() => applyCoreLaunchProfile(profile, env, "task3"), /conflicts with NEGI_/);
    assert.deepEqual(env, before);
  }
  const env = { EBI_AUTH_TOKEN: "unchanged-test-token" };
  assert.throws(() => applyCoreLaunchProfile(profile, env, "invalid" as "task3"), /phase is invalid/);
  assert.deepEqual(env, { EBI_AUTH_TOKEN: "unchanged-test-token" });
});

test("a Core profile selects the managed CLI store independently of PATH and rejects conflicting sources", async t => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "negi-cli-profile-"));
  t.after(() => rm(root, {recursive:true, force:true}));
  const [stateRoot, setupRoot, codexConnectionRoot, cliUpdateRoot, fileBridgeRoot] =
    ["state","setup","connection","managed","bridge"].map(name => join(root,name));
  for (const dir of [stateRoot,setupRoot,codexConnectionRoot,cliUpdateRoot,fileBridgeRoot]) await mkdir(dir);
  const path = join(root,"launch.json");
  const source = {schema:"negi-core-launch/1",stateRoot,setupRoot,codexConnectionRoot,cliUpdateRoot,fileBridgeRoot};
  await writeFile(path,JSON.stringify(source));
  const profile = readCoreLaunchProfile(path);
  const env: NodeJS.ProcessEnv = {PATH:"unchanged"};
  applyCoreLaunchProfile(profile,env,"task3");
  assert.equal(env.NEGI_CLI_UPDATE_ROOT,cliUpdateRoot);
  assert.equal(env.PATH,"unchanged");
  applyCoreLaunchProfile(profile,env);
  for (const key of ["NEGI_CLI_UPDATE_ROOT","NEGI_CODEX_EXECUTABLE","NEGI_CODEX_CANDIDATE"]) {
    const conflict = {[key]:stateRoot};
    assert.throws(() => applyCoreLaunchProfile(profile,conflict),/conflicts/);
    assert.deepEqual(conflict,{[key]:stateRoot});
  }
  for (const patch of [{codexConnectionRoot:undefined}, ...[stateRoot,setupRoot,codexConnectionRoot,fileBridgeRoot,root,"relative"]
    .map(cliUpdateRoot => ({cliUpdateRoot}))]) {
    await writeFile(path,JSON.stringify({...source,...patch}));
    assert.throws(() => readCoreLaunchProfile(path));
  }
});
