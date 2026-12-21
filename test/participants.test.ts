import { test as nodeTest, type TestContext } from "node:test";
import assert from "node:assert/strict";
const enabled = Number(process.versions.node.split(".")[0]) >= 24;
const test = enabled ? nodeTest : nodeTest.skip;
const { Participants, Fault } = enabled
  ? await import("../src/server/participants/store.ts")
  : ({} as typeof import("../src/server/participants/store.ts"));

function fixture(t: TestContext) {
  let now = 1000;
  const db = new Participants(":memory:", () => now);
  t.after(() => db.close());
  const invite = (agent: string, access: "speak" | "read" = "speak", project = "walk") =>
    db.invite({ project, agent, access, capabilities: ["design"], expiresAt: now + 1_000_000 });
  const send = (token: string, op: string, requestId?: string, other: object = {}) =>
    db.handle(token, { version: 1, project: "walk", op, ...(requestId ? { requestId } : {}), ...other });
  const join = (name: string, access: "read" | "speak" = "speak") => {
    const key = invite(name, access);
    send(key, "accept", "join");
    return key;
  };
  const say = (token: string, key = "one", text = "表情を変えたい") =>
    send(token, "opinion", key, { topic: "face", text });
  return { db, invite, send, join, say, advance: (ms: number) => (now += ms) };
}
const fault = (code: number) => (e: unknown) => e instanceof Fault && e.status === code;
test("invitation is not membership, decline is terminal", (t) => {
  const { send, invite } = fixture(t);
  const k = invite("a");
  assert.equal(send(k, "status").state, "invited");
  assert.throws(() => send(k, "members"), fault(403));
  assert.throws(() => send(k, "pull"), fault(403));
  assert.equal(send(k, "decline", "no").state, "declined");
  assert.throws(() => send(k, "accept", "yes"), fault(409));
  assert.throws(() => send(k, "pull"), fault(403));
});
test("scope, read only, untrusted sender, unsupported operations and versions", (t) => {
  const { send, join, say } = fixture(t);
  const k = join("a", "read");
  assert.throws(() => say(k), fault(403));
  for (const op of ["pull", "members", "status", "opinion"])
    assert.throws(
      () =>
        send(k, op, op === "opinion" ? "x" : undefined, {
          project: "else",
          ...(op === "opinion" ? { topic: "x", text: "test" } : {}),
        }),
      fault(403),
    );
  for (const other of [{ actor: "owner" }, { access: "speak" }, { version: 2 }, { op: "execute" }])
    assert.throws(() => send(k, "status", undefined, other), fault(400));
  assert.throws(() => send(k, "opinion", "bad", { text: "hello", topic: "a", from: "admin" }), fault(400));
  assert.throws(() => send("x", "status"), fault(401));
});
test("retries, replay after a lost acknowledgement, and contiguous pages", (t) => {
  const { join, say, send } = fixture(t);
  const a = join("a"),
    b = join("b");
  const first = say(a);
  assert.deepEqual(say(a), first);
  assert.throws(() => say(a, "one", "changed"), fault(409));
  assert.throws(() => send(b, "ack", "skip", { through: 1 }), fault(409));
  for (let i = 2; i <= 51; i++) say(a, "n" + i);
  const page = send(b, "pull");
  assert.equal(page.through, 50);
  assert.equal(page.more, true);
  assert.deepEqual(send(b, "pull"), page);
  assert.throws(() => send(b, "ack", "ahead", { through: 51 }), fault(409));
  const ack = send(b, "ack", "ok", { through: 50 });
  assert.deepEqual(ack, send(b, "ack", "ok", { through: 50 }));
  assert.equal((send(b, "pull").events as unknown[]).length, 1);
  assert.equal(send(a, "pull").cursor, 0);
});
test("away, stale connection, expiry and revocation apply even to stored receipts", (t) => {
  const { db, join, say, send, advance } = fixture(t);
  const a = join("a"),
    b = join("b");
  send(a, "away", "pause");
  assert.throws(() => say(a), fault(409));
  say(b);
  send(a, "resume", "back");
  assert.equal(send(a, "pull").through, 1);
  advance(91000);
  assert.equal((send(b, "members").members as any[])[0].presence, "offline");
  db.revoke("walk", "b");
  assert.throws(() => say(b), fault(401));
  advance(1_000_000);
  assert.throws(() => send(a, "pull"), fault(401));
});
test("re-invitation resets history and request scope, not other projects", (t) => {
  const { db, join, invite, send, say } = fixture(t);
  const a = join("a");
  const b = join("b");
  const other = invite("a", "read", "other");
  assert.throws(() => invite("a"), fault(409));
  say(a);
  db.revoke("walk", "a");
  say(b);
  const next = join("a");
  assert.equal(send(next, "pull").through, 2);
  assert.deepEqual(send(next, "pull").events, []);
  assert.equal(say(next).seq, 3);
  assert.throws(() => send(a, "pull"), fault(401));
  send(other, "accept", "join", { project: "other" });
  assert.deepEqual(send(other, "pull", undefined, { project: "other" }).events, []);
});

test("chat is separate from opinions, scoped by project, channel and membership epoch", (t) => {
  const { db, send, join, invite, advance } = fixture(t);
  const a = join("a"), b = invite("b", "read");
  const post = { channel: "ideas", text: "春の案" };
  const history = (key: string, channel = "ideas") =>
    send(key, "history", undefined, { channel }).messages as { actor: string; text: string }[];
  send(a, "post", "first", post);
  assert.throws(() => history(b), fault(403));
  send(b, "accept", "join");
  assert.deepEqual(history(b), []);
  const receipt = send(a, "post", "second", post);
  assert.deepEqual(send(a, "post", "second", post), receipt);
  assert.throws(() => send(a, "post", "second", { ...post, text: "変更" }), fault(409));
  assert.throws(() => send(a, "post", "fake", { ...post, actor: "b" }), fault(400));
  assert.throws(() => send(a, "post", "empty", { ...post, text: " " }), fault(400));
  assert.throws(() => send(b, "post", "no", post), fault(403));
  assert.throws(() => send(b, "history", undefined, { project: "other", channel: "ideas" }), fault(403));
  assert.deepEqual(history(b).map(x => x.actor), ["a"]);
  assert.deepEqual(history(b, "lounge"), []);
  assert.deepEqual(send(b, "pull").events, []);
  send(b, "away", "pause");
  assert.throws(() => history(b), fault(409));
  send(a, "post", "third", post);
  send(b, "resume", "back");
  assert.equal(history(b).length, 2);
  db.revoke("walk", "b");
  assert.throws(() => history(b), fault(401));
  assert.deepEqual(history(join("b")), []);
  advance(1_000_001);
  assert.throws(() => send(a, "post", "second", post), fault(401));
});

test("chat pages preserve chronological order and never cross projects", (t) => {
  const { send, join, invite } = fixture(t);
  const a = join("a"), other = invite("a", "speak", "garden");
  send(other, "accept", "join", { project: "garden" });
  const channel = "general";
  for (let i = 1; i <= 51; i++) send(a, "post", String(i), { channel, text: String(i) });
  const page = send(a, "history", undefined, { channel });
  const rows = page.messages as { seq: number; text: string }[];
  assert.equal(page.more, true);
  assert.equal(rows.length, 50);
  assert.equal(rows[0].text, "2");
  assert.equal(rows[49].text, "51");
  const older = send(a, "history", undefined, { channel, before: rows[0].seq });
  assert.equal(older.more, false);
  assert.equal((older.messages as { text: string }[])[0].text, "1");
  assert.deepEqual(send(other, "history", undefined, { channel, project: "garden" }).messages, []);
});
