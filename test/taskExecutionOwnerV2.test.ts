import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  inspectTaskExecutionOwner,
  inspectVersionedTaskExecutionOwner,
  inspectLocalTaskRevisionExecutionOwner,
  assertOriginalVersionedTaskExecutionOwner,
  readOriginalVersionedTaskExecutionOwner,
  releaseDeadTaskExecutionGuard,
  releaseDeadVersionedTaskExecutionGuard,
  TaskExecutionOwner,
  type VersionedTaskExecutionIdentity,
} from "../src/server/orchestration/taskExecutionOwner.ts";

test("local revision owner binds real validation authority and accepts verification roles only", async () => fixture(async root => {
  const identity = { runId: "run", configSha256: "a".repeat(64), bindingHash: "b".repeat(64), revision: 1,
    validationWorkId: "run:local-revision-1-check-2", claimKey: "actual-scheduler-claim", requestRef: `task-revision:${randomUUID()}#sha256=${"c".repeat(64)}` };
  const owner = await TaskExecutionOwner.acquireLocalRevision(root, identity);
  await assert.rejects(owner.launching("implementer"), /role invalid/); await assert.rejects(owner.launching("sol"), /role invalid/);
  await owner.launching("verification-0"); await owner.started("verification-0", process.pid); await owner.exited("verification-0", process.pid); await owner.finish();
  const observed = await inspectLocalTaskRevisionExecutionOwner(root, identity, ["verification-0"]);
  assert.equal(observed.status, "finished"); assert.equal(observed.jobExit, "unconfirmed");
  assert.equal((await inspectLocalTaskRevisionExecutionOwner(root, { ...identity, claimKey: "wrong" })).status, "unknown");
  assert.equal((await inspectLocalTaskRevisionExecutionOwner(root, identity, ["verification-0", "verification-1"])).status, "unknown");
  const record = JSON.parse(await readFile(join(root, "execution-owner.json"), "utf8"));
  assert.equal("attemptId" in record, false); assert.equal("intentId" in record, false);
  await assert.rejects(TaskExecutionOwner.acquireLocalRevision(join(root, "wrong-revision"), { ...identity, revision: 2 }), /identity invalid/);
}));

const identity:VersionedTaskExecutionIdentity={
  runId:"owner-v2-test",
  configSha256:"a".repeat(64),
  bindingHash:"b".repeat(64),
  claimKey:"owner-v2-test:dispatch",
  attemptId:"attempt-1",
  intentId:"intent-1",
};

async function fixture(operation:(root:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),"negi-owner-v2-"));
  try{await operation(root)}finally{await rm(root,{recursive:true,force:true})}
}

test("V2 owner persists exact pins, supports implementer and verification children, and finishes",async()=>fixture(async root=>{
  const owner=await TaskExecutionOwner.acquireVersioned(root,identity);
  const record=JSON.parse(await readFile(join(root,"execution-owner.json"),"utf8")) as Record<string,unknown>;
  assert.deepEqual(Object.keys(record).sort(),["at","attemptId","bindingHash","claimKey","configSha256","id","intentId","pid","runId","schema"].sort());
  assert.equal(record.schema,"negi-task-execution-owner/2");
  assert.equal(record.runId,identity.runId);assert.equal(record.bindingHash,identity.bindingHash);
  assert.equal(await readFile(join(root,"execution-guard.lock"),"utf8"),JSON.stringify(record)+"\n");
  assert.equal((await inspectVersionedTaskExecutionOwner(root,identity)).status,"live");
  await assert.rejects(TaskExecutionOwner.acquireVersioned(root,identity));

  await owner.launching("implementer");await owner.started("implementer",process.pid);await owner.exited("implementer",process.pid);
  await owner.launching("verification-0");await owner.started("verification-0",process.pid);await owner.exited("verification-0",process.pid);
  await owner.finish();
  const ended=await inspectVersionedTaskExecutionOwner(root,identity,["implementer","verification-0"]);
  assert.equal(ended.status,"finished");assert.equal(ended.guardPresent,false);assert.deepEqual(ended.childPids,[process.pid,process.pid]);
  assert.equal(ended.jobExit,"unconfirmed");
  assert.equal((await inspectTaskExecutionOwner(root,identity.runId,identity.configSha256,identity.claimKey)).status,"unknown");
}));

test("V2 roles are bounded and identity input is strict while V1 rejects implementer",async()=>fixture(async root=>{
  const owner=await TaskExecutionOwner.acquireVersioned(root,identity);
  await assert.rejects(owner.launching("astra"),/role invalid/);
  await assert.rejects(owner.launching("sol"),/role invalid/);
  await assert.rejects(owner.launching("luna"),/role invalid/);
  await assert.rejects(owner.launching("verification-11"),/role invalid/);
  await owner.launching("implementer");await owner.hold();

  const legacyRoot=join(root,"legacy");
  const legacy=await TaskExecutionOwner.acquire(legacyRoot,identity.runId,identity.configSha256,identity.claimKey);
  await assert.rejects(legacy.launching("implementer"),/role invalid/);await legacy.hold();
  await assert.rejects(TaskExecutionOwner.acquireVersioned(join(root,"invalid-extra"),{...identity,permissionPolicy:"write"} as unknown as VersionedTaskExecutionIdentity),/identity invalid/);
  await assert.rejects(TaskExecutionOwner.acquireVersioned(join(root,"invalid-hash"),{...identity,configSha256:"A".repeat(64)}),/identity invalid/);
}));

test("V2 inspection and release require every pin, reject legacy reconciliation, and retain process receipts",async()=>fixture(async root=>{
  const owner=await TaskExecutionOwner.acquireVersioned(root,identity);await owner.hold();
  const child=spawn(process.execPath,["-e","process.exit(0)"],{windowsHide:true});const deadPid=child.pid!;
  await new Promise<void>((resolve,reject)=>{child.once("error",reject);child.once("close",()=>resolve())});
  const record=JSON.parse(await readFile(join(root,"execution-owner.json"),"utf8")) as Record<string,unknown>;record.pid=deadPid;
  const bytes=JSON.stringify(record)+"\n";
  await writeFile(join(root,"execution-owner.json"),bytes);
  await writeFile(join(root,"execution-guard.lock"),bytes);
  const observed=await inspectVersionedTaskExecutionOwner(root,identity);
  assert.equal(observed.status,"dead");assert.equal(observed.guardPresent,true);

  for(const wrong of [
    {...identity,bindingHash:"c".repeat(64)},
    {...identity,attemptId:"attempt-2"},
    {...identity,intentId:"intent-2"},
  ]){
    assert.equal((await inspectVersionedTaskExecutionOwner(root,wrong)).status,"unknown");
    await assert.rejects(releaseDeadVersionedTaskExecutionGuard(root,wrong,observed.sha256),/changed|not proven dead/);
  }
  assert.equal((await stat(join(root,"execution-guard.lock"))).isFile(),true);
  assert.equal((await inspectTaskExecutionOwner(root,identity.runId,identity.configSha256,identity.claimKey)).status,"unknown");
  await assert.rejects(releaseDeadTaskExecutionGuard(root,identity.runId,identity.configSha256,identity.claimKey,observed.sha256),/changed|not proven dead/);

  await releaseDeadVersionedTaskExecutionGuard(root,identity,observed.sha256);
  assert.equal((await inspectVersionedTaskExecutionOwner(root,identity)).guardPresent,false);

  const receiptRoot=join(root,"receipt");
  const receiptOwner=await TaskExecutionOwner.acquireVersioned(receiptRoot,identity);
  const tree={schema:"negi-windows-job/1" as const,id:randomUUID(),rootPid:process.pid,supervisorPid:process.pid+1,helperSha256:"d".repeat(64)};
  const receipt={...tree,activeProcesses:0 as const,rootCode:0,at:new Date().toISOString()};
  await receiptOwner.launching("implementer");await receiptOwner.started("implementer",process.pid,tree);await receiptOwner.exited("implementer",process.pid,receipt);await receiptOwner.finish();
  const retained=await inspectVersionedTaskExecutionOwner(receiptRoot,identity,["implementer"]);
  assert.equal(retained.status,"finished");assert.equal(retained.jobExit,"confirmed");assert.deepEqual(retained.childPids,[process.pid]);
  const events=(await readFile(join(receiptRoot,"execution-children.jsonl"),"utf8")).trim().split("\n").map(line=>JSON.parse(line));
  assert.deepEqual(events[2].tree,receipt);
}));

test("original versioned owner context is diagnostic-only and follows implementer lifecycle",async()=>fixture(async root=>{
  const owner=await TaskExecutionOwner.acquireVersioned(root,identity);
  await assert.rejects(assertOriginalVersionedTaskExecutionOwner(owner),/implementer/);
  assert.throws(()=>readOriginalVersionedTaskExecutionOwner(owner),/implementer/);

  await owner.launching("implementer");
  const context=readOriginalVersionedTaskExecutionOwner(owner);
  assert.deepEqual(context,{diagnosticOnly:true,directory:owner.root,identity});
  assert.equal(Object.isFrozen(context),true);assert.equal(Object.isFrozen(context.identity),true);
  assert.throws(()=>{(context as {directory:string}).directory="forged";},/read only|Cannot assign|Cannot add property/);
  assert.throws(()=>{(context.identity as {runId:string}).runId="forged";},/read only|Cannot assign|Cannot add property/);
  await assertOriginalVersionedTaskExecutionOwner(owner);

  await owner.started("implementer",process.pid);
  await assertOriginalVersionedTaskExecutionOwner(owner);
  await owner.exited("implementer",process.pid);
  await assert.rejects(assertOriginalVersionedTaskExecutionOwner(owner),/implementer/);
  await owner.finish();
  await assert.rejects(assertOriginalVersionedTaskExecutionOwner(owner),/closed/);
}));

test("original owner helpers reject fakes, proxies, constructor calls, and method shadowing",async()=>fixture(async root=>{
  const owner=await TaskExecutionOwner.acquireVersioned(root,identity);await owner.launching("implementer");
  const fake=Object.create(owner),clone={...owner},proxy=new Proxy(owner,{});
  assert.throws(()=>readOriginalVersionedTaskExecutionOwner(owner,"extra" as never),/exactly one/);
  await assert.rejects(assertOriginalVersionedTaskExecutionOwner(owner,"extra" as never),/exactly one/);
  for(const value of [fake,clone,proxy]){
    assert.throws(()=>readOriginalVersionedTaskExecutionOwner(value as TaskExecutionOwner),/original/);
    await assert.rejects(assertOriginalVersionedTaskExecutionOwner(value as TaskExecutionOwner),/original/);
  }
  assert.throws(()=>Reflect.construct(TaskExecutionOwner as unknown as Function,[owner.root,{},null,false]),/constructor/);
  assert.equal(Reflect.defineProperty(owner,"launching",{value:()=>Promise.resolve()}),false);
  assert.equal(Object.isFrozen(owner),true);
  await owner.hold();
}));

test("original owner helpers reject V1 and local revision owners",async()=>fixture(async root=>{
  const legacy=await TaskExecutionOwner.acquire(join(root,"legacy"),identity.runId,identity.configSha256,identity.claimKey);
  assert.throws(()=>readOriginalVersionedTaskExecutionOwner(legacy),/versioned/);
  await assert.rejects(assertOriginalVersionedTaskExecutionOwner(legacy),/versioned/);await legacy.hold();

  const localIdentity={runId:"run",configSha256:"a".repeat(64),bindingHash:"b".repeat(64),revision:1,
    validationWorkId:"run:local-revision-1",claimKey:"claim",requestRef:`task-revision:${randomUUID()}#sha256=${"c".repeat(64)}`};
  const local=await TaskExecutionOwner.acquireLocalRevision(join(root,"local"),localIdentity);
  assert.throws(()=>readOriginalVersionedTaskExecutionOwner(local),/versioned/);
  await assert.rejects(assertOriginalVersionedTaskExecutionOwner(local),/versioned/);await local.hold();
}));

test("original owner assertion detects record, guard, and root identity drift",async()=>fixture(async root=>{
  const recordOwner=await TaskExecutionOwner.acquireVersioned(join(root,"record"),identity);await recordOwner.launching("implementer");
  await writeFile(join(recordOwner.root,"execution-owner.json"),JSON.stringify({forged:true})+"\n");
  await assert.rejects(assertOriginalVersionedTaskExecutionOwner(recordOwner),/record|bytes|identity/);await recordOwner.hold();

  const guardOwner=await TaskExecutionOwner.acquireVersioned(join(root,"guard"),identity);await guardOwner.launching("implementer");
  await writeFile(join(guardOwner.root,"execution-guard.lock"),"forged\n");
  await assert.rejects(assertOriginalVersionedTaskExecutionOwner(guardOwner),/guard|bytes|identity/);await guardOwner.hold();

  const rootOwner=await TaskExecutionOwner.acquireVersioned(join(root,"root"),identity);await rootOwner.launching("implementer");
  assert.equal(Reflect.defineProperty(rootOwner,"root",{value:`${rootOwner.root}-drift`}),false);
  await assertOriginalVersionedTaskExecutionOwner(rootOwner);await rootOwner.hold();
}));
