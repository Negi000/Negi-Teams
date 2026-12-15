import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { Script } from "node:vm";
import { projectSetupNavigation, projectSetupPageHtml } from "../src/server/orchestration/projectSetupPage.ts";
import { createProjectSetupHttp } from "../src/server/orchestration/projectSetupHttp.ts";

test("Task3 planning navigation remains available when only the legacy resident is held", () => {
  const next = projectSetupNavigation({ active: false, task3PlanningAvailable: true, activationError: "legacy resident held" });
  assert.equal(next.taskHref, "/planning");assert.equal(next.chatVisible, false);assert.equal(next.error, null);
  assert.match(next.title, /依頼画面/);assert.match(next.copy, /接続.*承認/);
  assert.equal(projectSetupNavigation({ active: true, task3PlanningAvailable: true }).taskHref, "/planning");
  assert.equal(projectSetupNavigation({ active: true }).taskHref, "/task-plans");
});

test("held, pending and legacy setup retain their original next actions", () => {
  assert.equal(projectSetupNavigation({ activationError: "storage held" }).taskHref, null);
  assert.equal(projectSetupNavigation({ active: false }).taskHref, null);
  const pending = projectSetupNavigation({ configuration: { hash: "new" }, modelGeneration: {
    saved: { hash: "new" }, active: { hash: "old" }, status: "pending", canActivate: true,
  } });
  assert.equal(pending.title, "保存済み・担当の適用待ち");assert.equal(pending.taskHref, null);
  const restart = projectSetupNavigation({ configuration: { hash: "new" }, modelGeneration: {
    saved: { hash: "new" }, active: { hash: "old" }, holdReason: "project-settings-require-restart", reason: "restart reason",
  } });
  assert.equal(restart.copy, "restart reason");assert.equal(restart.taskHref, null);
});

test("setup page embeds the same independent navigation projection as valid browser JavaScript", () => {
  const html = projectSetupPageHtml();
  for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(match[1]!);
  const source = /const savedNavigation=([\s\S]*?);\nwindow\.addEventListener/.exec(html)?.[1];assert.ok(source);
  const native = { task3PlanningAvailable: true, active: false, activationError: "legacy held" };
  const value = new Script("(" + source + ")(" + JSON.stringify(native) + ")").runInNewContext();
  assert.equal(value.taskHref, "/planning");assert.equal(value.error, null);
  assert.ok(html.includes("$('next-task').href=summary.taskHref"));
});

test("setup HTTP publishes Task3 navigation only for the current unlocked saved configuration", async () => {
  const hash = "a".repeat(64), current = { schema: "negi-project-configuration/2", hash, version: 1,
    projects: [{ id: "project", preview: { settings: { title: "Fixture" } } }] };
  let writerHeld = false, available = true, legacyConfigured = false, bootHash = hash, historyValid = true;
  const store = { async history() { if (!historyValid) throw Error("invalid history");return [current]; },
    async recovery() { return null; }, async writerHeld() { return writerHeld; } };
  const handler = createProjectSetupHttp(null, { token: "setup-navigation-fixture" },
    () => ({ legacyConfigured, active: false, task3PlanningAvailable: available, bootHash, activationError: "legacy held" }), store as never);
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://127.0.0.1")); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/setup`;
  const read = async () => { const r = await fetch(url, { headers: { cookie: "ebi_auth=setup-navigation-fixture" } });assert.equal(r.status, 200);return r.json(); };
  try {
    assert.equal((await fetch(url)).status, 401);
    const ready = await read();assert.equal(ready.task3PlanningAvailable, true);assert.equal(ready.active, false);
    assert.equal(ready.activationError, "legacy held");
    writerHeld = true;assert.equal((await read()).task3PlanningAvailable, false);writerHeld = false;
    bootHash = "b".repeat(64);assert.equal((await read()).task3PlanningAvailable, false);bootHash = hash;
    legacyConfigured = true;assert.equal((await read()).task3PlanningAvailable, false);legacyConfigured = false;
    available = false;assert.equal((await read()).task3PlanningAvailable, false);available = true;
    historyValid = false;assert.equal((await read()).task3PlanningAvailable, false);
  } finally { server.closeAllConnections();await new Promise<void>(resolve => server.close(() => resolve())); }
});
