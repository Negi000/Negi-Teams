import { randomBytes } from "node:crypto";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { TLSSocket } from "node:tls";
import { task3BridgeInputHeader, task3BridgeInputHeaderName, task3BridgeInputQuery, task3FollowUpHeader, task3FollowUpQuery,
  task3PlanningRequestId, task3PlanningReuseHeader, task3PlanningReuseHeaderName, task3PlanningReuseQuery, task3OverviewQuery } from "../../shared/task3Planning.ts";
import { checkRateLimit, delay, FAILURE_DELAY_MS, isLoopback, loginPageHtml, loginReturnTo, parseCookie, recordFailure, recordSuccess, tokenMatches } from "../auth.ts";
import { localMobileOrigin, mobileRelayOrigin } from "./mobilePlanningRelay.ts";
import { maxMuseResultBytes } from "./fileBridgeMuse.ts";
import { task3FileBridgeFormBytes, task3FileBridgePath, task3FileBridgeTask } from "../../shared/task3FileBridge.ts";

const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const taskApi = new RegExp(`^/api/task-plans/v3/${uuid}/([^/]+)$`);
const reads = new Set(["status", "detail", "execution", "operation", "activity", "live-output", "trial-evidence"]);
const writes = new Set(["prepare-preview", "prepare-confirm", "approval-preview", "confirm", "register", "start", "stop",
  "reconcile", "verify", "accept", "apply-preview", "apply", "undo-preview", "undo", "application-recovery-preview", "application-recovery-confirm"]);
const bridgeTaskId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const pages = new Set(["/task-plans/v3", "/file-bridge", "/dots-reviews", "/planning", task3FileBridgePath]);
const icon = "/negi-icon.svg";
const defaultPage = "/file-bridge";
const planningCatalog = "/api/planning/catalog", planningRequests = "/api/planning/requests";
const museResult = "/api/file-bridge/muse-result";
const planningReceipt = new RegExp(`^${planningRequests}/(${uuid})(/close-missing)?$`);
const planningAuthority = "x-negi-planning-authority", authorityId = /^[0-9a-f]{64}$/;
const bodyLimit = 512;
const sessionSeconds = 30 * 60;
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };
const pagePolicy = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

function allowed(method: string | undefined, url: URL, followUp: unknown, allowArchivedFollowUp: boolean, authority?: string,
  attachment?: unknown, reuse?: unknown) {
  const { pathname, search, searchParams } = url;
  if (pathname === task3FileBridgePath) return (method === "GET" || method === "POST") && searchParams.size === 1 &&
    task3FileBridgeTask(searchParams.get("task"));
  if (pathname === museResult) return method === "POST" && searchParams.size === 1 &&
    searchParams.has("task") && bridgeTaskId.test(searchParams.get("task") ?? "");
  if (pathname === "/planning") {
    const pin = task3FollowUpQuery(searchParams);
    return method === "GET" && Boolean(task3BridgeInputQuery(searchParams) || task3PlanningReuseQuery(searchParams) ||
      pin && (allowArchivedFollowUp || !pin.archiveSha256));
  }
  if (pathname === planningCatalog) return method === "GET" && !search;
  if (pathname === planningRequests) {
    if (reuse !== undefined) return method === "POST" && !search && !!authority && followUp === undefined &&
      (attachment === undefined || Boolean(task3BridgeInputHeader(attachment))) && Boolean(task3PlanningReuseHeader(reuse));
    if (attachment !== undefined) return method === "POST" && !search && followUp === undefined && Boolean(task3BridgeInputHeader(attachment));
    const pin = task3FollowUpHeader(followUp);
    return method === "POST" && !search && Boolean(pin && (allowArchivedFollowUp || !pin.archiveSha256));
  }
  const receipt = planningReceipt.exec(pathname);
  if (receipt) return !search && task3PlanningRequestId.test(receipt[1]!) && (receipt[2] ? method === "POST" && !!authority : method === "GET");
  if (method === "GET" && pages.has(pathname)) return loginReturnTo(pathname + search) !== "/";
  if (method === "GET" && pathname === "/api/file-bridge/input") {
    const preview = searchParams.get("preview") === "1";
    const keys = [...searchParams.keys()].sort().join(" ");
    return (keys === "artifact task" || preview && (keys === "artifact preview task" ||
      keys === "artifact manifest preview task" && /^[a-f0-9]{64}$/.test(searchParams.get("manifest") ?? ""))) && bridgeTaskId.test(searchParams.get("task") ?? "") &&
      /^artifact-[a-f0-9]{64}$/.test(searchParams.get("artifact") ?? "");
  }
  if (pathname === icon) return method === "GET" && !search;
  const operation = taskApi.exec(pathname)?.[1];
  if (!operation) return false;
  if (method === "POST") return !search && writes.has(operation);
  if (method !== "GET" || !reads.has(operation)) return false;
  const step = searchParams.get("step");
  return !search || (operation === "activity" && searchParams.size === 1 && !!step && step.length <= 256 && !/[\x00-\x1f\x7f]/.test(step));
}

function json(res: ServerResponse, status: number, value: unknown, additional: Record<string, string> = {}) {
  res.writeHead(status, { ...headers, "Content-Type": "application/json; charset=utf-8", ...additional });
  res.end(JSON.stringify(value));
}

function redirect(res: ServerResponse, path: string) {
  res.writeHead(302, { ...headers, Location: path }); res.end();
}

class BodyError extends Error { constructor(readonly status: number) { super("Invalid gateway body"); } }
async function readBodyBytes(req: IncomingMessage, limit = bodyLimit, form = false) {
  const type = form ? /^application\/x-www-form-urlencoded(?:\s*;|$)/i : /^application\/json(?:\s*;|$)/i;
  if (typeof req.headers["content-type"] !== "string" || !type.test(req.headers["content-type"])) throw new BodyError(415);
  if (Number(req.headers["content-length"]) > limit) throw new BodyError(413);
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const block = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if ((bytes += block.length) > limit) throw new BodyError(413);
    parts.push(block);
  }
  return Buffer.concat(parts);
}

/** Only these requests reach Core. Core remains responsible for all Task3 decisions. */
export function createMobileTaskGateway(origin: string, coreOrigin: string, ownerKey: string, coreToken: string,
  options: { allowArchivedFollowUp?: boolean } = {}) {
  const publicUrl = new URL(mobileRelayOrigin(origin)), core = localMobileOrigin(coreOrigin);
  const secure = publicUrl.protocol === "https:", cookieName = secure ? "__Host-negi_task_ui" : "negi_task_ui";
  if (publicUrl.origin === core || !/^[a-zA-Z0-9_-]{32,160}$/.test(ownerKey) || !coreToken || tokenMatches(ownerKey, coreToken))
    throw Error("Distinct gateway credentials and endpoints required");
  const sessions = new Map<string, number>();
  const allowArchivedFollowUp = options.allowArchivedFollowUp === true;
  const upstreamCookie = "ebi_auth=" + encodeURIComponent(coreToken);

  function forward(res: ServerResponse, url: URL, payload?: Buffer, followUp?: string, authority?: string, attachment?: string, reuse?: string) {
    const write = payload !== undefined;
    const museWrite = write && url.pathname === museResult;
    const task3BridgePage = url.pathname === task3FileBridgePath;
    const formWrite = museWrite || write && task3BridgePage;
    const planningPage = url.pathname === "/planning", archivePage = planningPage && task3FollowUpQuery(url.searchParams)?.archiveSha256;
    const projectPage = url.pathname === "/task-plans/v3" && task3OverviewQuery(url.searchParams);
    const upstream = request(new URL(url.pathname + url.search, core), { method: write ? "POST" : "GET", agent: false,
      signal: AbortSignal.timeout(write ? 180_000 : archivePage ? 125_000 : projectPage && !projectPage.requestId ? 60_000 : 25_000),
      headers: { ...(url.pathname === icon ? {} : { Cookie: upstreamCookie }),
        ...(planningPage || formWrite || task3BridgePage || url.pathname === "/file-bridge" || url.pathname === "/task-plans/v3" ? { "X-Negi-Mobile-Task-View": "1" } : {}),
        ...(write ? { Origin: core, "Content-Type": formWrite ? "application/x-www-form-urlencoded" : "application/json", "Content-Length": payload.length } : {}),
        ...(followUp ? { "X-Negi-Follow-Up": followUp } : {}),
        ...(attachment ? { [task3BridgeInputHeaderName]: attachment } : {}),
        ...(reuse ? { [task3PlanningReuseHeaderName]: reuse } : {}),
        ...(authority ? { [planningAuthority]: authority } : {}) } }, source => {
      const status = source.statusCode ?? 502;
      const museReturn = `/file-bridge?task=${encodeURIComponent(url.searchParams.get("task") ?? "")}#bridge-muse`;
      if (museWrite && status === 303 && source.headers.location === museReturn) {
        source.destroy();
        res.writeHead(303, { ...headers, Location: museReturn }); res.end(); return;
      }
      if ((status >= 300 && status < 400) || status === 401) {
        source.destroy();
        return json(res, 503, { error: "自宅PCのTask3に接続できません。" });
      }
      const selected: Record<string, string> = {};
      // Native form navigations need a same-origin Origin header. Core uses this
      // policy for its File Bridge forms; external destinations still get no referrer.
      if ((url.pathname === "/file-bridge" || museWrite || task3BridgePage) && source.headers["referrer-policy"] === "same-origin")
        selected["Referrer-Policy"] = "same-origin";
      for (const key of ["content-type", "content-disposition", "content-security-policy", "cross-origin-resource-policy"]) {
        const value = source.headers[key];
        if (typeof value === "string") selected[key] = value;
      }
      const confirmed = source.headers[planningAuthority];
      if (authority && typeof confirmed === "string" && authorityId.test(confirmed)) selected[planningAuthority] = confirmed;
      if (pages.has(url.pathname)) selected["content-security-policy"] ??= pagePolicy;
      res.writeHead(status, { ...headers, ...selected });
      void pipeline(source, res).catch(() => res.destroy());
    });
    res.once("close", () => upstream.destroy());
    upstream.once("error", () => {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) res.destroy();
      else json(res, 502, { error: write ? "操作結果を確認できません。状態を読み直してください。" : "自宅PCに接続できません。" });
    });
    upstream.end(payload);
  }

  return async (req: IncomingMessage, res: ServerResponse) => {
    const encrypted = req.socket instanceof TLSSocket && req.socket.encrypted;
    if (secure !== encrypted || (!secure && !isLoopback(req)) || req.headers.host !== publicUrl.host ||
      !req.url?.startsWith("/") || req.url.startsWith("//") || req.url.length > 4096 || /[\\\x00-\x20\x7f]/.test(req.url))
      return json(res, 400, { error: "接続先を確認してください。" });
    let url: URL;
    try { url = new URL(req.url, publicUrl); }
    catch { return json(res, 400, { error: "接続先を確認してください。" }); }
    const { pathname, search, searchParams } = url, method = req.method;
    if (url.origin !== publicUrl.origin || req.url !== pathname + search || req.headers.upgrade)
      return json(res, 404, { error: "ページがありません。" });
    if (method === "GET" && pathname === "/" && !search) return redirect(res, defaultPage);
    if (method === "GET" && pathname === "/login") {
      const raw = searchParams.size === 1 ? searchParams.get("returnTo") : null;
      const destination = raw ? loginReturnTo(raw) : defaultPage;
      const path = destination.split("?")[0]!;
      res.writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": pagePolicy });
      return void res.end(loginPageHtml(pages.has(path) && (path !== "/planning" ||
        allowed("GET", new URL(destination, publicUrl), undefined, allowArchivedFollowUp)) ?
        destination : defaultPage));
    }
    const login = method === "POST" && pathname === "/login" && !search;
    const followUp = req.headers["x-negi-follow-up"];
    const attachment = req.headers[task3BridgeInputHeaderName];
    const reuse = req.headers[task3PlanningReuseHeaderName];
    const planningApi = pathname === planningCatalog || pathname === planningRequests || planningReceipt.test(pathname);
    const suppliedAuthority = req.headers[planningAuthority];
    const authority = planningApi && typeof suppliedAuthority === "string" &&
      (authorityId.test(suppliedAuthority) || pathname === planningCatalog && suppliedAuthority === "probe") ? suppliedAuthority : undefined;
    if (!login && !allowed(method, url, followUp, allowArchivedFollowUp, authority, attachment, reuse)) return json(res, 404, { error: "ページがありません。" });
    if (method === "POST" && req.headers.origin !== publicUrl.origin) return json(res, 403, { error: "同じ画面から操作してください。" });

    try {
      if (login) {
        if (checkRateLimit(req).blocked) return json(res, 429, { error: "時間をおいてもう一度ログインしてください。" });
        let token: unknown;
        try {
          const value = JSON.parse((await readBodyBytes(req)).toString("utf8"));
          if (value && Object.keys(value).join() === "token") token = value.token;
        } catch (error) { if (error instanceof BodyError) throw error; }
        if (typeof token !== "string" || !tokenMatches(token, ownerKey)) {
          recordFailure(req); await delay(FAILURE_DELAY_MS); return json(res, 401, { error: "ログインできません。" });
        }
        recordSuccess(req);
        const now = Date.now(), id = randomBytes(32).toString("hex");
        for (const [key, expires] of sessions) if (expires <= now) sessions.delete(key);
        if (sessions.size >= 32) sessions.delete(sessions.keys().next().value!);
        sessions.set(id, now + sessionSeconds * 1000);
        return json(res, 200, { ok: true }, { "Set-Cookie": `${cookieName}=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionSeconds}${secure ? "; Secure" : ""}` });
      }
      if (pathname !== icon && (sessions.get(parseCookie(req.headers.cookie, cookieName) ?? "") ?? 0) <= Date.now()) {
        if (pages.has(pathname)) return redirect(res, "/login?returnTo=" + encodeURIComponent(pathname + search));
        return json(res, 401, { error: "ログインしてください。" });
      }
      if (planningApi && suppliedAuthority !== undefined && !authority) return json(res, 400, { error: "受付先を確認してください。" });
      const planningWrite = method === "POST" && pathname === planningRequests;
      const museWrite = method === "POST" && pathname === museResult;
      const task3BridgeWrite = method === "POST" && pathname === task3FileBridgePath;
      forward(res, url, method === "POST" ? await readBodyBytes(req, task3BridgeWrite ? task3FileBridgeFormBytes : museWrite ? 3 * maxMuseResultBytes + 1024 : planningWrite ? 80_000 : bodyLimit, museWrite || task3BridgeWrite) : undefined,
        planningWrite && typeof followUp === "string" ? followUp : undefined, authority,
        planningWrite && typeof attachment === "string" ? attachment : undefined,
        planningWrite && typeof reuse === "string" ? reuse : undefined);
    } catch (error) {
      if (!res.destroyed && !res.headersSent) json(res, error instanceof BodyError ? error.status : 400, { error: "入力内容を確認してください。" });
    }
  };
}
