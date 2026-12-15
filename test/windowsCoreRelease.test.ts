import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { verifyWindowsCoreRelease, windowsCorePlannerAssets, writeWindowsCoreManifest } from "../scripts/verify-windows-core.mjs";

test("the Windows Core release manifest requires the compiled mobile entry and rejects modified, extra, or missing files", async () => {
  const parent = resolve(tmpdir()), root = await mkdtemp(join(parent, "negi-release-"));
  assert.equal(dirname(root), parent);
  const mobile = "dist/server/server/mobileQueueCli.js";
  const paths = ["package.json", "package-lock.json", "LICENSE", "scripts/start-server.mjs", "scripts/gen-master-mcp.mjs",
    "scripts/fix-pty-helper.mjs", "scripts/negi-mobile-windows-task.ps1", "dist/server/server/index.js", "dist/server/mcp/control-server.js", "dist/client/index.html"];
  const save = async (name: string, text = name) => {
    const target = join(root, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
  };
  try {
    for (const path of paths) await save(path);
    await assert.rejects(writeWindowsCoreManifest(root), /mobileQueueCli\.js/);
    await save(mobile);
    await assert.rejects(writeWindowsCoreManifest(root), /Required Task3 planner asset differs/);
    const image = windowsCorePlannerAssets[0].path;
    await save(image, "unapproved runtime");
    await assert.rejects(writeWindowsCoreManifest(root), /Required Task3 planner asset differs/);
    await unlink(join(root, image));
    const sha256 = (data: string) => createHash("sha256").update(data).digest("hex");
    const files = [...paths, mobile].sort().map(path => ({ path, bytes: Buffer.byteLength(path), sha256: sha256(path) }));
    const manifest = JSON.stringify({ schema: "negi-windows-core-release/1", files }, null, 2) + "\n";
    await save("core-release.json", manifest);
    const written = { files: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0), manifestSha256: sha256(manifest) };
    assert.deepEqual(await verifyWindowsCoreRelease(root, written.manifestSha256), written);
    await assert.rejects(verifyWindowsCoreRelease(root, "0".repeat(64)), /approved SHA-256/);
    await save(mobile, "other code");
    await assert.rejects(verifyWindowsCoreRelease(root, written.manifestSha256), /differ/);
    await save(mobile);
    await save("scripts/extra.mjs");
    await assert.rejects(verifyWindowsCoreRelease(root, written.manifestSha256), /differ/);
    await unlink(join(root, "scripts/extra.mjs"));
    await unlink(join(root, "LICENSE"));
    await assert.rejects(verifyWindowsCoreRelease(root, written.manifestSha256), /LICENSE/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
