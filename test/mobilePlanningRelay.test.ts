import assert from "node:assert/strict";
import { createServer, type RequestListener, type Server } from "node:http";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Script } from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { MobilePlanningQueue } from "../src/server/orchestration/mobilePlanningQueue.ts";
import { createMobilePlanningRelay, localMobileOrigin, mobilePlanningWorker, mobileRelayOrigin } from "../src/server/orchestration/mobilePlanningRelay.ts";
import { createTask3PlanningHttp } from "../src/server/orchestration/task3PlanningHttp.ts";
import { readTask3MobileProgress } from "../src/server/orchestration/task3MobileProgress.ts";
import type { Task3AuthoringView } from "../src/server/orchestration/task3Authoring.ts";
import type { Task3ExecutionView } from "../src/server/orchestration/task3ExecutionHost.ts";
import { Task3PlanningRejected } from "../src/server/orchestration/task3PlanningService.ts";
import type { Task3PlanningRequest, Task3PlanningStatus } from "../src/shared/task3Planning.ts";

const ownerKey = "owner_" + "a".repeat(32), workerKey = "worker_" + "b".repeat(32), coreKey = "synthetic_core_auth";
const input = { requestId: "1e60fb15-4f95-46c1-9848-93094c198c36", projectId: "demo", selectionId: "a".repeat(64), text: "合成依頼を計画する" };
const draft = "54cd4343-0b23-4a3b-8311-21d80353ebd7";
const refused = { ...input, requestId: "3e9cf428-e05a-42f0-9389-4c9288148484" };
const missing = { ...input, requestId: "c3965ff6-d8d0-4cf6-99eb-23075f85496c" };
const late = { ...input, requestId: "2f1d0348-a070-4983-94e0-dcc552b2d1b7" };
const authority = "c".repeat(64);
const taskUi = "https://task3.example:9443";
const catalog = { available: true, unavailableReason: null, projects: [{ id: "demo", title: "合成プロジェクト", latestRequestId: null,
  choices: [{ id: input.selectionId, version: 1, role: "計画担当", model: "synthetic-model", effort: "medium", handoffRequired: false }] }] };
const post = (url: string, body: unknown, headers: Record<string, string> = {}) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
async function serve(listener: RequestListener, port = 0) {
  const server = createServer(listener);
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  const address = server.address(); assert.ok(address && typeof address === "object");
  return { server, port: address.port, origin: "http://127.0.0.1:" + address.port };
}
function close(server: Server) {
  return new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
}
async function cleanup(root: string) { await rm(join(root, "mobile-planning.sqlite"), { force: true }); await rmdir(root); }

class PageElement {
  value = ""; hidden = false; href = ""; referrerPolicy = ""; textContent = ""; disabled = false;
  dataset: Record<string, string> = {};
  children: PageElement[] = [];
  onchange?: () => void;
  onclick?: () => Promise<void>;
  onsubmit?: (event: { preventDefault(): void }) => Promise<void>;
  constructor(readonly tag = "div") {}
  append(...elements: PageElement[]) { this.children.push(...elements); }
  replaceChildren() { this.children.length = 0; }
  removeAttribute(name: "href") { this[name] = ""; }
}

async function assertMobileHistoryLinks(script: Script, state: unknown, { draftHref, receiptHref, stage, coreUnavailable = false }:
  { draftHref?: string; receiptHref?: string; stage?: string; coreUnavailable?: boolean } = {}) {
  const elements = new Map<string, PageElement>(), requests: string[] = [];
  let refresh!: () => void, reachable = true;
  script.runInNewContext({
    AbortSignal, URL,
    document: { hidden: false, addEventListener() {}, createElement: (tag: string) => new PageElement(tag),
      getElementById(id: string) { if (!elements.has(id)) elements.set(id, new PageElement()); return elements.get(id); } },
    async fetch(path: string) { requests.push(path); if (!reachable) throw new Error("offline"); return { ok: true, status: 200, json: async () => state }; },
    setInterval(callback: () => void) { refresh = callback; },
  });
  const tick = () => new Promise<void>(resolve => setImmediate(resolve));
  await tick();
  const links = () => elements.get("history")?.children[0]?.children.filter(item => item.tag === "a") ?? [];
  const anchors = links();
  assert.deepEqual(anchors.map(anchor => anchor.href), [receiptHref, draftHref].filter(Boolean));
  assert.ok(anchors.every(anchor => anchor.referrerPolicy === "no-referrer"));
  if (receiptHref) assert.equal(anchors[0]?.textContent, "元の計画受付を開く");
  if (draftHref) assert.match(anchors.at(-1)!.textContent, /Task3で計画案を確認/);
  refresh(); await tick();
  assert.equal(links().length, anchors.length);
  assert.ok(links().every((anchor, index) => anchor === anchors[index]));
  assert.deepEqual(requests, ["/api/state", "/api/state"]);
  if (stage) {
    const detail = () => elements.get("history")?.children[0]?.children.at(-1)?.textContent;
    assert.ok(detail()?.startsWith((coreUnavailable ? "前回確認 " : "確認済み ") + stage));
    if (coreUnavailable) assert.match(elements.get("presence")!.textContent, /中継に接続中・自宅PCのCoreを確認できません/);
    reachable = false; refresh(); await tick();
    assert.ok(detail()?.startsWith("前回確認 " + stage));
    assert.match(elements.get("presence")!.textContent, /中継に接続できません/);
    assert.deepEqual(requests, ["/api/state", "/api/state", "/api/state"]);
  }
}

test("an independent mobile relay survives PC and relay restarts and reconciles a lost Core POST response by GET", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-mobile-relay-"));
  let now = 1_800_000_000_000, queue = MobilePlanningQueue.open(root, () => now);
  let relay: Awaited<ReturnType<typeof serve>> | undefined, core: Awaited<ReturnType<typeof serve>> | undefined;
  let login: () => Promise<string>;
  const startRelay = async () => {
    let route: ReturnType<typeof createMobilePlanningRelay>;
    relay = await serve((req, res) => void route(req, res).catch(error => res.destroy(error)));
    route = createMobilePlanningRelay(queue, relay.origin, ownerKey, workerKey, taskUi);
    login = async () => {
      const signed = await post(relay!.origin + "/api/session", { secret: ownerKey }, { Origin: relay!.origin });
      assert.equal(signed.status, 200);
      const value = signed.headers.get("set-cookie")!;
      assert.match(value, /HttpOnly; SameSite=Strict; Max-Age=1800/);
      assert.doesNotMatch(value, new RegExp(ownerKey));
      return value.split(";")[0]!;
    };
  };
  let submits = 0, refusedPosts = 0, statusReads = 0, saved: Task3PlanningStatus | null = null;
  let dropFirstResponse = true, dropClosureResponse = true, coreAuthority = authority, closureCalls = 0, missingClosed = false;
  let corruptReceiptResponse = true;
  const route = createTask3PlanningHttp({
    async catalog() { return catalog; },
    async authorityId() { return coreAuthority; },
    async submit(value) {
      if ((value as Task3PlanningRequest).requestId === refused.requestId) {
        refusedPosts++; throw new Task3PlanningRejected(409, "Synthetic selection changed");
      }
      submits++; assert.deepEqual(value as Task3PlanningRequest, input);
      saved = { requestId: input.requestId, projectId: input.projectId, phase: "received", text: "private synthetic Core text", draftIds: [], executionStarted: false, noAutomaticRetry: true };
      return saved;
    },
    async status(id) { if (id === missing.requestId || id === late.requestId) return null; statusReads++; assert.equal(id, input.requestId); return saved; },
    async closeMissing(requestId, projectId, expected) {
      if (requestId === late.requestId) return { requestId, projectId, outcome: "recorded", status: { requestId, projectId,
        phase: "completed", text: "late Core text", draftIds: [draft], executionStarted: false, noAutomaticRetry: true } };
      assert.deepEqual({requestId, projectId, expected}, {requestId:missing.requestId, projectId:missing.projectId, expected:authority});
      closureCalls++; missingClosed = true;
      return { requestId, projectId, outcome: "closed" };
    },
  }, { token: coreKey });
  const coreListener: RequestListener = (req, res) => {
    if (dropFirstResponse && req.method === "POST" && req.url === "/api/planning/requests") {
      dropFirstResponse = false;
      const end = res.end.bind(res);
      res.end = ((...args: Parameters<typeof end>) => res.statusCode === 202 ? res.destroy() : end(...args)) as typeof res.end;
    }
    if (dropClosureResponse && req.url?.endsWith("/close-missing")) {
      const end = res.end.bind(res);
      res.end = ((...args: Parameters<typeof end>) => {
        if (res.statusCode !== 200) return end(...args);
        dropClosureResponse = false; return res.destroy();
      }) as typeof res.end;
    }
    if (corruptReceiptResponse && req.method === "GET" && req.url === "/api/planning/requests/" + input.requestId) {
      corruptReceiptResponse = false;
      const end = res.end.bind(res);
      res.end = ((...args: Parameters<typeof end>) => {
        res.setHeader("X-Negi-Planning-Authority", "e".repeat(64));
        return end(...args);
      }) as typeof res.end;
    }
    void route(req, res, new URL(req.url!, "http://" + req.headers.host)).catch(error => res.destroy(error));
  };
  try {
    await startRelay(); core = await serve(coreListener);
    const page = await fetch(relay!.origin);
    assert.equal(page.status, 200); assert.match(page.headers.get("content-security-policy")!, /connect-src 'self'/);
    const html = await page.text(); assert.match(html, /スマホから計画を依頼/);
    assert.doesNotMatch(html, /task3\.example/);
    assert.equal(page.headers.get("referrer-policy"), "no-referrer");
    const script = new Script(/<script nonce="[^"]+">([\s\S]+)<\/script>/.exec(html)![1]!);
    assert.equal((await fetch(relay!.origin + "/api/state")).status, 401);
    assert.equal((await post(relay!.origin + "/api/session", { secret: ownerKey }, { Origin: "http://other.invalid" })).status, 403);
    let cookie = await login!();
    let browser = () => ({ Origin: relay!.origin, Cookie: cookie });
    const readState = async () => (await fetch(relay!.origin + "/api/state", { headers: browser() })).json();
    assert.equal((await post(relay!.origin + "/api/worker/poll", {}, browser())).status, 401);
    assert.equal((await fetch(relay!.origin + "/api/state", { headers: { Authorization: "Bearer " + workerKey } })).status, 401);
    const worker = mobilePlanningWorker(relay!.origin, core.origin, workerKey, coreKey);
    await worker(); assert.equal(queue.state().online, true); assert.equal(submits, 0);
    const port = core.port; await close(core.server); core = undefined;
    now += 90_001;
    assert.equal((await (await fetch(relay!.origin + "/api/state", { headers: browser() })).json()).online, false);
    await assert.rejects(worker());
    const queued = await post(relay!.origin + "/api/requests", input, browser());
    assert.equal(queued.status, 202); assert.equal((await queued.json()).phase, "queued");
    assert.equal((await post(relay!.origin + "/api/requests", input, browser())).status, 202);
    assert.equal((await post(relay!.origin + "/api/requests", { ...input, text: "conflict" }, browser())).status, 409);
    assert.equal(queue.state().requests.length, 1); assert.equal(submits, 0);
    assert.equal((await readState()).requests[0].receiptHref, undefined);

    await close(relay!.server); relay = undefined; queue.close(); queue = MobilePlanningQueue.open(root, () => now);
    await startRelay();
    assert.equal((await fetch(relay!.origin + "/api/state", { headers: { Cookie: cookie } })).status, 401);
    cookie = await login!();
    core = await serve(coreListener, port);
    const restored = mobilePlanningWorker(relay!.origin, core.origin, workerKey, coreKey);
    await restored(); assert.equal(submits, 1); assert.equal(queue.state().requests[0]!.phase, "checking");
    assert.equal((await readState()).requests[0].receiptHref, undefined);
    assert.equal((await post(relay!.origin + "/api/requests/" + input.requestId + "/cancel", {}, browser())).status, 409);
    await close(relay!.server); relay = undefined; queue.close(); queue = MobilePlanningQueue.open(root, () => now);
    await startRelay(); cookie = await login!();
    const restartedWorker = mobilePlanningWorker(relay!.origin, core.origin, workerKey, coreKey);
    await restartedWorker(); assert.equal(statusReads, 1); assert.equal(submits, 1); assert.equal(queue.state().requests[0]!.phase, "checking");
    assert.equal((await readState()).requests[0].receiptHref, undefined);
    await restartedWorker(); assert.equal(statusReads, 2); assert.equal(submits, 1); assert.equal(queue.state().requests[0]!.phase, "received");
    const receiptHref = taskUi + "/task-plans/v3?project=" + input.projectId + "&request=" + input.requestId;
    const receiptState = await readState();
    assert.deepEqual(receiptState.requests[0].draftLinks, []);
    assert.equal(receiptState.requests[0].receiptHref, receiptHref);
    await assertMobileHistoryLinks(script, receiptState, { receiptHref });
    await assertMobileHistoryLinks(script, { ...receiptState, requests: [{ ...receiptState.requests[0], receiptHref: receiptHref.replace(input.requestId, draft) }] });
    assert.ok(saved);
    saved = { ...(saved as Task3PlanningStatus), phase: "completed", draftIds: [draft] };
    await restartedWorker(); await restartedWorker();
    assert.equal(submits, 1); assert.equal(statusReads, 3);
    const publicState = await (await fetch(relay!.origin + "/api/state", { headers: browser() })).text();
    assert.match(publicState, /"phase":"completed"/); assert.match(publicState, new RegExp(draft));
    assert.doesNotMatch(publicState, /private synthetic Core text|合成依頼を計画する|worker_|authority|coreReceiptAvailable/i);
    const state = JSON.parse(publicState), href = taskUi + "/task-plans/v3?id=" + draft;
    assert.equal(state.taskOverviewHref, taskUi + "/task-plans/v3");
    assert.deepEqual(state.requests[0].draftLinks, [{ id: draft, href }]);
    await assertMobileHistoryLinks(script, state, { draftHref: href, receiptHref });
    assert.equal((await post(relay!.origin + "/api/requests", refused, browser())).status, 202);
    await restartedWorker(); await restartedWorker();
    assert.equal(queue.state().requests.find(row => row.requestId === refused.requestId)?.phase, "rejected");
    assert.equal(refusedPosts, 1); assert.equal(statusReads, 3);
    assert.equal((await readState()).requests.find((row: { requestId: string }) => row.requestId === refused.requestId)?.receiptHref, undefined);

    const closure = relay!.origin + "/api/requests/" + missing.requestId + "/close-missing";
    assert.equal((await post(relay!.origin + "/api/requests", missing, browser())).status, 202);
    assert.equal((await post(closure, { confirm:true }, browser())).status, 409);
    // Simulate a claimed command whose delivery response never reaches the worker.
    const lost = await post(relay!.origin + "/api/worker/poll", { ready: true, authority, projects: queue.state().projects }, { Authorization: "Bearer " + workerKey });
    assert.equal(lost.status, 200); await lost.arrayBuffer();
    assert.equal(queue.state().requests.find(row => row.requestId === missing.requestId)?.phase, "checking");
    coreAuthority = "e".repeat(64);
    await assert.rejects(restartedWorker());
    coreAuthority = authority;
    await restartedWorker();
    assert.equal(queue.state().requests.find(row => row.requestId === missing.requestId)?.phase, "checking-missing");
    assert.equal(closureCalls, 0); assert.equal(submits, 1);
    assert.equal((await post(closure, { confirm:true }, { ...browser(), Origin:"http://foreign.invalid" })).status, 403);
    assert.equal((await post(closure, { confirm:false }, browser())).status, 400);
    assert.equal((await post(closure, { confirm:true }, browser())).status, 202);
    await restartedWorker();
    assert.equal(missingClosed, true);
    assert.equal(queue.state().requests.find(row => row.requestId === missing.requestId)?.phase, "closing-missing");
    await restartedWorker();
    assert.equal(queue.state().requests.find(row => row.requestId === missing.requestId)?.phase, "closed-missing");
    assert.equal((await post(closure, { confirm:true }, browser())).status, 202);
    assert.equal(closureCalls, 2); assert.equal(submits, 1);

    const lateClosure = relay!.origin + "/api/requests/" + late.requestId + "/close-missing";
    assert.equal((await post(relay!.origin + "/api/requests", late, browser())).status, 202);
    const latePoll = await post(relay!.origin + "/api/worker/poll", { ready:true, authority, projects:queue.state().projects }, { Authorization:"Bearer " + workerKey });
    assert.equal(latePoll.status, 200); await latePoll.arrayBuffer();
    await restartedWorker();
    assert.equal((await post(lateClosure, { confirm:true }, browser())).status, 202);
    await restartedWorker();
    const lateRow = queue.state().requests.find(row => row.requestId === late.requestId);
    assert.equal(lateRow?.phase, "completed"); assert.deepEqual(lateRow.draftIds, [draft]); assert.equal(submits, 1);
  } finally {
    if (relay) await close(relay.server);
    if (core) await close(core.server);
    queue.close(); await cleanup(root);
  }
});

test("durable claims are single-use, queued commands can be cancelled or expire, and relay endpoints stay on loopback", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-mobile-queue-"));
  let now = 1_800_000_000_000;
  const queue = MobilePlanningQueue.open(root, () => now), peer = MobilePlanningQueue.open(root, () => now);
  const projects = [{ id: input.projectId, title: "合成", choices: [{ id: input.selectionId, label: "計画担当" }] }];
  try {
    for (const url of ["https://relay.invalid:9443/", "http://127.0.0.1:9443/redirect", "http://user@127.0.0.1:9443/", "http://127.0.0.1:9443/?token=x"])
      assert.throws(() => localMobileOrigin(url));
    queue.heartbeat({ ready: false, projects }); queue.enqueue(input);
    assert.equal(peer.claim(), null);
    assert.throws(() => queue.enqueue({ ...input, requestId: draft }), /earlier request/);
    assert.equal(peer.cancel(input.requestId), true); assert.equal(queue.state().requests[0]!.phase, "cancelled");
    const expiring = { ...input, requestId: draft };
    queue.enqueue(expiring); now += 24 * 60 * 60_000;
    assert.equal(queue.state().requests.find(row => row.requestId === expiring.requestId)?.phase, "expired");
    assert.equal(queue.cancel(expiring.requestId), false);
    queue.heartbeat({ ready: true, projects }); assert.equal(peer.claim(), null);
    assert.equal(queue.state().requests.find(row => row.requestId === expiring.requestId)?.phase, "expired");
    const next = { ...input, requestId: "11ce5656-7690-4019-b918-4f10c3171efa" };
    queue.enqueue(next); assert.deepEqual(peer.claim(), next);
    assert.equal(queue.claim(), null); assert.equal(queue.cancel(next.requestId), false);
    assert.deepEqual(queue.unsettled(), [{ projectId: input.projectId, requestId: next.requestId, closeMissing: false }]);
    queue.result({ requestId: next.requestId, phase: "running", draftIds: [] });
    peer.result({ requestId: next.requestId, phase: "received", draftIds: [] });
    assert.equal(queue.state().requests[0]!.phase, "running");
  } finally { peer.close(); queue.close(); await cleanup(root); }
});

test("only the latest Core probe changes presence, including across relay restarts", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-mobile-presence-"));
  let now = 1_800_000_000_000, queue = MobilePlanningQueue.open(root, () => now);
  try {
    const initial = queue.beginCoreProbe();
    queue.heartbeat({ ready:true, projects:[], authority, ticket:initial });
    const old = queue.beginCoreProbe(), current = queue.beginCoreProbe();
    now++;
    assert.equal(queue.coreUnavailable(old), false);
    assert.throws(() => queue.heartbeat({ ready:true, projects:[], authority, ticket:old }), /superseded/);
    assert.equal(queue.state().online,true);
    assert.equal(queue.coreUnavailable(current),true);
    assert.equal(queue.state().coreUnavailable,true);
    assert.equal(queue.state().lastWorkerSeen,now);
    assert.equal(queue.state().lastSeen,now-1);
    queue.close(); queue = MobilePlanningQueue.open(root, () => now);
    assert.equal(queue.state().online,false);
    const recovery = queue.beginCoreProbe();
    now++;
    queue.heartbeat({ ready:true, projects:[], authority, ticket:recovery });
    assert.equal(queue.coreUnavailable(current),false);
    assert.equal(queue.state().online,true);
    assert.equal(queue.state().coreUnavailable,false);
    const expired = queue.beginCoreProbe();
    now += 90_000;
    assert.equal(queue.coreUnavailable(expired),false);
    assert.throws(() => queue.heartbeat({ ready:true, projects:[], authority, ticket:expired }), /expired/);
    assert.equal(queue.state().online,false);
  } finally { queue.close(); await cleanup(root); }
});

test("a v1 in-flight row remains held because its original Core authority was never recorded", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-mobile-v1-")), file = join(root, "mobile-planning.sqlite");
  const db = new DatabaseSync(file);
  try {
    db.exec(`CREATE TABLE host (slot INTEGER PRIMARY KEY, at INTEGER NOT NULL, ready INTEGER NOT NULL, projects TEXT NOT NULL);
      CREATE TABLE commands (id TEXT PRIMARY KEY, project TEXT NOT NULL, selection TEXT NOT NULL, input TEXT NOT NULL, digest TEXT NOT NULL,
        phase TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, checked INTEGER NOT NULL DEFAULT 0, drafts TEXT NOT NULL DEFAULT '[]');
      PRAGMA application_id=1313296689; PRAGMA user_version=1`);
    db.prepare("INSERT INTO commands(id,project,selection,input,digest,phase,created,updated) VALUES (?,?,?,?,?,'checking',1,1)")
      .run(input.requestId, input.projectId, input.selectionId, input.text, "synthetic");
  } finally { db.close(); }
  const queue = MobilePlanningQueue.open(root);
  try {
    queue.heartbeat({ ready:true, authority, projects:[] });
    queue.noteMissing(input.requestId, authority);
    assert.equal(queue.requestClosure(input.requestId), false);
    assert.equal(queue.state().requests[0]!.phase, "checking");
    assert.deepEqual(queue.unsettled(), [{ requestId:input.requestId, projectId:input.projectId, closeMissing:false }]);
  } finally { queue.close(); await cleanup(root); }
});

test("remote relay URLs require HTTPS, and forwarded headers cannot turn plain HTTP into TLS", async () => {
  assert.equal(mobileRelayOrigin("https://relay.example:8443/"), "https://relay.example:8443");
  for (const url of ["http://relay.example:8443/", "https://relay.example/other", "https://user@relay.example/",
    "https://relay.example/?token=secret", "https://relay.example/#", "https://*.relay.example/"])
    assert.throws(() => mobileRelayOrigin(url));
  assert.throws(() => mobilePlanningWorker("https://relay.example", "https://core.example", workerKey, coreKey));
  const root = await mkdtemp(join(tmpdir(), "negi-mobile-plain-"));
  const queue = MobilePlanningQueue.open(root);
  let route: ReturnType<typeof createMobilePlanningRelay>;
  const plain = await serve((req, res) => void route(req, res));
  const claimedOrigin = plain.origin.replace("http:", "https:");
  route = createMobilePlanningRelay(queue, claimedOrigin, ownerKey, workerKey);
  try {
    for (const target of ["https://127.0.0.1:9422", "http://127.0.0.1:9422", "https://task3.example/other", "https://user@task3.example/"])
      assert.throws(() => createMobilePlanningRelay(queue, claimedOrigin, ownerKey, workerKey, target));
    assert.throws(() => createMobilePlanningRelay(queue, "https://relay.example", ownerKey, workerKey, "https://relay.example.:8443"));
    const response = await post(plain.origin + "/api/session", { secret: ownerKey }, {
      Origin: claimedOrigin, "X-Forwarded-Proto": "https", Forwarded: "proto=https",
    });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("set-cookie"), null);
  } finally { await close(plain.server); queue.close(); await cleanup(root); }
});

test("mobile receipt recovery survives a lost response and reload, and closes an unreceived ID against late delivery", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-mobile-receipt-"));
  let queue = MobilePlanningQueue.open(root);
  let relay: Awaited<ReturnType<typeof serve>> | undefined;
  const stored = new Map<string, string>(), requested: string[] = [];
  const receiptPath = (id: string) => `/api/requests/${id}/receipt`;
  const closurePath = (id: string) => `/api/requests/${id}/close-unreceived`;
  const key = "negi-mobile-pending-receipt";
  try {
    queue.heartbeat({ ready: true, projects: [{ id: input.projectId, title: "合成プロジェクト", choices: [{ id: input.selectionId, label: "計画担当" }] }], authority });
    let route: ReturnType<typeof createMobilePlanningRelay>;
    relay = await serve((req, res) => void route(req, res).catch(error => res.destroy(error)));
    const { origin } = relay;
    route = createMobilePlanningRelay(queue, origin, ownerKey, workerKey);
    const login = await post(origin + "/api/session", { secret: ownerKey }, { Origin: origin });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const headers = { Cookie: cookie, Origin: origin };
    const html = await (await fetch(origin)).text();
    const script = new Script(/<script nonce="[^"]+">([\s\S]+)<\/script>/.exec(html)![1]!);
    assert.equal((await fetch(origin + receiptPath(input.requestId))).status, 401);
    assert.equal((await post(origin + closurePath(input.requestId), { confirm: true }, { ...headers, Origin: "https://other.invalid" })).status, 403);
    assert.equal((await post(origin + closurePath(input.requestId), { confirm: false }, headers)).status, 400);

    async function mount(id: string, mode: "drop-after-save" | "drop-before-save" | "normal", omitHistory = false) {
      const nodes = new Map<string, PageElement>();
      const node = (name: string) => { if (!nodes.has(name)) nodes.set(name, new PageElement()); return nodes.get(name)!; };
      let disconnected = false;
      script.runInNewContext({ AbortSignal, TextEncoder, crypto: { randomUUID: () => id },
        document: { hidden: false, addEventListener() {}, createElement: (tag: string) => new PageElement(tag), getElementById: node },
        sessionStorage: { getItem: (name: string) => stored.get(name) ?? null, setItem: (name: string, value: string) => stored.set(name, value),
          removeItem: (name: string) => stored.delete(name) }, setInterval() {},
        async fetch(path: string, options: RequestInit) {
          requested.push(path);
          if (disconnected) throw Error("connection lost");
          if (path === "/api/requests" && mode !== "normal") {
            assert.deepEqual([...stored.values()], [id]);
            if (mode === "drop-after-save") {
              const accepted = await fetch(origin + path, { ...options, headers: { ...options.headers, ...headers } });
              assert.equal(accepted.status, 202); await accepted.arrayBuffer();
            }
            disconnected = true;
            throw Error("connection lost");
          }
          const response = await fetch(origin + path, { ...options, headers: { ...options.headers, ...headers } });
          if (!omitHistory || path !== "/api/state") return response;
          const state = await response.json();
          return { status: response.status, ok: response.ok, json: async () => ({ ...state, requests: [] }) };
        },
      });
      await node("refresh").onclick!();
      node("project").value = input.projectId;
      node("project").onchange!();
      node("choice").value = input.selectionId;
      node("instruction").value = input.text;
      node("choice").onchange!();
      return node;
    }

    const first = await mount(input.requestId, "drop-after-save");
    await first("request").onsubmit!({ preventDefault() {} });
    assert.equal(stored.get(key), input.requestId);
    assert.equal(queue.state().requests.length, 1);
    const reloaded = await mount(input.requestId, "normal", true);
    assert.ok(requested.includes(receiptPath(input.requestId)));
    assert.match(reloaded("message").textContent, new RegExp(input.requestId));
    assert.equal(stored.size, 0);
    assert.equal(requested.filter(path => path === "/api/requests").length, 1);
    assert.deepEqual(await (await post(origin + closurePath(input.requestId), { confirm: true }, headers)).json(), queue.receipt(input.requestId));

    const conflict = await mount(input.requestId, "normal");
    const cancel = conflict("history").children[0]?.children.find(item => item.tag === "button");
    assert.ok(cancel);
    assert.equal(queue.claim()?.requestId, input.requestId);
    await cancel.onclick!();
    assert.match(conflict("message").textContent, /引渡し前の依頼だけ/);
    assert.equal(conflict("history").children[0]?.children.some(item => item.tag === "button"), false);
    queue.result({ requestId: input.requestId, phase: "completed", draftIds: [] });

    const absent = await mount(missing.requestId, "drop-before-save");
    await absent("request").onsubmit!({ preventDefault() {} });
    assert.equal(stored.get(key), missing.requestId);
    const unresolved = await mount(missing.requestId, "normal");
    assert.equal(unresolved("submit").disabled, true);
    assert.equal(unresolved("close-unreceived").hidden, false);
    await unresolved("close-unreceived").onclick!();
    assert.match(unresolved("message").textContent, /未受付のIDを締め切りました/);
    assert.equal(stored.size, 0);
    assert.deepEqual(await (await fetch(origin + receiptPath(missing.requestId), { headers })).json(), { outcome: "closed" });
    assert.equal((await post(origin + "/api/requests", { ...input, requestId: missing.requestId }, headers)).status, 409);
    assert.equal(queue.state().requests.length, 1);
    await close(relay.server); relay = undefined;
    queue.close(); queue = MobilePlanningQueue.open(root);
    assert.deepEqual(queue.receipt(missing.requestId), { outcome: "closed" });
    assert.throws(() => queue.enqueue({ ...input, requestId: missing.requestId }), /Unreceived request was closed/);
  } finally { if (relay) await close(relay.server); queue.close(); await cleanup(root); }
});

test("mobile progress follows the Core-owned draft and retains only a stale projection when reads fail", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-mobile-progress-"));
  let now = 1_800_000_000_000, submissions = 0, progressReads = 0;
  let planPhase: Task3AuthoringView["phase"] = "draft", jobPhase: Task3ExecutionView["phase"] = "running", mismatch = false;
  let stage: NonNullable<Task3ExecutionView["liveStage"]>["phase"] | undefined, nativeAck = false, exitConfirmed = false;
  let elapsedSeconds: number | undefined, startHold: Task3ExecutionView["startHold"];
  let catalogUnavailable = false, legacyRelay = false;
  const digest = "f".repeat(64), queue = MobilePlanningQueue.open(root, () => now);
  const project = readTask3MobileProgress({ async status(id) {
    progressReads++;
    return { id, phase: planPhase, registered: planPhase === "registered", configSha256: digest, title: "private Core title" } as Task3AuthoringView;
  } }, { async status(id) {
    return { id, phase: jobPhase, configSha256: mismatch ? "0".repeat(64) : digest, stopSha256: "9".repeat(64),
      elapsedSeconds, startHold,
      ...(stage ? { liveStage: { phase:stage, at:"private runtime time", stepId:"private step" } } : {}),
      ...(nativeAck || exitConfirmed ? { nativeProgress: { phase: nativeAck ? "turn-acknowledged" : "process-bound",
        at:"private runtime time", processExitConfirmed:exitConfirmed } } : {}) } as Task3ExecutionView;
  } });
  const done: Task3PlanningStatus = { requestId: input.requestId, projectId: input.projectId, phase:"completed", text:"private planner text", draftIds:[draft], executionStarted:false, noAutomaticRetry:true };
  const coreRoute = createTask3PlanningHttp({ async catalog(){
    if (catalogUnavailable) throw Error("synthetic catalog failure");
    return catalog;
  }, async authorityId(){return authority;},
    async submit(value){submissions++;assert.deepEqual(value,input);return done;}, async status(id){return submissions && id === input.requestId ? done : null;} }, { token:coreKey }, project);
  const core = await serve((req,res)=>void coreRoute(req,res,new URL(req.url!,"http://"+req.headers.host)));
  let relayRoute: ReturnType<typeof createMobilePlanningRelay>;
  const relay = await serve((req,res)=>{
    if (legacyRelay && req.url === "/api/worker/core-probe") {
      assert.equal(req.headers.authorization, "Bearer " + workerKey);
      res.writeHead(404, {"Content-Type":"application/json"});
      res.end(JSON.stringify({error:"Unknown worker route"})); return;
    }
    void relayRoute(req,res);
  });
  relayRoute = createMobilePlanningRelay(queue,relay.origin,ownerKey,workerKey,taskUi);
  try {
    const worker = mobilePlanningWorker(relay.origin,core.origin,workerKey,coreKey);
    const login = await post(relay.origin+"/api/session",{secret:ownerKey},{Origin:relay.origin});
    const Cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const getState = async () => (await fetch(relay.origin+"/api/state",{headers:{Cookie}})).json();
    const observation = async () => (await getState()).requests.find((row: { requestId: string }) => row.requestId === input.requestId).draftProgress?.[0];
    const progressPath = core.origin+"/api/planning/requests/"+input.requestId+"/drafts/";
    const coreHeaders = { Cookie:"ebi_auth="+coreKey, "X-Negi-Planning-Authority":authority };
    assert.equal((await fetch(progressPath+draft+"/progress")).status,401);
    assert.equal((await fetch(progressPath+draft+"/progress",{headers:{Cookie:coreHeaders.Cookie}})).status,503);
    await worker();
    assert.equal((await post(relay.origin+"/api/requests",input,{Cookie,Origin:relay.origin})).status,202);
    await worker(); assert.equal(submissions,1); assert.equal(await observation(),undefined);
    assert.equal((await fetch(progressPath+late.requestId+"/progress",{headers:coreHeaders})).status,404);
    assert.equal(progressReads,0);

    now++; await worker();
    assert.deepEqual(await observation(), { draftId:draft, observedAt:now, stale:false, phase:"draft", nativePhase:null });
    now++; planPhase = "registered"; stage = "preparing-worktree"; elapsedSeconds = 0; await worker();
    const preparing = { draftId:draft, observedAt:now, stale:false, phase:"running", nativePhase:null, startupStage:"preparing-worktree", elapsedSeconds:0 };
    assert.deepEqual(await observation(), preparing);
    const coreProgress = await (await fetch(progressPath+draft+"/progress",{headers:coreHeaders})).json();
    assert.deepEqual(coreProgress, { requestId:input.requestId, draftId:draft, progress:{phase:"running",nativePhase:null}, startupStage:"preparing-worktree", elapsedSeconds:0 });
    const readReopened = MobilePlanningQueue.open(root,()=>now);
    try {
      const row = readReopened.state().requests[0];
      assert.ok(row && "draftProgress" in row);
      assert.deepEqual(row.draftProgress[0], preparing);
    }
    finally { readReopened.close(); }
    const html = await (await fetch(relay.origin)).text(), script = new Script(/<script nonce="[^"]+">([\s\S]+)<\/script>/.exec(html)![1]!);
    const links = { draftHref: taskUi + "/task-plans/v3?id=" + draft,
      receiptHref: taskUi + "/task-plans/v3?project=" + input.projectId + "&request=" + input.requestId };
    await assertMobileHistoryLinks(script, await getState(), { ...links, stage: "実行中 · 作業ツリーを準備中 · 経過 0秒" });
    assert.doesNotMatch(JSON.stringify(await getState()),/private|stopSha256|configSha256|ticket/);

    // Exact v2 relay SQL with an observation at the same time and with the
    // same JSON. Details attached to the previous ticket must still expire.
    const legacyTicket = queue.reserveProgress()!;
    const legacyDb = new DatabaseSync(join(root,"mobile-planning.sqlite"));
    try {
      assert.equal(legacyDb.prepare("UPDATE draft_progress SET ticket=NULL,observed=?,data=?,failed=0 WHERE request=? AND draft=? AND ticket=?")
        .run(now,JSON.stringify({phase:"running",nativePhase:null}),legacyTicket.requestId,legacyTicket.draftId,legacyTicket.ticket).changes,1);
    } finally { legacyDb.close(); }
    assert.deepEqual(await observation(), { draftId:draft, observedAt:now, stale:false, phase:"running", nativePhase:null });

    now++; jobPhase = "needs-reconciliation"; stage = undefined; elapsedSeconds = undefined; exitConfirmed = true; await worker();
    const unresolved = { phase:"needs-reconciliation", nativePhase:"process-bound" };
    const confirmedExit = { draftId:draft, observedAt:now, stale:false, ...unresolved, processExitConfirmed:true };
    assert.deepEqual(await observation(), confirmedExit);
    await assertMobileHistoryLinks(script, await getState(), { ...links, stage: "実行結果の照合が必要 · 元の実行プロセスは終了済み" });
    assert.doesNotMatch(JSON.stringify(await getState()),/private|stopSha256|configSha256|ticket/);
    const legacyExitTicket = queue.reserveProgress()!;
    assert.throws(() => queue.recordProgress({ ...legacyExitTicket, progress:{ phase:"running",nativePhase:"process-bound" }, processExitConfirmed:true }),
      /Invalid Task3 process exit observation/);
    const legacyExitDb = new DatabaseSync(join(root,"mobile-planning.sqlite"));
    try {
      assert.equal(legacyExitDb.prepare("UPDATE draft_progress SET ticket=NULL,observed=?,data=?,failed=0 WHERE request=? AND draft=? AND ticket=?")
        .run(now,JSON.stringify(unresolved),legacyExitTicket.requestId,legacyExitTicket.draftId,legacyExitTicket.ticket).changes,1);
    } finally { legacyExitDb.close(); }
    assert.deepEqual(await observation(), { draftId:draft, observedAt:now, stale:false, ...unresolved });

    now++; nativeAck = true; await worker();
    await assertMobileHistoryLinks(script, await getState(), { ...links,
      stage: "実行結果の照合が必要 · 元の実行プロセスは終了済み · モデル作業の受付を確認" });

    now++; jobPhase = "running"; stage = "connecting-model"; nativeAck = true; exitConfirmed = false; await worker();
    assert.deepEqual(await observation(), { draftId:draft, observedAt:now, stale:false, phase:"running", nativePhase:"turn-acknowledged" });
    const last = now;
    now++; mismatch = true; await worker();
    assert.deepEqual(await observation(), { draftId:draft, observedAt:last, stale:true, phase:"running", nativePhase:"turn-acknowledged" });
    now++; mismatch = false; jobPhase = "stopping"; stage = "draining-runtime"; nativeAck = false; elapsedSeconds = 62; await worker();
    assert.deepEqual(await observation(), { draftId:draft, observedAt:now, stale:false, phase:"stopping", nativePhase:null, startupStage:"draining-runtime", elapsedSeconds:62 });
    assert.doesNotMatch(JSON.stringify(await getState()),/private|stopSha256|configSha256|ticket/);
    await assertMobileHistoryLinks(script, await getState(), { ...links, stage: "停止処理中" });
    const beforeOutage = now, lateProgress = queue.reserveProgress()!;
    now++; catalogUnavailable = true;
    await assert.rejects(worker(), /Core catalog is unavailable/);
    const unavailable = await getState();
    assert.equal(unavailable.online, false);
    assert.equal(unavailable.ready, false);
    assert.equal(unavailable.coreUnavailable, true);
    assert.equal(unavailable.lastSeen, beforeOutage);
    assert.equal(unavailable.lastWorkerSeen, now);
    assert.deepEqual(await observation(), { draftId:draft, observedAt:beforeOutage, stale:true, phase:"stopping", nativePhase:null, startupStage:"draining-runtime", elapsedSeconds:62 });
    await assertMobileHistoryLinks(script, unavailable, { ...links, stage: "停止処理中 · 元の実行環境の終了を確認中 · 経過 1分2秒", coreUnavailable: true });
    queue.recordProgress({ ...lateProgress, progress:{phase:"running",nativePhase:null}, startupStage:"preparing-worktree", elapsedSeconds:999 });
    assert.equal((await observation()).startupStage, "draining-runtime");
    assert.equal((await observation()).elapsedSeconds, 62);
    assert.equal((await post(relay.origin+"/api/requests",late,{Cookie,Origin:relay.origin})).status,202);
    assert.equal(queue.claim(),null);
    assert.equal(queue.cancel(late.requestId),true);

    now++; catalogUnavailable = false; jobPhase = "ready"; stage = undefined;
    elapsedSeconds = undefined; startHold = "execution-busy"; await worker();
    assert.deepEqual(await observation(), { draftId:draft, observedAt:now, stale:false, phase:"ready", nativePhase:null, startHold:"execution-busy" });
    const readyState = await getState();
    readyState.requests = readyState.requests.filter((row: { requestId: string }) => row.requestId === input.requestId);
    await assertMobileHistoryLinks(script, readyState, { ...links, stage: "実行開始待ち · 別のTaskを実行中です。終了後に開始できます。" });
    const legacyHoldTicket = queue.reserveProgress()!;
    const legacyHoldDb = new DatabaseSync(join(root,"mobile-planning.sqlite"));
    try {
      assert.equal(legacyHoldDb.prepare("UPDATE draft_progress SET ticket=NULL,observed=?,data=?,failed=0 WHERE request=? AND draft=? AND ticket=?")
        .run(now,JSON.stringify({phase:"ready",nativePhase:null}),legacyHoldTicket.requestId,legacyHoldTicket.draftId,legacyHoldTicket.ticket).changes,1);
    } finally { legacyHoldDb.close(); }
    assert.deepEqual(await observation(), { draftId:draft, observedAt:now, stale:false, phase:"ready", nativePhase:null });

    now++; legacyRelay = true; jobPhase = "interrupted"; startHold = undefined;
    await worker();
    assert.equal((await getState()).online,true);
    assert.equal((await getState()).coreUnavailable,false);
    assert.deepEqual(await observation(), { draftId:draft, observedAt:now, stale:false, phase:"interrupted", nativePhase:null });
    const old = queue.reserveProgress()!, current = queue.reserveProgress()!;
    assert.throws(() => queue.recordProgress({ ...current, progress:{phase:"interrupted",nativePhase:null}, startupStage:"checking-account" }), /Invalid Task3 startup stage/);
    assert.throws(() => queue.recordProgress({ ...current, progress:{phase:"interrupted",nativePhase:null}, elapsedSeconds:1 }), /Invalid Task3 elapsed time/);
    assert.throws(() => queue.recordProgress({ ...current, progress:{phase:"running",nativePhase:null}, elapsedSeconds:0.5 }), /Invalid Task3 elapsed time/);
    assert.throws(() => queue.recordProgress({ ...current, progress:{phase:"ready",nativePhase:null}, startHold:"constructor" }), /Invalid Task3 start hold/);
    queue.recordProgress({ ...current, progress:{phase:"interrupted",nativePhase:null} });
    queue.recordProgress({ ...old, progress:{phase:"running",nativePhase:null} });
    assert.equal((await observation()).phase,"interrupted");
    now += 90_001;
    assert.equal((await getState()).online,false);
    assert.equal((await observation()).stale,true);
    const reopened = MobilePlanningQueue.open(root,()=>now);
    try { assert.match(JSON.stringify(reopened.state()), /"stale":true,"phase":"interrupted"/); } finally { reopened.close(); }
    assert.equal(submissions,1);
  } finally { await close(relay.server); await close(core.server); queue.close(); await cleanup(root); }
});

test("mobile progress prioritizes a running or stopping task while checking other drafts in bounded batches", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-mobile-progress-batch-"));
  let now = 1_800_000_000_000;
  const queue = MobilePlanningQueue.open(root, () => now);
  const projects = [{ id: input.projectId, title: "Synthetic", choices: [{ id: input.selectionId, label: "Planner" }] }];
  const statuses = new Map<string, Task3PlanningStatus>(), reads: string[] = [];
  const uuid = (n: number) => `ae602a4f-5f3d-46b1-b77b-${String(n).padStart(12, "0")}`;
  const active = uuid(101), failing = uuid(102);
  let stopping = false, readFailure = false, oldProtocol = false;
  const coreRoute = createTask3PlanningHttp({ async catalog() { return catalog; }, async authorityId() { return authority; },
    async status(id) { return statuses.get(id) ?? null; }, async submit() { throw Error("Unexpected write to Core"); } }, { token: coreKey },
  async draftId => {
    reads.push(draftId);
    if (draftId === failing && readFailure) throw Error("Synthetic failure reading one draft");
    return { phase: draftId === active ? (stopping ? "stopping" : "running") : "applied", nativePhase: null };
  });
  const core = await serve((req, res) => void coreRoute(req, res, new URL(req.url!, "http://" + req.headers.host)));
  let relayRoute: ReturnType<typeof createMobilePlanningRelay>;
  const relay = await serve((req, res) => {
    if (oldProtocol && req.url === "/api/worker/poll") {
      const end = res.end.bind(res);
      res.end = ((chunk: string) => {
        const { progressBatch, ...rest } = JSON.parse(chunk);
        return end(JSON.stringify({ ...rest, ...(progressBatch?.length ? { progress: progressBatch[0] } : {}) }));
      }) as typeof res.end;
    }
    void relayRoute(req, res);
  });
  relayRoute = createMobilePlanningRelay(queue, relay.origin, ownerKey, workerKey);
  try {
    const recordDraft = (n: number) => {
      const requestId = uuid(n), draftIds = [uuid(n + 100)], command = { ...input, requestId };
      now++;
      queue.heartbeat({ authority, ready: true, projects });
      queue.enqueue(command);
      assert.deepEqual(queue.claim(), command);
      queue.result({ requestId, phase: "completed", draftIds });
      statuses.set(requestId, { ...command, phase: "completed", draftIds, executionStarted: false, noAutomaticRetry: true });
    };
    recordDraft(1);
    const poll = async (batch: boolean) => {
      const response = await post(relay.origin + "/api/worker/poll", { authority, ready: true, projects, progress: true,
        ...(batch ? { progressBatch: true } : {}) }, { Authorization: "Bearer " + workerKey });
      assert.equal(response.status, 200);
      return response.json();
    };
    const single = await poll(false);
    assert.equal(single.progress.draftId, active);
    assert.equal(single.progressBatch, undefined);
    const worker = mobilePlanningWorker(relay.origin, core.origin, workerKey, coreKey);
    oldProtocol = true;
    await worker();
    assert.deepEqual(reads.splice(0), [active]);
    oldProtocol = false;
    for (let n = 2; n <= 13; n++) recordDraft(n);
    const seen = new Set<string>();
    for (let tick = 0; tick < 4; tick++) {
      now += 15_000;
      stopping = tick >= 1;
      await worker();
      const current = reads.splice(0);
      assert.equal(current.length, 4);
      assert.equal(new Set(current).size, 4);
      assert.ok(current.includes(active));
      current.forEach(id => seen.add(id));
      const row = queue.state().requests.find(request => request.requestId === uuid(1));
      assert.ok(row && "draftProgress" in row);
      assert.deepEqual(row.draftProgress[0], { draftId: active, observedAt: now, stale: false,
        phase: stopping ? "stopping" : "running", nativePhase: null });
    }
    assert.equal(seen.size, 13);
    readFailure = true;
    for (let tick = 0; tick < 4; tick++) { now += 15_000; await worker(); }
    const read = (id: string) => {
      const row = queue.state().requests.find(request => request.draftIds.includes(id));
      assert.ok(row && "draftProgress" in row);
      return row.draftProgress[0]!;
    };
    assert.equal(read(failing).stale, true);
    assert.equal(read(active).stale, false);
    assert.equal(read(active).observedAt, now);
    assert.equal(read(active).phase, "stopping");
    const nextCommand = { ...input, requestId: uuid(20) };
    queue.enqueue(nextCommand);
    const nextPoll = await poll(true);
    assert.deepEqual(nextPoll.command, nextCommand);
    assert.equal(nextPoll.progressBatch, undefined);
  } finally { await close(relay.server); await close(core.server); queue.close(); await cleanup(root); }
});
