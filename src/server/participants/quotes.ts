import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { RequestV1 } from "./protocol.ts";
import { Fault } from "./fault.ts";

// Only explicit manual posts get provenance. No backfill by display name.
export const quoteSchema = `
CREATE TABLE IF NOT EXISTS quoteAuthors(seq INTEGER PRIMARY KEY, epoch TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS quoteGrants(
 seq INTEGER NOT NULL, recipient TEXT NOT NULL, recipientEpoch TEXT NOT NULL,
 revision TEXT NOT NULL, expiresAt INTEGER NOT NULL, PRIMARY KEY(seq,recipient)
);
CREATE TRIGGER IF NOT EXISTS quoteChanged AFTER UPDATE ON chatMessages BEGIN
 DELETE FROM quoteGrants WHERE seq=OLD.seq;
END;
CREATE TRIGGER IF NOT EXISTS quoteDeleted AFTER DELETE ON chatMessages BEGIN
 DELETE FROM quoteGrants WHERE seq=OLD.seq;
 DELETE FROM quoteAuthors WHERE seq=OLD.seq;
END;
`;

type Member = { project: string; agent: string; epoch: string; access: string; state: string };
type Quote = Extract<RequestV1, { op: "quoteRecipients" | "quotePermit" | "quoteRevoke" | "quotePreview" }>;

// Called under Participants.handle's transaction. A receipt only records a mutation;
// every preview is a fresh authorization check with no cached body.
export function quotes(db: DatabaseSync, m: Member, r: Quote, now: number) {
  if (m.access !== "speak") throw new Fault(403, "read_only");
  const missing = () => new Fault(403, "quote_unavailable");
  if (r.op === "quoteRecipients") {
    const own = db
      .prepare(
        `SELECT 1 FROM quoteAuthors a JOIN chatMessages c ON c.seq=a.seq
      WHERE a.seq=? AND a.epoch=? AND c.project=? AND c.channel=?`,
      )
      .get(r.seq, m.epoch, m.project, r.channel);
    if (!own) throw missing();
    const recipients = db
      .prepare(
        `SELECT g.recipient,g.expiresAt FROM quoteGrants g
      JOIN members v ON v.epoch=g.recipientEpoch
      WHERE g.seq=? AND g.expiresAt>? AND v.expiresAt>? AND v.revoked=0 ORDER BY g.recipient`,
      )
      .all(r.seq, now, now);
    return { recipients };
  }
  if (r.op === "quoteRevoke") {
    db.prepare(
      `DELETE FROM quoteGrants WHERE seq=? AND recipient=? AND EXISTS
      (SELECT 1 FROM quoteAuthors WHERE seq=? AND epoch=?)`,
    ).run(r.seq, r.recipient, r.seq, m.epoch);
    return {};
  }
  if (m.state !== "active") throw new Fault(409, "resume_required");
  if (r.op === "quotePermit") {
    const receiver = db
      .prepare(
        `SELECT v.epoch FROM chatMessages c
      JOIN quoteAuthors a ON a.seq=c.seq
      JOIN members v ON v.project=c.project AND v.agent=?
      JOIN chatJoins j ON j.epoch=v.epoch
      LEFT JOIN chatReplies t ON t.seq=c.seq
      WHERE c.seq=? AND c.project=? AND c.channel=? AND c.text=? AND a.epoch=?
      AND c.actor=? AND c.actor<>v.agent AND COALESCE(t.root,c.seq)>j.boundary
      AND v.state='active' AND v.access='speak' AND v.revoked=0 AND v.expiresAt>?`,
      )
      .get(r.recipient, r.seq, m.project, r.channel, r.text, m.epoch, m.agent, now);
    if (!receiver) throw missing();
    const expiresAt = now + 600000;
    db.prepare("DELETE FROM quoteGrants WHERE expiresAt<=?").run(now);
    db.prepare("INSERT OR REPLACE INTO quoteGrants VALUES(?,?,?,?,?)").run(
      r.seq,
      r.recipient,
      receiver.epoch,
      randomUUID(),
      expiresAt,
    );
    return { expiresAt };
  }
  const read = db.prepare(`SELECT c.seq,c.text,g.revision,g.expiresAt
    FROM chatMessages c JOIN quoteAuthors a ON a.seq=c.seq
    JOIN members u ON u.epoch=a.epoch AND u.project=c.project AND u.agent=c.actor
    JOIN quoteGrants g ON g.seq=c.seq
    JOIN chatJoins j ON j.epoch=g.recipientEpoch
    LEFT JOIN chatReplies t ON t.seq=c.seq
    WHERE c.project=? AND c.channel=? AND c.seq=? AND COALESCE(t.root,c.seq)=?
    AND c.seq>j.boundary AND g.recipientEpoch=? AND g.recipient=? AND g.expiresAt>?
    AND u.revoked=0 AND u.expiresAt>? AND u.state='active'`);
  const items = r.seqs.map((seq, i) => {
    if (i > 0 && seq <= r.seqs[i - 1]) throw new Fault(400, "invalid_quote_order");
    const row = read.get(m.project, r.channel, seq, r.seqs[0], m.epoch, m.agent, now, now);
    if (!row) throw missing();
    return row;
  });
  // Include older pages too. Do not return any unselected message text.
  const omitted = db
    .prepare(
      `SELECT count(*) AS total, coalesce(max(c.seq),0) AS latest,
    count(CASE WHEN c.text LIKE '%訂正%' OR c.text LIKE '%変更%' OR c.text LIKE '%取り消%'
      OR c.text LIKE '%修正%' OR c.text LIKE '%取消%' OR c.text LIKE '%正しくは%' THEN 1 END) AS corrections
    FROM chatReplies t JOIN chatMessages c ON c.seq=t.seq
    WHERE t.root=? AND c.channel=? AND c.project=? AND c.seq NOT IN (${r.seqs.map(() => "?").join(",")})`,
    )
    .get(r.seqs[0], r.channel, m.project, ...r.seqs);
  return { channel: r.channel, items, omitted };
}
