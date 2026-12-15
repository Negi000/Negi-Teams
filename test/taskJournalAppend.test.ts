import assert from "node:assert/strict";
import test from "node:test";
import { access, lstat, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { FileTaskJournal, type TaskJournalRules } from "../src/server/orchestration/taskJournal.ts";

type Event = { key: string; value: number };
const rules = (): TaskJournalRules<number, Event> => ({
  assertEvent: value => { assert.equal(typeof (value as Event).key, "string"); assert.equal(typeof (value as Event).value, "number"); },
  reduce: (state, event) => (state ?? 0) + event.value,
  duplicateMatches: (a, b) => a.key === b.key && a.value === b.value,
  check: async () => {},
});
async function fixture(operation: (path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "negi-journal-append-"));
  try { await operation(join(root, "run.jsonl")); }
  finally {
    const actual = await realpath(root);
    assert.equal(actual, resolve(root)); assert.ok(actual.startsWith((await realpath(tmpdir())) + sep));
    assert.equal((await lstat(root)).isSymbolicLink(), false);
    await rm(actual, { recursive: true, force: true });
  }
}

test("append review owns the existing prefix and incoming proof, closes before writing, and skips empty creation", async () => fixture(async path => {
  let active = false, scopes = 0;
  const checks: Array<[string, boolean]> = [], expected = JSON.stringify({ key: "one", value: 1 }) + "\n";
  const journal = new FileTaskJournal(path, { ...rules(),
    withReadReview: async operation => { assert.equal(active, true); return operation(); },
    withAppendReview: async operation => {
      scopes++; assert.equal(active, false); active = true;
      try {
        const result = await operation();
        await access(path + ".lock"); assert.equal(await readFile(path, "utf8"), expected);
        return result;
      } finally { active = false; }
    },
    check: async (_review, phase) => { checks.push([phase, active]); },
    beforeWrite: async () => { assert.equal(active, false); await access(path + ".lock"); },
  });
  assert.equal(await journal.append({ key: "one", value: 1 }), 1); assert.equal(scopes, 0);
  assert.equal(await journal.append({ key: "two", value: 2 }), 3); assert.equal(scopes, 1);
  assert.deepEqual(checks, [["append",false],["read",true],["append",true]]);
  assert.equal(await readFile(path, "utf8"), expected + JSON.stringify({ key: "two", value: 2 }) + "\n");
  await assert.rejects(access(path + ".lock"), { code: "ENOENT" });
}));

test("a closing authority rejection preserves the complete prefix and releases the journal lock", async () => fixture(async path => {
  const original = JSON.stringify({ key: "one", value: 1 }) + "\n";
  await writeFile(path, original);
  const failure = Error("closing authority changed");
  const journal = new FileTaskJournal(path, { ...rules(), withAppendReview: async operation => {
    await operation(); assert.equal(await readFile(path, "utf8"), original); throw failure;
  } });
  await assert.rejects(journal.append({ key: "two", value: 2 }), error => error === failure);
  assert.equal(await readFile(path, "utf8"), original);
  await assert.rejects(access(path + ".lock"), { code: "ENOENT" });
}));

test("an external prefix change during append review is retained without adding the incoming event", async () => fixture(async path => {
  const original = JSON.stringify({ key: "one", value: 1 }) + "\n";
  const external = original + JSON.stringify({ key: "foreign", value: 100 }) + "\n";
  await writeFile(path, original);
  const journal = new FileTaskJournal(path, { ...rules(), withAppendReview: async operation => {
    const result = await operation(); await writeFile(path, external); return result;
  } });
  await assert.rejects(journal.append({ key: "two", value: 2 }), /prefix changed/);
  assert.equal(await readFile(path, "utf8"), external);
  await assert.rejects(access(path + ".lock"), { code: "ENOENT" });
}));

test("duplicate append remains an authenticated read and never invokes incoming proof or physical write", async () => fixture(async path => {
  const original = JSON.stringify({ key: "one", value: 1 }) + "\n";
  await writeFile(path, original); let boundaries = 0, savedChecks = 0;
  const journal = new FileTaskJournal(path, { ...rules(), withAppendReview: async operation => {
    boundaries++; const result = await operation(); boundaries++; return result;
  }, check: async (_review, phase) => { assert.equal(phase, "read"); savedChecks++; },
    beforeWrite: () => assert.fail("duplicate cannot write") });
  assert.equal(await journal.append({ key: "one", value: 1 }), 1);
  assert.equal(boundaries, 2); assert.equal(savedChecks, 1);
  assert.equal(await readFile(path, "utf8"), original);
  await assert.rejects(journal.append({ key: "one", value: 2 }), /idempotency key/);
  assert.equal(await readFile(path, "utf8"), original);
}));
