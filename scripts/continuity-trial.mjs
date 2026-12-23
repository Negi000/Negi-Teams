// Run only with a trusted Navi checkout. Same-process, disposable fixture.
// No credential, participant endpoint, network, model, or execution authority.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { WorkContinuity } from "../src/server/orchestration/workContinuity.ts";

if(process.argv.length!==3)throw Error("node scripts/continuity-trial.mjs ../Negi-Navi");
const { WorkProgress } = await import(pathToFileURL(resolve(process.argv[2],"src/work-continuity.ts")).href);
const folder=mkdtempSync(join(tmpdir(),"t35-"));
const db=new DatabaseSync(join(folder,"core.db"));
const signal=new AbortController();
try {
  const core=new WorkContinuity(db,c=>!("evidence" in c)||c.evidence==="f".repeat(64));
  const scope={project:"demo",taskId:"walk",revision:1};
  const navi=new WorkProgress(scope);
  let connection=navi.connect();
  const pi={...scope,host:"pi",agent:"codex",epoch:1};
  const target={host:"win",agent:"claude"};
  const base="1".repeat(40),checkpoint="2".repeat(64);
  const feed=core.watch(scope.project,0,signal.signal,()=>true);
  const samples=[];
  const count=200;
  for(let version=0;version<count;version++){
    const next=feed.next();
    const start=performance.now();
    const request={...pi,version,operation:"op-"+version};
    const ack=core.apply(version===0?
      {...request,kind:"start",epoch:0,repository:"demo",base,writes:["src/walk"],resources:[]}:
      {...request,kind:"progress",checkpoint});
    const {value}=await next;
    assert.equal(ack.seq,value.seq);
    assert(connection.receive(JSON.parse(JSON.stringify(value))));
    samples.push(performance.now()-start);
  }
  connection.confirm(count);
  assert.equal(navi.view().sync,"observed");
  signal.abort();
  await feed.return();
  connection.disconnect();
  core.apply({...pi,version:count,operation:"lost",kind:"disconnect"});
  core.apply({...pi,version:count+1,operation:"stop",kind:"handoff",checkpoint,target,evidence:"f".repeat(64)});
  core.apply({...scope,...target,epoch:1,version:count+2,operation:"accept",kind:"accept",checkpoint,base});
  connection=navi.connect();
  const missed=core.changes(scope.project,count);
  assert(!connection.receive(missed[2]));
  connection.confirm(count);
  assert.equal(navi.view().sync,"catching-up");
  for(const row of missed)assert(connection.receive(row));
  connection.confirm(count+3);
  assert.equal(navi.view().sync,"observed");
  assert.equal(navi.view().version,count+3);
  samples.sort((a,b)=>a-b);
  console.log({count,localMs:{p50:samples[99],p95:samples[189],p99:samples[197]},recovered:missed.length});
} finally {
  signal.abort();
  db.close();
  rmSync(folder,{recursive:true,force:true});
}
