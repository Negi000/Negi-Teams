import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { spawnSync } from "node:child_process";
import { Task3NativeTurn, task3NativeOutputInstruction } from "../src/server/orchestration/task3NativeTurn.ts";
import { task3NativePolicyFixture } from "./helpers/task3NativePolicyFixture.ts";

function fixture(capture = false) {
  const { request } = task3NativePolicyFixture();
  const observer = new Task3NativeTurn(request, capture);
  const outputs = request.role.outputs.map(name => ({ name, text: "作業結果" }));
  const item = { id: "final-item", type: "agentMessage", phase: "final_answer", text: JSON.stringify({ outputs }) };
  const itemEvent = { threadId: "original-thread", turnId: "original-turn", item };
  const terminal = { threadId: "original-thread", turn: { id: "original-turn", status: "completed", error: null, items: [] } };
  const bind = () => { observer.bindThread("original-thread"); observer.beginTurn(); observer.bindTurn("original-turn"); };
  return { request, observer, outputs, item, itemEvent, terminal, bind };
}

test("provider-native writable steps select the native patch tool; read-only steps do not request edits", () => {
  const { request } = fixture();
  const writable = { ...request, effectiveFilesystem: "workspace-write" as const,
    policy: { ...request.policy, tools: ["provider-native"] } };
  assert.match(task3NativeOutputInstruction(writable), /use apply_patch to make them in the actual checkout/);
  assert.doesNotMatch(task3NativeOutputInstruction({ ...writable, effectiveFilesystem: "read-only" }), /make them in the actual checkout/);
});

test("Windows PowerShell strips inline JavaScript quotes but stdin preserves the snippet", { skip: process.platform !== "win32" }, () => {
  const invoke = (command: string) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command],
    { encoding: "utf8", windowsHide: true, timeout: 15_000, maxBuffer: 64_000 });
  const node = "& '" + process.execPath.replaceAll("'", "''") + "'";
  const snippet = 'const fs = require("node:fs"); process.stdout.write(JSON.stringify({quote:"a\\\"b", newline:"x\\ny", tick:"`", fs:typeof fs.readFileSync}));';
  const inline = invoke(node + " -e '" + snippet + "'");
  assert.equal(inline.status, 1);
  assert.match(inline.stderr, /require\(node:fs\)|SyntaxError/);
  const stdin = invoke("$OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n@'\n" + snippet + "\n'@ | " + node);
  assert.equal(stdin.status, 0, stdin.stderr);
  assert.deepEqual(JSON.parse(stdin.stdout), { quote: 'a"b', newline: "x\ny", tick: "`", fs: "function" });
  const { request } = fixture();
  assert.match(task3NativeOutputInstruction({ ...request, policy: { ...request.policy, tools: ["provider-native"] } }), /single-quoted PowerShell here-string/);
});

test("live terminal tail includes only bounded command output from the original active turn", async () => {
  const f = fixture(true), scope = { threadId: "original-thread", turnId: "original-turn" };
  const notify = (method: string, params: object) => f.observer.notification(method, { ...scope, ...params });
  f.observer.bindThread(scope.threadId); f.observer.beginTurn();
  notify("item/started", { item: { id: "cmd", type: "commandExecution", command: "not published" } });
  notify("item/commandExecution/outputDelta", { itemId: "cmd", delta: "\u001b[31m公開用出力\u001b[0m\r\n" });
  assert.equal(f.observer.liveCommandOutput(), null);
  f.observer.bindTurn(scope.turnId);
  notify("item/agentMessage/delta", { itemId: "answer", delta: "model text" });
  notify("item/commandExecution/terminalInteraction", { itemId: "cmd", stdin: "private input" });
  notify("item/commandExecution/outputDelta", { itemId: "foreign-item", delta: "other command" });
  assert.deepEqual(f.observer.liveCommandOutput(), { text: "公開用出力\n", truncated: false });
  notify("item/commandExecution/outputDelta", { itemId: "cmd", delta: "x".repeat(16_384) + "末尾" });
  const tail = f.observer.liveCommandOutput();
  assert.equal(tail?.text.length, 16_384);
  assert.match(tail!.text, /末尾$/);
  assert.equal(tail?.truncated, true);
  notify("item/completed", { item: { id: "cmd", type: "commandExecution", aggregatedOutput: "not captured" } });
  notify("item/commandExecution/outputDelta", { itemId: "cmd", delta: "late" });
  assert.deepEqual(f.observer.liveCommandOutput(), tail);
  f.observer.notification("item/completed", f.itemEvent);
  f.observer.notification("turn/completed", f.terminal);
  assert.deepEqual((await f.observer.completion).outputs, f.outputs);
  assert.equal(f.observer.liveCommandOutput(), null);
});

test("disabled capture and invalidated turn do not return command output", async () => {
  for (const capture of [false, true]) {
    const f = fixture(capture), scope = { threadId: "original-thread", turnId: "original-turn" };
    f.bind();
    f.observer.notification("item/started", { ...scope, item: { id: "cmd", type: "commandExecution" } });
    f.observer.notification("item/commandExecution/outputDelta", { ...scope, itemId: "cmd", delta: "in-scope" });
    assert.equal(f.observer.liveCommandOutput()?.text, capture ? "in-scope" : undefined);
    assert.throws(() => f.observer.notification("item/commandExecution/outputDelta", {
      ...scope, turnId: "other", itemId: "cmd", delta: "out of scope",
    }), /turn differs/);
    assert.equal(f.observer.liveCommandOutput(), null);
    await assert.rejects(f.observer.completion, /unconfirmed/);
  }
});

test("interrupt sends the acknowledged native IDs once and waits for the matching terminal", async () => {
  const f = fixture(), sent: unknown[] = [];
  const send = async (target: unknown) => { sent.push(target); return {}; };
  const fallback = () => assert.fail("interrupted terminal was available");
  assert.equal(f.observer.requestInterrupt(send, fallback), false);
  f.bind();
  assert.equal(f.observer.requestInterrupt(send, fallback), true);
  assert.equal(f.observer.requestInterrupt(send, fallback), true);
  await Promise.resolve();
  assert.deepEqual(sent, [{ threadId: "original-thread", turnId: "original-turn" }]);
  assert.equal(f.observer.hasTerminal(), false);
  f.observer.notification("turn/completed", { ...f.terminal, turn: { ...f.terminal.turn, status: "interrupted" } });
  assert.equal((await f.observer.completion).status, "interrupted");
});

test("a turn completing during stop keeps its own outcome, and a missing terminal triggers fallback", async () => {
  const completed = fixture(); completed.bind();
  assert.equal(completed.observer.requestInterrupt(async () => assert.fail("completed turn was interrupted"),
    () => assert.fail("completed turn was drained as unknown")), true);
  completed.observer.notification("item/completed", completed.itemEvent);
  completed.observer.notification("turn/completed", completed.terminal);
  assert.equal((await completed.observer.completion).status, "completed");

  const unknown = fixture(); unknown.bind();
  let fallbacks = 0;
  assert.equal(unknown.observer.requestInterrupt(async () => ({}), () => { fallbacks++; unknown.observer.fail(); }, 10), true);
  await delay(20);
  await assert.rejects(unknown.observer.completion, /unconfirmed/);
  assert.equal(fallbacks, 1);
  assert.equal(unknown.observer.hasTerminal(), false);
});

test("native result buffers the same-chunk terminal until both returned IDs are bound", async () => {
  const f = fixture();
  f.observer.notification("thread/started", { thread: { id: "original-thread" } });
  f.observer.bindThread("original-thread"); f.observer.beginTurn();
  f.observer.notification("turn/started", { threadId: "original-thread", turn: { id: "original-turn", status: "inProgress" } });
  f.observer.notification("item/fileChange/patchUpdated", { threadId: "original-thread", turnId: "original-turn", itemId: "patch-item", changes: [] });
  f.observer.notification("item/completed", f.itemEvent);
  f.observer.notification("turn/completed", f.terminal);
  let returned = false; void f.observer.completion.then(() => { returned = true; });
  await Promise.resolve(); assert.equal(returned, false);
  f.observer.bindTurn("original-turn");
  const result = await f.observer.completion;
  assert.equal(result.status, "completed"); assert.equal(result.threadId, "original-thread"); assert.equal(result.turnId, "original-turn");
  assert.deepEqual(result.outputs, f.outputs);
  f.observer.close(); f.observer.assertHealthy();
  assert.throws(() => f.observer.beginTurn(), /already attempted/);
  assert.ok(task3NativeOutputInstruction(f.request).includes(JSON.stringify(f.request.role.outputs)));
  const apply = task3NativeOutputInstruction({ ...f.request, effectiveFilesystem: "workspace-write",
    policy: { ...f.request.policy, tools: ["apply_patch"] } });
  assert.match(apply, /use apply_patch to make them in the actual checkout before the final answer/);
  assert.match(apply, /The host owns the registered fixed verification after the workflow reports its result/);
  assert.doesNotMatch(apply, /fixed entrypoint/);
  const shell = task3NativeOutputInstruction({ ...f.request, policy: { ...f.request.policy, tools: ["exec_command"] } });
  assert.equal(shell.includes("fixed entrypoint"), process.platform === "win32");
  assert.doesNotMatch(task3NativeOutputInstruction({ ...f.request, effectiveFilesystem: "read-only" }), /make them in the actual checkout/);
});

test("foreign early events and malformed terminal IDs never publish a completion", async () => {
  const early = fixture(); early.observer.bindThread("original-thread"); early.observer.beginTurn();
  early.observer.notification("item/completed", { ...early.itemEvent, turnId: "foreign-turn" });
  assert.throws(() => early.observer.bindTurn("original-turn"), /turn differs/);
  assert.equal(early.observer.failedNotification(), "item/completed");
  await assert.rejects(early.observer.completion, /unconfirmed/);
  for (const terminal of [
    { threadId: "foreign-thread", turn: { id: "original-turn", status: "completed" } },
    { threadId: "original-thread", turn: { id: "foreign-turn", status: "completed" } },
    { threadId: "original-thread", turnId: "original-turn", turn: { id: "foreign-turn", status: "completed" } },
    { threadId: "original-thread", turnId: "foreign-turn", turn: { id: "original-turn", status: "completed" } },
    { threadId: "original-thread", turn: { id: "original-turn", status: "inProgress" } },
  ]) {
    const f = fixture(); f.bind();
    assert.throws(() => f.observer.notification("turn/completed", terminal));
    await assert.rejects(f.observer.completion, /unconfirmed/);
  }
});

test("native thread warnings around turn acknowledgement cannot stand in for a turn", async () => {
  const f = fixture();
  f.observer.notification("deprecationNotice", { summary: "Legacy configuration key", details: null });
  f.observer.bindThread("original-thread");
  f.observer.notification("warning", { threadId: "original-thread", message: "Startup warning" });
  f.observer.beginTurn();
  f.observer.notification("warning", { threadId: "original-thread", message: "Warning before turn acknowledgement" });
  f.observer.bindTurn("original-turn");
  f.observer.notification("warning", { threadId: "original-thread", message: "Warning after turn acknowledgement" });
  f.observer.notification("item/completed", f.itemEvent);
  f.observer.notification("turn/completed", f.terminal);
  assert.equal((await f.observer.completion).status, "completed");
  assert.throws(() => f.observer.notification("warning", { threadId: "original-thread", message: "Late warning" }), /after terminal/);

  const foreign = fixture();
  foreign.observer.bindThread("original-thread");
  assert.throws(() => foreign.observer.notification("warning", { threadId: "foreign-thread", message: "Wrong thread" }), /thread differs/);
  await assert.rejects(foreign.observer.completion, /unconfirmed/);

  const malformed = fixture();
  malformed.observer.bindThread("original-thread");
  assert.throws(() => malformed.observer.notification("deprecationNotice", { summary: "Invalid fields", details: [] }), /advisory invalid/);
  await assert.rejects(malformed.observer.completion, /unconfirmed/);

  const unknown = fixture();
  unknown.observer.bindThread("original-thread");
  assert.throws(() => unknown.observer.notification("untrusted-text", { threadId: "original-thread" }));
  assert.equal(unknown.observer.failedNotification(), "other");
  await assert.rejects(unknown.observer.completion, /unconfirmed/);
});

test("a known terminal with malformed model output fails the step without inventing output or retaining unknown capacity", async () => {
  for (const text of [
    "not JSON", JSON.stringify({ outputs: [], status: "completed" }), JSON.stringify({ outputs: [] }),
    JSON.stringify({ outputs: [{ name: "undeclared", text: "forged" }] }),
    JSON.stringify({ outputs: [{ name: fixture().request.role.outputs[0], text: "x".repeat(16001) }] }),
    "x".repeat(128001),
  ]) {
    const f = fixture(); f.bind();
    f.observer.notification("item/completed", { ...f.itemEvent, item: { ...f.item, text } });
    f.observer.notification("turn/completed", f.terminal);
    const result = await f.observer.completion;
    assert.equal(result.status, "failed"); assert.deepEqual(result.outputs, []);
    assert.equal(result.threadId, "original-thread"); assert.equal(result.turnId, "original-turn"); f.observer.assertHealthy();
  }
  const missing = fixture(); missing.bind();
  missing.observer.notification("turn/completed", missing.terminal);
  const result = await missing.observer.completion; assert.equal(result.status, "failed"); assert.deepEqual(result.outputs, []);
});

test("failed and interrupted terminal observations retain native IDs without inventing outputs", async () => {
  for (const status of ["failed", "interrupted"] as const) {
    const f = fixture(); f.bind();
    f.observer.notification("turn/completed", { ...f.terminal, turn: { ...f.terminal.turn, status,
      error: status === "failed" ? { message: "stream closed before response.completed", codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } } } : null } });
    const result = await f.observer.completion;
    assert.equal(result.status, status); assert.deepEqual(result.outputs, []);
    assert.equal(result.threadId, "original-thread"); assert.equal(result.turnId, "original-turn");
    assert.equal(f.observer.providerErrorDiagnostic()?.reason ?? null, status === "failed" ? "stream-ended" : null);
    f.observer.close(); f.observer.assertHealthy();
  }
});

test("close without terminal, rerouting, retry notices and late contradictory events remain unknown", async () => {
  const closed = fixture(); closed.bind(); closed.observer.close();
  await assert.rejects(closed.observer.completion, /unconfirmed/);
  for (const [method, params] of [
    ["model/rerouted", { threadId: "original-thread", turnId: "original-turn", toModel: "other" }],
    ["error", { threadId: "original-thread", turnId: "original-turn", willRetry: true,
      error: { message: "private diagnostic", codexErrorInfo: { responseStreamConnectionFailed: { httpStatusCode: 503 } } } }],
    ["account/updated", {}],
  ] as const) {
    const f = fixture(); f.bind(); assert.throws(() => f.observer.notification(method, params));
    await assert.rejects(f.observer.completion, /unconfirmed/);
    if (method === "error") assert.deepEqual(f.observer.providerErrorDiagnostic(), {
      scope: "original", willRetry: true, kind: "responseStreamConnectionFailed", httpStatus: 503, nativeSamplingGuard: false, reason: null,
    });
  }
  const late = fixture(); late.bind(); late.observer.notification("item/completed", late.itemEvent);
  late.observer.notification("turn/completed", late.terminal); await late.observer.completion;
  assert.throws(() => late.observer.notification("turn/completed", late.terminal), /duplicate/);
  assert.throws(() => late.observer.assertHealthy(), /invalid/);
});

test("unacknowledged native events stay bounded and never choose a turn", async () => {
  const f = fixture();
  assert.throws(() => {
    for (let i = 0; i < 129; i++) f.observer.notification("item/completed", f.itemEvent);
  }, /early events exceed/);
  await assert.rejects(f.observer.completion, /unconfirmed/);
});

test("native quota and same-turn usage metadata cannot change the terminal outcome", async () => {
  const f = fixture();
  f.observer.notification("account/rateLimits/updated", { rateLimits: { limitId: null, primary: null, secondary: null } });
  f.bind();
  f.observer.notification("turn/moderationMetadata", { threadId: "original-thread", turnId: "original-turn", metadata: {} });
  f.observer.notification("item/completed", f.itemEvent); f.observer.notification("turn/completed", f.terminal);
  const result = await f.observer.completion;
  f.observer.notification("thread/tokenUsage/updated", { threadId: "original-thread", turnId: "original-turn", tokenUsage: {} });
  f.observer.notification("account/rateLimits/updated", { rateLimits: {} });
  f.observer.close(); f.observer.assertHealthy(); assert.deepEqual(result.outputs, f.outputs);
});
