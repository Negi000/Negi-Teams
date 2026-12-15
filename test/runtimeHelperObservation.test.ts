import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { observeRuntimeHelper } from "../src/server/orchestration/runtimeHelperObservation.ts";

function child() {
  const process = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill(): boolean; kills: number };
  process.stdin = new PassThrough(); process.stdout = new PassThrough(); process.stderr = new PassThrough(); process.kills = 0;
  process.kill = () => { process.kills++; return true; };
  return process;
}
test("readonly timeout requests termination but observation settles only at actual child close", async () => {
  const process = child(); let settled = false;
  const observed = observeRuntimeHelper(process as unknown as ChildProcessWithoutNullStreams, "{}\n", true, 10);
  void observed.then(() => { settled = true; }, () => { settled = true; });
  await new Promise(resolve => setTimeout(resolve, 25)); assert.equal(process.kills, 1); assert.equal(settled, false);
  process.emit("close", 1); await assert.rejects(observed, /timed out/);
});
test("paired output budget allows both original read limits and still waits for close on overflow", async () => {
  const process = child(); const observed = observeRuntimeHelper(process as unknown as ChildProcessWithoutNullStreams, "{}\n", true, 1000, 16_001_024);
  process.stdout.write("x".repeat(8_000_001)); assert.equal(process.kills, 0);
  process.stdout.write("x".repeat(8_001_024)); assert.equal(process.kills, 1);
  let settled = false; void observed.catch(() => { settled = true; });
  await Promise.resolve(); assert.equal(settled, false); process.emit("close", 1); await assert.rejects(observed, /output limit/);
});

test("an audit result cannot be accepted before replay has confirmed", async () => {
  const process = child();
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  let sent = "";
  process.stdin.on("data", chunk => { sent += chunk; });
  const observed = observeRuntimeHelper(process as unknown as ChildProcessWithoutNullStreams, "{}\n", true, 1000, 24_000, () => gate);
  try {
    process.stdout.write("{}\n");
    process.emit("close", 0);
    await assert.rejects(observed, /helper exited before replay confirmation/);
  } finally { resume(); }
  await gate;
  assert.equal(sent, "{}\n");
});

test("the framed audit deadline starts after replay and still waits for process exit", async () => {
  const process = child();
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const observed = observeRuntimeHelper(process as unknown as ChildProcessWithoutNullStreams, "{}\n", true, 10, 24_000, () => gate);
  let settled = false;
  void observed.then(() => { settled = true; }, () => { settled = true; });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(process.kills, 0);
  resume();
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(process.kills, 1);
  assert.equal(settled, false);
  process.emit("close", 1);
  await assert.rejects(observed, /timed out/);
});
