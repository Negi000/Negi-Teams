import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { captureMetadataHomeBinding, assertMetadataHomeBindingUnchanged, assertMetadataSelectedPathBound } from "../src/server/master/metadataHomeBinding.ts";
import { metadataRuntimeLocation } from "../src/server/master/metadataRuntimePackage.ts";
import { AppServerProcess, isAttestedMetadataCandidateInspection } from "../src/server/master/appServerProcess.ts";
import { WindowsProcessTree } from "../src/server/master/windowsProcessTree.ts";

const windows = { skip: process.platform !== "win32" };
async function fixture() {
  const parent = metadataRuntimeLocation().fixtureRoot; await mkdir(parent, { recursive: true });
  const namespace = await mkdtemp(join(parent, "home-binding-unit-"));
  const home = join(namespace, "home"), run = join(namespace, "run"), cwd = join(namespace, "project");
  for (const path of [home, run, cwd]) await mkdir(path);
  return { namespace, home, run, cwd, outputs: [run, cwd] };
}

test("managed home binds both archive roots and rejects noncanonical selected paths", windows, async () => {
  const f = await fixture(); await mkdir(join(f.home, "sessions")); await mkdir(join(f.home, "archived_sessions"));
  const binding = await captureMetadataHomeBinding(f.home, f.namespace, f.outputs);
  assert.equal(binding.roots.length, 2); assert(Object.isFrozen(binding)); assert(Object.isFrozen(binding.roots[0]?.ancestry));
  assert(!isAttestedMetadataCandidateInspection(binding));
  assertMetadataSelectedPathBound(binding, join(f.home, "sessions", "2026", "history.jsonl"), false);
  assertMetadataSelectedPathBound(binding, join(f.home, "archived_sessions", "history.jsonl"), true);
  assert.throws(() => assertMetadataSelectedPathBound(binding, join(f.home, "sessions") + "\\..\\foreign.jsonl", false), /escaped/);
  assert.throws(() => assertMetadataSelectedPathBound(binding, join(f.home, "sessions", "history.jsonl"), true), /escaped/);
  await assertMetadataHomeBindingUnchanged(binding, f.namespace, f.outputs);
});

test("direct sessions junction binds its physical directory and detects retargeting", windows, async () => {
  const f = await fixture(), physical = join(f.namespace, "physical"), other = join(f.namespace, "other");
  await mkdir(physical); await mkdir(other); await symlink(physical, join(f.home, "sessions"), "junction");
  const binding = await captureMetadataHomeBinding(f.home, f.namespace, f.outputs);
  assert.equal(binding.roots[0]?.physical.toLowerCase(), physical.toLowerCase());
  assert.equal(binding.roots[0]?.linkTarget?.toLowerCase(), physical.toLowerCase());
  assertMetadataSelectedPathBound(binding, join(physical, "history.jsonl"), false);
  await rename(join(f.home, "sessions"), join(f.home, "preserved-old-sessions"));
  await symlink(other, join(f.home, "sessions"), "junction");
  await assert.rejects(assertMetadataHomeBindingUnchanged(binding, f.namespace, f.outputs), /mapping changed/);
});

test("junction targets cannot escape the permitted namespace or point into output/checkout", windows, async () => {
  const outside = await fixture(), foreign = (await fixture()).home;
  await symlink(foreign, join(outside.home, "sessions"), "junction");
  await assert.rejects(captureMetadataHomeBinding(outside.home, outside.namespace, outside.outputs), /escapes/);
  for (const output of ["run", "cwd"] as const) {
    const f = await fixture(); await symlink(f[output], join(f.home, "sessions"), "junction");
    await assert.rejects(captureMetadataHomeBinding(f.home, f.namespace, f.outputs), /overlaps output/);
  }
});

test("indirect junction chains and overlapping active/archive targets reject", windows, async () => {
  const chain = await fixture(), physical = join(chain.namespace, "physical"), alias = join(chain.namespace, "alias");
  await mkdir(physical); await symlink(physical, alias, "junction"); await symlink(alias, join(chain.home, "sessions"), "junction");
  await assert.rejects(captureMetadataHomeBinding(chain.home, chain.namespace, chain.outputs), /indirect link/);
  const overlap = await fixture(), target = join(overlap.namespace, "physical"); await mkdir(target);
  await symlink(target, join(overlap.home, "sessions"), "junction"); await symlink(target, join(overlap.home, "archived_sessions"), "junction");
  await assert.rejects(captureMetadataHomeBinding(overlap.home, overlap.namespace, overlap.outputs), /roots overlap/);
});

test("new roots, missing roots and directory identity replacement invalidate an existing binding", windows, async () => {
  const f = await fixture(); await mkdir(join(f.home, "sessions"));
  const binding = await captureMetadataHomeBinding(f.home, f.namespace, f.outputs);
  await mkdir(join(f.home, "archived_sessions"));
  await assert.rejects(assertMetadataHomeBindingUnchanged(binding, f.namespace, f.outputs), /mapping changed/);
  const changed = await fixture(); await mkdir(join(changed.home, "sessions"));
  const original = await captureMetadataHomeBinding(changed.home, changed.namespace, changed.outputs);
  await rename(join(changed.home, "sessions"), join(changed.home, "preserved-sessions")); await mkdir(join(changed.home, "sessions"));
  await assert.rejects(assertMetadataHomeBindingUnchanged(original, changed.namespace, changed.outputs), /mapping changed/);
  const empty = await fixture(); await assert.rejects(captureMetadataHomeBinding(empty.home, empty.namespace, empty.outputs), /no managed history/);
});

test("actual factory rejects an outside-namespace mapping and supplied binding before native launch", windows, async () => {
  const f = await fixture(), outside = await mkdtemp(join(metadataRuntimeLocation().applicationRoot, ".ebi-team", "home-outside-fixtures-"));
  await symlink(outside, join(f.home, "sessions"), "junction");
  const paths = { taskCwd: f.cwd, codexHome: f.home, runRoot: f.run }, launch = WindowsProcessTree.launch; let launches = 0;
  WindowsProcessTree.launch = async () => { launches++; throw Error("Unexpected native launch"); };
  try {
    await assert.rejects(AppServerProcess.launchMetadataCandidate(paths), /permitted namespace/);
    await assert.rejects(AppServerProcess.launchMetadataCandidate({ ...paths, homeBinding: { verified: true } } as never), /exactly three/);
    assert.equal(launches, 0);
  } finally { WindowsProcessTree.launch = launch; }
});
