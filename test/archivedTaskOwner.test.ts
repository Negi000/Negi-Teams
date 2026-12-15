import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,randomUUID,sign} from "node:crypto";
import {join} from "node:path";
import {test} from "node:test";
import {decodeProcessTreeExitEvidence,processTreeExitEvidenceLeaf,type SignedProcessTreeIdentity} from "../src/server/master/windowsProcessTree.ts";
import {readArchivedTaskOwner,archivedTaskOwnerCheckRoles} from "../src/server/orchestration/archivedTaskOwner.ts";
import type {VersionedTaskExecutionConfig} from "../src/server/orchestration/taskExecutionConfig.ts";
import type {VersionedTaskSnapshot} from "../src/server/orchestration/versionedTaskLedger.ts";
import type {ReadOnlyArchive} from "../src/server/orchestration/storageArchiveSession.ts";
import type {ArchivedTaskProofReader} from "../src/server/orchestration/archivedTaskProofs.ts";
import type {bindArchivedTaskScheduler} from "../src/server/orchestration/archivedRuntimeScheduler.ts";

const at="2026-10-11T00:00:00.000Z",root="C:\\original-archive\\output",sha="a".repeat(64);
const hash=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
const encode=(value:unknown)=>Buffer.from(JSON.stringify(value)+"\n");
const pair=generateKeyPairSync("rsa",{modulusLength:2048}),publicKey=(pair.publicKey.export({format:"der",type:"spki"})as Buffer).toString("base64");
function signed(tree:SignedProcessTreeIdentity,patch:Record<string,unknown>={}) {
  const receipt={...tree,activeProcesses:0,rootCode:0,at,...patch},bytes=Buffer.from(JSON.stringify(receipt));
  return {receipt,envelope:Buffer.from(JSON.stringify({schema:"negi-windows-job-exit/1",receipt:bytes.toString("base64"),signature:sign("RSA-SHA256",bytes,pair.privateKey).toString("base64")}))};
}
function fixture() {
  const config={runId:"archived-owner-task",outputDir:root,binding:{hash:"b".repeat(64),baseSha:"c".repeat(40)},
    verification:[{requirement:"fixed-check",program:"node",args:["--version"],timeoutMs:1000}]}as unknown as VersionedTaskExecutionConfig;
  const state={attempts:[{id:"attempt",state:"completed",dispatch:{intentId:"dispatch"}}],contract:{verification:["fixed-check"]},verification:{outcome:"passed",evidenceRef:"signed:verification"}}as unknown as VersionedTaskSnapshot;
  const identity={runId:config.runId,configSha256:sha,bindingHash:config.binding.hash,claimKey:"claim",attemptId:"attempt",intentId:"dispatch"};
  const owner={...identity,id:randomUUID(),pid:7,at,schema:"negi-task-execution-owner/3",processIdentity:{platform:"windows",pid:7,startToken:"1"},
    processProbe:{schema:"negi-windows-process-probe/1",relativePath:"job-supervisor-fixture/Supervisor.exe",sha256:sha}};
  const files=new Map<string,Buffer>(),trees:SignedProcessTreeIdentity[]=[],events:Record<string,unknown>[]=[];
  for(const [index,role]of["implementer","verification-0","verification-1"].entries()) {
    const tree:SignedProcessTreeIdentity={schema:"negi-windows-job/2",id:randomUUID(),rootPid:100+index,supervisorPid:200+index,helperSha256:sha,publicKey};trees.push(tree);
    const proof=signed(tree);files.set(join(root,"process-trees",processTreeExitEvidenceLeaf(tree)),proof.envelope);
    events.push({ownerId:owner.id,kind:"launch",role},{ownerId:owner.id,kind:"started",role,pid:tree.rootPid,tree},
      {ownerId:owner.id,kind:"exited",role,pid:tree.rootPid,tree:proof.receipt});
  }
  const saveEvents=()=>files.set(join(root,"execution-children.jsonl"),Buffer.from(events.map(row=>JSON.stringify(row)+"\n").join("")));
  files.set(join(root,"execution-owner.json"),encode(owner));saveEvents();files.set(join(root,"execution-finished.json"),encode({ownerId:owner.id,at}));
  const artifact={runId:config.runId,baseSha:config.binding.baseSha,requiredVerification:state.contract.verification,stoppedDuringVerification:false,
    mechanicalChecksPassed:true,humanAcceptance:null,processOwnership:{directory:root,scope:"Windows Job membership; external brokers are not contained"},
    checks:[...config.verification,{requirement:"git diff --check",program:"git",args:["diff","--check"]}].map(({requirement,program,args})=>
      ({requirement,program,args,passed:true,outputSha256:sha,stderrSha256:sha}))};
  const artifactPath=join(root,"verification.json"),artifactBytes=encode(artifact);files.set(artifactPath,artifactBytes);
  const proofs={async readTaskExecutionReceipt(){return {action:"verification",data:{evidenceRef:artifactPath+"#sha256="+hash(files.get(artifactPath)!)}};}}as unknown as ArchivedTaskProofReader;
  let active=true;
  const snapshot={assertActive(){if(!active)throw Error("expired");},async stat(path:string){this.assertActive();const bytes=files.get(path);return bytes?{kind:"file",size:bytes.length,sha256:hash(bytes)}:null;},
    async readFile(path:string,limit:number){this.assertActive();const bytes=files.get(path);assert.ok(bytes);assert.ok(bytes.length<=limit);return Buffer.from(bytes);},
    async readArtifact(base:string,ref:string){assert.equal(base,root);const [path,digest]=ref.split("#sha256=");assert.equal(hash(files.get(path)!),digest);return this.readFile(path,2_000_000);}}as unknown as ReadOnlyArchive;
  const scheduler={entry:{claimKey:"claim"}}as ReturnType<typeof bindArchivedTaskScheduler>;
  return {config,state,identity,owner,files,trees,events,artifact,artifactPath,saveEvents,
    read:()=>readArchivedTaskOwner(snapshot,config,sha,state,proofs,scheduler),expire(){active=false;}};
}

test("pure signed Job decoder binds identity, empty membership and canonical envelope bytes",()=>{
  const f=fixture(),tree=f.trees[0],proof=signed(tree);
  assert.deepEqual(decodeProcessTreeExitEvidence(proof.envelope,tree)?.receipt,proof.receipt);
  for(const bytes of [Buffer.concat([proof.envelope,Buffer.from("\n")]),Buffer.alloc(65537),signed(tree,{activeProcesses:1}).envelope,
    signed(tree,{rootCode:-1}).envelope,Buffer.from(proof.envelope.toString().replace('"signature":"','"signature":"AAAA'))])
    assert.equal(decodeProcessTreeExitEvidence(bytes,tree),null);
  assert.equal(decodeProcessTreeExitEvidence(proof.envelope,{...tree,id:randomUUID()}),null);
  const foreign=generateKeyPairSync("rsa",{modulusLength:2048});
  assert.equal(decodeProcessTreeExitEvidence(proof.envelope,{...tree,publicKey:(foreign.publicKey.export({format:"der",type:"spki"})as Buffer).toString("base64")}),null);
});

test("archive-only completion joins fixed check order, original claim/attempt and all signed Job exits",async()=>{
  const f=fixture(),before=[...f.files].map(([path,bytes])=>[path,hash(bytes)]);
  const result=await f.read();assert.equal(result.status,"authenticated_task_owner_finished");assert.equal(result.allRegisteredJobsEnded,true);
  assert.deepEqual(result.identity,f.identity);assert.deepEqual(result.requiredRoles,["implementer","verification-0","verification-1"]);assert.equal(result.jobs.length,3);
  for(const key of["canExecute","canAccept","canApply","canRollback"]as const)assert.equal(result[key],false);
  assert.deepEqual([...f.files].map(([path,bytes])=>[path,hash(bytes)]),before);
});

test("known owner/child/finished/signature corruption rejects even under a publication hold",async()=>{
  for(const change of["claim","attempt","intent","process-pid","finished","duplicate-exit","duplicate-tree","wrong-exit","passed-failed-job","bad-later-proof"]as const) {
    const f=fixture();f.files.set(join(root,"execution-recovery.lock"),Buffer.from("pending"));
    if(["claim","attempt","intent","process-pid"].includes(change)) {
      const changed={...f.owner};
      if(change==="claim")changed.claimKey="foreign";if(change==="attempt")changed.attemptId="foreign";if(change==="intent")changed.intentId="foreign";
      if(change==="process-pid")changed.processIdentity={...changed.processIdentity,pid:8};
      f.files.set(join(root,"execution-owner.json"),encode(changed));
    } else if(change==="finished")f.files.set(join(root,"execution-finished.json"),encode({ownerId:randomUUID(),at}));
    else if(change==="duplicate-exit"){f.events.push(f.events[2]);f.saveEvents();}
    else if(change==="duplicate-tree"){f.events[4].tree=f.trees[0];f.events[4].pid=f.trees[0].rootPid;f.saveEvents();}
    else if(change==="wrong-exit"){f.events[2].tree=signed(f.trees[0],{rootCode:1}).receipt;f.saveEvents();}
    else if(change==="passed-failed-job") {
      const proof=signed(f.trees[1],{rootCode:1});f.files.set(join(root,"process-trees",processTreeExitEvidenceLeaf(f.trees[1])),proof.envelope);
      f.events[5].tree=proof.receipt;f.saveEvents();
    }
    else {f.files.delete(join(root,"process-trees",processTreeExitEvidenceLeaf(f.trees[0])));f.files.set(join(root,"process-trees",processTreeExitEvidenceLeaf(f.trees[2])),Buffer.from("forged"));}
    await assert.rejects(f.read());
  }
});

test("finished timestamps use the original publisher canonical UTC contract even under a publication hold",async()=>{
  for(const held of[false,true])for(const timestamp of["0000-10-11T00:00:00.000Z","+010000-10-11T00:00:00.000Z","2026-10-11T00:00:00Z"]) {
    const f=fixture();
    f.files.set(join(root,"execution-finished.json"),encode({ownerId:f.owner.id,at:timestamp}));
    if(held)f.files.set(join(root,"execution-recovery.lock"),Buffer.from("pending"));
    await assert.rejects(f.read(),/finished record differs/);
  }
});

test("missing, legacy and interrupted completion remain held without current PID inspection or repair",async()=>{
  for(const change of["owner","finished","guard","recovery","finished-pending","exit","exit-pending","roles","legacy"]as const) {
    const f=fixture();
    if(change==="owner")f.files.delete(join(root,"execution-owner.json"));
    if(change==="finished")f.files.delete(join(root,"execution-finished.json"));
    if(change==="guard")f.files.set(join(root,"execution-guard.lock"),encode(f.owner));
    if(change==="recovery")f.files.set(join(root,"execution-recovery.lock"),Buffer.from("opaque"));
    if(change==="finished-pending")f.files.set(join(root,"execution-finished.json.pending"),Buffer.from("opaque"));
    if(change==="exit")f.files.delete(join(root,"process-trees",processTreeExitEvidenceLeaf(f.trees[1])));
    if(change==="exit-pending")f.files.set(join(root,"process-trees",processTreeExitEvidenceLeaf(f.trees[1])+".pending"),Buffer.from("opaque"));
    if(change==="roles"){f.events.splice(6,3);f.saveEvents();}
    if(change==="legacy"){const {processIdentity:ignoredIdentity,processProbe:ignoredProbe,...owner}=f.owner;f.files.set(join(root,"execution-owner.json"),encode({...owner,schema:"negi-task-execution-owner/2"}));}
    const before=[...f.files].map(([path,bytes])=>[path,hash(bytes)]),result=await f.read();
    assert.match(result.status,/^held_/);assert.equal(result.canExecute,false);assert.deepEqual([...f.files].map(([path,bytes])=>[path,hash(bytes)]),before);
  }
});

test("fixed check plan binds commands, ownership and unstarted failed checks",()=>{
  const f=fixture();assert.equal(archivedTaskOwnerCheckRoles(f.config,f.state,f.artifact).length,3);
  const artifact=structuredClone(f.artifact);artifact.checks[0].outputSha256=null as unknown as string;artifact.checks[0].stderrSha256=null as unknown as string;
  assert.throws(()=>archivedTaskOwnerCheckRoles(f.config,f.state,artifact),/unstarted passing/);
  artifact.checks[0].passed=false;artifact.mechanicalChecksPassed=false;
  const state={...f.state,verification:{...f.state.verification!,outcome:"failed" as const}};
  assert.deepEqual(archivedTaskOwnerCheckRoles(f.config,state,artifact),["implementer","verification-1"]);
  artifact.checks[1].args=["status"];assert.throws(()=>archivedTaskOwnerCheckRoles(f.config,state,artifact),/fixed check/);
  const foreign=structuredClone(f.artifact);foreign.processOwnership.directory+="-foreign";
  assert.throws(()=>archivedTaskOwnerCheckRoles(f.config,f.state,foreign),/ownership/);
});

test("failed checks with zero Job exit can represent interruption and remain completed ownership evidence",async()=>{
  const f=fixture();f.state.verification!.outcome="failed";f.artifact.mechanicalChecksPassed=false;f.artifact.checks[0].passed=false;
  f.files.set(f.artifactPath,encode(f.artifact));
  assert.equal((await f.read()).status,"authenticated_task_owner_finished");
});

test("expiry, oversized records and incomplete child tails reject rather than repair",async()=>{
  const f=fixture();f.expire();await assert.rejects(f.read(),/expired/);
  const big=fixture();big.files.set(join(root,"execution-owner.json"),Buffer.alloc(32001));await assert.rejects(big.read(),/capacity/);
  const tail=fixture();tail.files.set(join(root,"execution-children.jsonl"),Buffer.from('{"tail":'));await assert.rejects(tail.read(),/tail/);
});
