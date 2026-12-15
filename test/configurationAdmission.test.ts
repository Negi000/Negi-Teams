import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, open, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test, type TestContext } from "node:test";
import { invokeConfigurationAdmission, withConfigurationAdmission } from "../src/server/orchestration/configurationAdmission.ts";
import { masterStorageChildEnv } from "../src/server/orchestration/masterStorageGuard.ts";

const windows = { skip: process.platform !== "win32", timeout: 30000 };
const configurationHash = "a".repeat(64);
async function missing(path: string) { await assert.rejects(readFile(path), { code: "ENOENT" }); }
async function fixture(t: TestContext, run: (root: string, dir: string) => Promise<void>) {
  const base = await realpath(tmpdir()), dir = await mkdtemp(join(base, "negi-configuration-admission-")), root = join(dir, "設定");
  await mkdir(root); await writeFile(join(root, "preserve.txt"), "unchanged");
  try { await run(root, dir); }
  catch (error) { t.diagnostic("Failed fixture retained: " + dir); throw error; }
  // Delete only this independently resolved, newly created test directory.
  assert.equal(await realpath(dir), dir); assert.equal(dirname(dir), base);
  assert.ok(dir.startsWith(join(base, "negi-configuration-admission-")));
  await rm(dir, { recursive: true });
}

test("settings admission excludes publication and competing admission, then releases only its own file", windows, async t => fixture(t, async root => {
  const path = join(root, "configuration-writer.lock"); let callbacks = 0;
  await assert.rejects(invokeConfigurationAdmission({ action: "acquire-session", root, configurationHash }));
  await missing(path);
  const result = await withConfigurationAdmission(root, configurationHash, async () => {
    callbacks++;
    const owner = JSON.parse(await readFile(path, "utf8"));
    assert.equal(owner.schema, "negi-configuration-admission-owner/1");
    assert.equal(owner.pid, process.pid); assert.equal(owner.configurationHash, configurationHash);
    await assert.rejects(open(path, "wx"), { code: "EEXIST" });
    await assert.rejects(writeFile(path, "replacement"));
    await assert.rejects(rename(root, root + "-moved"));
    assert.deepEqual(await invokeConfigurationAdmission({ action: "acquire", root, configurationHash }), { notAcquired: true });
    await assert.rejects(withConfigurationAdmission(root, configurationHash, async () => { callbacks++; }));
    return "once";
  });
  assert.equal(result, "once"); assert.equal(callbacks, 1);
  await missing(path); assert.equal(await readFile(join(root, "preserve.txt"), "utf8"), "unchanged");
  await withConfigurationAdmission(root, configurationHash, async () => {}); await missing(path);
}));

test("a rejected admission callback releases its own lease without repeating the callback", windows, async t => fixture(t, async root => {
  const failure = new Error("callback failure"); let callbacks = 0;
  await assert.rejects(withConfigurationAdmission(root, configurationHash, async () => { callbacks++; throw failure; }), error => error === failure);
  assert.equal(callbacks, 1); await missing(join(root, "configuration-writer.lock"));
  await withConfigurationAdmission(root, configurationHash, async () => {});
}));

test("simultaneous source preparation still admits only one callback", windows, async t => fixture(t, async root => {
  let callbacks = 0, entered!: () => void, finish!: () => void;
  const inside = new Promise<void>(accept => { entered = accept; }), gate = new Promise<void>(accept => { finish = accept; });
  const operation = async () => { callbacks++; entered(); await gate; };
  const contenders = [withConfigurationAdmission(root, configurationHash, operation), withConfigurationAdmission(root, configurationHash, operation)];
  const held = Promise.any(contenders.map(p => p.then(() => { throw Error("unexpected early release"); }, () => true)));
  try { await inside; await held; assert.equal(callbacks, 1); }
  finally { finish(); await Promise.allSettled(contenders); }
  const outcomes = await Promise.allSettled(contenders);
  assert.equal(outcomes.filter(row => row.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter(row => row.status === "rejected").length, 1);
  await missing(join(root, "configuration-writer.lock"));
}));

test("release rejects foreign token, object, hash and root before closing the real owner's handles", windows, async t => fixture(t, async root => {
  const ticket = await invokeConfigurationAdmission({ action: "acquire", root, configurationHash });
  assert.equal(ticket.schema, "negi-configuration-admission-lease/1");
  try {
    const ids = structuredClone(ticket.identities as number[][]); ids[1][2] = (ids[1][2] + 1) >>> 0;
    const cases = [{ ...ticket, startToken: "0" }, { ...ticket, pid: (ticket.pid as number) + 1 },
      { ...ticket, identities: ids }, { ...ticket, ownerSha256: "0".repeat(64) },
      { ...ticket, configurationHash: "b".repeat(64) }, { ...ticket, root: root.toUpperCase() }];
    for (const changed of cases) {
      await assert.rejects(invokeConfigurationAdmission({ action: "release", ticket: changed }));
      assert.deepEqual(await invokeConfigurationAdmission({ action: "acquire", root, configurationHash }), { notAcquired: true });
    }
  } finally { assert.deepEqual(await invokeConfigurationAdmission({ action: "release", ticket }), { released: true }); }
  await missing(join(root, "configuration-writer.lock"));
}));

test("existing unknown and publication locks are byte-preserved and never enter admission", windows, async t => fixture(t, async root => {
  const path = join(root, "configuration-writer.lock"); let callbacks = 0;
  for (const data of ["unknown\n", JSON.stringify({ schema: "negi-configuration-writer/1", pid: 999999,
    owner: "old", createdAt: "2026-10-10T00:00:00Z", operation: { domain: "project-configuration", requestId: "old", hash: configurationHash } })]) {
    await writeFile(path, data);
    await assert.rejects(withConfigurationAdmission(root, configurationHash, async () => { callbacks++; }));
    assert.equal(await readFile(path, "utf8"), data);
  }
  assert.equal(callbacks, 0);
}));

test("admission can hold initial setup writers and releases only its own lease", windows, async t => fixture(t, async root => {
  const lease = join(root, "configuration-writer.lock"), options = { requireIdleSetup: true };
  let callbacks = 0;
  const operation = async () => { callbacks++; };
  for (const name of ["setup-writer.lock", "setup-recovery.lock"]) {
    const path = join(root, name);
    await writeFile(path, "preserve setup writer\n");
    await assert.rejects(withConfigurationAdmission(root, configurationHash, operation, options));
    assert.equal(await readFile(path, "utf8"), "preserve setup writer\n");
    await missing(lease);
    await rm(path);
  }
  assert.equal(callbacks, 0);
  await withConfigurationAdmission(root, configurationHash, operation, options);
  await missing(lease);
  assert.equal(callbacks, 1);
}));

test("abrupt Node exit releases the parent-owned admission lease and permits a fresh host", windows, async t => fixture(t, async root => {
  const modulePath = process.env.NEGI_ADMISSION_COMPILED === "1"
    ? resolve("dist/server/server/orchestration/configurationAdmission.js")
    : resolve("src/server/orchestration/configurationAdmission.ts");
  const source = `import { withConfigurationAdmission } from ${JSON.stringify(pathToFileURL(modulePath).href)};
let input="";for await(const chunk of process.stdin)input+=chunk;
const {root,configurationHash}=JSON.parse(input);
await withConfigurationAdmission(root,configurationHash,async()=>{
  process.stdout.write("ready\\n");setInterval(()=>{},1000);await new Promise(()=>{});
});`;
  const args = process.env.NEGI_ADMISSION_COMPILED === "1" ? [] : ["--import", pathToFileURL(resolve("node_modules/tsx/dist/loader.mjs")).href];
  const child = spawn(process.execPath, [...args, "--input-type=module", "-e", source], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: masterStorageChildEnv() });
  let output = "", errors = "";
  const closed = new Promise<number | null>((accept, reject) => { child.once("close", accept); child.once("error", reject); });
  const ready = new Promise<void>((accept, reject) => {
    child.stdout.on("data", chunk => { output += chunk; if (output === "ready\n") accept(); });
    child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-1000); });
    child.once("close", () => reject(new Error("child exited before ready: " + errors)));
    child.once("error", reject);
  });
  const timer = setTimeout(() => child.kill(), 10000);
  child.stdin.end(JSON.stringify({ root, configurationHash }));
  try {
    await ready; assert.equal(JSON.parse(await readFile(join(root, "configuration-writer.lock"), "utf8")).pid, child.pid);
    assert.deepEqual(await invokeConfigurationAdmission({ action: "acquire", root, configurationHash }), { notAcquired: true });
    assert.equal(child.kill(), true); await closed;
    await missing(join(root, "configuration-writer.lock"));
    await withConfigurationAdmission(root, configurationHash, async () => {});
    assert.equal(await readFile(join(root, "preserve.txt"), "utf8"), "unchanged");
  } finally { clearTimeout(timer); child.kill(); await closed; }
}));

test("lost acquire reply holds admission without a callback or retry, then OS exit releases the file", windows, async t => fixture(t, async root => {
  const modulePath = process.env.NEGI_ADMISSION_COMPILED === "1"
    ? resolve("dist/server/server/orchestration/configurationAdmission.js")
    : resolve("src/server/orchestration/configurationAdmission.ts");
  // Fault injection in this private child only: the real native helper acquires
  // and transfers its handles, but the child observes a malformed reply.
  const source = `import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';
const original=cp.spawn;let launches=0;
cp.spawn=function(...args){const child=original(...args);launches++;
  const on=child.stdout.on;child.stdout.on=function(event,callback){return on.call(this,event,event==='data'?()=>callback('lost reply\\n'):callback)};return child;};
syncBuiltinESMExports();
const {withConfigurationAdmission}=await import(${JSON.stringify(pathToFileURL(modulePath).href)});
let input="";for await(const chunk of process.stdin)input+=chunk;const {root,configurationHash}=JSON.parse(input);
let callbacks=0;for(let i=0;i<2;i++){try{await withConfigurationAdmission(root,configurationHash,async()=>{callbacks++})}catch{}}
if(callbacks!==0||launches!==1)throw Error('unknown acquisition was retried');
process.stdout.write('held\\n');setInterval(()=>{},1000);await new Promise(()=>{});`;
  const args = process.env.NEGI_ADMISSION_COMPILED === "1" ? [] : ["--import", pathToFileURL(resolve("node_modules/tsx/dist/loader.mjs")).href];
  const child = spawn(process.execPath, [...args, "--input-type=module", "-e", source], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: masterStorageChildEnv() });
  let output = "", errors = "";
  const closed = new Promise<number | null>((accept, reject) => { child.once("close", accept); child.once("error", reject); });
  const held = new Promise<void>((accept, reject) => {
    child.stdout.on("data", chunk => { output += chunk; if (output === "held\n") accept(); });
    child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-1000); });
    child.once("close", () => reject(Error("fault child exited before hold: " + errors))); child.once("error", reject);
  });
  const timer = setTimeout(() => child.kill(), 10000); child.stdin.end(JSON.stringify({ root, configurationHash }));
  try {
    await held; assert.equal(JSON.parse(await readFile(join(root, "configuration-writer.lock"), "utf8")).pid, child.pid);
    assert.deepEqual(await invokeConfigurationAdmission({ action: "acquire", root, configurationHash }), { notAcquired: true });
    assert.equal(child.kill(), true); await closed;
    await missing(join(root, "configuration-writer.lock"));
    await withConfigurationAdmission(root, configurationHash, async () => {});
  } finally { clearTimeout(timer); child.kill(); await closed; }
}));

test("lost release reply acknowledges held wakes and blocks same-process admission until a fresh host", { ...windows, timeout: 60_000 }, async () => {
  const base = await realpath(tmpdir()), dir = await mkdtemp(join(base, "negi-release-hold-v37-")), root = join(dir, "設定");
  await mkdir(root); await writeFile(join(root, "preserve.txt"), "unchanged");
  const compiled = process.env.NEGI_ADMISSION_COMPILED === "1";
  const prefix = compiled ? "dist/server/server/orchestration/" : "src/server/orchestration/", ext = compiled ? ".js" : ".ts";
  const source = `import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';import {createInterface} from 'node:readline';
const original=cp.spawn;let launches=0;
cp.spawn=function(...args){const child=original(...args);launches++;let opening=true;
 const on=child.stdout.on;child.stdout.on=function(event,callback){return on.call(this,event,event==='data'?chunk=>{
   if(!opening)return callback('lost release reply\\n');
   opening=!String(chunk).includes('\\n');callback(chunk);
 }:callback)};return child;};syncBuiltinESMExports();
const {withConfigurationAdmission}=await import(${JSON.stringify(pathToFileURL(resolve(prefix + "configurationAdmission" + ext)).href)});
const {RuntimeModelGenerations}=await import(${JSON.stringify(pathToFileURL(resolve(prefix + "runtimeModelGenerations" + ext)).href)});
const input=createInterface({input:process.stdin}),lines=input[Symbol.asyncIterator]();const {root,configurationHash}=JSON.parse((await lines.next()).value);
const boot={schema:'negi-project-configuration/2',version:1,hash:configurationHash,projects:[],modelRegistry:{}};
let callbacks=0,wakes=0,result;
const generations=new RuntimeModelGenerations({boot,coordinatorHash:'b'.repeat(64),catalogs:()=>[],configuration:{admitWithHistory:(_hash,run)=>withConfigurationAdmission(root,configurationHash,()=>run(boot,[boot]))}});
try{await generations.withCurrentTurn(async()=>{callbacks++;result=generations.deferAfterTurn(()=>{wakes++});})}catch{}
if(await result!=='held'||wakes!==0||callbacks!==1)throw Error('unknown release lost its held handoff');
try{await withConfigurationAdmission(root,configurationHash,async()=>{callbacks++})}catch{}
try{await generations.withCurrentTurn(async()=>{callbacks++})}catch{}
if(callbacks!==1||launches!==1||generations.inspect(boot).holdReason!=='settings-release-unconfirmed')throw Error('unknown release was retried or hidden');
process.stdout.write('held\\n');await lines.next();input.close();process.stdin.destroy();`;
  const args = compiled ? [] : ["--import", pathToFileURL(resolve("node_modules/tsx/dist/loader.mjs")).href];
  const child = spawn(process.execPath, [...args, "--input-type=module", "-e", source], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: masterStorageChildEnv() });
  let output = "", errors = "";
  const closed = new Promise<number | null>((accept, reject) => { child.once("close", accept); child.once("error", reject); });
  const held = new Promise<void>((accept, reject) => {
    child.stdout.on("data", chunk => { output += chunk; if (output === "held\n") accept(); });
    child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-1000); });
    child.once("close", () => reject(Error("release fault child exited before hold: " + errors))); child.once("error", reject);
  });
  const timer = setTimeout(() => child.kill(), 30_000); child.stdin.write(JSON.stringify({ root, configurationHash }) + "\n");
  try {
    await held; await missing(join(root, "configuration-writer.lock"));
    assert.equal(await readFile(join(root, "preserve.txt"), "utf8"), "unchanged");
    child.stdin.end("exit\n"); assert.equal(await closed, 0);
    await withConfigurationAdmission(root, configurationHash, async () => {});
    await missing(join(root, "configuration-writer.lock"));
  } finally { clearTimeout(timer); if (!child.stdin.writableEnded) child.stdin.end("exit\n"); await closed; }
  // Retain owned evidence. No Task/model/account or lease repair was exercised.
});
