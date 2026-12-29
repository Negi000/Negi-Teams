// Run after tsc -p tsconfig.server.json. Only synthetic SQLite files are opened.
// Separate readers keep fixture generation and other modes out of peak RSS.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { WorkContinuity, readWorkProgress } from "../dist/server/server/orchestration/workContinuity.js";

const project="fixture", base="a".repeat(40), checkpoint="c".repeat(64), evidence="e".repeat(64);
const owner=taskId=>({project,taskId,revision:1,host:"pi",agent:"codex"});
const target={host:"win",agent:"codex"};
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

function seed(path,count){
  const db=new DatabaseSync(path);
  try {
    const core=new WorkContinuity(db,()=>true);
    const start=taskId=>core.apply({...owner(taskId),kind:"start",version:0,epoch:0,repository:"repo",
      base,writes:["src/"+taskId],resources:[],operation:"start-"+taskId});
    db.exec("BEGIN");
    start("shared");
    core.apply({...owner("shared"),kind:"handoff",version:1,epoch:1,checkpoint,evidence,target,operation:"offer"});
    start("lost");
    core.apply({...owner("lost"),kind:"disconnect",version:1,epoch:1,operation:"lost"});
    for(let i=4;i<count;i+=2){
      const taskId="old"+i;
      start(taskId);
      core.apply({...owner(taskId),kind:"close",version:1,epoch:1,checkpoint,evidence,operation:"end-"+taskId});
    }
    const saved=readWorkProgress(db,project);
    assert.equal(saved.cursor.seq,count);
    assert.deepEqual(saved.rows.map(w=>w.phase),["ready","uncertain"]);
    core.apply({...owner("shared"),...target,kind:"accept",version:2,epoch:1,base,checkpoint,operation:"accept"});
    core.apply({...owner("lost"),kind:"close",version:2,epoch:1,checkpoint,evidence,operation:"stop"});
    start("new");
    db.exec("COMMIT");
    return saved;
  } finally { db.close(); }
}

function measure(mode,path,saved){
  const db=new DatabaseSync(path,{readOnly:true});
  try {
    const fold=(state,item)=>item.phase==="closed"?state.delete(item.taskId):state.set(item.taskId,item);
    const run=()=>{
      const state=new Map();
      let events=0;
      if(mode==="full"){
        // Reference replay, independent of the heads index and saved cursor.
        for(const row of db.prepare("SELECT seq,body FROM continuity_events WHERE project=? ORDER BY seq").iterate(project)){
          const {taskId,revision,version,epoch,phase,host,agent}=JSON.parse(row.body);
          fold(state,{seq:row.seq,project,taskId,revision,version,epoch,phase,host,agent});
          events++;
        }
      }else{
        if(mode==="delta")for(const w of saved.rows)fold(state,w);
        const page=readWorkProgress(db,project,mode==="delta"?saved.cursor:undefined);
        assert(!page.more);
        for(const w of page.rows)fold(state,w);
        events=page.rows.length+1; // includes the tip or prior cursor row
      }
      return {events,rows:[...state.values()].sort((a,b)=>a.seq-b.seq)};
    };
    const times=[];
    let result;
    for(let n=0;n<(mode==="full"?1:21);n++){
      const cpu=process.cpuUsage(),t=performance.now();
      result=run();
      const ms=performance.now()-t, used=process.cpuUsage(cpu);
      times.push({ms:+ms.toFixed(3),cpuMs:(used.user+used.system)/1000});
    }
    assert.deepEqual(result.rows.map(w=>[w.taskId,w.host,w.epoch,w.phase]),[
      ["shared","win",2,"active"],["new","pi",1,"active"]]);
    const first=times.shift();
    times.sort((a,b)=>a.ms-b.ms);
    const warm=times.length?{samples:times.length,medianMs:(times[9].ms+times[10].ms)/2,p95Ms:times[18].ms}:undefined;
    return {mode,events:result.events,first,warm,peakKiB:process.resourceUsage().maxRSS,hash:digest(result.rows)};
  } finally { db.close(); }
}

if(process.argv[2]==="--reader"){
  console.log(JSON.stringify(measure(process.argv[3],process.argv[4],JSON.parse(process.argv[5]))));
}else{
  console.log(process.platform,process.arch,process.version);
  for(const count of [100,10_000,100_000]){
    const folder=mkdtempSync(join(tmpdir(),"negi-progress-"));
    try {
      const path=join(folder,"progress.sqlite");
      const saved=seed(path,count);
      const results=["full","open","delta"].map(mode=>JSON.parse(execFileSync(process.execPath,
        [process.argv[1],"--reader",mode,path,JSON.stringify(saved)],{encoding:"utf8"})));
      assert.deepEqual(results.map(r=>r.events),[count+3,3,4]);
      assert.equal(new Set(results.map(r=>r.hash)).size,1);
      console.log(JSON.stringify({count,hash:results[0].hash,results:results.map(({hash,...r})=>r)}));
    } finally { rmSync(folder,{recursive:true,force:true}); }
  }
}
