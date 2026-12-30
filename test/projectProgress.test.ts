import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomUUID,X509Certificate} from "node:crypto";
import {once} from "node:events";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {Participants} from "../src/server/participants/store.ts";
import {readPeer,sha} from "../src/server/orchestration/peerTransport.ts";
import {openProjectProgress} from "../src/server/orchestration/projectProgress.ts";
import {createTask3DevelopmentHttp} from "../src/server/orchestration/task3PlanningHttp.ts";
import {createPair,splitPairSettings} from "../src/server/orchestration/task3Pair.ts";
import {proposalApproval} from "../src/server/orchestration/transferProposal.ts";

function submit(db:Participants,project="navi"){
  return db.submitLocalDevelopment({version:1,project,op:"submitDevelopment",requestId:randomUUID(),revision:1,
    confirm:true,operation:"plan",executionBudgetMicros:0,goal:"private goal",later:"not shared",success:"private spec"}).taskId;
}
function plan(db:Participants,project:string){
  const taskId=submit(db,project);
  const request=db.claimDevelopment(taskId,project,1,"auth","choice");
  db.recordDevelopment("auth",{...request,phase:"completed"});
  return {taskId,project,revision:1,authority:"auth",draftId:randomUUID(),planningId:request.requestId,
    generation:1,config:"a".repeat(64),approval:"c".repeat(64)};
}

test("project snapshots keep old active work, bound history, and never refresh expired receipts",t=>{
  let now=100;
  const db=new Participants(":memory:",()=>now);
  t.after(()=>db.close());
  const waiting=submit(db);
  const active=submit(db);
  const request=db.claimDevelopment(active,"navi",1,"auth","choice");
  db.recordDevelopment("auth",{...request,phase:"needs-reconciliation"});
  const history=Array.from({length:12},()=>plan(db,"navi").taskId);
  const other=submit(db,"private");
  const [navi,empty]=db.projectProgress(["navi","teams"]);
  assert.deepEqual(navi.tasks.map(r=>r.taskId),[active,waiting,...history.slice(-5).reverse()]);
  assert.deepEqual(navi.tasks.map(r=>r.stage),["needs-reconciliation","pending",...Array(5).fill("completed")]);
  assert.deepEqual(empty,{project:"teams",tasks:[],more:false});
  assert(!JSON.stringify(navi).includes(other));
  const last=submit(db);
  now+=86400000;
  const rows=db.projectProgress(["navi"])[0].tasks;
  assert.deepEqual(rows.slice(0,2),[{taskId:active,stage:"needs-reconciliation"},{taskId:last,stage:"expired"}]);
  assert(!rows.some(r=>r.taskId===waiting));
  assert.equal(db.developmentById(last)?.state,"pending");
  for(let i=0;i<31;i++)submit(db,"teams");
  const [full]=db.projectProgress(["teams"]);
  assert(full.more);
  assert.equal(new Set(full.tasks.map(r=>r.taskId)).size,30);
});

test("a revoked participant's request leaves the active set without rewriting history",t=>{
  const db=new Participants(":memory:");
  t.after(()=>db.close());
  const project="teams";
  const token=db.invite({project,agent:"navi",access:"speak",capabilities:["design"],expiresAt:Date.now()+3600000});
  db.handle(token,{project,version:1,op:"accept",requestId:"join"});
  db.handle(token,{project,version:1,op:"submitDevelopment",requestId:"test",revision:1,confirm:true,
    operation:"plan",executionBudgetMicros:0,goal:"private goal",later:"not shared",success:"private spec"});
  const read=()=>db.projectProgress([project])[0].tasks;
  const [{taskId}]=read();
  db.revoke(project,"navi");
  assert.deepEqual(read(),[{taskId,stage:"revoked"}]);
  for(let i=0;i<5;i++)plan(db,project);
  assert(!read().some(r=>r.taskId===taskId));
  assert.equal(db.developmentById(taskId)?.state,"pending");
});

test("registration, actual owner, step counts and approval changes are separate from plan completion",t=>{
  const db=new Participants(":memory:");
  t.after(()=>db.close());
  const pin=plan(db,"teams"),{taskId}=pin;
  const read=()=>db.projectProgress(["teams"])[0].tasks.find(x=>x.taskId===taskId)!;
  assert.equal(read().stage,"completed");
  db.consumeExecution({...pin,generation:0});
  assert.equal(read().stage,"registered");
  assert.deepEqual(db.projectProgress(["teams"],(draft,config)=>{
    assert.equal(draft,pin.draftId);
    assert.equal(config,pin.config);
    return "applied";
  })[0].tasks,[{taskId,stage:"applied"}]);
  const owner={host:"win",agent:"codex"},target={host:"pi",agent:"codex"};
  const scope={pin,epoch:1,baseSha:"a".repeat(40),repositoryId:"teams",target,allowedPaths:["fixture.txt"]};
  const checkpoint="b".repeat(64),evidence="e".repeat(64);
  db.transferExecution(scope,owner,checkpoint,evidence,"offer",
    ["check","verify"].map((id,i)=>({id,completed:i===0,access:"read-only"})));
  for(let i=0;i<8;i++)plan(db,"teams");
  for(let i=0;i<31;i++)submit(db,"teams");
  assert.equal(db.projectProgress(["teams"])[0].tasks[0].taskId,taskId);
  assert.equal(read().stage,"offered");
  assert.equal(db.projectProgress(["teams"],()=>assert.fail("handoff must win"))[0].tasks[0].stage,"offered");
  db.transferExecution(scope,owner,checkpoint,evidence,"accept");
  const expected={taskId,owner:target,completed:1,total:2,stage:"received"};
  assert.deepEqual(read(),{...expected,approval:undefined});
  const proposal={version:2,path:"fixture.txt",before:"d".repeat(64),after:null,result:checkpoint,
    expires:Date.now()+60000,commitment:"f".repeat(64)};
  const approval=proposalApproval(taskId,db.resumeTransfer(taskId,evidence,{action:"preview"}),proposal);
  db.requestTransferReview(taskId,evidence,proposal,approval);
  assert.deepEqual(read(),{...expected,approval:"requested"});
  const {ticket}=db.transferReview(taskId,"auth").review!;
  db.approveTransferReview("auth",{taskId,version:2,ticket,approval});
  assert.deepEqual(read(),{...expected,approval:"granted"});
});

test("sharing reuses only the configured pair's endpoint and trust, and requires a separate port",async()=>{
  const common={ca:join(tmpdir(),"ca"),key:join(tmpdir(),"key"),cert:join(tmpdir(),"crt"),peerSha256:"a".repeat(64)};
  const target={host:"pi",agent:"codex"};
  const base={...common,project:"teams",repositoryId:"teams",target,port:39851};
  const send={...base,mode:"send",bind:"100.64.0.8",owner:{host:"win",agent:"codex"}};
  const receive={...base,mode:"receive",hostname:send.bind,repository:tmpdir(),
    receiptRoot:tmpdir(),checkoutRoot:tmpdir(),hooksRoot:tmpdir()};
  const progress={port:39855,projects:["teams","navi"]};
  assert.equal(splitPairSettings(send).board,undefined);
  for(const endpoint of [send,receive]){
    const {pair,board}=splitPairSettings({...endpoint,progress});
    assert.deepEqual(pair,endpoint);
    assert.deepEqual(board!(),{...common,mode:endpoint.mode,...progress,
      ...(endpoint===send?{bind:send.bind}:{hostname:send.bind})});
    const service=createPair(pair,()=>false,null,undefined);
    assert.equal(service.info()?.project,"teams");
    assert.doesNotMatch(JSON.stringify(service.info()),/navi|39855|peerSha256/);
    assert.equal(service.progressInfo(),undefined);
    service.close();
  }
  for(const extra of [{port:send.port},{peerSha256:"b".repeat(64)},{bind:"100.64.0.9"},{key:"override"}]){
    const {pair,board}=splitPairSettings({...send,progress:{...progress,...extra}});
    assert.throws(()=>board!());
    assert.deepEqual(pair,send);
  }
  const invalid=splitPairSettings({...receive,progress:{...progress,projects:[]}});
  await assert.rejects(openProjectProgress(invalid.board!(),undefined,()=>false));
});

async function portOf(server:ReturnType<typeof createServer>){
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const addr=server.address();
  assert(addr && typeof addr==="object");
  return addr.port;
}

test("only two pinned peers with the same explicit projects can follow the authenticated read-only board",async t=>{
  const db=new Participants(":memory:");
  const root=mkdtempSync(join(tmpdir(),"negi-projects-"));
  t.after(()=>{db.close();rmSync(root,{force:true,recursive:true});});
  const ssl=(...args:string[])=>execFileSync("openssl",args,{cwd:root,stdio:"pipe"});
  const keys=["-newkey","ec","-pkeyopt","ec_paramgen_curve:prime256v1","-nodes"];
  ssl("req","-x509",...keys,"-days","1","-subj","/CN=TestCA","-keyout","ca.key","-out","ca.crt",
    "-addext","basicConstraints=critical,CA:TRUE");
  writeFileSync(join(root,"ext"),"subjectAltName=IP:127.0.0.1\nbasicConstraints=CA:FALSE\n");
  const issue=(name:string)=>{
    ssl("req","-new",...keys,"-subj","/CN="+name,"-keyout",name+".key","-out",name+".csr");
    ssl("x509","-req","-days","1","-in",name+".csr","-CA","ca.crt","-CAkey","ca.key",
      "-CAcreateserial","-extfile","ext","-out",name+".crt");
    const cert=join(root,name+".crt"),key=join(root,name+".key");
    return {files:{cert,key},sha:new X509Certificate(readFileSync(cert)).fingerprint256.replaceAll(":","").toLowerCase()};
  };
  const win=issue("win"),pi=issue("pi"),other=issue("other");
  const reserve=createServer(),port=await portOf(reserve);
  await new Promise<void>(resolve=>reserve.close(()=>resolve()));
  const base={port,ca:join(root,"ca.crt"),projects:["teams","navi"]};
  const send={...base,mode:"send",bind:"127.0.0.1",...win.files,peerSha256:pi.sha};
  const receive={...base,mode:"receive",hostname:"127.0.0.1",...pi.files,peerSha256:win.sha,projects:["navi","teams"]};
  const idle=()=>false;
  await assert.rejects(openProjectProgress({...send,bind:"0.0.0.0"},db,idle));
  await assert.rejects(openProjectProgress({...receive,projects:[]},undefined,idle));
  await assert.rejects(openProjectProgress({...receive,projects:["navi","navi"]},undefined,idle));
  let held=false;
  let local="accepted";
  const sender=await openProjectProgress(send,db,()=>held,()=>local);
  const receiver=await openProjectProgress(receive,undefined,idle);
  t.after(()=>{receiver.close();sender.close();});
  const taskId=submit(db);
  const teams=submit(db,"teams");
  const first=await receiver.read();
  assert(first);
  assert.deepEqual(first,await sender.read());
  assert.deepEqual(first.groups,[{project:"navi",tasks:[{taskId,stage:"pending"}],more:false},
    {project:"teams",tasks:[{taskId:teams,stage:"pending"}],more:false}]);
  submit(db,"private");
  assert.equal(await receiver.read(first.tag),null);
  for(const extra of [{projects:["navi"]},{projects:["navi","private"]},other.files,{peerSha256:other.sha}]){
    const stranger=await openProjectProgress({...receive,...extra},undefined,idle);
    await assert.rejects(stranger.read());
    stranger.close();
  }
  let selected:typeof receiver|"configuration"|"duplicate"=receiver;
  const handler=createTask3DevelopmentHttp({token:"local"},{board:()=>selected});
  const server=createServer((req,res)=>void handler(req,res,new URL(req.url!,"http://localhost")));
  const url="http://127.0.0.1:"+await portOf(server)+"/api/planning/development";
  t.after(()=>{server.closeAllConnections();server.close();});
  const headers={cookie:"ebi_auth=local"};
  const get=(extra={})=>fetch(url+"/projects",{headers:{...headers,...extra}});
  assert.equal((await (await fetch(url,{headers})).json()).boardOnly,true);
  for(const error of ["duplicate","configuration"] as const){
    selected=error;
    assert.equal((await (await fetch(url,{headers})).json()).board,error);
    assert.equal((await get()).status,404);
    const forwarded=await fetch(url,{headers:{...headers,forwarded:"for=127.0.0.1"}});
    assert.equal((await forwarded.json()).board,undefined);
  }
  selected=receiver;
  assert.equal((await fetch(url+"/projects")).status,401);
  assert.equal((await get({forwarded:"for=127.0.0.1"})).status,404);
  assert.equal((await fetch(url+"/projects?navi",{headers})).status,404);
  assert.equal((await fetch(url+"/projects",{headers,method:"POST"})).status,405);
  assert.equal((await get({"if-none-match":"*"})).status,400);
  const response=await get();
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.equal(response.headers.get("etag"),first.tag);
  assert.deepEqual(await response.json(),first.groups);
  const prior={"if-none-match":first.tag};
  selected=await openProjectProgress({...receive,projects:["teams"]},undefined,idle);
  assert.equal((await get(prior)).status,403);
  selected.close();
  selected=receiver;
  assert.equal((await get(prior)).status,304);
  held=true;
  assert.equal((await get(prior)).status,503);
  db.claimDevelopment(teams,"teams",1,"auth","choice");
  held=false;
  const current=await get(prior);
  assert.equal(current.status,200);
  assert.notEqual(current.headers.get("etag"),first.tag);
  assert.deepEqual(await current.json(),[first.groups[0],{project:"teams",tasks:[{taskId:teams,stage:"planning"}],more:false}]);
  const pin=plan(db,"navi");
  db.consumeExecution({...pin,generation:0});
  const accepted=await receiver.read();
  assert(accepted);
  assert.deepEqual(accepted.groups[0].tasks.find(t=>t.taskId===pin.taskId),{taskId:pin.taskId,stage:"accepted"});
  const legacy=(tag?:string)=>readPeer(receive,"/v1/projects",{
    "x-negi-projects":sha(JSON.stringify(["negi-projects/1",receive.projects])),
    ...(tag?{"If-None-Match":tag}:{})});
  let tag=accepted.tag;
  for(local of ["applied","rolled-back"]){
    const current=await receiver.read(tag);
    assert(current);
    assert.deepEqual(current.groups[0].tasks.find(t=>t.taskId===pin.taskId),{taskId:pin.taskId,stage:local});
    assert.equal(await receiver.read(current.tag),null);
    assert.deepEqual(await legacy(),accepted.groups);
    assert.equal(await legacy(accepted.tag),undefined);
    tag=current.tag;
  }
  receiver.close();
  await assert.rejects(receiver.read());
});
