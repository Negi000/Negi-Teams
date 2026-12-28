import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthConfig } from "./auth.ts";
import type { Participants } from "./participants/store.ts";
import { createTask3PlanningHttp } from "./orchestration/task3PlanningHttp.ts";

type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;

// Keep the same socket and participant DB throughout startup. Never hand a
// partially constructed execution service to an incoming request.
export function startupIntake(auth: AuthConfig, store: () => Participants | undefined) {
  const saved = createTask3PlanningHttp(null, auth, undefined, undefined, undefined, undefined,
    store, undefined, undefined, { starting: true });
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
        if (url.pathname === "/planning/development" || url.pathname === "/api/planning/development") {
          if (await saved(req, res, url)) return;
        }
      }
      res.writeHead(503, { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" });
      res.end(stopped ? "終了中です。" : "実行環境を準備中です。");
    },
  };
}
