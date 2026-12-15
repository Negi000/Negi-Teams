import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { projectCompanionState, task3ProjectSpacePageHtml, type Task3ProjectSnapshot } from "../src/server/orchestration/task3ProjectSpace.ts";
import { createTask3AuthoringHttp } from "../src/server/orchestration/task3AuthoringHttp.ts";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", requestId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
function fixture() {
  const snapshot: Task3ProjectSnapshot = { observedAt: new Date().toISOString(), contract: {
    schema: "negi-task-authoring/3", id, phase: "registered", configSha256: "a".repeat(64),
    planningReceipt: { projectId: "project-a", requestId }, project: "開発プロジェクト",
    title: "READMEへ追記", objective: "既存内容を保持する", scope: { in: [], out: [], allowedPaths: ["README.md"] },
    plan: ["READMEを更新"], acceptance: ["固定検証に合格"], invariants: [], escalation: [], verification: ["git diff --check"],
    limits: { maxAttempts: 1, timeLimitMinutes: 5 }, references: [], policy: null,
    roles: [{ id: "editor", title: "実装担当", version: 1, instructions: "", inputs: [], outputs: [], access: "workspace-write",
      model: "worker-model", provider: "openai", adapter: "codex-app-server", parameters: {}, source: "project" }],
    workflow: { title: "文書更新", version: 1, steps: [{ id: "edit", roleId: "editor", dependsOn: [], contextFrom: [] }] },
    registered: true, dispatchHeld: true, executionStarted: false,
  }, execution: { schema: "negi-task3-execution-view/1", id, configSha256: "a".repeat(64), phase: "review", canStart: false,
    review: { checks: [{ requirement: "README", passed: true }, { requirement: "git diff --check", passed: true }], canAccept: true } as NonNullable<Task3ProjectSnapshot["execution"]>["review"] } };
  const input = { project: { id: "project-a", title: "開発プロジェクト" }, task: { id, title: "READMEへ追記" }, requestId, snapshot, fileBridge: true };
  return { snapshot, input };
}

test("review and passing checks stay awaiting human review, with GET-only result links", () => {
  const { input } = fixture(), html = task3ProjectSpacePageHtml(input);
  assert.match(html, /data-task-state="review"/); assert.match(html, /結果を確認する/);
  assert.equal([...html.matchAll(/aria-label="このプロジェクトの流れ"/g)].length, 1);
  assert.match(html, /固定検証 2 \/ 2 合格/); assert.match(html, /worker-model/);
  for (const anchor of ["#t3-review", "#t3-activity"]) assert(html.includes("?id=" + id + anchor));
  assert.ok(html.includes("request=" + requestId + "#project-conversation")); assert.match(html, /data-companion="ゲコ太" data-status="disconnected"/);
  assert.match(html, /data-companion="モカ" data-status="disconnected"/);
  assert.match(html, /<details class="companion-profiles"><summary>仲間のプロフィール<\/summary>/);
  assert.match(html, /<dt>ゲコ太（Dots）<\/dt>/);
  assert.ok(html.includes('href="/dots-reviews?task=' + id + '"'));
  assert.match(html, /href="\/file-bridge">保存したMuse回答を見る/);
  assert.doesNotMatch(html, /<form|<iframe|\/accept|\/start|\/apply|実行を開始/);
});

test("running without model acknowledgement is starting, and result failure is not success", () => {
  const { snapshot } = fixture(); snapshot.execution!.phase = "running";
  assert.equal(projectCompanionState(snapshot).key, "starting");
  snapshot.execution!.nativeProgress = { phase: "turn-acknowledged", at: snapshot.observedAt, processExitConfirmed: false };
  assert.equal(projectCompanionState(snapshot).key, "working");
  snapshot.execution!.phase = "verification-failed";
  assert.equal(projectCompanionState(snapshot).key, "attention");
  snapshot.execution!.phase = "accepted"; assert.equal(projectCompanionState(snapshot).label, "受入済み");
  snapshot.execution!.application = { application: { status: "applied" } } as NonNullable<typeof snapshot.execution>["application"];
  assert.equal(projectCompanionState(snapshot).label, "反映済み");
});

test("missing registered execution, stale timestamps, and unconfirmed phases show unknown", () => {
  const { snapshot } = fixture(); snapshot.execution = null;
  assert.equal(projectCompanionState(snapshot).key, "unknown");
  snapshot.contract.phase = "draft"; assert.equal(projectCompanionState(snapshot).key, "idle");
  snapshot.observedAt = "invalid"; assert.equal(projectCompanionState(snapshot).key, "unknown");
  snapshot.observedAt = new Date(Date.now() - 121_000).toISOString(); assert.equal(projectCompanionState(snapshot).key, "unknown");
});

test("foreign project, digest mismatch, and missing observations cannot lend Task evidence", () => {
  for (const mismatch of ["project", "digest", "unavailable"] as const) {
    const { snapshot, input } = fixture();
    if (mismatch === "project") snapshot.contract.planningReceipt!.projectId = "other";
    if (mismatch === "digest") snapshot.execution!.configSha256 = "b".repeat(64);
    if (mismatch === "unavailable") input.snapshot = null as unknown as Task3ProjectSnapshot;
    const html = task3ProjectSpacePageHtml(input);
    assert.match(html, /data-task-state="unknown"/); assert.doesNotMatch(html, /worker-model|固定検証 2/);
    assert.doesNotMatch(html, /担当Taskを見る|このTaskのレビュー記録/);
  }
});

test("project labels and objectives are escaped; a different provider is not called Codex", () => {
  const { snapshot, input } = fixture(); input.project.title = '<img src=x onerror="oops">';
  snapshot.contract.objective = "<script>oops</script>";
  snapshot.contract.roles[0]!.provider = "other-provider";
  const html = task3ProjectSpacePageHtml({ ...input, fileBridge: false });
  assert.match(html, /&lt;img/); assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<img|data-companion="Codex"/);
  assert.equal([...html.matchAll(/<script>/g)].length, 1);
  assert.match(html, /data-companion="実装担当"/);
  assert.match(html, /<dt>実装担当<\/dt>/);
  assert.doesNotMatch(html, /href="\/(?:dots-reviews|file-bridge)/);
});

test("project overview shows bounded signed file metadata without expanding text or implying acceptance", () => {
  const { snapshot, input } = fixture();
  const review = snapshot.execution!.review!;
  review.record = { projectId: input.project.id, verifiedAt: "2026-12-01T01:00:00Z" } as typeof review.record;
  review.files = Array.from({ length: 10 }, (_, index) => ({
    path: index === 0 ? "<img onerror=oops>" : "result-" + index,
    beforeExists: index !== 1, afterExists: index !== 2, before: "original-private-text", after: "changed-private-text",
  }));
  const html = task3ProjectSpacePageHtml({ ...input, readOnly: true, desktopNavigation: false });
  assert.match(html, /成果はレビュー待ちです。受入と元のリポジトリへの反映はまだです/);
  assert.match(html, /変更ファイル 10件/);
  assert.match(html, /<span>変更<\/span><bdi>&lt;img/);
  assert.match(html, /<span>追加<\/span><bdi>result-1/);
  assert.match(html, /<span>削除<\/span><bdi>result-2/);
  assert.match(html, /残り2件/);
  assert.match(html, /検証日時.*JST/);
  assert.match(html, /閲覧のみ/);
  assert.doesNotMatch(html, /href="\/storage"|result-8|result-9|private-text|<img/);
  assert.match(task3ProjectSpacePageHtml({ ...input, readOnly: true, desktopNavigation: true }), /href="\/storage"/);
  review.record.projectId = "different";
  assert.doesNotMatch(task3ProjectSpacePageHtml(input), /レビュー待ち|変更ファイル 10件|worker-model/);
  review.record.projectId = input.project.id;
  snapshot.contract.planningReceipt!.requestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  assert.doesNotMatch(task3ProjectSpacePageHtml(input), /レビュー待ち|変更ファイル 10件|worker-model/);
});

test("empty, pending, uncertain and completed-without-Task receipts have distinct project destinations", () => {
  const { input } = fixture();
  const base = { ...input, task: undefined, snapshot: null, requestId: undefined, project: { ...input.project, hasRequest: false } };
  const empty = task3ProjectSpacePageHtml({ ...base, desktopNavigation: true });
  assert.match(empty, /Taskはまだありません/);
  assert.match(empty, /href="\/planning">新しい依頼/);
  for (const view of [{ desktopNavigation: true, readOnly: true }, { desktopNavigation: false }])
    assert.doesNotMatch(task3ProjectSpacePageHtml({ ...base, ...view }), /href="\/planning"/);
  const previous = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const current = { ...base, requestId, project: { ...input.project, hasRequest: true },
    history: [requestId, previous, '<img src=x>'].map(id => ({ requestId: id, at: "2026-11-21T01:02:00Z" })) };
  for (const phase of ["running", "needs-reconciliation", "completed"] as const) {
    const html = task3ProjectSpacePageHtml({ ...current, planning: { phase, label: "現在の受付" } });
    assert.match(html, /data-task-state="planning"/);
    assert.match(html, /依頼と回答を確認する/);
    assert.ok(html.includes("&amp;request=" + previous + "#project-conversation"));
    assert.doesNotMatch(html, /Taskはまだありません|<img|固定検証 2|レビュー待ち/);
    assert.equal(html.includes("fromRequest="), phase === "completed");
    if (phase === "needs-reconciliation") assert.match(html, /再送せず/);
    if (phase === "completed") assert.match(html, /この受付に表示できるTaskはありません/);
  }
});

test("held application and verification failure do not appear as successful application", () => {
  const { input, snapshot } = fixture();
  const run = snapshot.execution!;
  run.phase = "verification-failed";
  run.review!.checks[1]!.passed = false;
  const failed = task3ProjectSpacePageHtml(input);
  assert.match(failed, /固定検証に合格していません/);
  assert.match(failed, /固定検証 1 \/ 2 合格/);
  assert.match(failed, /#t3-review">検証結果を見る/);
  run.phase = "accepted";
  run.application = { application: { status: "applied" }, undo: { status: "held" } } as NonNullable<typeof run.application>;
  const held = task3ProjectSpacePageHtml(input);
  assert.match(held, /反映状況を要確認/);
  assert.doesNotMatch(held, /反映済み|成果はレビュー待ち/);
});

test("authenticated project rendering reuses the detail reader and does not mutate a Task", async () => {
  const { snapshot } = fixture(); let reads = 0, writes = 0, unavailable = false;
  const denied = async () => { writes++; throw Error("must not write"); };
  const service = { status: async () => snapshot.contract, detail: async () => { reads++; if (unavailable) throw Error("private error"); return snapshot; },
    previewPreparation: denied, confirmPreparation: denied, previewApproval: denied, confirm: denied, register: denied };
  const execution = { status: async () => snapshot.execution, currentOperation: () => null, readOnly: true } as unknown as Parameters<typeof createTask3AuthoringHttp>[2];
  const overview = async () => ({ projects: [{ id: "project-a", title: "開発プロジェクト", hasRequest: true }], recent: [], selected: {
    projectId: "project-a", receipt: { requestId, phase: "completed" as const, drafts: [{ id, title: "READMEへ追記" }] }, history: [], newer: null, older: null } });
  const handler = createTask3AuthoringHttp(service as unknown as Parameters<typeof createTask3AuthoringHttp>[0], { token: "test" }, execution, false, true, undefined, overview);
  const server = createServer(async (req, res) => { if (!await handler(req, res, new URL(req.url!, "http://" + req.headers.host))) { res.writeHead(404); res.end(); } });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const address = server.address(); assert(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/task-plans/v3?project=project-a`;
  try {
    assert.equal((await fetch(url, { redirect: "manual" })).status, 302); assert.equal(reads, 0);
    for (const mobile of [false, true]) {
      const response = await fetch(url, { headers: { cookie: "ebi_auth=test", ...(mobile ? { "x-negi-mobile-task-view": "1" } : {}) } });
      assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "no-store");
      const html = await response.text(), csp = response.headers.get("content-security-policy")!;
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
      assert.equal(scripts.length, 1);
      const digest = createHash("sha256").update(scripts[0]![1]!).digest("base64");
      assert(csp.includes(`script-src 'sha256-${digest}';`));
      assert(csp.includes("form-action 'none'"));
      assert.match(html, /data-task-state="review"/);
    }
    unavailable = true;
    const html = await (await fetch(url, { headers: { cookie: "ebi_auth=test" } })).text();
    assert.match(html, /data-task-state="unknown"/); assert.doesNotMatch(html, /private error/); assert.equal(writes, 0);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("project navigation arrives before verification and does not reuse a previous Task for a new receipt", {timeout: 8000}, async () => {
  const { snapshot, input } = fixture();
  let currentRequest = requestId;
  let releaseDetail!: () => void;
  let waitForDetail = Promise.resolve();
  const project = { ...input.project, hasRequest: true };
  const overview = async (projectId?: string) => ({
    projects: [project], recent: [{ projectId: project.id, title: project.title, requestId: currentRequest, at: snapshot.observedAt }],
    selected: projectId === project.id ? { projectId, receipt: { requestId: currentRequest, phase: "completed" as const,
      drafts: [input.task] }, history: [], newer: null, older: null } : null,
  });
  const service = { detail: async () => { await waitForDetail; return snapshot; } };
  const execution = { status: async () => snapshot.execution, currentOperation: () => null };
  const handler = createTask3AuthoringHttp(service as unknown as Parameters<typeof createTask3AuthoringHttp>[0], {token:"test"},
    execution as unknown as Parameters<typeof createTask3AuthoringHttp>[2], false, true, undefined, overview);
  const server = createServer((req,res) => { void handler(req,res,new URL(req.url!, "http://localhost")); });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const address=server.address(); assert(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/task-plans/v3?project=project-a`;
  try {
    for (const pass of ["cold","return","changed"]) {
      if (pass === "changed") currentRequest = "ca26bd10-e625-45e3-a91c-4cd0c5a36d67";
      waitForDetail = new Promise(resolve => { releaseDetail = resolve; });
      const response = await fetch(url,{headers:{cookie:"ebi_auth=test"}});
      const reader = response.body!.getReader(), decoder = new TextDecoder();
      let first = "";
      while (!first.includes("</section>")) {
        const chunk = await reader.read(); assert.equal(chunk.done,false); first += decoder.decode(chunk.value,{stream:true});
      }
      assert.match(first,/class="quick-nav"/); assert.match(first,/href="\/file-bridge"/);
      assert.equal(first.includes('href="/task-plans/v3?id='+id+'"'), pass === "return");
      assert.equal(first.includes("前回の確認"),pass === "return");
      assert.doesNotMatch(first,/data-task-state=/);
      releaseDetail();
      let rest = "";
      for (;;) { const chunk=await reader.read(); if(chunk.done)break; rest+=decoder.decode(chunk.value,{stream:true}); }
      assert.match(rest,pass === "changed" ? /data-task-state="unknown"/ : /data-task-state="review"/);
      assert.equal((first+rest).split("<body>").length,2);
    }
    assert.equal((await fetch(url.replace("project-a","unknown"),{headers:{cookie:"ebi_auth=test"}})).status,404);
  } finally { releaseDetail?.(); server.closeAllConnections(); await new Promise<void>(resolve=>server.close(()=>resolve())); }
});

test("a joined project response withholds the status until the matching receipt and closing audits succeed", { timeout: 15_000 }, async () => {
  const { snapshot, input } = fixture();
  const project = { ...input.project, hasRequest: true };
  let reads = 0, finished!: () => void, release!: () => void;
  let close: Promise<void>, fail = false;
  const handler = createTask3AuthoringHttp({
    projectRecord: async () => ({ ...input.task, requestId, projectId: project.id, verification: { at: snapshot.observedAt, passed: 2, total: 2 } }),
    detail: async () => { reads++; return snapshot; },
  } as never, { token: "test" }, { status: async () => snapshot.execution } as never, false, true, undefined,
  async (projectId, requested, _mobileHome, observation) => {
    const index = { projects: [project], recent: [{ projectId: project.id, title: project.title, requestId, at: snapshot.observedAt }] };
    if (!projectId) { assert.equal(observation, undefined); return { ...index, selected: null }; }
    assert.equal(requested, undefined);
    assert.equal(observation?.requestId, requestId);
    assert.equal(observation?.projectId, project.id);
    assert.equal(observation?.id, id);
    assert.equal(await observation?.read(), true);
    finished();
    await close;
    if (fail) throw Error("private closing failure");
    return { ...index, selected: { projectId, receipt: { requestId, phase: "completed", drafts: [input.task] },
      history: [], newer: null, older: null } };
  });
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://localhost")); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  const address = server.address(); assert(address && typeof address !== "string");
  try {
    for (fail of [false, true]) {
      const readDone = new Promise<void>(resolve => { finished = resolve; });
      close = new Promise<void>(resolve => { release = resolve; });
      const response: Response = await fetch(`http://127.0.0.1:${address.port}/task-plans/v3?project=project-a`, { headers: { cookie: "ebi_auth=test" } });
      const reader = response.body!.getReader(), decoder = new TextDecoder();
      let html = "";
      while (!html.includes("保存済みの固定検証")) {
        const chunk = await reader.read(); assert.equal(chunk.done, false); html += decoder.decode(chunk.value);
      }
      await readDone;
      assert.doesNotMatch(html, /成果はレビュー待ちです|data-task-state="review"/);
      release();
      for (;;) { const chunk = await reader.read(); if (chunk.done) break; html += decoder.decode(chunk.value); }
      assert.equal(html.includes("成果はレビュー待ちです"), !fail);
      assert.doesNotMatch(html, /private closing failure/);
    }
    assert.equal(reads, 2, "only one status read per matching request");
  } finally { release?.(); server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); }
});

test("PC and mobile inspections keep separate reads and discard both snapshots after a write", { timeout: 15_000 }, async t => {
  const { snapshot, input } = fixture();
  const project = { ...input.project, hasRequest: true };
  let reads = 0, observations = 0, completed = 0, changed = false;
  let releaseReads!: () => void, releaseClosing!: () => void, bothReady!: () => void;
  const opening = new Promise<void>(resolve => { releaseReads = resolve; });
  const closing = new Promise<void>(resolve => { releaseClosing = resolve; });
  const observed = new Promise<void>((resolve, reject) => {
    bothReady = resolve;
    t.signal.addEventListener("abort", () => reject(t.signal.reason), { once: true });
  });
  const handler = createTask3AuthoringHttp({
    projectRecord: async () => ({ ...input.task, requestId, projectId: project.id }),
    detail: async () => {
      reads++;
      await opening;
      return changed ? { ...snapshot, execution: null } : snapshot;
    },
    previewPreparation: async () => { changed = true; return {}; },
  } as never, { token: "test" }, { status: async () => snapshot.execution } as never, false, false, undefined,
  async (projectId, _request, _mobileHome, observation) => {
    const index = { projects: [project], recent: [{ projectId: project.id, title: project.title, requestId, at: snapshot.observedAt }] };
    if (!projectId) return { ...index, selected: null };
    const reading = observation!.read();
    if (++observations === 2) releaseReads();
    if (await reading) completed++;
    if (completed === 2) bothReady();
    await closing;
    return { ...index, selected: { projectId, receipt: { requestId, phase: "completed", drafts: [input.task] },
      history: [], newer: null, older: null } };
  });
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://localhost")); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  const address = server.address(); assert(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port, cookie = "ebi_auth=test";
  try {
    const pages = await Promise.all(["0", "1"].map(mobile => fetch(origin + "/task-plans/v3?project=project-a",
      { headers: { cookie, "x-negi-mobile-task-view": mobile } })));
    await observed;
    assert.equal(reads, 2, "an independent inspection cannot borrow the other reader's storage lease");
    const write = await fetch(origin + "/api/task-plans/v3/" + id + "/prepare-preview",
      { method: "POST", headers: { cookie, origin, "content-type": "application/json" }, body: "{}" });
    assert.equal(write.status, 200); assert.equal(changed, true);
    releaseClosing();
    for (const page of pages) {
      const html = await page.text();
      assert.match(html, /data-task-state="unknown"/);
      assert.doesNotMatch(html, /data-task-state="review"|成果はレビュー待ちです/);
    }
    assert.ok(reads > 2);
  } finally {
    releaseReads(); releaseClosing(); server.closeAllConnections();
    await new Promise<void>(done => server.close(() => done()));
  }
});

test("a cold project shows its signed verification before the live audit; another receipt cannot supply it", {timeout: 8000}, async () => {
  const { snapshot, input } = fixture();
  const project = { ...input.project, hasRequest: true };
  let source: "match" | "foreign-project" | "foreign-request" = "match", release!: () => void;
  const service = {
    projectRecord: async () => ({ ...input.task, requestId: source === "foreign-request" ? "ca26bd10-e625-45e3-a91c-4cd0c5a36d67" : requestId,
      projectId: source === "foreign-project" ? "other" : project.id,
      verification: { at: snapshot.observedAt, passed: 2, total: 2 } }),
    detail: async () => snapshot,
  };
  const overview = async (projectId?: string) => {
    if (projectId) await new Promise<void>(resolve => { release = resolve; });
    return { projects: [project], recent: [{ projectId: project.id, title: project.title, requestId, at: snapshot.observedAt }],
      selected: projectId ? { projectId, receipt: { requestId, phase: "completed" as const, drafts: [input.task] },
        history: [], newer: null, older: null } : null };
  };
  for (source of ["match", "foreign-project", "foreign-request"] as const) {
    const foreign = source !== "match";
    const handler = createTask3AuthoringHttp(service as never, {token:"test"}, {status: async () => snapshot.execution} as never,
      false, true, undefined, overview);
    const server = createServer((req,res) => { void handler(req,res,new URL(req.url!, "http://localhost")); });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address(); assert(address && typeof address !== "string");
      const response = await fetch(`http://127.0.0.1:${address.port}/task-plans/v3?project=project-a`, {headers:{cookie:"ebi_auth=test"}});
      const reader = response.body!.getReader(), decoder = new TextDecoder();
      let html = "";
      const marker = foreign ? "Taskの記録を確認中" : "検証結果と差分を開く";
      while (!html.includes(marker)) {
        const chunk = await reader.read(); assert.equal(chunk.done, false); html += decoder.decode(chunk.value, {stream:true});
      }
      assert.doesNotMatch(html, /data-task-state=/);
      if (foreign) assert.doesNotMatch(html, /保存済みの固定検証|#t3-activity/);
      else { assert.match(html, /保存済みの固定検証 <strong>2 \/ 2 合格/); assert(html.includes(id + "#t3-activity")); }
      release();
      for (;;) { const chunk = await reader.read(); if (chunk.done) break; html += decoder.decode(chunk.value, {stream:true}); }
      assert.match(html, /data-task-state="review"/);
      assert.equal(html.includes("保存済みの固定検証"), !foreign);
    } finally { release?.(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  }
});
