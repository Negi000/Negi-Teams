import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { AppServerLaunchHeldError, AppServerProcess, type AppServerExit, type AppServerProcessOptions, type AppServerProcessOwner } from "../src/server/master/appServerProcess.ts";
import { CodexAppServerBrain } from "../src/server/master/codexAppServerBrain.ts";
import type { MasterBrainStartOptions } from "../src/server/master/brain.ts";
import { createResidentMasterContainedLauncher, RESIDENT_MASTER_MANAGED_CONFIG } from "../src/server/master/residentMasterLauncher.ts";

const input: MasterBrainStartOptions = { cwd: process.cwd(), model: "synthetic-astra", extraArgs: [],
  permissionMode: null, systemPrompt: null, resumeSessionId: null, controlMcp: null, mcpConfigPath: null };
const options: AppServerProcessOptions = { executable: process.execPath, args: [], cwd: process.cwd() };
const win = { skip: process.platform !== "win32" };
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "negi-owned-home-")), runtimeRoot = join(root, "runtime"), cwd = join(root, "checkout");
  await mkdir(runtimeRoot); await mkdir(cwd);
  return { root, runtimeRoot, cwd, namespace: join(runtimeRoot, "master-fixture"), lock: join(runtimeRoot, "master-fixture.lock") };
}
async function clean(root: string) {
  const child = relative(resolve(tmpdir()), resolve(root));
  assert(!isAbsolute(child) && child.startsWith("negi-owned-home-") && !child.includes(sep));
  await rm(resolve(root), { recursive: true, force: true });
}
function factory(runtimeRoot: string | null, args: string[] = []) {
  return createResidentMasterContainedLauncher({ runtimeRoot, masterId: "fixture", executable: process.execPath, args });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve };
}
// These owners simulate lifecycle results only; they attest no real process.
function syntheticOwner() {
  const terminal = deferred<AppServerExit>();
  const exit = { code: 0, signal: null, error: null, stderrBytes: 0,
    treeReceipt: { activeProcesses: 0 } } as AppServerExit;
  return { terminal, owner: { client: {}, pid: 123, exited: terminal.promise, stop: async () => {
    terminal.resolve(exit); return exit;
  } } as unknown as AppServerProcess };
}

test("resident factory construction is inert and missing root never falls back", win, async t => {
  let calls = 0;
  t.mock.method(AppServerProcess, "launchContained", async () => { calls++; throw Error("unexpected"); });
  const launch = factory(null);
  await assert.rejects(launch(options), /NEGI_MASTER_RUNTIME_ROOT/); assert.equal(calls, 0);
  assert.throws(() => factory("relative"), /絶対パス/);
  assert.throws(() => createResidentMasterContainedLauncher({ runtimeRoot: null, masterId: "../other", executable: process.execPath, args: [] }));
});

test("preaborted or changed launch cannot prepare a HOME or create a child", win, async t => {
  const f = await fixture(); let calls = 0;
  t.mock.method(AppServerProcess, "launchContained", async () => { calls++; throw Error("unexpected"); });
  try {
    const launch = factory(f.runtimeRoot), controller = new AbortController(); controller.abort();
    await assert.rejects(launch({ ...options, cwd: f.cwd, signal: controller.signal }), /取り消し/);
    await assert.rejects(launch({ ...options, cwd: f.cwd, args: ["other"] }), /登録していない/);
    await assert.rejects(launch({ ...options, cwd: f.cwd, rootAttestation: {} as NonNullable<AppServerProcessOptions["rootAttestation"]> }), /登録していない/);
    assert.deepEqual(await readdir(f.runtimeRoot), []); assert.equal(calls, 0);
  } finally { await clean(f.root); }
});

test("runtime and repository overlap is rejected before writes", win, async () => {
  const f = await fixture();
  try {
    await assert.rejects(factory(f.runtimeRoot)({ ...options, cwd: f.runtimeRoot }), /作業場所から分けて/);
    assert.deepEqual(await readdir(f.runtimeRoot), []);
  } finally { await clean(f.root); }
});

test("owned HOME persists, temporary paths rotate, and ambient secrets never enter child env", win, async t => {
  const f = await fixture(), captures: AppServerProcessOptions[] = [];
  t.mock.method(AppServerProcess, "launchContained", async (value: AppServerProcessOptions) => {
    captures.push(value); return syntheticOwner().owner;
  });
  try {
    const launch = factory(f.runtimeRoot);
    const first = await launch({ ...options, cwd: f.cwd, env: { OPENAI_API_KEY: "synthetic-poison", HOME: "C:\\foreign", EBI_AUTH_TOKEN: "synthetic-poison" } });
    const env = captures[0].env!;
    assert.equal(env.CODEX_HOME, join(f.namespace, "home")); assert.equal(env.HOME, env.CODEX_HOME);
    for (const key of ["OPENAI_API_KEY", "EBI_AUTH_TOKEN", "NODE_OPTIONS", "HTTP_PROXY"]) assert.equal(env[key], undefined);
    assert.equal(env.CODEX_APP_SERVER_MANAGED_CONFIG_PATH, join(env.CODEX_HOME!, "managed_config.toml"));
    assert.equal(await readFile(join(env.CODEX_HOME!, "config.toml"), "utf8"), RESIDENT_MASTER_MANAGED_CONFIG);
    await writeFile(join(env.CODEX_HOME!, "sessions", "preserved.json"), "synthetic-history");
    await assert.rejects(launch({ ...options, cwd: f.cwd }), /同じ統括/);
    assert.equal(captures.length, 1);
    await first.stop(); await assert.rejects(lstat(f.lock), { code: "ENOENT" });
    const second = await launch({ ...options, cwd: f.cwd });
    assert.equal(captures[1].env!.CODEX_HOME, env.CODEX_HOME);
    assert.notEqual(captures[1].env!.TEMP, env.TEMP); assert.notEqual(captures[1].cwd, captures[0].cwd);
    assert.equal(await readFile(join(env.CODEX_HOME!, "sessions", "preserved.json"), "utf8"), "synthetic-history");
    await second.stop(); await assert.rejects(lstat(f.lock), { code: "ENOENT" });
  } finally { await clean(f.root); }
});

test("unmanaged directories and changed config are preserved and rejected before launch", win, async t => {
  const f = await fixture(); let calls = 0;
  t.mock.method(AppServerProcess, "launchContained", async () => { calls++; return syntheticOwner().owner; });
  try {
    const launch = factory(f.runtimeRoot);
    await mkdir(f.namespace); await writeFile(join(f.namespace, "keep.txt"), "user data");
    await assert.rejects(launch({ ...options, cwd: f.cwd })); assert.equal(calls, 0);
    assert.equal(await readFile(join(f.namespace, "keep.txt"), "utf8"), "user data");
    await rename(f.namespace, join(f.runtimeRoot, "unmanaged-preserved"));
    await (await launch({ ...options, cwd: f.cwd })).stop();
    const config = join(f.namespace, "home", "config.toml"); await writeFile(config, "modified");
    await assert.rejects(launch({ ...options, cwd: f.cwd })); assert.equal(calls, 1);
    assert.equal(await readFile(config, "utf8"), "modified");
    await assert.rejects(lstat(f.lock), { code: "ENOENT" });
  } finally { await clean(f.root); }
});

test("redirected existing run directory is rejected without writing into its target", win, async t => {
  const f = await fixture(); let calls = 0;
  t.mock.method(AppServerProcess, "launchContained", async () => { calls++; return syntheticOwner().owner; });
  try {
    const launch = factory(f.runtimeRoot); await (await launch({ ...options, cwd: f.cwd })).stop();
    const runs = join(f.namespace, "runs"), redirected = join(f.root, "foreign");
    await rename(runs, join(f.namespace, "old-runs")); await mkdir(redirected); await symlink(redirected, runs, "junction");
    await assert.rejects(launch({ ...options, cwd: f.cwd }));
    assert.equal(calls, 1); assert.deepEqual(await readdir(redirected), []);
  } finally { await clean(f.root); }
});

test("unknown launch cleanup keeps durable fence and blocks even another factory", win, async t => {
  const f = await fixture(); let calls = 0;
  t.mock.method(AppServerProcess, "launchContained", async () => { calls++; throw Error("synthetic unknown cleanup"); });
  const launch = factory(f.runtimeRoot);
  await assert.rejects(launch({ ...options, cwd: f.cwd }), AppServerLaunchHeldError);
  assert((await lstat(f.lock)).isFile());
  await assert.rejects(factory(f.runtimeRoot)({ ...options, cwd: f.cwd }), /同じ統括/);
  assert.equal(calls, 1);
  // Keep this small synthetic held fixture and its lock for inspection.
});

test("config changed during an owned run holds stop and retains next-launch fence", win, async t => {
  const f = await fixture(); let calls = 0;
  t.mock.method(AppServerProcess, "launchContained", async () => { calls++; return syntheticOwner().owner; });
  const launch = factory(f.runtimeRoot), owner = await launch({ ...options, cwd: f.cwd });
  await writeFile(join(f.namespace, "home", "managed_config.toml"), "changed while active");
  await assert.rejects(owner.stop(), AppServerLaunchHeldError);
  assert((await owner.exited).error); assert((await lstat(f.lock)).isFile());
  await assert.rejects(launch({ ...options, cwd: f.cwd }), /同じ統括/); assert.equal(calls, 1);
});

test("native live lease blocks another process after the durable fence is renamed", win, async t => {
  const f = await fixture(); let calls = 0;
  t.mock.method(AppServerProcess, "launchContained", async () => { calls++; return syntheticOwner().owner; });
  const launch = factory(f.runtimeRoot), owner = await launch({ ...options, cwd: f.cwd });
  await rename(f.lock, f.lock + ".moved");
  await assert.rejects(launch({ ...options, cwd: f.cwd }), /同じ統括/); assert.equal(calls, 1);
  const source = `const {createResidentMasterContainedLauncher}=await import(${JSON.stringify(new URL("../src/server/master/residentMasterLauncher.ts", import.meta.url).href)});
const {AppServerProcess,AppServerLaunchHeldError}=await import(${JSON.stringify(new URL("../src/server/master/appServerProcess.ts", import.meta.url).href)});
AppServerProcess.launchContained=async()=>{process.stdout.write('UNEXPECTED');throw Error('unexpected child');};
try{await createResidentMasterContainedLauncher({runtimeRoot:process.argv[1],masterId:'fixture',executable:process.execPath,args:[]})({executable:process.execPath,args:[],cwd:process.argv[2]});process.exitCode=9;}
catch(error){if(error instanceof AppServerLaunchHeldError)process.stdout.write('HELD');else{process.stderr.write(String(error));process.exitCode=8;}}`;
  const result = await promisify(execFile)(process.execPath, ["--import", new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href,
    "--input-type=module", "-e", source, f.runtimeRoot, f.cwd], { windowsHide: true, timeout: 15000, env: process.env });
  assert.equal(result.stdout, "HELD"); assert.equal(result.stderr, "");
  await assert.rejects(owner.stop(), AppServerLaunchHeldError);
  assert((await lstat(f.lock + ".moved")).isFile());
});

test("unconfirmed native lease release retains the durable fence and blocks restart", win, async t => {
  const f = await fixture(); let calls = 0;
  t.mock.method(AppServerProcess, "launchContained", async () => { calls++; return syntheticOwner().owner; });
  const launch = factory(f.runtimeRoot), owner = await launch({ ...options, cwd: f.cwd });
  const previous = process.env.PATH;
  try {
    // The verified native release helper cannot be started in this test scope.
    process.env.PATH = join(f.root, "missing-helper-path");
    await assert.rejects(owner.stop(), AppServerLaunchHeldError);
  } finally {
    if (previous === undefined) delete process.env.PATH; else process.env.PATH = previous;
  }
  assert((await lstat(f.lock)).isFile()); assert((await owner.exited).error);
  await assert.rejects(launch({ ...options, cwd: f.cwd }), /同じ統括/); assert.equal(calls, 1);
});

test("Brain retains unknown factory cleanup across start, stop and explicit retry", async () => {
  let calls = 0; const held = new AppServerLaunchHeldError("synthetic durable fence");
  const brain = new CodexAppServerBrain({ executable: process.execPath, args: [], effort: "medium", turnTimeoutMs: 1000,
    launch: async () => { calls++; throw held; } });
  await assert.rejects(brain.start(input), error => error === held);
  await assert.rejects(brain.stop(), error => error === held);
  await assert.rejects(brain.start(input), error => error === held);
  assert.equal(calls, 1); assert.equal(brain.pid, null); assert.equal(brain.sessionId(), null);
});

const protocol = String.raw`
const fs=require('node:fs'),path=require('node:path');let input='';
fs.appendFileSync(process.argv[1],JSON.stringify({home:process.env.CODEX_HOME,temp:process.env.TEMP,cwd:process.cwd()})+'\n');
const history=path.join(process.env.CODEX_HOME,'sessions','synthetic.json');
const count=fs.existsSync(history)?Number(fs.readFileSync(history,'utf8')):0;fs.writeFileSync(history,String(count+1));
process.stdin.on('data',chunk=>{input+=chunk;let end;while((end=input.indexOf('\n'))>=0){
const message=JSON.parse(input.slice(0,end));input=input.slice(end+1);if(message.method==='turn/start')process.exit(89);
if(message.id===undefined)continue;
const result=message.method==='initialize'?{userAgent:'synthetic-owned-home'}:
message.method==='model/list'?{data:[{model:'synthetic-astra',supportedReasoningEfforts:[{reasoningEffort:'medium'}],inputModalities:['text']}],nextCursor:null}:
message.method==='thread/start'?{thread:{id:'synthetic-thread'},model:'synthetic-astra',modelProvider:'fixture'}:{};
process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,result})+'\n');
}});`;

test("normal Brain uses persistent private HOME through actual Windows Job startup and drain", win, async () => {
  const f = await fixture(), wire = join(f.root, "wire.jsonl"), args = ["-e", protocol, wire];
  const launch = factory(f.runtimeRoot, args), owners: AppServerProcessOwner[] = [];
  try {
    for (let count = 0; count < 2; count++) {
      const brain = new CodexAppServerBrain({ executable: process.execPath, args, effort: "medium", turnTimeoutMs: 1000,
        launch: async value => { const owner = await launch(value); owners.push(owner); return owner; } });
      try { await brain.start({ ...input, cwd: f.cwd }); assert.equal(brain.sessionId(), "synthetic-thread"); }
      finally { await brain.stop(); }
      const exit = await owners[count].exited;
      assert.equal(exit.error, null); assert.equal(exit.treeReceipt?.activeProcesses, 0);
      await assert.rejects(lstat(f.lock), { code: "ENOENT" });
    }
    const rows = (await readFile(wire, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(rows.length, 2); assert.equal(rows[0].home, rows[1].home); assert.notEqual(rows[0].temp, rows[1].temp);
    assert.equal(await readFile(join(rows[0].home, "sessions", "synthetic.json"), "utf8"), "2");
    assert(rows.every(row => row.cwd !== f.cwd));
  } finally {
    await Promise.all(owners.map(owner => owner.stop()));
    // Keep actual Job evidence for review. Job0 is not supervisor-process exit;
    // immediate recursive deletion can race its final evidence file writes.
  }
});
