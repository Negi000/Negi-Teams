import { createHash, randomUUID } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseTask3PlanningRequest, task3PlanningProjectId, task3PlanningRequestId, task3PlanningSelectionId,
  type Task3PlanningRequest, type Task3PlanningStatus } from "../../shared/task3Planning.ts";
import { parseTask3MobileProgress } from "../../shared/task3MobileProgress.ts";
import { parseMobileExecutionDetail, parseMobileProcessExit, parseMobileStartupStage } from "./task3MobileProgress.ts";

export type MobileProject = { id: string; title: string; choices: { id: string; label: string }[] };
export const planningPhases = ["received", "starting", "running", "completed", "failed", "interrupted", "not-sent", "needs-reconciliation"] as const;
export type MobileResult = { requestId: string; phase: Task3PlanningStatus["phase"] | "rejected" | "closed-missing"; draftIds: string[] };
export const maxMobileProgressBatch = 4;
const live = "'checking','checking-missing','closing-missing','received','starting','running','needs-reconciliation'";
const APP_ID = 0x4e475131;
const staleMs = 90_000, queueMs = 24 * 60 * 60_000;
type QueueRow = { requestId: string; projectId: string; phase: string; createdAt: number; updatedAt: number; drafts: string };
export type ProgressTarget = { requestId: string; draftId: string; ticket: string };
const projection = "id AS requestId, project AS projectId, phase, created AS createdAt, updated AS updatedAt, drafts";
function view({ drafts, ...row }: QueueRow) { return { ...row, draftIds: JSON.parse(drafts) as string[] }; }
function canonical(path: string) { return process.platform === "win32" ? path.toLowerCase() : path; }
function fail(message: string): never { throw Error(message); }

export function parseMobileProjects(value: unknown): MobileProject[] {
  if (!Array.isArray(value) || value.length > 20) fail("Invalid project projection");
  const ids = new Set<string>();
  return value.map(project => {
    if (!project || typeof project.id !== "string" || !task3PlanningProjectId.test(project.id) || ids.has(project.id) ||
      typeof project.title !== "string" || !project.title.trim() || project.title.length > 240 ||
      !Array.isArray(project.choices) || project.choices.length > 24) fail("Invalid projected project");
    ids.add(project.id);
    const choices = new Set<string>();
    return { id: project.id, title: project.title, choices: project.choices.map((choice: unknown) => {
      const row = choice as { id?: unknown; label?: unknown } | null;
      if (!row || typeof row.id !== "string" || !task3PlanningSelectionId.test(row.id) || choices.has(row.id) ||
        typeof row.label !== "string" || !row.label.trim() || row.label.length > 240) fail("Invalid projected choice");
      choices.add(row.id);
      return { id: row.id, label: row.label };
    }) };
  });
}

/** The relay stores user intent and read-only projections. Core alone admits planning. */
export class MobilePlanningQueue {
  private constructor(private readonly db: DatabaseSync, private readonly now: () => number) {}

  static open(directory: string, now: () => number = Date.now) {
    if (!isAbsolute(directory)) fail("Absolute relay directory required");
    const root = resolve(directory);
    if (!lstatSync(root).isDirectory() || canonical(realpathSync(root)) !== canonical(root)) fail("Canonical relay directory required");
    const file = join(root, "mobile-planning.sqlite");
    for (const path of [file, file + "-journal", file + "-wal", file + "-shm"]) {
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (info && (!info.isFile() || info.nlink !== 1 || canonical(realpathSync(path)) !== canonical(path))) fail("Unsafe relay database");
    }
    const db = new DatabaseSync(file);
    try {
      db.exec("PRAGMA busy_timeout=2000; BEGIN IMMEDIATE");
      const app = db.prepare("PRAGMA application_id").get()!.application_id;
      if (app === 0 && !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()) {
        db.exec(`CREATE TABLE host (slot INTEGER PRIMARY KEY CHECK(slot=1), at INTEGER NOT NULL, ready INTEGER NOT NULL, projects TEXT NOT NULL, authority TEXT);
          CREATE TABLE commands (id TEXT PRIMARY KEY, project TEXT NOT NULL, selection TEXT NOT NULL, input TEXT NOT NULL, digest TEXT NOT NULL,
            phase TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, checked INTEGER NOT NULL DEFAULT 0, drafts TEXT NOT NULL DEFAULT '[]', authority TEXT);
          PRAGMA application_id=${APP_ID}; PRAGMA user_version=2`);
      } else {
        const version = db.prepare("PRAGMA user_version").get()!.user_version;
        if (app !== APP_ID || (version !== 1 && version !== 2)) fail("Unknown relay database");
        if (version === 1) db.exec("ALTER TABLE host ADD COLUMN authority TEXT; ALTER TABLE commands ADD COLUMN authority TEXT; PRAGMA user_version=2");
      }
      // The progress cache is optional and does not change the v2 command schema.
      db.exec(`CREATE TABLE IF NOT EXISTS draft_progress (request TEXT NOT NULL, draft TEXT NOT NULL, ticket TEXT, checked INTEGER NOT NULL,
        observed INTEGER, data TEXT, failed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(request,draft));
        CREATE TABLE IF NOT EXISTS draft_progress_startup (request TEXT NOT NULL, draft TEXT NOT NULL, stage TEXT NOT NULL, PRIMARY KEY(request,draft));
        CREATE TRIGGER IF NOT EXISTS replace_draft_progress_startup AFTER UPDATE OF data ON draft_progress
          BEGIN DELETE FROM draft_progress_startup WHERE request=NEW.request AND draft=NEW.draft; END;
        CREATE TABLE IF NOT EXISTS draft_progress_exit (request TEXT NOT NULL, draft TEXT NOT NULL, PRIMARY KEY(request,draft));
        CREATE TRIGGER IF NOT EXISTS replace_draft_progress_exit AFTER UPDATE OF data ON draft_progress
          BEGIN DELETE FROM draft_progress_exit WHERE request=NEW.request AND draft=NEW.draft; END;
        CREATE TABLE IF NOT EXISTS draft_progress_execution_detail (request TEXT NOT NULL, draft TEXT NOT NULL, elapsed INTEGER,
          start_hold TEXT, PRIMARY KEY(request,draft), CHECK((elapsed IS NULL) <> (start_hold IS NULL)));
        CREATE TRIGGER IF NOT EXISTS replace_draft_progress_execution_detail AFTER UPDATE OF data ON draft_progress
          BEGIN DELETE FROM draft_progress_execution_detail WHERE request=NEW.request AND draft=NEW.draft; END;
        CREATE TABLE IF NOT EXISTS closed_unreceived (id TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS core_probe (slot INTEGER PRIMARY KEY CHECK(slot=1), ticket TEXT, started INTEGER, at INTEGER,
          unavailable INTEGER NOT NULL DEFAULT 0 CHECK(unavailable IN (0,1))); COMMIT`);
      return new MobilePlanningQueue(db, now);
    } catch (error) { db.close(); throw error; }
  }

  private host() {
    const row = this.db.prepare(`SELECT h.at, h.ready, h.projects, h.authority, p.at AS workerAt, p.unavailable
      FROM (SELECT 1 AS slot) source LEFT JOIN host h ON h.slot=source.slot LEFT JOIN core_probe p ON p.slot=source.slot`).get() as
      { at: number | null; ready: number | null; projects: string | null; authority: string | null;
        workerAt: number | null; unavailable: number | null };
    const now = this.now(), age = row.at === null ? Infinity : now - row.at, workerAge = row.workerAt === null ? Infinity : now - row.workerAt;
    return { online: row.unavailable !== 1 && age >= 0 && age < staleMs, lastSeen: row.at,
      coreUnavailable: row.unavailable === 1 && workerAge >= 0 && workerAge < staleMs, lastWorkerSeen: row.workerAt,
      ready: row.ready === 1, authority: row.authority, projects: row.projects === null ? [] : parseMobileProjects(JSON.parse(row.projects)) };
  }

  state() {
    const { online, lastSeen, coreUnavailable, lastWorkerSeen, ready, projects, authority } = this.host();
    const rows = this.db.prepare(`SELECT id AS requestId, project AS projectId, created AS createdAt, updated AS updatedAt, drafts, authority AS receiptAuthority,
      CASE WHEN phase='queued' AND created<=? THEN 'expired' ELSE phase END AS phase
      FROM commands ORDER BY created DESC, id LIMIT 40`).all(this.now() - queueMs) as (QueueRow & { receiptAuthority: string | null })[];
    const latest = this.db.prepare(`SELECT p.draft,p.observed,p.data,p.failed,s.stage AS startupStage,e.draft AS exited,
      x.elapsed AS elapsedSeconds,x.start_hold AS startHold FROM draft_progress p
      LEFT JOIN draft_progress_startup s ON s.request=p.request AND s.draft=p.draft
      LEFT JOIN draft_progress_exit e ON e.request=p.request AND e.draft=p.draft
      LEFT JOIN draft_progress_execution_detail x ON x.request=p.request AND x.draft=p.draft WHERE p.request=? AND p.observed IS NOT NULL`);
    const now = this.now();
    const requests = rows.map(({ receiptAuthority, ...row }) => {
      const command = { ...view(row), coreReceiptAvailable: receiptAuthority !== null && receiptAuthority === authority &&
        planningPhases.some(phase => phase === row.phase) };
      if (!command.draftIds.length) return command;
      const draftProgress = (latest.all(row.requestId) as {
        draft: string; observed: number; data: string; failed: number; startupStage: string | null; exited: string | null;
        elapsedSeconds: number | null; startHold: string | null;
      }[])
        .filter(item => command.draftIds.includes(item.draft)).map(item => {
          const base = parseTask3MobileProgress(JSON.parse(item.data));
          const stage = parseMobileStartupStage(item.startupStage ?? undefined, base);
          const exited = parseMobileProcessExit(item.exited === null ? undefined : true, base);
          return { draftId: item.draft, observedAt: item.observed,
            stale: !online || item.failed === 1 || now < item.observed || now - item.observed >= staleMs,
            ...base, ...(stage ? { startupStage: stage } : {}), ...(exited ? { processExitConfirmed: true } : {}),
            ...parseMobileExecutionDetail({ elapsedSeconds: item.elapsedSeconds ?? undefined, startHold: item.startHold ?? undefined }, base) };
        });
      return draftProgress.length ? { ...command, draftProgress } : command;
    });
    return { online, lastSeen, coreUnavailable, lastWorkerSeen, ready: online && ready, projects, requests };
  }

  reserveProgress(): ProgressTarget | null {
    return this.reserveProgressBatch(1)[0] ?? null;
  }

  reserveProgressBatch(limit: 1 | typeof maxMobileProgressBatch = maxMobileProgressBatch): ProgressTarget[] {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const { authority, online } = this.host();
      const targets = authority && online ? this.db.prepare(`WITH candidates AS (
        SELECT c.id AS requestId, d.value AS draftId, coalesce(p.checked,0) AS checked, c.created, min(d.key) AS draftOrder,
          CASE WHEN json_valid(p.data) THEN json_extract(p.data,'$.phase') END AS phase
        FROM (SELECT id,authority,drafts,created FROM commands ORDER BY created DESC,id LIMIT 40) c
        JOIN json_each(c.drafts) d LEFT JOIN draft_progress p ON p.request=c.id AND p.draft=d.value
        WHERE c.authority=? GROUP BY c.id,d.value
      ), active AS (
        SELECT requestId,draftId FROM candidates WHERE phase IN
          ('running','waiting-for-capacity','stopping','reconciling','verifying','applying','restoring')
        ORDER BY checked,created DESC,requestId,draftOrder LIMIT ?
      )
      SELECT requestId,draftId FROM candidates
      ORDER BY (requestId,draftId) NOT IN (SELECT requestId,draftId FROM active),checked,created DESC,requestId,draftOrder LIMIT ?`)
        .all(authority, Math.floor(limit / 2), limit) as Omit<ProgressTarget, "ticket">[] : [];
      const reserve = this.db.prepare(`INSERT INTO draft_progress(request,draft,ticket,checked) VALUES(?,?,?,?)
        ON CONFLICT(request,draft) DO UPDATE SET ticket=excluded.ticket,checked=excluded.checked`);
      const now = this.now(), reserved = targets.map(target => {
        const ticket = randomUUID();
        reserve.run(target.requestId, target.draftId, ticket, now);
        return { ...target, ticket };
      });
      this.db.exec("COMMIT");
      return reserved;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  recordProgress(value: unknown) {
    const row = value as (ProgressTarget & { progress: unknown; startupStage?: unknown; processExitConfirmed?: unknown;
      elapsedSeconds?: unknown; startHold?: unknown }) | null;
    if (!row || ![row.requestId, row.draftId, row.ticket].every(id => typeof id === "string" && task3PlanningRequestId.test(id))) fail("Invalid progress reservation");
    const result = row.progress === null ? null : parseTask3MobileProgress(row.progress);
    const stage = parseMobileStartupStage(row.startupStage, result);
    const exited = parseMobileProcessExit(row.processExitConfirmed, result);
    const { elapsedSeconds, startHold } = parseMobileExecutionDetail(row, result);
    if (!result) {
      this.db.prepare("UPDATE draft_progress SET ticket=NULL,failed=1 WHERE request=? AND draft=? AND ticket=?")
        .run(row.requestId, row.draftId, row.ticket);
      return;
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      // The triggers clear supplemental observations even if a legacy relay
      // replaces this base observation with exactly the same JSON.
      const recorded = this.db.prepare("UPDATE draft_progress SET ticket=NULL,observed=?,data=?,failed=0 WHERE request=? AND draft=? AND ticket=?")
        .run(this.now(), JSON.stringify(result), row.requestId, row.draftId, row.ticket).changes === 1;
      if (recorded && stage) this.db.prepare("INSERT INTO draft_progress_startup(request,draft,stage) VALUES(?,?,?)")
        .run(row.requestId, row.draftId, stage);
      if (recorded && exited) this.db.prepare("INSERT INTO draft_progress_exit(request,draft) VALUES(?,?)").run(row.requestId, row.draftId);
      if (recorded && (elapsedSeconds !== undefined || startHold))
        this.db.prepare("INSERT INTO draft_progress_execution_detail(request,draft,elapsed,start_hold) VALUES(?,?,?,?)")
          .run(row.requestId, row.draftId, elapsedSeconds ?? null, startHold ?? null);
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  // A newly issued ticket supersedes any probe that has yet to report.
  // Only a completed probe changes the displayed connection.
  beginCoreProbe() {
    const ticket = randomUUID();
    this.db.prepare(`INSERT INTO core_probe(slot,ticket,started) VALUES (1,?,?)
      ON CONFLICT(slot) DO UPDATE SET ticket=excluded.ticket,started=excluded.started`).run(ticket, this.now());
    return ticket;
  }

  coreUnavailable(ticket: string) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const now = this.now();
      const recorded = this.db.prepare(`UPDATE core_probe SET ticket=NULL,started=NULL,at=?,unavailable=1
        WHERE slot=1 AND ticket=? AND started<=? AND started>?`).run(now, ticket, now, now - staleMs).changes === 1;
      if (recorded) this.db.exec("UPDATE draft_progress SET ticket=NULL,failed=1 WHERE ticket IS NOT NULL OR failed=0");
      this.db.exec("COMMIT");
      return recorded;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  heartbeat(value: unknown) {
    const row = value as { ready?: unknown; projects?: unknown; authority?: unknown; ticket?: unknown } | null;
    if (typeof row?.ready !== "boolean") fail("Invalid heartbeat");
    const authority = row.authority ?? null;
    if (authority !== null && (typeof authority !== "string" || !task3PlanningSelectionId.test(authority))) fail("Invalid Core authority");
    const projects = parseMobileProjects(row.projects), ticket = row.ticket;
    if (ticket !== undefined && (typeof ticket !== "string" || !task3PlanningRequestId.test(ticket))) fail("Invalid Core probe ticket");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const now = this.now();
      if (ticket !== undefined && !this.db.prepare("SELECT 1 FROM core_probe WHERE slot=1 AND ticket=? AND started<=? AND started>?")
        .get(ticket, now, now - staleMs)) fail("Core probe was superseded or expired");
      const updated = this.db.prepare(`INSERT INTO host(slot,at,ready,projects,authority) VALUES (1,?,?,?,?)
        ON CONFLICT(slot) DO UPDATE SET at=excluded.at,ready=excluded.ready,projects=excluded.projects,authority=excluded.authority
        WHERE host.authority IS NULL OR host.authority=excluded.authority`).run(now, Number(row.ready), JSON.stringify(projects), authority);
      if (updated.changes !== 1) fail("Core authority changed");
      this.db.prepare(`INSERT INTO core_probe(slot,ticket,at,unavailable) VALUES (1,NULL,?,0)
        ON CONFLICT(slot) DO UPDATE SET ticket=NULL,started=NULL,at=excluded.at,unavailable=0`).run(now);
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  enqueue(value: unknown) {
    const input = parseTask3PlanningRequest(value), digest = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const now = this.now();
      this.expire(now);
      const previous = this.db.prepare(`SELECT ${projection}, digest FROM commands WHERE id=?`).get(input.requestId) as (QueueRow & { digest: string }) | undefined;
      if (previous) {
        if (previous.digest !== digest) fail("Request ID belongs to another instruction");
        const { digest: _, ...row } = previous;
        this.db.exec("COMMIT");
        return view(row);
      }
      if (this.db.prepare("SELECT 1 FROM closed_unreceived WHERE id=?").get(input.requestId)) fail("Unreceived request was closed");
      if (!this.host().projects.some(project => project.id === input.projectId && project.choices.some(choice => choice.id === input.selectionId)))
        fail("Planning choice is unavailable");
      if (this.db.prepare(`SELECT 1 FROM commands WHERE project=? AND phase IN ('queued',${live}) LIMIT 1`).get(input.projectId))
        fail("An earlier request for this project is still open");
      if (Number(this.db.prepare("SELECT count(*) AS n FROM commands").get()!.n) >= 1000) fail("Queue retention limit reached");
      const row = this.db.prepare(`INSERT INTO commands(id,project,selection,input,digest,phase,created,updated)
        VALUES (?,?,?,?,?,'queued',?,?) RETURNING ${projection}`).get(input.requestId, input.projectId, input.selectionId, input.text, digest, now, now) as QueueRow;
      this.db.exec("COMMIT");
      return view(row);
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  receipt(id: string) {
    if (!task3PlanningRequestId.test(id)) fail("Invalid request ID");
    const row = this.db.prepare(`SELECT ${projection} FROM commands WHERE id=?`).get(id) as QueueRow | undefined;
    if (row) {
      const expired = row.phase === "queued" && row.createdAt <= this.now() - queueMs;
      return { outcome: "received" as const, receipt: view(expired ? { ...row, phase: "expired" } : row) };
    }
    return { outcome: this.db.prepare("SELECT 1 FROM closed_unreceived WHERE id=?").get(id) ? "closed" as const : "unreceived" as const };
  }

  closeUnreceived(id: string) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const current = this.receipt(id);
      if (current.outcome === "unreceived") {
        if (Number(this.db.prepare("SELECT count(*) AS n FROM closed_unreceived").get()!.n) >= 1000) fail("Closure retention limit reached");
        this.db.prepare("INSERT INTO closed_unreceived(id) VALUES(?)").run(id);
      }
      this.db.exec("COMMIT");
      return current.outcome === "unreceived" ? { outcome: "closed" as const } : current;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  private expire(now: number) {
    this.db.prepare("UPDATE commands SET phase='expired',updated=?,input='' WHERE phase='queued' AND created<=?").run(now, now - queueMs);
  }

  cancel(id: string) {
    if (!task3PlanningRequestId.test(id)) return false;
    const now = this.now();
    return this.db.prepare("UPDATE commands SET phase='cancelled',updated=?,input='' WHERE id=? AND phase='queued' AND created>?")
      .run(now, id, now - queueMs).changes === 1;
  }

  claim(): Task3PlanningRequest | null {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const { online, ready, authority } = this.host(), now = this.now();
      this.expire(now);
      const row = online && ready ? this.db.prepare(`UPDATE commands SET phase='checking',updated=?,checked=?,authority=? WHERE id=(
        SELECT id FROM commands WHERE phase='queued' ORDER BY created,id LIMIT 1) AND phase='queued'
        RETURNING id AS requestId, project AS projectId, selection AS selectionId, input AS text`).get(now, now, authority) : undefined;
      const command = row ? parseTask3PlanningRequest(row) : null;
      this.db.exec("COMMIT");
      return command;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }

  unsettled() {
    const rows = this.db.prepare(`SELECT id AS requestId,project AS projectId,phase FROM commands WHERE phase IN (${live}) ORDER BY checked,id LIMIT 1`).all() as
      { requestId: string; projectId: string; phase: string }[];
    return rows.map(({ requestId, projectId, phase }) => ({ requestId, projectId, closeMissing: phase === "closing-missing" }));
  }

  observed(id: string) { this.db.prepare("UPDATE commands SET checked=? WHERE id=?").run(this.now(), id); }

  noteMissing(id: string, authority: string) {
    if (!task3PlanningSelectionId.test(authority)) return;
    this.db.prepare("UPDATE commands SET phase='checking-missing',updated=? WHERE id=? AND phase='checking' AND authority=?").run(this.now(), id, authority);
  }

  requestClosure(id: string) {
    if (!task3PlanningRequestId.test(id)) return false;
    const changed = this.db.prepare("UPDATE commands SET phase='closing-missing',updated=?,checked=0 WHERE id=? AND phase='checking-missing' AND authority IS NOT NULL")
      .run(this.now(), id).changes === 1;
    return changed || Boolean(this.db.prepare("SELECT 1 FROM commands WHERE id=? AND phase IN ('closing-missing','closed-missing')").get(id));
  }

  result(value: unknown) {
    const row = value as MobileResult | null;
    if (!row || typeof row.requestId !== "string" || !task3PlanningRequestId.test(row.requestId) ||
      (row.phase !== "rejected" && row.phase !== "closed-missing" && !planningPhases.includes(row.phase)) || !Array.isArray(row.draftIds) || row.draftIds.length > 20 ||
      !row.draftIds.every(id => typeof id === "string" && task3PlanningRequestId.test(id))) fail("Invalid Core outcome");
    const final = ["completed", "failed", "interrupted", "not-sent", "rejected", "closed-missing"].includes(row.phase);
    this.db.prepare(`UPDATE commands SET phase=?, drafts=?, updated=?, checked=?, input=CASE WHEN ? THEN '' ELSE input END
      WHERE id=? AND phase IN (${live}) AND (phase NOT IN ('running','starting') OR ?<>'received') AND (phase<>'running' OR ?<>'starting')
      AND (?<>'closed-missing' OR phase='closing-missing') AND (phase<>'closing-missing' OR ?<>'rejected')`)
      .run(row.phase, JSON.stringify(row.draftIds), this.now(), this.now(), Number(final), row.requestId, row.phase, row.phase, row.phase, row.phase);
  }

  close() { this.db.close(); }
}
