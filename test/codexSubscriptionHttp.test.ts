import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { createCodexSubscriptionHttp } from "../src/server/orchestration/codexSubscriptionHttp.ts";
import { codexReplacementProgress } from "../src/shared/codexReplacementProgress.ts";
import { loginReturnTo } from "../src/server/auth.ts";
import { withoutControlPlaneEnv } from "../src/server/controlPlaneEnv.ts";
test("subscription/progress routes require cookies; only bounded same-origin explicit posts call the provider", async t => {
  let checks = 0, logins = 0, smokes = 0, selections = 0;
  const state = { phase: "disconnected", account: null, plan: null, models: [], login: null, smoke: null, message: null, taskExecutionEnabled: false } as const;
  const route = createCodexSubscriptionHttp({ status: () => ({ ...state, models: [] }), check: async () => { checks++; return { ...state, models: [] }; },
    login: async () => { logins++; return { ...state, models: [] }; }, cancelLogin: async () => ({ ...state, models: [] }),
    smoke: async () => { smokes++; return { ...state, models: [] }; },
    selectAccount: async () => { selections++; return { ...state, models: [] }; } }, { token: "synthetic-connection-cookie" });
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).then(handled => { if (!handled) { res.writeHead(404); res.end(); } }); });
  await new Promise<void>(yes => server.listen(0, "127.0.0.1", yes)); t.after(() => new Promise<void>(yes => server.close(() => yes())));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const headers = { Cookie: "ebi_auth=synthetic-connection-cookie", Origin: origin, "Content-Type": "application/json" };
  assert.equal((await fetch(origin + "/api/codex-connection/status")).status, 401);
  for (const path of ["/codex-connection", "/development-progress", "/api/codex-connection/status", "/api/development-progress"]) {
    const r = await fetch(origin + path, { headers }); assert.equal(r.status, 200); assert.equal(r.headers.get("cache-control"), "no-store");
    const page = await r.text();
    if (path === "/codex-connection") {
      assert.match(page, /Coreの再起動後は「保存済みアカウントで接続」/);
      assert.ok(!page.includes('id="continue-setup"'), "standalone connection hosts have no project setup route");
    }
  }
  assert.equal(checks + logins + smokes + selections, 0);
  for (const body of [{ executable: "evil" }, { path: "secret" }, { prompt: "arbitrary model prompt" }, { apiKey: "secret" }, null, []]) {
    assert.equal((await fetch(origin + "/api/codex-connection/login", { method: "POST", headers, body: JSON.stringify(body) })).status, 409);
    assert.equal((await fetch(origin + "/api/codex-connection/select", { method: "POST", headers, body: JSON.stringify(body) })).status, 409);
  }
  assert.equal((await fetch(origin + "/api/codex-connection/login", { method: "POST", headers: { ...headers, Origin: "https://evil.invalid" }, body: "{}" })).status, 403);
  assert.equal((await fetch(origin + "/api/codex-connection/login", { method: "POST", headers, body: JSON.stringify({ data: "x".repeat(1100) }) })).status, 409);
  assert.equal(logins, 0);
  assert.equal((await fetch(origin + "/api/codex-connection/select", { method: "POST", headers: { ...headers, Origin: "https://evil.invalid" }, body: "{}" })).status, 403);
  assert.equal((await fetch(origin + "/api/codex-connection/select", { headers })).status, 405);
  assert.equal(selections, 0);
  assert.equal((await fetch(origin + "/api/codex-connection/check", { method: "POST", headers, body: "{}" })).status, 200);
  assert.equal((await fetch(origin + "/api/codex-connection/login", { method: "POST", headers, body: "{}" })).status, 200);
  assert.equal((await fetch(origin + "/api/codex-connection/smoke", { method: "POST", headers, body: '{"model":"fixture-model"}' })).status, 200);
  assert.equal((await fetch(origin + "/api/codex-connection/select", { method: "POST", headers, body: "{}" })).status, 200);
  assert.deepEqual([checks, logins, smokes, selections], [1, 1, 1, 1]);
});
test("progress rate is recomputable and never implies daily-use acceptance while work remains", () => {
  const p = codexReplacementProgress();
  assert.equal(p.total, 28); assert.equal(new Set(p.checkpoints.map(c => c.id)).size, 28);
  assert.equal(p.verified, p.checkpoints.filter(c => c.verified).length);
  assert.equal(p.percent, Math.round(100 * p.verified / p.total)); assert.equal(p.dailyUseAccepted, false);
});
test("login returns to the requested new page; connection configuration is excluded from model environments", () => {
  for (const path of ["/codex-connection", "/development-progress"]) assert.equal(loginReturnTo(path), path);
  assert.equal(loginReturnTo("//evil.invalid/codex-connection"), "/");
  const clean = withoutControlPlaneEnv({ NEGI_CODEX_CONNECTION_ROOT: "private", negi_codex_executable: "private", KEEP: "ok" });
  assert.deepEqual(clean, { KEEP: "ok" });
});

test("an unavailable managed CLI explains the version check only to authenticated operators", async t => {
  const route = createCodexSubscriptionHttp(null,{token:"test-only"},"ebi_auth",()=>true,true,"managed");
  const server = createServer((req,res) => { void route(req,res,new URL(req.url!,"http://localhost")); });
  await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => {server.close()});
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const endpoint = "http://127.0.0.1:" + address.port + "/api/codex-connection/status";
  const denied = await fetch(endpoint);
  assert.equal(denied.status,401);
  assert.doesNotMatch(await denied.text(),/codex\.version/);
  const response = await fetch(endpoint,{headers:{Cookie:"ebi_auth=test-only"}});
  assert.equal(response.status,503);
  assert.match((await response.json()).error,/codex\.version/);
});
