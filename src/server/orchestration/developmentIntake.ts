import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { isLoopback, parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import type { Participants } from "../participants/store.ts";
import { developmentPage } from "./developmentPage.ts";

// Shared by the startup listener and the full planning API. Keep the runtime
// dependencies limited to authentication, the page and header validation.
export function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(value));
}

export function planningSession(req: IncomingMessage, res: ServerResponse, auth: AuthConfig, returnTo?: string) {
  const cookie = parseCookie(req.headers.cookie, "ebi_auth");
  if (auth.token && cookie && tokenMatches(cookie, auth.token)) return true;
  if (returnTo && req.method === "GET") {
    res.writeHead(302, { Location: "/login?returnTo=" + encodeURIComponent(returnTo), "Cache-Control": "no-store" });
    res.end();
  } else json(res, 401, { error: "ログインしてください。" });
  return false;
}

export function sendDevelopmentPage(res: ServerResponse) {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY" });
  res.end(developmentPage);
}

const uuid = z.string().uuid();
type Page = { before?: string; focus?: string };

// null is an invalid request. Only the legacy management API accepts no page.
export function developmentPageOptions(req: IncomingMessage, defaultPage?: "latest"): Page | null | undefined {
  const cursor = req.headers["x-negi-development-page"] ?? defaultPage;
  const focus = req.headers["x-negi-development-focus"];
  if ((cursor !== undefined && cursor !== "latest" && !uuid.safeParse(cursor).success) ||
      (focus !== undefined && !uuid.safeParse(focus).success)) return null;
  return cursor ? { before: cursor === "latest" ? undefined : String(cursor), focus: focus as string | undefined } : undefined;
}

export function localPlanningOperator(req: IncomingMessage) {
  return isLoopback(req) && /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(req.headers.host??"") &&
      !Object.keys(req.headers).some(h=>h==="forwarded"||h.startsWith("x-forwarded-"));
}

// Read only saved receipts. No execution authorities or action handles.
export function sendDevelopmentList(res: ServerResponse, store: Participants, page: Page,
  { starting, operator, sync, board }: { board?:true|"configuration"|"duplicate"; starting: boolean; operator: boolean;
    sync?: ReturnType<import("./task3Pair.ts").Task3Pair["progressInfo"]> }) {
  try {
    const { rows, next, work } = store.developmentPage(true, { ...page, includeWork: operator });
    const owners = new Map(work?.map(w => [w.project+"/"+w.taskId, w]));
    json(res, 200, { view: "list", board:operator?board:undefined, sync:operator?sync:undefined, ...(starting ? { starting: true } : {}), next,
      ...(operator && !work ? { assignmentsUnavailable:true } : {}),
      rows: rows.map(({selectionId, ...row}) => {
        const w = owners.get(row.project+"/"+row.taskId);
        if (!w || w.revision !== row.revision) return row;
        const {phase, host, agent, epoch} = w;
        return {...row, assignment: {phase, host, agent, epoch}};
      }) });
  } catch { json(res, 503, { error: "依頼一覧を読み取れません。" }); }
}
