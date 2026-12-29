import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Worker } from "node:worker_threads";
import { WorkContinuity, readWorkProgress } from "../src/server/orchestration/workContinuity.ts";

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

test("a saved position resumes across reassignments, closure and restart without replaying history",async t=>{
  const folder=mkdtempSync(join(tmpdir(),"continuity-resume-"));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const path=join(folder,"core.sqlite");
  const {db,core}=setup(path);
  db.exec("PRAGMA journal_mode=WAL");
  core.apply(first);
  core.apply({...first,project:"other",repository:"different",resources:[]});
  const reader=new DatabaseSync(path,{readOnly:true});
  reader.exec("BEGIN");
  reader.prepare("SELECT * FROM continuity_heads LIMIT 1").get();
  const step={...owner,version:1,epoch:1,operation:"p",kind:"progress" as const,checkpoint};
  core.apply(step);
  const saved=readWorkProgress(reader,"walk");
  assert(reader.isTransaction);
  reader.exec("COMMIT");
  reader.close();
  assert.deepEqual(saved.rows,[{...owner,seq:1,version:1,epoch:1,phase:"active"}]);
  assert.equal(saved.cursor.seq,1);
  core.apply({...owner,version:2,epoch:1,operation:"lost",kind:"disconnect"});
  core.apply({...step,version:3,operation:"offer",kind:"handoff",evidence,target});
  core.apply({...step,...target,version:4,operation:"take",kind:"accept",base});
  assert(core.apply(step).replayed);
  db.close();

  const resumed=new DatabaseSync(path,{readOnly:true});
  const batch=readWorkProgress(resumed,"walk",JSON.parse(JSON.stringify(saved.cursor)),2);
  assert.deepEqual(batch.rows.map(r=>[r.seq,r.phase]),[[2,"active"],[3,"uncertain"]]);
  assert(batch.more);
  const next=readWorkProgress(resumed,"walk",batch.cursor,2);
  assert.deepEqual(next.rows.map(r=>[r.seq,r.phase,r.host,r.epoch]),[[4,"ready","pi",1],[5,"active","win",2]]);
  assert(!next.more);
  assert.deepEqual(readWorkProgress(resumed,"walk").rows,next.rows.slice(-1));
  assert.deepEqual(readWorkProgress(resumed,"walk",next.cursor),{rows:[],cursor:next.cursor,more:false});
  assert(!/repository|writes|target|checkpoint|base|evidence|fingerprint/.test(JSON.stringify(next)));
  const writer=setup(path);
  let granted=true;
  const stream=writer.core.watch("walk",batch.cursor,new AbortController().signal,()=>granted);
  assert.deepEqual((await stream.next()).value,next.rows[0]);
  granted=false;
  await assert.rejects(stream.next(),/access expired/);
  writer.core.apply({...step,...target,version:5,epoch:2,operation:"end",kind:"close",evidence});
  const done=readWorkProgress(resumed,"walk",next.cursor);
  assert.equal(done.rows[0].phase,"closed");
  assert.deepEqual(readWorkProgress(resumed,"walk"),{rows:[],cursor:done.cursor,more:false});
  writer.db.close();
  resumed.close();
});

test("replaced, missing or out-of-project progress cannot silently advance the cursor",()=>{
  const {db,core}=setup();
  const empty=readWorkProgress(db,"walk");
  core.apply(first);
  const {cursor}=readWorkProgress(db,"walk");
  assert.deepEqual(readWorkProgress(db,"walk",empty.cursor).rows,core.changes("walk",0));
  assert.throws(()=>readWorkProgress(db,"walk",cursor,201));
  assert.throws(()=>readWorkProgress(db,"other",cursor),/cursor unavailable/);
  assert.throws(()=>readWorkProgress(db,"walk",{...cursor,seq:99}),/cursor unavailable/);
  db.exec("BEGIN; UPDATE continuity_events SET fingerprint='replacement'");
  assert.throws(()=>readWorkProgress(db,"walk",cursor),/cursor unavailable/);
  assert(db.isTransaction);
  db.exec("ROLLBACK");
  core.apply({...owner,kind:"progress",version:1,epoch:1,checkpoint,operation:"p"});
  core.apply({...owner,kind:"disconnect",version:2,epoch:1,operation:"lost"});
  db.exec("BEGIN; DELETE FROM continuity_heads");
  assert.throws(()=>readWorkProgress(db,"walk"),/progress head mismatch/);
  db.exec("ROLLBACK; DELETE FROM continuity_events WHERE seq=2");
  assert.throws(()=>readWorkProgress(db,"walk",cursor),/progress gap/);
  assert(!db.isTransaction);
  db.exec("UPDATE continuity_heads SET phase='ready'");
  assert.throws(()=>readWorkProgress(db,"walk"),/progress head mismatch/);
  db.exec("DELETE FROM continuity_events WHERE seq=3");
  assert.throws(()=>readWorkProgress(db,"walk"),/progress row missing/);
  assert(!db.isTransaction);
  db.close();
});
