import assert from "node:assert/strict";
import test from "node:test";
import {createHash,randomUUID} from "node:crypto";
import {mkdir,mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname,join,resolve} from "node:path";
import {HumanReviewProofStore} from "../src/server/orchestration/humanReviewProof.ts";
import {applicationPhaseId} from "../src/server/orchestration/taskApplicationStore.ts";
import {applicationUndoPhaseId} from "../src/server/orchestration/taskApplicationUndoStore.ts";
import {saveNativeReadyCheckpoint,readNativeReadyCheckpoint,validateNativeReadyCheckpoint,validateNativeIntentBinding} from "../src/server/orchestration/taskApplicationCheckpoint.ts";
import {TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,TASK_APPLICATION_NATIVE_HELPER_SHA256,type TaskApplicationNativeCheckpoint} from "../src/server/orchestration/taskApplicationNative.ts";
const hash=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");
const ascii=(v:unknown)=>JSON.stringify(v).replace(/[^\x00-\x7f]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"));

test("native ready signed scope, exact physical checkpoint and immutable artifact reject drift",async()=>{
  const root=await mkdtemp(join(tmpdir(),"negi-native-ready-"));
  try {
    const state=join(root,"state"),repo=join(root,"repo"),git=join(repo,".git"); await mkdir(state);await mkdir(git,{recursive:true});
    const proofs=await HumanReviewProofStore.open(join(root,"proofs")),operationId=randomUUID(),runId="task-checkpoint";
    const scope={kind:"application" as const,root:state,runId,operationId,configSha256:"a".repeat(64),bindingHash:"b".repeat(64)};
    const input={operationId,repository:repo,gitDirectory:git,commonDirectory:git,stateRoot:state,gitPins:[],files:[{path:"a.txt",before:"YQ==",after:"Yg=="}]};
    const nativeSchema="negi-task-application-native/3" as const,packetSha256=hash(JSON.stringify({schema:nativeSchema,...input}));
    const objectStateRef=join(state,"object-before.json")+"#sha256="+"c".repeat(64);
    const journal=ascii({schema:"negi-task-application-native-journal/1",phase:"acquired",operationId,files:1})+"\n";
    const rows=[{kind:"guard",path:join(state,"application.guard.json"),bytes:ascii({schema:"negi-task-application-native-guard/1",operationId,repository:repo,bundleSha256:packetSha256,state:"held"})+"\n"},
      {kind:"lock",path:join(git,"negi-task-application.lock"),bytes:ascii({schema:nativeSchema,operationId,packetSha256})+"\n"},
      {kind:"journal",path:join(state,"application.journal.jsonl"),bytes:journal}];
    for(const row of rows)await writeFile(row.path,row.bytes);
    const ready={schema:nativeSchema,phase:"ready",operationId,journalRef:rows[2].path+"#sha256="+hash(journal),
      lease:{schema:"negi-task-application-native-lease/1",pid:process.pid,startToken:"123",operationId,pins:rows.map((row,i)=>({path:row.path,kind:row.kind,handle:String(i+1),identity:{dev:"1",ino:String(i+2)},sha256:hash(row.bytes)}))},objectStateRef,helper:{pid:process.pid+1,startToken:"456"}};
    const cp:TaskApplicationNativeCheckpoint={schema:"negi-task-application-native-checkpoint/1",operationId,nativeSchema,packetSha256,
      sources:{ownerSha256:TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,applicationSha256:TASK_APPLICATION_NATIVE_HELPER_SHA256,undoSha256:null},readyFrame:ascii(ready)+"\n"};
    validateNativeReadyCheckpoint(cp,input,objectStateRef);
    for(const alter of [(r:any)=>{r.helper.startToken="0"},(r:any)=>{r.lease.pins[2].sha256="f".repeat(64)},(r:any)=>{r.lease.pins[1].handle="1"},(r:any)=>{r.lease.pins[0].path=rows[1].path}]){
      const bad=structuredClone(ready);alter(bad);assert.throws(()=>validateNativeReadyCheckpoint({...cp,readyFrame:ascii(bad)+"\n"},input,objectStateRef));
    }
    const signed=await saveNativeReadyCheckpoint(proofs,scope,cp,applicationPhaseId(operationId,"native-ready"),input,objectStateRef);
    assert.deepEqual(await readNativeReadyCheckpoint(proofs,scope,signed.evidenceRef,applicationPhaseId(operationId,"native-ready"),input,objectStateRef),cp);
    await assert.rejects(readNativeReadyCheckpoint(proofs,{...scope,configSha256:"d".repeat(64)},signed.evidenceRef,applicationPhaseId(operationId,"native-ready"),input,objectStateRef),/scope differs/);
    assert.equal(await proofs.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(operationId,"native-ready")),null);
    const intentRef="task-application:"+randomUUID()+"#sha256="+"e".repeat(64),bound={schema:"negi-task-application-native-journal/1",phase:"intent-bound",operationId,nativeReadyRef:signed.evidenceRef,intentRef,readyFrameSha256:hash(cp.readyFrame)};
    const full=Buffer.from(journal+ascii(bound)+"\n"+ascii({phase:"later"})+"\n");
    validateNativeIntentBinding(full,cp,signed.evidenceRef,intentRef);
    assert.throws(()=>validateNativeIntentBinding(full,cp,signed.evidenceRef,intentRef.replace(/e/g,"f")),/binding differs/);
    await assert.rejects(saveNativeReadyCheckpoint(proofs,scope,cp,applicationPhaseId(operationId,"native-ready"),input,objectStateRef),/EEXIST/);
    await writeFile(join(state,"native-ready.json"),"changed\n");
    await assert.rejects(readNativeReadyCheckpoint(proofs,scope,signed.evidenceRef,applicationPhaseId(operationId,"native-ready"),input,objectStateRef),/artifact differs/);
  } finally {assert.equal(resolve(dirname(root)),resolve(tmpdir()));assert.match(root,/negi-native-ready-/);await rm(root,{recursive:true,force:true});}
});
