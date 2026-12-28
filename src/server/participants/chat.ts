import type { DatabaseSync } from "node:sqlite";
import type { RequestV1 } from "./protocol.ts";

export const chatSchema = `
CREATE TABLE IF NOT EXISTS chatReplies(seq INTEGER PRIMARY KEY, root INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS chatThread ON chatReplies(root,seq);
CREATE TABLE IF NOT EXISTS chatPending(
  epoch TEXT, seq INTEGER, kind TEXT, PRIMARY KEY(epoch,seq)
);
CREATE TABLE IF NOT EXISTS chatReactions(
  seq INTEGER NOT NULL, emoji TEXT NOT NULL, epoch TEXT NOT NULL, PRIMARY KEY(seq,emoji,epoch)
);
CREATE TABLE IF NOT EXISTS chatMuted(epoch TEXT PRIMARY KEY);
`;

type Viewer = { project: string; agent: string; epoch: string };
type Request<Op> = Extract<RequestV1, { op: Op }>;

// All operations run inside the authenticated participant transaction.
export class Chat {
  private db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }

  root(viewer: Viewer, channel: string, seq: number) {
    return this.db.prepare(
      `SELECT seq, actor, at, text,
           EXISTS (SELECT 1 FROM chatPending p WHERE p.epoch=? AND p.seq=chatMessages.seq) AS unread
       FROM chatMessages
       WHERE project=? AND channel=? AND seq=? AND seq>(SELECT boundary FROM chatJoins WHERE epoch=?)
       AND NOT EXISTS (SELECT 1 FROM chatReplies WHERE seq=?)`,
    ).get(viewer.epoch, viewer.project, channel, seq, viewer.epoch, seq);
  }

  post(viewer: Viewer, r: Request<"post">, now: number, parent?: string) {
    const result = this.db.prepare(
      "INSERT INTO chatMessages(project,channel,actor,at,text) VALUES(?,?,?,?,?)",
    ).run(viewer.project, r.channel, viewer.agent, now, r.text);
    const seq = Number(result.lastInsertRowid);
    if (r.thread) this.db.prepare("INSERT INTO chatReplies VALUES(?,?)").run(seq, r.thread);

    // Resolve mentions once against the active grant generation, including away readers.
    const mentions = new Set(Array.from(
      r.text.matchAll(/(?:^|[\s、。！？（(])@([a-zA-Z0-9][a-zA-Z0-9_.-]{0,63})(?![a-zA-Z0-9_.-])/gu),
      match => match[1],
    ));
    const recipients = this.db.prepare(
      `SELECT m.agent,m.epoch,u.epoch AS muted FROM members m JOIN chatJoins j ON j.epoch=m.epoch
       LEFT JOIN chatMuted u ON u.epoch=m.epoch
       WHERE m.project=? AND m.agent<>? AND m.state IN ('active','away')
       AND m.revoked=0 AND m.expiresAt>? AND j.boundary<?`,
    ).all(viewer.project, viewer.agent, now, r.thread ?? seq);
    const insert = this.db.prepare("INSERT INTO chatPending VALUES(?,?,?)");
    for (const recipient of recipients) {
      const actor = String(recipient.agent);
      const kind = mentions.has(actor) ? "mention" : actor === parent ? "reply" : null;
      insert.run(recipient.epoch, seq, recipient.muted ? null : kind);
    }
    return { channel: r.channel, seq };
  }

  react(viewer: Viewer, r: Request<"react">) {
    const visible = this.db.prepare(
      `SELECT 1 FROM chatMessages m JOIN chatJoins j ON j.epoch=?
       LEFT JOIN chatReplies t ON t.seq=m.seq
       WHERE m.project=? AND m.channel=? AND m.seq=? AND COALESCE(t.root,m.seq)>j.boundary`,
    ).get(viewer.epoch, viewer.project, r.channel, r.seq);
    if (!visible) return false;
    this.db.prepare(r.active ? "INSERT OR IGNORE INTO chatReactions VALUES(?,?,?)" :
      "DELETE FROM chatReactions WHERE seq=? AND emoji=? AND epoch=?")
      .run(r.seq, r.emoji, viewer.epoch);
    return true;
  }

  // One aggregate query for the page, including its parent. Never expose another grant's epoch.
  attachReactions(viewer: Viewer, rows: Record<string, unknown>[]) {
    if (!rows.length) return;
    const groups = this.db.prepare(
      `SELECT seq,emoji,count(*) AS total,max(epoch=?) AS mine FROM chatReactions
       WHERE seq IN (${rows.map(() => "?").join(",")}) GROUP BY seq,emoji`,
    ).all(viewer.epoch, ...rows.map(row => Number(row.seq)));
    for (const row of rows) {
      row.reactions = groups.filter(g => g.seq === row.seq)
        .map(g => ({ emoji: g.emoji, total: g.total, mine: !!g.mine }));
    }
  }

  history(viewer: Viewer, r: Request<"history">) {
    const rows = this.db.prepare(
      `SELECT m.seq, m.actor, m.at, m.text, t.root AS thread, p.seq IS NOT NULL AS unread,
              EXISTS(SELECT 1 FROM activityRuns a WHERE a.seq=m.seq) AS automatic,
              (SELECT count(*) FROM chatReplies WHERE root=m.seq) AS replies
       FROM ${r.thread == null ? "chatMessages m LEFT JOIN chatReplies t ON t.seq=m.seq"
         : "chatReplies t CROSS JOIN chatMessages m ON m.seq=t.seq"}
       JOIN chatJoins j ON j.epoch=? LEFT JOIN chatPending p ON p.seq=m.seq AND p.epoch=j.epoch
       WHERE m.project=? AND m.channel=? AND m.seq>j.boundary AND COALESCE(t.root,m.seq)>j.boundary
       ${r.thread == null ? "AND m.seq<? ORDER BY m.seq DESC" : "AND t.seq<? AND t.root=? ORDER BY t.seq DESC"} LIMIT 51`,
    ).all(viewer.epoch, viewer.project, r.channel, r.before ?? Number.MAX_SAFE_INTEGER,
      ...(r.thread == null ? [] : [r.thread]));
    return { channel: r.channel, messages: rows.slice(0, 50).reverse(), more: rows.length > 50 };
  }

  inbox({ epoch }: Viewer) {
    const unread = this.db.prepare(
      `SELECT m.channel, count(*) AS total, count(p.kind) AS alerts
       FROM chatPending p JOIN chatMessages m ON m.seq=p.seq WHERE p.epoch=? GROUP BY m.channel`,
    ).all(epoch);
    const alerts = this.db.prepare(
      `SELECT m.seq,m.channel,m.actor,m.at,substr(m.text,1,100) AS preview,t.root AS thread,p.kind
       FROM chatPending p JOIN chatMessages m ON m.seq=p.seq LEFT JOIN chatReplies t ON t.seq=p.seq
       WHERE p.epoch=? AND p.kind IS NOT NULL ORDER BY p.seq DESC LIMIT 50`,
    ).all(epoch);
    const muted = !!this.db.prepare("SELECT 1 FROM chatMuted WHERE epoch=?").get(epoch);
    return { unread, alerts, muted };
  }

  read({ epoch }: Viewer, r: Request<"readChat">) {
    // A partial page must never acknowledge unseen replies or a concurrent arrival.
    const remove = this.db.prepare("DELETE FROM chatPending WHERE epoch=? AND seq=?");
    for (const seq of r.seqs) remove.run(epoch, seq);
  }

  mute({ epoch }: Viewer, muted: boolean) {
    this.db.prepare(muted ? "INSERT OR IGNORE INTO chatMuted VALUES(?)" :
      "DELETE FROM chatMuted WHERE epoch=?").run(epoch);
  }
}
