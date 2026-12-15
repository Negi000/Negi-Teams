import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import { TLSSocket } from "node:tls";
import { checkRateLimit, delay, FAILURE_DELAY_MS, isLoopback, parseCookie, recordFailure, recordSuccess, tokenMatches } from "../auth.ts";
import { parseTask3PlanningRequest, task3PlanningProjectId, task3PlanningRequestId, task3PlanningSelectionId, type Task3PlanningCatalog, type Task3PlanningRequest,
  type Task3PlanningStatus } from "../../shared/task3Planning.ts";
import { parseTask3MobileProgress, type Task3MobileProgress } from "../../shared/task3MobileProgress.ts";
import { parseMobileExecutionDetail, parseMobileProcessExit, parseMobileStartupStage, type MobileExecutionDetail, type MobileStartupStage } from "./task3MobileProgress.ts";
import { maxMobileProgressBatch, MobilePlanningQueue, parseMobileProjects, planningPhases, type MobileResult, type ProgressTarget } from "./mobilePlanningQueue.ts";
import { mobilePlanningPage } from "./mobilePlanningPage.ts";

const sessionMs = 30 * 60_000;
const legacyRelay = Symbol("legacy relay");
const isLegacyProbeReply = (value: unknown) =>
  (value as { error?: unknown } | null)?.error === "Unknown worker route";
const secret = /^[A-Za-z0-9_-]{32,160}$/;
const access = (status: number, body: unknown, res: ServerResponse, headers: Record<string, string> = {}) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers });
  res.end(JSON.stringify(body));
};
class InvalidBody extends Error {}
async function readJson(req: IncomingMessage) {
  if (typeof req.headers["content-type"] !== "string" || !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"])) throw new InvalidBody();
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const part of req) {
    const block = Buffer.from(part);
    bytes += block.length;
    if (bytes > 400_000) throw new InvalidBody();
    parts.push(block);
  }
  try { return JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw new InvalidBody(); }
}

export function localMobileOrigin(value: string) {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(url.hostname) || !url.port ||
    url.href !== url.origin + "/") throw Error("Explicit loopback origin required");
  return url.origin;
}

export function mobileRelayOrigin(value: string) {
  const url = new URL(value);
  if (url.protocol === "http:") return localMobileOrigin(value);
  if (url.protocol !== "https:" || url.href !== url.origin + "/" || url.hostname.includes("*")) throw Error("An exact HTTPS relay origin is required");
  return url.origin;
}

export function assertMobileRelayKeys(owner: string, worker: string) {
  if (!secret.test(owner) || !secret.test(worker) || tokenMatches(owner, worker)) throw Error("Distinct Owner and worker secrets required");
}

export function createMobilePlanningRelay(queue: MobilePlanningQueue, origin: string, owner: string, worker: string, taskUiOrigin?: string) {
  const expected = mobileRelayOrigin(origin), publicUrl = new URL(expected);
  const secure = publicUrl.protocol === "https:";
  const cookie = secure ? "__Host-negi_mobile_session" : "negi_mobile_session";
  const taskUi = taskUiOrigin === undefined ? null : new URL(mobileRelayOrigin(taskUiOrigin));
  // Cookies are scoped to the hostname. A different port alone does not isolate them.
  if (taskUi && (taskUi.protocol !== "https:" || taskUi.hostname.replace(/\.$/, "") === publicUrl.hostname.replace(/\.$/, "")))
    throw Error("Task3 browser origin must use HTTPS on a different hostname");
  assertMobileRelayKeys(owner, worker);
  const sessions = new Map<string, number>();
  return async (req: IncomingMessage, res: ServerResponse) => {
    const respond = (status: number, body: unknown) => access(status, body, res);
    const encrypted = req.socket instanceof TLSSocket && req.socket.encrypted;
    if (secure !== encrypted || (!secure && !isLoopback(req)) || req.headers.host !== publicUrl.host ||
      !req.url?.startsWith("/") || req.url.startsWith("//")) return respond(400, { error: "接続先を確認してください。" });
    const url = new URL(req.url, expected), post = req.method === "POST";
    if (url.origin !== expected || url.search || url.hash) return respond(404, { error: "ページがありません。" });
    const path = url.pathname;
    if (path === "/" && req.method === "GET") {
      const nonce = randomBytes(24).toString("base64");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` });
      res.end(mobilePlanningPage(nonce)); return;
    }
    try {
      if (path.startsWith("/api/worker/")) {
        const auth = req.headers.authorization;
        if (!auth?.startsWith("Bearer ") || !tokenMatches(auth.slice(7), worker)) return respond(401, { error: "Worker authentication required" });
        if (!post) return respond(405, { error: "Method not allowed" });
        if (path === "/api/worker/core-probe") {
          const input = await readJson(req);
          if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length) throw new InvalidBody();
          return respond(200, { ticket: queue.beginCoreProbe() });
        }
        if (path === "/api/worker/core-unavailable") {
          const input = await readJson(req);
          if (!input || Object.keys(input).join() !== "ticket" || typeof input.ticket !== "string" || !task3PlanningRequestId.test(input.ticket))
            throw new InvalidBody();
          return respond(200, { recorded: queue.coreUnavailable(input.ticket) });
        }
        if (path === "/api/worker/poll") {
          const input = await readJson(req);
          queue.heartbeat(input);
          const lookups = queue.unsettled(), command = queue.claim();
          if (input.progress === true && input.progressBatch === true && !command)
            return respond(200, { lookups, command, progressBatch: queue.reserveProgressBatch() });
          const progress = input.progress === true && !command ? queue.reserveProgress() : null;
          return respond(200, { lookups, command, ...(progress ? { progress } : {}) });
        }
        if (path === "/api/worker/progress") {
          queue.recordProgress(await readJson(req));
          return respond(200, { ok: true });
        }
        if (path === "/api/worker/outcome") {
          const data = await readJson(req);
          if (typeof data?.requestId !== "string" || !task3PlanningRequestId.test(data.requestId)) throw new InvalidBody();
          if (data.phase === "missing") {
            if (typeof data.authority !== "string") throw new InvalidBody();
            queue.noteMissing(data.requestId, data.authority);
          }
          else if (data.phase !== null) queue.result(data);
          queue.observed(data.requestId);
          return respond(200, { ok: true });
        }
        return respond(404, { error: "Unknown worker route" });
      }
      if (post && req.headers.origin !== expected) return respond(403, { error: "同じ画面から操作してください。" });
      if (path === "/api/session" && post) {
        if (checkRateLimit(req).blocked) return respond(429, { error: "時間をおいてもう一度ログインしてください。" });
        const body = await readJson(req);
        if (typeof body?.secret !== "string" || !tokenMatches(body.secret, owner)) {
          recordFailure(req); await delay(FAILURE_DELAY_MS); return respond(401, { error: "ログインできません。" });
        }
        recordSuccess(req);
        const now = Date.now();
        for (const [id, expires] of sessions) if (expires <= now) sessions.delete(id);
        if (sessions.size >= 32) sessions.delete(sessions.keys().next().value!);
        const id = randomBytes(32).toString("hex");
        sessions.set(id, now + sessionMs);
        return access(200, { ok: true }, res, { "Set-Cookie": `${cookie}=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionMs / 1000}${secure ? "; Secure" : ""}` });
      }
      if ((sessions.get(parseCookie(req.headers.cookie, cookie) ?? "") ?? 0) <= Date.now()) return respond(401, { error: "ログインしてください。" });
      if (path === "/api/state" && req.method === "GET") {
        const state = queue.state();
        const overview = taskUi ? new URL("/task-plans/v3", taskUi) : null;
        const requests = state.requests.map(({ coreReceiptAvailable, ...row }) => {
          if (!overview) return row;
          const draftLinks = row.draftIds.filter(id => typeof id === "string" && task3PlanningRequestId.test(id)).map(id => {
            const url = new URL(overview);
            url.searchParams.set("id", id);
            return { id, href: url.href };
          });
          if (!coreReceiptAvailable || !task3PlanningProjectId.test(row.projectId) || !task3PlanningRequestId.test(row.requestId)) return { ...row, draftLinks };
          const receipt = new URL(overview);
          receipt.searchParams.set("project", row.projectId);
          receipt.searchParams.set("request", row.requestId);
          return { ...row, draftLinks, receiptHref: receipt.href };
        });
        return respond(200, { ...state, requests, ...(overview ? { taskOverviewHref: overview.href } : {}) });
      }
      if (path === "/api/requests" && post) return respond(202, queue.enqueue(await readJson(req)));
      const receipt = /^\/api\/requests\/([^/]+)\/receipt$/.exec(path);
      if (receipt && task3PlanningRequestId.test(receipt[1]!) && req.method === "GET") return respond(200, queue.receipt(receipt[1]!));
      const closeUnreceived = /^\/api\/requests\/([^/]+)\/close-unreceived$/.exec(path);
      if (closeUnreceived && task3PlanningRequestId.test(closeUnreceived[1]!) && post) {
        const body = await readJson(req);
        if (!body || Object.keys(body).join() !== "confirm" || body.confirm !== true) throw new InvalidBody();
        return respond(200, queue.closeUnreceived(closeUnreceived[1]!));
      }
      const cancel = /^\/api\/requests\/([^/]+)\/cancel$/.exec(path);
      if (cancel && post) return queue.cancel(cancel[1]!) ? respond(200, { ok: true }) : respond(409, { error: "引渡し前の依頼だけを取り消せます。" });
      const closure = /^\/api\/requests\/([^/]+)\/close-missing$/.exec(path);
      if (closure && post) {
        const body = await readJson(req);
        if (!body || Object.keys(body).join() !== "confirm" || body.confirm !== true) throw new InvalidBody();
        return queue.requestClosure(closure[1]!) ? respond(202, { ok: true }) : respond(409, { error: "受付が見つからない依頼だけを終了できます。" });
      }
      return respond(404, { error: "ページがありません。" });
    } catch (error) {
      return respond(error instanceof InvalidBody ? 400 : 409, { error: "入力、保存状態、または先に預けた依頼を確認してください。" });
    }
  };
}

/** Relay credentials travel only on this TLS connection. The certificate and
 * hostname are verified even if the process's default verification was disabled. */
function postToSecureRelay(url: string, workerSecret: string, body: unknown, acceptLegacyProbe: boolean): Promise<unknown> {
  const payload = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, { method: "POST", rejectUnauthorized: true, minVersion: "TLSv1.2",
      signal: AbortSignal.timeout(25_000), headers: { Authorization: "Bearer " + workerSecret, Accept: "application/json",
        "Content-Type": "application/json", "Content-Length": payload.length } }, async response => {
      try {
        const possibleLegacy = acceptLegacyProbe && response.statusCode === 404;
        if (response.statusCode !== 200 && !possibleLegacy) throw Error("Relay rejected worker exchange");
        let bytes = 0;
        const chunks: Buffer[] = [];
        for await (const part of response) {
          const chunk = Buffer.from(part);
          bytes += chunk.length;
          if (bytes > 100_000) throw Error("Relay response is too large");
          chunks.push(chunk);
        }
        const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (possibleLegacy && !isLegacyProbeReply(value)) throw Error("Relay rejected Core probe");
        resolve(possibleLegacy ? legacyRelay : value);
      } catch (error) { response.destroy(); reject(error); }
    });
    request.once("error", reject);
    request.end(payload);
  });
}

function coreOutcome(value: unknown, expected: { requestId: string; projectId: string }): MobileResult | null {
  const status = value as Partial<Task3PlanningStatus> | null;
  if (status?.requestId !== expected.requestId || status.projectId !== expected.projectId || status.executionStarted !== false ||
    status.noAutomaticRetry !== true || !planningPhases.includes(status.phase!) || !Array.isArray(status.draftIds) || status.draftIds.length > 20 ||
    !status.draftIds.every(id => typeof id === "string" && task3PlanningRequestId.test(id))) return null;
  return { requestId: expected.requestId, phase: status.phase!, draftIds: status.draftIds };
}

/** No planning POST is retried. Owner-authorized closure is independently idempotent. */
export function mobilePlanningWorker(relayUrl: string, coreUrl: string, workerSecret: string, coreToken: string) {
  const relay = mobileRelayOrigin(relayUrl), core = localMobileOrigin(coreUrl), secureRelay = relay.startsWith("https:");
  if (relay === core || !secret.test(workerSecret) || !coreToken || coreToken === workerSecret) throw Error("Distinct endpoints and worker credentials required");
  async function fetchJson(url: string, headers: Record<string, string>, body?: unknown) {
    // Open a new socket for loopback calls. A previous tick's socket can close
    // while the next probe or one-time planning request is being written.
    const response = await fetch(url, { method: body === undefined ? "GET" : "POST", headers: { Accept: "application/json", Connection: "close", ...headers,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(25_000) });
    return { status: response.status, value: await response.json(), authority: response.headers.get("x-negi-planning-authority"),
      progress: response.headers.get("x-negi-planning-progress") === "1" };
  }
  const relayPost = async (route: string, body: unknown) => {
    const url = relay + "/api/worker/" + route, acceptLegacyProbe = route === "core-probe";
    if (secureRelay) return postToSecureRelay(url, workerSecret, body, acceptLegacyProbe);
    const response = await fetchJson(url, { Authorization: "Bearer " + workerSecret }, body);
    if (acceptLegacyProbe && response.status === 404 && isLegacyProbeReply(response.value)) return legacyRelay;
    if (response.status !== 200) throw Error("Relay rejected worker exchange");
    return response.value;
  };
  const coreRequest = (path: string, authority: string | null, body?: Task3PlanningRequest | { projectId: string }) => fetchJson(core + "/api/planning/" + path,
    { Cookie: "ebi_auth=" + encodeURIComponent(coreToken), ...(authority ? { "X-Negi-Planning-Authority": authority } : {}), ...(body ? { Origin: core } : {}) }, body);
  async function observeCore(ticket?: string) {
    const result = await coreRequest("catalog", "probe");
    const authority = result.authority;
    if (authority && !task3PlanningSelectionId.test(authority)) throw Error("Invalid Core authority");
    const catalog = result.value as Task3PlanningCatalog;
    if (result.status !== 200 || typeof catalog?.available !== "boolean" || !Array.isArray(catalog.projects)) throw Error("Core catalog is unavailable");
    const projects = parseMobileProjects(catalog.projects.map(project => ({ id: project.id, title: project.title.slice(0, 240),
      choices: project.choices.filter(choice => choice.handoffRequired === false).slice(0, 24).map(choice => ({ id: choice.id,
        label: `${choice.role} · ${choice.model} · v${choice.version}`.slice(0, 240) })) })));
    const poll = await relayPost("poll", { ticket, ready: catalog.available, projects, authority, progress: result.progress, progressBatch: true }) as {
      command: unknown; lookups: { requestId: string; projectId: string; closeMissing: boolean }[];
      progress?: ProgressTarget; progressBatch?: ProgressTarget[];
    };
    return { poll, authority, progressAvailable: result.progress };
  }
  async function updateProgress({ requestId, draftId, ticket }: ProgressTarget, authority: string) {
    let progress: Task3MobileProgress | null = null;
    let startupStage: MobileStartupStage | undefined;
    let processExitConfirmed: true | undefined;
    let detail: MobileExecutionDetail = {};
    try {
      const response = await coreRequest(`requests/${requestId}/drafts/${draftId}/progress`, authority);
      const value = response.value as {
        requestId?: unknown; draftId?: unknown; progress?: unknown; startupStage?: unknown; processExitConfirmed?: unknown;
        elapsedSeconds?: unknown; startHold?: unknown;
      } | null;
      if (response.status === 200 && response.authority === authority && value?.requestId === requestId && value.draftId === draftId) {
        progress = parseTask3MobileProgress(value.progress);
        startupStage = parseMobileStartupStage(value.startupStage, progress);
        processExitConfirmed = parseMobileProcessExit(value.processExitConfirmed, progress);
        detail = parseMobileExecutionDetail(value, progress);
      }
    } catch { /* Keep a validated base phase if only its optional detail was invalid. */ }
    await relayPost("progress", { requestId, draftId, ticket, progress, ...(startupStage ? { startupStage } : {}),
      ...(processExitConfirmed ? { processExitConfirmed } : {}), ...detail });
  }
  return async () => {
    const probe = await relayPost("core-probe", {});
    const returned = (probe as { ticket?: unknown } | null)?.ticket;
    const ticket = typeof returned === "string" && task3PlanningRequestId.test(returned) ? returned : undefined;
    if (!ticket && probe !== legacyRelay) throw Error("Invalid Core probe reservation");
    const { poll, authority, progressAvailable } = await observeCore(ticket).catch(async error => {
      // If the poll arrived and its reply was lost, its ticket is already spent.
      if (ticket) await relayPost("core-unavailable", { ticket }).catch(() => {});
      throw error;
    });
    if (!Array.isArray(poll?.lookups) || poll.lookups.length > 1 || !poll.lookups.every(row => typeof row?.requestId === "string" &&
      task3PlanningRequestId.test(row.requestId) && typeof row.projectId === "string" && typeof row.closeMissing === "boolean")) throw Error("Invalid relay lookups");
    if (poll.command !== null) {
      const input = parseTask3PlanningRequest(poll.command);
      let outcome: MobileResult | null = null;
      try {
        const response = await coreRequest("requests", authority, input);
        const refusal = response.value as { requestId?: unknown; notAccepted?: unknown } | null;
        if (response.authority === authority) {
          if (response.status === 202) outcome = coreOutcome(response.value, input);
          else if ([400, 409, 503].includes(response.status) && refusal?.requestId === input.requestId && refusal.notAccepted === true)
            outcome = { requestId: input.requestId, phase: "rejected", draftIds: [] };
        }
      } catch { /* The claim is durable. Never make a second Core POST. */ }
      await relayPost("outcome", outcome ?? { requestId: input.requestId, phase: null });
    }
    for (const row of poll.lookups) {
      let outcome: MobileResult | { requestId: string; phase: "missing"; authority: string } | null = null;
      try {
        const path = "requests/" + row.requestId;
        if (row.closeMissing) {
          if (!authority) throw Error("Original Core authority is unavailable");
          const response = await coreRequest(path + "/close-missing", authority, { projectId: row.projectId });
          const value = response.value as { requestId?: unknown; projectId?: unknown; outcome?: unknown; status?: unknown } | null;
          if (response.status === 200 && response.authority === authority && value?.requestId === row.requestId && value.projectId === row.projectId) {
            if (value.outcome === "closed") outcome = { requestId: row.requestId, phase: "closed-missing", draftIds: [] };
            if (value.outcome === "recorded") outcome = coreOutcome(value.status, row);
          }
        } else {
          const response = await coreRequest(path, authority);
          const value = response.value as { requestId?: unknown; notFound?: unknown } | null;
          if (response.status === 200 && response.authority === authority) outcome = coreOutcome(response.value, row);
          else if (authority && response.authority === authority && response.status === 404 && value?.requestId === row.requestId && value.notFound === true)
            outcome = { requestId: row.requestId, phase: "missing", authority };
        }
      } catch { /* Keep the original command available for later status checks. */ }
      await relayPost("outcome", outcome ?? { requestId: row.requestId, phase: null });
    }
    if (authority && progressAvailable) {
      const targets = poll.progressBatch ?? (poll.progress ? [poll.progress] : []);
      if (!Array.isArray(targets) || targets.length > maxMobileProgressBatch || (poll.progressBatch && poll.progress) ||
        !targets.every(target => target && [target.requestId, target.draftId, target.ticket].every(id =>
          typeof id === "string" && task3PlanningRequestId.test(id))) ||
        new Set(targets.map(target => `${target.requestId}/${target.draftId}`)).size !== targets.length) throw Error("Invalid progress reservation");
      const updates = await Promise.allSettled(targets.map(target => updateProgress(target, authority)));
      if (updates.some(update => update.status === "rejected")) throw Error("Relay rejected a progress observation");
    }
  };
}
