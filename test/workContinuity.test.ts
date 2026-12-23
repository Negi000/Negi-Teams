import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Worker } from "node:worker_threads";
import { WorkContinuity } from "../src/server/orchestration/workContinuity.ts";

const owner={project:"walk",taskId:"a",revision:1,host:"pi",agent:"codex"};
const target={host:"win",agent:"claude"};
const base="a".repeat(40),checkpoint="c".repeat(64),evidence="e".repeat(64);
const start={...owner,kind:"start",version:0,epoch:0,repository:"repo",base,
  operation:"one",writes:["src/UI"],resources:["screen"]} as const;
const first={...start,writes:[...start.writes],resources:[...start.resources]};
function setup(path=":memory:"){
  const db=new DatabaseSync(path);
  const core=new WorkContinuity(db,cmd=>!("evidence" in cmd)||cmd.evidence===evidence);
  return {db,core};
}

test("disjoint work can run in parallel; aliases, parents and global resources conflict across projects",()=>{
  const {db,core}=setup();
  core.apply(first);
  const other={...first,...target,project:"another",taskId:"b",resources:[]};
  for(const path of ["src","SRC/ui","src/ui/index.ts"]) assert.throws(()=>core.apply({...other,writes:[path]}),/occupied/);
  assert.throws(()=>core.apply({...other,repository:"different",resources:["SCREEN"]}),/occupied/);
  core.apply({...other,writes:["src/ui2"]});
  assert.equal(core.changes("another",0)[0]?.seq,1);
  assert.equal(core.changes("walk",0).length,1);
  db.close();
});

test("unknown or nonportable fields cannot enter shared progress",()=>{
  const {db,core}=setup();
  for (const p of ["../x","con.txt","a/.git/config","src\\x","x.","C:/x","x:stream","/tmp","a//b","x~1","a/./b"])
    assert.throws(()=>core.apply({...first,writes:[p]}));
  const privateData={...first,diary:"secret"};
  assert.throws(()=>core.apply(privateData));
  assert.deepEqual(core.changes("walk",0),[]);
  db.close();
});

test("loss, restart, confirmed stop, targeted transfer and stale owner fencing",t=>{
  const folder=mkdtempSync(join(tmpdir(),"continuity-"));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const path=join(folder,"core.sqlite"), a=setup(path);
  a.core.apply(first);
  const step={...owner,kind:"progress" as const,operation:"p",version:1,epoch:1,checkpoint};
  a.core.apply(step);
  a.core.apply({...owner,kind:"disconnect",version:2,epoch:1,operation:"lost"});
  a.db.close();
  const {db,core}=setup(path);
  assert.deepEqual(core.apply(step),{seq:2,replayed:true});
  assert.throws(()=>core.apply({...step,checkpoint:evidence}),/reused/);
  assert.throws(()=>core.apply({...step,operation:"late",version:3}),/reconciliation/);
  const other={...first,taskId:"b",operation:"second"};
  assert.throws(()=>core.apply(other),/occupied/);
  const offer={...step,version:3,kind:"handoff" as const,operation:"offer",target,evidence};
  assert.throws(()=>core.apply({...offer,evidence:checkpoint}),/authority/);
  core.apply(offer);
  assert.throws(()=>core.apply({...offer,target:{...target,agent:"other"}}),/reused/);
  assert.throws(()=>core.apply(other),/occupied/);
  const accept={...step,...target,kind:"accept" as const,operation:"take",version:4,base};
  for(const change of [{agent:"other"},{host:"pi"},{base:"b".repeat(40)},{checkpoint:evidence},{revision:2}])
    assert.throws(()=>core.apply({...accept,...change}));
  core.apply(accept);
  assert.throws(()=>core.apply({...step,version:5,operation:"old"}),/stale/);
  assert.throws(()=>core.apply({...step,version:5,epoch:2,operation:"old"}),/owner/);
  core.apply({...step,...target,version:5,epoch:2,operation:"end",kind:"close",evidence});
  core.apply(other);
  assert.deepEqual(core.changes("walk",2,3).map(x=>x.phase),["uncertain","ready","active"]);
  assert.deepEqual(core.changes("walk",5).map(x=>x.seq),[6,7]);
  assert.throws(()=>core.changes("walk",8),/cursor/);
  assert.doesNotMatch(JSON.stringify(core.changes("walk",0)),/checkpoint|evidence|repository|writes/);
  db.close();
});

test("two independent connections racing for a path produce one committed owner",async t=>{
  const folder=mkdtempSync(join(tmpdir(),"race-"));
  const workers: Worker[] = [];
  t.after(async () => {
    await Promise.all(workers.map(worker=>worker.terminate()));
    rmSync(folder,{recursive:true,force:true});
  });
  const path=join(folder,"core.sqlite");
  const {db,core}=setup(path);
  const gate=new SharedArrayBuffer(4);
  const module=new URL("../src/server/orchestration/workContinuity.ts",import.meta.url).href;
  const results=await Promise.all(["pi","win"].map(host=>new Promise<string>((resolve,reject)=>{
    const worker=new Worker(`
      const {workerData:d,parentPort}=require("node:worker_threads");
      const {DatabaseSync}=require("node:sqlite");
      (async()=>{
        const {WorkContinuity}=await import(d.module);
        const db=new DatabaseSync(d.path);
        const core=new WorkContinuity(db,()=>true);
        const gate=new Int32Array(d.gate);
        if(Atomics.add(gate,0,1)===0) Atomics.wait(gate,0,1,5000);
        else Atomics.notify(gate,0);
        try {core.apply(d.command);parentPort.postMessage("ok");}
        catch(e){parentPort.postMessage(e.message);}
        finally{db.close();}
      })();
    `,{eval:true,workerData:{module,path,gate,command:{...first,host,taskId:host,operation:host}}});
    worker.on("message",resolve).on("error",reject);
    workers.push(worker);
  })));
  assert.deepEqual(results.sort(),["T3.5: scope occupied","ok"]);
  assert.equal(core.changes("walk",0).length,1);
  db.close();
});

test("live commits, bounded replay and revocation during a page",async()=>{
  const {db,core}=setup();
  const controller=new AbortController();
  let allowed=true;
  const feed=core.watch("walk",0,controller.signal,()=>allowed);
  const next=feed.next();
  core.apply(first);
  assert.equal((await next).value?.seq,1);
  controller.abort();
  assert.equal((await feed.next()).done,true);
  for(const version of [1,2]) core.apply({...owner,epoch:1,version,kind:"progress",checkpoint,operation:"p"+version});
  const stream=core.watch("walk",1,new AbortController().signal,()=>allowed);
  assert.equal((await stream.next()).value?.seq,2);
  allowed=false;
  await assert.rejects(stream.next(),/access expired/);
  db.close();
});
