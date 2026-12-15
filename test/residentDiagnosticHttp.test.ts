import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import { Script } from "node:vm";
import { createResidentDiagnosticHttp } from "../src/server/orchestration/residentDiagnosticHttp.ts";
import { projectSetupPageHtml } from "../src/server/orchestration/projectSetupPage.ts";

type Inspection = Awaited<ReturnType<typeof import("../src/server/master/residentDiagnosticRuntimePackage.ts").inspectResidentDiagnosticRuntimePackage>>;
const inspection = (packageVerified = true): Inspection => ({
  schema: "negi-resident-diagnostic-package-status/1", packageId: "test-package", packageVerified,
  registered: false, executionEnabled: false, modelTurnsEnabled: false, runtimeInstalled: false,
  accountProvenanceVerified: false, defaultNativeLaunchHold: true, reason: packageVerified ? null : "private-path-and-secret",
});

async function fixture(t: TestContext, inspect: () => Promise<Inspection>, token: string | null = "synthetic-diagnostic-token") {
  const handler = createResidentDiagnosticHttp({ token }, inspect);
  const server = createServer((req, res) => {
    void handler(req, res, new URL(req.url!, "http://localhost")).then(handled => {
      if (!handled) { res.writeHead(404); res.end(); }
    }).catch(() => { res.writeHead(500); res.end(); });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    request: (path = "", options: { method?: string; body?: string; headers?: Record<string, string> } = {}) => fetch(
      origin + "/api/setup/resident-diagnostic" + path, {
        method: options.method ?? "GET", signal: AbortSignal.timeout(5000),
        headers: { Cookie: "ebi_auth=synthetic-diagnostic-token", Origin: origin, "Content-Type": "application/json", ...options.headers },
        ...(options.body === undefined ? {} : { body: options.body }),
      }),
  };
}

function held(value: Record<string, unknown>): void {
  for (const field of ["registered", "executionEnabled", "modelTurnsEnabled", "runtimeInstalled", "accountProvenanceVerified"]) assert.equal(value[field], false);
  assert.equal(value.defaultNativeLaunchHold, true);
}

test("diagnostic status requires browser authentication and never scans on GET", async t => {
  let calls = 0;
  const f = await fixture(t, async () => { calls++; return inspection(); });
  const unauthenticated: Record<string, string>[] = [{ Cookie: "" }, { Cookie: "ebi_auth=wrong" }, { Cookie: "", Authorization: "Bearer synthetic-diagnostic-token" }];
  for (const headers of unauthenticated) {
    assert.equal((await f.request("", { headers })).status, 401);
  }
  const response = await f.request(); assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const data = await response.json(); assert.equal(data.phase, "not_checked"); assert.equal(data.checkedAt, null); held(data);
  assert.equal((await f.request("?executable=forbidden")).status, 400);
  assert.equal((await f.request("/check")).status, 405);
  assert.equal((await f.request("", { method: "POST", body: "{}" })).status, 405);
  assert.equal((await f.request("/unknown")).status, 404);
  assert.equal(calls, 0);
});

test("unconfigured authentication cannot invoke even a file diagnostic", async t => {
  let calls = 0; const f = await fixture(t, async () => { calls++; return inspection(); }, null);
  assert.equal((await f.request()).status, 503);
  assert.equal((await f.request("/check", { method: "POST", body: "{}" })).status, 503);
  assert.equal(calls, 0);
});

test("diagnostic scans require same-origin JSON without any authority or path input", async t => {
  let calls = 0; const f = await fixture(t, async () => { calls++; return inspection(); });
  for (const origin of ["", "null", "https://foreign.invalid", "http://[invalid"]) {
    assert.equal((await f.request("/check", { method: "POST", body: "{}", headers: { Origin: origin } })).status, 403);
  }
  assert.equal((await f.request("/check", { method: "POST", body: "{}", headers: { Cookie: "" } })).status, 401);
  assert.equal((await f.request("/check", { method: "POST", body: "{}", headers: { "Content-Type": "application/json-not-json" } })).status, 400);
  for (const body of ["", "null", "[]", "1", "{", '{"executable":"D:/foreign.exe"}', '{"env":{"HOME":"foreign"}}', '{"executionEnabled":true}', '{"data":"' + "x".repeat(150) + '"}']) {
    assert.equal((await f.request("/check", { method: "POST", body })).status, 400);
  }
  assert.equal((await f.request("/check?path=forbidden", { method: "POST", body: "{}" })).status, 400);
  assert.equal(calls, 0);
});

test("successful file verification stays held and every explicit check observes fresh state", async t => {
  let calls = 0; const f = await fixture(t, async () => inspection(++calls === 1));
  const first = await f.request("/check", { method: "POST", body: "{}" });
  assert.equal(first.status, 200); const data = await first.json(); held(data);
  assert.equal(data.packageVerified, true); assert.equal(data.phase, "verified"); assert(Number.isFinite(Date.parse(data.checkedAt)));
  assert.equal((await (await f.request()).json()).phase, "verified"); assert.equal(calls, 1);
  const second = await (await f.request("/check", { method: "POST", body: "{}" })).json();
  assert.equal(second.phase, "unavailable"); assert.equal(second.packageVerified, false); held(second); assert.equal(calls, 2);
  assert(!JSON.stringify(second).includes("private-path-and-secret")); assert(!("packageId" in second));
});

test("overlapping browser checks perform one scan and expose a cheap in-progress status", async t => {
  let release!: (value: Inspection) => void, started!: () => void, calls = 0;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const pending = new Promise<Inspection>(resolve => { release = resolve; });
  const f = await fixture(t, async () => { calls++; started(); return pending; });
  const first = f.request("/check", { method: "POST", body: "{}" }); await entered;
  try {
    const status = await (await f.request()).json(); assert.equal(status.phase, "checking"); assert.equal(status.checkedAt, null); held(status);
    assert.equal((await f.request("/check", { method: "POST", body: "{}" })).status, 409); assert.equal(calls, 1);
  } finally { release(inspection()); }
  const result = await (await first).json(); assert.equal(result.phase, "verified"); held(result);
});

test("throwing or contradictory inspectors cannot publish secrets or enable execution", async t => {
  for (const inspect of [async () => { throw Error("C:/private/auth.json secret"); }, async () => ({ ...inspection(), executionEnabled: true } as unknown as Inspection)]) {
    const f = await fixture(t, inspect);
    const data = await (await f.request("/check", { method: "POST", body: "{}" })).json();
    assert.equal(data.phase, "unavailable"); held(data);
    assert(!JSON.stringify(data).includes("private")); assert(!JSON.stringify(data).includes("secret"));
  }
});

test("setup contains one isolated manual diagnostic component with valid inline scripts", () => {
  const html = projectSetupPageHtml();
  assert.equal(html.split('id="resident-diagnostic-check"').length - 1, 1);
  assert(html.includes("通常の統括起動は保留中")); assert(html.includes("ファイルの確認が済んでも起動は有効になりません"));
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]; assert(scripts.length > 0);
  for (const [, source] of scripts) new Script(source);
});
