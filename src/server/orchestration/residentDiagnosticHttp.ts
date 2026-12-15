import type { IncomingMessage, ServerResponse } from "node:http";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import { inspectResidentDiagnosticRuntimePackage } from "../master/residentDiagnosticRuntimePackage.ts";

type Inspection = Awaited<ReturnType<typeof inspectResidentDiagnosticRuntimePackage>>;
const endpoint = "/api/setup/resident-diagnostic";
const unavailable = "診断用ファイルを照合できません。保存場所と配布ファイルを確認してください。";

/** File diagnostics only. Status never admits a process, account or model turn. */
export function createResidentDiagnosticHttp(auth: AuthConfig,
  inspect: () => Promise<Inspection> = inspectResidentDiagnosticRuntimePackage) {
  let phase: "not_checked" | "checking" | "verified" | "unavailable" = "not_checked";
  let checkedAt: string | null = null;
  const status = () => ({ schema: "negi-resident-diagnostic-view/1", phase, checkedAt,
    packageVerified: phase === "verified", registered: false, executionEnabled: false, modelTurnsEnabled: false,
    runtimeInstalled: false, accountProvenanceVerified: false, defaultNativeLaunchHold: true,
    reason: phase === "unavailable" ? unavailable : null });
  const json = (res: ServerResponse, code: number, value: unknown) => {
    res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    res.end(JSON.stringify(value));
  };
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    if (url.pathname !== endpoint && url.pathname !== endpoint + "/check") return false;
    if (!auth.token) { json(res, 503, { error: "起動状態を確認するには、サーバーのアクセストークン設定が必要です。" }); return true; }
    const cookie = parseCookie(req.headers.cookie, "ebi_auth");
    if (!cookie || !tokenMatches(cookie, auth.token)) { json(res, 401, { error: "ログインして起動状態を確認してください。" }); return true; }
    if (url.searchParams.size) { json(res, 400, { error: "確認の条件は指定できません。" }); return true; }
    if (url.pathname === endpoint && req.method === "GET") { json(res, 200, status()); return true; }
    if (url.pathname !== endpoint + "/check" || req.method !== "POST") { json(res, 405, { error: "この操作は利用できません。" }); return true; }
    let sameOrigin = false;
    try {
      const origin = new URL(String(req.headers.origin));
      sameOrigin = ["http:", "https:"].includes(origin.protocol) && origin.host === req.headers.host &&
        !origin.username && !origin.password && origin.pathname === "/" && !origin.search && !origin.hash;
    } catch { /* An absent or malformed browser origin cannot start a scan. */ }
    if (!sameOrigin) { json(res, 403, { error: "このワークスペースの画面から確認してください。" }); return true; }
    if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
      json(res, 400, { error: "確認要求を読み取れません。" }); return true;
    }
    try {
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of req) {
        size += chunk.length; if (size > 128) throw Error("Input limit"); chunks.push(Buffer.from(chunk));
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length) throw Error("Empty object required");
    } catch { json(res, 400, { error: "確認の条件は指定できません。" }); return true; }
    if (phase === "checking") { json(res, 409, { error: "確認は進行中です。完了後に状態を更新してください。" }); return true; }
    phase = "checking"; checkedAt = null;
    try {
      const result = await inspect();
      phase = result.schema === "negi-resident-diagnostic-package-status/1" && result.packageVerified === true &&
        result.registered === false && result.executionEnabled === false && result.modelTurnsEnabled === false &&
        result.runtimeInstalled === false && result.accountProvenanceVerified === false && result.defaultNativeLaunchHold === true && result.reason === null
        ? "verified" : "unavailable";
    } catch { phase = "unavailable"; }
    checkedAt = new Date().toISOString();
    json(res, 200, status()); return true;
  };
}
