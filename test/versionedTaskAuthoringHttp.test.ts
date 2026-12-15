import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve, relative, isAbsolute, sep } from "node:path";
import { test } from "node:test";
import { createVersionedTaskAuthoringHttp } from "../src/server/orchestration/versionedTaskAuthoringHttp.ts";
import { versionedTaskPlanPageHtml } from "../src/server/orchestration/versionedTaskPlanPage.ts";

const token = "v2-authoring-http-token";
const id = "abcdefab-cdef-4abc-8def-abcdefabcdef";
const previewSha256 = "a".repeat(64);

function review(idValue = id) {
  return {
    draftId: idValue, requestId: idValue, title: "認証付きV2 Task",
    previewSha256, configSha256: "b".repeat(64),
    binding: { roles: {
      coordinator: { selectionSource: "project", profile: { id: "planner", version: 1, model: "planner-model", effort: "high", accountRef: "account-private" } },
      implementer: { selectionSource: "task", profile: { id: "worker", version: 2, model: "worker-model", effort: null, accountRef: "account-private" } },
    } },
    contract: { project: "ebi-project", objective: "目的を確認する", scope: {
      in: ["目的の確認"], out: ["外部公開"], allowedPaths: ["src/example.ts"],
    }, verification: ["npm test"], acceptance: ["一行目\n二行目"], invariants: ["既存の履歴を保持"], escalation: ["競合時に中断"],
      limits: { maxAttempts: 1, timeLimitMinutes: 5 }, sourceNotes: [{ id: "spec", kind: "Spec", version: 2, path: "private/spec", sha256: "e".repeat(64) }] },
    plan: { text: "確認する\n検証する", outputRef: "private/path#sha256=" + "c".repeat(64) },
    proposal: { task: { title: "認証付きV2 Task", objective: "目的を確認する", inScope: ["目的の確認"], outOfScope: ["外部公開"], allowedPaths: ["src/example.ts"], implementationPlan: ["確認する\n表示も確認する", "検証する"] } },
  };
}

async function fixture(options: { service?: boolean; confirmRegistered?: boolean; confirmDelayMs?: number; invalidPreview?: boolean } = {}) {
  const qaRoot = await mkdtemp(join("E:\\Negi-Teams\\.qa-temp", "versioned-task-http-"));
  await mkdir(qaRoot, { recursive: true });
  let reviews = 0, confirms = 0, registered = false;
  let confirmError: Error | null = null, lastOverride: unknown;
  const service = options.service === false ? null : {
    models: async () => ({ choices: [{ profileId: "worker", profileVersion: 2, profileHash: "c".repeat(64), model: "worker-model", effort: null, accountRef: "account-private" }], selected: null, defaultModel: "default-worker", defaultEffort: "medium", mutable: !registered }),
    status: async () => ({ registered, executionStarted: false, config: { runId: `task-${id}` } }),
    review: async (draftId: string, override?: unknown) => { reviews++; lastOverride = override; const result = review(draftId); if (options.invalidPreview) result.contract.acceptance = ["\0"]; return result; },
    confirm: async (draftId: string, expected: string) => {
      confirms++;
      if (options.confirmDelayMs) await new Promise<void>(resolve => setTimeout(resolve, options.confirmDelayMs));
      if (confirmError) throw confirmError;
      assert.equal(draftId, id); assert.equal(expected, previewSha256);
      registered = options.confirmRegistered !== false;
      return { config: { runId: `task-${draftId}`, checkout: "private/checkout" }, configSha256: "d".repeat(64), previewSha256, status: "prepared", executionStarted: false, registered: options.confirmRegistered !== false };
    },
  };
  const handler = createVersionedTaskAuthoringHttp(service, { token });
  const server = createServer(async (req, res) => {
    try { if (!await handler(req, res, new URL(req.url!, `http://${req.headers.host}`))) { res.writeHead(404); res.end(); } }
    catch { if (!res.headersSent) { res.writeHead(500); res.end(); } }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const headers = { cookie: `ebi_auth=${token}`, origin: base };
  return { server, base, headers, calls: () => ({ reviews, confirms }), overrideCall: () => lastOverride, setConfirmError: (error: Error | null) => { confirmError = error; }, cleanup: async () => { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); const delta = relative(resolve("E:\\Negi-Teams\\.qa-temp"), resolve(qaRoot)); assert.ok(delta && !isAbsolute(delta) && delta !== ".." && !delta.startsWith(".." + sep) && delta.startsWith("versioned-task-http-")); await rm(qaRoot, { recursive: true, force: true }); } };
}

test("V2 page requires auth, preserves the canonical login return, and GET never reviews", async () => {
  const f = await fixture();
  try {
    const unauthenticated = await fetch(f.base + "/task-plans/v2?id=" + id, { redirect: "manual" });
    assert.equal(unauthenticated.status, 302);
    assert.equal(unauthenticated.headers.get("location"), "/login?returnTo=%2Ftask-plans%2Fv2%3Fid%3D" + id);
    assert.equal(f.calls().reviews, 0);
    const page = await fetch(f.base + "/task-plans/v2?id=" + id, { headers: f.headers });
    assert.equal(page.status, 200); assert.equal(page.headers.get("cache-control"), "no-store");
    const html = await page.text(); assert.match(html, /Task契約を確認/); assert.match(html, /契約を確認/); assert.match(html, /prefers-reduced-motion/);
    assert.equal(f.calls().reviews, 0);
  } finally { await f.cleanup(); }
});

test("V2 preview is an authenticated same-origin explicit POST with a bounded body", async () => {
  const f = await fixture();
  try {
    const path = "/api/task-plans/v2/" + id + "/preview";
    assert.equal((await fetch(f.base + path, { method: "POST", headers: { ...f.headers, cookie: "wrong" } })).status, 401);
    assert.equal((await fetch(f.base + path, { method: "POST", headers: { ...f.headers, origin: "https://foreign.invalid" } })).status, 403);
    assert.equal((await fetch(f.base + path, { headers: f.headers })).status, 405);
    assert.equal((await fetch(f.base + path, { method: "POST", headers: { ...f.headers, "content-type": "application/json" }, body: JSON.stringify({ extra: true }) })).status, 400);
    const response = await fetch(f.base + path, { method: "POST", headers: f.headers });
    assert.equal(response.status, 200);
    const value = await response.json() as Record<string, unknown>;
    assert.equal(value.schema, "negi-task-authoring-preview/2"); assert.equal(value.title, "認証付きV2 Task");
    assert.deepEqual(value.scope, { in: ["目的の確認"], out: ["外部公開"], allowedPaths: ["src/example.ts"] });
    assert.deepEqual(value.acceptance, ["一行目\n二行目"]); assert.deepEqual(value.invariants, ["既存の履歴を保持"]);
    assert.deepEqual(value.escalation, ["競合時に中断"]); assert.deepEqual(value.limits, { maxAttempts: 1, timeLimitMinutes: 5 });
    assert.deepEqual(value.references, [{ id: "spec", kind: "Spec", version: 2 }]);
    assert.deepEqual(value.plan, ["確認する\n表示も確認する", "検証する"]);
    assert.equal(JSON.stringify(value).includes("private/spec"), false);
    assert.equal(JSON.stringify(value).includes("private/checkout"), false); assert.equal(f.calls().reviews, 1);
    assert.equal((await fetch(f.base + path, { method: "POST", headers: { ...f.headers, "content-type": "text/plain" }, body: "" })).status, 415);
    assert.equal(f.calls().reviews, 1);
  } finally { await f.cleanup(); }
});

test("Task model GET projects opaque eligible pins and preview accepts only an implementer selection", async () => {
  const f = await fixture();
  try {
    const root = f.base + "/api/task-plans/v2/" + id;
    assert.equal((await fetch(root + "/models", { headers: { cookie: "wrong" } })).status, 401);
    assert.equal((await fetch(root + "/models?extra=1", { headers: f.headers })).status, 404);
    assert.equal((await fetch(root + "/models", { method: "POST", headers: f.headers })).status, 405);
    const response = await fetch(root + "/models", { headers: f.headers });
    assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "no-store");
    const value = await response.json() as { choices: Record<string, unknown>[]; mutable: boolean };
    assert.equal(value.mutable, true); assert.equal(JSON.stringify(value).includes("account-private"), false);
    assert.deepEqual(f.calls(), { reviews: 0, confirms: 0 });
    const choice = value.choices[0]!, override = { profileId: choice.profileId, profileVersion: choice.profileVersion, profileHash: choice.profileHash };
    const post = (body: unknown) => fetch(root + "/preview", { method: "POST", headers: { ...f.headers, "content-type": "application/json" }, body: JSON.stringify(body) });
    for (const body of [{ coordinatorOverride: override }, { implementerOverride: { ...override, accountRef: "private" } },
      { implementerOverride: { ...override, profileHash: "bad" } }, { implementerOverride: { ...override, profileVersion: 0 } }, { implementerOverride: "worker" }])
      assert.equal((await post(body)).status, 400);
    assert.equal(f.calls().reviews, 0);
    assert.equal((await post({ implementerOverride: override })).status, 200); assert.deepEqual(f.overrideCall(), override);
    assert.equal((await post({ implementerOverride: null })).status, 200); assert.equal(f.overrideCall(), null);
    assert.equal((await post({})).status, 200); assert.equal(f.overrideCall(), undefined);
  } finally { await f.cleanup(); }
});

test("V2 preview refuses incomplete contract text instead of silently dropping it", async () => {
  const f = await fixture({ invalidPreview: true });
  try {
    assert.equal((await fetch(f.base + "/api/task-plans/v2/" + id + "/preview", { method: "POST", headers: f.headers })).status, 409);
    assert.equal(f.calls().confirms, 0);
  } finally { await f.cleanup(); }
});

test("V2 confirm accepts one exact digest body and returns only safe registration state", async () => {
  const f = await fixture();
  try {
    const path = "/api/task-plans/v2/" + id + "/confirm";
    const valid = { expectedPreviewSha256: previewSha256 };
    for (const body of [JSON.stringify({ ...valid, extra: true }), JSON.stringify({ expectedPreviewSha256: previewSha256.toUpperCase() }), JSON.stringify([])]) {
      assert.equal((await fetch(f.base + path, { method: "POST", headers: { ...f.headers, "content-type": "application/json" }, body })).status, 400);
    }
    const response = await fetch(f.base + path, { method: "POST", headers: { ...f.headers, "content-type": "application/json" }, body: JSON.stringify(valid) });
    assert.equal(response.status, 200);
    const value = await response.json() as Record<string, unknown>;
    assert.deepEqual(value, { schema: "negi-task-authoring-confirmation/2", status: "registered", registered: true, executionStarted: false, runId: `task-${id}` });
    assert.equal(f.calls().confirms, 1); assert.equal(JSON.stringify(value).includes("private"), false);
  } finally { await f.cleanup(); }
});

test("V2 status reconciles saved registration without preview, confirmation or dispatch", async () => {
  const f = await fixture();
  try {
    const path = f.base + "/api/task-plans/v2/" + id;
    assert.equal((await fetch(path + "/status")).status, 401);
    assert.equal((await fetch(path + "/status", { method: "POST", headers: f.headers })).status, 405);
    assert.equal((await (await fetch(path + "/status", { headers: f.headers })).json()).registered, false);
    assert.deepEqual(f.calls(), { reviews: 0, confirms: 0 });
    await fetch(path + "/confirm", { method: "POST", headers: { ...f.headers, "content-type": "application/json" }, body: JSON.stringify({ expectedPreviewSha256: previewSha256 }) });
    const state = await (await fetch(path + "/status", { headers: f.headers })).json();
    assert.equal(state.registered, true); assert.equal(state.runId, `task-${id}`); assert.equal(state.executionStarted, false);
    assert.deepEqual(f.calls(), { reviews: 0, confirms: 1 });
  } finally { await f.cleanup(); }
});

test("V2 concurrent confirmation admits one service call", async () => {
  const f = await fixture({ confirmDelayMs: 60 });
  try {
    const path = f.base + "/api/task-plans/v2/" + id + "/confirm";
    const request = () => fetch(path, { method: "POST", headers: { ...f.headers, "content-type": "application/json" }, body: JSON.stringify({ expectedPreviewSha256: previewSha256 }) });
    const responses = await Promise.all([request(), request()]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    assert.equal(f.calls().confirms, 1);
  } finally { await f.cleanup(); }
});

test("V2 stale confirmation is safe and requires a fresh preview", async () => {
  const f = await fixture();
  try {
    f.setConfirmError(new Error("PRIVATE_STALE_DETAILS"));
    const response = await fetch(f.base + "/api/task-plans/v2/" + id + "/confirm", { method: "POST", headers: { ...f.headers, "content-type": "application/json" }, body: JSON.stringify({ expectedPreviewSha256: previewSha256 }) });
    assert.equal(response.status, 409); const body = await response.text(); assert.match(body, /もう一度/); assert.doesNotMatch(body, /PRIVATE_STALE_DETAILS|private/);
  } finally { await f.cleanup(); }
});

test("V2 absent opt-in is unavailable and malformed paths do not call the service", async () => {
  const absent = await fixture({ service: false });
  try {
    assert.equal((await fetch(absent.base + "/task-plans/v2?id=" + id)).status, 503);
    assert.equal((await fetch(absent.base + "/api/task-plans/v2/" + id + "/preview", { method: "POST", headers: absent.headers })).status, 503);
  } finally { await absent.cleanup(); }
  const f = await fixture();
  try {
    assert.equal((await fetch(f.base + "/api/task-plans/v2/" + id.toUpperCase() + "/preview", { method: "POST", headers: f.headers })).status, 404);
    assert.equal((await fetch(f.base + "/api/task-plans/v2/" + randomUUID() + "/unknown", { method: "POST", headers: f.headers })).status, 404);
    assert.equal(f.calls().reviews, 0); assert.equal(f.calls().confirms, 0);
  } finally { await f.cleanup(); }
});

test("V2 page source keeps confirmation explicit and avoids internal artifact rendering", () => {
  const html = versionedTaskPlanPageHtml(id);
  assert.match(html, /v2-confirm-check/); assert.match(html, /v2-confirm/); assert.match(html, /契約案の内容を確認/);
  assert.match(html, /prefers-reduced-motion/); assert.match(html, /認証済みのTask一覧を開く/);
  assert.doesNotMatch(html, /innerHTML/); assert.doesNotMatch(html, /checkout|accountRef|configSha256/);
});
