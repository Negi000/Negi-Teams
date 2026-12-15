import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { AppServerProcess, type AppServerExit } from "../src/server/master/appServerProcess.ts";
import { CodexAppServerBrain } from "../src/server/master/codexAppServerBrain.ts";
import type { MasterBrainStartOptions, MasterEvent } from "../src/server/master/brain.ts";
import { WindowsProcessTree, type ContainedProcessOptions } from "../src/server/master/windowsProcessTree.ts";

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const input: MasterBrainStartOptions = { cwd: process.cwd(), model: "synthetic-astra", extraArgs: [],
  permissionMode: null, systemPrompt: null, resumeSessionId: null, controlMcp: null, mcpConfigPath: null };
const brainOptions = { executable: process.execPath, args: [] as string[], effort: "medium", turnTimeoutMs: 1000 };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
async function events(brain: CodexAppServerBrain): Promise<MasterEvent[]> {
  const result: MasterEvent[] = []; for await (const event of brain.events()) result.push(event); return result;
}

/** A process owner with observable drain, without spawning any provider. */
function owned(stopFailure?: Error) {
  const exit = deferred<AppServerExit>(), entered = deferred<void>(), finish = deferred<void>();
  const calls = { stop: 0, initialize: 0, catalog: 0, thread: 0 };
  const client = {
    currentThread: null as { threadId: string } | null,
    initialize: async () => { calls.initialize++; },
    discoverModels: async () => { calls.catalog++; return [{ model: "synthetic-astra", efforts: ["medium"], inputModalities: ["text"] }]; },
    startThread: async () => {
      calls.thread++; client.currentThread = { threadId: "synthetic-thread" };
      return { threadId: "synthetic-thread", requestedModel: "synthetic-astra", resolvedModel: "synthetic-astra", modelProvider: "fixture", rerouted: false };
    },
  };
  const process = { client, pid: 12345, exited: exit.promise, stop: async () => {
    calls.stop++; entered.resolve(); await finish.promise;
    if (stopFailure) throw stopFailure;
    const result: AppServerExit = { code: 0, signal: null, error: null, stderrBytes: 0 }; exit.resolve(result); return result;
  } } as unknown as AppServerProcess;
  return { process, calls, entered: entered.promise, finish: () => finish.resolve(), exit };
}

test("stop during async launch waits for the same late process and its terminal drain", async () => {
  const factory = deferred<AppServerProcess>(), entered = deferred<void>(), owner = owned(); let launches = 0;
  let signal: AbortSignal | undefined;
  const brain = new CodexAppServerBrain({ ...brainOptions, launch: async options => { signal = options.signal; launches++; entered.resolve(); return factory.promise; } });
  const starting = brain.start(input), rejected = assert.rejects(starting, /stopped during App Server launch/);
  await entered.promise;
  let stopped = false;
  const stopping = brain.stop().then(() => { stopped = true; }), secondStop = brain.stop();
  assert.equal(signal?.aborted, true);
  await tick(); assert.equal(stopped, false); assert.equal(brain.pid, null);
  await assert.rejects(brain.start(input), /already started/);
  factory.resolve(owner.process); await owner.entered;
  assert.equal(stopped, false); assert.equal(owner.calls.initialize, 0); assert.equal(owner.calls.catalog, 0); assert.equal(owner.calls.thread, 0);
  owner.finish(); await Promise.all([stopping, secondStop, rejected]);
  assert.equal(owner.calls.stop, 1); assert.equal(launches, 1);
  assert(!(await events(brain)).some(event => event.kind === "session"));
});

test("an async factory rejection does not fall back or create a session", async () => {
  const factory = deferred<AppServerProcess>(), entered = deferred<void>(); let launches = 0;
  const brain = new CodexAppServerBrain({ ...brainOptions, launch: async () => { launches++; entered.resolve(); return factory.promise; } });
  const starting = assert.rejects(brain.start(input), /owned factory rejected/); await entered.promise;
  factory.reject(Error("owned factory rejected")); await starting; await brain.stop();
  assert.equal(launches, 1); assert.equal(brain.pid, null); assert.equal(brain.sessionId(), null);
  assert(!(await events(brain)).some(event => event.kind === "session"));
});

test("stop drains a rejecting in-flight factory without replacing its startup error", async () => {
  const factory = deferred<AppServerProcess>(), entered = deferred<void>(); let launches = 0;
  const brain = new CodexAppServerBrain({ ...brainOptions, launch: async () => { launches++; entered.resolve(); return factory.promise; } });
  const starting = assert.rejects(brain.start(input), /factory cleaned up/); await entered.promise;
  let stopped = false; const stopping = brain.stop().then(() => { stopped = true; }); await tick(); assert.equal(stopped, false);
  factory.reject(Error("factory cleaned up")); await Promise.all([starting, stopping]);
  assert.equal(launches, 1); assert.equal(brain.sessionId(), null);
});

test("failure to stop a late process remains a failure and never publishes readiness", async () => {
  const failure = Error("owned process exit remains unproven"), owner = owned(failure), factory = deferred<AppServerProcess>(), entered = deferred<void>();
  const brain = new CodexAppServerBrain({ ...brainOptions, launch: async () => { entered.resolve(); return factory.promise; } });
  const starting = assert.rejects(brain.start(input), error => error === failure); await entered.promise;
  const stopping = assert.rejects(brain.stop(), error => error === failure); factory.resolve(owner.process); await owner.entered;
  owner.finish(); await Promise.all([starting, stopping]);
  await assert.rejects(brain.stop(), error => error === failure);
  assert.equal(owner.calls.stop, 1); assert.equal(owner.calls.initialize, 0); assert.equal(owner.calls.thread, 0);
  assert.equal(brain.sessionId(), null);
});

test("an explicit retry after a clean factory rejection drains its new owner instead of reusing the old stop", async () => {
  const first = deferred<AppServerProcess>(), entered = deferred<void>(), owner = owned(); let launches = 0;
  const brain = new CodexAppServerBrain({ ...brainOptions, launch: async () => {
    if (++launches === 1) { entered.resolve(); return first.promise; } return owner.process;
  } });
  const starting = assert.rejects(brain.start(input), /first factory cleaned up/); await entered.promise;
  const stopping = brain.stop(); first.reject(Error("first factory cleaned up")); await Promise.all([starting, stopping]);
  await brain.start(input); assert.equal(brain.sessionId(), "synthetic-thread");
  const secondStop = brain.stop(); await tick(); assert.equal(owner.calls.stop, 1); owner.finish(); await secondStop;
  assert.equal(launches, 2);
});

test("production tool hold rejects before an async process factory or storage participant", async () => {
  let launches = 0, storage = 0;
  const brain = new CodexAppServerBrain({ ...brainOptions, toolPolicy: "registered-tools-only",
    launch: async () => { launches++; throw Error("must not launch"); },
    admission: { reserve: async () => { throw Error("must not reserve"); }, assertIdle: async () => { storage++; } } });
  await assert.rejects(brain.start(input), /ツール制限を強制できない/); await brain.stop();
  assert.equal(launches, 0); assert.equal(storage, 0); assert.equal(brain.pid, null);
});

test("contained wrapper forwards the cancellation and root-attestation contract without inheriting control-plane secrets", async t => {
  const controller = new AbortController(), sentinel = { expected: "synthetic-no-launch-contract" } as unknown as ContainedProcessOptions["rootAttestation"];
  let captured: ContainedProcessOptions | null = null;
  t.mock.method(WindowsProcessTree, "launch", async (options: ContainedProcessOptions) => { captured = options; throw Error("synthetic refusal before launch"); });
  await assert.rejects(AppServerProcess.launchContained({ executable: process.execPath, args: [], cwd: process.cwd(), signal: controller.signal,
    rootAttestation: sentinel, env: { HOME: "synthetic-owned-home", EBI_AUTH_TOKEN: "must-not-inherit", OPENAI_API_KEY: "transport-not-selected-here" } }, process.cwd()), /synthetic refusal before launch/);
  assert(captured); const observed = captured as ContainedProcessOptions;
  assert.equal(observed.signal, controller.signal); assert.equal(observed.rootAttestation, sentinel); assert.equal(observed.trustedRoot, process.cwd());
  assert.equal(observed.env.EBI_AUTH_TOKEN, undefined); assert.equal(observed.env.HOME, "synthetic-owned-home");
});

test("plain process launch rejects an attestation requirement instead of silently bypassing containment", () => {
  const requirement = {} as NonNullable<ContainedProcessOptions["rootAttestation"]>;
  assert.throws(() => AppServerProcess.launch({ executable: process.execPath, args: ["-e", "throw Error('must not launch')"], cwd: process.cwd(), rootAttestation: requirement }), /requires a contained/);
});

// A real Node child speaks only this synthetic protocol, with no credentials,
// provider, account, tool execution or model turn.
const fixture = String.raw`
const fs=require('node:fs');let input='';
process.stdin.on('data',chunk=>{input+=chunk;let end;while((end=input.indexOf('\n'))>=0){
const message=JSON.parse(input.slice(0,end));input=input.slice(end+1);fs.appendFileSync(process.argv[1],message.method+'\n');
if(message.id===undefined)continue;
const result=message.method==='initialize'?{userAgent:'synthetic-async-launch'}:
message.method==='model/list'?{data:[{model:'synthetic-astra',supportedReasoningEfforts:[{reasoningEffort:'medium'}],inputModalities:['text']}],nextCursor:null}:
message.method==='thread/start'?{thread:{id:'synthetic-thread'},model:'synthetic-astra',modelProvider:'fixture'}:{};
process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,result})+'\n');
}});`;

test("normal brain startup awaits an async host factory before speaking its synthetic stdio protocol", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-async-brain-")), wire = join(root, "wire.txt");
  const release = deferred<void>(), entered = deferred<void>(); let launches = 0, owner: AppServerProcess | null = null;
  const brain = new CodexAppServerBrain({ ...brainOptions, args: ["-e", fixture, wire], launch: async options => {
    launches++; entered.resolve(); await release.promise; owner = AppServerProcess.launch(options); return owner;
  } });
  try {
    const starting = brain.start({ ...input, cwd: root }); await entered.promise;
    assert.equal(brain.sessionId(), null); assert.equal(brain.pid, null);
    release.resolve(); await starting;
    assert.equal(brain.sessionId(), "synthetic-thread"); assert.equal(launches, 1);
    const methods = (await readFile(wire, "utf8")).trim().split("\n");
    assert(methods.includes("initialize")); assert(methods.includes("model/list")); assert(methods.includes("thread/start")); assert(!methods.includes("turn/start"));
    await brain.stop(); assert(owner); await (owner as AppServerProcess).exited;
    assert.equal((await events(brain)).filter(event => event.kind === "session").length, 1);
  } finally {
    release.resolve(); await brain.stop();
    const child = relative(tmpdir(), resolve(root));
    assert(!isAbsolute(child) && !child.startsWith("..") && child.startsWith("negi-async-brain-") && !child.includes(sep));
    await rm(root, { recursive: true, force: true });
  }
});

test("normal brain can own an async Windows-contained synthetic process and drain its actual Job", { skip: process.platform !== "win32" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-async-brain-")), wire = join(root, "wire.txt");
  let owner: AppServerProcess | null = null;
  const brain = new CodexAppServerBrain({ ...brainOptions, args: ["-e", fixture, wire], launch: async options => {
    owner = await AppServerProcess.launchContained(options, root); return owner;
  } });
  try {
    await brain.start({ ...input, cwd: root }); assert.equal(brain.sessionId(), "synthetic-thread"); assert(owner);
    const process = owner as AppServerProcess; assert(process.treeIdentity); assert.equal(brain.pid, process.pid);
    await brain.stop(); const exit = await process.exited;
    assert.equal(exit.treeReceipt?.activeProcesses, 0); assert.equal(exit.error, null);
    const methods = (await readFile(wire, "utf8")).trim().split("\n"); assert(!methods.includes("turn/start"));
  } finally {
    await brain.stop();
    const child = relative(tmpdir(), resolve(root));
    assert(!isAbsolute(child) && !child.startsWith("..") && child.startsWith("negi-async-brain-") && !child.includes(sep));
    await rm(root, { recursive: true, force: true });
  }
});
