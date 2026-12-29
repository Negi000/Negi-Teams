// After the server build, run once per endpoint with isolated test certificates:
// node scripts/qa-pair-progress.mjs send|receive tls.json playwright-core/index.mjs browser
// Only the progress and discovery routes cross the network. Workflow events
// are fixtures on the sender. No real task, checkout, provider or publication.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { Participants } from "../dist/server/server/participants/store.js";
import { createPair } from "../dist/server/server/orchestration/task3Pair.js";
import { createTask3PlanningHttp } from "../dist/server/server/orchestration/task3PlanningHttp.js";
import { transferEvidence } from "../dist/server/server/orchestration/task3Transfer.js";
import { proposalApproval } from "../dist/server/server/orchestration/transferProposal.js";
import { createWorkflowTemplate } from "../dist/server/server/orchestration/executionAssignment.js";

const [, ,mode,file,pw,binary]=process.argv;
assert(["send","receive"].includes(mode));
const {chromium}=await import(pathToFileURL(resolve(pw)).href);
const browser=await chromium.launch({executablePath:resolve(binary),headless:true,chromiumSandbox:true,
  args:["--disable-background-networking","--disable-component-update"]});
const root=mkdtempSync(join(tmpdir(),"negi-sync-"));
const project="steps",owner={host:"win",agent:"codex"},target={host:"pi",agent:"codex"};
const config={...JSON.parse(readFileSync(file,"utf8")),project,mode,repositoryId:project,target};
const checkpoint="b".repeat(64),proof="d".repeat(64);
const db=new Participants(":memory:");
let hold=false,reads=0,pair,server,scope,evidence;
const auth={token:randomUUID()};
const stages=[];
try{
  if(mode==="send"){
    const {taskId}=db.submitLocalDevelopment({version:1,project,op:"submitDevelopment",requestId:"fixture",revision:1,
      confirm:true,operation:"plan",executionBudgetMicros:0,goal:"歩数の判定",later:"公開",success:"状態の一致"});
    const request=db.claimDevelopment(taskId,project,1,"auth","choice");
    db.recordDevelopment("auth",{...request,phase:"completed"});
    const pin={taskId,project,revision:1,authority:"auth",draftId:randomUUID(),planningId:request.requestId,
      generation:1,config:"a".repeat(64),approval:"c".repeat(64)};
    db.consumeExecution({...pin,generation:0});
    scope={pin,epoch:1,baseSha:"a".repeat(40),repositoryId:project,target,allowedPaths:["fixture.txt"]};
    evidence=transferEvidence({...config,owner,checkpoint});
    const read=db.transferProgress.bind(db);
    db.transferProgress=(...args)=>{const p=read(...args);reads++;return p;};
    pair=createPair({...config,owner},()=>hold,{readOnly:false,registeredOffer:async()=>({scope,checkpoint}),
      handoffPacket:async()=>assert.fail("no checkout in this test")});
    await pair.start({taskId,planningId:pin.planningId,generation:1},db,"auth");
    const steps=["inspect","check"].map((id,i)=>({id,completed:i===0,access:"read-only"}));
    const workflow=createWorkflowTemplate({id:"steps",title:"Fixture",version:1,steps:steps.map(({id},i)=>({
      id,dependsOn:i?["inspect"]:[],contextFrom:i?["inspect"]:[],role:{id:"role-"+id,version:1,hash:"a".repeat(64)}}))});
    db.transferExecution(scope,owner,checkpoint,evidence,"offer",steps,config.peerSha256,workflow);
    // Allow the other browser to see the initial state and an unchanged response.
    const deadline=Date.now()+105000;
    while(reads<2 && Date.now()<deadline)await delay(200);
    assert(reads>=2,"receiver did not read the initial offer");
  }else{
    const profile={active:true,project,repository:root,allowedPaths:["fixture.txt"],
      config:{verification:[{requirement:"fixture",program:process.execPath,args:["--version"],timeoutMs:5000}]}};
    pair=createPair({...config,checkoutRoot:root,hooksRoot:root,receiptRoot:root},()=>false,null,undefined,[profile]);
    const deadline=Date.now()+260000;
    for(;;){
      try{await pair.start({});break;}
      catch(error){if(Date.now()>deadline)throw error;await delay(1500);}
    }
  }
  const link=pair.progressInfo();
  const handler=createTask3PlanningHttp(null,auth,undefined,undefined,undefined,undefined,
    mode==="send"?()=>db:undefined,undefined,undefined,{pair});
  server=createServer((req,res)=>void handler(req,res,new URL(req.url,"http://localhost")));
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const url="http://127.0.0.1:"+server.address().port;
  const page=await browser.newPage({viewport:{width:390,height:780}});
  const errors=[],codes=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("response",r=>{if(r.url().endsWith("/progress"))codes.push(r.status());});
  await page.context().addCookies([{name:"ebi_auth",value:auth.token,url}]);
  await page.goto(url+"/planning/development");
  const panel=page.locator("[data-sync]");
  async function visible(text){
    await panel.filter({hasText:text}).waitFor({timeout:22000});
    assert((await panel.textContent()).includes(link.taskId));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    stages.push(text);
  }
  await visible("転送中・受領確認待ち");
  if(mode==="send"){
    await delay(2000);
    db.transferExecution(scope,owner,checkpoint,evidence,"accept");
  }
  await visible("受信済み");
  await visible("pi ／ codex");
  // A request and a grant change the view, not the workflow version.
  let approval;
  if(mode==="send"){
    await delay(2500);
    const {taskId}=scope.pin;
    const proposal={version:2,path:"fixture.txt",before:proof,after:null,result:checkpoint,
      expires:Date.now()+60000,commitment:"e".repeat(64)};
    approval=proposalApproval(taskId,db.resumeTransfer(taskId,evidence,{action:"preview"}),proposal);
    db.requestTransferReview(taskId,evidence,proposal,approval);
  }
  await visible("元の端末で承認待ち");
  if(mode==="send"){
    await delay(2500);
    const {taskId}=scope.pin;
    const {ticket}=db.transferReview(taskId,"auth").review;
    db.approveTransferReview("auth",{taskId,version:2,ticket,approval});
  }
  await visible("承認済み・移行先で再開待ち");
  if(mode==="send"){await delay(3000);hold=true;}
  await visible("最新状態は未確認");
  assert((await panel.textContent()).includes("1 / 2 工程完了"));
  if(mode==="send"){
    // Simulate a previously authorized step finishing while access is held.
    const {taskId}=scope.pin;
    const claim=db.resumeTransfer(taskId,evidence,{action:"claim",version:2,checkpoint,approval});
    db.resumeTransfer(taskId,evidence,{action:"finish",version:claim.version,claim:claim.claim,result:checkpoint});
    await delay(4000);
    hold=false;
  }
  await visible("全工程終了・検証待ち");
  assert((await panel.textContent()).includes("2 / 2 工程完了"));
  if(mode==="send"){
    await delay(6500);
    const {taskId}=scope.pin;
    db.resumeTransfer(taskId,evidence,{action:"verified",version:4,checkpoint,digest:proof,policy:proof});
    db.acceptTransferResult("auth",taskId,5,proof);
  }
  await visible("受け入れ済み");
  assert.deepEqual(errors,[]);
  assert([200,304,503].every(code=>codes.includes(code)));
  console.log(JSON.stringify({mode,platform:process.platform,browser:browser.version(),taskId:link.taskId,
    stages:stages.length,unchanged:codes.includes(304),recovered:true,accepted:true}));
  if(mode==="send")await delay(4500);
} catch(e){
  console.error("last visible stage",stages.length);
  throw e;
} finally {
  pair?.close();
  server?.close();server?.closeAllConnections();
  await browser.close();
  db.close();
  rmSync(root,{recursive:true,force:true});
}
