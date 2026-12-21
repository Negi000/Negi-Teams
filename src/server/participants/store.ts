import { Chat, chatSchema } from "./chat.ts";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, openSync, closeSync } from "node:fs";
import { dirname } from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { grant, request, type Grant, type Opinion } from "./protocol.ts";

const digest = (key: string) => createHash("sha256").update(key).digest("hex");
const lease = 90_000;
export class Fault extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
type Member = Grant & {
  epoch: string;
  state: "invited" | "active" | "away" | "declined";
  cursor: number;
  offered: number;
  revoked: number;
  seen: number;
};
const schema = `
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=2000;
CREATE TABLE IF NOT EXISTS members(
  project TEXT, agent TEXT, epoch TEXT UNIQUE, secret TEXT UNIQUE, access TEXT, capabilities TEXT,
  expiresAt INTEGER, state TEXT, revoked INTEGER DEFAULT 0, seen INTEGER DEFAULT 0,
  cursor INTEGER DEFAULT 0, offered INTEGER DEFAULT 0, PRIMARY KEY(project,agent)
);
CREATE TABLE IF NOT EXISTS chatJoins(epoch TEXT PRIMARY KEY, boundary INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chatMessages(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, channel TEXT NOT NULL,
  actor TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chatHistory ON chatMessages(project,channel,seq);
CREATE TABLE IF NOT EXISTS opinions(project TEXT, seq INTEGER, body TEXT, PRIMARY KEY(project,seq));
CREATE TABLE IF NOT EXISTS receipts(epoch TEXT, requestId TEXT, fingerprint TEXT, result TEXT, PRIMARY KEY(epoch,requestId));
`;
export class Participants {
  private db: DatabaseSync;
  private clock: () => number;
  private chat: Chat;
  constructor(path: string, clock = Date.now) {
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      closeSync(openSync(path, "a", 0o600));
    }
    this.clock = clock;
    this.db = new DatabaseSync(path);
    this.db.exec(schema + chatSchema);
    this.chat = new Chat(this.db);
    // Pre-chat grants have no known join boundary. Never backfill historical messages.
    this.db.exec(`INSERT OR IGNORE INTO chatJoins
      SELECT epoch,(SELECT COALESCE(MAX(seq),0) FROM chatMessages)
      FROM members WHERE state IN ('active','away') AND revoked=0`);
  }
  close() {
    this.db.close();
  }
  private atomic<T>(operation: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = operation();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  // Operator only. Replacing an expired/revoked membership starts a new epoch.
  invite(input: Grant) {
    const g = grant.parse(input);
    return this.atomic(() => {
      const now = this.clock();
      if (g.expiresAt <= now) throw new Fault(400, "invalid_expiry");
      const prev = this.db
        .prepare("SELECT * FROM members WHERE project=? AND agent=?")
        .get(g.project, g.agent);
      if (prev && !prev.revoked && Number(prev.expiresAt) > now && prev.state !== "declined")
        throw new Fault(409, "already_invited");
      const token = randomBytes(32).toString("base64url");
      this.db
        .prepare(
          "INSERT OR REPLACE INTO members(project,agent,epoch,secret,access,capabilities,expiresAt,state) VALUES(?,?,?,?,?,?,?,'invited')",
        )
        .run(
          g.project,
          g.agent,
          randomUUID(),
          digest(token),
          g.access,
          JSON.stringify(g.capabilities),
          g.expiresAt,
        );
      return token;
    });
  }
  revoke(project: string, agent: string) {
    return this.db
      .prepare("UPDATE members SET revoked=1 WHERE project=? AND agent=? AND revoked=0")
      .run(project, agent).changes;
  }
  private roster(project: string, now: number) {
    return this.db
      .prepare(
        "SELECT agent,capabilities,access,state,seen FROM members WHERE project=? AND revoked=0 AND expiresAt>? AND state IN ('active','away') ORDER BY agent",
      )
      .all(project, now)
      .map((m) => ({
        agent: m.agent,
        capabilities: JSON.parse(String(m.capabilities)),
        access: m.access,
        presence: m.state === "away" ? "away" : Number(m.seen) + lease <= now ? "offline" : "online",
      }));
  }
  private head(project: string) {
    return Number(
      this.db.prepare("SELECT COALESCE(MAX(seq),0) AS n FROM opinions WHERE project=?").get(project)!.n,
    );
  }
  handle(token: string, input: unknown) {
    const parsed = request.safeParse(input);
    if (!parsed.success) throw new Fault(400, "invalid_v1_request");
    const r = parsed.data;
    return this.atomic(() => {
      const now = this.clock();
      const row = this.db
        .prepare("SELECT * FROM members WHERE secret=? AND revoked=0 AND expiresAt>?")
        .get(digest(token), now);
      if (!row) throw new Fault(401, "invalid_credential");
      if (row.project !== r.project) throw new Fault(403, "forbidden");
      const m = { ...row, capabilities: JSON.parse(String(row.capabilities)) } as Member;
      const base = { version: 1, project: r.project, agent: m.agent, epoch: m.epoch };
      const fingerprint = digest(JSON.stringify(r));
      if ("requestId" in r) {
        const prior = this.db
          .prepare("SELECT * FROM receipts WHERE epoch=? AND requestId=?")
          .get(m.epoch, r.requestId);
        if (prior) {
          if (prior.fingerprint !== fingerprint) throw new Fault(409, "request_conflict");
          return JSON.parse(String(prior.result)) as Record<string, unknown>;
        }
      }
      const update = (state: string) =>
        this.db.prepare("UPDATE members SET state=?,seen=? WHERE epoch=?").run(state, now, m.epoch);
      const response: Record<string, unknown> = { ...base, op: r.op };
      if (r.op === "status") {
        Object.assign(response, {
          access: m.access,
          capabilities: m.capabilities,
          state: m.state,
          expiresAt: m.expiresAt,
          cursor: m.cursor,
        });
      } else if (r.op === "accept" || r.op === "decline") {
        if (m.state !== "invited") throw new Fault(409, "not_invited");
        const state = r.op === "accept" ? "active" : "declined";
        // A new grant never exposes pre-join history.
        const head = this.head(r.project);
        this.db
          .prepare("UPDATE members SET cursor=?,offered=?,state=?,seen=? WHERE epoch=?")
          .run(head, head, state, now, m.epoch);
        if (state === "active") {
          this.db.prepare("INSERT INTO chatJoins SELECT ?,COALESCE(MAX(seq),0) FROM chatMessages").run(m.epoch);
        }
        response.state = state;
      } else {
        if (m.state !== "active" && m.state !== "away") throw new Fault(403, "join_required");
        if (r.op === "resume" || r.op === "away") {
          const state = r.op === "resume" ? "active" : "away";
          update(state);
          response.state = state;
        } else {
          if (m.state !== "active") throw new Fault(409, "resume_required");
          // Coalesce heartbeat writes on small always-on hosts.
          if (now - m.seen >= 15000) update("active");
          switch (r.op) {
            case "members":
              response.members = this.roster(r.project, now);
              break;
            case "react":
              if (m.access !== "speak") throw new Fault(403, "read_only");
              if (!this.chat.react(m, r)) throw new Fault(404, "message_not_found");
              Object.assign(response, { seq: r.seq, channel: r.channel, emoji: r.emoji, active: r.active });
              break;
            case "inbox":
              Object.assign(response, this.chat.inbox(m));
              break;
            case "readChat":
              this.chat.read(m, r);
              break;
            case "muteChat":
              this.chat.mute(m, r.muted);
              response.muted = r.muted;
              break;
            case "post":
            case "history": {
              const root = r.thread && this.chat.root(m, r.channel, r.thread);
              if (r.thread && !root) throw new Fault(404, "thread_not_found");
              if (r.op === "post") {
                if (m.access !== "speak") throw new Fault(403, "read_only");
                Object.assign(response, this.chat.post(m, r, now, root ? String(root.actor) : undefined));
              } else {
                const page = this.chat.history(m, r);
                this.chat.attachReactions(m, root ? [root, ...page.messages] : page.messages);
                Object.assign(response, page, { root });
              }
              break;
            }
            case "opinion": {
              if (m.access !== "speak") throw new Fault(403, "read_only");
              const seq = this.head(r.project) + 1;
              const event: Opinion = {
                version: 1,
                project: r.project,
                seq,
                eventId: randomUUID(),
                actor: m.agent,
                requestId: r.requestId,
                topic: r.topic,
                text: r.text,
                at: now,
                kind: "opinion",
              };
              this.db
                .prepare("INSERT INTO opinions VALUES(?,?,?)")
                .run(r.project, seq, JSON.stringify(event));
              Object.assign(response, { seq, eventId: event.eventId });
              break;
            }
            case "pull": {
              const events = this.db
                .prepare("SELECT body FROM opinions WHERE project=? AND seq>? ORDER BY seq LIMIT 50")
                .all(r.project, m.cursor)
                .map((x) => JSON.parse(String(x.body)) as Opinion);
              const through = events.at(-1)?.seq ?? m.cursor;
              if (through > m.offered)
                this.db.prepare("UPDATE members SET offered=? WHERE epoch=?").run(through, m.epoch);
              Object.assign(response, {
                events,
                through,
                cursor: m.cursor,
                more: through < this.head(r.project),
              });
              break;
            }
            case "ack":
              if (r.through > m.offered || r.through < m.cursor) throw new Fault(409, "invalid_cursor");
              this.db.prepare("UPDATE members SET cursor=? WHERE epoch=?").run(r.through, m.epoch);
              response.cursor = r.through;
              break;
          }
        }
      }
      if ("requestId" in r) {
        response.requestId = r.requestId;
        this.db
          .prepare("INSERT INTO receipts VALUES(?,?,?,?)")
          .run(m.epoch, r.requestId, fingerprint, JSON.stringify(response));
      }
      return response;
    });
  }
}
