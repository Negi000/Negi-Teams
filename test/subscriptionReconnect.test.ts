import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { Script } from "node:vm";
import { codexSubscriptionPageHtml, subscriptionReconnectControls } from "../src/server/orchestration/codexSubscriptionPage.ts";
import { createCodexSubscriptionHttp } from "../src/server/orchestration/codexSubscriptionHttp.ts";
import type { SubscriptionStatus } from "../src/server/orchestration/codexSubscription.ts";
const state = (): SubscriptionStatus => ({ phase: "disconnected", account: null, plan: null, models: [], login: null,
  smoke: null, message: null, taskExecutionEnabled: false });
const connected = (): SubscriptionStatus => ({ ...state(), phase: "ready", account: "chatgpt", models: [
  { model: "fixture", name: "Fixture", efforts: ["low"], defaultEffort: "low", isDefault: true }],
  selectedAccount: { ready: true, selectionRef: "fixture-selection" } });

test("a saved account can be explicitly restored from the initial disconnected screen", () => {
  const initial = subscriptionReconnectControls(state(), false, true);
  assert.equal(initial.restoreDisabled, false);assert.equal(initial.selectDisabled, true);assert.equal(initial.continueVisible, false);
  const selected = subscriptionReconnectControls(connected(), false, true);
  assert.equal(selected.restoreDisabled, true);assert.equal(selected.selectDisabled, true);assert.equal(selected.continueVisible, true);
  assert.equal(subscriptionReconnectControls(connected(), false, false).continueVisible, false);
});

test("busy, login, running, unknown and non-ChatGPT states never offer reconnect or continuation", () => {
  for (const phase of ["checking", "testing", "login", "running", "error", "closed"] as const) {
    const v = { ...connected(), phase, selectedAccount: undefined };
    const controls = subscriptionReconnectControls(v, false, true);
    assert.equal(controls.restoreDisabled, true, phase);assert.equal(controls.selectDisabled, true, phase);assert.equal(controls.continueVisible, false, phase);
  }
  for (const v of [state(), connected()]) {
    assert.equal(subscriptionReconnectControls(v, true, true).restoreDisabled, true);
    assert.equal(subscriptionReconnectControls(v, true, true).continueVisible, false);
    const unknown = { ...v, smoke: { outcome: "unknown" as const, model: "fixture", at: "2026-11-07T00:00:00.000Z", durationMs: 1 } };
    assert.equal(subscriptionReconnectControls(unknown, false, true).restoreDisabled, true);
    assert.equal(subscriptionReconnectControls(unknown, false, true).continueVisible, false);
    assert.equal(subscriptionReconnectControls({ ...v, login: { url: "https://auth.openai.com/", expiresAt: 1 } }, false, true).restoreDisabled, true);
  }
  assert.equal(subscriptionReconnectControls({ ...connected(), account: "other", selectedAccount: undefined }, false, true).restoreDisabled, true);
});

test("browser reconnect uses the existing select operation and the embedded state projection", () => {
  const html = codexSubscriptionPageHtml(true);
  for (const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(script[1]!);
  const code = /const reconnectControls=([\s\S]*?);\nconst projectSetupAvailable=/.exec(html)?.[1];assert.ok(code);
  const controls = new Script("(" + code + ")(" + JSON.stringify(state()) + ",false,true)").runInNewContext();
  assert.equal(controls.restoreDisabled, false);
  assert.ok(html.includes("el('restore-account').onclick=()=>act('select')"));
  assert.match(html, /id="continue-setup"[^>]*href="\/setup" hidden/);
  assert.ok(!codexSubscriptionPageHtml(false).includes('id="continue-setup"'));
});

test("trusted host navigation is re-read on page GET without selecting an account", async () => {
  let setupAvailable = false, selections = 0;
  const service = { status: state, check: async () => state(), login: async () => state(), cancelLogin: async () => state(), smoke: async () => state(),
    selectAccount: async () => { selections++;return connected(); } };
  const handler = createCodexSubscriptionHttp(service, { token: "reconnect-fixture" }, "ebi_auth", () => setupAvailable);
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://127.0.0.1")); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const headers = { cookie: "ebi_auth=reconnect-fixture" };
    assert.ok(!(await (await fetch(origin + "/codex-connection", { headers })).text()).includes('id="continue-setup"'));
    setupAvailable = true;
    assert.ok((await (await fetch(origin + "/codex-connection", { headers })).text()).includes('id="continue-setup"'));
    assert.equal(selections, 0);
    assert.equal((await fetch(origin + "/api/codex-connection/select", { method: "POST", headers: { ...headers, origin, "content-type": "application/json" }, body: "{}" })).status, 200);
    assert.equal(selections, 1);
  } finally { server.closeAllConnections();await new Promise<void>(resolve => server.close(() => resolve())); }
});
