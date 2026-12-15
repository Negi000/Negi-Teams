import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rename, writeFile, link, unlink, mkdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";

const moduleUrl = new URL("../src/server/orchestration/scheduler.ts", import.meta.url).href;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(done: () => boolean, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (!done()) { assert(Date.now() < deadline, "owned metadata observation timed out"); await pause(20); }
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "negi-external-wake-v36-"));
  return { root, path: join(root, "scheduler.jsonl") }; // Retain owned data fixtures.
}
const childSource = String.raw`
const [moduleUrl,path,mode,values]=process.argv.slice(1);
if(mode==='hold') {
  const {open,unlink}=await import('node:fs/promises');const lock=await open(path+'.lock','wx');
  try {
    const file=await open(path,'a');try { await file.writeFile(JSON.stringify({key:'owned-held-capacity',at:new Date().toISOString(),action:{type:'set_capacity',capacity:{maxConcurrent:4,planners:1,workers:4},sourceRef:'test:owned-held-writer'}})+'\n');await file.sync(); }finally {await file.close();}
    process.stdout.write('held\n');await new Promise(resolve=>process.stdin.once('data',resolve));
  }finally {await lock.close();await unlink(path+'.lock');process.stdin.destroy();}
}else {
  const {FileScheduler}=await import(moduleUrl);const scheduler=new FileScheduler(path,{versionedTasks:true});
  for(const workers of JSON.parse(values))await scheduler.ensureSubscriptionConfiguration({maxConcurrent:workers,planners:1,workers});
}
`;
function child(path: string, values = [1], hold = false) {
  const processChild = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", childSource, moduleUrl, path, hold ? "hold" : "capacity", JSON.stringify(values)],
    { cwd: process.cwd(), env: process.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let output = "", error = "";
  processChild.stdout.on("data", value => { output += value; }); processChild.stderr.on("data", value => { error += value; });
  const exited = new Promise<void>((resolve, reject) => {
    processChild.on("error", reject);
    processChild.on("exit", (code, signal) => code === 0 && signal === null ? resolve() : reject(Error(`owned writer exit ${code}/${signal}: ${error}`)));
  });
  void exited.catch(() => {});
  return { process: processChild, exited, output: () => output };
}

test("external child commits wake a verified reader without process-local publication", { timeout: 20_000 }, async () => {
  const f = await fixture(), scheduler = new FileScheduler(f.path); let local = 0, callbacks = 0, workers = 0;
  const localDetach = scheduler.subscribeChanges(() => { local++; });
  const detach = await scheduler.subscribeExternalChanges(() => { callbacks++; return scheduler.read().then(value => { workers = value.state?.roleLimits?.workers ?? 0; }); });
  try {
    await pause(100); assert.equal(callbacks, 0, "subscribe does not dispatch or replay");
    await child(f.path, [1, 2, 3]).exited; await until(() => workers === 3);
    assert.equal(local, 0, "the actual writer is another process"); assert(callbacks >= 1 && callbacks <= 3);
    const before = callbacks; await pause(1200); assert.equal(callbacks, before, "unchanged metadata does not poll content or emit again");
  } finally { detach(); localDetach(); }
});

test("external metadata stays pending while the writer lock exists, then observes the final committed state", { timeout: 20_000 }, async () => {
  const f = await fixture(), scheduler = new FileScheduler(f.path); await scheduler.ensureSubscriptionConfiguration();
  let callbacks = 0, workers = 0;
  const detach = await scheduler.subscribeExternalChanges(() => { callbacks++; return scheduler.read().then(value => { workers = value.state?.roleLimits?.workers ?? 0; }); });
  const writer = child(f.path, [], true);
  try {
    await until(() => writer.output().includes("held")); await pause(1300); assert.equal(callbacks, 0);
    writer.process.stdin.end("release\n"); await writer.exited; await until(() => workers === 4);
    assert.equal(callbacks, 1, "one coalesced hint after lock release");
  } finally { if (!writer.process.stdin.writableEnded) writer.process.stdin.end("release\n"); await writer.exited; detach(); }
});

test("external hints survive an absent parent, target rename and a newly created scheduler", { timeout: 20_000 }, async () => {
  const f = await fixture(), path = join(f.root, "initially-absent", "scheduler.jsonl"), scheduler = new FileScheduler(path);
  let workers = 0, callbacks = 0;
  const detach = await scheduler.subscribeExternalChanges(() => { callbacks++; return scheduler.read().then(value => { workers = value.state?.roleLimits?.workers ?? 0; }); });
  try {
    assert.equal(callbacks, 0); await child(path).exited; await until(() => workers === 1);
    const before = await readFile(path); await rename(path, path + ".retained");
    await child(path, [3]).exited; await until(() => workers === 3);
    assert.deepEqual(await readFile(path + ".retained"), before); assert(callbacks >= 2);
  } finally { detach(); }
});

test("external subscriptions share a path, isolate failures and detach independently without late callbacks", { timeout: 25_000 }, async () => {
  const f = await fixture(), scheduler = new FileScheduler(f.path), peer = new FileScheduler(process.platform === "win32" ? f.path.toUpperCase() : f.path);
  let count = 0, otherCount = 0, unhandled = 0;
  const listener = () => { count++; }, onUnhandled = () => { unhandled++; };
  process.on("unhandledRejection", onUnhandled);
  const detach1 = await scheduler.subscribeExternalChanges(listener), detach2 = await peer.subscribeExternalChanges(listener);
  const other = await new FileScheduler(join(f.root, "other.jsonl")).subscribeExternalChanges(() => { otherCount++; });
  const throwing = await scheduler.subscribeExternalChanges(() => { throw Error("owned observer failure"); });
  const rejecting = await peer.subscribeExternalChanges(() => Promise.reject(Error("owned async observer failure")) as unknown as void);
  try {
    await child(f.path).exited; await until(() => count >= 2); assert.equal(count, 2); assert.equal(otherCount, 0);
    detach1(); await child(f.path, [2]).exited; await until(() => count === 3); assert.equal(unhandled, 0);
    detach2(); throwing(); rejecting(); const before = count;
    await child(f.path, [3]).exited; await pause(1300); assert.equal(count, before);
    const reopened = await scheduler.subscribeExternalChanges(listener);
    try { await pause(1200); assert.equal(count, before, "fresh subscription does not replay old changes"); await child(f.path, [4]).exited; await until(() => count === before + 1); }
    finally { reopened(); }
  } finally { detach1(); detach2(); other(); throwing(); rejecting(); process.off("unhandledRejection", onUnhandled); }
});

test("unsafe files defer hints and partial-tail reads reject then recover without rewriting evidence", { timeout: 20_000 }, async () => {
  const f = await fixture(), scheduler = new FileScheduler(f.path); await scheduler.ensureSubscriptionConfiguration();
  const original = await readFile(f.path), alias = f.path + ".hardlink"; let failures = 0, successes = 0;
  const detach = await scheduler.subscribeExternalChanges(() => scheduler.read().then(() => { successes++; }, () => { failures++; }));
  try {
    await link(f.path, alias); await pause(1300); assert.equal(failures + successes, 0); assert.deepEqual(await readFile(f.path), original);
    await unlink(alias); await until(() => successes === 1);
    await writeFile(f.path, Buffer.concat([original, Buffer.from('{"ownedPartial":')])); await until(() => failures === 1);
    await writeFile(f.path + ".partial-retained", await readFile(f.path)); await writeFile(f.path, original);
    await until(() => successes === 2); assert.deepEqual(await readFile(f.path), original);
  } finally { detach(); }
});

test("a replaced parent alias defers external hints without reading the foreign journal", { skip: process.platform !== "win32", timeout: 15_000 }, async () => {
  const f = await fixture(), parent = join(f.root, "parent"), foreign = join(f.root, "foreign"), path = join(parent, "scheduler.jsonl");
  const scheduler = new FileScheduler(path); await scheduler.ensureSubscriptionConfiguration(); await mkdir(foreign);
  const original = await readFile(path); await writeFile(join(foreign, "scheduler.jsonl"), original);
  let callbacks = 0;
  const detach = await scheduler.subscribeExternalChanges(() => { callbacks++; });
  try {
    await rename(parent, parent + ".retained"); await symlink(foreign, parent, "junction"); await pause(1300); assert.equal(callbacks, 0);
    assert.deepEqual(await readFile(join(parent + ".retained", "scheduler.jsonl")), original);
  } finally { detach(); }
});

test("closing the last external subscriptions inside notification suppresses copied listeners and subsequent polls", { timeout: 15_000 }, async () => {
  const f = await fixture(), scheduler = new FileScheduler(f.path); let first = 0, later = 0;
  let detachFirst = () => {}, detachLater = () => {};
  detachFirst = await scheduler.subscribeExternalChanges(() => { first++; detachFirst(); detachLater(); });
  detachLater = await scheduler.subscribeExternalChanges(() => { later++; });
  try {
    await child(f.path).exited; await until(() => first === 1); assert.equal(later, 0);
    await child(f.path, [2]).exited; await pause(1300); assert.equal(first, 1); assert.equal(later, 0);
  } finally { detachFirst(); detachLater(); }
});
