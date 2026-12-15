import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ResultSourceBusyError, withResultSourceLock } from "../src/server/orchestration/resultSourceLock.ts";

test("distinct result roots retain ancestor ownership and exclude a sibling operation", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-source-gates-")), a = join(root, "a"), b = join(root, "b");
  await mkdir(a); await mkdir(b);
  let entered = () => {}, release = () => {}, siblingEntered = false;
  const barrier = new Promise<void>(r => entered = r), gate = new Promise<void>(r => release = r);
  try {
    const publication = withResultSourceLock(b, async () => {
      const owner = await readFile(join(b, "result-source.lock"), "utf8");
      await withResultSourceLock(a, () => withResultSourceLock(b, async () => {
        assert.equal(await readFile(join(b, "result-source.lock"), "utf8"), owner);
        entered(); await gate;
      }));
    });
    await barrier;
    const sibling = withResultSourceLock(b, async () => { siblingEntered = true; });
    await new Promise(resolve => setTimeout(resolve, 50)); assert.equal(siblingEntered, false);
    release(); await Promise.all([publication, sibling]); assert.equal(siblingEntered, true);
    await assert.rejects(access(join(b, "result-source.lock")), { code: "ENOENT" });
  } finally { release(); await rm(root, { recursive: true, force: true }); }
});

test("escaped asynchronous context cannot reenter an inactive ancestor or delete a foreign owner", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-source-expired-")), a = join(root, "a"), b = join(root, "b");
  await mkdir(a); await mkdir(b);
  let release = () => {}, escaped: Promise<unknown> | undefined;
  const gate = new Promise<void>(r => release = r);
  try {
    await withResultSourceLock(b, () => withResultSourceLock(a, async () => {
      escaped = gate.then(() => withResultSourceLock(b, async () => { throw Error("Expired scope bypassed foreign owner"); }));
    }));
    const filename = join(b, "result-source.lock"), owner = "Foreign owner must remain unchanged\n";
    await writeFile(filename, owner, { flag: "wx" });
    const rejection = assert.rejects(escaped!, ResultSourceBusyError); release(); await rejection;
    assert.equal(await readFile(filename, "utf8"), owner);
  } finally { release(); await rm(root, { recursive: true, force: true }); }
});
