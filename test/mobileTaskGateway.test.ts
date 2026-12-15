import assert from "node:assert/strict";
import { createServer, request, type RequestListener } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { createMobileTaskGateway } from "../src/server/orchestration/mobileTaskGateway.ts";
import { createTask3AuthoringHttp } from "../src/server/orchestration/task3AuthoringHttp.ts";
import { createDotsReviewResultsHttp } from "../src/server/orchestration/fileBridgeDotsResultsHttp.ts";
import { createFileBridgeHttp } from "../src/server/orchestration/fileBridgeHttp.ts";
import type { Task3AuthoringView } from "../src/server/orchestration/task3Authoring.ts";

const task = "abcdefab-cdef-4abc-8def-abcdefabcdef", hash = "a".repeat(64);
const coreToken = "synthetic-core-token", owner = "owner_" + "p".repeat(32);
const api = `/api/task-plans/v3/${task}`, taskPage = `/task-plans/v3?id=${task}`, review = `/dots-reviews?task=${task}`;

async function serve(listener: RequestListener) {
  const server = createServer(listener);
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  return { origin, async close() { server.close(); server.closeAllConnections(); await once(server, "close"); } };
}

test("Muse result forms use only a bounded authenticated same-origin POST and the exact task return", async () => {
  let target = `/file-bridge?task=${task}#bridge-muse`, forwarded = 0;
  const core = await serve(async (req, res) => {
    forwarded++;
    assert.equal(req.url, `/api/file-bridge/muse-result?task=${task}`);
    assert.equal(req.headers.cookie, "ebi_auth=" + coreToken);
    assert.equal(req.headers.origin, core.origin);
    assert.equal(req.headers["content-type"], "application/x-www-form-urlencoded");
    assert.equal(req.headers["x-negi-mobile-task-view"], "1");
    let bytes = ""; for await (const part of req) bytes += part;
    assert.equal(bytes, "manifest=" + hash + "&result=fixture");
    res.writeHead(303, { Location: target, "Set-Cookie": "private-core-cookie=secret" }); res.end();
  });
  let handler: ReturnType<typeof createMobileTaskGateway>;
  const gateway = await serve((req, res) => void handler(req, res));
  handler = createMobileTaskGateway(gateway.origin, core.origin, owner, coreToken);
  const path = `/api/file-bridge/muse-result?task=${task}`;
  try {
    const login = await fetch(gateway.origin + "/login", { method: "POST", headers: { Origin: gateway.origin, "Content-Type": "application/json" }, body: JSON.stringify({ token: owner }) });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const headers = { Origin: gateway.origin, Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" };
    const post = (url = path, extra = {}, body = "manifest=" + hash + "&result=fixture") => fetch(gateway.origin + url, { method: "POST", headers: { ...headers, ...extra }, body, redirect: "manual" });
    assert.equal((await post(path, { Cookie: "" })).status, 401);
    assert.equal((await post(path, { Origin: "https://outside.invalid" })).status, 403);
    assert.equal((await post(path, { Origin: "null" })).status, 403);
    assert.equal((await post(path, { "Content-Type": "application/json" })).status, 415);
    assert.equal((await post(path, {}, "x".repeat(3 * 24_576 + 1025))).status, 413);
    const chunked = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(gateway.origin + path, { method: "POST", headers: { ...headers, "Transfer-Encoding": "chunked" } }, res => { res.resume(); resolve(res.statusCode); });
      req.once("error", reject); req.write("x".repeat(3 * 24_576)); req.end("x".repeat(1025));
    });
    assert.equal(chunked, 413);
    for (const suffix of ["", "?task=../private", `?task=${task}&task=${task}`, `?task=${task}&other=1`])
      assert.equal((await post("/api/file-bridge/muse-result" + suffix)).status, 404);
    assert.equal((await fetch(gateway.origin + path, { headers })).status, 404);
    assert.equal(forwarded, 0);
    const saved = await post();
    assert.equal(saved.status, 303); assert.equal(saved.headers.get("location"), target);
    assert.equal(saved.headers.get("set-cookie"), null);
    for (target of ["/control/private", "/file-bridge?task=other#bridge-muse", "https://outside.invalid/", `//outside.invalid/file-bridge?task=${task}#bridge-muse`]) {
      const held = await post(); assert.equal(held.status, 503); assert.equal(held.headers.get("location"), null);
    }
    assert.equal(forwarded, 5);
  } finally { await gateway.close(); await core.close(); }
});

test("the mobile gateway forwards authenticated Task3 operations and evidence through an exact route allowlist", async () => {
  const received: { path: string; cookie?: string; origin?: string; authorization?: string; forwarded?: string; mobileView?: string | string[] }[] = [];
  const actions: string[] = [];
  const fixtureView = { id: task, phase: "registered", title: "Synthetic mobile task" } as Task3AuthoringView;
  const service: NonNullable<Parameters<typeof createTask3AuthoringHttp>[0]> = {
    async status() { return fixtureView; },
    async detail(id, readExecution) { return { contract: fixtureView, execution: await readExecution(id) }; },
    async confirm(id, expected) {
      assert.equal(id, task); assert.equal(expected, hash); actions.push("confirm"); return fixtureView;
    }, async previewPreparation() { throw Error("Unexpected write"); }, async confirmPreparation() { throw Error("Unexpected write"); },
    async previewApproval() { throw Error("Unexpected write"); }, async register() { throw Error("Unexpected write"); },
  };
  const execution = { async status(id: string) {
    return { id, configSha256: hash, review: { record: { projectId: "mobile-fixture", baseCommit: "b".repeat(40), verificationSha256: hash,
      outcome: "failed", verifiedAt: "2026-11-07T00:00:00.000Z", acceptedAt: null },
      reviewSha256: hash, checks: [{ requirement: "private requirement", passed: false }], files: [] } };
  }, async stop(id: string, expected: string) {
    assert.equal(id, task); assert.equal(expected, hash); actions.push("stop"); return { phase: "stopping" };
  }, async activity(id: string, step: string) { return { id, step, outputs: ["synthetic result"] }; },
  async previewApplicationRecovery(id: string, kind: string, expected: string) {
    assert.equal(id, task); assert.equal(kind, "undo"); assert.equal(expected, hash);
    actions.push("recovery-preview"); return { kind, id };
  },
  async confirmApplicationRecovery(id: string, kind: string, mode: string, expected: string) {
    assert.equal(id, task); assert.equal(kind, "undo"); assert.equal(mode, "native"); assert.equal(expected, hash);
    actions.push("recovery-confirm"); return { kind, id };
  },
  currentOperation() { return { id: task, phase: "applying" }; },
  liveOutput(id: string) { return { id, text: "synthetic live output" }; } } as unknown as Parameters<typeof createTask3AuthoringHttp>[2];
  const auth = { token: coreToken }, task3 = createTask3AuthoringHttp(service, auth, execution, true, true);
  const dots = createDotsReviewResultsHttp({ async overview() { return { entries: [], requests: [], needsCheck: false }; } }, auth);
  const bridge = createFileBridgeHttp({ async status() { return null; }, async catalog(page) { return { page, entries: [], more: false, truncated: false }; },
    async input(id, artifact) { assert.equal(id, task); assert.equal(artifact, "artifact-" + hash); return { path: "結果.json", data: Buffer.from("{}\n") }; },
    async localCandidates() { throw Error("Unexpected write"); }, async planLocal() { throw Error("Unexpected write"); },
    async saveLocal() { throw Error("Unexpected write"); }, async resume() { throw Error("Unexpected write"); } }, auth);
  let drop = false, upstreamRedirect = false;
  const core = await serve(async (req, res) => {
    received.push({ path: req.url!, cookie: req.headers.cookie, origin: req.headers.origin, authorization: req.headers.authorization,
      forwarded: req.headers["x-forwarded-host"] as string | undefined, mobileView: req.headers["x-negi-mobile-task-view"] });
    const url = new URL(req.url!, "http://localhost");
    if (drop && url.pathname === api + "/stop") { req.socket.destroy(); return; }
    if (upstreamRedirect && url.pathname === api + "/status") {
      res.writeHead(302, { Location: "/control/private", "Set-Cookie": "ebi_auth=" + coreToken }); res.end(); return;
    }
    res.setHeader("Set-Cookie", "ebi_auth=" + coreToken);
    if (await task3(req, res, url) || await dots(req, res, url) || await bridge(req, res, url)) return;
    res.writeHead(200); res.end("unexpected Core endpoint");
  });
  let handler: ReturnType<typeof createMobileTaskGateway>;
  const gateway = await serve((req, res) => void handler(req, res));
  handler = createMobileTaskGateway(gateway.origin, core.origin, owner, coreToken);
  const get = (path: string, headers?: HeadersInit) => fetch(gateway.origin + path, { headers, redirect: "manual" });
  const post = (path: string, body: unknown, origin = gateway.origin, cookie?: string) => fetch(gateway.origin + path, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body), redirect: "manual",
  });
  try {
    const denied = await get(taskPage);
    assert.equal(denied.status, 302);
    assert.equal(denied.headers.get("location"), "/login?returnTo=" + encodeURIComponent(taskPage));
    assert.match(await (await get(denied.headers.get("location")!)).text(), new RegExp(`location.href = "${taskPage.replace("?", "\\?")}"`));
    const dotsLogin = await get(review);
    assert.equal(dotsLogin.headers.get("location"), "/login?returnTo=" + encodeURIComponent(review));
    assert.ok((await (await get(dotsLogin.headers.get("location")!)).text()).includes(`location.href = "${review}"`));
    assert.ok((await (await get("/login?returnTo=%2Fcontrol%2Fprivate")).text()).includes('location.href = "/file-bridge"'));
    assert.equal((await get(api + "/status", { Cookie: "ebi_auth=" + coreToken })).status, 401);
    assert.equal((await get(api + "/trial-evidence")).status, 401);
    assert.equal((await get(api + "/detail")).status, 401);
    assert.equal((await post("/login", { token: owner }, "https://different.invalid")).status, 403);
    assert.equal((await post("/login", { token: coreToken })).status, 401);
    assert.equal(received.length, 0);

    const login = await post("/login", { token: owner });
    assert.equal(login.status, 200);
    const session = login.headers.get("set-cookie")!;
    assert.match(session, /^negi_task_ui=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=1800$/);
    const cookie = session.split(";")[0]!;
    const browser = { Cookie: cookie, Authorization: "Bearer unrelated", "X-Forwarded-Host": "bad.invalid" };
    const html = await get(taskPage, browser);
    assert.equal(html.status, 200);
    const taskHtml = await html.text();
    assert.match(taskHtml, /Task計画の確認/);
    assert.match(taskHtml, /mobile=true/);
    assert.equal(received.find(row => row.path === taskPage)?.mobileView, "1");
    assert.equal(html.headers.get("set-cookie"), null);
    assert.equal(html.headers.get("cache-control"), "no-store");
    assert.equal((await (await get(api + "/status", browser)).json()).title, fixtureView.title);
    assert.equal((await (await get(api + "/detail", browser)).json()).contract.title, fixtureView.title);
    assert.equal((await get(api + "/detail?extra=1", browser)).status, 404);
    assert.equal((await post(api + "/detail", {}, gateway.origin, cookie)).status, 404);
    assert.equal((await (await get(api + "/activity?step=step-1", browser)).json()).step, "step-1");
    assert.equal((await (await get(api + "/live-output", browser)).json()).text, "synthetic live output");
    const operation = await get(api + "/operation", browser);
    assert.equal(operation.status, 200); assert.equal((await operation.json()).phase, "applying");
    const trial = await get(api + "/trial-evidence", browser);
    assert.equal(trial.status, 200);
    assert.equal(trial.headers.get("content-disposition"), `attachment; filename="negi-task3-trial-${task}.json"`);
    const evidence = await trial.json();
    assert.deepEqual(evidence.verification, { sha256: hash, outcome: "failed", recordedAt: "2026-11-07T00:00:00.000Z",
      totalChecks: 1, passedChecks: 0 });
    assert.equal(evidence.pilot.workClassification, "unclassified");
    assert.match(await (await get(review, browser)).text(), /Dotsのレビュー記録/);
    assert.equal((await get("/file-bridge", browser)).status, 200);
    const download = await get(`/api/file-bridge/input?artifact=artifact-${hash}&task=${task}`, browser);
    assert.equal(download.status, 200);
    assert.match(download.headers.get("content-disposition")!, /^attachment;/);
    assert.equal(await download.text(), "{}\n");
    assert.equal(received.length, 10);
    assert.equal(received.find(row => row.path === "/file-bridge")?.mobileView, "1");
    assert.ok(received.every(row => row.cookie === "ebi_auth=" + coreToken && row.origin === undefined && !row.authorization && !row.forwarded));

    for (const path of ["/control/private", "/ws", "/account-identity", "/api/worker/poll", "/file-bridge/new", "/file-bridge/drive",
      `/api/file-bridge/muse-return-plan?scope=${hash}&task=${task}`,
      api + "/status?token=invalid", api + "/activity?step=a&step=b", api + "/trial-evidence?task=other", api + "/start", taskPage + "&id=" + task]) {
      assert.equal((await get(path, browser)).status, 404, path);
    }
    assert.equal((await post(api + "/trial-evidence", {}, gateway.origin, cookie)).status, 404);
    assert.equal((await post(api + "/operation", {}, gateway.origin, cookie)).status, 404);
    assert.equal((await get(api + "/operation?task=other", browser)).status, 404);
    const rawStatus = await new Promise<number | undefined>((resolve, reject) => {
      const raw = request(gateway.origin, { path: `/control/%2e%2e${taskPage}`, headers: browser }, res => { res.resume(); resolve(res.statusCode); });
      raw.once("error", reject); raw.end();
    });
    assert.equal(rawStatus, 404);
    assert.equal((await post("/api/file-bridge/muse-result?task=" + task, {}, gateway.origin, cookie)).status, 415);
    assert.equal((await post(api + "/stop", { expectedHash: hash }, "https://different.invalid", cookie)).status, 403);
    assert.equal((await post(api + "/stop", { expectedHash: "x".repeat(600) }, gateway.origin, cookie)).status, 413);
    assert.equal(received.length, 10);
    assert.equal((await post(api + "/confirm", { expectedHash: hash }, gateway.origin, cookie)).status, 200);
    assert.equal((await post(api + "/stop", { expectedHash: hash }, gateway.origin, cookie)).status, 202);
    assert.deepEqual(actions, ["confirm", "stop"]);
    assert.ok(received.slice(10).every(row => row.origin === core.origin && row.cookie === "ebi_auth=" + coreToken));
    const recovery = api + "/application-recovery-";
    assert.equal((await get(recovery + "preview", browser)).status, 404);
    assert.equal((await post(recovery + "confirm", { expectedHash: hash, kind: "undo", mode: "native" }, gateway.origin)).status, 401);
    assert.equal((await post(recovery + "confirm", { expectedHash: hash, kind: "undo", mode: "native" }, "https://different.invalid", cookie)).status, 403);
    assert.equal((await post(recovery + "preview", { expectedHash: hash, kind: "undo", path: "private" }, gateway.origin, cookie)).status, 400);
    assert.equal((await post(recovery + "confirm", { expectedHash: hash, kind: "undo", mode: "apply" }, gateway.origin, cookie)).status, 400);
    assert.deepEqual(actions, ["confirm", "stop"]);
    assert.equal((await post(recovery + "preview", { expectedHash: hash, kind: "undo" }, gateway.origin, cookie)).status, 200);
    assert.equal((await post(recovery + "confirm", { expectedHash: hash, kind: "undo", mode: "native" }, gateway.origin, cookie)).status, 200);
    assert.deepEqual(actions, ["confirm", "stop", "recovery-preview", "recovery-confirm"]);

    drop = true;
    assert.equal((await post(api + "/stop", { expectedHash: hash }, gateway.origin, cookie)).status, 502);
    assert.equal(received.filter(row => row.path === api + "/stop").length, 2);
    upstreamRedirect = true;
    const unavailable = await get(api + "/status", browser);
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get("location"), null);
    assert.equal(unavailable.headers.get("set-cookie"), null);
    assert.ok(!received.some(row => row.path === "/control/private"));
  } finally { await gateway.close(); await core.close(); }
});

test("a forwarded protocol header does not turn a plain socket into the mobile HTTPS gateway", async () => {
  const handler = createMobileTaskGateway("https://mobile.invalid", "http://127.0.0.1:65534", owner, coreToken);
  const listener = await serve((req, res) => void handler(req, res));
  try {
    const response = await fetch(listener.origin + taskPage, { headers: { Host: "mobile.invalid", "X-Forwarded-Proto": "https" }, redirect: "manual" });
    assert.equal(response.status, 400);
    assert.throws(() => createMobileTaskGateway(listener.origin, "http://192.0.2.1:8787", owner, coreToken), /loopback/);
    assert.throws(() => createMobileTaskGateway(listener.origin, "http://127.0.0.1:65534", owner, owner), /Distinct/);
  } finally { await listener.close(); }
});

test("the mobile Task3 home opens current and previous plans within the authenticated project", async () => {
  const projectPath = "/task-plans/v3?project=local.game", desktopDraft = "bcdefabc-defa-4abc-8def-bcdefabcdefa";
  const previousDraft = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const latestId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd", previousId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const previousPath = projectPath + "&request=" + previousId;
  const history = [latestId, previousId].map(requestId => ({ requestId, at: "2026-11-06T00:01:00.000Z" }));
  const projects = [{ id: "local.game", title: "開発 <img src=x>", hasRequest: true, applicationStorage: "different-volume" as const },
    { id: "empty", title: "受付なしプロジェクト", hasRequest: false }];
  let operation: ReturnType<NonNullable<NonNullable<Parameters<typeof createTask3AuthoringHttp>[2]>["currentOperation"]>> = { id: task, phase: "running" };
  let available = true;
  const reads: [string | undefined, string | undefined][] = [];
  const execution = { currentOperation: () => operation } as NonNullable<Parameters<typeof createTask3AuthoringHttp>[2]>;
  const coreHandler = createTask3AuthoringHttp(null, { token: coreToken }, execution, false, true, undefined, async (selected, requestId) => {
    reads.push([selected, requestId]);
    if (!available) throw Error("private storage path");
    const receipt = { requestId: requestId ?? latestId, phase: "completed" as const,
      drafts: [requestId === previousId ? { id: previousDraft, title: "前回の修正" } : { id: desktopDraft, title: "最新 <img src=x>" }] };
    const recent = [{ ...history[0]!, projectId: projects[0]!.id, title: projects[0]!.title }];
    return { projects, recent, selected: selected === "local.game" ? { projectId: selected, receipt, history, newer: null, older: null } :
      selected === "empty" && !requestId ? { projectId: selected, receipt: null, history: [], newer: null, older: null } : null };
  });
  const core = await serve((req, res) => void coreHandler(req, res, new URL(req.url!, "http://localhost")));
  let gatewayHandler: ReturnType<typeof createMobileTaskGateway>;
  const gateway = await serve((req, res) => void gatewayHandler(req, res));
  gatewayHandler = createMobileTaskGateway(gateway.origin, core.origin, owner, coreToken);
  const get = (path: string, cookie?: string) => fetch(gateway.origin + path, { headers: cookie ? { Cookie: cookie } : {}, redirect: "manual" });
  try {
    const denied = await get(projectPath);
    assert.equal(denied.status, 302);
    const loginUrl = denied.headers.get("location")!;
    assert.equal(loginUrl, "/login?returnTo=" + encodeURIComponent(projectPath));
    assert.ok((await (await get(loginUrl)).text()).includes(`location.href = "${projectPath}"`));
    const historyLogin = await get(previousPath);
    assert.equal(historyLogin.headers.get("location"), "/login?returnTo=" + encodeURIComponent(previousPath));
    assert.ok((await (await get(historyLogin.headers.get("location")!)).text()).includes(`location.href = "${previousPath}"`));
    assert.equal((await fetch(core.origin + projectPath, { redirect: "manual" })).status, 302);
    assert.deepEqual(reads, []);
    const login = await fetch(gateway.origin + "/login", { method: "POST", headers: { Origin: gateway.origin, "Content-Type": "application/json" }, body: JSON.stringify({ token: owner }) });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const response = await get("/task-plans/v3", cookie), html = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("content-security-policy")!, /default-src 'none'/);
    assert.ok(html.includes(`href="${taskPage}"`));
    assert.ok(html.includes(`href="${projectPath}"`));
    assert.ok(html.includes(`href="${projectPath}&amp;request=${latestId}"`));
    assert.match(html, /最近の計画受付/);
    assert.ok(html.includes("開発 &lt;img src=x&gt;"));
    assert.ok(!html.includes(desktopDraft));
    const projectHtml = await (await get(projectPath, cookie)).text();
    assert.ok(projectHtml.includes(`href="/task-plans/v3?id=${desktopDraft}"`));
    assert.match(projectHtml, /最新 &lt;img src=x&gt;/);
    assert.match(projectHtml, /data-project-space=/);
    assert.match(projectHtml, /依頼と回答/);
    const previous = await (await get(previousPath, cookie)).text();
    assert.match(previous, /選んだ受付の計画/);
    assert.ok(previous.includes(`href="/task-plans/v3?id=${previousDraft}"`));
    assert.ok(!previous.includes(desktopDraft));
    assert.equal((await get(`/task-plans/v3?id=${desktopDraft}`, cookie)).status, 200);
    const empty = await (await get("/task-plans/v3?project=empty", cookie)).text();
    assert.match(empty, /Taskはまだありません/);
    assert.doesNotMatch(empty, /<h2>反映時のファイルの退避先<\/h2>/);
    assert.equal((await get("/task-plans/v3?project=unknown", cookie)).status, 404);
    const cross = await get("/task-plans/v3?project=empty&request=" + previousId, cookie);
    assert.equal(cross.status, 404);
    assert.ok(!(await cross.text()).includes(previousDraft));
    assert.equal((await get("/task-plans/v3?request=" + previousId, cookie)).status, 404);
    assert.equal((await get(previousPath + "&request=" + latestId, cookie)).status, 404);
    assert.equal((await get(projectPath + "&project=empty", cookie)).status, 404);
    assert.equal((await get(projectPath + "&id=" + task, cookie)).status, 404);
    assert.equal((await fetch(gateway.origin + projectPath, { method: "POST", headers: { Origin: gateway.origin, Cookie: cookie } })).status, 404);
    const indexRead = [undefined, undefined];
    assert.deepEqual(reads, [indexRead, indexRead, indexRead, ["local.game", undefined], ["local.game", previousId],
      indexRead, ["empty", undefined], indexRead, ["empty", previousId]]);
    available = false;
    const held = await (await get(projectPath, cookie)).text();
    assert.match(held, /計画の受付を確認できません/);
    assert.ok(held.includes(`href="${taskPage}"`));
    assert.doesNotMatch(held, /private storage path/);
    operation = null;
    assert.match(await (await get(projectPath, cookie)).text(), /このCoreが処理中の実行や結果操作はありません/);
    operation = undefined;
    assert.match(await (await get(projectPath, cookie)).text(), /自宅PCの実行状況を確認できません/);
  } finally { await gateway.close(); await core.close(); }
});
