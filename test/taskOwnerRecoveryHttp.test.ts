import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { test } from "node:test";
import { createTaskHttp } from "../src/server/orchestration/taskHttp.ts";
import type { LocalTaskService } from "../src/server/orchestration/taskService.ts";
import type { TaskOwnerRecoveryPreview, TaskOwnerRecoveryResult } from "../src/shared/taskOwnerRecovery.ts";

const token = "owner-recovery-http-token";
const configSha256 = "a".repeat(64);
const sourceSha256 = "b".repeat(64);

async function fixture() {
  let preview: TaskOwnerRecoveryPreview = {
    schema: "negi-task-owner-recovery-preview/1", runId: "task-owner-http", configSha256,
    enabled: true, status: "recoverable", outcome: "verified", sourceSha256,
    note: "元の実行記録と署名済み結果を確認できます。復旧を実行できます。",
  };
  let previewCalls = 0, recoverCalls = 0;
  const service = {
    list: () => [{ id: preview.runId, title: "Owner recovery fixture" }],
    snapshot: async () => { throw Error("PRIVATE_SNAPSHOT_FAILURE"); },
    capacitySnapshot: async () => ({}),
    resultNotifications: async () => [],
    ownerRecovery: async () => { previewCalls++; return structuredClone(preview); },
    recoverOwnerRequest: async (_id: string, config: string, source: string): Promise<TaskOwnerRecoveryResult> => {
      recoverCalls++;
      if (config !== configSha256 || source !== sourceSha256) throw Error("PRIVATE_STALE_DIGEST_DETAILS");
      preview = { ...preview, status: "recovered", note: "元の実行結果と実行枠の復旧を確認しました。" };
      return { schema: "negi-task-owner-recovery-result/1", runId: preview.runId, configSha256,
        status: "recovered", outcome: "verified", schedulerChanged: recoverCalls === 1 };
    },
  } as unknown as LocalTaskService;
  const handler = createTaskHttp(service, { token });
  const server = createServer(async (req, res) => {
    try {
      if (!await handler(req, res, new URL(req.url!, `http://${req.headers.host}`))) {
        res.writeHead(404); res.end();
      }
    } catch { res.writeHead(500); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`, path = `/api/tasks/${preview.runId}`;
  const headers = { cookie: `ebi_auth=${token}`, origin: url, "content-type": "application/json" };
  return { server, url, path, headers, get: (suffix = "", authenticated = true) => fetch(url + path + "/owner-recovery" + suffix, {
      headers: { ...headers, cookie: authenticated ? `ebi_auth=${token}` : "" },
    }),
    post: (value: unknown, suffix = "", origin = url, cookie = token) => fetch(url + path + "/recover-owner" + suffix, {
      method: "POST", headers: { ...headers, origin, cookie: `ebi_auth=${cookie}` }, body: JSON.stringify(value),
    }), calls: () => ({ preview: previewCalls, recover: recoverCalls }), setPreview: (value: TaskOwnerRecoveryPreview) => { preview = value; } };
}

test("owner recovery HTTP exposes the safe projection and enforces exact authenticated requests", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.get("", false)).status, 401);
    const previewResponse = await f.get();
    assert.equal(previewResponse.status, 200);
    const preview = await previewResponse.json() as Record<string, unknown>;
    assert.deepEqual(Object.keys(preview).sort(), ["configSha256", "enabled", "note", "outcome", "runId", "schema", "sourceSha256", "status"].sort());
    assert.equal(preview.schema, "negi-task-owner-recovery-preview/1");
    assert.equal(preview.status, "recoverable");
    assert.equal(JSON.stringify(preview).match(/ownerId|evidenceRef|requiredRoles|native|PRIVATE|root|path/i), null);
    assert.equal((await f.get()).status, 200);
    assert.equal(f.calls().preview, 2);

    for (const suffix of ["?extra=1", "?x=1&x=2"])
      assert.equal((await f.get(suffix)).status, 409);
  } finally { await new Promise<void>(resolve => (f.server as Server).close(() => resolve())); }
});

test("owner recovery HTTP accepts only same-origin exact digests and returns the repeated safe result", async () => {
  const f = await fixture();
  const input = { configSha256, sourceSha256 };
  try {
    assert.equal((await f.post(input, "", "https://foreign.invalid")).status, 403);
    assert.equal((await f.post(input, "", f.url, "wrong-token")).status, 401);
    for (const value of [
      { ...input, extra: true },
      { configSha256: configSha256.toUpperCase(), sourceSha256 },
      { configSha256, sourceSha256: sourceSha256.toUpperCase() },
      { configSha256: "0".repeat(64), sourceSha256 },
    ]) {
      const response = await f.post(value);
      assert.equal(response.status, 409);
      assert.doesNotMatch(await response.text(), /PRIVATE_STALE_DIGEST_DETAILS|root|evidenceRef|requiredRoles|native/i);
    }
    assert.equal((await f.post(input, "?retry=1")).status, 409);
    const first = await f.post(input); assert.equal(first.status, 200);
    assert.deepEqual(Object.keys(await first.json()).sort(), ["configSha256", "outcome", "runId", "schedulerChanged", "schema", "status"].sort());
    const repeated = await f.post(input); assert.equal(repeated.status, 200);
    assert.equal((await repeated.json()).schedulerChanged, false);
    const after = await f.get(); assert.equal(after.status, 200);
    const preview = await after.json() as TaskOwnerRecoveryPreview;
    assert.equal(preview.status, "recovered"); assert.equal(preview.sourceSha256, sourceSha256);
    assert.equal(f.calls().recover, 3);
  } finally { await new Promise<void>(resolve => (f.server as Server).close(() => resolve())); }
});

test("owner recovery HTTP preserves an unknown held projection without private details", async () => {
  const f = await fixture();
  f.setPreview({ schema: "negi-task-owner-recovery-preview/1", runId: "task-owner-http", configSha256,
    enabled: true, status: "held", outcome: null, sourceSha256: null,
    note: "元の実行記録を安全に照合できないため、復旧を保留しています。" });
  try {
    const response = await f.get(); assert.equal(response.status, 200);
    const value = await response.json() as TaskOwnerRecoveryPreview;
    assert.equal(value.status, "held"); assert.equal(value.outcome, null); assert.equal(value.sourceSha256, null);
    assert.doesNotMatch(JSON.stringify(value), /PRIVATE|root|path|ownerId|evidenceRef|requiredRoles|native/i);
  } finally { await new Promise<void>(resolve => (f.server as Server).close(() => resolve())); }
});
