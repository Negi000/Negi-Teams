import assert from "node:assert/strict";
import { mkdtemp, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { createGuardedAppServerClient, type AppServerConnectionGuard } from "../src/server/master/guardedAppServerClient.ts";
import { AppServerRemoteError } from "../src/server/master/appServerTransport.ts";
import { AppServerProcess } from "../src/server/master/appServerProcess.ts";
import { WindowsProcessTree } from "../src/server/master/windowsProcessTree.ts";
import { verifyResidentDiagnosticRuntimePackage } from "../src/server/master/residentDiagnosticRuntimePackage.ts";
import type { AppServerClientOptions } from "../src/server/master/appServerClient.ts";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve };
}
const tick = () => new Promise<void>(yes => setImmediate(yes));
async function flush() { for (let n = 0; n < 6; n++) await tick(); }
function fixture(options: AppServerClientOptions = {}) {
  const input = new PassThrough(), output = new PassThrough();
  const wire: any[] = []; let buffer = "", valid = true, renews = 0, invalidations = 0;
  let hook = async () => {}, responder = (message: any) => {
    const result = message.method === "initialize" ? { userAgent: "synthetic-guarded" } :
      message.method === "model/list" ? { data: [{ model: "synthetic", supportedReasoningEfforts: [{ reasoningEffort: "medium" }], inputModalities: ["text"] }], nextCursor: null } :
      message.method === "thread/start" ? { thread: { id: "thread-1" }, model: "synthetic", modelProvider: "fixture" } :
      message.method === "turn/start" ? { turn: { id: "turn-1", status: "inProgress" } } : {};
    input.write(JSON.stringify({ id: message.id, result }) + "\n");
  };
  output.on("data", chunk => {
    buffer += chunk.toString(); let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const message = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1); wire.push(message);
      if (message.method && message.id !== undefined) responder(message);
    }
  });
  const guard: AppServerConnectionGuard = {
    async renew() { renews++; await hook(); },
    assertLive() { if (!valid) throw Error("synthetic detached connection"); },
    revoke() { valid = false; },
  };
  const connection = createGuardedAppServerClient(input, output, guard, { transportTimeoutMs: 500, ...options }, () => { invalidations++; });
  return { connection, input, output, wire, guard, renews: () => renews, invalidations: () => invalidations,
    hook(value: () => Promise<void>) { hook = value; }, responder(value: typeof responder) { responder = value; },
    send(value: unknown) { input.write(JSON.stringify(value) + "\n"); },
    close() { connection.beginShutdown(); connection.close(); input.destroy(); output.destroy(); },
  };
}
async function ready(f: ReturnType<typeof fixture>) {
  const client = f.connection.client; await client.initialize(); await client.discoverModels();
  await client.startThread({ cwd: process.cwd(), model: "synthetic", sandbox: "read-only",
    dynamicTools: [{ type: "function", name: "negi_read_task", description: "synthetic", inputSchema: { type: "object" } }] });
  await client.startTurn("synthetic", "medium");
}
function tool(id: string, callId = id) {
  return { id, method: "item/tool/call", params: { threadId: "thread-1", turnId: "turn-1", callId,
    tool: "negi_read_task", arguments: {} } };
}

test("fresh proof brackets the ordinary RPC before a result becomes usable", async () => {
  const f = fixture(), before = deferred(), after = deferred(); let n = 0, initialized = false;
  f.hook(async () => { if (++n === 1) await before.promise; else await after.promise; });
  try {
    const pending = f.connection.client.initialize().then(() => { initialized = true; });
    await flush(); assert.equal(f.wire.length, 0);
    before.resolve(); await flush(); assert.equal(f.wire[0].method, "initialize"); assert.equal(initialized, false);
    after.resolve(); await pending; assert.equal(initialized, true); assert.equal(f.renews(), 2);
    assert.equal(f.wire[1].method, "initialized");
  } finally { before.resolve(); after.resolve(); f.close(); }
});

test("failed pre-write proof sends no RPC, never falls back and invalidates once", async () => {
  const f = fixture(); f.hook(async () => { throw Error("synthetic private details"); });
  try {
    await assert.rejects(f.connection.client.initialize(), /could not be verified/);
    await assert.rejects(f.connection.client.initialize()); assert.equal(f.wire.length, 0);
    assert.equal(f.invalidations(), 1); assert(f.connection.failure());
  } finally { f.close(); }
});

test("failed post-response proof rejects metadata and sends no initialized notification", async () => {
  const f = fixture(); let n = 0; f.hook(async () => { if (++n === 2) throw Error("post proof lost"); });
  try {
    await assert.rejects(f.connection.client.initialize(), /could not be verified/);
    assert.deepEqual(f.wire.map(row => row.method), ["initialize"]); assert.equal(f.invalidations(), 1);
  } finally { f.close(); }
});

test("a known remote rejection receives a fresh check and keeps the connection usable", async () => {
  const f = fixture();
  try {
    await f.connection.client.initialize(); let requests = 0;
    f.responder(message => { requests++; f.send({ id: message.id, error: { code: -32602, message: "synthetic rejected" } }); });
    await assert.rejects(f.connection.client.discoverModels(), AppServerRemoteError);
    assert.equal(f.renews(), 4); assert.equal(f.connection.failure(), null); assert.equal(f.invalidations(), 0);
    await assert.rejects(f.connection.client.discoverModels(), AppServerRemoteError); assert.equal(requests, 2);
  } finally { f.close(); }
});

test("timeout remains unknown, invalidates the original owner and never retries", async () => {
  const f = fixture({ transportTimeoutMs: 15 }); f.responder(() => {});
  try {
    await assert.rejects(f.connection.client.initialize(), /could not be verified/);
    assert.equal(f.wire.length, 1); assert.equal(f.invalidations(), 1); assert(f.connection.failure());
  } finally { f.close(); }
});

test("initialized write failure invalidates the owner even without a later stream error", async t => {
  const f = fixture(); let n = 0;
  f.hook(async () => { if (++n === 2) t.mock.method(f.output, "write", () => { throw Error("synthetic write failure"); }); });
  try {
    await assert.rejects(f.connection.client.initialize(), /could not be verified/);
    assert(f.connection.failure()); assert.equal(f.invalidations(), 1);
  } finally { f.close(); }
});

test("a flood of queued server replies is bounded and cannot resume after invalidation", async () => {
  const f = fixture(), release = deferred();
  try {
    await f.connection.client.initialize(); f.hook(async () => { await release.promise; });
    for (let n = 0; n < 257; n++) f.send({ id: "reject-" + n, method: "unsupported/call", params: {} });
    await flush(); assert(f.connection.failure()); assert.equal(f.invalidations(), 1);
    release.resolve(); await flush(); assert(!f.wire.some(row => typeof row.id === "string" && row.id.startsWith("reject-")));
  } finally { release.resolve(); await flush(); f.close(); }
});

test("unsolicited idle EOF and public codec close invalidate even without a pending RPC", async () => {
  for (const action of ["eof", "close", "tree-exit"] as const) {
    const f = fixture();
    try {
      await f.connection.client.initialize();
      if (action === "eof") f.input.end();
      else if (action === "close") f.connection.client.close(Error("unexpected"));
      else f.connection.processExited();
      await flush(); assert(f.connection.failure()); assert.equal(f.invalidations(), 1);
      f.connection.beginShutdown(); assert(f.connection.failure());
    } finally { f.close(); }
  }
});

test("an explicit owner stop remains clean when no earlier proof was lost", async () => {
  const f = fixture();
  await f.connection.client.initialize(); f.connection.beginShutdown(); f.input.end(); await flush(); f.connection.processExited();
  assert.equal(f.connection.failure(), null); assert.equal(f.invalidations(), 0); f.close();
});

test("a throwing close observer cannot skip invalidation and original-owner cleanup", async () => {
  for (const action of ["eof", "close"] as const) {
    const f = fixture({ onClose() { throw Error("synthetic observer failure"); } });
    try {
      await f.connection.client.initialize();
      if (action === "eof") f.input.end(); else f.connection.client.close(Error("unexpected"));
      await flush(); assert(f.connection.failure()); assert.equal(f.invalidations(), 1);
    } finally { f.close(); }
  }
});

test("parallel callbacks serialize fresh native probes without serializing host work", async () => {
  const work = deferred(), entered = deferred(); let called = 0, probing = false;
  const f = fixture({ onDynamicToolCall: async () => { if (++called === 2) entered.resolve(); await work.promise; return { success: true, text: "synthetic" }; } });
  try {
    await ready(f); const baseline = f.renews();
    f.hook(async () => { assert.equal(probing, false); probing = true; await tick(); probing = false; });
    f.send(tool("a")); f.send(tool("b")); await entered.promise;
    assert.equal(called, 2); assert(!f.wire.some(row => row.id === "a" || row.id === "b"));
    work.resolve(); await flush();
    assert.equal(f.wire.filter(row => row.id === "a" || row.id === "b").length, 2);
    assert.equal(f.renews() - baseline, 6); assert.equal(f.connection.failure(), null);
  } finally { work.resolve(); await flush(); f.close(); }
});

test("tool side effects wait for fresh proof and stale post-work proof sends no result", async () => {
  let calls = 0; const before = deferred(), f = fixture({ onDynamicToolCall: async () => { calls++; return { success: true, text: "synthetic" }; } });
  try {
    await ready(f); let n = 0; f.hook(async () => { if (++n === 1) await before.promise; else throw Error("lost after work"); });
    f.send(tool("tool")); await flush(); assert.equal(calls, 0); before.resolve(); await flush();
    assert.equal(calls, 1); assert(!f.wire.some(row => row.id === "tool")); assert(f.connection.failure());
  } finally { before.resolve(); await flush(); f.close(); }
});

test("a turn completed during the pre-work proof cannot begin a stale tool operation", async () => {
  let calls = 0; const before = deferred(), f = fixture({ onDynamicToolCall: async () => { calls++; return { success: true, text: "unexpected" }; } });
  try {
    await ready(f); f.hook(async () => { await before.promise; });
    f.send(tool("late")); await flush();
    f.send({ method: "turn/completed", params: { threadId: "thread-1", turn: { id: "turn-1", status: "completed", items: [] } } });
    before.resolve(); await flush(); assert.equal(calls, 0); assert(f.connection.failure()); assert.equal(f.invalidations(), 1);
  } finally { before.resolve(); await flush(); f.close(); }
});

test("a cached duplicate tool reply gets a new proof without repeating host side effects", async () => {
  let calls = 0; const f = fixture({ onDynamicToolCall: async () => { calls++; return { success: true, text: "synthetic" }; } });
  try {
    await ready(f); f.send(tool("first", "same-call")); await flush(); const proofs = f.renews();
    f.send(tool("duplicate", "same-call")); await flush();
    assert.equal(calls, 1); assert.equal(f.renews(), proofs + 1); assert(f.wire.some(row => row.id === "duplicate"));
  } finally { f.close(); }
});

test("a failed first queued proof prevents all waiting callbacks from doing host work", async () => {
  let calls = 0; const release = deferred(), f = fixture({ onDynamicToolCall: async () => { calls++; return { success: true, text: "unexpected" }; } });
  try {
    await ready(f); let probes = 0; f.hook(async () => { probes++; await release.promise; throw Error("synthetic fail"); });
    f.send(tool("one")); f.send(tool("two")); await flush(); release.resolve(); await flush();
    assert.equal(probes, 1); assert.equal(calls, 0); assert.equal(f.invalidations(), 1);
  } finally { release.resolve(); await flush(); f.close(); }
});

test("an RPC and a callback can overlap without reusing or colliding native challenges", async () => {
  let calls = 0, probing = false;
  const f = fixture({ onDynamicToolCall: async () => { calls++; return { success: true, text: "synthetic" }; } });
  try {
    await ready(f); const before = f.renews();
    f.hook(async () => { assert.equal(probing, false); probing = true; await tick(); probing = false; });
    const request = f.connection.client.discoverModels(); f.send(tool("overlap"));
    await request; await flush(); assert.equal(calls, 1); assert.equal(f.renews() - before, 5);
    assert(f.wire.some(row => row.id === "overlap")); assert.equal(f.connection.failure(), null);
  } finally { await flush(); f.close(); }
});

test("copied proof data and detached streams cannot bind the contained connection", async t => {
  let stops = 0;
  const fake = { child: { stdout: new PassThrough(), stdin: new PassThrough(), stderr: new PassThrough() },
    proof: { schema: "negi-windows-root-launch/3" }, stop: async () => { stops++; } } as unknown as WindowsProcessTree;
  t.mock.method(WindowsProcessTree, "launch", async () => fake);
  await assert.rejects(AppServerProcess.launchContained({ executable: process.execPath, args: [], cwd: process.cwd(), rootAttestation: {
    abi: "synthetic", descriptor: "synthetic", imageSha256: "1".repeat(64) } }, process.cwd()), /cannot bind/);
  assert.equal(stops, 1);
});

test("ordinary client binds the pinned native child and preserves clean and unexpected Job exits", { skip: process.platform !== "win32" }, async t => {
  const verified = await verifyResidentDiagnosticRuntimePackage(), profile = verified.profile;
  const root = await mkdtemp(join(tmpdir(), "negi-bound-native-"));
  const original = WindowsProcessTree.launch; let captured: WindowsProcessTree | null = null;
  t.mock.method(WindowsProcessTree, "launch", async (value: Parameters<typeof WindowsProcessTree.launch>[0]) => {
    captured = await original.call(WindowsProcessTree, value); return captured;
  });
  for (const mode of ["requested", "codec-close", "eof"] as const) {
    const run = join(root, mode), home = join(run, "home"), evidence = join(run, "evidence");
    await mkdir(run); await mkdir(home); await mkdir(evidence);
    const owner = await AppServerProcess.launchContained({ executable: profile.executable, args: [...profile.args], cwd: home,
      env: { CODEX_HOME: home, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home,
        SystemRoot: "C:\\Windows", WINDIR: "C:\\Windows", PATH: "C:\\Windows\\System32;C:\\Windows" },
      rootAttestation: { abi: profile.abi, descriptor: profile.descriptor, imageSha256: profile.imageSha256 } }, evidence);
    try {
      await owner.client.initialize();
      if (mode === "eof") await assert.rejects(owner.stop(120_001), /stop grace invalid/);
      if (mode === "codec-close") owner.client.close(Error("synthetic unexpected codec closure"));
      else if (mode === "eof") { assert(captured); (captured as WindowsProcessTree).child.stdin.end(); await owner.exited; }
      else await assert.rejects(owner.client.discoverModels(), AppServerRemoteError); // Fixed diagnostic host rejects before provider dispatch.
      const exit = await owner.stop();
      assert.equal(exit.treeReceipt?.activeProcesses, 0);
      if (mode !== "requested") assert(exit.error); else assert.equal(exit.error, null);
    } finally { await owner.stop(); }
  }
  // Keep real native Job evidence on D; no account, turn/start or model request.
});
