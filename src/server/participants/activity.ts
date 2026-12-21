import { z } from "zod";
import type { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { channel, type RequestV1 } from "./protocol.ts";
import type { Chat } from "./chat.ts";
import { Fault } from "./fault.ts";

export const activitySchema = `
CREATE TABLE IF NOT EXISTS activityPolicy(project TEXT PRIMARY KEY, config TEXT NOT NULL, enabled INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS activityKeys(epoch TEXT PRIMARY KEY, secret TEXT UNIQUE NOT NULL, boundary INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS activityRuns(
 ticket TEXT PRIMARY KEY, project TEXT NOT NULL, agent TEXT NOT NULL, epoch TEXT NOT NULL,
 root INTEGER NOT NULL, channel TEXT NOT NULL, started INTEGER NOT NULL, deadline INTEGER NOT NULL,
 micros INTEGER NOT NULL, state TEXT NOT NULL, seq INTEGER UNIQUE, fingerprint TEXT, finished INTEGER,
 UNIQUE(root,agent)
);
CREATE INDEX IF NOT EXISTS activityUsage ON activityRuns(project,started);
CREATE INDEX IF NOT EXISTS activityAgent ON activityRuns(project,agent,started);
`;
const amount = z.number().int().min(0).max(1_000_000_000);
export const policy = z.strictObject({
  channel,
  dailyRuns: z.number().int().min(1).max(1000),
  agentRuns: z.number().int().min(1).max(1000),
  dailyMicros: amount,
  runMicros: amount,
  cooldownSeconds: z.number().int().min(10).max(86400),
  threadLimit: z.number().int().min(1).max(10),
});
type Viewer = { project: string; agent: string; epoch: string };
const day = 86_400_000;
const midnight = (now: number) => Math.floor(now / day) * day;

// Called only inside Participants.atomic. Charge the entire configured ceiling
// up front, even on silence, lost responses, timeouts and cancellations.
export class Activity {
  private db: DatabaseSync;
  private chat: Chat;
  constructor(db: DatabaseSync, chat: Chat) {
    this.db = db;
    this.chat = chat;
  }

  cancel(project: string, agent?: string) {
    this.db
      .prepare(
        `UPDATE activityRuns SET state='cancelled'
      WHERE project=? AND (? IS NULL OR agent=?) AND state='pending'`,
      )
      .run(project, agent ?? null, agent ?? null);
  }

  status(project: string, now: number) {
    const row = this.db.prepare("SELECT * FROM activityPolicy WHERE project=?").get(project);
    const usage = this.db
      .prepare(
        `SELECT agent,count(*) runs,sum(micros) micros,count(seq) replies,
      sum(state='pending' AND deadline>?) pending FROM activityRuns
      WHERE project=? AND started>=? GROUP BY agent`,
      )
      .all(now, project, midnight(now));
    const agents = this.db
      .prepare(
        `SELECT agent,state FROM members JOIN activityKeys USING(epoch)
      WHERE project=? AND revoked=0 AND expiresAt>?`,
      )
      .all(project, now);
    return {
      enabled: !!row?.enabled,
      config: row && policy.parse(JSON.parse(String(row.config))),
      agents,
      usage,
      runs: usage.reduce((n, u) => n + Number(u.runs), 0),
      micros: usage.reduce((n, u) => n + Number(u.micros), 0),
    };
  }

  config(project: string, scope?: string) {
    const row = this.db
      .prepare("SELECT config FROM activityPolicy WHERE project=? AND enabled=1")
      .get(project);
    if (!row) throw new Fault(409, "activity_stopped");
    const config = policy.parse(JSON.parse(String(row.config)));
    if (scope && scope !== config.channel) throw new Fault(403, "activity_channel");
    return config;
  }

  feed(m: Viewer, scope?: string) {
    const c = this.config(m.project, scope);
    const messages = this.db
      .prepare(
        `SELECT seq,actor,at,text FROM chatMessages m
      WHERE project=? AND channel=? AND actor<>? AND seq>(SELECT boundary FROM activityKeys WHERE epoch=?)
      AND NOT EXISTS (SELECT 1 FROM chatReplies t WHERE t.seq=m.seq)
      AND NOT EXISTS (SELECT 1 FROM activityRuns a WHERE a.root=m.seq AND a.agent=?)
      AND (SELECT count(*) FROM activityRuns a WHERE a.root=m.seq)<?
      ORDER BY seq DESC LIMIT 20`,
      )
      .all(m.project, c.channel, m.agent, m.epoch, m.agent, c.threadLimit);
    return { channel: c.channel, messages };
  }

  // A burst across several roots must also wait for a new manual message.
  private consecutiveLimit(project: string, scope: string) {
    const rows = this.db
      .prepare(
        `SELECT a.ticket FROM chatMessages m LEFT JOIN activityRuns a ON a.seq=m.seq
      WHERE m.project=? AND m.channel=? ORDER BY m.seq DESC LIMIT 3`,
      )
      .all(project, scope);
    return rows.length === 3 && rows.every((row) => !!row.ticket);
  }

  reserve(m: Viewer, r: Extract<RequestV1, { op: "reserveActivity" }>, now: number) {
    const c = this.config(m.project, r.channel);
    if (r.freeOnly && c.runMicros !== 0) throw new Fault(409, "activity_paid");
    if (r.expectedMicros !== undefined && r.expectedMicros !== c.runMicros) throw new Fault(409, "activity_price");
    const root = this.chat.root(m, r.channel, r.thread);
    const key = this.db.prepare("SELECT boundary FROM activityKeys WHERE epoch=?").get(m.epoch)!;
    if (!root || r.thread <= Number(key.boundary)) throw new Fault(404, "thread_not_found");
    if (root.actor === m.agent) throw new Fault(409, "own_post");
    if (this.consecutiveLimit(m.project, r.channel)) throw new Fault(409, "consecutive_limit");
    const thread = this.db.prepare("SELECT agent FROM activityRuns WHERE root=?").all(r.thread);
    if (thread.some((x) => x.agent === m.agent)) throw new Fault(409, "already_considered");
    if (thread.length >= c.threadLimit) throw new Fault(409, "thread_limit");
    const last = this.db
      .prepare(
        `SELECT max(max(started,coalesce(finished,started))) at,
      max(state='pending' AND deadline>?) busy FROM activityRuns WHERE project=? AND agent=? AND started>?`,
      )
      .get(now, m.project, m.agent, now - day - 120000)!;
    if (last.busy || (last.at != null && Number(last.at) + c.cooldownSeconds * 1000 > now))
      throw new Fault(409, "activity_cooldown");
    const used = this.status(m.project, now);
    if (
      used.runs >= c.dailyRuns ||
      used.micros + c.runMicros > c.dailyMicros ||
      Number(used.usage.find((x) => x.agent === m.agent)?.runs ?? 0) >= c.agentRuns
    )
      throw new Fault(409, "activity_budget");
    const ticket = randomUUID();
    const deadline = Math.min(now + 120000, midnight(now) + day);
    this.db
      .prepare(
        `INSERT INTO activityRuns(ticket,project,agent,epoch,root,channel,started,deadline,micros,state)
      VALUES(?,?,?,?,?,?,?,?,?,'pending')`,
      )
      .run(ticket, m.project, m.agent, m.epoch, r.thread, r.channel, now, deadline, c.runMicros);
    return { ticket, deadline, runMicros: c.runMicros };
  }

  finish(m: Viewer, r: Extract<RequestV1, { op: "finishActivity" }>, now: number) {
    this.config(m.project);
    const run = this.db
      .prepare("SELECT * FROM activityRuns WHERE ticket=? AND epoch=? AND state='pending'")
      .get(r.ticket, m.epoch);
    if (!run || Number(run.deadline) <= now || Number(run.started) > now)
      throw new Fault(409, "inactive_ticket");
    const scope = channel.parse(run.channel);
    const thread = Number(run.root);
    const root = this.chat.root(m, scope, thread);
    if (!root) throw new Fault(404, "thread_not_found");
    const hash = (s: string) =>
      createHash("sha256")
        .update(
          s
            .normalize("NFKC")
            .toLowerCase()
            .replace(/[\s\p{Cf}]/gu, ""),
        )
        .digest("hex");
    const fingerprint = r.text && hash(r.text);
    let state = "silent";
    let post;
    if (r.text && fingerprint) {
      const duplicate =
        fingerprint === hash("") ||
        fingerprint === hash(String(root.text)) ||
        this.db
          .prepare("SELECT 1 FROM activityRuns WHERE project=? AND started>=? AND fingerprint=?")
          .get(m.project, now - day, fingerprint);
      if (this.consecutiveLimit(m.project, scope)) state = "consecutive_limit";
      else if (duplicate) state = "duplicate";
      else {
        post = this.chat.post(
          m,
          { ...r, op: "post", channel: scope, thread, text: r.text },
          now,
          String(root.actor),
        );
        state = "posted";
      }
    }
    this.db
      .prepare("UPDATE activityRuns SET state=?,seq=?,fingerprint=?,finished=? WHERE ticket=?")
      .run(state, post?.seq ?? null, fingerprint ?? null, now, r.ticket);
    return { state, ...post };
  }
}
