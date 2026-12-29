import test from "node:test";
import assert from "node:assert/strict";
import { StartupTrace } from "../src/server/startupTrace.ts";

test("startup diagnostics preserve operation result/error and cannot retry on sink failure", async () => {
  let calls = 0;
  const trace = new StartupTrace(true, () => { throw Error("sink unavailable"); });
  const value = {};
  assert.equal(await trace.measure("tasks-open", async () => { calls++; return value; }), value);
  const failure = Error("private path/token/content must never be logged");
  await assert.rejects(trace.measure("tasks-open", async () => { calls++; throw failure; }), error => error === failure);
  trace.point("execution-ready");
  assert.equal(calls, 2);
});

test("disabled startup diagnostics have no sink/clock effects and keep rejection identity", async () => {
  let calls = 0;
  const trace = new StartupTrace(false, () => { throw Error("unexpected sink"); }, () => { throw Error("unexpected clock"); });
  trace.point("module-ready");
  assert.equal(await trace.measure("configuration-open", async () => { calls++; return 7; }), 7);
  const failure = Error("original");
  await assert.rejects(trace.measure("tasks-open", async () => { calls++; throw failure; }), error => error === failure);
  assert.equal(calls, 2);
});

test("only module readiness includes time since Node started, independent of the trace origin", () => {
  const lines: string[] = [];
  let clock = 317;
  const trace = new StartupTrace(true, line => lines.push(line), () => clock);
  trace.point("module-ready");
  clock += 21;
  trace.point("intake-listening");
  const [ready, listening] = lines.map(line => JSON.parse(line));
  assert.equal(ready.processMs, 317);
  assert.equal(ready.elapsedMs, 0);
  assert.equal(listening.elapsedMs, 21);
  assert.equal("processMs" in listening, false);
});

test("nested diagnostics distinguish readiness, spans and failures without serializing operation data", async () => {
  const lines: string[] = []; let at = 100;
  const trace = new StartupTrace(true, line => lines.push(line), () => at);
  trace.point("http-listening");
  const privateValue = { path: "private", token: "secret" };
  await assert.rejects(trace.measure("versioned-open", async () => {
    at += 10;
    await trace.measure("versioned-runtime-audit", async () => { at += 20; return privateValue; });
    at += 5; throw Error(JSON.stringify(privateValue));
  }));
  trace.point("execution-ready");
  const rows = lines.map(line => JSON.parse(line));
  assert.deepEqual(rows.filter(row => row.event === "finish").map(row => [row.phase,row.span,row.durationMs,row.outcome]),
    [["versioned-runtime-audit",2,20,"returned"],["versioned-open",1,35,"threw"]]);
  assert.equal(rows[0].phase,"http-listening"); assert.equal(rows.at(-1).elapsedMs,35);
  assert.ok(lines.every(line => !/private|secret|token|path/.test(line)));
  assert.ok(rows.every(row => row.schema === "negi-startup-trace/1"));
});

test("only the failing startup operation identifies its innermost phase, even without tracing", async () => {
  for (const enabled of [false, true]) {
    const trace = new StartupTrace(enabled, () => {});
    const problem = Object.freeze(new Error("private data"));
    await assert.rejects(trace.measure("versioned-open", () =>
      trace.measure("versioned-runtime-audit", async () => { throw problem; })), e => e === problem);
    assert.equal(trace.failurePhase(problem), "versioned-runtime-audit");
    assert.equal(trace.failurePhase(new Error("private data")), undefined);
    assert.equal(trace.failurePhase("versioned-open"), undefined);
  }
});
