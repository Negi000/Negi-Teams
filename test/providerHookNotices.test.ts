import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { parseProviderHookNotice, ProviderHookHistory, providerHookText } from "../src/server/master/providerHookNotices.ts";
import { CodexAppServerClient, type AppServerClientConnectionHandlers } from "../src/server/master/appServerClient.ts";
const thread = "hook-thread", turn = "hook-turn", secret = "private-path-command-output";
function raw(status = "running", turnId: string | null = turn) {
  return { threadId: thread, turnId, run: { id: `preToolUse:0:E:/owned/${secret}`, eventName: turnId === null ? "sessionStart" : "preToolUse", handlerType: "command", executionMode: "sync", scope: turnId === null ? "thread" : "turn",
    sourcePath: `E:/owned/${secret}`, source: "project", displayOrder: 0, status, statusMessage: secret, startedAt: 1792130000,
    completedAt: status === "running" ? null : 1792130001, durationMs: status === "running" ? null : 20, entries: status === "running" ? [] : [{ kind: "context", text: secret }] } };
}
type Emit = (method: string, params: unknown) => void;
async function fixture(early?: (method: string, emit: Emit) => void, throwObserver = false) {
  let handlers!: AppServerClientConnectionHandlers, sequence = 0;
  const methods: string[] = [], notices: Array<{ method: string; params: unknown }> = [];
  const emit: Emit = (method, params) => handlers.onNotification(method, params);
  const client = CodexAppServerClient.fromConnection(value => {
    handlers = value;
    return { async request(method) {
      methods.push(method); early?.(method, emit);
      if (method === "initialize") return { userAgent: "owned hook codec fixture" };
      if (method === "model/list") return { data: [{ model: "owned-model", supportedReasoningEfforts: [], inputModalities: ["text"] }], nextCursor: null };
      if (method === "thread/start") return { thread: { id: thread }, model: "owned-model", modelProvider: "fixture" };
      assert.equal(method, "turn/start"); return { turn: { id: ++sequence === 1 ? turn : `${turn}-${sequence}` } };
    }, notify() {}, respond() { assert.fail("hook metadata cannot answer approvals or call tools"); }, rejectServerRequest() {},
    close(reason) { handlers.onClose(reason ?? Error("owned hook fixture closed")); }, pendingCount: 0 };
  }, { onNotice: (method, params) => { if (method.startsWith("hook/")) { notices.push({ method, params }); if (throwObserver) throw Error(secret); } } });
  await client.initialize(); await client.discoverModels(); await client.startThread({ cwd: "E:/owned", model: "owned-model", sandbox: "read-only" });
  const complete = (turnId = turn) => emit("turn/completed", { threadId: thread, turn: { id: turnId, status: "completed" } });
  const latest = () => client.getHookRun((notices.at(-1)?.params as { sequence: number }).sequence)!;
  return { client, emit, methods, notices, complete, latest };
}

test("hook parser snapshots bounded metadata, hashes path-bearing IDs and discards private output", () => {
  const input = raw("completed"), parsed = parseProviderHookNotice("hook/completed", input);
  assert.equal(parsed.run.id, createHash("sha256").update(input.run.id).digest("hex"));
  input.run.eventName = "changed"; input.run.entries[0].text = "changed";
  assert.equal(parsed.run.eventName, "preToolUse"); assert(Object.isFrozen(parsed) && Object.isFrozen(parsed.run));
  assert(!JSON.stringify(parsed).includes(secret)); assert(!providerHookText(parsed.run).includes(secret));
  assert.match(providerHookText(parsed.run), /ツール実行前.*完了/);
  for (const patch of [{ id: null }, { eventName: "unknown" }, { handlerType: "unknown" }, { source: "unknown-future" },
    { executionMode: "other" }, { scope: "other" }, { status: "invented" }, { startedAt: -1 }, { displayOrder: 1.5 },
    { durationMs: Number.MAX_SAFE_INTEGER + 1 }, { completedAt: undefined }, { sourcePath: null }, { entries: [{ kind: "invented", text: "" }] }])
    assert.throws(() => parseProviderHookNotice("hook/started", { ...raw(), run: { ...raw().run, ...patch } }));
  assert.throws(() => parseProviderHookNotice("hook/completed", raw()));
  assert.throws(() => parseProviderHookNotice("hook/started", raw("completed")));
  assert.throws(() => parseProviderHookNotice("hook/unknown", raw()));
  assert.throws(() => parseProviderHookNotice("hook/started", { ...raw(), turnId: undefined }));
});

test("hook event scope and lifecycle timestamps must agree before a null turn can be admitted", () => {
  const invalid = [
    ["hook/started", { ...raw(), turnId: null }],
    ["hook/started", { ...raw(), run: { ...raw().run, scope: "thread" } }],
    ["hook/started", { ...raw(), run: { ...raw().run, completedAt: 100 } }],
    ["hook/started", { ...raw(), run: { ...raw().run, durationMs: 10 } }],
    ["hook/started", { ...raw(), run: { ...raw().run, entries: [{ kind: "context", text: secret }] } }],
    ["hook/completed", { ...raw("completed"), run: { ...raw("completed").run, completedAt: null } }],
    ["hook/completed", { ...raw("completed"), run: { ...raw("completed").run, durationMs: null } }],
  ] as const;
  for (const [method, input] of invalid) assert.throws(() => parseProviderHookNotice(method, input));
  for (const eventName of ["sessionStart", "sessionEnd", "subagentStart"]) assert.equal(parseProviderHookNotice("hook/completed", {
    ...raw("completed", null), run: { ...raw("completed", null).run, eventName } }).turnId, null);
});

test("hook nullable turn stays null and private output has independent byte and entry limits", () => {
  const input = raw("completed", null), notice = parseProviderHookNotice("hook/completed", input);
  assert.equal(notice.turnId, null); assert.equal(notice.run.turnId, null); assert.match(providerHookText(notice.run), /完了/);
  for (const entries of [Array(129).fill({ kind: "context", text: "" }), [{ kind: "context", text: "x".repeat(256 * 1024 + 1) }]])
    assert.throws(() => parseProviderHookNotice("hook/started", { ...raw(), run: { ...raw().run, entries } }));
});

test("hook history retains same-second collisions, separates turns and never reopens a settled record", () => {
  const history = new ProviderHookHistory(), start = parseProviderHookNotice("hook/started", raw());
  const first = history.accept(start), second = history.accept(start); assert.notEqual(first, second);
  assert.equal(history.accept(parseProviderHookNotice("hook/completed", raw("completed"))), first);
  assert.equal(history.read(first)?.status, "completed"); assert.equal(history.read(second)?.status, "running");
  assert.equal(history.accept(parseProviderHookNotice("hook/completed", raw("failed"))), second);
  assert.equal(history.read(first)?.status, "completed"); assert.equal(history.read(second)?.status, "failed");
  const laterStart = raw(); laterStart.run.startedAt += 10;
  const laterSequence = history.accept(parseProviderHookNotice("hook/started", laterStart));
  const laterCompletion = raw("completed"); laterCompletion.run.startedAt += 11;
  assert.equal(history.accept(parseProviderHookNotice("hook/completed", laterCompletion)), laterSequence, "preview and actual command timestamps may differ");
  assert.equal(history.read(laterSequence)?.status, "completed"); assert.equal(history.read(laterSequence)?.startedAt, laterCompletion.run.startedAt);
  const nextTurn = history.accept(parseProviderHookNotice("hook/started", raw("running", "next-turn")));
  assert.equal(history.read(nextTurn)?.turnId, "next-turn");
  const unmatched = history.accept(parseProviderHookNotice("hook/completed", raw("blocked", null)));
  assert.equal(history.read(unmatched)?.status, "blocked");
  history.reset(); assert.equal(history.read(first), null); assert(history.accept(start) > unmatched);
});

test("hook history evicts settled metadata for long conversations and refuses unbounded active reports", () => {
  const history = new ProviderHookHistory(); let first = 0;
  for (let i = 0; i < 300; i++) { const input = raw("completed"); input.run.startedAt += i; const id = history.accept(parseProviderHookNotice("hook/completed", input)); if (!i) first = id; }
  assert.equal(history.read(first), null);
  history.reset(); for (let i = 0; i < 128; i++) history.accept(parseProviderHookNotice("hook/started", raw()));
  assert.throws(() => history.accept(parseProviderHookNotice("hook/started", raw())));
});

test("hook events arriving before turn response wait for original identity and cannot change the terminal result", async () => {
  let published = 0;
  const f = await fixture((method, emit) => { if (method === "turn/start") {
    emit("turn/started", { threadId: thread, turn: { id: turn, status: "inProgress" } });
    const start = raw(); emit("hook/started", start); start.run.eventName = "changed-after-receive";
    emit("hook/completed", raw("failed")); published++;
    emit("turn/completed", { threadId: thread, turn: { id: turn, status: "completed" } });
  } });
  try {
    assert.equal(f.notices.length, 0); const id = await f.client.startTurn("explicit owned fixture", null);
    assert.equal(published, 1); assert.equal(f.notices.length, 2); assert.equal(f.latest().status, "failed");
    assert.equal(f.latest().eventName, "preToolUse"); assert(!JSON.stringify(f.notices).includes(secret));
    assert.equal((await f.client.waitForTurn(id, 1000)).status, "completed"); assert.equal(f.client.dispatchBlocked, false);
    assert.equal((await f.client.waitForTurnOperations(id, 1000)).status, "completed");
    assert.equal(f.client.currentThread?.resolvedModel, "owned-model"); assert.equal(f.methods.filter(method => method === "turn/start").length, 1);
  } finally { f.client.close(); }
});

test("hook thread-only early data binds the response and remains distinct from the later turn", async () => {
  const f = await fixture((method, emit) => { if (method === "thread/start") emit("hook/completed", raw("completed", null)); });
  try {
    assert.equal(f.notices.length, 1); assert.equal(f.latest().turnId, null);
    await f.client.startTurn("explicit owned fixture", null); f.emit("hook/started", raw());
    assert.equal(f.latest().turnId, turn); const copy = f.latest(); (copy as { status: string }).status = "failed";
    assert.equal(f.latest().status, "running"); f.complete(); await f.client.waitForTurn(turn, 1000);
    const before = f.client.getObservation(turn); f.emit("hook/completed", raw("completed"));
    assert.equal(f.latest().status, "completed"); assert.deepEqual(f.client.getObservation(turn), before);
    assert.equal(f.client.activeTurn, null); assert.equal(f.client.dispatchBlocked, false);
  } finally { f.client.close(); }
});

test("hook foreign-thread data is ignored by the standalone codec and foreign turns cannot claim a response", async () => {
  const f = await fixture();
  try {
    await f.client.startTurn("explicit owned fixture", null);
    f.emit("hook/started", { ...raw(), threadId: "foreign" }); assert.equal(f.notices.length, 0); assert.equal(f.client.dispatchBlocked, false);
    const waiter = f.client.waitForTurn(turn, 1000); f.emit("hook/completed", raw("completed", "foreign-turn"));
    await assert.rejects(waiter, /reconciliation/); assert.equal(f.client.dispatchBlocked, true);
    const count = f.methods.length; await assert.rejects(f.client.startTurn("must not replay", null)); assert.equal(f.methods.length, count);
  } finally { f.client.close(); }
  const early = await fixture((method, emit) => { if (method === "turn/start") emit("hook/started", raw("running", "foreign-turn")); });
  try { await assert.rejects(early.client.startTurn("explicit owned fixture", null), /reconciliation/); assert.equal(early.notices.length, 0); }
  finally { early.client.close(); }
});

test("hook malformed active data rejects waiters and never repairs through terminal or later hook reports", async () => {
  const f = await fixture();
  try {
    await f.client.startTurn("explicit owned fixture", null); const waiter = f.client.waitForTurn(turn, 1000);
    f.emit("hook/started", { ...raw(), run: { ...raw().run, status: "unknown" } });
    await assert.rejects(waiter, /reconciliation/); f.complete(); f.emit("hook/completed", raw("completed"));
    await assert.rejects(f.client.waitForTurn(turn, 1000), /reconciliation/); await assert.rejects(f.client.waitForTurnOperations(turn, 1000));
    assert.equal(f.notices.length, 0); assert.equal(f.client.dispatchBlocked, true);
  } finally { f.client.close(); }
});

test("hook cross-field failures reject active and pending turns before publishing thread-only metadata", async () => {
  for (const input of [{ ...raw(), turnId: null }, { ...raw(), run: { ...raw().run, completedAt: 100 } }]) {
    const early = await fixture((method, emit) => { if (method === "turn/start") emit("hook/started", input); });
    try { await assert.rejects(early.client.startTurn("explicit owned fixture", null), /reconciliation|conflict/); assert.equal(early.notices.length, 0); }
    finally { early.client.close(); }
    const active = await fixture();
    try {
      await active.client.startTurn("explicit owned fixture", null); const waiter = active.client.waitForTurn(turn, 1000);
      active.emit("hook/started", input); await assert.rejects(waiter, /reconciliation/); assert.equal(active.notices.length, 0);
    } finally { active.client.close(); }
  }
});

test("hook pending reports share the safety queue budget and enforce data limits before disclosure", async () => {
  const f = await fixture((method, emit) => { if (method === "turn/start") {
    for (let i = 0; i < 64; i++) { emit("hook/started", raw()); emit("model/verification", { threadId: thread, turnId: turn, verifications: [] }); }
    emit("hook/started", raw());
  } });
  try { await assert.rejects(f.client.startTurn("explicit owned fixture", null)); assert.equal(f.client.dispatchBlocked, true); assert.equal(f.notices.length, 0); }
  finally { f.client.close(); }
});

test("hook observer failure cannot change completion, and close suppresses delayed hook callbacks", async () => {
  const f = await fixture(undefined, true);
  try {
    await f.client.startTurn("explicit owned fixture", null); f.emit("hook/started", raw()); f.emit("hook/completed", raw("completed"));
    f.complete(); assert.equal((await f.client.waitForTurn(turn, 1000)).status, "completed"); assert.equal(f.client.dispatchBlocked, false);
    const count = f.notices.length; f.client.close(); f.emit("hook/started", raw()); assert.equal(f.notices.length, count);
  } finally { f.client.close(); }
});
