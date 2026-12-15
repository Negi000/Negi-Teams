import assert from "node:assert/strict";
import { appendFile, link, lstat, mkdtemp, open, readFile, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { captureExpectedAppend, expectedAppendPlan, repairExpectedJournalAppend, withExpectedAppendLocks,
  type ExpectedAppendPlan } from "../src/server/orchestration/expectedJournalAppend.ts";

const base = Buffer.from('{"key":"original"}\n'), appendText = '{"key":"review","text":"修正🌿"}\n{"key":"verify"}\n', append = Buffer.from(appendText);
async function fixture(operation: (root: string, path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "negi-expected-append-")), path = join(root, "events.jsonl");
  try { await writeFile(path, base); await operation(root, path); } finally { await rm(root, { recursive: true, force: true }); }
}
async function durable(root: string, path: string, text = appendText) {
  const plan = expectedAppendPlan(path, await captureExpectedAppend(path), text), intent = join(root, "intent.json"), file = await open(intent, "wx");
  const actual = await lstat(path, { bigint: true }); assert.equal(plan.file.dev, actual.dev.toString()); assert.equal(plan.file.ino, actual.ino.toString());
  try { await file.writeFile(JSON.stringify(plan)); await file.sync(); } finally { await file.close(); }
  return JSON.parse(await readFile(intent, "utf8")) as ExpectedAppendPlan;
}
const validate = async (capturedBase: Buffer, plan: ExpectedAppendPlan) => { assert.deepEqual(capturedBase, base); assert.equal(plan.appendText, appendText); };

test("expected append completes first, middle UTF-8 and final byte without changing the prefix", async () => {
  const text = appendText.split("\n")[0] + "\n", row = Buffer.from(text), unicode = row.indexOf(Buffer.from("修"));
  for (const cut of [0, 1, unicode + 1, unicode + 2, row.length - 1]) await fixture(async (root, path) => {
    await appendFile(path, row.subarray(0, cut));
    await repairExpectedJournalAppend(path, () => durable(root, path, text), async (captured, plan) => {
      assert.deepEqual(captured, base); assert.equal(plan.appendText, text);
    }, () => readFile(path));
    assert.deepEqual(await readFile(path), Buffer.concat([base, row]));
    await assert.rejects(readFile(path + ".lock"), { code: "ENOENT" });
  });
});

test("expected append resumes the same durable intent after intent ACK loss and partial write", async () => fixture(async (root, path) => {
  await assert.rejects(repairExpectedJournalAppend(path, async () => { await durable(root, path); throw Error("intent ACK lost"); }, validate, () => readFile(path)), /ACK lost/);
  assert.deepEqual(await readFile(path), base);
  const intent = JSON.parse(await readFile(join(root, "intent.json"), "utf8")) as ExpectedAppendPlan;
  await appendFile(path, append.subarray(0, append.indexOf(10) + 8));
  await assert.rejects(repairExpectedJournalAppend(path, async () => intent, validate, async () => { throw Error("final ACK lost"); }), /final ACK/);
  assert.deepEqual(await readFile(path), Buffer.concat([base, append]));
  await repairExpectedJournalAppend(path, async () => intent, validate, () => readFile(path));
  assert.deepEqual(await readFile(path), Buffer.concat([base, append]));
}));

test("expected append preserves unknown, extra and altered source bytes", async () => {
  for (const tail of [Buffer.from("unknown"), Buffer.concat([append, Buffer.from("extra")])]) await fixture(async (root, path) => {
    const intent = await durable(root, path); await appendFile(path, tail); const before = await readFile(path);
    await assert.rejects(repairExpectedJournalAppend(path, async () => intent, validate, () => readFile(path)), /length changed|differ/);
    assert.deepEqual(await readFile(path), before);
  });
  await fixture(async (root, path) => {
    const intent = await durable(root, path); await writeFile(path, Buffer.concat([Buffer.from('{"key":"changed!"}\n'), append.subarray(0, 1)]));
    const before = await readFile(path);
    await assert.rejects(repairExpectedJournalAppend(path, async () => intent, validate, () => readFile(path)), /differ/);
    assert.deepEqual(await readFile(path), before);
  });
});

test("expected append holds same-inode rollback below the signed observation", async () => fixture(async (root, path) => {
  await appendFile(path, append.subarray(0, 20)); const intent = await durable(root, path);
  // writeFile truncates the existing inode: identity equality alone cannot detect rollback.
  await writeFile(path, base);
  await assert.rejects(repairExpectedJournalAppend(path, async () => intent, validate, () => readFile(path)), /length changed/);
  assert.deepEqual(await readFile(path), base);
}));

test("expected append pins inode, rejects hard links and retains pre-existing locks", async () => fixture(async (root, path) => {
  const intent = await durable(root, path);
  await rename(path, path + ".old"); await writeFile(path, base);
  await assert.rejects(repairExpectedJournalAppend(path, async () => intent, validate, () => readFile(path)), /identity/);
  assert.deepEqual(await readFile(path), base);
  await link(path, path + ".alias");
  await assert.rejects(captureExpectedAppend(path), /unsafe/); await unlink(path + ".alias");
  await writeFile(path + ".lock", "unknown owner");
  await assert.rejects(repairExpectedJournalAppend(path, async () => intent, validate, () => readFile(path)), /EEXIST|EPERM/);
  assert.equal(await readFile(path + ".lock", "utf8"), "unknown owner");
}));

test("expected append rejects a replaced file after domain validation before writing it", async () => fixture(async (root, path) => {
  const intent = await durable(root, path);
  await assert.rejects(repairExpectedJournalAppend(path, async () => intent, async () => {
    await rename(path, path + ".old"); await writeFile(path, base);
  }, () => readFile(path)), /identity/);
  assert.deepEqual(await readFile(path), base); assert.deepEqual(await readFile(path + ".old"), base);
}));

test("expected append locks all participants before work and releases only owned locks", async () => fixture(async (root, path) => {
  const other = join(root, "other.jsonl"); await writeFile(other, base); await writeFile(other + ".lock", "live");
  let called = false;
  await assert.rejects(withExpectedAppendLocks([path, other], async () => { called = true; }), /EEXIST|EPERM/);
  assert.equal(called, false); assert.equal(await readFile(other + ".lock", "utf8"), "live");
  await assert.rejects(readFile(path + ".lock"), { code: "ENOENT" }); await unlink(other + ".lock");
  let saved: Parameters<Parameters<typeof withExpectedAppendLocks>[1]>[0] | undefined;
  await withExpectedAppendLocks([path, other], async repair => { saved = repair;
    await assert.rejects(withExpectedAppendLocks([path], async () => undefined), /EEXIST|EPERM/); });
  await assert.rejects(async () => saved!(path, () => durable(root, path), validate, () => readFile(path)), /without its target lock/);
}));

test("expected append preserves symlink targets", async t => fixture(async (root, path) => {
  const alias = join(root, "alias.jsonl");
  try { await symlink(path, alias, "file"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "EPERM") { t.skip("host cannot create file symlinks"); return; } throw error; }
  await assert.rejects(captureExpectedAppend(alias), /unsafe/); assert.deepEqual(await readFile(path), base);
}));
