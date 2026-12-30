import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthConfig } from "./auth.ts";
import type { Participants } from "./participants/store.ts";
import { developmentPageOptions, json, localPlanningOperator, planningSession, sendDevelopmentList, sendDevelopmentPage } from "./orchestration/developmentIntake.ts";

type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;

// Keep the same socket and participant DB throughout startup. Never hand a
// partially constructed execution service to an incoming request.
export function startupIntake(auth: AuthConfig, store: () => Participants | undefined,
  board?: () => import("./orchestration/projectProgress.ts").ProjectProgress | undefined) {
  let application: Handler | undefined;
  let stopped = false;
  return {
    get ready() { return !!application && !stopped; },
    get stopped() { return stopped; },
    activate(handler: Handler) {
      if (stopped || application) return false;
      application = handler;
      return true;
    },
    stop() { stopped = true; },
    async serve(req: IncomingMessage, res: ServerResponse, url: URL) {
      if (!stopped && application) return application(req, res, url);
      if (!stopped && req.method === "GET" && !url.search) {
        if (url.pathname === "/") {
          res.writeHead(302, { Location: "/planning/development", "Cache-Control": "no-store" });
          res.end();
          return;
        }
        if (url.pathname === "/planning/development") {
          if (planningSession(req, res, auth, url.pathname)) sendDevelopmentPage(res);
          return;
        }
        if (url.pathname === "/api/planning/development/projects" && board) {
          if (!planningSession(req, res, auth)) return;
          if (!localPlanningOperator(req)) return json(res, 404, {});
          const projects = board();
          if (!projects) return json(res, 503, {});
          const { sendProjectBoard } = await import("./orchestration/projectBoardHttp.ts");
          if (stopped) return json(res, 503, {});
          return sendProjectBoard(req, res, projects);
        }
        if (url.pathname === "/api/planning/development") {
          if (!planningSession(req, res, auth)) return;
          const page = developmentPageOptions(req, "latest");
          if (!page) return json(res, 400, {});
          const receipts = store();
          if (!receipts) return json(res, 503, {});
          const operator = localPlanningOperator(req);
          return sendDevelopmentList(res, receipts, page, {starting:true, operator, board:operator && board?.() ? true : undefined});
        }
      }
      res.writeHead(503, { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" });
      res.end(stopped ? "終了中です。" : "実行環境を準備中です。");
    },
  };
}
