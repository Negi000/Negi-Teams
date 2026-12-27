import type { IncomingMessage, ServerResponse } from "node:http";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import type { CodexSubscriptionConnection } from "./codexSubscription.ts";
import { codexSubscriptionPageHtml, codexDevelopmentProgressPageHtml } from "./codexSubscriptionPage.ts";
import { codexReplacementProgress } from "../../shared/codexReplacementProgress.ts";

export function createCodexSubscriptionHttp(service: (Pick<CodexSubscriptionConnection, "status" | "check" | "login" | "cancelLogin" | "smoke"> &
  Partial<Pick<CodexSubscriptionConnection, "selectAccount">>) | null, auth: AuthConfig, cookieName = "ebi_auth", projectSetupAvailable: () => boolean = () => false,
  restoreOnStartup = false, unavailableReason?: "managed" | "cli" | "runtime") {
  if (!/^[a-zA-Z0-9_]{1,80}$/.test(cookieName)) throw Error("Invalid connection cookie name");
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    const pages = ["/codex-connection", "/development-progress"];
    const action = url.pathname.startsWith("/api/codex-connection/") ? url.pathname.slice("/api/codex-connection/".length) : null;
    if (!pages.includes(url.pathname) && !["status", "check", "login", "cancel", "smoke", "select"].includes(action ?? "") && url.pathname !== "/api/development-progress") return false;
    const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };
    const json = (code: number, data: unknown) => { res.writeHead(code, { ...headers, "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(data)); };
    if (!auth.token) { json(503, { error: "接続画面にはサーバー認証が必要です。" }); return true; }
    const cookie = parseCookie(req.headers.cookie, cookieName);
    if (!cookie || !tokenMatches(cookie, auth.token)) {
      if (pages.includes(url.pathname) && req.method === "GET") { res.writeHead(302, { ...headers, Location: "/login?returnTo=" + url.pathname }); res.end(); }
      else json(401, { error: "ログインが必要です。" }); return true;
    }
    const read = pages.includes(url.pathname) || action === "status" || url.pathname === "/api/development-progress";
    if (req.method !== (read ? "GET" : "POST")) { res.setHeader("Allow", read ? "GET" : "POST"); json(405, { error: "Method not allowed" }); return true; }
    if (pages.includes(url.pathname)) {
      res.writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8" });
      res.end(url.pathname === "/codex-connection" ? codexSubscriptionPageHtml(projectSetupAvailable(), restoreOnStartup) : codexDevelopmentProgressPageHtml()); return true;
    }
    if (url.pathname === "/api/development-progress") { json(200, codexReplacementProgress()); return true; }
    if (!service) {
      const error = unavailableReason === "managed" ? "管理版Codexを読み込めません。管理フォルダの codex.version と指定された安定版を確認し、Teamsを再起動してください。" :
        unavailableReason === "cli" ? "Codexを起動する準備ができません。安定版の実行ファイルと起動設定を確認し、Teamsを再起動してください。" :
        unavailableReason === "runtime" ? "共有アカウントの実行環境を確認し、Teamsを再起動してください。" :
        "接続用サーバーを起動するか、NEGI_CODEX_CONNECTION_ROOTをDドライブの専用保存先に設定してください。";
      json(503, { error }); return true;
    }
    if (action === "status") { json(200, service.status()); return true; }
    let origin: URL;
    try { origin = new URL(String(req.headers.origin)); } catch { json(403, { error: "同じ画面から操作してください。" }); return true; }
    if (!["http:", "https:"].includes(origin.protocol) || origin.origin !== req.headers.origin || origin.host !== req.headers.host) { json(403, { error: "同じ画面から操作してください。" }); return true; }
    try {
      if (req.headers["content-type"]?.split(";", 1)[0]?.trim() !== "application/json") throw Error();
      const chunks: Buffer[] = []; let size = 0;
      for await (const c of req) { const bytes = Buffer.from(c); size += bytes.length; if (size > 1024) throw Error(); chunks.push(bytes); }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!body || typeof body !== "object" || Array.isArray(body)) throw Error();
      if (action === "smoke") {
        if (Object.keys(body).length !== 1 || !("model" in body) || typeof body.model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}$/.test(body.model)) throw Error();
      } else if (Object.keys(body).length !== 0) throw Error();
      if (action === "select" && !service.selectAccount) { json(503, { error: "この接続ではアカウント選択を利用できません。" }); return true; }
      const result = action === "check" ? await service.check() : action === "login" ? await service.login() : action === "cancel" ? await service.cancelLogin() :
        action === "select" ? await service.selectAccount!() : await service.smoke((body as { model: string }).model);
      json(200, result);
    } catch { json(409, { error: "操作を完了できませんでした。状態を確認してください。自動再送はしていません。" }); }
    return true;
  };
}
