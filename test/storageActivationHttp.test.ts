import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createStorageHttp } from "../src/server/orchestration/storageHttp.ts";
import type { LocalStorageConsole, StorageConsoleState } from "../src/server/orchestration/storageConsole.ts";
import { readHostActivation } from "../src/shared/hostActivation.ts";

test("activation is an authenticated host observation and never enters the storage audit or writers", async () => {
  let audits = 0, writes = 0, observations = 0;
  let state: StorageConsoleState = { maintenance: false, executionHeld: true, startupError: null };
  const service = { status: async () => { audits++; return { marker: "full-audit" }; },
    preview: async () => { writes++; }, apply: async () => { writes++; } } as unknown as LocalStorageConsole;
  const handler = createStorageHttp(service, { token: "fixture-token" }, () => {
    observations++; return { ...state, privatePath: "C:/private", token: "must-not-leak", canApply: true };
  });
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://localhost")); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const path = base + "/api/storage/activation", headers = { cookie: "ebi_auth=fixture-token" };
  try {
    for (const extra of [{}, { authorization: "Bearer fixture-token" }, { cookie: "ebi_auth=wrong" }])
      assert.equal((await fetch(path, { headers: extra })).status, 401);
    assert.equal(observations, 0);
    assert.equal((await fetch(path, { headers, method: "POST" })).status, 405);
    assert.equal((await fetch(path + "?mode=ready", { headers })).status, 400);
    assert.equal(observations, 0);
    for (const [value, phase] of [
      [{ maintenance: false, executionHeld: true, startupError: null }, "warming"],
      [{ maintenance: false, executionHeld: true, startupError: "Private failure C:/secret" }, "held"],
      [{ maintenance: true, executionHeld: true, startupError: null }, "maintenance"],
      [{ maintenance: false, executionHeld: false, startupError: null }, "ready"],
      [{ maintenance: false, executionHeld: false, startupError: null, storageMode: "invalid" }, "held"],
    ] as const) {
      state = value;
      const response = await fetch(path, { headers });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.deepEqual(readHostActivation(await response.json()), { schema: "negi-host-activation/1", phase });
      assert.equal(audits, 0); assert.equal(writes, 0);
    }
    const full = await fetch(base + "/api/storage", { headers });
    assert.equal((await full.json()).marker, "full-audit");
    assert.equal(audits, 1); assert.equal(writes, 0);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("activation requires a configured token and malformed observations cannot enable a client", async () => {
  let calls = 0;
  const handler = createStorageHttp(null, {}, () => { calls++; throw Error("must not run"); });
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://localhost")); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/storage/activation`);
    assert.equal(response.status, 503); assert.equal(calls, 0);
    for (const raw of [null, [], { phase: "ready" }, { schema: "negi-host-activation/1", phase: "unknown" },
      { schema: "negi-host-activation/1", phase: "ready", canApply: true }]) assert.throws(() => readHostActivation(raw));
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
