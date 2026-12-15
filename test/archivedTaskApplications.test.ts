import assert from "node:assert/strict";
import { createHash,createHmac,generateKeyPairSync,randomUUID,sign } from "node:crypto";
import { dirname,join,resolve,sep } from "node:path";
import { test } from "node:test";
import { readArchivedTaskApplications,type ArchivedApplicationInput,type ArchivedTask3ApplicationInput,ARCHIVED_APPLICATION_BUDGET } from "../src/server/orchestration/archivedTaskApplications.ts";
import { applicationPhaseId,readReleasedApplication } from "../src/server/orchestration/taskApplicationStore.ts";
import { applicationUndoPhaseId,applicationUndoInput,applicationUndoData,undoOriginalRefs,undoFilePlan,undoConfirmationData } from "../src/server/orchestration/taskApplicationUndoStore.ts";
import { applicationNativeCompletionExpectation } from "../src/server/orchestration/taskApplicationCompletionEvidence.ts";
import { canonicalTaskBindingHash } from "../src/server/orchestration/taskModelBinding.ts";
import { openArchivedTaskProofs } from "../src/server/orchestration/archivedTaskProofs.ts";
import { decodeProcessTreeExitEvidence,processTreeExitEvidencePath } from "../src/server/master/windowsProcessTree.ts";
import type { ReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";
import type { TaskApplicationReadIO } from "../src/server/orchestration/taskApplicationReadIO.ts";
import type { TaskApplicationManifest } from "../src/shared/taskApplication.ts";

const hash=(b:Buffer|string)=>createHash("sha256").update(b).digest("hex"),at="2026-10-11T00:00:01.000Z";
// Synthetic immutable bytes only. Original paths do not exist; no model, native
// writer, process probe or current-root fallback is part of this fixture.
function fixture(task3 = false) {
  const setup=resolve("E:/Negi-Teams/.qa-temp/absent-archive-application-"+randomUUID());
  const proofRoot=task3?join(setup,"authoring","task3-execution","registration-proofs"):join(setup,"reviews");
  const files=new Map<string,Buffer|null>(),key=Buffer.alloc(32,7),operationId=randomUUID();let active=true;
  const put=(path:string,value:Buffer|null)=>{files.set(path,value);let p=dirname(path);while(p!==dirname(p)){if(!files.has(p))files.set(p,null);p=dirname(p);}return path;};
  put(proofRoot,null);put(join(proofRoot,"server-signing-key"),key);
  const archive:ReadOnlyArchive={units:[{id:"setup",logicalRoot:setup}],canExecute:false,canApply:false,canRollback:false,
    assertActive(){assert.ok(active,"archive expired");},
    async stat(path){this.assertActive();const value=files.get(path);return value===undefined?null:value===null?{kind:"directory",size:null,sha256:null}:{kind:"file",size:value.length,sha256:hash(value)};},
    async names(path){this.assertActive();const prefix=path+sep;return [...new Set([...files.keys()].filter(p=>p.startsWith(prefix)).map(p=>p.slice(prefix.length).split(sep)[0]))].sort();},
    async readFile(path,limit){this.assertActive();const b=files.get(path);assert.ok(Buffer.isBuffer(b),"missing original file "+path);assert.ok(b.length<=limit);return Buffer.from(b);},
    async readArtifact(_root,ref,limit=2_000_000){const m=/^(.*)#sha256=([a-f0-9]{64})$/.exec(ref)!;const bytes=await this.readFile(m[1],limit);assert.equal(hash(bytes),m[2]);return bytes;},
    async readConversation(){return {status:"missing",conversation:null,head:null};},
  };
  const configSha256="a".repeat(64),bindingHash="b".repeat(64),runId="task-archive-app";
  const config={runId,binding:{hash:bindingHash,baseSha:"1".repeat(40)},outputDir:join(setup,"output"),verification:[]} as ArchivedApplicationInput["config"];
  const input:ArchivedApplicationInput={config,configSha256,manifest:null,reviewEvents:[]};
  const artifact=(root:string,leaf:string,value:unknown)=>{const b=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value)+"\n");const path=put(join(root,leaf),b);return path+"#sha256="+hash(b);};
  const signed=(action:string,data:Record<string,string>,undo=false,overrides:Record<string,unknown>={})=>{
    const id=undo?applicationUndoPhaseId(operationId,action as any):applicationPhaseId(operationId,action as any);
    const receipt={schema:undo?"negi-task-application-undo-receipt/1":"negi-task-application-receipt/1",id,at,
      source:undo?"server-task-application-undo":"server-task-application",runId,configSha256,bindingHash,operationId,action,data,...overrides};
    const signature=createHmac("sha256",key).update(receipt.schema+"\0"+JSON.stringify(receipt)).digest("hex"),bytes=Buffer.from(JSON.stringify({receipt,signature})+"\n");
    put(join(proofRoot,`task-application-${undo?"undo-":""}${receipt.id}.json`),bytes);
    return {receipt,evidenceRef:`task-application${undo?"-undo":""}:${receipt.id}#sha256=${hash(bytes)}`};
  };
  const human=(id:string,action:string,manifest:TaskApplicationManifest,data:Record<string,string>)=>{
    const receipt={schema:"negi-human-review/1",id,at,source:"authenticated-browser",action,caseId:manifest.reviewId,runId,
      artifactSha256:manifest.artifactSha256,verificationRef:null,data};
    const signature=createHmac("sha256",key).update(JSON.stringify(receipt)).digest("hex");put(join(proofRoot,id+".json"),Buffer.from(JSON.stringify({receipt,signature})+"\n"));
  };
  return {setup,proofRoot,files,key,operationId,input,archive,put,artifact,signed,human,task3,expire(){active=false;}};
}

function captured(f:ReturnType<typeof fixture>,objectEvidence=true) {
  const repository=join(dirname(f.setup),"absent-target-"+f.operationId),opRoot=join(f.proofRoot,"target-applications",f.input.config.runId,f.operationId);
  const resultRef=f.artifact(f.input.config.outputDir,"verified-git-result.json",{result:{baseSha:"1".repeat(40),patch:"synthetic patch",files:[{path:"a.txt",newText:"after",sha256:hash("after")}]}});
  const acceptanceRef="user:http-review:"+randomUUID();
  const manifest:TaskApplicationManifest={schema:"negi-task-application-capture/1",runId:f.input.config.runId,configSha256:f.input.configSha256,bindingHash:f.input.config.binding.hash,
    resultRevision:0,resultRef,reviewId:f.task3?"task3-checkout:"+f.operationId:"review-archive",
    artifactSha256:f.task3?resultRef.slice(-64):hash("review"),acceptanceRef,pathIdentitySha256:hash("paths"),
    target:{repository,gitDirectory:join(repository,".git"),commonDirectory:join(repository,".git"),head:"1".repeat(40),ref:"refs/heads/main",originalRefKnown:false,identitySha256:hash("target"),gitStateSha256:hash("git")},
    files:[{path:"a.txt",operation:"modify",before:{sha256:hash("before"),bytes:6,mode:"100644",blob:"2".repeat(40)},after:{sha256:hash("after"),bytes:5,mode:"100644"}}]};
  f.input.manifest={schema:"negi-task-review/2",runId:manifest.runId,configSha256:manifest.configSha256,bindingHash:manifest.bindingHash,resultRef,resultReceiptRef:"original signed result",artifactRef:"review",review:{id:manifest.reviewId,verifiedArtifactSha256:manifest.artifactSha256} as any};
  f.input.reviewEvents=[{key:"accepted",at:"2026-10-11T00:00:00.000Z",action:{type:"accept",artifactSha256:manifest.artifactSha256,approvalRef:acceptanceRef}}];
  const object={dev:"1",ino:"2",links:"1",creation:"3",write:"4",attributes:32,sha256:hash("before"),bytes:6,security:{information:7,bytes:96,sha256:hash("DACL")},streams:[]};
  const before={schema:"negi-task-application-object-state/1",operationId:f.operationId,phase:"before",repository,files:[{path:"a.txt",location:"target",backupName:null,object}]};
  const beforeRef=objectEvidence?f.artifact(opRoot,"object-before.json",before):null;
  const manifestRef=f.artifact(opRoot,"manifest.json",manifest),beforeBytes=f.artifact(opRoot,"before-0.bin",Buffer.from("before")),afterBytes=f.artifact(opRoot,"after-0.bin",Buffer.from("after"));
  const gitRef=f.artifact(opRoot,"git-0.bin",Buffer.from("ref: refs/heads/main\n"));
  const bundleRef=f.artifact(opRoot,"bundle.json",{schema:objectEvidence?"negi-task-application-bundle/2":"negi-task-application-bundle/1",operationId:f.operationId,manifestRef,
    files:[{path:"a.txt",beforeRef:beforeBytes,afterRef:afterBytes}],gitPins:[{path:join(repository,".git","HEAD"),reference:gitRef}],...(objectEvidence?{originalObjectStateRef:beforeRef}:{})});
  const confirmationId=randomUUID(),previewSha256=canonicalTaskBindingHash(manifest);
  f.human(confirmationId,"task-apply",manifest,{operationId:f.operationId,configSha256:manifest.configSha256,previewSha256,acceptanceRef,repository,head:manifest.target.head,ref:manifest.target.ref!});
  const intent=f.signed("intent",{manifestRef,bundleRef,confirmationRef:"user:http-application:"+confirmationId,previewSha256});
  return {manifest,opRoot,intent,before,beforeRef,object};
}

function completed(f:ReturnType<typeof fixture>,applied=false) {
  const c=captured(f),outcome=applied?"applied":"rolled_back",schema="negi-task-application-native-journal/1";
  const step=(phase:string,step:number)=>({schema,phase,step,path:"a.txt",operation:"modify",beforeSha256:hash("before"),afterSha256:hash("after")});
  const rows=applied?[{schema,phase:"acquired",operationId:f.operationId,files:1},step("apply-start",1),{schema,phase:"apply-done",step:1,path:"a.txt",operation:"modify",identity:{dev:"1",ino:"2"},sha256:hash("after")},
    {schema,phase:"outcome",operationId:f.operationId,outcome}]:[{schema,phase:"acquired",operationId:f.operationId,files:1},step("apply-start",1),step("rollback-start",2),
    {schema,phase:"rollback-done",step:2,path:"a.txt",operation:"modify",identity:{dev:"1",ino:"2"},sha256:hash("before")},{schema,phase:"outcome",operationId:f.operationId,outcome,reason:"synthetic failure"}];
  const journalRef=f.artifact(c.opRoot,"application.journal.jsonl",Buffer.from(rows.map(x=>JSON.stringify(x)).join("\n")+"\n"));
  const state={...c.before,phase:outcome,files:[{...c.before.files[0],object:applied?{...c.object,sha256:hash("after"),bytes:5}:c.object}]};
  const objectStateRef=f.artifact(c.opRoot,applied?"object-applied.json":"object-rolled-back.json",state);
  const parents=[{path:c.manifest.target.repository,dev:"1",ino:"9"}];
  const postimageRef=f.artifact(c.opRoot,"postimage.json",{schema:"negi-task-application-postimage/2",operationId:f.operationId,side:applied?"after":"before",target:c.manifest.target,
    originalObjectStateRef:c.beforeRef,objectStateRef,files:[{path:"a.txt",info:{dev:"1",ino:"2",bytes:applied?5:6,sha256:hash(applied?"after":"before")},parents}]});
  const checks:any[]=[];
  if(applied){const pair=generateKeyPairSync("rsa",{modulusLength:2048}),identity={schema:"negi-windows-job/2" as const,id:randomUUID(),rootPid:101,supervisorPid:102,helperSha256:hash("synthetic supervisor"),publicKey:pair.publicKey.export({type:"spki",format:"der"}).toString("base64")};
    const bytes=Buffer.from(JSON.stringify({...identity,activeProcesses:0,rootCode:0,at}));
    const envelope=Buffer.from(JSON.stringify({schema:"negi-windows-job-exit/1",receipt:bytes.toString("base64"),signature:sign("RSA-SHA256",bytes,pair.privateKey).toString("base64")}));
    const path=processTreeExitEvidencePath(join(c.opRoot,"verification-jobs"),identity);f.put(path,envelope);
    checks.push({requirement:"git diff --check",passed:true,outputSha256:hash(""),stderrSha256:hash(""),exitRef:path+"#sha256="+hash(envelope),identity});}
  const verificationRef=f.artifact(c.opRoot,"verification.json",{schema:"negi-task-application-verification/1",operationId:f.operationId,outcome:applied?"passed":"not_run",checks});
  const result=f.signed("result",{intentRef:c.intent.evidenceRef,journalRef,verificationRef,postimageRef,outcome});
  const nativeInput={operationId:f.operationId,repository:c.manifest.target.repository,gitDirectory:c.manifest.target.gitDirectory,commonDirectory:c.manifest.target.commonDirectory,stateRoot:c.opRoot,
    gitPins:[{path:join(c.manifest.target.repository,".git","HEAD"),bytes:Buffer.from("ref: refs/heads/main\n").toString("base64")}],files:[{path:"a.txt",before:Buffer.from("before").toString("base64"),after:Buffer.from("after").toString("base64")}]};
  const expected=applicationNativeCompletionExpectation(nativeInput,{outcome,journalRef,objectStateRef});
  const completionRef=f.artifact(c.opRoot,"native-completion.json",{schema:"negi-task-application-native-completion/1",...expected,
    finishedFrameSha256:hash(JSON.stringify({schema:expected.nativeSchema,phase:"finished",operationId:f.operationId,journalRef})),stdoutSha256:hash("synthetic frames"),stdoutBytes:32,parent:{pid:1,startToken:"2"},childPid:3,exitCode:0});
  const finished=f.signed("native-finish",{resultRef:result.evidenceRef,completionRef});
  f.signed("released",{resultRef:result.evidenceRef,nativeFinishRef:finished.evidenceRef});return {...c,result,checks};
}
const read=(f:ReturnType<typeof fixture>)=>readArchivedTaskApplications(f.archive,f.input);

test("authenticated complete catalogs prove no history; absent catalog/key remains held",async()=>{
  const f=fixture(),r=await read(f);assert.equal(r.status,"authenticated_application_history");assert.deepEqual(r.entries,[]);assert.equal(r.canExecute,false);assert.equal(r.canApply,false);assert.equal(r.canRollback,false);assert.equal(r.operationalState,null);
  f.files.delete(join(f.proofRoot,"server-signing-key"));assert.ok((await read(f)).missingChecks.includes("held_missing_application_catalog"));
});
test("a signed old phase or reservation never disappears with missing intent/directory",async()=>{
  for(const reserve of [false,true]){const f=fixture();if(reserve)f.put(join(f.proofRoot,"target-applications",f.input.config.runId,f.operationId),null);
    else f.signed("native-finish",{resultRef:"missing result",completionRef:"missing completion"});const r=await read(f);assert.equal(r.entries.length,1);assert.equal(r.entries[0].application,"held");}
});
test("catalog HMAC/schema is checked before filtering other Tasks and holds",async()=>{
  const f=fixture();f.signed("native-finish",{resultRef:"r",completionRef:"c"},false,{runId:"another-task"});
  const path=[...f.files.keys()].find(p=>p.includes("task-application-")&&p.endsWith(".json"))!;
  const envelope=JSON.parse(f.files.get(path)!.toString());envelope.signature="0".repeat(64);f.put(path,Buffer.from(JSON.stringify(envelope)+"\n"));await assert.rejects(read(f),/signature invalid/);
});
test("known cross-phase mismatch rejects even when the earlier intent is missing",async()=>{
  const f=fixture();f.signed("result",{intentRef:"missing",journalRef:"j",verificationRef:"v",postimageRef:"p",outcome:"applied"});
  f.signed("released",{resultRef:"foreign",nativeFinishRef:"finish"});await assert.rejects(read(f),/resultRef differs/);
});
test("unknown namespace, phase identity and wrong registration reject",async()=>{
  for(const change of ["namespace","phase","scope"]){const f=fixture();if(change==="namespace")f.put(join(f.proofRoot,"TASK-APPLICATION-foreign.json"),Buffer.from("{}"));
    else f.signed("native-finish",{resultRef:"r",completionRef:"c"},false,change==="phase"?{id:randomUUID()}:{bindingHash:"c".repeat(64)});
    await assert.rejects(read(f),/namespace|phase identity|registration differs/);}
});
test("original backups and human action are validated before missing-result hold",async()=>{
  const f=fixture(),c=captured(f);assert.ok((await read(f)).missingChecks.includes("held_missing_application_result"));
  f.put(join(c.opRoot,"before-0.bin"),Buffer.from("tampered"));await assert.rejects(read(f),/artifact changed/);
});
test("original Task result and acceptance at confirmation bind application; later revoke preserves history",async()=>{
  const f=fixture();completed(f);f.input.reviewEvents=[...f.input.reviewEvents,{key:"revoked",at:"2026-10-11T00:00:02.000Z",action:{type:"revoke",reasonRef:"later"}}];
  assert.equal((await read(f)).entries[0].application,"rolled_back");
  f.input.reviewEvents=f.input.reviewEvents.map((event,i)=>i===1?{...event,at:"2026-10-11T00:00:00.500Z"}:event);await assert.rejects(read(f),/acceptance was not active/);
  const g=fixture();captured(g);g.input.manifest!.resultRef="foreign";await assert.rejects(read(g),/original Task result/);
});
test("RSA Job completion and original object/native release authenticate applied history without authority",async()=>{
  const f=fixture(),c=completed(f,true),r=await read(f);assert.equal(r.status,"authenticated_application_history");assert.equal(r.entries[0].application,"applied");assert.equal(r.entries[0].undo,"not_requested");assert.equal(r.canAccept,false);
  const m=/^(.*)#sha256=/.exec(c.checks[0].exitRef)!;f.put(m[1]+".pending",Buffer.from("pending"));assert.ok((await read(f)).missingChecks.includes("held_pending_application_job_exit"));
  f.put(m[1],Buffer.from("{}"));await assert.rejects(read(f),/signed Job exit invalid/);
});
test("undo reservations and signed undo phases are separate; incomplete undo is held",async()=>{
  const f=fixture(),c=completed(f,true);f.put(join(c.opRoot,"undo"),null);let r=await read(f);assert.equal(r.entries[0].undo,"held");assert.ok(r.missingChecks.includes("held_missing_undo_intent"));
  f.signed("result",{intentRef:"foreign",journalRef:"j",objectStateRef:"o",quarantineRef:"q",postimageRef:"p",outcome:"rolled_back"},true,{configSha256:"d".repeat(64)});await assert.rejects(read(f),/catalog registration differs/);
});
async function completedUndo(f:ReturnType<typeof fixture>,c:ReturnType<typeof completed>) {
  const proofs=await openArchivedTaskProofs(f.archive,f.proofRoot);
  const io:TaskApplicationReadIO={readFile:(path,limit)=>f.archive.readFile(path,limit),assertDirectory:async path=>{assert.equal((await f.archive.stat(path))?.kind,"directory");},
    assertFileIdentity:async()=>{throw Error("synthetic fixture has no recovery identity");},
    readExitEvidence:async(root,identity)=>decodeProcessTreeExitEvidence(await f.archive.readFile(processTreeExitEvidencePath(root,identity),24_000),identity)};
  const history=await readReleasedApplication(proofs,f.input.config.runId,f.operationId,io),nativeInput=applicationUndoInput(history),nativeData=applicationUndoData(history),undoRoot=nativeInput.stateRoot;
  const tuple=applicationNativeCompletionExpectation(nativeInput,{outcome:"rolled_back",journalRef:"pending",objectStateRef:"pending",quarantineRef:"pending"},nativeData);
  const previewSha256=hash("synthetic undo preview");
  const plan={schema:"negi-task-application-undo-plan/1",runId:f.input.config.runId,operationId:f.operationId,previewSha256,original:undoOriginalRefs(history),plan:undoFilePlan(history),
    native:{schema:tuple.nativeSchema,ownerSha256:tuple.sources.ownerSha256,applicationSha256:tuple.sources.applicationSha256,undoSha256:tuple.sources.undoSha256,packetSha256:tuple.packetSha256}};
  const planRef=f.artifact(undoRoot,"undo-plan.json",plan),confirmationId=randomUUID();f.human(confirmationId,"task-rollback",c.manifest,undoConfirmationData(history,previewSha256));
  const intent=f.signed("intent",{planRef,confirmationRef:"user:http-application-undo:"+confirmationId,previewSha256},true);
  const schema="negi-task-application-native-journal/1",journalRef=f.artifact(undoRoot,"application.journal.jsonl",Buffer.from([
    {schema,phase:"acquired",operationId:f.operationId,files:1},{schema,phase:"undo-bound",operationId:f.operationId,packetSha256:tuple.packetSha256},
    {schema,phase:"rollback-start",step:1,path:"a.txt",operation:"modify",beforeSha256:hash("before"),afterSha256:hash("after")},
    {schema,phase:"rollback-done",step:1,path:"a.txt",operation:"modify",identity:{dev:"1",ino:"2"},sha256:hash("before")},
    {schema,phase:"outcome",operationId:f.operationId,outcome:"rolled_back"}].map(x=>JSON.stringify(x)).join("\n")+"\n"));
  const objectStateRef=f.artifact(undoRoot,"object-rolled-back.json",{...c.before,phase:"rolled_back"}),quarantineRef=f.artifact(undoRoot,"quarantine.json",{schema:"negi-task-application-undo-quarantine/1",operationId:f.operationId,files:[]});
  const postimageRef=f.artifact(undoRoot,"postimage.json",{schema:"negi-task-application-undo-postimage/1",operationId:f.operationId,target:c.manifest.target,
    files:[{path:"a.txt",info:{dev:"1",ino:"2",bytes:6,sha256:hash("before")},parents:history.postimage.files[0].parents}]});
  const result=f.signed("result",{intentRef:intent.evidenceRef,journalRef,objectStateRef,quarantineRef,postimageRef,outcome:"rolled_back"},true);
  const expected=applicationNativeCompletionExpectation(nativeInput,{outcome:"rolled_back",journalRef,objectStateRef,quarantineRef},nativeData);
  const completionRef=f.artifact(undoRoot,"native-completion.json",{schema:"negi-task-application-native-completion/1",...expected,
    finishedFrameSha256:hash(JSON.stringify({schema:expected.nativeSchema,phase:"finished",operationId:f.operationId,journalRef})),stdoutSha256:hash("synthetic undo frames"),stdoutBytes:32,parent:{pid:1,startToken:"2"},childPid:3,exitCode:0});
  const finished=f.signed("native-finish",{resultRef:result.evidenceRef,completionRef},true);f.signed("released",{resultRef:result.evidenceRef,nativeFinishRef:finished.evidenceRef},true);
  return {plan,undoRoot,confirmationId,previewSha256};
}
test("completed undo reuses original signed application, object plan, human decision and native release",async()=>{
  const f=fixture(),c=completed(f,true),{plan,undoRoot,confirmationId,previewSha256}=await completedUndo(f,c);
  const r=await read(f);assert.equal(r.status,"authenticated_application_history");assert.equal(r.entries[0].application,"applied");assert.equal(r.entries[0].undo,"rolled_back");assert.equal(r.canRollback,false);
  const bad={...plan,original:{...plan.original,resultRef:"foreign"}},badRef=f.artifact(undoRoot,"undo-plan.json",bad);
  f.signed("intent",{planRef:badRef,confirmationRef:"user:http-application-undo:"+confirmationId,previewSha256},true);
  await assert.rejects(read(f),/intentRef differs/);
});
test("Task3 archive ties both operations to its accepted review and original project",async()=>{
  const f=fixture(true),c=completed(f,true);
  await completedUndo(f,c);
  const request:ArchivedTask3ApplicationInput={task3Id:f.operationId,runId:c.manifest.runId,configSha256:c.manifest.configSha256,
    bindingHash:c.manifest.bindingHash,baseSha:c.manifest.target.head,verificationRequirements:[],
    repository:async()=>c.manifest.target.repository,
    accepted:{resultRef:c.manifest.resultRef,id:c.manifest.acceptanceRef.split(":").at(-1)!,at:"2026-10-11T00:00:00.000Z",
      delta:[{path:"a.txt",before:{path:"a.txt",oid:"2".repeat(40),mode:"100644"},
        after:{oid:"3".repeat(40),sha256:hash("after"),size:5,mode:"100644"}}]}};
  const history=await readArchivedTaskApplications(f.archive,request);
  assert.equal(history.status,"authenticated_application_history");
  assert.deepEqual(history.entries,[{operationId:f.operationId,application:"applied",undo:"rolled_back",reasons:[]}]);
  assert.equal(history.canRollback,false);
  await assert.rejects(readArchivedTaskApplications(f.archive,{...request,repository:async()=>join(f.setup,"foreign")}),/target differs/);
  await assert.rejects(readArchivedTaskApplications(f.archive,{...request,accepted:{...request.accepted!,at:"2026-10-11T00:00:02.000Z"}}),/signed acceptance/);
  await assert.rejects(readArchivedTaskApplications(f.archive,{...request,accepted:{...request.accepted!,delta:[]}}),/files differ/);
  f.files.delete(join(c.opRoot,"undo","native-completion.json"));
  const held=await readArchivedTaskApplications(f.archive,request);
  assert.equal(held.entries[0].undo,"held");
  assert.ok(held.missingChecks.includes("held_missing_application_evidence"));
});
test("capacity and expired immutable sessions never authenticate history",async()=>{
  const f=fixture();for(let i=0;i<=ARCHIVED_APPLICATION_BUDGET.maxOperations;i++)f.put(join(f.proofRoot,"target-applications",f.input.config.runId,randomUUID()),null);
  assert.ok((await read(f)).missingChecks.includes("held_application_budget"));f.expire();await assert.rejects(read(f),/archive expired/);
});
test("known legacy rollback and recovery links reject before unsupported/missing phase holds",async()=>{
  for(const change of ["rollback-request","rollback-result","native-ready","recovery-authority"]){const f=fixture(),c=completed(f);
    if(change.startsWith("rollback-")){
      const request=f.signed("rollback-request",{intentRef:change==="rollback-request"?"foreign":c.intent.evidenceRef,confirmationRef:"legacy",previewSha256:hash("legacy")});
      f.signed("rollback-result",{requestRef:change==="rollback-result"?"foreign":request.evidenceRef,journalRef:"legacy",outcome:"rolled_back"});
    }else{
      const ready=f.signed("native-ready",{checkpointRef:"pending checkpoint"});
      const recovery=f.signed("native-recovery-intent",{resultRef:c.result.evidenceRef,nativeReadyRef:change==="native-ready"?"foreign":ready.evidenceRef,planRef:"pending plan",readyRef:"pending ready"});
      if(change==="recovery-authority")f.signed("native-recovery-authorization",{resultRef:c.result.evidenceRef,readyRef:"pending ready",authorityRef:"foreign",mode:"resume-cleanup"},false,{id:randomUUID()});
      assert.ok(recovery);
    }
    await assert.rejects(read(f),/intentRef differs|requestRef differs|nativeReadyRef differs|authorityRef differs/);
  }
});
test("completed ordinary history cannot hide orphan or contradictory native/recovery phases",async()=>{
  const f=fixture();completed(f,true);f.signed("native-ready",{checkpointRef:"orphan checkpoint"});
  assert.ok((await read(f)).missingChecks.includes("held_unlinked_application_phase"));
  for(const kind of ["application","undo"]){const g=fixture(),c=completed(g,true);
    if(kind==="undo")g.signed("native-finish",{resultRef:"undo-result",completionRef:"undo-completion"},true);
    g.signed("native-recovery-intent",{resultRef:kind==="undo"?"undo-result":c.result.evidenceRef,nativeReadyRef:"orphan",planRef:"pending plan",readyRef:"pending ready"},kind==="undo");
    await assert.rejects(read(g),/mutually exclusive native completion branches/);
  }
  const g=fixture();g.signed("native-recovery-authorization",{resultRef:"missing",readyRef:"missing",authorityRef:"missing",mode:"future-mode"},false,{id:randomUUID()});
  await assert.rejects(read(g),/recovery authorization mode invalid/);
});
