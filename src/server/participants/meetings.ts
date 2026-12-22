import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Fault } from "./fault.ts";
import { id, type RequestV1 } from "./protocol.ts";

export const meetingSchema = `
CREATE TABLE IF NOT EXISTS meetings(agendaId TEXT PRIMARY KEY, project TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS guests(agendaId TEXT, epoch TEXT, agent TEXT, answer TEXT, PRIMARY KEY(agendaId,epoch));
CREATE INDEX IF NOT EXISTS guestMeetings ON guests(epoch,agendaId);`;
const setup = z.strictObject({
  agents: z
    .array(id)
    .min(1)
    .max(20)
    .refine((a) => new Set(a).size === a.length),
  seconds: z.number().int().min(10).max(86400),
  turns: z.number().int().min(1).max(100),
  micros: z.number().int().min(0).max(1_000_000_000),
  ownerRequired: z.boolean().default(true),
});
const conclusion = z.strictObject({
  ownerRelay: id.optional(),
  outcome: z.enum(["decision", "hold", "stop"]),
  note: z.string().trim().min(1).max(2000),
});
type Turn = {
  agent: string;
  at: number;
  usageId: string;
  estimate: number;
  actual?: number;
  kind: string;
  text?: string;
};
type Meeting = {
  agendaId: string;
  deadline: number;
  turns: number;
  micros: number;
  ownerRequired: boolean;
  entries: Turn[];
  reason: string;
  note: string;
  closedAt?: number;
  question?: { questionId: string; relay: string };
  ownerReply?: { choice: "accept" | "reject"; comment?: string; at: number; agent: string };
};
type Viewer = { project: string; agent: string; epoch: string };
type Operation = Extract<RequestV1, { op: `meeting${string}` }>;
function totals(m: Meeting) {
  let spent = 0,
    reserved = 0;
  for (const e of m.entries)
    if (e.actual === undefined) reserved += e.estimate;
    else spent += e.actual;
  return { spent, reserved };
}
function close(m: Meeting, now: number, reason: string, note = "") {
  if (!m.reason) Object.assign(m, { reason, note, closedAt: now });
}
function limits(m: Meeting, now: number) {
  if (m.deadline <= now) close(m, m.deadline, "timeout");
  if (m.entries.some((e) => e.kind === "reserved")) return;
  if (m.entries.length >= m.turns) close(m, now, "turn_limit");
  if (m.micros && totals(m).spent >= m.micros) close(m, now, "budget_limit");
}
function record(m: Meeting, entry: Turn, s: { kind: string; text: string }, now: number) {
  const norm = (v: string) =>
    v
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\s\p{Cf}]/gu, "");
  if (!norm(s.text) || m.entries.some((e) => e.text && norm(e.text) === norm(s.text))) {
    entry.kind = "duplicate";
    close(m, now, "duplicate");
  } else Object.assign(entry, { kind: s.kind, text: s.text });
}
// The caller serializes all operations with BEGIN IMMEDIATE, including receipt creation.
export class Meetings {
  private db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
  }
  question(epoch: string) {
    return this.db
      .prepare(
        `SELECT m.agendaId,json_extract(m.body,'$.question.questionId') AS questionId
      FROM guests g JOIN meetings m USING(agendaId)
      WHERE g.epoch=? AND json_extract(m.body,'$.reason')='owner_required'
      AND json_extract(m.body,'$.question.relay')=g.agent
      ORDER BY json_extract(m.body,'$.closedAt'),m.rowid LIMIT 1`,
      )
      .get(epoch);
  }
  invitations(epoch: string, now: number) {
    return this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM guests g JOIN meetings m USING(agendaId)
      WHERE g.epoch=? AND g.answer='invited' AND json_extract(m.body,'$.reason')=''
      AND json_extract(m.body,'$.deadline')>?`,
      )
      .get(epoch, now)!.count;
  }
  checkReservation(project: string, agendaId: string, usageId: string, now: number) {
    const m = this.read(project, agendaId, now);
    if (m.reason || !m.entries.some((e) => e.usageId === usageId && e.kind === "reserved"))
      throw new Fault(409, "inactive_usage");
  }
  private save(m: Meeting) {
    this.db.prepare("UPDATE meetings SET body=? WHERE agendaId=?").run(JSON.stringify(m), m.agendaId);
  }
  private read(project: string, agendaId: string, now: number) {
    const row = this.db
      .prepare("SELECT body FROM meetings WHERE project=? AND agendaId=?")
      .get(project, agendaId);
    if (!row) throw new Fault(404, "meeting_not_found");
    const m = JSON.parse(String(row.body)) as Meeting;
    limits(m, now);
    return m;
  }
  private view(m: Meeting, epoch?: string) {
    const guests = this.db
      .prepare("SELECT agent,answer FROM guests WHERE agendaId=? ORDER BY rowid")
      .all(m.agendaId);
    const agenda = this.db
      .prepare("SELECT revision,goal,later,success FROM agendas WHERE agendaId=?")
      .get(m.agendaId);
    const answer = epoch
      ? this.db.prepare("SELECT answer FROM guests WHERE agendaId=? AND epoch=?").get(m.agendaId, epoch)
          ?.answer
      : undefined;
    return { ...m, ...totals(m), ...agenda, guests, answer };
  }
  manage(project: string, agendaId: string, op: "open" | "show" | "close", input: unknown, now: number) {
    if (op === "open") {
      const { agents, seconds, ...options } = setup.parse(input);
      const agenda = this.db
        .prepare("SELECT state FROM agendas WHERE project=? AND agendaId=?")
        .get(project, agendaId);
      if (!agenda || agenda.state === "cancelled") throw new Fault(409, "unavailable_agenda");
      const meeting: Meeting = {
        ...options,
        agendaId,
        deadline: now + seconds * 1000,
        entries: [],
        reason: "",
        note: "",
      };
      if (
        !this.db
          .prepare("INSERT OR IGNORE INTO meetings VALUES(?,?,?)")
          .run(agendaId, project, JSON.stringify(meeting)).changes
      )
        throw new Fault(409, "already_opened");
      for (const agent of agents) {
        const result = this.db
          .prepare(
            `INSERT INTO guests SELECT ?,epoch,agent,'invited' FROM members
 WHERE project=? AND agent=? AND revoked=0 AND expiresAt>? AND state IN ('active','away') AND access='speak'`,
          )
          .run(agendaId, project, agent, now);
        if (!result.changes) throw new Fault(403, "invalid_guest");
      }
      this.db
        .prepare(
          "UPDATE agendas SET state='started',reason='meeting_started',at=? WHERE agendaId=? AND state='pending'",
        )
        .run(now, agendaId);
    }
    const m = this.read(project, agendaId, now);
    if (op === "close" && !m.reason) {
      const { outcome, note, ownerRelay } = conclusion.parse(input);
      if (outcome === "decision" && m.entries.some((e) => e.kind === "reserved"))
        throw new Fault(409, "pending_usage");
      const noReply = !m.entries.some((e) => e.text);
      close(
        m,
        now,
        outcome === "decision"
          ? noReply
            ? "no_response"
            : m.ownerRequired
              ? "owner_required"
              : "decision"
          : outcome,
        note,
      );
      if (ownerRelay) {
        if (m.reason !== "owner_required") throw new Fault(409, "owner_question_unavailable");
        const relay = this.db
          .prepare(
            `SELECT 1 FROM guests g JOIN members v USING(epoch)
          WHERE g.agendaId=? AND g.agent=? AND v.revoked=0 AND v.expiresAt>? AND v.access='speak'`,
          )
          .get(agendaId, ownerRelay, now);
        if (!relay) throw new Fault(403, "invalid_owner_relay");
        m.question = { questionId: randomUUID(), relay: ownerRelay };
      }
    }
    this.save(m);
    return this.view(m);
  }
  handle(v: Viewer, r: Operation, now: number): Record<string, unknown> {
    if (r.op === "meetingList") {
      const meetings = this.db
        .prepare(
          `SELECT m.rowid AS cursor,m.agendaId,g.answer,a.goal,m.body
 FROM guests g JOIN meetings m USING(agendaId) JOIN agendas a USING(agendaId)
 WHERE g.epoch=? AND m.project=? AND m.rowid<? ORDER BY m.rowid DESC LIMIT 20`,
        )
        .all(v.epoch, v.project, r.before ?? Number.MAX_SAFE_INTEGER)
        .map(({ body, ...row }) => {
          const m = JSON.parse(String(body)) as Meeting;
          limits(m, now);
          return { ...row, deadline: m.deadline, reason: m.reason };
        });
      return { meetings };
    }
    const guest = this.db
      .prepare("SELECT answer FROM guests WHERE epoch=? AND agendaId=?")
      .get(v.epoch, r.agendaId);
    if (!guest) throw new Fault(404, "meeting_not_found");
    const m = this.read(v.project, r.agendaId, now);
    let usageId: string | undefined;
    if (r.op === "meetingMinutes") {
      // A receipt belongs to the submitting grant, never to the shared minutes.
      const own = this.db
        .prepare("SELECT submissionId FROM agendas WHERE project=? AND epoch=? AND agendaId=?")
        .get(v.project, v.epoch, r.agendaId);
      return { meeting: this.view(m, v.epoch), ownSubmissionId: own?.submissionId ?? null };
    }
    if (r.op === "meetingOwnerReply") {
      if (!m.question || m.question.relay !== v.agent) throw new Fault(403, "owner_relay_required");
      if (m.reason !== "owner_required" || r.questionId !== m.question.questionId)
        throw new Fault(409, "inactive_question");
      m.ownerReply = { choice: r.choice, comment: r.comment, at: now, agent: v.agent };
      m.reason = r.choice === "accept" ? "decision" : "owner_rejected";
      this.save(m);
      return { agendaId: r.agendaId, questionId: r.questionId, reason: m.reason };
    }
    if (r.op === "meetingSettle") {
      const e = m.entries.find((e) => e.agent === v.agent && e.usageId === r.usageId);
      if (!e || e.kind !== "reserved") throw new Fault(409, "invalid_usage");
      e.kind = "silent";
      if (r.actual === null) {
        e.kind = "unknown";
        close(m, now, "unknown_cost");
      } else {
        e.actual = r.actual;
        if (r.actual > e.estimate) {
          e.kind = "overrun";
          close(m, now, "overrun");
        } else if (!m.reason && r.statement) record(m, e, r.statement, now);
      }
    } else if (m.reason) throw new Fault(409, "meeting_closed");
    else if (r.op === "meetingReply") {
      if (guest.answer !== "invited") throw new Fault(409, "already_answered");
      this.db
        .prepare("UPDATE guests SET answer=? WHERE epoch=? AND agendaId=?")
        .run(r.answer, v.epoch, r.agendaId);
      if (!this.db.prepare("SELECT 1 FROM guests WHERE agendaId=? AND answer!='declined'").get(r.agendaId))
        close(m, now, "all_declined");
    } else {
      if (guest.answer !== "joined") throw new Fault(403, "meeting_join_required");
      if (m.entries.length >= m.turns) throw new Fault(409, "turn_limit");
      const { spent, reserved } = totals(m);
      if (r.op === "meetingReserve" && r.estimate === null) close(m, now, "unknown_estimate");
      else {
        const estimate = r.op === "meetingReserve" ? r.estimate! : 0;
        if (estimate > m.micros - spent - reserved || (m.micros && spent + reserved >= m.micros))
          throw new Fault(409, "meeting_budget");
        const entry: Turn = { agent: v.agent, at: now, usageId: randomUUID(), estimate, kind: "reserved" };
        m.entries.push(entry);
        if (r.op === "meetingSpeak") {
          entry.actual = 0;
          record(m, entry, r, now);
        } else usageId = entry.usageId;
      }
    }
    limits(m, now);
    this.save(m);
    return { agendaId: m.agendaId, reason: m.reason, deadline: m.deadline, ...(usageId ? { usageId } : {}) };
  }
}
