import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { link, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { canonicalAncestors, verifiedFile, assertSnapshotCurrent } from "../src/server/master/task3RuntimeFiles.ts";
import { verifyTask3RuntimePackage } from "../src/server/master/task3RuntimePackage.ts";

test("runtime reads reuse only scratch space, retaining independent manifest bytes and fresh checks", async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "task3-runtime-files-"));
  const path = join(root, "manifest.json"), image = join(root, "image");
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  const buffer = Buffer.alloc(3);
  try {
    await writeFile(path, '{"v":1}');
    await writeFile(image, "synthetic-image");
    assert.equal((await canonicalAncestors(root))[0].path, root);
    const first = await verifiedFile(buffer, path, 16384, sha('{"v":1}'));
    const next = await verifiedFile(buffer, image, 65536, sha("synthetic-image"), 15);
    assert.equal(next.bytes, undefined);
    assert.equal(first.bytes?.toString(), '{"v":1}');
    await assertSnapshotCurrent(first.snapshot);
    await assert.rejects(verifiedFile(buffer, image, 65536, sha("synthetic-image"), 14), /size/);
    await writeFile(path, '{"v":22}');
    await assert.rejects(assertSnapshotCurrent(first.snapshot), /changed/);
    await assert.rejects(verifiedFile(buffer, path, 16384, first.snapshot.sha256), /SHA-256/);
    await link(image, join(root, "alias"));
    await assert.rejects(verifiedFile(buffer, image, 65536, next.snapshot.sha256), /identity/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("portable reads never authorize a Windows package on another host", {
  skip: process.platform === "win32" && process.arch === "x64",
}, async () => {
  await assert.rejects(verifyTask3RuntimePackage(), /requires Windows x64/);
});
