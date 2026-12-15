import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {test} from "node:test";
import {decodeArchivedRuntimeChunk,type ArchivedRuntimeMetadata,type ReadOnlyArchive} from "../src/server/orchestration/storageArchiveSession.ts";
import {readArchivedRuntimeScheduler,replayArchivedSchedulerBytes} from "../src/server/orchestration/archivedRuntimeScheduler.ts";
import {versionedTaskCorrectionRestoreWork,versionedTaskSchedulerEvent,versionedTaskRevisionWorkFromId,type VersionedScheduledWork} from "../src/server/orchestration/scheduler.ts";

const setup="C:\\archived-origin\\setup",context={turnRoot:join(setup,"task-state","master-turns"),schedulerPath:join(setup,"scheduler.jsonl")};
const hash=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
const at="2026-10-11T00:00:00.000Z";
const work:VersionedScheduledWork={schema:"negi-scheduled-task/2",id:"archived-task",parentId:null,dependencies:[],checkout:join(setup,"checkout"),resources:[],reserveUsd:0,
  logicalRole:"implementer",slotClass:"worker",permissionPolicy:{id:"code-task",sha256:"c".repeat(64),checkoutMode:"write"},
  configSha256:"a".repeat(64),bindingHash:"b".repeat(64),accountRef:"account-"+"d".repeat(64)};
const encode=(rows:unknown[])=>Buffer.from(rows.map(row=>JSON.stringify(row)+"\n").join(""));
const rows=()=>[{key:"configure",at,action:{type:"configure",maxConcurrent:1,budgetUsd:1}},
  versionedTaskSchedulerEvent(work,"submit",at,{type:"submit",work}),
  versionedTaskSchedulerEvent(work,"claim",at,{type:"claim",workId:work.id}),
  versionedTaskSchedulerEvent(work,"settle",at,{type:"settle",workId:work.id,outcome:"verified",evidenceRef:"original:verification",actualCostUsd:null})];
const metadata=(bytes:Buffer):ArchivedRuntimeMetadata=>({status:"authenticated_indexed",context,head:{seq:10,sha256:"e".repeat(64)},
  schedulerSha256:hash(bytes),schedulerBytes:bytes.length,missingCount:0,stagePending:false,schedulerMaterialized:true});

test("runtime chunks bind exact context, stable metadata, canonical base64, offset and full size",()=>{
  const bytes=Buffer.alloc(8_000_003,120),meta=metadata(bytes);
  const first=decodeArchivedRuntimeChunk({...meta,offset:0,base64:bytes.subarray(0,8_000_000).toString("base64")},context,0,8_000_000);
  const last={...meta,offset:8_000_000,base64:bytes.subarray(8_000_000).toString("base64")};
  const second=decodeArchivedRuntimeChunk(last,context,8_000_000,8_000_000,first.metadata);
  assert.deepEqual(Buffer.concat([first.bytes,second.bytes]),bytes);
  for(const patch of [{context:{...context,schedulerPath:context.schedulerPath+"-other"}},{head:{seq:11,sha256:"e".repeat(64)}},
    {offset:7_999_999},{schedulerBytes:8_000_004},{base64:last.base64+"\n"},{extra:true},{status:"authenticated_indexed",missingCount:1}])
    assert.throws(()=>decodeArchivedRuntimeChunk({...last,...patch},context,8_000_000,8_000_000,first.metadata));
});

test("scheduler replay validates original V2 work/binding, complete UTF-8 tail and duplicate keys",()=>{
  const raw=encode(rows()),result=replayArchivedSchedulerBytes(raw);
  assert.equal(result.state?.entries[0].status,"verified");assert.equal(result.state?.entries[0].claimKey,"claim");assert.deepEqual(result.revisionWorkIds,[]);
  for(const bytes of [raw.subarray(0,raw.length-1),Buffer.from([255,10]),encode([...rows(),rows()[3]]),
    encode(rows().map((row,index)=>index===2?{...row,taskBinding:{configSha256:"f".repeat(64),bindingHash:work.bindingHash,accountRef:work.accountRef}}:row))])
    assert.throws(()=>replayArchivedSchedulerBytes(bytes));
});

test("revision authority stays held while later malformed rows are still rejected",()=>{
  const candidate=versionedTaskRevisionWorkFromId(work,work.id+":local-revision-1");
  const submitted=versionedTaskSchedulerEvent(candidate,"candidate:submit",at,{type:"submit",work:candidate});
  const claimed=versionedTaskSchedulerEvent(candidate,"candidate:claim",at,{type:"claim",workId:candidate.id});
  const revision=versionedTaskSchedulerEvent(candidate,"revision",at,{type:"abandon_revision_candidate",workId:candidate.id,evidenceRef:"original:candidate-abandon"});
  // The reducer accepts only a structurally valid abandonment; absence of its
  // human authority still prevents the archive from declaring semantics verified.
  const result=replayArchivedSchedulerBytes(encode([...rows(),submitted,claimed,revision]));
  assert.deepEqual(result.revisionWorkIds,[candidate.id,work.id]);
  assert.throws(()=>replayArchivedSchedulerBytes(encode([...rows(),submitted,claimed,revision,{key:"bad",at,action:{type:"claim",workId:"missing"}}])));
});

test("archive replay holds correction restore authority for queued and terminal restore work",async()=>{
  const restore=versionedTaskCorrectionRestoreWork(work,"00000000-0000-4000-8000-000000000008");
  const submit=versionedTaskSchedulerEvent(restore,"restore-submit",at,{type:"submit",work:restore});
  const queued=replayArchivedSchedulerBytes(encode([...rows(),submit]));
  assert.deepEqual(queued.correctionRestoreWorkIds,[restore.id]);
  assert.equal(queued.state?.entries.find(entry=>entry.work.id===restore.id)?.status,"queued");
  const settled=versionedTaskSchedulerEvent(restore,"restore-claim",at,{type:"claim",workId:restore.id});
  const terminal=versionedTaskSchedulerEvent(restore,"restore-settle",at,
    {type:"settle",workId:restore.id,outcome:"verified",evidenceRef:"original:restore-released",actualCostUsd:null});
  const replayed=replayArchivedSchedulerBytes(encode([...rows(),submit,settled,terminal]));
  assert.deepEqual(replayed.correctionRestoreWorkIds,[restore.id]);
  assert.equal(replayed.state?.entries.find(entry=>entry.work.id===restore.id)?.status,"verified");
  const bytes=encode([...rows(),submit,settled,terminal]),current={...metadata(bytes),bytes};
  const snapshot={units:[{id:"setup",logicalRoot:setup}],assertActive(){},async readRuntime(){return current;}} as unknown as ReadOnlyArchive;
  const proof=await readArchivedRuntimeScheduler(snapshot,context.schedulerPath);
  assert.equal(proof.status,"held_scheduler_correction_restore_authority");
  assert.deepEqual(proof.correctionRestoreWorkIds,[restore.id]);
  assert.equal(proof.canExecute,false);
});

test("same-session runtime reader rejects digest/namespace drift, pending holds and reader expiry",async()=>{
  const bytes=encode(rows());let active=true,current={...metadata(bytes),bytes};
  const snapshot={units:[{id:"setup",logicalRoot:setup}],assertActive(){if(!active)throw Error("expired");},async readRuntime(){return current;}} as unknown as ReadOnlyArchive;
  const read=()=>readArchivedRuntimeScheduler(snapshot,context.schedulerPath);
  const good=await read();assert.equal(good.status,"authenticated_runtime_scheduler");assert.equal(good.canExecute,false);
  current={...current,bytes:Buffer.from("changed\n")};await assert.rejects(read(),/digest/);
  current={...metadata(bytes),bytes,status:"held_pending_storage",stagePending:true};assert.equal((await read()).status,"held_runtime_storage");
  await assert.rejects(readArchivedRuntimeScheduler(snapshot,context.schedulerPath+"-other"),/namespace/);
  active=false;await assert.rejects(read(),/expired/);
});
