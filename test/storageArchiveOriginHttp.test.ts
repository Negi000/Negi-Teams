import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { Script } from "node:vm";
import { createStorageArchiveOriginHttp } from "../src/server/orchestration/storageArchiveOriginHttp.ts";
import type { LocalArchiveOrigin } from "../src/server/orchestration/storageArchiveOrigin.ts";

test("archive origin HTTP uses cookie auth, same-origin confirmation and server-owned registration", async () => {
  const decision = { requestId: randomUUID(), proofSha256: "a".repeat(64), configurationHash: "b".repeat(64) };
  let reads = 0, previews = 0, writes = 0;
  const service = { status: async () => { reads++; return { state: "unlinked" }; }, settings: async () => { reads++; return { mode: "archive_only" }; },
    conversations: async (offset: number, missingOffset: number) => { reads++; return { offset, missingOffset }; },
    task3: async (id: string) => { reads++; return { mode: "archive_only", taskId: id, canExecute: false }; },
    preview: async () => { previews++; return { decision }; }, apply: async (value: unknown) => { writes++; assert.deepEqual(value, decision); return { saved: true }; } } as unknown as LocalArchiveOrigin;
  assert.throws(() => createStorageArchiveOriginHttp(service, { token: "fixture-token" }, "https://phone.example.invalid/internal"));
  const handler = createStorageArchiveOriginHttp(service, { token: "fixture-token" }, "https://phone.example.invalid");
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://localhost")).then(done => { if (!done) { res.writeHead(404); res.end(); } }); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`, prefix = base + "/api/storage/archive", cookie = "ebi_auth=fixture-token";
  const post = (path: string, body: unknown, extra = {}) => fetch(prefix + path, { method: "POST", headers: { cookie, origin: base, "content-type": "application/json", ...extra }, body: JSON.stringify(body) });
  try {
    const page = await fetch(base + "/storage/archive", { redirect: "manual" }); assert.equal(page.status, 302); assert.equal(page.headers.get("location"), "/login?returnTo=/storage/archive");
    for (const headers of [{}, { authorization: "Bearer fixture-token" }, { cookie: "ebi_auth=wrong" }]) assert.equal((await fetch(prefix, { headers })).status, 401);
    assert.equal(reads, 0);
    const html = await fetch(base + "/storage/archive", { headers: { cookie } }); assert.equal(html.status, 200); assert.equal(html.headers.get("x-frame-options"), "DENY");
    const markup = await html.text(); assert.match(markup, /元のTask3 ID/);
    assert.match(markup, /const mobileFollowUpOrigin="https:\/\/phone\.example\.invalid"/);
    const script = [...markup.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1]!;
    assert.doesNotThrow(() => new Script(script));
    assert.equal((await fetch(prefix, { headers: { cookie } })).headers.get("cache-control"), "no-store"); assert.equal(reads, 1);
    for (const path of ["?archive=other", "/conversations?offset=-1", "/conversations?offset=01", "/conversations?offset=0&offset=3", "/settings?root=other",
      "/task3", "/task3?id=..", "/task3?id=" + decision.requestId + "&root=other", "/task3?id=" + decision.requestId + "&id=" + decision.requestId])
      assert.ok([405, 409].includes((await fetch(prefix + path, { headers: { cookie } })).status));
    assert.equal(reads, 1);
    assert.deepEqual(await (await fetch(prefix + "/conversations?offset=3&missingOffset=6", { headers: { cookie } })).json(), { offset: 3, missingOffset: 6 });
    const task3Path = "/task3?id=" + decision.requestId;
    assert.equal((await fetch(prefix + task3Path)).status, 401);
    assert.equal((await post(task3Path, {})).status, 405);
    assert.deepEqual(await (await fetch(prefix + task3Path, { headers: { cookie } })).json(),
      { mode: "archive_only", taskId: decision.requestId, canExecute: false });
    for (const body of [null, [], { archivePath: "other" }, { mode: "live" }]) assert.equal((await post("/preview", body)).status, 409);
    for (const body of [{ decision }, { confirmed: false, decision }, { confirmed: true, decision: { ...decision, root: "other" } }]) assert.equal((await post("/apply", body)).status, 409);
    assert.equal((await post("/apply", { confirmed: true, decision }, { origin: "https://external.invalid" })).status, 403);
    assert.equal(writes, 0); assert.equal(previews, 0);
    assert.equal((await post("/preview", {})).status, 200); assert.equal(previews, 1);
    assert.equal((await post("/apply", { confirmed: true, decision })).status, 200); assert.equal(writes, 1);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
