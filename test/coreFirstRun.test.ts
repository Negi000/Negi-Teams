import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { previewCoreFirstRun, applyCoreFirstRun } from "../src/server/coreFirstRun.ts";
import { readCoreLaunchProfile } from "../src/server/coreLaunchProfile.ts";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "negi-core-first-run-")), releaseRoot = join(root, "release"), connection = join(root, "Codex connection");
  await mkdir(releaseRoot); await mkdir(connection);
  await writeFile(join(releaseRoot, "core-release.json"), '{"schema":"test-release"}\n');
  await writeFile(join(connection, "existing-account.placeholder"), "synthetic existing connection\n");
  const options = { releaseRoot, stateRoot: join(root, "Core state"), setupRoot: join(root, "Task setup"),
    profilePath: join(root, "core-launch.json"), codexConnectionRoot: connection, port: 18787 };
  return { root, options, close: () => rm(root, { recursive: true, force: true }) };
}

test("Core preview is readonly; exact approval creates a separate private setup and never returns its login key", async () => {
  const f = await fixture(); try {
    const before = await readdir(f.root), plan = await previewCoreFirstRun(f.options);
    assert.deepEqual(await readdir(f.root), before);
    assert.equal(plan.origin, "http://127.0.0.1:18787"); assert.equal(plan.phase, "project-setup");
    await assert.rejects(applyCoreFirstRun(f.options, "0".repeat(64)), /preview changed/);
    assert.deepEqual(await readdir(f.root), before);
    const result = await applyCoreFirstRun(f.options, plan.hash), profile = readCoreLaunchProfile(result.profilePath);
    assert.equal(profile.stateRoot, f.options.stateRoot); assert.equal(profile.setupRoot, f.options.setupRoot);
    assert.equal(profile.codexConnectionRoot, f.options.codexConnectionRoot); assert.equal(profile.storageMode, "legacy");
    const env = await readFile(result.tokenFile, "utf8"), secret = /EBI_AUTH_TOKEN=([a-f0-9]{64})/.exec(env)?.[1];
    assert.ok(secret && secret.length === 64); assert.ok(env.includes("EBI_HOST=127.0.0.1\nEBI_PORT=18787\n"));
    assert.ok(!JSON.stringify([plan, result, profile]).includes(secret));
    assert.deepEqual(await readdir(profile.setupRoot), []);
    assert.equal(await readFile(join(f.options.codexConnectionRoot, "existing-account.placeholder"), "utf8"), "synthetic existing connection\n");
    await assert.rejects(applyCoreFirstRun(f.options, plan.hash), /already exists/);
    assert.ok(env === await readFile(result.tokenFile, "utf8"));
  } finally { await f.close(); }
});

test("Core preparation preserves a target that appears after preview and rejects an updated release", async () => {
  const f = await fixture(); try {
    const plan = await previewCoreFirstRun(f.options);
    await writeFile(join(f.options.releaseRoot, "core-release.json"), '{"schema":"updated-release"}\n');
    await assert.rejects(applyCoreFirstRun(f.options, plan.hash), /preview changed/);
    assert.ok(!(await readdir(f.root)).includes("Core state"));
    const current = await previewCoreFirstRun(f.options);
    await writeFile(f.options.profilePath, "foreign profile to preserve\n");
    await assert.rejects(applyCoreFirstRun(f.options, current.hash), /already exists/);
    assert.equal(await readFile(f.options.profilePath, "utf8"), "foreign profile to preserve\n");
    assert.ok(!(await readdir(f.root)).includes("Core state"));
  } finally { await f.close(); }
});

test("Core preparation rejects overlapping release, state, setup, connection and aliased parents", async () => {
  const f = await fixture(); try {
    await assert.rejects(previewCoreFirstRun({ ...f.options, setupRoot: f.options.stateRoot }), /separate/);
    await assert.rejects(previewCoreFirstRun({ ...f.options, stateRoot: join(f.options.releaseRoot, "state") }), /separate/);
    await assert.rejects(previewCoreFirstRun({ ...f.options, profilePath: join(f.options.codexConnectionRoot, "launch.json") }), /separate/);
    await assert.rejects(previewCoreFirstRun({ ...f.options, port: 65536 }), /port/);
    const alias = join(f.root, "alias"); await symlink(f.options.codexConnectionRoot, alias, process.platform === "win32" ? "junction" : "dir");
    await assert.rejects(previewCoreFirstRun({ ...f.options, stateRoot: join(alias, "Core") }), /canonical/);
    assert.ok(!(await readdir(f.root)).includes("Core state"));
  } finally { await f.close(); }
});
