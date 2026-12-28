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

test("thread scope, away delivery, overlapping mentions and per-message read state", (t) => {
  const { send, join, db } = fixture(t);
  const a = join("a"), b = join("b"), c = join("c", "read");
  const channel = "ideas";
  const { seq } = send(a, "post", "root", { channel, text: "相談" });
  const reply = { channel, thread: seq, text: "@a @a、@c 確認をお願いします" };
  const late = join("late");
  send(a, "away", "pause");
  const r = send(b, "post", "r", reply);
  assert.deepEqual(send(b, "post", "r", reply), r);
  assert.throws(() => send(a, "inbox"), fault(409));
  send(a, "resume", "back");
  const alerts = (k: string) => send(k, "inbox").alerts as { seq: number; kind: string }[];
  assert.deepEqual(alerts(a).map(x => x.kind), ["mention"]);
  assert.deepEqual(alerts(b), []);
  assert.equal(alerts(c).length, 1);
  assert.deepEqual(send(late, "history", undefined, { channel }).messages, []);
  assert.deepEqual(send(late, "inbox").unread, []);
  assert.throws(() => send(late, "post", "hidden", reply), fault(404));
  assert.throws(() => send(b, "post", "cross", { ...reply, channel: "lounge" }), fault(404));
  assert.throws(() => send(b, "post", "nested", { ...reply, thread: r.seq }), fault(404));
  assert.throws(() => send(b, "history", undefined, { channel, thread: r.seq }), fault(404));
  const thread = send(a, "history", undefined, { channel, thread: seq });
  assert.equal((thread.root as { actor: string }).actor, "a");
  assert.equal((thread.messages as unknown[]).length, 1);
  send(b, "post", "second", { ...reply, text: "続き" });
  assert.deepEqual(alerts(a).map(x => x.kind), ["reply", "mention"]);
  for (let i = 0; i < 2; i++) send(a, "readChat", undefined, { seqs: [r.seq] });
  assert.deepEqual(alerts(a).map(x => x.kind), ["reply"]);
  assert.equal(alerts(c).length, 1);
  send(c, "readChat", undefined, { seqs: [r.seq] });
  assert.deepEqual(alerts(c), []);
  db.revoke("walk", "a");
  assert.throws(() => alerts(a), fault(401));
  assert.deepEqual(alerts(join("a")), []);
});

test("muting preserves unread messages, stops new alerts and respects exact mention IDs", (t) => {
  const { send, join } = fixture(t);
  const a = join("a"), b = join("b.1"), c = join("b");
  const post = (id: string, text: string) => send(a, "post", id, { channel: "general", text });
  post("1", "mail@b @a @b.1さん");
  assert.deepEqual(send(a, "inbox").alerts, []);
  assert.deepEqual(send(c, "inbox").alerts, []);
  assert.equal((send(b, "inbox").alerts as unknown[]).length, 1);
  send(c, "muteChat", undefined, { muted: true });
  post("2", "@b、確認");
  assert.deepEqual(send(c, "inbox").alerts, []);
  assert.equal(send(c, "inbox").muted, true);
  send(c, "muteChat", undefined, { muted: false });
  post("3", "@b @b");
  const state = send(c, "inbox");
  assert.equal((state.alerts as unknown[]).length, 1);
  assert.equal((state.unread as { total: number }[])[0].total, 3);
  assert.throws(() => send(c, "readChat", undefined, { seqs: [0] }), fault(400));
});

test("opening one alert leaves unread siblings and older thread pages intact", (t) => {
  const { send, join } = fixture(t);
  const a = join("reader"), b = join("writer");
  const channel = "lounge";
  const root = send(b, "post", "root", { channel, text: "@reader 話そう" });
  const thread = root.seq;
  const other = send(b, "post", "other", { channel, text: "別の話" });
  for (let i = 1; i <= 51; i++)
    send(b, "post", "r" + i, { channel, text: "@reader " + i, thread });
  const history = (before?: number) =>
    send(a, "history", undefined, { channel, thread, before }) as {
      root: { seq: number; unread: number };
      messages: { seq: number; text: string }[];
      more: boolean;
    };
  const page = history();
  assert.equal(page.root.unread, 1);
  assert.equal(page.more, true);
  assert.equal(page.messages.length, 50);
  const first = history(page.messages[0].seq);
  assert.equal(first.more, false);
  assert.deepEqual(first.messages.map(x => x.text), ["@reader 1"]);
  send(a, "readChat", undefined, { seqs: [thread] });
  assert.equal(history().root.unread, 0);
  send(a, "readChat", undefined, { seqs: page.messages.map(x => x.seq) });
  const state = send(a, "inbox");
  assert.deepEqual((state.alerts as { seq: number }[]).map(x => x.seq), [first.messages[0].seq]);
  assert.equal((state.unread as { total: number }[])[0].total, 2);
  assert.notEqual(other.seq, first.messages[0].seq);
});

test("reactions are scoped, retry-safe and independent of notifications and approval", (t) => {
  const { join, send, db } = fixture(t);
  const a = join("a"), b = join("b"), read = join("reader", "read");
  const channel = "general";
  const { seq } = send(a, "post", "root", { channel, text: "案" });
  const late = join("late");
  const reply = send(b, "post", "reply", { channel, text: "返信", thread: seq });
  const add = { seq, channel, emoji: "💡", active: true };
  const reactions = (key: string) => (send(key, "history", undefined, { channel, thread: seq })
    .root as { reactions: unknown[] }).reactions;
  const before = send(a, "inbox");
  assert.throws(() => send(read, "react", "x", add), fault(403));
  assert.throws(() => send(late, "react", "x", { ...add, seq: reply.seq }), fault(404));
  assert.throws(() => send(b, "react", "x", { ...add, channel: "ideas" }), fault(404));
  assert.throws(() => send(b, "react", "x", { ...add, emoji: "task" }), fault(400));
  send(b, "react", "x", add);
  send(b, "react", "y", add);
  assert.deepEqual(reactions(b), [{ emoji: "💡", total: 1, mine: true }]);
  assert.deepEqual(reactions(read), [{ emoji: "💡", total: 1, mine: false }]);
  send(a, "react", "x", add);
  assert.deepEqual(reactions(b), [{ emoji: "💡", total: 2, mine: true }]);
  send(b, "react", "z", { ...add, active: false });
  send(b, "react", "x", add);
  assert.deepEqual(reactions(b), [{ emoji: "💡", total: 1, mine: false }]);
  assert.deepEqual(send(a, "inbox"), before);
  db.revoke("walk", "b");
  assert.throws(() => send(b, "react", "x", add), fault(401));
});

const limits = {
  channel: "ideas",
  dailyRuns: 8,
  agentRuns: 4,
  dailyMicros: 80,
  runMicros: 10,
  cooldownSeconds: 30,
  threadLimit: 2,
};
function activityFixture(t: TestContext) {
  const f = fixture(t);
  const { db, join, send } = f;
  const human = join("owner");
  const manual = join("navi");
  const issue = (name: string) => {
    let key = "";
    db.grantActivity("walk", name, (value) => (key = value));
    return key;
  };
  const navi = issue("navi");
  join("peer");
  const peer = issue("peer");
  let i = 0;
  const post = (token = human) =>
    send(token, "post", "post" + ++i, { channel: "ideas", text: "root" + i }).seq;
  const reserve = (thread: unknown, key = navi, channel = "ideas") =>
    send(key, "reserveActivity", undefined, { channel, thread }).ticket;
  const finish = (ticket: unknown, text?: string, key = navi, id = "finish" + ++i) =>
    send(key, "finishActivity", id, { ticket, text });
  return { ...f, navi, manual, human, peer, issue, post, reserve, finish };
}

test("automation is opt-in, restricted to new roots and never authorizes ordinary writes", (t) => {
  const { db, join, issue, manual, navi, peer, post, send, reserve, finish } = activityFixture(t);
  join("reader", "read");
  assert.throws(() => issue("reader"), fault(403));
  assert.throws(() => db.enableActivity("walk", { ...limits, runMicros: undefined }));
  const old = post();
  assert.throws(() => reserve(old), /activity_stopped/);
  db.enableActivity("walk", limits);
  assert.throws(() => reserve(old), fault(404));
  assert.throws(() => reserve(post(manual)), /own_post/);
  const root = post();
  assert.throws(() => reserve(root, navi, "lounge"), fault(403));
  assert.throws(() => reserve(root, manual), fault(401));
  assert.throws(() => post(navi), fault(401));
  assert.throws(() => send(navi, "activityFeed", undefined, { project: "else" }), fault(403));
  assert.throws(() => send(navi, "stopActivity"), fault(400));
  assert.equal((send(navi, "activityFeed").messages as unknown[]).length, 1);
  const ticket = reserve(root);
  assert.throws(() => reserve(root), /already_considered/);
  assert.throws(() => finish(ticket, "x", peer), /inactive_ticket/);
  const reply = finish(ticket, "@peer hello", navi, "fixed");
  assert.deepEqual(finish(ticket, "@peer hello", navi, "fixed"), reply);
  assert.throws(() => finish(ticket, "again"), /inactive_ticket/);
  assert.throws(() => reserve(reply.seq, peer), fault(404));
  assert.deepEqual(send(navi, "activityFeed").messages, []);
  const rows = send(manual, "history", undefined, { channel: "ideas", thread: root }).messages as any[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0].automatic, 1);
  assert.equal(finish(reserve(root, peer), " @peer ＨＥＬＬＯ ", peer).state, "duplicate");
});

test("daily caps include silent, timed out and in-flight attempts across configuration changes", (t) => {
  const { db, post, reserve, finish, peer, advance } = activityFixture(t);
  db.enableActivity("walk", { ...limits, agentRuns: 1, dailyMicros: 20 });
  const t1 = reserve(post());
  advance(31000);
  assert.throws(() => reserve(post()), /activity_cooldown/);
  assert.equal(finish(t1).state, "silent");
  assert.throws(() => reserve(post()), /activity_cooldown/);
  advance(31000);
  assert.throws(() => reserve(post()), /activity_budget/);
  const t2 = reserve(post(), peer);
  advance(120000);
  assert.throws(() => finish(t2, "late", peer), /inactive_ticket/);
  db.enableActivity("walk", { ...limits, dailyMicros: 29 });
  assert.throws(() => reserve(post()), /activity_budget/);
  assert.equal(db.activityStatus("walk").micros, 20);
  db.enableActivity("walk", { ...limits, dailyRuns: 2 });
  assert.throws(() => reserve(post()), /activity_budget/);
});
test("stop, away, rotation and revoke invalidate pending replies without silencing manual users", (t) => {
  const { db, navi, manual, peer, issue, post, reserve, finish, advance, send } = activityFixture(t);
  db.enableActivity("walk", { ...limits, threadLimit: 1 });
  const first = post();
  const a = reserve(first);
  assert.throws(() => reserve(first, peer), /thread_limit/);
  db.stopActivity("walk");
  assert.throws(() => finish(a, "late"), /activity_stopped/);
  post(manual);
  db.enableActivity("walk", limits);
  assert.throws(() => finish(a, "late"), /inactive_ticket/);
  advance(30000);
  const b = reserve(post());
  send(manual, "away", "away");
  assert.throws(() => finish(b, "away"), /resume_required/);
  send(manual, "resume", "resume");
  assert.throws(() => finish(b, "late"), /inactive_ticket/);
  advance(30000);
  const c = reserve(post());
  db.stopActivity("walk", "navi");
  assert.throws(() => finish(c, "late", navi), fault(401));
  assert.throws(() => finish(c, "late", issue("navi")), /inactive_ticket/);
  assert.equal(finish(reserve(post(), peer), "ok", peer).state, "posted");
  db.revoke("walk", "peer");
  assert.throws(() => send(peer, "activityFeed"), fault(401));
  assert.equal(db.activityStatus("walk").runs, 4);
});

test("concurrent reservations across roots cannot exceed three consecutive automatic replies", (t) => {
  const { join, issue, db, navi, peer, post, reserve, finish } = activityFixture(t);
  join("third");
  join("fourth");
  db.enableActivity("walk", limits);
  const keys = [navi, peer, issue("third"), issue("fourth")];
  const tickets = keys.map((key) => reserve(post(), key));
  const states = keys.map((key, i) => finish(tickets[i], "idea" + i, key).state);
  assert.deepEqual(states, ["posted", "posted", "posted", "consecutive_limit"]);
  assert.equal(
    db.activityStatus("walk").usage.reduce((n, x) => n + Number(x.replies), 0),
    3,
  );
});
test("UTC rollover expires pending work and opens the next daily allocation", (t) => {
  const { db, post, advance, reserve, finish } = activityFixture(t);
  advance(86400000 - 61000);
  // Refresh membership close to midnight.
  db.revoke("walk", "owner");
  db.revoke("walk", "navi");
  const owner = db.invite({
    project: "walk",
    agent: "owner",
    access: "speak",
    capabilities: [],
    expiresAt: 86400000 * 2,
  });
  const agent = db.invite({
    project: "walk",
    agent: "navi",
    access: "speak",
    capabilities: [],
    expiresAt: 86400000 * 2,
  });
  for (const key of [owner, agent])
    db.handle(key, { project: "walk", version: 1, op: "accept", requestId: "accept" });
  let key = "";
  db.grantActivity("walk", "navi", (token) => (key = token));
  db.enableActivity("walk", { ...limits, dailyRuns: 1 });
  const ticket = reserve(post(owner), key);
  advance(60000);
  assert.throws(() => finish(ticket, "late", key), /inactive_ticket/);
  assert.equal(db.activityStatus("walk").runs, 0);
  assert.ok(reserve(post(owner), key));
});

test("participants can require the approved channel and zero cost before spending a slot", (t) => {
  const { db, post, navi, send } = activityFixture(t);
  db.enableActivity("walk", limits);
  const fields = { channel: "ideas", thread: post(), freeOnly: true };
  assert.throws(() => send(navi, "activityFeed", undefined, { channel: "general" }), /activity_channel/);
  assert.throws(() => send(navi, "reserveActivity", undefined, fields), /activity_paid/);
  assert.equal(db.activityStatus("walk").runs, 0);
  db.enableActivity("walk", { ...limits, runMicros: 0 });
  assert.equal(send(navi, "reserveActivity", undefined, { ...fields, thread: post() }).runMicros, 0);
});

test("an exact inference reservation rejects price changes before charging", (t) => {
  const { db, post, navi, send } = activityFixture(t);
  db.enableActivity("walk", limits);
  const fields = { channel: "ideas", thread: post() };
  for (const expectedMicros of [9, 11])
    assert.throws(() => send(navi, "reserveActivity", undefined, { ...fields, expectedMicros }), /activity_price/);
  assert.equal(db.activityStatus("walk").runs, 0);
  assert.equal(send(navi, "reserveActivity", undefined, { ...fields, expectedMicros: 10 }).runMicros, 10);
  assert.equal(db.activityStatus("walk").micros, 10);
});

test("agenda receipt is immutable, cancellation and start serialize in either order", (t) => {
  const {db,send,join} = fixture(t);
  const key = join("navi");
  const body = {revision:1, goal:"試作",later:"公開",success:"動作"};
  const submit = () => send(key,"submitAgenda","one",body);
  const receipt = submit();
  const ref = {submissionId:"one"};
  const status = () => send(key,"agendaStatus",undefined,ref);
  for (const changed of [{revision:2},{later:"変更"}])
    assert.throws(()=>send(key,"submitAgenda","one",{...body,...changed}),fault(409));
  assert.throws(()=>send(key,"submitAgenda","bad",{...body,plan:4}),fault(400));
  assert.throws(()=>send(join("peer"),"agendaStatus",undefined,ref),fault(404));
  assert.throws(()=>send(join("reader","read"),"agendaStatus",undefined,ref),fault(403));
  assert.throws(()=>send(key,"agendaStatus",undefined,{...ref,project:"other"}),fault(403));
  assert.equal(send(key,"cancelAgenda","cancel",ref).state,"cancelled");
  assert.equal(db.startAgenda("walk",String(receipt.agendaId)).changed,false);
  assert.deepEqual(submit(),receipt);
  assert.equal(status().reason,"withdrawn");
  const second = send(key,"submitAgenda","two",body);
  assert.equal(db.startAgenda("walk",String(second.agendaId)).changed,true);
  assert.equal(send(key,"cancelAgenda","late",{submissionId:"two"}).reason,"meeting_started");
  assert.equal(db.listAgendas("walk").length,2);
  send(key,"away","leave");
  for(const op of [submit,status]) assert.throws(op,fault(403));
  db.revoke("walk","navi");
  for(const op of [submit,status]) assert.throws(op,fault(401));
  assert.throws(()=>send(join("navi"),"agendaStatus",undefined,ref),fault(404));
});

function meetingFixture(t: TestContext, options = {}) {
  const f = fixture(t);
  const a = f.join("muse"),
    b = f.join("dots");
  const agendaId = String(
    f.send(a, "submitAgenda", "proposal", { revision: 1, goal: "試作", later: "公開", success: "動作" })
      .agendaId,
  );
  const admin = (op: "open" | "close" | "show", arg?: object) =>
    f.db.manageMeeting("walk", agendaId, op, arg);
  const optionsBase = { agents: ["muse", "dots"], seconds: 60, turns: 4, micros: 10 };
  assert.throws(() => admin("open", { ...optionsBase, agents: ["muse", "missing"] }), fault(403));
  assert.equal(f.db.listAgendas("walk")[0].state, "pending");
  admin("open", { ...optionsBase, ...options });
  const call = (token: string, op: string, key?: string, fields = {}) =>
    f.send(token, op, key, { agendaId, ...fields });
  const accept = (key: string) => call(key, "meetingReply", "yes", { answer: "joined" });
  return { ...f, a, b, admin, call, accept, agendaId };
}
test("only the originating grant receives the submission ID outside shared minutes", (t) => {
  const { a, b, call, admin, send, join, db } = meetingFixture(t);
  const mine = call(a, "meetingMinutes");
  assert.equal(mine.ownSubmissionId, "proposal");
  assert.equal(call(b, "meetingMinutes").ownSubmissionId, null);
  for (const data of [mine.meeting, call(b, "meetingMinutes"), admin("show"), send(a, "meetingList")])
    assert.doesNotMatch(JSON.stringify(data), /"proposal"/);
  db.revoke("walk", "muse");
  assert.throws(() => call(join("muse"), "meetingMinutes"), fault(404));
});

test("meeting scope, objections, human decision hold and grant replacement", (t) => {
  const { a, b, call, admin, accept, join, db, send } = meetingFixture(t);
  assert.equal((send(a, "meetingList").meetings as unknown[]).length, 1);
  assert.throws(() => call(join("other"), "meetingMinutes"), fault(404));
  assert.throws(() => call(a, "meetingSpeak", "early", { kind: "opinion", text: "案" }), fault(403));
  accept(a);
  accept(b);
  call(a, "meetingSpeak", "one", { kind: "opinion", text: "試す" });
  call(b, "meetingSpeak", "two", { kind: "objection", text: "待ちたい" });
  const result = admin("close", { outcome: "decision", note: "本人に確認" });
  assert.equal(result.reason, "owner_required");
  assert.equal(result.entries[1].kind, "objection");
  assert.equal(admin("close", { outcome: "decision", note: "overwrite" }).note, "本人に確認");
  db.revoke("walk", "dots");
  assert.throws(() => accept(b), fault(401));
  assert.throws(() => call(join("dots"), "meetingMinutes"), fault(404));
});
test("usage scoped, idempotent, charged once and closed at budget", (t) => {
  const { a, b, call, admin, accept } = meetingFixture(t);
  accept(a);
  accept(b);
  const reserve = () => call(a, "meetingReserve", "reserve", { estimate: 10 });
  const { usageId } = reserve();
  assert.deepEqual(reserve().usageId, usageId);
  assert.throws(() => call(b, "meetingReserve", "race", { estimate: 1 }), fault(409));
  const cost = { usageId, actual: 10, statement: { kind: "opinion", text: "案" } };
  assert.throws(() => call(b, "meetingSettle", "stolen", cost), fault(409));
  const settle = () => call(a, "meetingSettle", "done", cost);
  assert.equal(settle().reason, "budget_limit");
  assert.equal(settle().reason, "budget_limit");
  assert.throws(() => call(a, "meetingSettle", "again", cost), fault(409));
  assert.throws(reserve, fault(409));
  assert.equal(admin("show").spent, 10);
  assert.equal(admin("show").entries.length, 1);
});
for (const reason of [
  "turn_limit",
  "timeout",
  "unknown_estimate",
  "duplicate",
  "overrun",
  "unknown_cost",
  "stop",
  "all_declined",
]) {
  test("meeting stops: " + reason, (t) => {
    const { a, call, admin, accept, advance } = meetingFixture(t, {
      agents: ["muse"],
      turns: reason === "turn_limit" ? 1 : 4,
    });
    if (reason === "all_declined") call(a, "meetingReply", "no", { answer: "declined" });
    else {
      accept(a);
      if (reason === "unknown_estimate") call(a, "meetingReserve", "r", { estimate: null });
      else if (reason === "turn_limit" || reason === "duplicate") {
        call(a, "meetingSpeak", "one", { kind: "opinion", text: "Ａ" });
        if (reason === "duplicate") call(a, "meetingSpeak", "two", { kind: "opinion", text: "a" });
      } else {
        const { usageId } = call(a, "meetingReserve", "r", { estimate: 5 });
        if (reason === "timeout") advance(60000);
        if (reason === "stop") admin("close", { outcome: "stop", note: "取消" });
        call(a, "meetingSettle", "done", {
          usageId,
          actual: reason === "unknown_cost" ? null : reason === "overrun" ? 6 : 3,
          statement: { kind: "opinion", text: "遅延" },
        });
        assert.equal(admin("show").entries[0].text, undefined);
      }
    }
    assert.equal(admin("show").reason, reason);
    assert.throws(() => call(a, "meetingSpeak", "late", { kind: "opinion", text: "案" }), fault(409));
  });
}

test("owner relay is scoped to the nominated guest, question and grant", (t) => {
  const { a, b, call, admin, accept, send, agendaId } = meetingFixture(t);
  accept(a);
  call(a, "meetingSpeak", "op", { kind: "opinion", text: "試す" });
  const close = { outcome: "decision", note: "架空の歩数で試す" };
  assert.throws(() => admin("close", { ...close, ownerRelay: "other" }), fault(403));
  const held = admin("close", { ...close, ownerRelay: "dots" });
  const questionId = held.question!.questionId;
  assert.equal(send(a, "status").ownerQuestion, undefined);
  assert.equal((send(b, "status").ownerQuestion as any).agendaId, agendaId);
  const fields = { questionId, choice: "reject", comment: "今回は見送ります" };
  assert.throws(() => call(a, "meetingOwnerReply", "wrong", fields), fault(403));
  assert.throws(() => call(b, "meetingOwnerReply", "stale", { ...fields, questionId: "wrong" }), fault(409));
  const reply = () => call(b, "meetingOwnerReply", "reply", fields);
  assert.equal(reply().reason, "owner_rejected");
  assert.deepEqual(reply(), reply());
  assert.throws(() => call(b, "meetingOwnerReply", "change", { ...fields, choice: "accept" }), fault(409));
  assert.equal(send(b, "status").ownerQuestion, undefined);
  const result = admin("show");
  assert.equal(result.note, close.note);
  assert.equal(result.ownerReply?.comment, fields.comment);
  assert.equal(result.entries.length, 1);
});

test("quote previews require live author grants, ordered thread membership and a joined recipient", (t) => {
  const { send, join, advance } = fixture(t);
  const a = join("author"),
    n = join("navi"),
    other = join("other"),
    reader = join("reader", "read");
  const channel = "ideas",
    text = "発表は金曜日";
  const root = send(a, "post", "root", { channel, text }).seq;
  const reply = send(other, "post", "reply", { channel, text, thread: root }).seq;
  const late = join("late");
  const grant = { channel, text, recipient: "navi", seq: root };
  const preview = (token = n, seqs = [root]) => send(token, "quotePreview", undefined, { channel, seqs });
  assert.throws(() => preview(), fault(403));
  assert.throws(() => send(a, "quotePermit", "late", { ...grant, recipient: "late" }), fault(403));
  assert.throws(() => send(other, "quotePermit", "forged", grant), fault(403));
  assert.throws(() => send(a, "quotePermit", "stale", { ...grant, text: "変更" }), fault(403));
  send(a, "quotePermit", "permit", grant);
  assert.throws(() => preview(other), fault(403));
  assert.throws(() => preview(late), fault(403));
  assert.throws(() => preview(reader), fault(403));
  assert.throws(() => preview(n, [root, reply]), fault(403));
  send(other, "quotePermit", "permit", { ...grant, seq: reply });
  assert.equal(preview(n, [root, reply]).items.length, 2);
  const recipients = () => send(a, "quoteRecipients", undefined, { channel, seq: root }).recipients;
  assert.deepEqual(
    recipients().map((x: { recipient: string }) => x.recipient),
    ["navi"],
  );
  assert.throws(() => send(n, "quoteRecipients", undefined, { channel, seq: root }), fault(403));
  send(other, "post", "update", { channel, text: "訂正です。会場は体育館", thread: root });
  const subset = preview(n, [root, reply]);
  assert.equal(subset.omitted.total, 1);
  assert.equal(subset.omitted.corrections, 1);
  assert(!JSON.stringify(subset).includes("体育館"));
  assert.throws(() => preview(n, [root, root]), fault(400));
  assert.throws(() => preview(n, [reply]), fault(403));
  const previous = preview().items[0].revision;
  send(a, "away", "pause");
  send(a, "quoteRevoke", "stop", { seq: root, recipient: "navi" });
  assert.equal(recipients().length, 0);
  send(a, "resume", "back");
  send(a, "quotePermit", "permit", grant);
  assert.throws(() => preview(), fault(403));
  send(a, "quotePermit", "again", grant);
  assert.notEqual(preview().items[0].revision, previous);
  advance(600000);
  assert.throws(() => preview(), fault(403));
});

test("replacement epochs cannot inherit permission on either side", (t) => {
  const { db, send, join } = fixture(t);
  const n = join("navi"),
    owner = join("author");
  const channel = "general",
    text = "公開メモ";
  const seq = send(owner, "post", "say", { channel, text }).seq;
  const grant = { seq, channel, text, recipient: "navi" };
  send(owner, "quotePermit", "yes", grant);
  const read = (token: string) => send(token, "quotePreview", undefined, { channel, seqs: [seq] });
  assert.equal(read(n).items[0].text, text);
  db.revoke("walk", "navi");
  const fresh = join("navi");
  assert.throws(() => read(fresh), fault(403));
  assert.throws(() => send(owner, "quotePermit", "new", grant), fault(403));
  db.revoke("walk", "author");
  const replacement = join("author");
  assert.throws(() => send(replacement, "quotePermit", "take", grant), fault(403));
});

const formal = {revision:1,confirm:true,operation:"plan",executionBudgetMicros:0,
  goal:"歩数を表示",later:"位置情報",success:"架空データで検証"};
test("formal intake binds the grant and immutable revision, retries read live cancellation and expiry", async (t) => {
  const { db, join, send, advance } = fixture(t);
  const a = join("a"),
    b = join("b"),
    reader = join("reader", "read");
  assert.throws(() => send(reader, "submitDevelopment", "one", formal), fault(403));
  for (const invalid of [
    { confirm: false },
    { executionBudgetMicros: 1 },
    { operation: "execute" },
    { path: "/tmp" },
  ])
    assert.throws(() => send(a, "submitDevelopment", "one", { ...formal, ...invalid }), fault(400));
  const first = send(a, "submitDevelopment", "one", formal);
  const pending=await db.sharedProgress(a,{version:1,project:"walk",op:"developmentStatus",submissionId:"one"},
    {authorityId:async()=>{throw Error("planner offline");},status:async()=>null});
  assert.equal(pending.continuity.taskId,first.taskId);
  assert.deepEqual(send(a, "submitDevelopment", "one", formal), first);
  assert.throws(() => send(a, "submitDevelopment", "one", { ...formal, goal: "other" }), fault(409));
  assert.throws(() => send(b, "cancelDevelopment", "cancel", { submissionId: "one" }), fault(404));
  assert.equal(send(a, "cancelDevelopment", "cancel", { submissionId: "one" }).state, "cancelled");
  assert.equal(send(a, "submitDevelopment", "one", formal).state, "cancelled");
  assert.throws(() => db.claimDevelopment(String(first.taskId), "walk", 1, "host", "choice"), fault(409));
  const second = send(a, "submitDevelopment", "two", formal);
  advance(1_000_000);
  assert.throws(() => db.claimDevelopment(String(second.taskId), "walk", 1, "host", "choice"), fault(409));
  assert.equal(db.listDevelopment()[0].state, "expired");
});

test("only the authenticated host can hand off once, even when the planner response is lost", async (t) => {
  const { createServer } = await import("node:http");
  const { createTask3PlanningHttp } = await import("../src/server/orchestration/task3PlanningHttp.ts");
  const { db, join, send } = fixture(t),
    token = join("navi");
  const { taskId } = send(token, "submitDevelopment", "one", formal);
  const selectionId = "a".repeat(64),
    pin = { taskId, revision: 1, project: "walk", selectionId };
  let reads = 0, count = 0, authorities = 0,
    received = "";
  const handler = createTask3PlanningHttp(
    {
      authorityId: async () => {authorities++;return "host";},
      catalog: async () => ({
        available: true,
        unavailableReason: null,
        projects: [
          {
            id: "walk",
            title: "Walk",
            latestRequestId: null,
            choices: [
              {
                id: selectionId,
                version: 1,
                role: "planner",
                model: "fake",
                effort: "low",
                handoffRequired: false,
              },
            ],
          },
        ],
      }),
      submit: async (input: any) => {
        count++;
        received = input.requestId;
        assert.equal(input.projectId, "walk");
        assert.ok(input.text.includes(formal.goal));
        throw Error("lost");
      },
      status: async (id) => {
        reads++;
        return id === received
          ? {
              requestId: id,
              projectId: "walk",
              phase: "completed",
              executionStarted: false,
              noAutomaticRetry: true,
              text: "private",
              draftIds: [],
            }
          : null;
      },
    },
    { token: "operator" },
    undefined,
    undefined,
    undefined,
    undefined,
    () => db,
  );
  const server = createServer((req, res) => void handler(req, res, new URL(req.url!, "http://localhost")));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port,
    url = origin + "/api/planning/development";
  const headers = {
    origin,
    cookie: "ebi_auth=operator",
    "content-type": "application/json",
    "x-negi-planning-authority": "host",
  };
  const post = (data = {}, extra = {}) =>
    fetch(url, {
      method: "POST",
      headers: { ...headers, ...extra },
      body: JSON.stringify({ ...pin, ...data }),
    });
  assert.equal((await post({}, { cookie: "" })).status, 401);
  assert.equal((await post({}, { origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await post({}, { "x-negi-planning-authority": "other" })).status, 409);
  for (const invalid of [
    { project: "other" },
    { revision: 2 },
    { goal: "override" },
    { selectionId: "b".repeat(64) },
  ])
    assert.equal((await post(invalid)).status, 409);
  assert.equal(count, 0);
  await Promise.all([post(), post()]);
  assert.equal(count, 1);
  assert.equal(db.listDevelopment()[0].planningId, received);
  assert.equal(send(token, "cancelDevelopment", "cancel", { submissionId: "one" }).state, "planning");
  const quickHeaders={...headers,"x-negi-development-view":"list","x-negi-development-page":"latest"};
  const before=authorities;
  assert.equal((await fetch(url,{headers:{...quickHeaders,cookie:""}})).status,401);
  assert.equal((await fetch(url,{headers:{...quickHeaders,"x-negi-development-page":"bad"}})).status,400);
  const saved=await (await fetch(url,{headers:quickHeaders})).json();
  assert.equal(saved.view,"list");
  assert.equal(saved.rows[0].state,"planning");
  assert.doesNotMatch(JSON.stringify(saved),/selectionId|authority|catalog|drafts/);
  assert.equal(authorities,before);
  assert.equal(reads,0);
  const list = async (history:string) => (await fetch(url, { headers: {...headers, "x-negi-development-history":history} })).json();
  assert.deepEqual((await list("summary")).deferred, []);
  assert.equal(reads,1);
  assert.deepEqual((await list("summary")).deferred, [received]);
  assert.deepEqual((await list(crypto.randomUUID())).deferred, [received]);
  assert.equal(reads,1);
  assert.deepEqual((await list(received)).drafts[received], []);
  assert.equal(reads,2);
  assert.equal((await fetch(url, { headers })).status, 200);
  assert.equal(reads,3);
  const status = send(token, "developmentStatus", undefined, { submissionId: "one" });
  assert.equal(status.state, "closed");
  assert.equal(status.phase, "completed");
  assert.doesNotMatch(JSON.stringify(status), /private|planningId|selectionId|goal/);
  assert.equal(count, 1);
});

test("planning lookup is scoped by authority and task; missing records do not trigger retries", async (t) => {
  const { db, join, send } = fixture(t);
  const token = join("navi");
  const task = String(send(token, "submitDevelopment", "one", formal).taskId);
  const pin = db.claimDevelopment(task, "walk", 1, "host", "model");
  assert.equal(await db.refreshDevelopment("other", task, async () => assert.fail()), undefined);
  assert.equal(await db.refreshDevelopment("host", task, async () => null), "missing");
  await assert.rejects(
    db.refreshDevelopment("host", task, async () => ({ ...pin, projectId: "wrong", phase: "completed" })),
    fault(409),
  );
  assert.throws(() => db.claimDevelopment(task, "walk", 1, "host", "model"), fault(409));
  await db.refreshDevelopment("host", task, async () => ({ ...pin, phase: "not-sent" }));
  db.recordDevelopment("host", { ...pin, phase: "running" });
  assert.equal(send(token, "submitDevelopment", "one", formal).phase, "not-sent");
  const next = String(send(token, "submitDevelopment", "two", formal).taskId);
  db.revoke("walk", "navi");
  assert.throws(() => db.claimDevelopment(next, "walk", 1, "host", "model"), fault(409));
  assert.equal(db.listDevelopment()[0].state, "revoked");
});

test("formal start binds the original receipt, isolated policy, signed config and one-use generation", async (t) => {
  const { createServer } = await import("node:http");
  const { randomUUID } = await import("node:crypto");
  const { DevelopmentExecution } = await import("../src/server/orchestration/developmentExecution.ts");
  const { createTask3AuthoringHttp } = await import("../src/server/orchestration/task3AuthoringHttp.ts");
  const { db, join, send } = fixture(t);
  const key = join("navi");
  const task = String(send(key, "submitDevelopment", "formal", formal).taskId);
  const request = db.claimDevelopment(task, "walk", 1, "host", "choice");
  db.recordDevelopment("host", { ...request, phase: "completed" });
  let now = 1000,
    launches = 0;
  const id = randomUUID(),
    other = randomUUID(),
    config = "a".repeat(64);
  const receipt = { projectId: "walk", requestId: request.requestId };
  const planner = {
    authorityId: async () => "host",
    originalRequest: async () => request.text,
    status: async () => ({
      ...receipt,
      phase: "completed" as const,
      draftIds: [id, other],
      text: "private",
      executionStarted: false as const,
      noAutomaticRetry: true as const,
    }),
  };
  const gate = new DevelopmentExecution(
    () => db,
    planner,
    () => now,
  );
  const view = {
    id,
    registered: true,
    phase: "registered",
    planningReceipt: receipt,
    approvalSha256: "b".repeat(64),
    configSha256: config,
    policy: { network: "denied", filesystem: "workspace-write" },
    scope: { allowedPaths: ["docs"] },
    roles: [
      {
        provider: "openai",
        adapter: "codex-app-server / negi-codex-task3.1",
        access: "workspace-write",
        model: "fixture",
      },
    ],
    limits: { timeLimitMinutes: 10 },
  } as unknown as import("../src/server/orchestration/task3Authoring.ts").Task3AuthoringView;
  const missing = new DevelopmentExecution(() => undefined, planner);
  await assert.rejects(missing.preview(view, config));
  await assert.rejects(gate.preview({ ...view, id: randomUUID() }, config));
  await assert.rejects(gate.preview({ ...view, policy: { ...view.policy!, network: "allowed" } }, config));
  await assert.rejects(
    new DevelopmentExecution(() => db, {
      ...planner,
      originalRequest: async () => request.text + "changed",
    }).preview(view, config),
  );
  let canStart = false;
  const execution = {
    async status() { return {id,configSha256:config,canStart}; },
    async start(draft: string, hash: string, consume?: () => void, singleStep=false) {
      assert.equal(singleStep,true);
      assert.equal(hash, config);
      assert.equal(draft, id);
      assert.ok(consume);
      consume();
      launches++;
      return { id, phase: "running" };
    },
  };
  const handler = createTask3AuthoringHttp(
    { status: async () => view } as any,
    { token: "owner" },
    execution as any,
    false,
    false,
    undefined,
    undefined,
    gate,
  );
  const server = createServer((req, res) => void handler(req, res, new URL(req.url!, "http://localhost")));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const post = (op: string, expectedHash = config, cookie = "ebi_auth=owner") =>
    fetch(origin + "/api/task-plans/v3/" + id + "/" + op, {
      method: "POST",
      headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify({ expectedHash }),
    });
  const preview = async () => {
    const response = await post("step-preview");
    assert.equal(response.status, 200);
    const result = (await response.json()) as any;
    assert.equal(result.singleStep,true);
    assert.equal(result.summary.taskId, task);
    assert.equal(result.summary.executionBudgetMicros, 0);
    return result.token;
  };
  assert.equal((await post("start-preview", config, key)).status, 401);
  assert.equal((await post("start")).status, 409);
  assert.equal((await post("start-preview")).status,409);
  canStart = true;
  {
    const pendingStart=await gate.authorize(view,await preview());
    const conflictTask=String(send(key,"submitDevelopment","parallel",formal).taskId);
    const conflictRequest=db.claimDevelopment(conflictTask,"walk",1,"host","second");
    db.recordDevelopment("host",{...conflictRequest,phase:"completed"});
    const pin={taskId:conflictTask,planningId:conflictRequest.requestId,project:"walk",authority:"host",
      revision:1,draftId:other,config,approval:"b".repeat(64),generation:0};
    db.consumeExecution(pin);
    const scope={pin:{...pin,generation:1},repositoryId:"repo",baseSha:"a".repeat(40),epoch:1,
      target:{host:"pi",agent:"codex"},allowedPaths:["DOCS/sub"]};
    db.transferExecution(scope,{host:"win",agent:"codex"},"c".repeat(64),"d".repeat(64),"offer");
    assert.throws(()=>pendingStart.consume!(),/scope occupied/);
    assert.equal(db.executionSource(request.requestId)?.generation,0);
    const held=await post("step-preview");
    assert.equal(held.status,409);
    assert.deepEqual((await held.json()).conflict,{path:"docs",taskId:conflictTask,host:"win",phase:"ready"});
    assert.equal(launches,0);
    assert.ok((await gate.preview({...view,scope:{...view.scope,allowedPaths:["src"]}},config)).formal);
    db.decideTransfer({action:"cancel",version:1,taskId:conflictTask,proof:"e".repeat(64)});
  }
  const expired = await preview();
  now += 300000;
  assert.equal((await post("start", expired)).status, 409);
  const first = await preview(),
    second = await preview();
  await assert.rejects(new DevelopmentExecution(()=>db,planner,()=>now).authorize(view,first));
  await assert.rejects(gate.authorize({ ...view, approvalSha256: "f".repeat(64) }, first));
  assert.equal(launches, 0);
  const results = await Promise.all([post("start", first), post("start", second)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [202, 409]);
  assert.equal((await post("start", first)).status, 409);
  assert.equal(launches, 1);
  await assert.rejects(gate.preview({ ...view, id: other }, config));
  const status = async () => ({
    id,
    configSha256: config,
    phase: "running",
    pausing: true,
    stopSha256: "secret",
  });
  const query={version:1,project:"walk",op:"developmentStatus",submissionId:"formal"};
  const read=()=>db.sharedProgress(key,query,planner,status);
  await assert.rejects(db.sharedProgress(key,query,planner),fault(409));
  await assert.rejects(db.sharedProgress(key,{...query,op:"cancelDevelopment"},planner,status),fault(400));
  const observation=await read();
  assert.equal(observation.progress,"pausing");
  assert.equal(observation.continuity.taskId,task);
  assert.equal(observation.continuity.version,1);
  assert.doesNotMatch(JSON.stringify(observation),/secret|approval|config|draftId|planningId/);
  await assert.rejects(db.sharedProgress(key,query,{...planner,authorityId:async()=>"other"},status),fault(409));
  await assert.rejects(db.sharedProgress(key,query,planner,async()=>{
    const newer=await read();
    assert.equal(newer.continuity.version,2);
    return status();
  }),fault(409));
  assert.equal(await db.executionProgress(task, "host", status), "pausing");
  assert.equal(await db.executionProgress(task, "other", status), undefined);
  await assert.rejects(db.executionProgress(task, "host", async () => ({ ...(await status()), id: other })));
  assert.equal((await post("start", await preview())).status, 202);
  const stale=await gate.authorize(view,await preview());
  const pin={taskId:task,revision:1,project:"walk",planningId:request.requestId,authority:"host",
    draftId:id,config,approval:view.approvalSha256!,generation:2};
  const scope={pin,baseSha:"a".repeat(40),repositoryId:"walk",allowedPaths:["docs"],
    epoch:1,target:{host:"win",agent:"claude"}};
  const owner={host:"pi",agent:"codex"},checkpoint="c".repeat(64),proof="e".repeat(64);
  assert.throws(()=>db.transferExecution({...scope,pin:{...pin,generation:1}},owner,checkpoint,proof,"offer"));
  assert.throws(()=>db.transferExecution(scope,owner,checkpoint,proof,"accept"));
  await assert.rejects(db.sharedProgress(key,query,planner,async()=>{
    assert.equal(db.transferExecution(scope,owner,checkpoint,proof,"offer"),"awaiting-receipt");
    return status();
  }),fault(409));
  assert.throws(()=>stale.consume!(),fault(409));
  assert.equal((await post("start-preview")).status,409);
  assert.equal((await read()).progress,"check");
  assert.equal((await read()).handoff,"awaiting-receipt");
  assert.equal(db.transferExecution(scope,owner,checkpoint,proof,"accept"),"transferred");
  assert.equal((await post("start-preview")).status,409);
  assert.equal((await read()).handoff,"transferred");
  assert.equal(launches,2);
  assert.equal(db.executionSource(request.requestId)?.generation, 2);
  await assert.rejects(db.sharedProgress(key,query,{...planner,authorityId:async()=>{
    db.revoke("walk","navi");
    return "host";
  }},status),fault(401));
});

test("official local start creates one shared task only at consumption and fences stale starts",async t=>{
  const {DevelopmentExecution,developmentPrefix}=await import("../src/server/orchestration/developmentExecution.ts");
  const {randomUUID}=await import("node:crypto");
  const {db,join,send}=fixture(t);
  const id=randomUUID(),config="a".repeat(64),receipt="b".repeat(64);
  const planner={authorityId:async()=>"local-planning",status:async()=>{throw Error("legacy status");},
    originalRequest:async()=>{throw Error("legacy request");}};
  let origin={authority:"official",text:"private local request"};
  const gate=new DevelopmentExecution(()=>db,planner,Date.now,async(project,request,digest)=>{
    assert.equal(project,"walk");assert.equal(request,id);assert.equal(digest,receipt);return origin;
  });
  const view={id,phase:"registered",registered:true,configSha256:config,approvalSha256:"c".repeat(64),
    officialReceiptSha256:receipt,planningReceipt:{requestId:id,projectId:"walk"},
    objective:"walk",scope:{allowedPaths:["mood.mjs"],out:["others"]},acceptance:["node verify.mjs"],
    policy:{network:"denied",filesystem:"workspace-write"},roles:[{provider:"openai",adapter:"codex-app-server / test"}]} as unknown as import("../src/server/orchestration/task3Authoring.ts").Task3AuthoringView;
  await assert.rejects(new DevelopmentExecution(()=>db,planner).preview(view,config));
  await assert.rejects(gate.preview({...view,planningReceipt:undefined},config));
  await assert.rejects(gate.preview({...view,officialReceiptSha256:"d".repeat(64)},config));
  const preview=await gate.preview(view,config,true);
  assert.ok(preview.formal && preview.singleStep && preview.summary.shareOnStart);
  const other=await gate.preview(view,config);
  assert.ok(other.formal);
  const one=await gate.authorize(view,preview.token),two=await gate.authorize(view,other.token);
  assert.equal(one.singleStep,true);
  assert.equal(two.singleStep,false);
  assert.equal(db.executionSource(id),undefined);
  one.consume!();
  assert.throws(()=>two.consume!());
  assert.equal(db.listDevelopment().length,1);
  assert.equal(db.executionSource(id)?.generation,1);
  assert.equal(db.executionSource(id)?.config,config);
  assert.ok(!JSON.stringify(db.listDevelopment()).includes("private local request"));
  const resume=await gate.preview(view,config);
  assert.ok(resume.formal && !resume.summary.shareOnStart);
  (await gate.authorize(view,resume.token)).consume!();
  assert.equal(db.executionSource(id)?.generation,2);
  await assert.rejects(gate.preview({...view,objective:"changed"},config));
  origin={authority:"official",text:developmentPrefix+"absent"};
  await assert.rejects(gate.preview(view,config));
  const task=String(send(join("navi"),"submitDevelopment","official",formal).taskId);
  const claimed=db.claimDevelopment(task,"walk",1,"local-planning","choice");
  const participant={...view,id:claimed.requestId,planningReceipt:{projectId:"walk",requestId:claimed.requestId}};
  const formalGate=new DevelopmentExecution(()=>db,planner,Date.now,async()=>origin);
  origin={authority:"other",text:claimed.text};
  await assert.rejects(formalGate.preview(participant,config));
  origin={authority:"local-planning",text:claimed.text+"changed"};
  await assert.rejects(formalGate.preview(participant,config));
  origin={authority:"local-planning",text:claimed.text};
  const review=await formalGate.preview(participant,config);
  assert.ok(review.formal && review.summary.taskId===task);
  (await formalGate.authorize(participant,review.token)).consume!();
  assert.equal(db.executionSource(claimed.requestId)?.agent,"navi");
  assert.equal(db.listDevelopment().length,2);
});

test("development history pages retain live requests, linked plans and the official predecessor", t=>{
  const {db,advance}=fixture(t);
  const create=()=>db.submitLocalDevelopment({version:1,op:"submitDevelopment",project:"walk",requestId:crypto.randomUUID(),...formal}).taskId;
  const live=create(), waiting=create();
  db.claimDevelopment(live,"walk",1,"host","model");
  const completed=Array.from({length:75},()=>{
    const taskId=create(), {requestId}=db.claimDevelopment(taskId,"walk",1,"host","model");
    db.recordDevelopment("host",{requestId,projectId:"walk",phase:"completed"});
    return {taskId,requestId};
  });
  const first=db.developmentPage(false,{});
  assert.equal(first.rows.length,32);
  assert.equal(first.next,completed[45].taskId);
  const selected=db.developmentPage(false,{head:completed[0].requestId,focus:completed[1].taskId});
  assert.equal(selected.rows.length,34);
  assert.equal(selected.next,first.next);
  const extra=create();
  const second=db.developmentPage(false,{before:first.next});
  assert.equal(second.rows.length,33);
  const third=db.developmentPage(false,{before:second.next});
  assert.equal(third.next,undefined);
  assert.deepEqual([first,second,third].flatMap(p=>p.rows.filter(r=>r.state==="closed").map(r=>r.taskId)),
    completed.map(r=>r.taskId).reverse());
  assert.ok(third.rows.some(r=>r.taskId===live));
  assert.ok(third.rows.some(r=>r.taskId===extra));
  advance(86400001);
  db.developmentPage(true,{});
  assert.equal(db.developmentById(waiting)?.state,"pending");
  db.developmentPage(false,{});
  assert.equal(db.developmentById(waiting)?.state,"expired");
  assert.throws(()=>db.claimDevelopment(waiting,"walk",1,"host","model"),fault(409));
});

test("old thread pages use the reply cursor even with unrelated newer messages", t=>{
  const {send,join}=fixture(t), a=join("a"), channel="general";
  const thread=send(a,"post","root",{channel,text:"old"}).seq;
  for(let i=1;i<=51;i++){
    send(a,"post","reply-"+i,{channel,thread,text:String(i)});
    send(a,"post","other-"+i,{channel,text:"other"});
  }
  const latest=send(a,"history",undefined,{channel,thread});
  const rows=latest.messages as {seq:number;text:string}[];
  assert.equal(latest.more,true);
  assert.deepEqual(rows.map(r=>r.text),Array.from({length:50},(_,i)=>String(i+2)));
  const older=send(a,"history",undefined,{channel,thread,before:rows[0].seq});
  assert.equal(older.more,false);
  assert.deepEqual((older.messages as {text:string}[]).map(r=>r.text),["1"]);
});
