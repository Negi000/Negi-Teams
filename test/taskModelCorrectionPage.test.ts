import assert from "node:assert/strict";
import test from "node:test";
import { createContext, runInContext, Script } from "node:vm";
import { taskModelCorrectionPageHtml } from "../src/server/orchestration/taskModelCorrectionPage.ts";

class Element {
  textContent = "";
  hidden = false;
  disabled = false;
  checked = false;
  href = "";
  className = "";
  style: Record<string, string> = {};
  children: Element[] = [];
  onclick?: () => void;
  onchange?: () => void;

  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.children = children; }
  removeAttribute(name: string) { if (name === "href") this.href = ""; }
  focus() {}
}

type RequestRecord = {
  url: string;
  options: Record<string, unknown>;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
};

const requestId = "00000000-0000-4000-8000-000000000001";
const generatedRequestId = "00000000-0000-4000-8000-000000000002";
const generatedOperationId = "00000000-0000-4000-8000-000000000003";

function fixture(query = "?run=task-fixture") {
  const elements = new Map<string, Element>();
  const document = {
    getElementById(id: string) {
      let value = elements.get(id);
      if (!value) { value = new Element(); elements.set(id, value); }
      return value;
    },
    createElement() { return new Element(); },
  };
  const requests: RequestRecord[] = [];
  const location = { search: query };
  const context = createContext({
    document,
    URLSearchParams,
    location,
    encodeURIComponent,
    history: { replaceState(_state: unknown, _title: string, url: string) { location.search = url.slice(url.indexOf("?")); } },
    crypto: { randomUUID: () => location.search.includes("requestId=") ? generatedOperationId : generatedRequestId },
    fetch(url: string, options: Record<string, unknown>) {
      return new Promise((resolve, reject) => requests.push({ url, options, resolve, reject }));
    },
  });
  const html = taskModelCorrectionPageHtml();
  const source = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1].replace(/\nvoid load\(\);\s*$/, "");
  new Script(source).runInContext(context);
  return { context, requests, el: (id: string) => document.getElementById(id), location, html };
}

function response(value: unknown, ok = true) {
  return { ok, json: async () => value };
}

function sourcePreview(runId = "task-fixture") {
  return {
    schema: "negi-task-model-correction-preview/1",
    runId,
    sourceSha256: "c".repeat(64),
    revision: 4,
    artifactSha256: "a".repeat(64),
    objective: "修正対象の目的",
    allowedPaths: ["src/feature.ts"],
    feedback: [{ id: "feedback-1", kind: "correction", scope: "current_task", text: "表示を確認してください" }],
    requested: { providerId: "provider-fixture", model: "model-fixture", effort: "medium" },
  };
}

function state(status: string, id = requestId, extra: Record<string, unknown> = {}) {
  return {
    schema: "negi-task-model-correction-state/1",
    runId: "task-fixture",
    requestId: id,
    status,
    note: "保存済みの修正状態です。",
    modelTurnStarted: status !== "queued" ? true : false,
    fixedChecksPassed: ["edited", "ready_for_adoption", "published"].includes(status) ? true : null,
    revision: ["edited", "ready_for_adoption", "published"].includes(status) ? 5 : null,
    reviewId: status === "published" ? "review-fixture" : null,
    canStop: ["queued", "editing", "checking", "checks_queued"].includes(status),
    canResume: status === "needs_reconciliation",
    ...extra,
  };
}

function adoptionPreview() {
  return {
    schema: "negi-task-model-correction-adoption-preview/1",
    runId: "task-fixture",
    requestId,
    previewSha256: "d".repeat(64),
    revision: 5,
    artifactSha256: "b".repeat(64),
    patch: "diff --git a/src/feature.ts b/src/feature.ts\n+safe change",
    files: [{ path: "src/feature.ts", sha256: "b".repeat(64), newText: null }],
    feedback: [{ id: "feedback-1", text: "表示を確認してください" }],
    requested: { providerId: "provider-fixture", model: "model-fixture", effort: "medium" },
    fixedChecksPassed: true,
    humanAcceptance: null,
  };
}

function restorePreview() {
  return {
    schema: "negi-task-model-correction-restore-preview/1",
    runId: "task-fixture",
    requestId,
    previewSha256: "e".repeat(64),
    candidatePatch: "diff --git a/src/feature.ts b/src/feature.ts\n-current\n+candidate",
    originalPatch: "diff --git a/src/feature.ts b/src/feature.ts\n-candidate\n+original",
    files: [
      { path: "src/feature.ts", candidateSha256: "c".repeat(64), originalSha256: "a".repeat(64), candidateBytes: 9, originalBytes: 10,
        candidateText: "candidate", originalText: "original", candidateTextStatus: "text", originalTextStatus: "text" },
      { path: "src/removed.ts", candidateSha256: null, originalSha256: "b".repeat(64), candidateBytes: null, originalBytes: 4,
        candidateText: null, originalText: "old", candidateTextStatus: "absent", originalTextStatus: "text" },
      { path: "src/large.bin", candidateSha256: "d".repeat(64), originalSha256: "f".repeat(64), candidateBytes: 5000000, originalBytes: 5000000,
        candidateText: null, originalText: null, candidateTextStatus: "binary", originalTextStatus: "too_large" },
    ],
  };
}

function restoreState(status = "queued", id = generatedOperationId, extra: Record<string, unknown> = {}) {
  return {
    schema: "negi-task-model-correction-restore-state/1",
    runId: "task-fixture",
    requestId,
    operationId: id,
    previewSha256: "e".repeat(64),
    status,
    note: "保存済みの復元状態です。",
    canResume: status === "queued",
    canCancel: status === "queued",
    canStartNew: status === "restored",
    ...extra,
  };
}

function resolve(request: RequestRecord, value: unknown) { request.resolve(response(value)); }
function allText(value: Element): string { return [value.textContent, ...value.children.map(allText)].join(" "); }
function tick() { return new Promise<void>(resolveTick => setImmediate(resolveTick)); }

test("initial correction load observes state first, then reads source preview with authenticated GETs", async () => {
  const f = fixture();
  const pending = runInContext("load()", f.context) as Promise<void>;
  assert.equal(f.requests[0].url, "/api/tasks/task-fixture/model-correction");
  assert.equal(f.requests[0].options.method, undefined);
  assert.equal(f.requests[0].options.credentials, "same-origin");
  resolve(f.requests[0], null);
  await tick();
  assert.equal(f.requests[1].url, "/api/tasks/task-fixture/model-correction-preview");
  assert.equal(f.requests[1].options.method, undefined);
  assert.equal(f.requests[1].options.credentials, "same-origin");
  resolve(f.requests[1], sourcePreview());
  await pending;
  assert.equal(f.el("source-preview").hidden, false);
  assert.equal(f.el("start-action").hidden, false);
});

test("start fixes a UUID in the URL before sending the exact source hash payload", async () => {
  const f = fixture();
  const pending = runInContext("load()", f.context) as Promise<void>;
  resolve(f.requests[0], null);
  await tick();
  resolve(f.requests[1], sourcePreview());
  await pending;
  const started = runInContext("start()", f.context) as Promise<void>;
  assert.match(f.location.search, new RegExp("requestId=" + generatedRequestId));
  const post = f.requests[2];
  assert.equal(post.url, "/api/tasks/task-fixture/model-correction-start");
  assert.equal(post.options.method, "POST");
  assert.equal(post.options.credentials, "same-origin");
  assert.deepEqual(JSON.parse(post.options.body as string), { requestId: generatedRequestId, sourceSha256: "c".repeat(64) });
  resolve(post, state("queued", generatedRequestId));
  await started;
});

test("lost start acknowledgement preserves the request ID and refresh only performs GET", async () => {
  const f = fixture();
  const pending = runInContext("load()", f.context) as Promise<void>;
  resolve(f.requests[0], null);
  await tick();
  resolve(f.requests[1], sourcePreview());
  await pending;
  const started = runInContext("start()", f.context) as Promise<void>;
  const post = f.requests[2];
  post.resolve({ ok: true, json: async () => { throw Error("lost acknowledgement"); } });
  await started;
  assert.equal(f.requests.filter(item => item.options.method === "POST").length, 1);
  assert.match(f.location.search, new RegExp("requestId=" + generatedRequestId));
  assert.match(f.el("error").textContent, /再送せず/);
  const refresh = runInContext("load()", f.context) as Promise<void>;
  assert.equal(f.requests[3].url, "/api/tasks/task-fixture/model-correction?requestId=" + generatedRequestId);
  assert.equal(f.requests[3].options.method, undefined);
  resolve(f.requests[3], state("queued", generatedRequestId));
  await refresh;
  assert.equal(f.requests.filter(item => item.options.method === "POST").length, 1);
  assert.equal(f.el("source-preview").hidden, true);
});

test("a newer hold response clears an older source preview and stale response cannot restore it", async () => {
  const f = fixture();
  f.context.payload = sourcePreview();
  runInContext("renderSource(payload)", f.context);
  const first = runInContext("load()", f.context) as Promise<void>;
  const second = runInContext("load()", f.context) as Promise<void>;
  assert.equal(f.requests.length, 2);
  resolve(f.requests[1], state("needs_reconciliation"));
  await second;
  assert.equal(f.el("source-preview").hidden, true);
  resolve(f.requests[0], null);
  await first;
  assert.equal(f.el("source-preview").hidden, true);
  assert.equal(f.el("adoption-preview").hidden, true);
});

test("source feedback and adoption patch are rendered as text", () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  f.context.payload = { ...sourcePreview(), feedback: [{ id: "feedback-1", kind: "correction", scope: "current_task", text: "<img src=x onerror=alert(1)>" }] };
  runInContext("renderSource(payload)", f.context);
  assert.match(allText(f.el("source-feedback")), /<img src=x onerror=alert\(1\)>/);
  assert.equal(f.el("source-feedback").children.length, 1);
  f.context.current = state("ready_for_adoption");
  runInContext("renderState(current)", f.context);
  f.context.payload = { ...adoptionPreview(), patch: "<script>alert(1)</script>\n+changed" , files: [{ path: "src/<svg onload=alert(1)>.ts", sha256: "b".repeat(64), newText: "<script>new file</script>" }], feedback: [{ id: "feedback-1", text: "<b>unsafe</b>" }] };
  runInContext("renderAdoption(payload)", f.context);
  assert.equal(f.el("adoption-patch").textContent, "<script>alert(1)</script>\n+changed");
  assert.match(allText(f.el("adoption-files")), /<svg onload=alert\(1\)>/);
  assert.match(allText(f.el("adoption-new-files")), /<script>new file<\/script>/);
  assert.match(allText(f.el("adoption-feedback")), /<b>unsafe<\/b>/);
});

test("adoption requires the checkbox, sends the exact preview hash, and links to the published Review", async () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  f.context.current = state("ready_for_adoption");
  runInContext("renderState(current)", f.context);
  assert.equal(f.el("adoption-preview-action").hidden, false);
  const preview = runInContext("previewAdoption()", f.context) as Promise<void>;
  assert.equal(f.requests[0].url, "/api/tasks/task-fixture/model-correction-adoption-preview?requestId=" + requestId);
  assert.equal(f.requests[0].options.method, undefined);
  resolve(f.requests[0], adoptionPreview());
  await preview;
  assert.equal(f.el("adoption-preview").hidden, false);
  assert.equal(f.el("adopt-action").disabled, true);
  f.el("adopt-confirm").checked = true;
  f.el("adopt-confirm").onchange?.();
  assert.equal(f.el("adopt-action").disabled, false);
  const adopt = runInContext("action('adopt')", f.context) as Promise<void>;
  const post = f.requests[1];
  assert.equal(post.url, "/api/tasks/task-fixture/model-correction-adopt");
  assert.equal(post.options.method, "POST");
  assert.deepEqual(JSON.parse(post.options.body as string), { requestId, previewSha256: "d".repeat(64) });
  resolve(post, state("published"));
  await adopt;
  assert.equal(f.el("review-link").hidden, false);
  assert.equal(f.el("review-link").href, "/reviews?case=review-fixture");
  assert.equal(f.el("adoption-preview").hidden, true);
});

test("invalid run and request IDs fail before any request is sent", async () => {
  const badRun = fixture("?run=../other");
  await runInContext("load()", badRun.context);
  assert.equal(badRun.requests.length, 0);
  assert.match(badRun.el("error").textContent, /Task画面から/);
  const badRequest = fixture("?run=task-fixture&requestId=not-a-uuid");
  await runInContext("load()", badRequest.context);
  assert.equal(badRequest.requests.length, 0);
  assert.match(badRequest.el("error").textContent, /Task画面から/);
});

test("new correction after a known terminal request needs a fresh preview and never resends on preview failure", async () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  f.context.current = state("cancelled", requestId, { canResume: false, canStop: false });
  runInContext("renderState(current)", f.context);
  assert.equal(f.el("new-action").hidden, false);
  const first = runInContext("newSource()", f.context) as Promise<void>;
  assert.equal(f.requests[0].url, "/api/tasks/task-fixture/model-correction-preview");
  f.requests[0].resolve(response({ error: "元成果を確認できません" }, false));
  await first;
  assert.match(f.location.search, new RegExp(requestId));
  assert.equal(f.el("new-action").hidden, false);
  const second = runInContext("newSource()", f.context) as Promise<void>;
  resolve(f.requests[1], sourcePreview());
  await second;
  assert.equal(f.location.search, "?run=task-fixture");
  assert.equal(f.el("start-action").hidden, false);
  assert.equal(f.requests.filter(item => item.options.method === "POST").length, 0);
});

test("post-edit check failures have no misleading new correction action; partial preparation can explicitly resume", () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  for (const status of ["failed", "published"]) {
    f.context.current = state(status, requestId, { modelTurnStarted: true }); runInContext("renderState(current)", f.context);
    assert.equal(f.el("new-action").hidden, true);
  }
  f.context.current = state("preparation_pending", requestId, { modelTurnStarted: true, fixedChecksPassed: true, canResume: true });
  runInContext("renderState(current)", f.context); assert.equal(f.el("resume-action").hidden, false); assert.equal(f.el("adoption-preview-action").hidden, true);
  assert.equal(f.el("state-chip").textContent, "再開待ち");
  f.context.current = state("checks_queued", requestId, { modelTurnStarted: true, canResume: true, canStop: false });
  runInContext("renderState(current)", f.context);
  assert.equal(f.el("state-chip").textContent, "再開待ち");
  assert.equal(f.el("stop-action").hidden, true); assert.equal(f.el("resume-action").hidden, false);
  f.context.current = state("checks_queued", requestId, { modelTurnStarted: true, canResume: true, canStop: true });
  runInContext("renderState(current)", f.context); assert.equal(f.el("state-chip").textContent, "順番待ち");
});

test("failure restoration is offered only after a model turn, and never for known no-turn or published states", async () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  for (const value of [
    state("failed", requestId, { modelTurnStarted: true, canStop: false, canResume: false }),
    state("failed", requestId, { modelTurnStarted: false, canStop: false, canResume: false }),
    state("published", requestId, { modelTurnStarted: true, canStop: false, canResume: false }),
  ]) {
    f.context.value = value;
    runInContext("renderState(value)", f.context);
    assert.equal(f.el("restore-preview-action").hidden, value.modelTurnStarted !== true || value.status === "published");
  }
  const noTurn = fixture("?run=task-fixture&requestId=" + requestId);
  const pending = runInContext("load()", noTurn.context) as Promise<void>;
  resolve(noTurn.requests[0], state("failed", requestId, { modelTurnStarted: false, canStop: false, canResume: false }));
  await pending;
  assert.equal(noTurn.requests.length, 1);
  assert.equal(noTurn.el("restore-preview-action").hidden, true);
});

test("restore preview is read-only, renders exact affected files, and requires confirmation before the async start", async () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  f.context.current = state("failed", requestId, { modelTurnStarted: true, canStop: false, canResume: false });
  runInContext("renderState(current)", f.context);
  const previewRequest = runInContext("previewRestore()", f.context) as Promise<void>;
  assert.equal(f.requests[0].url, "/api/tasks/task-fixture/model-correction-restore-preview?requestId=" + requestId);
  assert.equal(f.requests[0].options.method, undefined);
  resolve(f.requests[0], restorePreview());
  await previewRequest;
  assert.equal(f.el("restore-preview").hidden, false);
  assert.equal(f.el("restore-details").hidden, false);
  assert.equal(f.el("restore-candidate-patch").textContent, restorePreview().candidatePatch);
  assert.equal(f.el("restore-original-patch").textContent, restorePreview().originalPatch);
  assert.equal(f.el("restore-files").children.length, 3);
  assert.match(allText(f.el("restore-files")), /src\/feature\.ts/);
  assert.match(allText(f.el("restore-files")), /バイナリのため本文は表示できません/);
  assert.match(allText(f.el("restore-files")), /ファイルが大きいため本文は表示できません/);
  assert.equal(f.el("restore-start-action").disabled, true);
  await runInContext("restoreAction('start')", f.context);
  assert.equal(f.requests.filter(item => item.options.method === "POST").length, 0);
  f.el("restore-confirm").checked = true;
  f.el("restore-confirm").onchange?.();
  assert.equal(f.el("restore-start-action").disabled, false);
  const start = runInContext("restoreAction('start')", f.context) as Promise<void>;
  assert.match(f.location.search, new RegExp("requestId=" + requestId));
  assert.match(f.location.search, new RegExp("restoreOperationId=" + generatedOperationId));
  const post = f.requests[1];
  assert.equal(post.url, "/api/tasks/task-fixture/model-correction-restore-start");
  assert.equal(post.options.method, "POST");
  assert.deepEqual(JSON.parse(post.options.body as string), { requestId, operationId: generatedOperationId, previewSha256: "e".repeat(64) });
  resolve(post, restoreState("queued"));
  await start;
  assert.equal(f.el("restore-details").hidden, true);
  assert.equal(f.el("restore-resume-action").hidden, false);
  assert.equal(f.el("restore-cancel-action").hidden, false);
});

test("restore state rejects mismatched IDs and malformed preview data without creating a write", async () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  f.context.current = state("failed", requestId, { modelTurnStarted: true, canStop: false, canResume: false });
  runInContext("renderState(current)", f.context);
  const pending = runInContext("previewRestore()", f.context) as Promise<void>;
  resolve(f.requests[0], { ...restorePreview(), requestId: "00000000-0000-4000-8000-000000000099" });
  await pending;
  assert.match(f.el("error").textContent, /修正前に戻す内容/);
  assert.equal(f.requests.filter(item => item.options.method === "POST").length, 0);
  f.context.bad = { ...restoreState(), requestId: "00000000-0000-4000-8000-000000000099" };
  assert.throws(() => runInContext("renderRestoreState(bad)", f.context), /復元状態/);
});

test("restore preview requires both SHA and byte count for every present side, and held states cannot enable a new action", async () => {
  for (const files of [
    [{ ...restorePreview().files[0], candidateSha256: null }],
    [{ ...restorePreview().files[0], candidateBytes: null }],
  ]) {
    const f = fixture("?run=task-fixture&requestId=" + requestId);
    f.context.current = state("failed", requestId, { modelTurnStarted: true, canStop: false, canResume: false });
    runInContext("renderState(current)", f.context);
    const pending = runInContext("previewRestore()", f.context) as Promise<void>;
    resolve(f.requests[0], { ...restorePreview(), files });
    await pending;
    assert.match(f.el("error").textContent, /修正前に戻す内容/);
    assert.equal(f.requests.filter(item => item.options.method === "POST").length, 0);
  }
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  for (const bad of [
    restoreState("queued", generatedOperationId, { canStartNew: true }),
    restoreState("candidate_retained", generatedOperationId, { canStartNew: true }),
    restoreState("cancelled", generatedOperationId, { canStartNew: true }),
    restoreState("restoring", generatedOperationId, { canResume: true }),
    restoreState("restoring", generatedOperationId, { canCancel: true }),
  ]) {
    f.context.bad = bad;
    assert.throws(() => runInContext("renderRestoreState(bad)", f.context), /復元状態/);
  }
});

test("a lost restore-start acknowledgement preserves both IDs and refresh performs GET-only reconciliation", async () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  f.context.current = state("failed", requestId, { modelTurnStarted: true, canStop: false, canResume: false });
  runInContext("renderState(current)", f.context);
  const previewRequest = runInContext("previewRestore()", f.context) as Promise<void>;
  resolve(f.requests[0], restorePreview());
  await previewRequest;
  f.el("restore-confirm").checked = true;
  f.el("restore-confirm").onchange?.();
  const start = runInContext("restoreAction('start')", f.context) as Promise<void>;
  const post = f.requests[1];
  post.resolve({ ok: true, json: async () => { throw Error("lost acknowledgement"); } });
  await start;
  assert.equal(f.requests.filter(item => item.options.method === "POST").length, 1);
  assert.match(f.location.search, new RegExp("requestId=" + requestId));
  assert.match(f.location.search, new RegExp("restoreOperationId=" + generatedOperationId));
  assert.match(f.el("error").textContent, /再送せず/);
  const refresh = runInContext("load()", f.context) as Promise<void>;
  assert.equal(f.requests[2].url, "/api/tasks/task-fixture/model-correction?requestId=" + requestId);
  resolve(f.requests[2], state("failed", requestId, { modelTurnStarted: true, canStop: false, canResume: false }));
  await tick();
  assert.equal(f.requests[3].url, "/api/tasks/task-fixture/model-correction-restore?requestId=" + requestId + "&operationId=" + generatedOperationId);
  assert.equal(f.requests[3].options.method, undefined);
  resolve(f.requests[3], restoreState("queued"));
  await refresh;
  assert.equal(f.requests.filter(item => item.options.method === "POST").length, 1);
  assert.equal(f.el("restore-resume-action").hidden, false);
});

test("queued restore resume and cancel use their explicit endpoints, while a running restore exposes no stop action", async () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  f.context.current = state("failed", requestId, { modelTurnStarted: true, canStop: false, canResume: false });
  runInContext("renderState(current)", f.context);
  f.context.saved = restoreState("queued");
  runInContext("renderRestoreState(saved)", f.context);
  const resume = runInContext("restoreAction('resume')", f.context) as Promise<void>;
  assert.equal(f.requests[0].url, "/api/tasks/task-fixture/model-correction-restore-resume");
  assert.deepEqual(JSON.parse(f.requests[0].options.body as string), { requestId, operationId: generatedOperationId });
  resolve(f.requests[0], restoreState("restoring", generatedOperationId, { canResume: false, canCancel: false, canStartNew: false }));
  await resume;
  assert.equal(f.el("restore-resume-action").hidden, true);
  assert.equal(f.el("restore-cancel-action").hidden, true);
  assert.equal(f.el("stop-action").hidden, true);
  f.context.saved = restoreState("queued");
  runInContext("renderRestoreState(saved)", f.context);
  const cancel = runInContext("restoreAction('cancel')", f.context) as Promise<void>;
  assert.equal(f.requests[1].url, "/api/tasks/task-fixture/model-correction-restore-cancel");
  assert.deepEqual(JSON.parse(f.requests[1].options.body as string), { requestId, operationId: generatedOperationId });
  resolve(f.requests[1], restoreState("cancelled", generatedOperationId, { canResume: false, canCancel: false, canStartNew: false }));
  await cancel;
  assert.equal(f.el("restore-chip").textContent, "取り消し済み");
  assert.equal(f.el("new-action").hidden, true);
});

test("superseded restore preview responses cannot replace the newer preview", async () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  f.context.current = state("failed", requestId, { modelTurnStarted: true, canStop: false, canResume: false });
  runInContext("renderState(current)", f.context);
  const first = runInContext("previewRestore()", f.context) as Promise<void>;
  runInContext("busy=false", f.context);
  const second = runInContext("previewRestore()", f.context) as Promise<void>;
  assert.equal(f.requests.length, 2);
  resolve(f.requests[0], { ...restorePreview(), candidatePatch: "old preview" });
  await tick();
  assert.equal(f.el("restore-candidate-patch").textContent, "");
  resolve(f.requests[1], { ...restorePreview(), candidatePatch: "new preview" });
  await Promise.all([first, second]);
  assert.equal(f.el("restore-candidate-patch").textContent, "new preview");
});

test("a restored operation enables a fresh preview, then clears old IDs only after that GET succeeds", async () => {
  const f = fixture("?run=task-fixture&requestId=" + requestId);
  f.context.current = state("failed", requestId, { modelTurnStarted: true, canStop: false, canResume: false });
  runInContext("renderState(current)", f.context);
  f.context.saved = restoreState("restored", generatedOperationId, { canResume: false, canCancel: false, canStartNew: true });
  runInContext("renderRestoreState(saved)", f.context);
  assert.equal(f.el("new-action").hidden, false);
  const fresh = runInContext("newSource()", f.context) as Promise<void>;
  assert.equal(f.requests[0].url, "/api/tasks/task-fixture/model-correction-preview");
  assert.equal(f.requests[0].options.method, undefined);
  resolve(f.requests[0], sourcePreview());
  await fresh;
  assert.equal(f.location.search, "?run=task-fixture");
  assert.equal(f.el("source-preview").hidden, false);
  assert.equal(f.el("start-action").hidden, false);
  assert.equal(f.requests.filter(item => item.options.method === "POST").length, 0);
});
