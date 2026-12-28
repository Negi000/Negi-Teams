import type { Task3ExecutionHost } from "../orchestration/task3ExecutionHost.ts";
import type { Task3PlanningService } from "../orchestration/task3PlanningService.ts";
import { createServer } from "node:http";
import { join } from "node:path";
import { Participants, Fault } from "./store.ts";

// This socket deliberately has no PTY, control API, WebSocket or static file routes.
type Services = () => {
  starting?: boolean;
  planner?: Pick<Task3PlanningService,"authorityId"|"status">;
  execution?: Pick<Task3ExecutionHost,"status">;
} | null;

export function startParticipants(folder: string, port: number, current?: Services) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid EBI_PARTICIPANTS_PORT");
  const store = new Participants(join(folder, "participants.sqlite"));
  const server = participantServer(store, current);
  server.listen(port, "127.0.0.1", () =>
    console.log("[ebi-team] participants v1 listening on 127.0.0.1:" + port),
  );
  return server;
}

export function participantServer(store: Participants, current: Services = () => ({})) {
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      if (req.url !== "/participants/v1" || req.method !== "POST") throw new Fault(404, "not_found");
      if (req.headers.origin !== undefined) throw new Fault(403, "browser_denied");
      const token = req.headers.authorization?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/)?.[1];
      if (!token) throw new Fault(401, "missing_credential");
      if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json")
        throw new Fault(415, "json_required");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 16384) throw new Fault(413, "body_limit");
        chunks.push(chunk);
      }
      let value: unknown;
      try {
        value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        throw new Fault(400, "invalid_json");
      }
      const services = current();
      if (!services) throw new Fault(503, "unavailable");
      const { planner, execution } = services;
      const status = (value as {op?:unknown}|null)?.op==="developmentStatus";
      if (status && services.starting) throw new Fault(503, "unavailable");
      const result = status
        ? await store.sharedProgress(token,value,planner,execution ? id=>execution.status(id,undefined,false) : undefined)
        : store.handle(token,value);
      res.end(JSON.stringify(result));
    } catch (e) {
      const f = e instanceof Fault ? e : new Fault(503, "unavailable");
      res.writeHead(f.status, { Connection: "close" });
      res.end(JSON.stringify({ version: 1, error: f.message }));
    }
  });
  server.once("close", () => store.close());
  return Object.assign(server, { participantStore: store });
}
