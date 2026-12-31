import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { Script } from "node:vm";
import { createTask3AuthoringHttp } from "../src/server/orchestration/task3AuthoringHttp.ts";
import { createTask3DecisionObserver } from "../src/server/orchestration/task3DecisionShadow.ts";
import type { Task3AuthoringView } from "../src/server/orchestration/task3Authoring.ts";
import type { Task3ExecutionAuthority } from "../src/server/orchestration/task3ExecutionAuthority.ts";
import { Task3ExecutionHost } from "../src/server/orchestration/task3ExecutionHost.ts";
import { task3PlanPageHtml } from "../src/server/orchestration/task3PlanPage.ts";
import { task3OverviewPageHtml } from "../src/server/orchestration/task3OverviewPage.ts";
import { loginReturnTo } from "../src/server/auth.ts";
const id = "abcdefab-cdef-4abc-8def-abcdefabcdef", digest = "a".repeat(64);
function view(phase: Task3AuthoringView["phase"] = "draft"): Task3AuthoringView {
  return { schema: "negi-task-authoring/3", id, phase, title: "Task確認", project: "文書", objective: "文書を更新する",
    scope: { in: ["更新"], out: ["公開"], allowedPaths: ["docs/result.txt"] }, plan: ["確認", "更新"],
    acceptance: ["確認できる"], invariants: ["履歴を保持"], escalation: ["競合時停止"], verification: ["固定チェック"],
    limits: { maxAttempts: 1, timeLimitMinutes: 5 }, references: [], roles: [], workflow: null, policy: null,
    preparationSha256: digest, approvalSha256: digest, configSha256: digest, registered: phase === "registered", dispatchHeld: true, executionStarted: false };
}
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
async function fixture(execution?: Parameters<typeof createTask3AuthoringHttp>[2],
  observer?: Parameters<typeof createTask3AuthoringHttp>[5], detail = false, configured = true,
  planningOverview?: Parameters<typeof createTask3AuthoringHttp>[6]) {
  let writes = 0, reads = 0, phase: Task3AuthoringView["phase"] = "draft";
  let readGate: ReturnType<typeof deferred> | null = null, writeGate: ReturnType<typeof deferred> | null = null;
  let readStarted = deferred(), writeStarted = deferred();
  const service = {
    async status() { reads++; const old = view(phase); readStarted.resolve(); await readGate?.promise; return old; },
    async previewPreparation() { writes++; writeStarted.resolve(); await writeGate?.promise; phase = "preparation-preview"; return view(phase); },
    async confirmPreparation(_id: string, expected: string) { assert.equal(expected, digest); writes++; phase = "prepared"; return view(phase); },
    async previewApproval() { writes++; phase = "approval-preview"; return view(phase); },
    async confirm() { throw Error("C:\\private\\account-secret must never escape"); },
    async register() { writes++; phase = "registered"; return view(phase); },
  };
  const selected = detail ? { ...service, async detail(id: string, readExecution: Task3ExecutionHost["status"]) {
    return { contract: await service.status(), execution: execution ? await readExecution(id) : null };
  } } : service;
  const handler = createTask3AuthoringHttp(configured ? selected : null, { token: "task3-fixture-auth" }, execution, false, false, observer, planningOverview);
  const server = createServer(async (req, res) => { if (!await handler(req, res, new URL(req.url!, "http://" + req.headers.host))) { res.writeHead(404); res.end(); } });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port, headers = { cookie: "ebi_auth=task3-fixture-auth", origin: base, "content-type": "application/json" };
  return { base, headers, api: base + "/api/task-plans/v3/" + id, calls: () => ({ reads, writes }),
    blockRead: () => { readGate = deferred(); readStarted = deferred(); return { started: readStarted.promise, finish: () => { readGate!.resolve(); readGate = null; } }; },
    blockWrite: () => { writeGate = deferred(); writeStarted = deferred(); return { started: writeStarted.promise, finish: () => { writeGate!.resolve(); writeGate = null; } }; },
    close: () => new Promise<void>((resolve, reject) => { readGate?.resolve(); writeGate?.resolve(); server.close(error => error ? reject(error) : resolve()); }) };
}

test("configured Core home selects the existing planning overview without reading state or granting access", async () => {
  let overviewReads = 0;
  const overview: NonNullable<Parameters<typeof createTask3AuthoringHttp>[6]> = async () => {
    overviewReads++; return { projects: [{ id: "project-1", title: "<Private project>", hasRequest: false }], recent: [], selected: null };
  };
  const f = await fixture(undefined, undefined, false, true, overview);
  try {
    for (const headers of [undefined, f.headers]) {
      const response = await fetch(f.base + "/", { headers, redirect: "manual" });
      assert.equal(response.status, 302); assert.equal(response.headers.get("location"), "/task-plans/v3");
      assert.equal(response.headers.get("cache-control"), "no-store"); assert.equal(await response.text(), "");
    }
    assert.equal(overviewReads, 0); assert.deepEqual(f.calls(), { reads: 0, writes: 0 });
    const anonymous = await fetch(f.base + "/task-plans/v3", { redirect: "manual" });
    assert.equal(anonymous.status, 302); assert.equal(anonymous.headers.get("location"), "/login?returnTo=%2Ftask-plans%2Fv3");
    assert.equal(loginReturnTo("/task-plans/v3"), "/task-plans/v3"); assert.equal(overviewReads, 0);
    for (const [path, method] of [["/?next=https://foreign.invalid", "GET"], ["/", "POST"], ["/index.html", "GET"]]) {
      assert.equal((await fetch(f.base + path, { method, headers: f.headers, redirect: "manual" })).status, 404);
    }
    for (const mobile of [false, true]) {
      const response = await fetch(f.base + "/task-plans/v3", { headers: { ...f.headers, ...(mobile ? { "x-negi-mobile-task-view": "1" } : {}) } });
      const html = await response.text(); assert.equal(response.status, 200);
      assert.match(html, mobile?/<h1>ホーム<\/h1>/:/<h1>計画と実行<\/h1>/);
      assert.equal(html.includes('href="/planning">新しい依頼'), !mobile);
      assert.equal(html.includes('href="/planning/development">正式な開発依頼と進捗'), !mobile);
      if (mobile) { assert.match(html, /表示できるTaskはありません/); assert.doesNotMatch(html, /依頼するプロジェクトを選ぶ/); }
      else assert.match(html, /&lt;Private project&gt;/);
      assert.ok(!html.includes("<Private project>"));
      for (const path of ["/codex-connection", "/setup", "/storage", "/index.html"]) assert.equal(html.includes(`href="${path}"`), !mobile);
    }
    assert.equal(overviewReads, 2); assert.deepEqual(f.calls(), { reads: 0, writes: 0 });
  } finally { await f.close(); }
  const legacy = await fixture(); try { assert.equal((await fetch(legacy.base + "/", { redirect: "manual" })).status, 404); }
  finally { await legacy.close(); }
});

test("mobile home opens saved Task, its logs and Muse without exposing execution or requiring project navigation",()=>{
  const html=task3OverviewPageHtml(null,{projects:[],recent:[],selected:null,tasks:[{id,title:'<Task "one">',projectId:'project-a',projectTitle:'<Project>',at:'2026-11-14T00:00:00Z'}]},null,true,false,true);
  assert.match(html,new RegExp('href="/task-plans/v3\\?id='+id+'"'));
  assert.match(html,new RegExp('href="/task-plans/v3\\?id='+id+'#t3-activity"'));
  assert.match(html,/href="\/file-bridge"/);assert.match(html,/閲覧のみ/);
  assert.match(html,/&lt;Task &quot;one&quot;&gt;/);assert.doesNotMatch(html,/<Task|method="post"|新しい依頼|依頼するプロジェクトを選ぶ/);
  const missing=task3OverviewPageHtml(null,undefined,null,true,false);
  assert.match(missing,/Taskを確認できません/);assert.match(missing,/aria-disabled="true"/);
  assert.doesNotMatch(missing,/undefined|id=null/);
  const previous={projectId:'project-a',title:'Project',requestId:id,at:'2026-11-14T00:00:00Z'};
  const available=task3OverviewPageHtml(null,{projects:[],recent:[previous],selected:null,tasks:[]},null,true,false,false);
  assert.match(available,/Taskを作成/);assert.match(available,/fromRequest=/);
  const held=task3OverviewPageHtml(null,{projects:[],recent:[previous],selected:null,tasks:[]},null,true,false,true);
  assert.doesNotMatch(held,/Taskを作成/);
});

test("first-visit mobile home renders the saved Task and its exact receipt without browser storage", () => {
  const projectId = "project-a", requestId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const at = "2026-11-14T00:00:00Z", title = "<README review>";
  const overview = {
    projects: [{ id: projectId, title: "Project", hasRequest: true }],
    recent: [{ projectId, title: "Project", requestId, at }],
    selected: null, tasks: [{ id, title, projectId, projectTitle: "Project", at }],
  };
  const renderMarkup = () => task3OverviewPageHtml(null, overview, null, false, false, true).split("<script>")[0]!;
  const html = renderMarkup();
  assert.match(html, /<section[^>]+id="t3-work-return"[^>]+data-task="" aria-labelledby=/);
  assert.match(html, /<div data-resume-saved><p>最近保存された作業<\/p><p>&lt;README review&gt;<\/p>/);
  assert(html.includes(`href="/task-plans/v3?id=${id}#t3-handoff"`));
  assert(html.includes(`href="/task-plans/v3?project=${projectId}&amp;request=${requestId}#project-conversation"`));
  overview.tasks[0]!.at = "2026-11-13T00:00:00Z";
  const unmatched = renderMarkup();
  assert.doesNotMatch(unmatched, /<div data-resume-saved/);
  assert(!unmatched.includes(`#t3-handoff"`));
});

test("Task3 operation observations require authentication and never read saved state or authorize an action", async () => {
  let operation: { id: string; phase: string } | null | undefined;
  let statusReads = 0, decisionReads = 0;
  const execution = { currentOperation: () => operation,
    async status() { statusReads++; throw Error("private stored-state read must not run"); } } as unknown as NonNullable<Parameters<typeof createTask3AuthoringHttp>[2]>;
  const f = await fixture(execution, () => { decisionReads++; throw Error("must not run"); }, false, false);
  try {
    const path = f.api + "/operation";
    assert.equal((await fetch(path)).status, 401);
    assert.equal((await fetch(path + "?token=private", { headers: f.headers })).status, 404);
    assert.equal((await fetch(path, { method: "POST", headers: f.headers, body: "{}" })).status, 405);
    const foreign = "fedcbafe-dcba-4fed-8abc-fedcbafedcba";
    for (const [value, state, phase] of [[undefined, "unavailable"], [null, "idle"],
      [Object.assign({ id, phase: "applying" }, { secret: "private-token" }), "active", "applying"],
      [{ id: foreign, phase: "restoring" }, "other-active"], [{ id, phase: "private-future-phase" }, "unavailable"]] as const) {
      operation = value;
      const response = await fetch(path, { headers: f.headers }), result = await response.json();
      assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(result.schema, "negi-task3-operation/1"); assert.equal(result.id, id); assert.equal(result.state, state);
      assert.equal(result.phase, phase); assert.ok(Number.isFinite(Date.parse(result.observedAt)));
      assert.deepEqual(Object.keys(result).sort(), ["schema", "id", "observedAt", "state", ...(phase ? ["phase"] : [])].sort());
      assert.ok(!JSON.stringify(result).includes(foreign)); assert.ok(!JSON.stringify(result).includes("private"));
    }
    execution.currentOperation = () => { throw Error("private helper path"); };
    const failed = await fetch(path, { headers: f.headers }); assert.equal(failed.status, 503);
    assert.deepEqual(await failed.json(), { error: "現在の工程を取得できません。" });
    assert.equal(statusReads, 0); assert.equal(decisionReads, 0); assert.deepEqual(f.calls(), { reads: 0, writes: 0 });
  } finally { await f.close(); }
});
test("Task3 page/login return retain only one exact UUID and GET never previews or signs", async () => {
  const f = await fixture(); try {
    const page = "/task-plans/v3?id=" + id;
    assert.equal(loginReturnTo(page), page);
    for (const target of [page + "&id=" + id, page + "&next=https://foreign.invalid", "//foreign.invalid" + page, page + "#private", "/task-plans/v3?id=bad"]) assert.equal(loginReturnTo(target), "/");
    const redirect = await fetch(f.base + page, { redirect: "manual" });
    assert.equal(redirect.status, 302); assert.equal(redirect.headers.get("location"), "/login?returnTo=" + encodeURIComponent(page));
    const response = await fetch(f.base + page, { headers: f.headers }); const html = await response.text();
    assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(html, /変更するファイル/); assert.match(html, /実行は保留中/); assert.match(html, /textContent/);
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(match => match[1]!.includes("startExecution"));
    assert.ok(script); assert.doesNotThrow(() => new Script(script[1]!));
    assert.deepEqual(f.calls(), { reads: 0, writes: 0 });
    assert.equal((await fetch(f.api + "/status", { headers: f.headers })).status, 200); assert.equal(f.calls().writes, 0);
  } finally { await f.close(); }
});

test("Task3 exposes saved status without a configured Codex connection and holds execution operations", async () => {
  let reads = 0;
  const host = new Task3ExecutionHost({} as Task3ExecutionAuthority, () => ({
    assertStartConfigured() { assert.fail("read-only host attempted start"); },
    async readStatus() { reads++; return { phase: "ready", runId: "task-" + id, configSha256: digest, steps: [],
      executionAccepted: false, verificationAccepted: false, humanAccepted: false }; },
    async acquire() { assert.fail("read-only host acquired a shared slot"); },
    async status() { assert.fail("read-only host opened a writer"); },
    async reconcile() { assert.fail("read-only host reconciled a workflow"); },
    async close() {},
  }), null, () => true, () => assert.fail("read-only host allocated a runtime"));
  const f = await fixture(host);
  try {
    assert.equal((await fetch(f.api + "/execution")).status, 401);
    const response = await fetch(f.api + "/execution", { headers: f.headers });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { schema: "negi-task3-execution-view/1", id, configSha256: digest,
      phase: "ready", canStart: false, readOnly: true, startHold: "connection-unconfigured" });
    for (const action of ["start", "stop", "reconcile", "verify", "accept", "apply-preview", "apply", "undo-preview", "undo"]) {
      const blocked = await fetch(f.api + "/" + action, { method: "POST", headers: f.headers, body: JSON.stringify({ expectedHash: digest }) });
      assert.equal(blocked.status, 503, action);
      assert.match((await blocked.json()).error, /変更は保留中/);
    }
    await assert.rejects(host.start(id, digest), /execution unavailable/);
    assert.equal(reads, 1);
  } finally { await f.close(); await host.close(); }
});

class PlanElement {
  textContent = "";
  href?: string;
  hidden = false;
  disabled = false;
  checked = false;
  childNodes: PlanElement[] = [];
  dataset: Record<string, string> = {};
  listeners = new Map<string, () => void>();
  replaceChildren() { this.childNodes = []; }
  append(...children: PlanElement[]) { this.childNodes.push(...children); }
  addEventListener(event: string, listener: () => void) { this.listeners.set(event, listener); }
  setAttribute() {}
  removeAttribute(name: string) { if (name === "href") delete this.href; }
}

function planPageFixture(storage = new Map<string, string>(), mobile = false, detail = false, workStorage = new Map<string, string>(), hash = "") {
  const elements = new Map<string, PlanElement>();
  const element = (id: string) => {
    if (!elements.has(id)) elements.set(id, new PlanElement());
    return elements.get(id)!;
  };
  const document = Object.assign(new PlanElement(), { hidden: false, createElement: () => new PlanElement(), getElementById: element });
  const window = Object.assign(new PlanElement(), { location: { hash } });
  const requests: Array<{ path: string; options: RequestInit; reply: (status: number, value?: unknown) => void; fail: () => void }> = [];
  let timer: (() => void) | undefined, operationReads = 0;
  const html = task3PlanPageHtml(id, false, false, mobile, detail);
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1]!;
  new Script(script).runInNewContext({ document, window, AbortController, AbortSignal, URLSearchParams, performance,
    localStorage: { getItem: (key: string) => workStorage.get(key) ?? null,
      setItem: (key: string, value: string) => workStorage.set(key, value) },
    sessionStorage: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) },
    setTimeout(callback: () => void) { timer = callback; return 1; },
    clearTimeout() { timer = undefined; },
    fetch(path: string, options: RequestInit) {
      if (path === "/api/task-plans/v3/" + id + "/operation") {
        operationReads++;
        return Promise.resolve(new Response(JSON.stringify({ schema: "negi-task3-operation/1", id, state: "idle", observedAt: new Date().toISOString() }), { status: 200 }));
      }
      return new Promise((resolve, reject) => requests.push({ path, options,
        reply: (status, value) => resolve(new Response(JSON.stringify(value), { status })), fail: () => reject(new TypeError("offline")) }));
    },
  });
  const take = (action: string, method?: "POST") => {
    const request = requests.shift();
    assert.ok(request, "expected request " + action);
    assert.equal(request.path, "/api/task-plans/v3/" + id + "/" + action);
    assert.equal(request.options.method, method);
    return request;
  };
  return { take, requests, window, document, element: (name: string) => element("t3-" + name),
    operationReads: () => operationReads,
    pending: () => Boolean(timer), tick: () => { assert.ok(timer); const callback = timer; timer = undefined; callback(); } };
}

test("work return preserves the exact saved receipt through disconnect and version conflict", async () => {
  const storage = new Map<string, string>(), key = "negi-task3-last-work-v1";
  const receipt = { projectId: "docs-project", requestId: id };
  const contract = { ...view("registered"), planningReceipt: receipt };
  const run = { schema: "negi-task3-execution-view/1", id, configSha256: contract.configSha256, phase: "review", canStart: false,
    review: { checks: [{ passed: true, requirement: "private test report" }], files: [], reviewSha256: "a".repeat(64), canAccept: false } };
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const page = planPageFixture(undefined, true, true, storage);
  page.take("detail").reply(200, { contract, execution: run }); await turn();
  const saved = storage.get(key)!;
  assert.deepEqual(JSON.parse(saved), { ...receipt, taskId: id, configSha256: contract.configSha256, reviewSha256: run.review.reviewSha256 });
  assert.match(page.element("work-markdown").textContent, /確認待ち.*1 \/ 1 合格/);
  assert.doesNotMatch(page.element("work-markdown").textContent, /private test report/);
  assert.equal(page.element("work-conversation").href, "/task-plans/v3?project=docs-project&request=" + id + "#project-conversation");
  page.window.listeners.get("offline")!();
  assert.match(page.element("work-warning").textContent, /最後に確認/);
  assert.equal(page.element("work-download").hidden, true);
  assert.equal(storage.get(key), saved);
  page.window.listeners.get("online")!();
  page.take("execution").reply(200, run); await turn();
  assert.equal(page.element("work-download").hidden, false);
  const reopened = planPageFixture(undefined, true, true, storage);
  const updatedReview = { ...run.review, reviewSha256: "b".repeat(64) };
  reopened.take("detail").reply(200, { contract, execution: { ...run, review: updatedReview } }); await turn();
  assert.match(reopened.element("work-warning").textContent, /現在の記録と異なります/);
  assert.equal(reopened.element("work-download").hidden, true);
  assert.equal(storage.get(key), saved);
  reopened.element("work-adopt").listeners.get("click")!();
  assert.equal(JSON.parse(storage.get(key)!).reviewSha256, updatedReview.reviewSha256);
  assert.equal(page.requests.length + reopened.requests.length, 0);
});

test("a handoff link uses the existing separate GETs and retains no mismatched execution", async () => {
  const stored = new Map<string, string>();
  const page = planPageFixture(undefined, true, true, stored, "#t3-handoff");
  const contract = { ...view("registered"), planningReceipt: { projectId: "docs-project", requestId: id } };
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  page.take("status").reply(200, contract); await turn();
  page.take("execution").reply(200, { schema: "negi-task3-execution-view/1", id, configSha256: "e".repeat(64), phase: "review", canStart: false }); await turn();
  assert.equal(stored.size, 0);
  assert.equal(page.element("work-download").hidden, true);
  page.element("refresh").listeners.get("click")!();
  page.take("execution").reply(200, { schema: "negi-task3-execution-view/1", id, configSha256: contract.configSha256,
    phase: "review", canStart: false, review: { checks: [{ passed: true, requirement: "fixture" }], files: [], canAccept: false } }); await turn();
  assert.match(page.element("work-summary").textContent, /確認待ち.*1 \/ 1 合格/);
  assert.equal(page.element("work-download").hidden, false);
  assert.equal(stored.size, 1);
  assert.equal(page.requests.length, 0);
});

test("Task3 detail links only to the exact original planning receipt supplied by the host", async () => {
  const page = planPageFixture(), receipt = page.element("planning-receipt");
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  page.take("status").reply(200, { ...view(), planningReceipt: { projectId: "docs-project", requestId: id } }); await turn();
  assert.equal(receipt.hidden, false);
  assert.equal(receipt.href, "/task-plans/v3?project=docs-project&request=" + id);
  page.element("refresh").listeners.get("click")!();
  page.take("status").reply(200, { ...view(), planningReceipt: { projectId: "docs-project&next=//foreign.invalid", requestId: id } }); await turn();
  assert.equal(receipt.hidden, true);
  assert.equal(receipt.href, undefined);
});

test("project journey follows the saved Task through planning, approval and review without writes", async () => {
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const page = planPageFixture();
  const saved = (phase: Parameters<typeof view>[0]) => ({ ...view(phase), planningReceipt: { projectId: "docs-project", requestId: id } });
  page.take("status").reply(200, saved("draft")); await turn();
  const links = () => page.element("project-flow").childNodes[1]!.childNodes;
  assert.equal(links()[0]!.href, "/planning?project=docs-project&fromRequest="+id);
  assert.equal(links()[1]!.href, "/task-plans/v3?id="+id+"#t3-plan-panel");
  assert.equal(links()[3]!.href, undefined);
  assert.match(page.element("flow-next").childNodes[0]!.textContent, /準備/);
  page.element("refresh").listeners.get("click")!();
  page.take("status").reply(200, saved("prepared")); await turn();
  assert.equal(links()[2]!.href, "/task-plans/v3?id="+id+"#t3-actions");
  assert.match(page.element("flow-next").childNodes[0]!.textContent, /承認/);
  page.element("refresh").listeners.get("click")!();
  page.take("status").reply(200, saved("registered")); await turn();
  page.take("execution").reply(200, { schema: "negi-task3-execution-view/1", id, configSha256: digest,
    phase: "review", canStart: false, review: { checks: [], files: [], reviewSha256: digest, canAccept: true } }); await turn();
  assert.equal(links()[3]!.href, "/task-plans/v3?id="+id+"#t3-activity");
  assert.equal(links()[4]!.href, "/task-plans/v3?id="+id+"#t3-review");
  assert.match(page.element("flow-next").childNodes[0]!.textContent, /差分と検証/);
  assert.equal(page.requests.length, 0, "only explicit status reads occurred");
});

test("Task3 offers a new plan from a confirmed interrupted execution while online", async () => {
  const page = planPageFixture(), action = page.element("planning-reuse");
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  page.take("status").reply(200, { ...view("registered"), planningReceipt: { projectId: "docs-project", requestId: id } }); await turn();
  assert.equal(action.hidden, true);
  page.take("execution").reply(200, { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "interrupted", canStart: false }); await turn();
  assert.equal(action.hidden, false);
  assert.equal(action.href, "/planning?project=docs-project&fromRequest=" + id);
  page.window.listeners.get("offline")!();
  assert.equal(action.hidden, true); assert.equal(action.href, undefined);
  page.window.listeners.get("online")!();
  page.take("execution").reply(200, { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "needs-reconciliation", canStart: false }); await turn();
  assert.equal(action.hidden, true);
  assert.deepEqual(page.requests, []);
});

test("Task3 shows the saved contract while execution is still loading and holds actions until its matching result", async () => {
  const page = planPageFixture(), turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const contract = { ...view(), phase: "registered", registered: true, configSha256: digest };
  page.take("status").reply(200, contract); await turn();
  const execution = page.take("execution");
  assert.equal(page.element("content").hidden, false);
  assert.equal(page.element("title").textContent, contract.title);
  assert.match(page.element("registered-copy").textContent, /実行結果を確認しています/);
  assert.equal(page.element("actions").childNodes.length, 0);
  assert.equal(page.element("activity").hidden, true);
  execution.reply(200, { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "ready", canStart: true });
  await turn();
  assert.equal(page.element("activity").hidden, false);
  assert.equal(page.element("actions").childNodes.find(button => button.textContent === "実行を開始")?.disabled, false);

  const stale = planPageFixture();
  stale.take("status").reply(200, contract); await turn();
  stale.take("execution").reply(200, { schema: "negi-task3-execution-view/1", id, configSha256: "b".repeat(64), phase: "ready", canStart: true });
  await turn();
  assert.equal(stale.element("content").hidden, false);
  assert.equal(stale.element("actions").childNodes.length, 0);
  assert.equal(stale.element("connection").dataset.connection, "unavailable");
});

test("Task3 loads paired detail once, holds mismatched or missing execution and falls back through an older gateway", async () => {
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const contract = view("registered");
  const execution = { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "ready", canStart: true };
  const page = planPageFixture(new Map(), true, true);
  page.take("detail").reply(200, { contract, execution }); await turn();
  assert.equal(page.element("title").textContent, contract.title);
  assert.equal(page.element("actions").childNodes.find(node => node.textContent === "実行を開始")?.disabled, false);
  assert.deepEqual(page.requests, []);
  page.element("refresh").listeners.get("click")!();
  page.take("execution").reply(200, execution); await turn();
  assert.deepEqual(page.requests, []);

  for (const response of [null, { ...execution, configSha256: "b".repeat(64) }]) {
    const held = planPageFixture(new Map(), true, true);
    held.take("detail").reply(200, { contract, execution: response }); await turn();
    assert.equal(held.element("content").hidden, false);
    assert.equal(held.element("actions").childNodes.length, 0);
    assert.equal(held.element("connection").dataset.connection, "unavailable");
    assert.deepEqual(held.requests, []);
  }

  const old = planPageFixture(new Map(), true, true);
  old.take("detail").reply(404, {}); await turn();
  old.take("status").reply(200, contract); await turn();
  old.take("execution").reply(200, execution); await turn();
  assert.equal(old.element("actions").childNodes.find(node => node.textContent === "実行を開始")?.disabled, false);
  assert.deepEqual(old.requests, []);
});

test("mobile Task3 distinguishes a blocked start and keeps the last measured elapsed time while offline", async () => {
  const page = planPageFixture(new Map(), true), turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const snapshot = { schema: "negi-task3-execution-view/1", id, configSha256: digest, canStart: false };
  const status = page.element("registered-copy"), elapsed = page.element("elapsed"), actions = page.element("actions");
  page.take("status").reply(200, view("registered")); await turn();
  page.take("execution").reply(200, { ...snapshot, phase: "ready", startHold: "connection-unavailable" }); await turn();
  assert.match(status.textContent, /自宅PCで選択したCodexアカウント/);
  assert.ok(!actions.childNodes.some(node => node.href === "/codex-connection"));
  assert.equal(elapsed.hidden, true);

  page.element("refresh").listeners.get("click")!();
  page.take("execution").reply(200, { ...snapshot, phase: "ready", startHold: "execution-busy" }); await turn();
  assert.match(status.textContent, /別のTaskを実行中/);
  assert.equal(page.pending(), true);
  page.tick();
  page.take("execution").reply(200, { ...snapshot, phase: "running", elapsedSeconds: 62 }); await turn();
  assert.equal(elapsed.hidden, false);
  assert.equal(elapsed.textContent, "確認済みの経過時間 1分2秒");

  page.window.listeners.get("offline")!();
  assert.equal(elapsed.textContent, "最後に確認した経過時間 1分2秒");
  page.window.listeners.get("online")!();
  page.take("execution").reply(200, { ...snapshot, phase: "verifying", elapsedSeconds: 4 }); await turn();
  assert.equal(elapsed.textContent, "確認済みの経過時間 4秒");
  page.tick();
  page.take("execution").reply(200, { ...snapshot, phase: "review" }); await turn();
  assert.equal(elapsed.hidden, true);
  assert.equal(elapsed.textContent, "");
  assert.deepEqual(page.requests, []);
});

test("Task3 approval renders each native step's tools, including a text-only step", async () => {
  const page = planPageFixture();
  page.take("status").reply(200, { ...view("approval-preview"), workflow: { title: "文書更新", version: 1, steps: [
    { id: "edit-document", roleId: "document-author", dependsOn: [], contextFrom: [], effectiveTools: ["apply_patch"] },
    { id: "review-document", roleId: "document-reviewer", dependsOn: ["edit-document"], contextFrom: ["edit-document"], effectiveTools: [] },
  ] } });
  await new Promise<void>(resolve => setImmediate(resolve));
  const texts = (element: PlanElement): string[] => [element.textContent, ...element.childNodes.flatMap(texts)].filter(Boolean);
  const [workflow] = page.element("workflow").childNodes;
  const [, writer, reviewer] = workflow!.childNodes;
  assert.deepEqual(texts(writer!).slice(-2), ["工程で許可するツール", "apply_patch"]);
  assert.deepEqual(texts(reviewer!).slice(-2), ["工程で許可するツール", "なし"]);
});

test("Task3 keeps the review reference and both saved application outcomes visible after undo", async () => {
  const page = planPageFixture(), review = page.element("review");
  page.take("status").reply(200, view("registered"));
  await new Promise<void>(resolve => setImmediate(resolve));
  page.take("execution").reply(200, { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "accepted", canStart: false,
    readOnly: true, review: { canAccept: false, reviewSha256: digest, checks: [], files: [], record: {} }, application: {
      application: { status: "applied", note: "反映と固定検証を確認しました。" },
      undo: { status: "rolled_back", note: "元の内容を復元しました。" }, canInspectUndo: false,
    } });
  await new Promise<void>(resolve => setImmediate(resolve));
  const texts = (element: PlanElement): string[] => [element.textContent, ...element.childNodes.flatMap(texts)].filter(Boolean);
  assert.deepEqual(texts(review), ["固定検証と変更内容", "レビューのSHA-256 ", digest, "反映と取り消しの履歴",
    "反映", "反映と固定検証を確認しました。", "取り消し", "元の内容を復元しました。"]);
  const download = page.element("actions").childNodes.find(child => child.textContent === "試用記録を保存");
  assert.equal(download?.href, "/api/task-plans/v3/" + id + "/trial-evidence");
  assert.deepEqual(page.requests, []);
});

async function appliedTaskPage(mobile = false, readOnly = false) {
  const page = planPageFixture(undefined, mobile, true);
  const contract = { ...view("registered"), officialReceiptSha256: "f".repeat(64),
    planningReceipt: { projectId: "docs-project", requestId: id } };
  const execution = { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "accepted", canStart: false, readOnly,
    review: { canAccept: false, reviewSha256: "e".repeat(64), checks: [], files: [{ path: "docs/result.txt" }], record: {} },
    application: { operationId: id, canInspectUndo: true, application: { status: "applied", note: "反映済み" },
      undo: { status: "not_requested" } } };
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const find = (label: string) => page.element("actions").childNodes.find(child => child.textContent === label);
  page.take("detail").reply(200, { contract, execution }); await turn();
  assert.deepEqual(page.requests, []);
  return { page, execution, find, turn };
}

test("Task3 publishes only the inspected local result, with separate confirmation and no retry after a lost push", async () => {
  const { page, execution, find, turn } = await appliedTaskPage();
  const questions: string[] = [];
  Object.assign(page.window, { confirm: (question: string) => {
    questions.push(question);
    return questions.length === 2;
  } });
  const click = (label: string) => {
    const button = find(label);
    assert.ok(button && !button.disabled, label);
    button.listeners.get("click")!();
  };
  const send = (label: string, operation: string, expectedHash: string) => {
    click(label);
    const request = page.take("publication", "POST");
    assert.deepEqual(JSON.parse(String(request.options.body)), { operation, expectedHash });
    return request;
  };
  const inspect = "コミット・送信先を確認", remote = "GitHubの送信先を確認", push = "GitHubにプッシュ";
  const taskId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const plan = { taskId, branch: "negi/task-" + taskId, base: "1".repeat(40), author: "Example <a@example.org>",
    message: "Apply verified Teams task " + taskId, files: ["docs/result.txt"] };
  const committed = { ...plan, commit: "2".repeat(40), url: "https://github.com/example/project.git" };
  const reviewHash = execution.review.reviewSha256, commitHash = "b".repeat(64), remoteHash = "c".repeat(64), pushHash = "d".repeat(64);
  assert.equal(find(push), undefined);
  send(inspect, "publication", reviewHash).reply(200, { ...plan, status: "commit_ready", previewSha256: commitHash }); await turn();
  send("専用ブランチにコミット", "commit", commitHash).reply(200, { ...committed, status: "committed", previewSha256: remoteHash }); await turn();
  assert.equal(find(push), undefined);
  send(remote, "remote", remoteHash).reply(200, { ...committed, status: "push_ready", previewSha256: pushHash }); await turn();
  assert.equal(questions.length, 0);
  click(push); await turn();
  for (const detail of [committed.url, committed.branch, committed.commit]) assert.ok(questions[0]?.includes(detail));
  assert.deepEqual(page.requests, []);
  send(push, "push", pushHash).fail(); await turn();
  assert.equal(questions.length, 2);
  const panel = page.element("publication");
  assert.ok(panel.childNodes.some(node => node.textContent.includes("再送せず")));
  assert.deepEqual(page.requests, []);
  page.element("refresh").listeners.get("click")!();
  page.take("execution").reply(200, execution); await turn();
  assert.equal(find(push), undefined);
  send(inspect, "publication", reviewHash).reply(200, { ...committed, status: "committed", previewSha256: remoteHash }); await turn();
  send(remote, "remote", remoteHash).reply(200, { ...committed, status: "published" }); await turn();
  assert.equal(panel.hidden, false);
  assert.ok(panel.childNodes.some(node => node.textContent.includes("GitHubで同じコミットを確認")));
  assert.equal(panel.childNodes.find(node => node.textContent === "GitHubでコミットを開く")?.href,
    "https://github.com/example/project/commit/" + committed.commit);
  assert.equal(find(push), undefined);
  assert.deepEqual(page.requests, []);
});

test("Task3 keeps publication controls off mobile and read-only views", async () => {
  for (const [mobile, readOnly] of [[true, false], [false, true]]) {
    const { find } = await appliedTaskPage(mobile, readOnly);
    assert.equal(find("コミット・送信先を確認"), undefined);
  }
});

test("Task3 confirms only the inspected recovery mode, and a lost response requires a new inspection", async () => {
  const page = planPageFixture(), turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const held = { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "accepted", canStart: false,
    readOnly: true, canRecoverApplication: true, review: { canAccept: false, reviewSha256: digest, checks: [], files: [] },
    application: { operationId: id, application: { status: "applied", note: "反映済み" }, undo: { status: "held", note: "取り消しを照合中" } } };
  const click = (label: string) => {
    const button = page.element("actions").childNodes.find(child => child.textContent === label);
    assert.ok(button && !button.disabled, label);
    button.listeners.get("click")!();
  };
  const find = (label: string) => page.element("actions").childNodes.find(child => child.textContent === label);
  const send = async (status: "native_recoverable" | "recoverable", kind = "undo") => {
    click("取り消しの復旧内容を確認");
    const preview = page.take("application-recovery-preview", "POST");
    assert.deepEqual(JSON.parse(String(preview.options.body)), { expectedHash: digest, kind: "undo" });
    preview.reply(200, { schema: "negi-task-application-native-recovery-preview/1", configSha256: digest, enabled: true,
      entry: { operationId: id, kind, status, outcome: "rolled_back", canRecover: true, note: "記録を確認しました。", previewSha256: "b".repeat(64) } });
    await turn();
  };
  const acknowledge = () => {
    assert.equal(page.element("ack-label").hidden, false);
    page.element("ack").checked = true; page.element("ack").listeners.get("change")!();
  };
  page.take("status").reply(200, view("registered")); await turn();
  page.take("execution").reply(200, held); await turn();
  assert.equal(find("反映の復旧内容を確認"), undefined);
  await send("native_recoverable", "application");
  assert.equal(find("保護の解放と結果の保存"), undefined);
  await send("native_recoverable");
  assert.equal(find("保護の解放と結果の保存")?.disabled, true);
  acknowledge(); click("保護の解放と結果の保存");
  const lost = page.take("application-recovery-confirm", "POST");
  assert.deepEqual(JSON.parse(String(lost.options.body)), { expectedHash: "b".repeat(64), kind: "undo", mode: "native" });
  lost.fail(); await turn();
  assert.match(page.element("state").textContent, /再送せず/);
  assert.equal(page.pending(), false);
  assert.deepEqual(page.requests, []);
  page.element("refresh").listeners.get("click")!();
  page.take("execution").reply(200, held); await turn();
  assert.equal(find("保護の解放と結果の保存"), undefined);
  await send("recoverable");
  acknowledge(); click("結果の保存を完了");
  const confirmation = page.take("application-recovery-confirm", "POST");
  assert.deepEqual(JSON.parse(String(confirmation.options.body)), { expectedHash: "b".repeat(64), kind: "undo", mode: "publication" });
  confirmation.reply(200, { ...held, canRecoverApplication: undefined, application: { ...held.application, undo: { status: "rolled_back", note: "復旧済み" } } });
  await turn();
  assert.equal(find("取り消しの復旧内容を確認"), undefined);
});

test("Task3 displays the local comparison without changing the execution controls", async () => {
  const page = planPageFixture();
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const current = { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "accepted", canStart: false, canApply: true,
    review: { canAccept: false, checks: [], files: [], reviewSha256: digest } };
  const advisory = page.element("decision-shadow"), actions = page.element("actions");
  page.take("status").reply(200, view("registered")); await turn();
  page.take("execution").reply(200, { ...current, decisionShadow: { status: "shadow", source: "mock",
    core: "owner_review", comparison: "settled", agrees: false } }); await turn();
  assert.equal(advisory.hidden, false);
  assert.match(advisory.textContent, /ローカル模擬.*確認が必要.*処理済み.*差分あり/);
  const originalActions = actions.childNodes.map(child => child.textContent);
  assert.ok(originalActions.some(label => label.includes("反映")));
  page.element("refresh").listeners.get("click")!();
  page.take("execution").reply(200, { ...current, decisionShadow: { status: "held" } }); await turn();
  assert.match(advisory.textContent, /保留中/);
  assert.deepEqual(actions.childNodes.map(child => child.textContent), originalActions);
  page.element("refresh").listeners.get("click")!();
  page.take("execution").reply(200, current); await turn();
  assert.equal(advisory.hidden, true);
  assert.deepEqual(actions.childNodes.map(child => child.textContent), originalActions);
  assert.ok(originalActions.some(label => label.includes("修正を依頼")));
  page.element("refresh").listeners.get("click")!();
  page.take("execution").reply(200, { ...current, canApply: false, readOnly: true }); await turn();
  assert.ok(actions.childNodes.every(child => !/反映|修正を依頼/.test(child.textContent)));
});

test("Task3 opens signed activity on demand and requests only the selected step output", async () => {
  const page = planPageFixture();
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const current = { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "awaiting-verification", canStart: false, readOnly: true };
  page.take("status").reply(200, view("registered")); await turn();
  page.take("execution").reply(200, current); await turn();
  assert.match(page.element("registered-copy").textContent, /保存済みの記録を表示/);
  assert.equal(page.element("activity").hidden, false);
  assert.deepEqual(page.requests, []);
  page.element("activity-load").listeners.get("click")!();
  const activity = { schema: "negi-task3-activity/1", id, configSha256: digest,
    steps: [{ id: "analysis", status: "completed", approved: { role: "<script>調査</script>", model: "fixture-model", filesystem: "read-only" },
      events: [{ kind: "turn-acknowledged", at: "2026-11-06T00:00:00Z" }, { kind: "completed", at: "2026-11-06T00:00:01Z" }] },
    { id: "local", status: "needs-reconciliation", approved: { role: "編集", model: "fixture-edit", filesystem: "workspace-write" },
      events: [{ kind: "claimed", at: "2026-11-06T00:00:00Z" }] }], selected: null };
  page.take("activity").reply(200, activity); await turn();
  const [step, claim] = page.element("activity-steps").childNodes;
  assert.match(step!.childNodes[0]!.textContent, /analysis.*完了/);
  assert.match(step!.childNodes[1]!.textContent, /<script>調査<\/script>.*fixture-model.*読み取りのみ/);
  assert.equal(step!.childNodes[1]!.childNodes.length, 0);
  assert.match(step!.childNodes[2]!.textContent, /モデル要求の受付を署名記録で確認/);
  assert.match(claim!.childNodes[2]!.textContent, /モデル要求の受付は未確認/);
  assert.match(step!.childNodes[3]!.childNodes[1]!.textContent, /完了/);
  assert.equal(page.element("activity-output").childNodes.length, 0);
  step!.childNodes[4]!.listeners.get("click")!();
  page.take("activity?step=analysis").reply(200, { ...activity, selected: { stepId: "analysis",
    outputs: [{ name: "result", text: "<script>private fixture</script>" }] } }); await turn();
  assert.equal(page.element("activity-output").childNodes[2]!.textContent, "<script>private fixture</script>");
  assert.equal(page.element("activity-output").childNodes[2]!.childNodes.length, 0);
  page.element("activity-load").listeners.get("click")!();
  page.take("activity").reply(200, { ...activity, configSha256: "b".repeat(64) }); await turn();
  assert.match(page.element("activity-status").textContent, /前回の記録/);
  page.element("activity-load").listeners.get("click")!();
  page.take("activity").reply(401); await turn();
  assert.equal(page.element("content").hidden, true);
  assert.equal(page.element("activity-output").childNodes.length, 0);
});

test("Task3 distinguishes recovery evidence and opens only the approved recovery step", async () => {
  const page = planPageFixture(), turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const plan = { ...view("registered"), workflow: { title: "作業", version: 1,
    steps: [{ id: "analysis", roleId: "editor", dependsOn: [], contextFrom: [] }] } };
  const current = { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "needs-reconciliation", canStart: false };
  const open = page.element("recovery-activity"), refresh = page.element("refresh");
  const reconcile = () => page.element("actions").childNodes.find(child => child.textContent === "保存済みの結果を照合する");
  page.take("status").reply(200, plan); await turn();
  page.take("execution").reply(200, { ...current, recovery: { status: "shared-claim-open", stepId: "analysis" } }); await turn();
  assert.equal(page.element("recovery").hidden, false);
  assert.match(page.element("recovery-status").textContent, /共有実行枠に元の実行要求/);
  assert.match(page.element("recovery-exit").textContent, /終了は未確認/);
  assert.equal(open.hidden, false); assert.equal(reconcile(), undefined);
  open.listeners.get("click")!();
  page.take("activity?step=analysis").reply(200, { schema: "negi-task3-activity/1", id, configSha256: digest,
    steps: [{ id: "analysis", status: "needs-reconciliation", events: [] }], selected: { stepId: "analysis", outputs: null } }); await turn();
  assert.match(page.element("activity-output").childNodes[1]!.textContent, /終端結果は確認できません/);

  const exited = { ...current, nativeProgress: { phase: "result-observed", processExitConfirmed: true } };
  refresh.listeners.get("click")!();
  page.take("execution").reply(200, { ...exited, recovery: { status: "result-unavailable", stepId: "foreign" } }); await turn();
  assert.match(page.element("recovery-exit").textContent, /終了を確認済み/);
  assert.match(page.element("recovery-status").textContent, /結果は未確認/);
  assert.equal(open.hidden, true); open.listeners.get("click")!(); assert.deepEqual(page.requests, []);
  refresh.listeners.get("click")!();
  page.take("execution").reply(200, { ...exited, recovery: { status: "result-ready", stepId: "analysis" }, recoverySha256: digest }); await turn();
  assert.match(page.element("recovery-status").textContent, /復旧に使える保存済みの結果を確認/);
  assert.equal(reconcile()?.disabled, false);
  page.window.listeners.get("offline")!();
  assert.match(page.element("recovery-status").textContent, /前回の確認/);
  assert.equal(open.disabled, true); assert.equal(reconcile()?.disabled, true);
  open.listeners.get("click")!(); assert.deepEqual(page.requests, []);
  page.window.listeners.get("online")!();
  page.take("execution").reply(200, { ...current, recovery: { status: "multiple-claims" } }); await turn();
  assert.match(page.element("recovery-status").textContent, /実行要求が複数/);
  assert.equal(open.hidden, true); assert.equal(reconcile(), undefined);
  assert.deepEqual(page.requests, []);
});

test("Task3 polls live output only while open and clears it when the turn ends or the tab hides", async () => {
  const page = planPageFixture(), turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const execution = { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "running", canStart: false, stopSha256: "b".repeat(64) };
  page.take("status").reply(200, view("registered")); await turn();
  page.take("execution").reply(200, execution); await turn();
  assert.deepEqual(page.requests, []);
  const output = page.element("live-text"), button = page.element("live-toggle");
  button.listeners.get("click")!();
  const live = { id, status: "live", configSha256: digest, stepId: "inspection", text: "<script>raw command</script>", truncated: true };
  page.take("live-output").reply(200, live); await turn();
  assert.equal(output.textContent, live.text);
  assert.match(page.element("live-status").textContent, /末尾のみ/);
  page.tick(); page.take("execution").reply(200, execution); await turn();
  const old = page.take("live-output");
  page.document.hidden = true; page.document.listeners.get("visibilitychange")!();
  old.reply(200, live); await turn();
  assert.equal(output.textContent, "");
  assert.equal(page.element("live-body").hidden, true);
  page.document.hidden = false; page.document.listeners.get("visibilitychange")!();
  page.take("execution").reply(200, execution); await turn();
  assert.deepEqual(page.requests, []);
  button.listeners.get("click")!();
  page.take("live-output").reply(200, live); await turn();
  page.tick(); page.take("execution").reply(200, { ...execution, phase: "awaiting-verification" }); await turn();
  assert.equal(output.textContent, "");
  assert.equal(page.element("live").hidden, true);
  assert.deepEqual(page.requests, []);
});

test("Task3 shows live startup stages and signed model acknowledgement, with no stale stage after disconnect", async () => {
  const page = planPageFixture();
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const at = "2026-11-06T00:00:00.000Z";
  const base = { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "running", canStart: false,
    stopSha256: "b".repeat(64) };
  const progress = page.element("live-stage");
  page.take("status").reply(200, view("registered")); await turn();
  page.take("execution").reply(200, { ...base, liveStage: { phase: "checking-account", at } }); await turn();
  assert.equal(progress.hidden, false);
  assert.match(progress.textContent, /Codex接続を確認中.*工程の時刻/);
  assert.equal(page.element("stop").hidden, false);
  page.tick(); page.take("execution").reply(200, { ...base,
    liveStage: { phase: "preparing-worktree", at, stepId: "edit-document" } }); await turn();
  assert.match(progress.textContent, /edit-document.*作業ツリーを準備中/);
  page.tick(); page.take("execution").reply(200, { ...base,
    liveStage: { phase: "connecting-model", at, stepId: "edit-document" },
    nativeProgress: { phase: "turn-acknowledged", at, processExitConfirmed: false } }); await turn();
  assert.equal(progress.dataset.stage, "turn-acknowledged");
  assert.match(progress.textContent, /モデル作業の受付を確認済み・結果待ち/);
  page.window.listeners.get("offline")!();
  assert.equal(progress.hidden, true);
  assert.equal(progress.textContent, "");
  page.window.listeners.get("online")!(); page.take("execution").reply(200, { ...base, phase: "attention" }); await turn();
  assert.equal(progress.hidden, true);
  assert.equal(page.element("stop").hidden, true);
});

test("Task3 refreshes active execution and preserves stale status through disconnects without resending a stop", async () => {
  const page = planPageFixture();
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const phase = (name: string) => ({ schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: name, canStart: false,
    ...(name === "running" ? { stopSha256: "b".repeat(64) } : {}) });
  const label = () => page.element("connection").dataset.connection;
  const current = () => page.element("registered-copy").dataset.executionPhase;
  const stop = page.element("stop"), refresh = page.element("refresh");
  page.take("status").reply(200, view("registered")); await turn();
  page.take("execution").reply(200, phase("running")); await turn();
  assert.equal(label(), "online"); assert.equal(current(), "running"); assert.equal(stop.disabled, false);

  page.document.hidden = true; page.document.listeners.get("visibilitychange")!();
  assert.equal(page.pending(), false);
  page.document.hidden = false; page.document.listeners.get("visibilitychange")!();
  page.take("execution").reply(503); await turn();
  assert.equal(label(), "unavailable"); assert.equal(stop.disabled, true); assert.equal(current(), "running");
  page.tick(); page.take("execution").fail(); await turn();
  assert.equal(label(), "offline"); assert.equal(stop.disabled, true);
  assert.equal(page.element("title").textContent, "Task確認");
  assert.match(page.element("last-confirmed").textContent, /最後に確認できた時刻/);
  stop.listeners.get("click")!(); assert.deepEqual(page.requests, []);
  page.window.listeners.get("online")!(); page.take("execution").reply(200, phase("running")); await turn();
  assert.equal(label(), "online"); assert.equal(stop.disabled, false);

  page.tick(); const beforeDisconnect = page.take("execution");
  page.window.listeners.get("offline")!();
  assert.equal(label(), "offline"); assert.equal(stop.disabled, true);
  assert.equal(beforeDisconnect.options.signal?.aborted, true);
  page.window.listeners.get("online")!(); const recovered = page.take("execution");
  beforeDisconnect.reply(200, phase("interrupted")); await turn();
  assert.equal(label(), "offline"); assert.equal(current(), "running");
  recovered.reply(200, phase("running")); await turn();

  page.tick(); const olderPoll = page.take("execution");
  stop.listeners.get("click")!();
  const posted = page.take("stop", "POST");
  assert.deepEqual(JSON.parse(posted.options.body as string), { expectedHash: "b".repeat(64) });
  assert.ok(posted.options.signal instanceof AbortSignal);
  posted.fail(); await turn();
  olderPoll.reply(200, phase("running")); await turn();
  assert.equal(label(), "offline"); assert.equal(stop.disabled, true); assert.equal(page.pending(), true);
  assert.match(page.element("state").textContent, /自動で再送することはありません/);
  page.window.listeners.get("online")!(); page.take("execution").reply(200, phase("running")); await turn();
  assert.equal(label(), "online"); assert.equal(current(), "running"); assert.equal(stop.disabled, false);
  assert.equal(stop.textContent, "停止を再度要求");
  assert.match(page.element("state").textContent, /停止の受付はまだ確認できません/);
  assert.deepEqual(page.requests, []);
  page.tick(); page.take("execution").reply(200, phase("stopping")); await turn();
  assert.equal(label(), "online"); assert.equal(current(), "stopping"); assert.equal(stop.hidden, true);
  page.tick(); page.take("execution").reply(200, phase("interrupted")); await turn();
  assert.equal(current(), "interrupted"); assert.equal(page.pending(), false); assert.deepEqual(page.requests, []);

  refresh.listeners.get("click")!(); page.take("execution").reply(401); await turn();
  assert.equal(label(), "login"); assert.equal(page.element("content").hidden, true);
  assert.equal(page.element("last-confirmed").hidden, true); assert.equal(page.element("login").hidden, false);
});
test("Task3 only offers an ordinary stop for a newly observed execution after an invalid stop response", async () => {
  const page = planPageFixture(), turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const original = { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "running", canStart: false, stopSha256: "b".repeat(64) };
  const stop = page.element("stop");
  page.take("status").reply(200, view("registered")); await turn();
  page.take("execution").reply(200, original); await turn();
  stop.listeners.get("click")!();
  page.take("stop", "POST").reply(202, original); await turn();
  assert.equal(stop.disabled, true);
  assert.match(page.element("state").textContent, /停止の受付を確認できません/);
  page.tick(); page.take("execution").reply(200, { ...original, stopSha256: "c".repeat(64) }); await turn();
  assert.equal(stop.textContent, "停止を要求");
  assert.equal(stop.disabled, false);
  assert.deepEqual(page.requests, []);
});

test("Task3 keeps an unacknowledged stop across reload without persisting its stop credential or resending", async () => {
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const storage = new Map<string, string>();
  const original = { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "running", canStart: false,
    stopSha256: "b".repeat(64), stopObservationId: "c".repeat(64) };
  const open = async (page: ReturnType<typeof planPageFixture>, execution: object) => {
    page.take("status").reply(200, view("registered")); await turn();
    page.take("execution").reply(200, execution); await turn();
  };
  const first = planPageFixture(storage);
  await open(first, original);
  first.element("stop").listeners.get("click")!();
  const pending = first.take("stop", "POST");
  assert.deepEqual([...storage.values()], [digest + "." + original.stopObservationId]);
  assert.ok(!JSON.stringify([...storage]).includes(original.stopSha256));

  const reloaded = planPageFixture(storage);
  await open(reloaded, original);
  assert.equal(reloaded.element("stop").textContent, "停止を再度要求");
  assert.match(reloaded.element("state").textContent, /停止の受付はまだ確認できません/);
  assert.deepEqual(reloaded.requests, []);

  const secondStorage = new Map(storage), unidentified = planPageFixture(secondStorage);
  await open(unidentified, { ...original, stopObservationId: undefined });
  assert.equal(unidentified.element("stop").disabled, true);
  unidentified.element("stop").listeners.get("click")!();
  assert.deepEqual(unidentified.requests, []);
  unidentified.tick();
  unidentified.take("execution").reply(200, { ...original, stopSha256: "d".repeat(64), stopObservationId: "e".repeat(64) }); await turn();
  assert.equal(unidentified.element("stop").disabled, false);
  assert.equal(unidentified.element("stop").textContent, "停止を要求");
  assert.equal(secondStorage.size, 0);

  pending.fail(); await turn();
  reloaded.tick(); reloaded.take("execution").reply(200, { ...original, phase: "stopping", stopSha256: undefined, stopObservationId: undefined }); await turn();
  assert.equal(reloaded.element("stop").hidden, true);
  assert.equal(storage.size, 0);
  assert.deepEqual(reloaded.requests, []);
});
test("Task3 can stop during a slow manual refresh and an older read cannot displace the next poll", async () => {
  const page = planPageFixture();
  const turn = () => new Promise<void>(resolve => setImmediate(resolve));
  const stopSha256 = "b".repeat(64);
  const phase = (name: "running" | "stopping" | "interrupted") => ({
    schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: name, canStart: false,
    ...(name === "running" ? { stopSha256 } : {}),
  });
  const current = () => page.element("registered-copy").dataset.executionPhase;
  const stop = page.element("stop"), refresh = page.element("refresh");
  page.take("status").reply(200, view("registered")); await turn();
  page.take("execution").reply(200, phase("running")); await turn();

  refresh.listeners.get("click")!();
  const obsolete = page.take("execution");
  assert.equal(refresh.disabled, true);
  assert.equal(stop.disabled, false);
  stop.listeners.get("click")!();
  const posted = page.take("stop", "POST");
  assert.deepEqual(JSON.parse(posted.options.body as string), { expectedHash: stopSha256 });
  assert.equal(obsolete.options.signal?.aborted, true);
  stop.listeners.get("click")!();
  assert.deepEqual(page.requests, []);
  posted.reply(202, phase("stopping")); await turn();
  assert.equal(current(), "stopping");
  assert.equal(stop.hidden, true);

  page.tick();
  const following = page.take("execution");
  obsolete.reply(200, phase("running")); await turn();
  assert.equal(current(), "stopping");
  assert.equal(refresh.disabled, true);
  assert.equal(page.pending(), false);
  following.reply(200, phase("interrupted")); await turn();
  assert.equal(current(), "interrupted");
  assert.equal(refresh.disabled, false);
  assert.equal(page.pending(), false);
  assert.deepEqual(page.requests, []);
});

test("Task3 mutations require authentication/origin/exact bounded JSON; errors do not expose private causes", async () => {
  const f = await fixture(); try {
    const post = (path: string, body: string, headers = f.headers) => fetch(f.api + path, { method: "POST", headers, body });
    assert.equal((await post("/prepare-preview", "{}", { ...f.headers, cookie: "wrong" })).status, 401);
    assert.equal((await post("/prepare-preview", "{}", { ...f.headers, origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await post("/prepare-preview", "{}", { ...f.headers, "content-type": "text/plain" })).status, 415);
    assert.equal((await post("/prepare-preview", JSON.stringify({ path: "C:\\private" }))).status, 400);
    assert.equal((await post("/prepare-preview", JSON.stringify({ excess: "x".repeat(600) }))).status, 413);
    assert.equal((await post("/prepare-confirm", JSON.stringify({ expectedHash: digest, receipt: {} }))).status, 400);
    assert.equal((await fetch(f.api + "/confirm", { headers: f.headers })).status, 405);
    assert.equal((await fetch(f.api + "/status?extra=1", { headers: f.headers })).status, 404);
    assert.equal(f.calls().writes, 0);
    const failed = await post("/confirm", JSON.stringify({ expectedHash: digest })); assert.equal(failed.status, 409);
    assert.doesNotMatch(await failed.text(), /private|secret|account|C:/);
  } finally { await f.close(); }
});
test("Task3 status cannot unlock an unknown POST while its exact host operation is still active", async () => {
  const f = await fixture(); try {
    const gate = f.blockWrite(), pending = fetch(f.api + "/prepare-preview", { method: "POST", headers: f.headers, body: "{}" });
    await gate.started;
    assert.equal((await fetch(f.api + "/status", { headers: f.headers })).status, 409);
    assert.equal((await fetch(f.api + "/prepare-preview", { method: "POST", headers: f.headers, body: "{}" })).status, 409);
    assert.equal(f.calls().writes, 1); gate.finish(); assert.equal((await pending).status, 200);
    const current = await fetch(f.api + "/status", { headers: f.headers }); assert.equal(current.status, 200); assert.equal((await current.json()).phase, "preparation-preview");
  } finally { await f.close(); }
});
test("Task3 status started before a completed mutation discards its older DTO", async () => {
  const f = await fixture(); try {
    const gate = f.blockRead(), pending = fetch(f.api + "/status", { headers: f.headers }); await gate.started;
    const changed = await fetch(f.api + "/prepare-preview", { method: "POST", headers: f.headers, body: "{}" }); assert.equal(changed.status, 200);
    gate.finish(); assert.equal((await pending).status, 409);
    const current = await fetch(f.api + "/status", { headers: f.headers }); assert.equal(current.status, 200); assert.equal((await current.json()).phase, "preparation-preview");
  } finally { await f.close(); }
});

test("paired Task3 detail authenticates before reading and rejects a concurrent authoring revision", async () => {
  const f = await fixture({ async status() { return { id, configSha256: digest }; } } as never, undefined, true);
  try {
    assert.equal((await fetch(f.api + "/detail")).status, 401);
    assert.deepEqual(f.calls(), { reads: 0, writes: 0 });
    assert.equal((await fetch(f.api + "/detail", { method: "POST", headers: f.headers, body: "{}" })).status, 405);
    assert.equal((await fetch(f.api + "/detail?extra=1", { headers: f.headers })).status, 404);
    const gate = f.blockRead(), pending = fetch(f.api + "/detail", { headers: f.headers });
    await gate.started;
    assert.equal((await fetch(f.api + "/prepare-preview", { method: "POST", headers: f.headers, body: "{}" })).status, 200);
    gate.finish();
    assert.equal((await pending).status, 409);
    const latest = await fetch(f.api + "/detail", { headers: f.headers });
    assert.equal(latest.status, 200);
    assert.equal((await latest.json()).contract.phase, "preparation-preview");
  } finally { await f.close(); }
});

test("Task3 separates registration, read-only execution status, and an explicit authenticated start", async () => {
  let starts = 0, stops = 0, reconciliations = 0;
  const activityReads: (string | undefined)[] = [];
  const observations: string[] = [];
  const observe = createTask3DecisionObserver("shadow", ({ model, input, questions }) => {
    observations.push(input);
    if (observations.length > 1) throw Error("private");
    return { model, answers: [{ name: questions[0]?.name, type: "choice", choice: "settled", confidence: 1,
      probabilities: [{ value: "owner_review", probability: 0 }, { value: "working", probability: 0 }, { value: "settled", probability: 1 }] }] };
  });
  const stopHash = "b".repeat(64);
  const f = await fixture({
    async status(id) { return { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "ready", canStart: true }; },
    async activity(id, step) {
      activityReads.push(step);
      if (step && step !== "analysis") throw Error("C:\\private\\journal");
      return { schema: "negi-task3-activity/1", id, configSha256: digest, steps: [], selected: step ? { stepId: step, outputs: null } : null };
    },
    liveOutput(id) { return { id, status: "live", configSha256: digest, stepId: "analysis", text: "live fixture", truncated: false }; },
    async start(id, hash) {
      assert.equal(hash, digest); starts++;
      return { schema: "negi-task3-execution-view/1", id, configSha256: hash, phase: "running", canStart: false, stopSha256: stopHash };
    },
    stop(id, hash) {
      assert.equal(hash, stopHash); stops++;
      return { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "stopping", canStart: false };
    },
    async reconcile(id, hash) {
      assert.equal(hash, digest); reconciliations++;
      return { schema: "negi-task3-execution-view/1", id, configSha256: digest, phase: "awaiting-verification", canStart: false, canVerify: true };
    },
    async verify(id, hash) {
      assert.equal(hash, digest);
      return { schema: "negi-task3-execution-view/1", id, configSha256: hash, phase: "verifying", canStart: false };
    },
    async accept(id, hash) {
      assert.equal(hash, digest);
      return { schema: "negi-task3-execution-view/1", id, configSha256: hash, phase: "accepted", canStart: false };
    },
    async previewApplication(id, hash) {
      assert.equal(hash, digest);
      return { schema: "negi-task3-application-preview/1", id, reviewSha256: hash, previewSha256: digest,
        head: "f".repeat(40), ref: "refs/heads/main", hold: null, files: [{ path: "docs/result.txt", operation: "add" }] };
    },
    async apply(id, hash) {
      assert.equal(hash, digest);
      return { schema: "negi-task3-execution-view/1", id, configSha256: hash, phase: "accepted", canStart: false };
    },
    async previewUndo(id, hash) {
      assert.equal(hash, digest);
      return { schema: "negi-task-application-undo-action-preview/1", runId: id, operationId: id, configSha256: hash,
        status: "ready", canRollback: true, previewSha256: digest, note: "復元できます", files: [] };
    },
    async undo(id, hash) {
      assert.equal(hash, digest);
      return { schema: "negi-task3-execution-view/1", id, configSha256: hash, phase: "accepted", canStart: false };
    },
  }, observe);
  try {
    const post = (path: string, body: unknown, headers = f.headers) =>
      fetch(f.api + path, { method: "POST", headers, body: JSON.stringify(body) });
    assert.equal((await post("/register", { expectedHash: digest })).status, 200);
    assert.equal((await fetch(f.api + "/live-output")).status, 401);
    assert.equal((await post("/live-output", {})).status, 405);
    assert.equal((await fetch(f.api + "/live-output?task=other", { headers: f.headers })).status, 404);
    const output = await fetch(f.api + "/live-output", { headers: f.headers });
    assert.equal(output.headers.get("cache-control"), "no-store");
    assert.deepEqual(await output.json(), { id, status: "live", configSha256: digest, stepId: "analysis", text: "live fixture", truncated: false });
    assert.equal((await fetch(f.api + "/activity")).status, 401);
    assert.equal((await post("/activity", {})).status, 405);
    for (const query of ["?step=", "?step=analysis&step=other", "?path=foreign", "?step=%00"]) {
      assert.equal((await fetch(f.api + "/activity" + query, { headers: f.headers })).status, 400);
    }
    assert.deepEqual(activityReads, []);
    const list = await fetch(f.api + "/activity", { headers: f.headers });
    assert.equal(list.status, 200);
    assert.equal(list.headers.get("cache-control"), "no-store");
    assert.equal((await list.json()).selected, null);
    const detail = await fetch(f.api + "/activity?step=analysis", { headers: f.headers });
    assert.deepEqual((await detail.json()).selected, { stepId: "analysis", outputs: null });
    const wrongStep = await fetch(f.api + "/activity?step=foreign", { headers: f.headers });
    assert.equal(wrongStep.status, 409);
    assert.doesNotMatch(await wrongStep.text(), /private|journal/);
    assert.deepEqual(activityReads, [undefined, "analysis", "foreign"]);
    assert.equal((await fetch(f.api + "/execution")).status, 401);
    const status = await fetch(f.api + "/execution", { headers: f.headers });
    assert.equal(status.status, 200);
    assert.deepEqual(await status.json(), { schema: "negi-task3-execution-view/1", id, configSha256: digest,
      phase: "ready", canStart: true, decisionShadow: { status: "shadow", source: "mock",
        core: "owner_review", comparison: "settled", agrees: false } });
    assert.deepEqual(observations, ['{"phase":"ready"}']);
    assert.equal(starts, 0);
    assert.equal((await post("/start", { expectedHash: digest }, { ...f.headers, origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await post("/start", { expectedHash: digest, checkout: "foreign" })).status, 400);
    assert.equal(starts, 0);
    const started = await post("/start", { expectedHash: digest });
    assert.equal(started.status, 202);
    const startedView = await started.json();
    assert.equal(startedView.stopSha256, stopHash);
    assert.equal(startedView.decisionShadow, undefined);
    assert.equal(observations.length, 1);
    const held = await fetch(f.api + "/execution", { headers: f.headers });
    assert.equal(held.status, 200);
    assert.deepEqual(await held.json(), { schema: "negi-task3-execution-view/1", id, configSha256: digest,
      phase: "ready", canStart: true, decisionShadow: { status: "held" } });
    assert.equal(starts, 1);
    assert.equal((await fetch(f.api + "/stop", { headers: f.headers })).status, 405);
    assert.equal((await post("/stop", { expectedHash: stopHash }, { ...f.headers, cookie: "wrong" })).status, 401);
    assert.equal((await post("/stop", { expectedHash: stopHash }, { ...f.headers, origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await post("/stop", { expectedHash: stopHash, processId: 1 })).status, 400);
    assert.equal(stops, 0);
    const stopping = await post("/stop", { expectedHash: stopHash });
    assert.equal(stopping.status, 202);
    assert.equal((await stopping.json()).phase, "stopping");
    assert.equal(stops, 1);
    assert.equal((await fetch(f.api + "/reconcile", { headers: f.headers })).status, 405);
    assert.equal((await post("/reconcile", { expectedHash: digest }, { ...f.headers, cookie: "wrong" })).status, 401);
    assert.equal((await post("/reconcile", { expectedHash: digest }, { ...f.headers, origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await post("/reconcile", { expectedHash: digest, outputRef: "foreign" })).status, 400);
    assert.equal(reconciliations, 0);
    const reconciled = await post("/reconcile", { expectedHash: digest });
    assert.equal(reconciled.status, 200);
    assert.equal((await reconciled.json()).canVerify, true);
    assert.equal(reconciliations, 1); assert.equal(starts, 1);
    assert.equal((await post("/verify", { expectedHash: digest })).status, 202);
    assert.equal((await post("/accept", { expectedHash: digest }, { ...f.headers, origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await post("/accept", { expectedHash: digest })).status, 200);
    assert.equal((await post("/apply-preview", { expectedHash: digest }, { ...f.headers, origin: "https://foreign.invalid" })).status, 403);
    const preview = await post("/apply-preview", { expectedHash: digest });
    assert.equal(preview.status, 200);
    assert.equal((await preview.json()).reviewSha256, digest);
    assert.equal((await post("/apply", { expectedHash: digest, repository: "foreign" })).status, 400);
    assert.equal((await post("/apply", { expectedHash: digest })).status, 200);
    assert.equal((await post("/undo-preview", { expectedHash: digest })).status, 200);
    assert.equal((await post("/undo", { expectedHash: digest }, { ...f.headers, origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await post("/undo", { expectedHash: digest })).status, 200);
  } finally { await f.close(); }
});

test("formal start conflict links to the holder without losing the connection or starting work",async()=>{
  const page=planPageFixture(),turn=()=>new Promise<void>(resolve=>setImmediate(resolve));
  page.take("status").reply(200,{...view("registered"),planningReceipt:{projectId:"docs-project",requestId:id}});
  await turn();
  page.take("execution").reply(200,{schema:"negi-task3-execution-view/1",id,configSha256:digest,phase:"ready",canStart:true});
  await turn();
  for(const [phase,expected] of [["active",/範囲を分け/],["ready",/受信待ち/],["uncertain",/切断だけでは/]] as const){
    const start=page.element("actions").childNodes.find(node=>node.textContent==="実行を開始")!;
    assert.equal(start.disabled,false);
    start.listeners.get("click")!();
    page.take("start-preview","POST").reply(409,{code:"scope-occupied",conflict:{path:"docs",taskId:"other",host:"pi",phase}});
    await turn();
    assert.equal(page.element("conflict").hidden,false);
    assert.match(page.element("conflict-text").textContent,/docs.*other.*pi/);
    assert.match(page.element("conflict-text").textContent,expected);
    assert.equal(page.element("conflict-link").href,"/planning/development#task-other");
    assert.equal(page.element("connection").dataset.connection,"online");
    assert.deepEqual(page.requests,[]);
  }
});
test("Task3 shows the full combined patch and offers a separate local finish only after a verified push", async () => {
  const {page,find,turn}=await appliedTaskPage();
  const taskId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",panel=page.element("publication");
  const confirmations:string[]=[];
  Object.assign(page.window,{confirm:(question:string)=>{confirmations.push(question);return confirmations.length!==2;}});
  const click=(name:string)=>{
    const button=find(name);assert.ok(button&&!button.disabled,name);button.listeners.get("click")!();
  };
  const result={taskId,branch:"negi/task-"+taskId,workBranch:"feat/phone",base:"1".repeat(40),author:"Example",
    message:"Apply verified Teams task "+taskId,files:["docs/result.txt"],commit:"2".repeat(40),clean:false,
    url:"https://github.com/example/project.git",previewSha256:"a".repeat(64)};
  const combined={...result,base:"3".repeat(40),commit:"4".repeat(40),sourceCommit:result.commit,common:"5".repeat(40),ahead:3,
    patch:"-before\n+<script>previous edit</script>\n+reviewed change\n",previewSha256:"b".repeat(64)};
  const send=async(label:string,operation:string,response:object)=>{
    click(label);
    const pending=page.take("publication","POST"),body=JSON.parse(String(pending.options.body));
    assert.equal(body.operation,operation);
    pending.reply(200,response);await turn();
    return body.expectedHash;
  };
  await send("コミット・送信先を確認","publication",{...result,status:"committed"});
  await send("GitHubの送信先を確認","remote",{...combined,status:"push_ready"});
  assert.ok(panel.childNodes.some(node=>node.textContent===combined.patch));
  assert.ok(panel.childNodes.some(node=>node.textContent.includes("3件のコミット")));
  const finish="作業ブランチを進めて次の依頼に備える";
  assert.equal(find(finish),undefined);
  const published={...combined,status:"published",previewSha256:"c".repeat(64)};
  assert.equal(await send("GitHubにプッシュ","push",published),combined.previewSha256);
  assert.ok(confirmations[0].includes("以前の変更")&&confirmations[0].includes(combined.commit));
  click(finish);assert.deepEqual(page.requests,[]);
  assert.ok(confirmations[1].includes(result.workBranch)&&confirmations[1].includes(result.commit));
  assert.equal(await send(finish,"finish",{...published,clean:true}),published.previewSha256);
  assert.equal(find(finish),undefined);
  assert.equal(find("元に戻す内容を確認"),undefined);
  assert.equal(panel.childNodes.find(node=>node.textContent==="次の開発依頼を作成")?.href,"/planning/development#new");
});

test("Task3 skips committing a verified clean child and surfaces overlapping work without offering a push",async()=>{
  const {page,find,turn}=await appliedTaskPage();
  const taskId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  find("コミット・送信先を確認")!.listeners.get("click")!();
  page.take("publication","POST").reply(200,{status:"committed",taskId,branch:"negi/task-"+taskId,
    workBranch:"feat/phone",base:"1".repeat(40),author:"Example",message:"task",files:["docs/result.txt"],
    commit:"2".repeat(40),clean:true,url:"https://github.com/example/project.git",previewSha256:"a".repeat(64)});
  await turn();
  assert.equal(find("専用ブランチにコミット"),undefined);
  assert.equal(find("元に戻す内容を確認"),undefined);
  find("GitHubの送信先を確認")!.listeners.get("click")!();
  page.take("publication","POST").reply(409,{code:"publication-held",error:"両方で変更がありました。"});
  await turn();
  assert.ok(page.element("publication").childNodes.some(node=>node.textContent.includes("両方で変更")));
  assert.equal(find("GitHubにプッシュ"),undefined);
  assert.deepEqual(page.requests,[]);
});
