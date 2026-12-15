import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { coreConfigurationPath, coreDefaultWorkspace, coreOutputPath, coreStateDirectory, preparePackagedCoreState }
  from "../src/server/coreStatePaths.ts";

test("packaged state stays outside the release and existing launch settings retain priority", async () => {
  const parent = await realpath(tmpdir()), fixture = await mkdtemp(join(parent, "negi-core-state-"));
  assert.equal(dirname(fixture), parent);
  const cwd = process.cwd(), prior = process.env.NEGI_CORE_STATE_ROOT;
  const release = join(fixture, "release"), state = release + ".state", legacy = join(release, ".ebi-team");
  try {
    delete process.env.NEGI_CORE_STATE_ROOT;
    await mkdir(release); process.chdir(release);
    preparePackagedCoreState(release);
    assert.equal(coreStateDirectory(), legacy);
    assert.throws(() => preparePackagedCoreState(release, state), /requires a packaged release/);
    await writeFile(join(release, "core-release.json"), "{}\n");
    await writeFile(join(release, ".env"), "EBI_HOST=127.0.0.1\n");
    preparePackagedCoreState(release);
    assert.equal(coreStateDirectory(), state);
    assert.equal(coreConfigurationPath(".env"), join(release, ".env"));
    assert.equal(coreConfigurationPath("ebi-team.config.json"), join(state, "ebi-team.config.json"));
    assert.equal(coreDefaultWorkspace(), join(state, "workspace"));
    assert.throws(() => coreOutputPath(join(release, "registry.json")), /outside the release/);
    assert.throws(() => coreOutputPath(fixture), /outside the release/);
    assert.equal(coreOutputPath(join(state, "registry.json")), join(state, "registry.json"));

    const alias = join(state, "alias");
    await symlink(release, alias, process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => coreOutputPath(join(alias, "registry.json")), /local and canonical/);
    process.env.NEGI_CORE_STATE_ROOT = alias;
    assert.throws(() => preparePackagedCoreState(release), /canonical local directory/);
    process.env.NEGI_CORE_STATE_ROOT = "relative";
    assert.throws(() => preparePackagedCoreState(release), /absolute local path/);

    delete process.env.NEGI_CORE_STATE_ROOT;
    await mkdir(legacy); await writeFile(join(legacy, "registry.json"), "legacy state\n");
    assert.throws(() => preparePackagedCoreState(release), /Legacy Core state is present/);
    process.env.NEGI_CORE_STATE_ROOT = state;
    preparePackagedCoreState(release);
    assert.equal(coreStateDirectory(), state);
    assert.equal(await readFile(join(legacy, "registry.json"), "utf8"), "legacy state\n");

    const pinned = join(fixture, "mobile state on disk");
    assert.throws(() => preparePackagedCoreState(release, pinned), /canonical local directory/);
    await assert.rejects(lstat(pinned), { code: "ENOENT" });
    await mkdir(pinned);
    await writeFile(join(release, "ebi-team.config.json"), "{}\n");
    preparePackagedCoreState(release, pinned);
    assert.equal(coreStateDirectory(), pinned);
    assert.equal(coreConfigurationPath(".env"), join(pinned, ".env"));
    assert.equal(coreConfigurationPath("ebi-team.config.json"), join(pinned, "ebi-team.config.json"));
    const unrelated = join(fixture, "unrelated checkout");
    await mkdir(unrelated); process.chdir(unrelated);
    await writeFile(join(unrelated, ".env"), "unrelated settings\n");
    preparePackagedCoreState(release, pinned, true);
    assert.equal(coreDefaultWorkspace(), join(pinned, "workspace"), "an explicitly pinned state must not use the caller's checkout as its default workspace");
    assert.equal(coreConfigurationPath(".env"), join(pinned, ".env"));
    assert.equal(await readFile(join(unrelated, ".env"), "utf8"), "unrelated settings\n");
    const updatedRelease = join(fixture, "updated release");
    await mkdir(updatedRelease); await writeFile(join(updatedRelease, "core-release.json"), "{}\n");
    preparePackagedCoreState(updatedRelease, pinned, true);
    assert.equal(coreStateDirectory(), pinned, "a different release directory must reopen the selected state");
    assert.equal(coreDefaultWorkspace(), join(pinned, "workspace"));
    assert.equal(coreConfigurationPath(".env"), join(pinned, ".env"));
    preparePackagedCoreState(release, pinned);
    assert.equal(coreDefaultWorkspace(), unrelated, "existing mobile state selection retains its working-directory behavior");
    assert.equal(coreConfigurationPath(".env"), join(pinned, ".env"));
    process.env.NEGI_CORE_STATE_ROOT = pinned;
    preparePackagedCoreState(release);
    assert.equal(coreDefaultWorkspace(), unrelated, "the legacy environment-based launch retains its working-directory behavior");
    assert.equal(coreConfigurationPath(".env"), join(unrelated, ".env"));
    assert.throws(() => preparePackagedCoreState(release, alias), /canonical local directory/);
  } finally {
    process.chdir(cwd);
    if (prior === undefined) delete process.env.NEGI_CORE_STATE_ROOT; else process.env.NEGI_CORE_STATE_ROOT = prior;
    await rm(fixture, { recursive: true, force: true });
  }
});
