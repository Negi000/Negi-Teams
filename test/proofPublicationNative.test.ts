import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { publishProtectedTaskProof } from "../src/server/orchestration/proofPublicationNative.ts";
import { withMasterStorageGuard } from "../src/server/orchestration/masterStorageGuard.ts";

const windows = { skip: process.platform !== "win32", timeout: 30_000 };
async function fixture() {
  const packet = resolve("../.qa-temp/correction-native-publication-20261012");
  await mkdir(packet, { recursive: true });
  const root = await realpath(await mkdtemp(join(packet, "proof-fixture-")));
  const final = `task-correction-restore-${randomUUID()}.json`, pending = `${final}.pending-${randomUUID()}`;
  const bytes = Buffer.from('{"fixture":"complete signed bytes"}\n');
  await writeFile(join(root, pending), bytes);
  return { root, final, pending, bytes };
}

test("protected publication requires the current root's native guard", windows, async () => {
  const f = await fixture();
  await assert.rejects(publishProtectedTaskProof(f.root, f.pending, f.final, f.bytes));
  await assert.rejects(readFile(join(f.root, f.final)), { code: "ENOENT" });
  assert.deepEqual(await readFile(join(f.root, f.pending)), f.bytes);
  const other = await realpath(await mkdtemp(join(resolve("../.qa-temp/correction-native-publication-20261012"), "foreign-proof-")));
  await withMasterStorageGuard(other, async () => {
    await assert.rejects(publishProtectedTaskProof(f.root, f.pending, f.final, f.bytes));
  });
  assert.deepEqual(await readdir(f.root), [f.pending]);
});

test("pinned native publication moves complete bytes once and preserves an existing final", windows, async () => {
  const f = await fixture();
  await withMasterStorageGuard(f.root, async () => {
    await publishProtectedTaskProof(f.root, f.pending, f.final, f.bytes);
    assert.deepEqual(await readFile(join(f.root, f.final)), f.bytes);
    assert.equal((await lstat(join(f.root, f.final))).nlink, 1);
    await assert.rejects(readFile(join(f.root, f.pending)), { code: "ENOENT" });
    const replacement = Buffer.from("must never replace an existing receipt"), pending = `${f.final}.pending-${randomUUID()}`;
    await writeFile(join(f.root, pending), replacement);
    await assert.rejects(publishProtectedTaskProof(f.root, pending, f.final, replacement), { code: "EEXIST" });
    assert.deepEqual(await readFile(join(f.root, f.final)), f.bytes);
    assert.deepEqual(await readFile(join(f.root, pending)), replacement);
  });
});

test("application and undo transports share the protected publication boundary", windows, async () => {
  const f = await fixture();
  await withMasterStorageGuard(f.root, async () => {
    for (const prefix of ["application", "application-undo"]) {
      const final = `task-${prefix}-${randomUUID()}.json`, pending = `${final}.pending-${randomUUID()}`;
      await writeFile(join(f.root, pending), f.bytes);
      await publishProtectedTaskProof(f.root, pending, final, f.bytes);
      assert.deepEqual(await readFile(join(f.root, final)), f.bytes);
      assert.equal((await lstat(join(f.root, final))).nlink, 1);
    }
  });
});

test("unsafe namespace, pending identity, and byte mutation never publish", windows, async () => {
  const f = await fixture();
  await withMasterStorageGuard(f.root, async () => {
    await assert.rejects(publishProtectedTaskProof(f.root, f.pending, "server-signing-key", f.bytes));
    await assert.rejects(publishProtectedTaskProof(f.root, `../${f.pending}`, f.final, f.bytes));
    await assert.rejects(publishProtectedTaskProof(f.root, `${f.pending}.`, f.final, f.bytes));
    await assert.rejects(publishProtectedTaskProof(f.root, f.pending, f.final, Buffer.from("changed expected bytes")));
    assert.deepEqual(await readFile(join(f.root, f.pending)), f.bytes);
    await assert.rejects(readFile(join(f.root, f.final)), { code: "ENOENT" });
  });
});

test("hardlinked staging bytes are retained and refused by the native pin", windows, async () => {
  const f = await fixture(), alias = join(f.root, "external-alias");
  await link(join(f.root, f.pending), alias);
  await withMasterStorageGuard(f.root, async () => {
    await assert.rejects(publishProtectedTaskProof(f.root, f.pending, f.final, f.bytes));
    assert.deepEqual(await readFile(alias), f.bytes);
    assert.deepEqual(await readFile(join(f.root, f.pending)), f.bytes);
    await assert.rejects(readFile(join(f.root, f.final)), { code: "ENOENT" });
  });
});
