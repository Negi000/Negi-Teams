import assert from "node:assert/strict";
import { link, mkdtemp, readFile, readdir, rm, lstat, writeFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, relative } from "node:path";
import { test } from "node:test";
import { readSavedManagedSubscriptionSelection, assertSavedManagedSubscriptionSelection } from "../src/server/orchestration/codexAccountEnrollment.ts";
import { CodexSubscriptionConnection, prepareConnectionRoot, readManagedSubscriptionSource } from "../src/server/orchestration/codexSubscription.ts";
import { codexSubscriptionPageHtml } from "../src/server/orchestration/codexSubscriptionPage.ts";

const owner = '{"schema":"negi-codex-connection-home/1"}\n';
const selection = JSON.stringify({ schema: "negi-selected-account-source/1", sourceId: "managed-codex-subscription", version: 1,
  referenceVersion: "protected-account-v1", authorityRef: "authority-" + "a".repeat(64), accountRef: "account-" + "b".repeat(64) }) + "\n";
async function fixture(run: (root: string) => Promise<void>) {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-restore-"));
  try { await run(root); }
  finally { assert.equal(resolve(root), await realpath(root)); assert.match(relative(parent, root), /^negi-restore-[a-zA-Z0-9]+$/); await rm(root, { recursive: true }); }
}
const windows = { skip: process.platform !== "win32" };
async function seed(root: string) { await writeFile(join(root, "connection-owner.json"), owner); await writeFile(join(root, "selection.json"), selection); }

test("startup without a saved selection remains disconnected and creates no home or login", windows, () => fixture(async root => {
  const missing = join(root, "absent"), service = new CodexSubscriptionConnection({ executable: "must-not-run", dataRoot: missing });
  try {
    const first = service.restoreSavedAccount(); assert.equal(first, service.restoreSavedAccount());
    assert.equal((await first).phase, "disconnected"); assert.equal(service.status().selectedAccount, undefined);
    assert.equal(service.status().startupRestore, "not-saved");
    await assert.rejects(lstat(missing), { code: "ENOENT" });
    await writeFile(join(root, "connection-owner.json"), owner);
    assert.equal(await readSavedManagedSubscriptionSelection(root), null);
    assert.deepEqual(await readdir(root), ["connection-owner.json"]);
  } finally { await service.stop(); }
}));

test("a saved selection pin is metadata-only, original, root-bound and never substitutes for account authority", windows, () => fixture(async root => {
  await seed(root); const pin = await readSavedManagedSubscriptionSelection(root); assert.ok(pin);
  await assertSavedManagedSubscriptionSelection(pin, root, selection);
  await assert.rejects(assertSavedManagedSubscriptionSelection({ ...pin }, root));
  await assert.rejects(assertSavedManagedSubscriptionSelection(pin, join(root, "other")));
  await assert.rejects(assertSavedManagedSubscriptionSelection(pin, root, selection.replace('"version":1', '"version":2')));
  assert.throws(() => readManagedSubscriptionSource(pin as never), /Original managed subscription source/);
  assert.deepEqual((await readdir(root)).sort(), ["connection-owner.json", "selection.json"]);
  assert.equal(await readFile(join(root, "selection.json"), "utf8"), selection);
}));

test("observed selection replacement permanently invalidates the original startup pin", windows, () => fixture(async root => {
  await seed(root); const pin = await readSavedManagedSubscriptionSelection(root); assert.ok(pin);
  await writeFile(join(root, "selection.json"), selection + " ");
  await assert.rejects(assertSavedManagedSubscriptionSelection(pin, root));
  await writeFile(join(root, "selection.json"), selection);
  await assert.rejects(assertSavedManagedSubscriptionSelection(pin, root));
}));

test("malformed, unowned and hardlinked saved selections are held without generating configuration", windows, () => fixture(async root => {
  await writeFile(join(root, "selection.json"), selection);
  await assert.rejects(readSavedManagedSubscriptionSelection(root));
  await writeFile(join(root, "connection-owner.json"), owner);
  for (const value of ["{}", selection.replace('"version":1', '"version":2'), selection.replace('"managed-codex-subscription"', '"other-source"'), selection.replace('"accountRef":', '"unknown":true,"accountRef":')]) {
    await writeFile(join(root, "selection.json"), value); await assert.rejects(readSavedManagedSubscriptionSelection(root));
  }
  await writeFile(join(root, "selection.json"), selection); await link(join(root, "selection.json"), join(root, "alias"));
  await assert.rejects(readSavedManagedSubscriptionSelection(root));
  assert.deepEqual((await readdir(root)).sort(), ["alias", "connection-owner.json", "selection.json"]);
}));

test("existing-only home preparation and a failed startup restoration create no missing directories and never retry", windows, () => fixture(async root => {
  await seed(root); await assert.rejects(prepareConnectionRoot(root, true));
  const service = new CodexSubscriptionConnection({ executable: "must-not-run", dataRoot: root });
  try {
    const attempted = service.restoreSavedAccount(); await assert.rejects(attempted);
    assert.equal(service.status().phase, "error"); assert.equal(service.status().selectedAccount, undefined);
    assert.equal(service.status().startupRestore, "held");
    assert.equal(attempted, service.restoreSavedAccount()); await assert.rejects(service.restoreSavedAccount());
    assert.deepEqual((await readdir(root)).sort(), ["connection-owner.json", "selection.json"]);
    const absent = join(root, "absent"); await assert.rejects(prepareConnectionRoot(absent, true)); await assert.rejects(lstat(absent), { code: "ENOENT" });
  } finally { await service.stop(); }
}));

test("shutdown drains a startup restoration before any CLI opens", windows, () => fixture(async root => {
  await seed(root); const service = new CodexSubscriptionConnection({ executable: "must-not-run", dataRoot: root });
  const restoration = service.restoreSavedAccount(), shutdown = service.stop();
  await assert.rejects(restoration); await shutdown;
  assert.equal(service.status().phase, "closed"); assert.equal(service.status().selectedAccount, undefined);
  assert.deepEqual((await readdir(root)).sort(), ["connection-owner.json", "selection.json"]);
}));

test("the normal Core describes its one startup restore while the standalone console remains explicit", () => {
  const core = codexSubscriptionPageHtml(true, true), standalone = codexSubscriptionPageHtml();
  assert.match(core, /保存済みの選択元へ一度だけ接続/); assert.doesNotMatch(standalone, /保存済みの選択元へ一度だけ接続/);
  assert.match(standalone, /Coreの再起動後は「保存済みアカウントで接続」/);
  assert.match(core, /\['closed','running','checking','testing'\]\.includes\(v.phase\)/);
});
