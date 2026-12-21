// A separate local origin. Never enable browser calls on the agent socket.
import "../src/server/env.ts";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Participants, Fault } from "../src/server/participants/store.ts";

const folder = process.env.EBI_PARTICIPANTS_DIR;
const port = Number(process.env.EBI_SPACE_PORT ?? 8791);
if (!folder || !Number.isInteger(port) || port < 1 || port > 65535)
  throw Error("Set EBI_PARTICIPANTS_DIR and a valid EBI_SPACE_PORT");
const store = new Participants(join(folder, "participants.sqlite"));
const host = "127.0.0.1:" + port;
const assets = new Map();
for (const [path, file, mime] of [
  ["/", "src/space/index.html", "text/html"],
  ["/space.js", "src/space/space.js", "text/javascript"],
  ["/space.css", "src/space/space.css", "text/css"],
  ["/negi.svg", "public/negi-icon.svg", "image/svg+xml"],
]) assets.set(path, { mime, body: readFileSync(new URL("../" + file, import.meta.url)) });

const server = createServer({ requestTimeout: 10000 }, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'");
  res.setHeader("Content-Type", "application/json");
  try {
    if (req.headers.host !== host) throw new Fault(403, "invalid_host");
    const asset = assets.get(req.url);
    if (asset && req.method === "GET") {
      res.setHeader("Content-Type", asset.mime + "; charset=utf-8");
      return res.end(asset.body);
    }
    if (req.url !== "/space" || req.method !== "POST") throw new Fault(404, "not_found");
    if (req.headers.origin !== "http://" + host || req.headers["content-type"] !== "application/json")
      throw new Fault(403, "invalid_origin");
    const token = req.headers.authorization?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/)?.[1];
    if (!token) throw new Fault(401, "missing_credential");
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 16384) throw new Fault(413, "body_limit");
      chunks.push(chunk);
    }
    let data;
    try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw new Fault(400, "invalid_json"); }
    if (!["status", "accept", "resume", "members", "history", "post", "react", "inbox", "readChat", "muteChat", "quotePermit", "quoteRevoke", "quoteRecipients"].includes(data?.op))
      throw new Fault(400, "invalid_operation");
    res.end(JSON.stringify(store.handle(token, data)));
  } catch (error) {
    const fault = error instanceof Fault ? error : new Fault(503, "unavailable");
    res.writeHead(fault.status, { Connection: "close" });
    res.end(JSON.stringify({ error: fault.message }));
  }
});
server.on("close", () => store.close());
// Standalone mode for local conversations without launching the management server or any CLI.
if (process.argv.includes("--with-participants")) {
  const participantPort = Number(process.env.EBI_PARTICIPANTS_PORT ?? 8790);
  if (participantPort === port) throw Error("Set different browser and participant ports");
  const { startParticipants } = await import("../src/server/participants/http.ts");
  const participants = startParticipants(folder, participantPort);
  server.on("close", () => participants.close());
}
server.listen(port, "127.0.0.1", () => console.log("Negi-Teams Space  http://" + host));
