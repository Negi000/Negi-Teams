import assert from "node:assert/strict";
import { test } from "node:test";
import { Task3NativeSamplingTrace } from "../src/server/orchestration/task3NativeSamplingTrace.ts";

test("Task3 keeps exact bounded stderr markers across Windows pipe chunks", () => {
  const trace = new Task3NativeSamplingTrace();
  assert.equal(trace.observe(Buffer.from("private data\nNEGI_TASK3_PHASE turn-")), true);
  assert.deepEqual(trace.snapshot(), []);
  trace.observe(Buffer.from("entered\r"));
  trace.observe(Buffer.from("\nNEGI_TASK3_PHASE https-attempt private data\nNEGI_TASK3_PHASE request-owned\n"));
  const snapshot = trace.snapshot();
  assert.deepEqual(snapshot, ["turn-entered", "request-owned"]);
  assert.ok(Object.isFrozen(snapshot));
  trace.observe(Buffer.from("NEGI_TASK3_PHASE https-attempt\n".repeat(32)));
  assert.equal(trace.snapshot().length, 32);
  assert.equal(snapshot.length, 2);
});

test("Task3 still rejects stderr overflow after filling the marker limit", () => {
  const trace = new Task3NativeSamplingTrace();
  const markers = Buffer.from("NEGI_TASK3_PHASE first-event\n".repeat(32));
  assert.equal(trace.observe(markers), true);
  assert.equal(trace.observe(Buffer.alloc(65_536 - markers.length)), true);
  assert.equal(trace.observe(Buffer.from("\nNEGI_TASK3_PHASE https-opened\n")), false);
  assert.deepEqual(trace.snapshot(), Array(32).fill("first-event"));
});
