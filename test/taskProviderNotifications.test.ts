import assert from "node:assert/strict";
import { test } from "node:test";
import { TaskProviderNotificationScope } from "../src/server/master/taskProviderNotifications.ts";
import { CodexAppServerClient, type AppServerClientConnectionHandlers } from "../src/server/master/appServerClient.ts";

const thread = "thread-owned", turn = "turn-owned";
function hook(status = "running", turnId: string | null = turn) {
  return { threadId: thread, turnId, run: { id: "owned-configured-hook", eventName: "sessionStart", handlerType: "command", executionMode: "sync", scope: "thread",
    sourcePath: "E:/owned/hook.json", source: "project", displayOrder: 0, status, statusMessage: null, startedAt: 100, completedAt: status === "running" ? null : 101,
    durationMs: status === "running" ? null : 10, entries: [] } };
}

test("Task hooks preserve nullable identity and copy early payloads before binding the original response", () => {
  const scope = new TaskProviderNotificationScope(); scope.beginThread();
  const first = hook("completed", null); scope.receive("hook/completed", first); first.run.status = "changed";
  const threadNotices = scope.acceptThread(thread); assert.equal(threadNotices.length, 1);
  assert.equal((threadNotices[0].params as ReturnType<typeof hook>).turnId, null);
  assert.equal((threadNotices[0].params as ReturnType<typeof hook>).run.status, "completed");
  scope.beginTurn(); scope.receive("hook/started", hook()); scope.receive("hook/completed", hook("completed"));
  assert.deepEqual(scope.acceptTurn(turn).map(notice => notice.method), ["hook/started", "hook/completed"]);
  assert.equal(scope.receive("hook/completed", hook("failed")).length, 1);
});

test("Task hooks fail closed on missing, foreign, malformed or oversized metadata and cannot repair a scope", () => {
  for (const input of [{ ...hook(), turnId: undefined }, { ...hook(), threadId: "foreign" }, { ...hook(), turnId: "foreign" },
    { ...hook(), turnId: null, run: { ...hook().run, eventName: "preToolUse", scope: "turn" } },
    { ...hook(), run: { ...hook().run, completedAt: 100 } },
    { ...hook(), run: { ...hook().run, eventName: "unknown" } }, { ...hook(), run: { ...hook().run, sourcePath: null } },
    { ...hook(), run: { ...hook().run, entries: [{ kind: "context", text: "x".repeat(256 * 1024 + 1) }] } }]) {
    const scope = ready(); assert.throws(() => scope.receive("hook/started", input), /invalidated/);
    assert.throws(() => scope.receive("hook/completed", hook("completed", null)), /invalidated/);
  }
  const pending = new TaskProviderNotificationScope(); pending.beginThread(); pending.acceptThread(thread); pending.beginTurn();
  pending.receive("hook/started", hook("running", "foreign")); assert.throws(() => pending.acceptTurn(turn), /invalidated/);
  const malformed = new TaskProviderNotificationScope(); malformed.beginThread(); malformed.acceptThread(thread); malformed.beginTurn();
  assert.throws(() => malformed.receive("hook/started", { ...hook(), turnId: null, run: { ...hook().run, eventName: "preToolUse", scope: "turn" } }), /invalidated/);
});

test("Task safety metadata waits for original response identity and malformed metadata poisons the scope", () => {
  const scope = new TaskProviderNotificationScope(); scope.beginThread(); scope.acceptThread(thread); scope.beginTurn();
  scope.receive("model/verification", { threadId: thread, turnId: turn, verifications: ["trustedAccessForCyber"] });
  scope.receive("model/safetyBuffering/updated", { threadId: thread, turnId: turn, model: "owned", useCases: [], reasons: [], showBufferingUi: true });
  assert.deepEqual(scope.acceptTurn(turn).map(notice => notice.method), ["model/verification", "model/safetyBuffering/updated"]);
  assert.throws(() => scope.receive("model/verification", { threadId: thread, turnId: turn, verifications: ["unknown"] }), /invalidated/);
  assert.throws(() => scope.receive("warning", { threadId: null, message: "cannot heal" }), /invalidated/);
  assert.throws(() => ready().receive("model/verification", { threadId: thread, turnId: turn, verifications: Array(33).fill("trustedAccessForCyber") }), /invalidated/);
});

test("Task safety missing or foreign identities remain fail-closed including queued turn responses", () => {
  for (const patch of [{ threadId: null }, { threadId: "foreign" }, { turnId: "foreign" }, { turnId: null }]) {
    const scope = ready();
    assert.throws(() => scope.receive("model/verification", { threadId: thread, turnId: turn, verifications: [], ...patch }), /invalidated/);
  }
  const pending = new TaskProviderNotificationScope(); pending.beginThread(); pending.acceptThread(thread); pending.beginTurn();
  pending.receive("model/verification", { threadId: thread, turnId: "foreign", verifications: [] });
  assert.throws(() => pending.acceptTurn(turn), /invalidated/);
});
function ready() {
  const scope = new TaskProviderNotificationScope();
  scope.beginThread(); scope.acceptThread(thread); scope.beginTurn(); scope.acceptTurn(turn);
  return scope;
}

test("global warning data does not establish thread or turn identity", () => {
  const scope = new TaskProviderNotificationScope(), warning = { threadId: null, message: "owned global warning" };
  assert.deepEqual(scope.receive("warning", warning), [{ method: "warning", params: warning }]);
  scope.beginThread();
  assert.deepEqual(scope.receive("warning", warning), []);
  scope.receive("thread/started", { thread: { id: thread } });
  assert.deepEqual(scope.acceptThread(thread).map(notice => notice.method), ["warning", "thread/started"]);
  assert.equal(scope.receive("warning", warning).length, 1);
  scope.beginTurn();
  scope.receive("warning", warning);
  scope.receive("turn/started", { threadId: thread, turn: { id: turn, status: "inProgress" } });
  assert.deepEqual(scope.acceptTurn(turn).map(notice => notice.method), ["warning", "turn/started"]);
  assert.equal(scope.receive("warning", warning).length, 1);
  assert.equal(scope.receive("warning", { threadId: thread, message: "owned scoped warning" }).length, 1);
  assert.throws(() => scope.receive("turn/completed", { threadId: "foreign", turn: { id: turn, status: "completed" } }), /invalidated/);
  assert.throws(() => scope.receive("warning", warning), /invalidated/, "global data cannot heal an invalid scope");
});

test("global warning support does not admit missing identities, malformed messages or other methods", () => {
  const invalid: Array<[string, unknown]> = [
    ["warning", null], ["warning", []], ["warning", {}], ["warning", { message: "omitted ID" }],
    ["warning", { threadId: null }], ["warning", { threadId: null, message: null }],
    ["warning", { threadId: null, message: 1 }], ["warning", { threadId: "foreign", message: "foreign scoped" }],
    ["guardianWarning", { threadId: null, message: "not a global warning method" }],
    ["guardian/warning", { threadId: null, message: "not a global warning method" }],
    ["model/rerouted", { threadId: null, message: "not warning", toModel: "foreign" }],
  ];
  for (const [method, params] of invalid) for (const scope of [new TaskProviderNotificationScope(), ready()]) {
    assert.throws(() => scope.receive(method, params), /invalidated/);
    assert.throws(() => scope.receive("warning", { threadId: null, message: "cannot recover" }), /invalidated/);
  }
});

test("global warnings retain pending count and byte budgets and cannot repair queued foreign identities", () => {
  const many = new TaskProviderNotificationScope(); many.beginThread();
  for (let index = 0; index < 128; index++) many.receive("warning", { threadId: null, message: "owned global warning" });
  assert.throws(() => many.receive("warning", { threadId: null, message: "over count" }), /invalidated/);
  assert.throws(() => many.acceptThread(thread), /invalidated/);
  const large = new TaskProviderNotificationScope(); large.beginThread();
  assert.throws(() => large.receive("warning", { threadId: null, message: "x".repeat(4 * 1024 * 1024) }), /invalidated/);
  const foreign = new TaskProviderNotificationScope(); foreign.beginThread();
  foreign.receive("thread/started", { thread: { id: "foreign" } });
  foreign.receive("warning", { threadId: null, message: "cannot change a queued identity" });
  assert.throws(() => foreign.acceptThread(thread), /invalidated/);
});
test("native thread lifecycle waits for the codec's accepted thread identity", () => {
  const scope = new TaskProviderNotificationScope(); scope.beginThread();
  assert.deepEqual(scope.receive("thread/started", { thread: { id: thread, turns: [], ephemeral: false } }), []);
  assert.deepEqual(scope.receive("thread/status/changed", { threadId: thread, status: { type: "idle" } }), []);
  assert.deepEqual(scope.acceptThread(thread).map(notice => notice.method), ["thread/started", "thread/status/changed"]);
  assert.equal(scope.receive("thread/status/changed", { threadId: thread, status: { type: "active", activeFlags: [] } }).length, 1);
});
test("native early turn input, progress and final frames bind the accepted turn", () => {
  const scope = new TaskProviderNotificationScope(); scope.beginThread(); scope.acceptThread(thread); scope.beginTurn();
  const frames: Array<[string, unknown]> = [
    ["turn/started", { threadId: thread, turn: { id: turn, status: "inProgress" } }],
    ["item/started", { threadId: thread, turnId: turn, item: { id: "input", type: "userMessage" }, startedAtMs: 1 }],
    ["item/commandExecution/outputDelta", { threadId: thread, turnId: turn, itemId: "cmd", delta: "output" }],
    ["item/agentMessage/delta", { threadId: thread, turnId: turn, itemId: "answer", delta: "done" }],
    ["item/plan/delta", { threadId: thread, turnId: turn, itemId: "plan", delta: "step" }],
    ["item/reasoning/summaryTextDelta", { threadId: thread, turnId: turn, itemId: "reason", delta: "reason", summaryIndex: 0 }],
    ["item/reasoning/summaryPartAdded", { threadId: thread, turnId: turn, itemId: "reason", summaryIndex: 1 }],
    ["item/reasoning/textDelta", { threadId: thread, turnId: turn, itemId: "reason", delta: "reason", contentIndex: 0 }],
    ["item/commandExecution/terminalInteraction", { threadId: thread, turnId: turn, itemId: "cmd", processId: "owned-process", stdin: "input" }],
    ["item/fileChange/patchUpdated", { threadId: thread, turnId: turn, itemId: "patch", changes: [] }],
    ["warning", { threadId: thread, message: "owned fixture warning" }],
    ["error", { threadId: thread, turnId: turn, error: { message: "owned retry" }, willRetry: true }],
    ["turn/diff/updated", { threadId: thread, turnId: turn, diff: "owned fixture" }],
    ["turn/plan/updated", { threadId: thread, turnId: turn, explanation: null, plan: [] }],
    ["item/completed", { threadId: thread, turnId: turn, item: { id: "answer", type: "agentMessage", phase: "final_answer", text: "done" } }],
    ["turn/completed", { threadId: thread, turn: { id: turn, status: "completed" } }],
    ["thread/tokenUsage/updated", { threadId: thread, turnId: turn, tokenUsage: { last: {} } }],
  ];
  for (const [method, params] of frames) assert.deepEqual(scope.receive(method, params), []);
  assert.deepEqual(scope.acceptTurn(turn).map(notice => notice.method), frames.map(([method]) => method));
});
test("queued foreign identities poison the scope and cannot be repaired", () => {
  for (const kind of ["thread", "turn"]) {
    const scope = new TaskProviderNotificationScope(); scope.beginThread();
    if (kind === "thread") scope.receive("thread/started", { thread: { id: "foreign" } });
    else { scope.acceptThread(thread); scope.beginTurn(); scope.receive("turn/started", { threadId: thread, turn: { id: "foreign" } }); }
    assert.throws(() => kind === "thread" ? scope.acceptThread(thread) : scope.acceptTurn(turn), /invalidated/);
    assert.throws(() => scope.receive("thread/status/changed", { threadId: thread, status: { type: "idle" } }), /invalidated/);
  }
});
test("unknown, rerouted, malformed and out-of-scope notices refuse before dispatch", () => {
  const bad: Array<[string, unknown]> = [
    ["model/rerouted", { threadId: thread, turnId: turn, toModel: "other" }],
    ["item/tool/call", { threadId: thread, turnId: turn }],
    ["item/agentMessage/inventedDelta", { threadId: thread, turnId: turn }],
    ["item/completed", { threadId: "foreign", turnId: turn, item: { id: "item", type: "agentMessage" } }],
    ["turn/completed", { threadId: thread, turn: { id: "foreign", status: "completed" } }],
    ["item/started", { threadId: thread, turnId: turn, item: { type: "userMessage" } }],
    ["item/agentMessage/delta", { threadId: thread, turnId: turn, itemId: "item" }],
    ["thread/status/changed", { threadId: thread, status: { type: "invented" } }],
  ];
  for (const [method, params] of bad) assert.throws(() => ready().receive(method, params), /invalidated/);
  const unstarted = new TaskProviderNotificationScope();
  assert.throws(() => unstarted.receive("thread/started", { thread: { id: thread } }), /invalidated/);
  const withoutTurn = new TaskProviderNotificationScope(); withoutTurn.beginThread(); withoutTurn.acceptThread(thread);
  assert.throws(() => withoutTurn.receive("turn/started", { threadId: thread, turn: { id: turn } }), /invalidated/);
});
test("one signed Task scope cannot open a second thread or completed turn", () => {
  assert.throws(() => ready().beginThread(), /invalidated/);
  const scope = ready(); scope.receive("turn/completed", { threadId: thread, turn: { id: turn, status: "completed" } });
  assert.throws(() => scope.beginTurn(), /invalidated/);
});
test("raw provider response metadata is scoped and discarded without forwarding", () => {
  const scope = new TaskProviderNotificationScope(); scope.beginThread(); scope.acceptThread(thread); scope.beginTurn();
  assert.deepEqual(scope.receive("rawResponseItem/completed", { threadId: thread, turnId: turn, item: { type: "message", content: "private fixture" } }), []);
  assert.deepEqual(scope.receive("rawResponse/completed", { threadId: thread, turnId: turn, responseId: "response-owned" }), []);
  assert.deepEqual(scope.acceptTurn(turn), []);
  assert.deepEqual(scope.receive("rawResponseItem/completed", { threadId: thread, turnId: turn, item: {} }), []);
  assert.throws(() => scope.receive("rawResponse/completed", { threadId: "foreign", turnId: turn, responseId: "response-owned" }), /invalidated/);
});
test("early notifications have finite count and byte budgets", () => {
  const many = new TaskProviderNotificationScope(); many.beginThread();
  for (let index = 0; index < 128; index++) many.receive("thread/started", { thread: { id: thread } });
  assert.throws(() => many.receive("thread/started", { thread: { id: thread } }), /invalidated/);
  const large = new TaskProviderNotificationScope(); large.beginThread(); large.acceptThread(thread); large.beginTurn();
  assert.throws(() => large.receive("item/agentMessage/delta", { threadId: thread, turnId: turn, itemId: "item", delta: "x".repeat(4 * 1024 * 1024) }), /invalidated/);
});
test("accepted early native frames reach the reused codec as one completed turn", async () => {
  const scope = new TaskProviderNotificationScope(); let handlers: AppServerClientConnectionHandlers, globalWarningsDelivered = 0;
  const snapshot = () => ({ activeTurn: client.activeTurn, observation: client.getObservation(turn), dispatchBlocked: client.dispatchBlocked });
  const deliver = (notices: ReturnType<TaskProviderNotificationScope["receive"]>) => {
    for (const notice of notices) {
      const warning = notice.method === "warning" && (notice.params as { threadId?: unknown }).threadId === null;
      const before = warning ? snapshot() : null;
      handlers.onNotification(notice.method, notice.params);
      if (warning) { globalWarningsDelivered++; assert.deepEqual(snapshot(), before, "global warning cannot alter a turn observation"); }
    }
  };
  const client = CodexAppServerClient.fromConnection(value => {
    handlers = value;
    return {
      async request(method) {
        if (method === "initialize") return { userAgent: "owned codec fixture", codexHome: "E:/owned", platformFamily: "windows", platformOs: "windows" };
        if (method === "model/list") return { data: [{ model: "fixture-model", supportedReasoningEfforts: [], inputModalities: ["text"] }], nextCursor: null };
        if (method === "thread/start") {
          deliver(scope.receive("warning", { threadId: null, message: "before thread response" }));
          deliver(scope.receive("thread/started", { thread: { id: thread } }));
          return { cwd: "E:/owned", model: "fixture-model", modelProvider: "openai", approvalPolicy: "on-request", approvalsReviewer: "user",
            sandbox: { type: "workspaceWrite", networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true, writableRoots: ["E:/owned"] },
            thread: { id: thread, cwd: "E:/owned", model: "fixture-model", modelProvider: "openai", ephemeral: false, turns: [] } };
        }
        assert.equal(method, "turn/start");
        deliver(scope.receive("warning", { threadId: null, message: "before turn response" }));
        deliver(scope.receive("turn/started", { threadId: thread, turn: { id: turn, status: "inProgress" } }));
        deliver(scope.receive("hook/started", hook()));
        deliver(scope.receive("hook/completed", hook("failed")));
        deliver(scope.receive("item/started", { threadId: thread, turnId: turn, item: { id: "answer", type: "agentMessage" } }));
        deliver(scope.receive("rawResponseItem/completed", { threadId: thread, turnId: turn, item: { private: "discarded" } }));
        deliver(scope.receive("item/completed", { threadId: thread, turnId: turn, item: { id: "answer", type: "agentMessage", phase: "final_answer", text: "done" } }));
        deliver(scope.receive("turn/completed", { threadId: thread, turn: { id: turn, status: "completed" } }));
        return { turn: { id: turn, status: "inProgress" } };
      },
      notify() {}, respond() { assert.fail("no server requests admitted"); }, rejectServerRequest() {},
      close(reason) { handlers.onClose(reason ?? Error("owned fixture closed")); }, pendingCount: 0,
    };
  });
  try {
    await client.initialize();
    deliver(scope.receive("warning", { threadId: null, message: "before thread creation" }));
    await client.discoverModels(); scope.beginThread();
    const identity = await client.startThread({ cwd: "E:/owned", model: "fixture-model", sandbox: "workspace-write", task: { providerId: "openai", effort: null } });
    deliver(scope.acceptThread(identity.threadId)); scope.beginTurn();
    const id = await client.startTurn("owned fixture", null); deliver(scope.acceptTurn(id));
    const terminal = await client.waitForTurn(id, 1000);
    deliver(scope.receive("warning", { threadId: null, message: "after turn completion" }));
    assert.equal(terminal.status, "completed"); assert.equal(terminal.finalText, "done");
    assert.deepEqual(await client.waitForTurnOperations(id, 1000), terminal); assert.equal(client.dispatchBlocked, false);
    assert.equal(globalWarningsDelivered, 4);
  } finally { client.close(); }
});
