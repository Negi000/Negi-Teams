// A Pi without a local Core uses the existing development page in boardOnly mode.
// No participant database, task host, PTY, model connection or remote UI listener.
import {once} from "node:events";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {loadAuthConfig, serveLogin, type AuthConfig} from "./auth.ts";
import {localPlanningOperator} from "./orchestration/developmentIntake.ts";
import {createTask3DevelopmentHttp} from "./orchestration/task3PlanningHttp.ts";
import {openProjectProgress} from "./orchestration/projectProgress.ts";

const page = "/planning/development";
const views = new Set([page, "/api" + page, "/api" + page + "/projects"]);

export async function startProgressViewer(settings: unknown, auth: AuthConfig, port = 8787) {
  if (!auth.token || typeof settings !== "object" || !settings || !("mode" in settings) ||
      settings.mode !== "receive") throw Error("Viewer requires a login and receive settings");
  const board = await openProjectProgress(settings, undefined, () => false);
  const handle = createTask3DevelopmentHttp(auth, {board: () => board});
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Frame-Options", "DENY");
    try {
      if (!localPlanningOperator(req) || req.headers.host !== "127.0.0.1:" + req.socket.localPort) {
        res.writeHead(403).end();
        return;
      }
      const origin = "http://" + req.headers.host;
      const url = new URL(req.url!, origin);
      if (url.origin !== origin) { res.writeHead(403).end(); return; }
      if (url.pathname === "/login" && (req.method === "GET" || req.method === "POST")) {
        if (req.method === "POST" && (req.headers.origin !== origin ||
            !req.headers["content-length"] || Number(req.headers["content-length"]) > 4096)) {
          res.writeHead(403).end();
          return;
        }
        await serveLogin(req, res, url, auth);
        return;
      }
      if (req.method !== "GET") { res.writeHead(405).end(); return; }
      if (req.url === "/") { res.writeHead(302, {Location: page}).end(); return; }
      if (views.has(req.url!) && await handle(req, res, url)) return;
      res.writeHead(404).end();
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
  server.once("close", board.close);
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
}

if (import.meta.main) {
  try {
    const settings = JSON.parse(await readFile(process.env.NEGI_T35_PROGRESS!, "utf8"));
    const port = Number(process.env.EBI_PORT ?? 8787);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error();
    await startProgressViewer(settings, loadAuthConfig(), port);
    console.log("共有プロジェクトの進捗  http://127.0.0.1:" + port + page);
  } catch {
    console.error("進捗画面を開始できません。受信用の NEGI_T35_PROGRESS、EBI_AUTH_TOKEN、ポートの空きを確認してください。");
    process.exitCode = 1;
  }
}
