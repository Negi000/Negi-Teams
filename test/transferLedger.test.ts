import {test,type TestContext} from "node:test";
import assert from "node:assert/strict";
import {Participants} from "../src/server/participants/store.ts";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";

const checkpoint="a".repeat(64),proof="b".repeat(64),next="c".repeat(64),peer="d".repeat(64);
const owner={host:"pi",agent:"codex"},target={host:"win",agent:"claude"};
const steps=[{id:"inspect",completed:true,access:"read-only"},{id:"edit",completed:false,access:"workspace-write"},
  {id:"check",completed:false,access:"read-only"}];
function setup(t:TestContext){
  const folder=mkdtempSync(join(tmpdir(),"transfer-"));
  const path=join(folder,"core.sqlite");
  const db=new Participants(path),other=new Participants(path);
  t.after(()=>{db.close();other.close();});
  // Node runs after hooks in registration order. Windows holds open SQLite files.
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const token=db.invite({project:"walk",agent:"navi",access:"speak",capabilities:["design"],expiresAt:Date.now()+600000});
  db.handle(token,{version:1,project:"walk",op:"accept",requestId:"join"});
  const taskId=String(db.handle(token,{version:1,project:"walk",op:"submitDevelopment",requestId:"one",
    revision:1,confirm:true,operation:"plan",executionBudgetMicros:0,goal:"歩数を表示",later:"位置情報",success:"架空データで検証"}).taskId);
  const req=db.claimDevelopment(taskId,"walk",1,"auth","choice");
  db.recordDevelopment("auth",{...req,phase:"completed"});
  const pin={taskId,project:"walk",revision:1,planningId:req.requestId,authority:"auth",draftId:"draft",
    config:"config",approval:"approval",generation:1};
  db.consumeExecution({...pin,generation:0});
  const scope={pin,repositoryId:"walk",baseSha:"a".repeat(40),epoch:1,target,allowedPaths:["src"]};
  const offer=(s=steps)=>db.transferExecution(scope,owner,checkpoint,proof,"offer",s);
  const accept=()=>other.transferExecution(scope,owner,checkpoint,proof,"accept");
  const status=()=>db.sharedProgress(token,{version:1,project:"walk",op:"developmentStatus",submissionId:"one"},
    {authorityId:async()=>"auth",status:async()=>null},async()=>({id:"draft",phase:"ready",resumable:true,configSha256:"config"}));
  return {db,other,taskId,pin,scope,offer,accept,status};
}

test("recall invalidates delayed offers, receipts, previews and old starts",async t=>{
  const {db,other,taskId,pin,offer,accept,status}=setup(t);
  offer();
  const cancel={action:"cancel" as const,taskId,version:1,proof};
  other.decideTransfer(cancel);
  assert.throws(accept);
  assert.throws(offer);
  assert.throws(()=>db.decideTransfer(cancel));
  assert.throws(()=>db.consumeExecution(pin));
  assert.equal(db.transferredDraft(pin.draftId),false);
  assert.equal((await status()).progress,"resumable");
  db.consumeExecution({...pin,generation:2});
});

test("redirect binds a new generation to one peer and keeps the original host held",async t=>{
  const {db,other,taskId,pin,scope,offer,accept,status}=setup(t);
  offer();accept();
  const replacement={host:"lab",agent:"codex"};
  const decision={action:"redirect" as const,taskId,version:2,proof,target:{...replacement,peerSha256:peer}};
  other.decideTransfer(decision);
  assert.equal((await status()).transferStage,"redirected");
  assert.throws(accept);
  assert.throws(()=>db.consumeExecution({...pin,generation:2}));
  const s={...scope,pin:{...pin,generation:2},epoch:4,target:replacement};
  assert.throws(()=>db.transferExecution(s,owner,next,next,"offer",steps,proof));
  assert.throws(()=>db.transferExecution({...s,target},owner,next,next,"offer",steps,peer));
  db.transferExecution(s,owner,next,next,"offer",steps,peer);
  assert.equal((await status()).handoff,"awaiting-receipt");
  db.transferExecution(s,owner,next,next,"accept");
  assert.equal((await status()).handoff,"transferred");
  assert.throws(()=>other.resumeTransfer(taskId,proof,{action:"preview"}));
});

test("unknown claim blocks rollback and new starts until explicit no-dispatch evidence",async t=>{
  const {db,other,taskId,offer,accept,status}=setup(t);
  assert.throws(()=>offer([...steps,steps[0]]));
  assert.throws(()=>offer(steps.slice(1)));
  offer();accept();
  const approve={action:"approve" as const,version:2,approval:next,result:next,taskId,proof};
  const claim={action:"claim" as const,version:2,approval:next,checkpoint};
  assert.throws(()=>other.resumeTransfer(taskId,proof,claim));
  db.decideTransfer(approve);
  const issued=other.resumeTransfer(taskId,proof,claim);
  assert.ok(issued.claim);
  assert.equal((await status()).transferStage,"reconciling");
  assert.throws(()=>db.resumeTransfer(taskId,proof,claim));
  assert.throws(()=>db.decideTransfer({action:"cancel",version:3,taskId,proof}));
  const reset={action:"not-started" as const,version:3,taskId,proof,checkpoint,claim:issued.claim};
  assert.throws(()=>db.decideTransfer({...reset,checkpoint:next}));
  db.decideTransfer(reset);
  assert.throws(()=>db.resumeTransfer(taskId,proof,{action:"finish",version:3,claim:issued.claim!,result:next}));
  assert.throws(()=>db.resumeTransfer(taskId,proof,{...claim,version:4}));
  db.decideTransfer({...approve,version:4});
  const second=db.resumeTransfer(taskId,proof,{...claim,version:4});
  assert.throws(()=>db.resumeTransfer(taskId,proof,{action:"finish",version:5,claim:second.claim!,result:proof}));
  db.resumeTransfer(taskId,proof,{action:"finish",version:5,claim:second.claim!,result:next});
  assert.throws(()=>db.decideTransfer({action:"cancel",version:6,taskId,proof}));
});

test("cancel a pending reassignment without restoring the original approval",t=>{
  const {db,taskId,offer,accept,pin}=setup(t);
  offer();
  db.decideTransfer({action:"redirect",taskId,version:1,proof,target:{host:"lab",agent:"claude",peerSha256:peer}});
  db.decideTransfer({action:"cancel",taskId,version:2,proof});
  assert.throws(accept);
  assert.throws(()=>db.consumeExecution({...pin,generation:2}));
  db.consumeExecution({...pin,generation:3});
});

test("same Git bytes cannot silently replace the reviewed execution boundary",t=>{
  const {db,taskId,scope,offer,accept}=setup(t);
  offer();
  assert.equal(offer(),"awaiting-receipt");
  for(const change of [{id:"different"},{access:"workspace-write"}])
    assert.throws(()=>offer([...steps.slice(0,2),{...steps[2],...change}]));
  assert.throws(()=>offer(steps.map((s,i)=>({...s,completed:i<2}))));
  for(const change of [{baseSha:"f".repeat(40)},{allowedPaths:["src","docs"]},{repositoryId:"other"}])
    assert.throws(()=>db.transferExecution({...scope,...change},owner,checkpoint,proof,"accept"));
  accept();
  const view=db.resumeTransfer(taskId,proof,{action:"preview"});
  assert.match(view.workflowSha256!,/^[a-f0-9]{64}$/);
  assert.deepEqual(view.completed,["inspect"]);
  assert.equal(view.next?.id,"edit");
  assert.throws(()=>offer(steps.slice(0,2)));
  assert.deepEqual(db.resumeTransfer(taskId,proof,{action:"preview"}),view);
});

test("management review expires, cannot survive recall and binds the grant to the staged deadline",async t=>{
  const {createHash}=await import("node:crypto");
  const {db,other,taskId,scope,offer,accept}=setup(t);
  offer();accept();
  const now=Date.now();
  t.mock.method(Date,"now",()=>now);
  const remote=db.resumeTransfer(taskId,proof,{action:"preview"});
  const summary={task:taskId,revision:1,host:scope.target,config:scope.pin.config,base:scope.baseSha,
    checkout:"local",source:peer,expires:now+600000,remote,step:{id:"edit",path:"src/b",expected:"a",replaceWith:"b"},
    result:next,receipt:"private"};
  const stage=(s=summary)=>other.stageTransferReview({summary:s,
    approval:createHash("sha256").update(JSON.stringify(s)).digest("hex")});
  for(const change of [{config:"wrong"},{host:owner},{expires:now},{step:{...summary.step,path:"src/../outside"}},
    {step:{...summary.step,id:"check"}},{remote:{...remote,checkpoint:next}}]){
    assert.throws(()=>stage({...summary,...change}));
  }
  const approval=createHash("sha256").update(JSON.stringify(summary)).digest("hex");
  const first=stage();
  const approve=(ticket:string)=>db.approveTransferReview("auth",{taskId,version:2,ticket,approval});
  t.mock.method(Date,"now",()=>now+300000);
  assert.throws(()=>approve(first.ticket));
  const second=stage();
  t.mock.method(Date,"now",()=>now+599999);
  assert.equal(approve(second.ticket).expires,summary.expires);
  t.mock.method(Date,"now",()=>summary.expires);
  assert.throws(()=>other.resumeTransfer(taskId,proof,{action:"claim",version:2,approval,checkpoint}));
  const fresh={...summary,expires:summary.expires+60000};
  const pending=stage(fresh);
  other.decideTransfer({taskId,version:2,action:"cancel",proof});
  assert.throws(()=>db.approveTransferReview("auth",{taskId,version:2,ticket:pending.ticket,
    approval:createHash("sha256").update(JSON.stringify(fresh)).digest("hex")}));
  assert.equal(db.transferReview(taskId,"auth")?.phase,"cancelled");
});

test("remote review restricts fields, peer, scope, deadline and read-only boundary",async t=>{
  const {parseProposal,proposalApproval}=await import("../src/server/orchestration/transferProposal.ts");
  const {db,other,taskId,offer,accept}=setup(t);
  offer(steps.map(s=>({...s,completed:s.id!=="check"})));accept();
  const remote=db.resumeTransfer(taskId,proof,{action:"preview"});
  assert.ok(remote.next);
  const p={version:2,expires:Date.now()+60000,path:"src/b",before:next,after:null,result:checkpoint,commitment:peer};
  const encode=(value:object)=>Buffer.from(JSON.stringify(value)).toString("base64url");
  assert.deepEqual(parseProposal(encode(p)),p);
  for(const change of [{path:"src/../outside"},{path:"/absolute"},{path:"src\\file"},
    {expected:"private"},{checkout:"private"},{after:"invalid"},{commitment:null}]){
    assert.throws(()=>parseProposal(encode({...p,...change})));
  }
  assert.throws(()=>parseProposal("a".repeat(1601)));
  const send=(proposal:typeof p,evidence=proof,expected=proposalApproval(taskId,remote,proposal))=>
    other.requestTransferReview(taskId,evidence,proposal,expected);
  assert.throws(()=>send(p,next));
  assert.throws(()=>send(p,proof,checkpoint));
  for(const change of [{version:1},{result:next},{after:peer,result:next},{path:"outside"},{expires:Date.now()-1}]){
    assert.throws(()=>send({...p,...change}));
  }
  assert.ok(!("review" in db.transferReview(taskId,"auth")!));
  const response=send(p);
  assert.deepEqual(send(p),response);
  const view=db.transferReview(taskId,"auth");
  assert.ok(view && "review" in view && view.review);
  db.approveTransferReview("auth",{taskId,version:2,ticket:String(view.review.ticket),approval:response.approval});
  assert.throws(()=>send(p));
  const started=other.resumeTransfer(taskId,proof,{action:"claim",version:2,approval:response.approval,checkpoint});
  assert.ok(started.claim);
  assert.throws(()=>send(p));
});

test("T3 template must match the journal and cannot be replaced on a repeated offer",async t=>{
  const {createWorkflowTemplate}=await import("../src/server/orchestration/executionAssignment.ts");
  const {db,scope,taskId,accept}=setup(t);
  const template=createWorkflowTemplate({id:"walk",version:1,title:"walk",steps:steps.map(({id},i)=>({
    id,role:{id,version:1,hash:next},dependsOn:i?[steps[i-1].id]:[],contextFrom:[]
  }))});
  const offer=(workflow:typeof template,boundary=steps)=>
    db.transferExecution(scope,owner,checkpoint,proof,"offer",boundary,peer,workflow);
  assert.throws(()=>offer({...template,title:"tampered"}));
  assert.throws(()=>offer(template,[steps[0],steps[2],steps[1]]));
  assert.equal(db.transferStatus(taskId),undefined);
  offer(template);
  assert.equal(offer(template),"awaiting-receipt");
  const updated=createWorkflowTemplate({id:"walk",version:2,title:"walk",steps:template.steps});
  assert.throws(()=>offer(updated));
  accept();
  const preview=db.resumeTransfer(taskId,proof,{action:"preview"});
  assert.deepEqual(preview.workflow,template);
  assert.deepEqual(preview.access,steps.map(s=>s.access));
});

test("preflight sees an offered reservation across connections but permits independent Pi and Windows paths",t=>{
  const {db,other,scope,offer,accept}=setup(t);
  const overlapping={...scope,allowedPaths:["SRC/ui/file.ts"]};
  assert.equal(other.handoffOccupied(overlapping),false);
  offer();
  assert.equal(other.handoffOccupied(overlapping),true);
  assert.equal(other.handoffOccupied({...scope,allowedPaths:["docs"]}),false);
  accept();
  assert.equal(db.handoffOccupied(overlapping),true);
  assert.equal(db.handoffOccupied({...scope,allowedPaths:["src2"]}),false);
});
