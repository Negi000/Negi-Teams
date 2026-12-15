import type { IncomingMessage, ServerResponse } from "node:http";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import { checkedArchiveOriginDecision, type LocalArchiveOrigin } from "./storageArchiveOrigin.ts";
import { storageArchiveOriginPageHtml } from "./storageArchiveOriginPage.ts";
import { task3PreparationRequestId } from "./taskExecutionAssignmentEvidence.ts";
import { task3PlanningRequestId } from "../../shared/task3Planning.ts";

export function createStorageArchiveOriginHttp(service: LocalArchiveOrigin | null, auth: AuthConfig, mobileFollowUpOrigin?: string) {
  const mobile = mobileFollowUpOrigin ? new URL(mobileFollowUpOrigin) : null;
  if (mobile && (mobile.protocol !== "https:" || mobile.href !== mobile.origin + "/" || mobile.hostname.includes("*")))
    throw Error("Archive follow-up requires an exact mobile HTTPS origin");
  const json = (res: ServerResponse, status: number, value: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); res.end(JSON.stringify(value));
  };
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    const page = url.pathname === "/storage/archive", prefix = "/api/storage/archive";
    if (!page && url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) return false;
    const pageId = url.searchParams.get("id");
    const validPage = page && (!url.searchParams.size || url.searchParams.size === 1 && pageId && task3PlanningRequestId.test(pageId));
    if (!auth.token) { json(res, 503, { error: "復元履歴には、サーバーのアクセストークンが必要です。" }); return true; }
    const cookie = parseCookie(req.headers.cookie, "ebi_auth");
    if (!cookie || !tokenMatches(cookie, auth.token)) {
      if (validPage && req.method === "GET") { res.writeHead(302, { Location: pageId ? "/login?returnTo=" + encodeURIComponent("/storage/archive?id=" + pageId) :
        "/login?returnTo=/storage/archive", "Cache-Control": "no-store" }); res.end(); }
      else json(res, 401, { error: "ログインして復元履歴を確認してください。" });
      return true;
    }
    if (validPage && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" });
      res.end(storageArchiveOriginPageHtml(mobile?.origin)); return true;
    }
    if (!service) { json(res, 503, { configured: false, error: "新しい保存先と復元履歴を起動設定で指定してください。" }); return true; }
    try {
      if (req.method === "GET") {
        if (url.pathname === prefix && !url.searchParams.size) json(res, 200, await service.status());
        else if (url.pathname === prefix + "/settings" && !url.searchParams.size) json(res, 200, await service.settings());
        else if (url.pathname === prefix + "/task3") {
          if (url.searchParams.size !== 1) throw Error("Task3 archive query invalid");
          json(res, 200, await service.task3(task3PreparationRequestId(url.searchParams.get("id"))));
        }
        else if (url.pathname === prefix + "/conversations") {
          const keys = [...url.searchParams.keys()];
          if (new Set(keys).size !== keys.length || keys.some(k => !["offset", "missingOffset"].includes(k))) throw Error("page query invalid");
          const number = (key: string) => { const value = url.searchParams.get(key) ?? "0"; if (!/^(0|[1-9][0-9]{0,5})$/.test(value)) throw Error("page offset invalid"); return Number(value); };
          json(res, 200, await service.conversations(number("offset"), number("missingOffset")));
        } else { json(res, 405, { error: "Method not allowed" }); }
        return true;
      }
      if (req.method !== "POST" || ![prefix + "/preview", prefix + "/apply"].includes(url.pathname)) { json(res, 405, { error: "Method not allowed" }); return true; }
      let sameOrigin = false;
      try { const origin = new URL(String(req.headers.origin)); sameOrigin = ["http:", "https:"].includes(origin.protocol) && origin.host === req.headers.host; } catch {}
      if (!sameOrigin) { json(res, 403, { error: "このワークスペースの画面から操作してください。" }); return true; }
      if (url.searchParams.size || !req.headers["content-type"]?.startsWith("application/json")) throw Error("origin input invalid");
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 4000) throw Error("origin input capacity"); chunks.push(Buffer.from(chunk)); }
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("origin input invalid");
      if (url.pathname.endsWith("/preview")) {
        if (Object.keys(input).length) throw Error("origin registration is server owned");
        json(res, 200, await service.preview());
      } else {
        if (Object.keys(input).sort().join() !== "confirmed,decision" || input.confirmed !== true) throw Error("origin confirmation required");
        json(res, 200, await service.apply(checkedArchiveOriginDecision(input.decision)));
      }
    } catch {
      json(res, 409, { error: "復元履歴と新しい設定を照合できません。保存済みの確認IDを保持し、設定と復元元を確認してください。" });
    }
    return true;
  };
}
