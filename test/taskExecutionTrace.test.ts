import test from "node:test";
import assert from "node:assert/strict";
import { TaskExecutionTrace } from "../src/server/taskExecutionTrace.ts";

test("Task diagnostics cannot retry an operation or change its result/error when the sink or clock fails", async () => {
  let calls = 0;
  const trace = new TaskExecutionTrace(true, () => { throw Error("sink"); }, () => { throw Error("clock"); });
  const value = {}, failure = Error("private path/account/content");
  assert.equal(await trace.measure("runner-launch", async () => { calls++; return value; }), value);
  await assert.rejects(trace.measure("admission-after", async () => { calls++; throw failure; }), error => error === failure);
  assert.equal(calls, 2);
});

test("disabled Task diagnostics do not call the sink or clock and preserve rejection identity", async () => {
  const trace = new TaskExecutionTrace(false, () => { assert.fail("sink"); }, () => { assert.fail("clock"); });
  const value = {}, failure = Error("original");
  assert.equal(await trace.measure("authority-load", async () => value), value);
  await assert.rejects(trace.measure("runner-wait", async () => { throw failure; }), error => error === failure);
});

test("a rejecting async Task diagnostic sink cannot create an unhandled rejection or delay execution", async () => {
  let calls = 0;
  const trace = new TaskExecutionTrace(true, async () => { throw Error("async sink"); });
  assert.equal(await trace.measure("runner-turn-start", async () => { calls++; return 7; }), 7);
  const failure = Error("original");
  await assert.rejects(trace.measure("runner-wait", async () => { calls++; throw failure; }), error => error === failure);
  await new Promise<void>(done => setImmediate(done));
  assert.equal(calls, 2);
});

test("concurrent Task diagnostic spans keep their own parents and never serialize operation data", async () => {
  const lines: string[] = []; let at = 100;
  const trace = new TaskExecutionTrace(true, line => lines.push(line), () => at);
  let unblock!: () => void;
  const gate = new Promise<void>(done => { unblock = done; });
  const first = trace.measure("admission", async () => {
    await gate; at += 5;
    await trace.measure("admission-operation", async () => ({ path: "private", token: "secret" }));
  });
  const failure = Error("private model/account/error");
  await assert.rejects(trace.measure("authority-load", async () => {
    at += 10; await trace.measure("authority-stage-before", async () => { at += 20; }); throw failure;
  }), error => error === failure);
  unblock(); await first;
  const rows = lines.map(line => JSON.parse(line));
  assert.deepEqual(rows.filter(row => row.event === "finish").map(row => [row.phase, row.span, row.parent, row.durationMs, row.outcome]),
    [["authority-stage-before",3,2,20,"returned"],["authority-load",2,null,30,"threw"],
      ["admission-operation",4,1,0,"returned"],["admission",1,null,35,"returned"]]);
  assert.ok(lines.every(line => !/private|secret|token|path|model|account|error/.test(line)));
  assert.ok(rows.every(row => row.schema === "negi-task-execution-trace/1" && Number.isSafeInteger(row.stream)));
});
