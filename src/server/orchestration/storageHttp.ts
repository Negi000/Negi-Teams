import type { IncomingMessage, ServerResponse } from "node:http";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import { checkedStorageDecision, type LocalStorageConsole, type StorageConsoleState, type StorageOperation } from "./storageConsole.ts";
import { storagePageHtml } from "./storagePage.ts";
import { masterTurnInspectionPageHtml } from "./masterTurnInspectionPage.ts";

export function createStorageHttp(service: LocalStorageConsole | null, auth: AuthConfig, host: () => StorageConsoleState) {
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(JSON.stringify(body));
  };
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    if (url.pathname !== "/storage" && url.pathname !== "/storage/master-turn" && url.pathname !== "/api/storage" && !url.pathname.startsWith("/api/storage/")) return false;
    if (!auth.token) { json(res, 503, { error: "保存状態を確認するには、サーバーにアクセストークンを設定してください。" });return true; }
    const cookie = parseCookie(req.headers.cookie, "ebi_auth");
    if (!cookie || !tokenMatches(cookie, auth.token)) {
      if (req.method === "GET" && ["/storage", "/storage/master-turn"].includes(url.pathname)) { res.writeHead(302, { Location: "/login?returnTo=" + encodeURIComponent(url.pathname), "Cache-Control": "no-store" });res.end(); }
      else json(res, 401, { error: "ログインして保存状態を確認してください。" });
      return true;
    }
    if (req.method === "GET" && ["/storage", "/storage/master-turn"].includes(url.pathname)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" });
      res.end(url.pathname === "/storage" ? storagePageHtml() : masterTurnInspectionPageHtml());return true;
    }
    try {
      if (req.method === "GET" && url.pathname === "/api/storage/master-turns") {
        if (url.searchParams.size || !service || !host().maintenance || !host().executionHeld) throw Error("Registered maintenance required");
        json(res, 200, await service.pendingMasterTurns()); return true;
      }
      if (url.pathname === "/api/storage/activation") {
        if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
        if (url.searchParams.size) { json(res, 400, { error: "Activation query parameters invalid" }); return true; }
        // Only the in-memory boot observation. Full audit and every operation's
        // fresh authority checks remain separate; no registration or secret leaks.
        const state = host();
        const phase = state.maintenance ? "maintenance" : state.startupError || state.storageMode === "invalid" ? "held" :
          state.executionHeld ? "warming" : "ready";
        json(res, 200, { schema: "negi-host-activation/1", phase }); return true;
      }
      if (req.method === "GET" && url.pathname === "/api/storage") {
        json(res, 200, service ? { available: true, ...await service.status() } : { available: false, ...host() });return true;
      }
      if (req.method === "GET" && url.pathname === "/api/storage/conversation") {
        const requestId = url.searchParams.get("request");
        if (!service || [...url.searchParams.keys()].join() !== "request" || !requestId ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)) {
          json(res, 400, { error: "保持した会話の確認要求IDを指定してください。" }); return true;
        }
        const { result } = await service.conversationStatus(requestId);
        // An absent stage cannot prove that another live request has not started.
        // This read-only recovery surface keeps the request until the chat confirms it.
        json(res, 200, { requestId,
          state: result?.stage === "completed" && !result.exclusionHeld ? "completed" :
            result?.stage === "cancelled" && !result.exclusionHeld ? "cancelled" : "attention",
          oldThreadId: result?.request.oldThreadId ?? null, newThreadId: result?.identity?.threadId ?? null }); return true;
      }
      if (req.method !== "POST" || !["/api/storage/preview", "/api/storage/apply", "/api/storage/master-turn-inspect"].includes(url.pathname)) { json(res, 405, { error: "Method not allowed" });return true; }
      let sameOrigin = false;
      try { const origin = new URL(String(req.headers.origin));sameOrigin = ["http:", "https:"].includes(origin.protocol) && origin.host === req.headers.host; } catch {}
      if (!sameOrigin) { json(res, 403, { error: "このワークスペースの画面から操作してください。" });return true; }
      if (url.searchParams.size !== 0) throw Error("Storage query parameters invalid");
      if (!service || !req.headers["content-type"]?.startsWith("application/json")) throw Error("Storage registration unavailable");
      const chunks: Buffer[] = [];let size = 0;
      for await (const chunk of req) { size += chunk.length;if (size > 4000) throw Error("Storage input limit");chunks.push(Buffer.from(chunk)); }
      const input: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("Storage input invalid");
      const row = input as Record<string, unknown>;
      if (url.pathname === "/api/storage/master-turn-inspect") {
        if (Object.keys(row).join() !== "workId" || typeof row.workId !== "string" || !host().maintenance || !host().executionHeld)
          throw Error("Registered maintenance inspection required");
        json(res, 200, await service.inspectMasterTurn(row.workId));
      } else if (url.pathname.endsWith("/preview")) {
        if (Object.keys(row).join() !== "operation" || !["authority-initialize", "stage-adopt", "runtime-adopt", "database-recover", "scheduler-repair"].includes(String(row.operation))) throw Error("Storage preview fields invalid");
        json(res, 200, await service.preview(row.operation as StorageOperation));
      } else {
        if (Object.keys(row).sort().join() !== "confirmed,decision" || row.confirmed !== true || !host().maintenance) throw Error("Explicit maintenance confirmation required");
        json(res, 200, await service.apply(checkedStorageDecision(row.decision)));
      }
    } catch {
      json(res, 409, { error: "保存状態を照合できません。元の記録と確認IDを保持し、画面で保存状態を再確認してください。" });
    }
    return true;
  };
}
