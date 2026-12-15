import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import type { LocalStorageConsole, StorageConsoleState } from "../src/server/orchestration/storageConsole.ts";
import { createStorageHttp } from "../src/server/orchestration/storageHttp.ts";

test("Master inspection requires cookie authentication, same origin, exact fields and held maintenance", async () => {
  let calls = 0;
  const state: StorageConsoleState = { maintenance: true, executionHeld: true, startupError: null };
  const service = { inspectMasterTurn: async (workId: string) => { calls++; return { workId, schedulerSettled: false, automaticResend: false }; } } as unknown as LocalStorageConsole;
  const handler = createStorageHttp(service, { token: "fixture-token" }, () => state);
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://localhost")); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`, url = base + "/api/storage/master-turn-inspect";
  const body = JSON.stringify({ workId: "master-00000000-0000-4000-8000-000000000000" });
  const headers = { cookie: "ebi_auth=fixture-token", origin: base, "content-type": "application/json" };
  try {
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, cookie: "" }, body })).status, 401);
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, origin: "https://foreign.invalid" }, body })).status, 403);
    assert.equal((await fetch(url, { headers })).status, 405);
    for (const payload of [{ workId: "x", executable: "foreign" }, { workId: "x", confirmed: true }, { operation: "release" }])
      assert.equal((await fetch(url, { method: "POST", headers, body: JSON.stringify(payload) })).status, 409);
    state.maintenance = false;
    assert.equal((await fetch(url, { method: "POST", headers, body })).status, 409);
    state.maintenance = true; state.executionHeld = false;
    assert.equal((await fetch(url, { method: "POST", headers, body })).status, 409);
    state.executionHeld = true;
    assert.equal(calls, 0);
    const response = await fetch(url, { method: "POST", headers, body });
    assert.equal(response.status, 200); assert.equal(calls, 1);
    assert.equal((await response.json()).schedulerSettled, false);
    assert.equal((await fetch(url + "?workId=x", { method: "POST", headers, body })).status, 409);
    assert.equal(calls, 1);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
