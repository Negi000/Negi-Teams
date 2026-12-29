import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { execFile, execFileSync } from "node:child_process";
import { readdir, mkdir, mkdtemp, readFile, realpath, rm, writeFile, unlink, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WorkContinuity } from "../src/server/orchestration/workContinuity.ts";
import { createTask3StandaloneGit, task3GitBaseTree } from "../src/server/orchestration/task3WorktreeGit.ts";
import { inspectGitHandoff,exportGitHandoff,restoreGitHandoff } from "../src/server/orchestration/task3GitHandoff.ts";

async function fixture(t:TestContext){
  const root=await realpath(await mkdtemp(join(tmpdir(),"t35-")));
  // Release server and SQLite handles before Windows removes the fixture.
  const release: Array<() => void> = [];
  t.after(async () => {
    for (const close of release.reverse()) close();
    await rm(root,{recursive:true,force:true});
  });
  const hooksRoot=join(root,"hooks"), repository=join(root,"pi"),checkout=join(root,"worker");
  const dest={repository:join(root,"win"),checkout:join(root,"received"),hooksRoot};
  const git=(dir:string,...args:string[])=>execFileSync("git",["-C",dir,"-c","core.autocrlf=false","-c","user.name=Test","-c","user.email=test@example.invalid","-c","core.hooksPath="+hooksRoot,"-c","commit.gpgsign=false",...args],{encoding:"utf8",env:{...process.env,GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:process.platform==="win32"?"NUL":"/dev/null"}}).trim();
  await mkdir(hooksRoot); await mkdir(join(repository,"src"),{recursive:true});
  git(repository,"init","--template="+hooksRoot,"-b","main");
  await writeFile(join(repository,"src","a"),"base\n");
  await writeFile(join(repository,"src","b"),"remove\n");
  git(repository,"add",".");git(repository,"commit","-m","initial");
  git(root,"clone","--quiet","--no-hardlinks","--template="+hooksRoot,repository,dest.repository);
  const baseSha=git(repository,"rev-parse","HEAD");
  await createTask3StandaloneGit({repository,checkout,hooksRoot,baseSha,entries:await task3GitBaseTree(repository,baseSha)});
  const pin={taskId:"task",project:"walk",revision:1,planningId:"plan",authority:"auth",draftId:"draft",config:"config",approval:"approval",generation:1};
  const scope={pin,repositoryId:"walk",baseSha,epoch:1,target:{host:"win",agent:"claude"},allowedPaths:["src"]};
  await writeFile(join(checkout,"src","a"),"changed\r\n");
  return {scope,source:{repository,checkout},dest,git,release};
}

test("transfer between independent repositories then fence the previous worker",async t=>{
  const {scope,source,dest,git}=await fixture(t);
  const binary=Buffer.from([255,1,0,3]);
  await unlink(join(source.checkout,"src","b"));
  await writeFile(join(source.checkout,"src","日本語.bin"),binary);
  await writeFile(join(source.checkout,"src","empty"),"");
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  const evidence="e".repeat(64),core=new WorkContinuity(db,c=>!("evidence" in c)||c.evidence===evidence);
  const owner={project:"walk",taskId:"task",revision:1,host:"pi",agent:"codex"};
  core.apply({...owner,operation:"start",kind:"start",repository:"walk",base:scope.baseSha,writes:["src"],resources:[],version:0,epoch:0});
  const {checkpoint}=await inspectGitHandoff(scope,source);
  const packet=await exportGitHandoff(scope,source,checkpoint);
  core.apply({...owner,kind:"handoff",operation:"offer",target:scope.target,evidence,checkpoint,version:1,epoch:1});
  const result=await restoreGitHandoff(scope,dest,checkpoint,packet);
  assert.deepEqual(result,{checkpoint,files:4,executionAuthorized:false});
  core.apply({...owner,...scope.target,kind:"accept",operation:"take",base:scope.baseSha,checkpoint:result.checkpoint,version:2,epoch:1});
  assert.throws(()=>core.apply({...owner,kind:"progress",operation:"late",version:3,epoch:1,checkpoint}),/stale/);
  for(const {repository,checkout} of [source,dest]){
    assert.equal(git(repository,"status","--porcelain"),"");
    assert.equal(await readFile(join(checkout,"src","a"),"utf8"),"changed\r\n");
    assert.deepEqual(await readFile(join(checkout,"src","日本語.bin")),binary);
    assert.equal((await stat(join(checkout,"src","empty"))).size,0);
    await assert.rejects(stat(join(checkout,"src","b")),{code:"ENOENT"});
  }
  await assert.rejects(restoreGitHandoff(scope,dest,checkpoint,packet));
  assert.equal((await inspectGitHandoff(scope,dest)).checkpoint,checkpoint);
});

test("returning to the same Pi agent preserves both edits and fences its original session",async t=>{
  const {scope,source,dest,git}=await fixture(t);
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  const core=new WorkContinuity(db,()=>true);
  const task={project:"walk",taskId:"task",revision:1};
  const pi={host:"pi",agent:"codex"},win=scope.target;
  const evidence="e".repeat(64),base=scope.baseSha;
  core.apply({...task,...pi,operation:"start",kind:"start",repository:"walk",base,writes:["src"],resources:[],version:0,epoch:0});
  const first=(await inspectGitHandoff(scope,source)).checkpoint;
  const packet=await exportGitHandoff(scope,source,first);
  core.apply({...task,...pi,kind:"handoff",operation:"offer",target:win,evidence,checkpoint:first,version:1,epoch:1});
  await restoreGitHandoff(scope,dest,first,packet);
  core.apply({...task,...win,kind:"accept",operation:"take",base,checkpoint:first,version:2,epoch:1});

  await writeFile(join(dest.checkout,"src","b"),"Windows\r\n");
  const back={...scope,epoch:2,target:pi};
  const second=(await inspectGitHandoff(back,dest)).checkpoint;
  const updated=await exportGitHandoff(back,dest,second);
  const returned={...source,hooksRoot:dest.hooksRoot,checkout:join(source.checkout,"..","returned")};
  core.apply({...task,...win,kind:"handoff",operation:"return",target:pi,evidence,checkpoint:second,version:3,epoch:2});
  await assert.rejects(restoreGitHandoff(back,returned,second,packet));
  await assert.rejects(restoreGitHandoff(back,{...returned,checkout:source.checkout},second,updated));
  const result=await restoreGitHandoff(back,returned,second,updated);
  assert.equal(result.executionAuthorized,false);
  core.apply({...task,...pi,kind:"accept",operation:"retake",base,checkpoint:second,version:4,epoch:2});
  const change={...task,kind:"progress" as const,checkpoint:second,version:5};
  assert.throws(()=>core.apply({...change,...pi,operation:"old-pi",epoch:1}),/stale/);
  assert.throws(()=>core.apply({...change,...win,operation:"old-win",epoch:2}),/stale/);
  core.apply({...change,...pi,operation:"new-pi",epoch:3});
  assert.equal(await readFile(join(returned.checkout,"src","a"),"utf8"),"changed\r\n");
  assert.equal(await readFile(join(returned.checkout,"src","b"),"utf8"),"Windows\r\n");
  assert.equal(await readFile(join(source.checkout,"src","b"),"utf8"),"remove\n");
  for(const repo of [source.repository,dest.repository])assert.equal(git(repo,"status","--porcelain"),"");
});

test("reject changes after review, wrong recipient, generation, content or destination HEAD",async t=>{
  const {scope,source,dest,git}=await fixture(t);
  const {checkpoint}=await inspectGitHandoff(scope,source);
  const packet=await exportGitHandoff(scope,source,checkpoint);
  for(const change of [{epoch:2},{target:{...scope.target,host:"other"}},{pin:{...scope.pin,generation:2}},{allowedPaths:["src/a"]}])
    await assert.rejects(restoreGitHandoff({...scope,...change},dest,checkpoint,packet),/checkpoint mismatch/);
  const bad=JSON.parse(packet.toString()); bad.contents[0]="YQ==";
  await assert.rejects(restoreGitHandoff(scope,dest,checkpoint,Buffer.from(JSON.stringify(bad))),/content mismatch/);
  await writeFile(join(source.checkout,"src","a"),"later");
  await assert.rejects(exportGitHandoff(scope,source,checkpoint),/review changed/);
  git(dest.repository,"commit","--allow-empty","-m","moved");
  await assert.rejects(restoreGitHandoff(scope,dest,checkpoint,packet));
  await assert.rejects(stat(dest.checkout),{code:"ENOENT"});
});

test("never silently omit private or out-of-scope files",async t=>{
  const {scope,source}=await fixture(t);
  for(const name of ["src/.env.local","extra","src/auth.json","src/Alias.pem"]){
    const path=join(source.checkout,name);
    await writeFile(path,"synthetic");
    await assert.rejects(inspectGitHandoff(scope,source),/private|scope/);
    await unlink(path);
  }
});

test("offline operator CLI passes bytes only by a separate packet and refuses overwrite",async t=>{
  const {scope,source,dest}=await fixture(t);
  const config=join(dest.repository,"..","local.json"),packet=join(dest.repository,"..","private.packet");
  const run=(op:string,...args:string[])=>JSON.parse(execFileSync(process.execPath,
    ["--import","tsx","scripts/git-handoff.mjs",op,config,...args],{encoding:"utf8",stdio:"pipe"}));
  await writeFile(config,JSON.stringify({scope,...source,hooksRoot:dest.hooksRoot}));
  const {checkpoint}=run("inspect");
  assert.throws(()=>run("export",checkpoint,join(source.checkout,"bad.packet")));
  assert.ok(run("export",checkpoint,packet).bytes>0);
  assert.throws(()=>run("export",checkpoint,packet));
  await writeFile(config,JSON.stringify({scope,...dest}));
  assert.deepEqual(run("restore",checkpoint,packet),{checkpoint,files:1,executionAuthorized:false});
});

test("handoff exposes only recognized Codex model and effort from the signed editor",async()=>{
  const {projectHandoffContext}=await import("../src/server/orchestration/task3HandoffContext.ts");
  const {TASK3_NATIVE_CODEC}=await import("../src/server/orchestration/task3NativePolicy.ts");
  const {TASK3_PLANNER_CODEC}=await import("../src/server/orchestration/codexExecutionCatalog.ts");
  function project(profile:Record<string,unknown>){
    const role={id:"editor"};
    const assignment={roles:[{definition:role,binding:{profile:{model:"gpt-6.1-sol",parameters:{effort:"medium"},
      accountRef:"private-account",...profile}}}],workflow:{hash:"workflow",steps:[{id:"edit",role,contextFrom:[]}]}};
    const input={source:{objective:"guide",acceptance:["check"]},config:{configSha256:"config",assignment}};
    const output=projectHandoffContext(input as any,"edit",new Map());
    assert(!JSON.stringify(output).includes("private-account"));
    return [output.model,output.effort];
  }
  for(const codec of [TASK3_NATIVE_CODEC,TASK3_PLANNER_CODEC]){
    assert.deepEqual(project(codec),["gpt-6.1-sol","medium"]);
    for(const override of [{adapterId:"other"},{adapterVersion:"future"},{providerId:"other"},
      {parameters:{}},{parameters:{effort:"medium",extra:true}}])
      assert.deepEqual(project({...codec,...override}),[null,null]);
  }
});

test("mTLS pull, interrupted receipt, durable source fencing and verified restart",async t=>{
  const {serveTransfer,receiveTransfer,readTransferProgress,progressLink}=await import("../src/server/orchestration/task3Transfer.ts");
  const {Participants}=await import("../src/server/participants/store.ts");
  const {createServer}=await import("node:net");
  const {X509Certificate}=await import("node:crypto");
  const {scope,source,dest,release,git}=await fixture(t);
  const bare=join(source.repository,"..","remote.git");
  if(process.platform==="linux"){
    // SSH transport stays inside the temporary fixture, with no network or credentials.
    git(source.repository,"clone","--bare","--no-hardlinks",".",bare);
    const shim=join(source.repository,"..","ssh-test");
    await writeFile(shim,`#!/bin/sh
case "$*" in
  *git-upload-pack*) exec git upload-pack ../remote.git ;;
  *git-receive-pack*) exec git receive-pack ../remote.git ;;
  *) exit 1 ;;
esac
`,{mode:0o700});
    for(const [key,value] of [["user.name","Trial"],["user.email","trial@example.invalid"],["core.sshCommand",shim],
      ["ssh.variant","simple"],["remote.origin.url","git@github.com:example/fixture.git"]])
      git(source.repository,"config",key,value);
  }
  const root=join(source.repository,"..");
  await writeFile(join(source.checkout,"src/a"),"changed\n"); // git diff --check rejects the CRLF transport fixture
  const openssl=(...args:string[])=>execFileSync("openssl",args,{cwd:root,stdio:"pipe"});
  openssl("req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=TestCA",
    "-keyout","ca.key","-out","ca.crt","-addext","basicConstraints=critical,CA:TRUE");
  await writeFile(join(root,"ext"),"subjectAltName=IP:127.0.0.1\nbasicConstraints=CA:FALSE\n");
  const issue=async(name:string)=>{
    openssl("req","-new","-newkey","rsa:2048","-nodes","-subj","/CN="+name,
      "-keyout",name+".key","-out",name+".csr");
    openssl("x509","-req","-days","1","-in",name+".csr","-CA","ca.crt","-CAkey","ca.key",
      "-CAcreateserial","-extfile","ext","-out",name+".crt");
    const cert=join(root,name+".crt"),key=join(root,name+".key");
    const hash=new X509Certificate(await readFile(cert)).fingerprint256.replaceAll(":","").toLowerCase();
    return {cert,key,hash};
  };
  const pi=await issue("pi"),win=await issue("win"),other=await issue("unregistered");
  const listener=createServer();
  await new Promise<void>(resolve=>listener.listen(0,"127.0.0.1",resolve));
  const address=listener.address();assert.ok(address&&typeof address==="object");
  await new Promise<void>(resolve=>listener.close(()=>resolve()));
  const path=join(root,"participants.sqlite");
  let db=new Participants(path);
  release.push(()=>db.close());
  const token=db.invite({project:"walk",agent:"navi",access:"speak",capabilities:["design"],expiresAt:Date.now()+600000});
  db.handle(token,{version:1,project:"walk",op:"accept",requestId:"join"});
  const submission=db.handle(token,{version:1,project:"walk",op:"submitDevelopment",requestId:"one",
    revision:1,confirm:true,operation:"plan",executionBudgetMicros:0,goal:"歩数を表示",later:"位置情報",success:"架空データで検証"});
  scope.pin.taskId=String(submission.taskId);
  scope.pin.draftId=crypto.randomUUID();
  scope.pin.config="e".repeat(64);
  const req=db.claimDevelopment(scope.pin.taskId,"walk",1,"auth","choice");
  scope.pin.planningId=req.requestId;
  db.recordDevelopment("auth",{...req,phase:"completed"});
  db.consumeExecution({...scope.pin,generation:0});
  const {checkpoint}=await inspectGitHandoff(scope,source);
  const common={scope,checkpoint,port:address.port,expires:Date.now()+300000,ca:join(root,"ca.crt")};
  const client={...common,...dest,...win,hostname:"127.0.0.1",peerSha256:pi.hash};
  let calls=0,lost=true,lostReview=true,lostFinish=true,loseCollectionReply=false;
  const {createWorkflowTemplate}=await import("../src/server/orchestration/executionAssignment.ts");
  const workflow=createWorkflowTemplate({id:"walk",title:"歩数表示",version:1,
    steps:["inspect","edit","check"].map((id,i)=>{
      const dependsOn=i===0?[]:[i===1?"inspect":"edit"];
      return {id,dependsOn,contextFrom:dependsOn,role:{id:"role-"+id,version:2,hash:"a".repeat(64)}};
    })});
  const {projectHandoffContext}=await import("../src/server/orchestration/task3HandoffContext.ts");
  const fixtureContext={source:{objective:"edit file",acceptance:["confirmed"],secret:"not forwarded"},
    config:{configSha256:scope.pin.config,assignment:{workflow,roles:[{definition:{id:"role-check"},binding:{profile:{}}},{definition:{id:"role-edit"},binding:{profile:{
      adapterId:"codex-app-server",providerId:"openai",adapterVersion:"negi-codex-task3.1",model:"gpt-6.3-astra",
      parameters:{effort:"medium"},accountRef:"not forwarded"}}}]}}} as any;
  const evidence=new Map<string,any>([
    ["inspect",{outcome:{status:"completed",outputs:[{name:"note",text:"edit the sample"}]},outputRef:"not forwarded"}],
    ["unrelated",{outcome:{status:"completed",outputs:[{name:"private",text:"not forwarded"}]}}]
  ]);
  assert.throws(()=>projectHandoffContext(fixtureContext,"edit",new Map()));
  const {verificationPolicy}=await import("../src/server/orchestration/task3TransferVerification.ts");
  const verification=[{requirement:"edited example",program:await realpath(process.execPath),args:["-e",
    "if(require('node:fs').readFileSync('src/b','utf8').trim()!=='edited')process.exit(1)"],timeoutMs:10000}];
  const {createPair}=await import("../src/server/orchestration/task3Pair.ts");
  const {discoverTransfer}=await import("../src/server/orchestration/task3Transfer.ts");
  const pair={project:"walk",repositoryId:"walk",target:scope.target,port:address.port,ca:common.ca};
  const sender=createPair({...pair,mode:"send",cert:pi.cert,key:pi.key,peerSha256:win.hash,
    bind:"127.0.0.1",owner:{host:"pi",agent:"codex"}},()=>false,{
    readOnly:false,async registeredOffer(input){
      assert.deepEqual(input.pin,scope.pin);
      return {scope,checkpoint};
    },async handoffPacket(){throw Error("discovery must not start a transfer");}
  } as any,undefined);
  const input={taskId:scope.pin.taskId,planningId:req.requestId,generation:1};
  await assert.rejects(sender.start({...input,bind:"127.0.0.1"},db,"auth"));
  await assert.rejects(sender.start({...input,generation:2},db,"auth"));
  await assert.rejects(sender.start(input,db,"different"));
  const {EditOccupied}=await import("../src/server/orchestration/workContinuity.ts");
  await assert.rejects(sender.start(input,Object.assign(Object.create(db),{
    executionSource:db.executionSource.bind(db),transferStatus:db.transferStatus.bind(db),assertEditAvailable:()=>{throw new EditOccupied({path:"src"})}
  }),"auth"),EditOccupied);
  assert.equal(sender.info()?.taskId,undefined);
  await sender.start(input,db,"auth");
  try{
    await assert.rejects(sender.start(input,db,"auth"));
    const receiverConfig={...pair,mode:"receive",hostname:"127.0.0.1",cert:win.cert,key:win.key,
      peerSha256:pi.hash,repository:dest.repository,checkoutRoot:root,hooksRoot:dest.hooksRoot,receiptRoot:root,file:"src/b"};
    const profile={active:true,project:"walk",repository:dest.repository,allowedPaths:["src"],config:{verification}};
    const inferred={...receiverConfig,repository:undefined};
    assert.throws(()=>createPair(inferred,()=>false,null,undefined,[]));
    assert.throws(()=>createPair(inferred,()=>false,null,undefined,[profile,profile]));
    const receiver=createPair(inferred,()=>false,null,undefined,[profile]);
    await assert.rejects(receiver.start({hostname:"localhost"}));
    await assert.rejects(discoverTransfer({...receiverConfig,...other}));
    await assert.rejects(discoverTransfer({...receiverConfig,peerSha256:other.hash}));
    await assert.rejects(createPair({...receiverConfig,project:"other"},()=>false,null,undefined,[profile]).start({}));
    await assert.rejects(createPair(receiverConfig,()=>false,null,undefined,[]).start({}));
    await receiver.start({});
    assert.equal(receiver.receiver()?.info.taskId,input.taskId);
    assert.ok(!JSON.stringify(receiver.receiver()?.info).includes(root));
    const link=receiver.progressInfo()!;
    assert.deepEqual(link,sender.progressInfo());
    assert.equal(link.taskId,input.taskId);
    const initial=await receiver.progress(link.id);
    assert.deepEqual(initial?.progress,{phase:"waiting",version:0,completed:0,total:0});
    assert.deepEqual(await sender.progress(link.id),initial);
    assert.equal(await receiver.progress(link.id,initial!.tag),null);
    await assert.rejects(receiver.progress("0".repeat(64)));
    const remote={...client,expires:link.expires};
    await assert.rejects(readTransferProgress({...remote,scope:{...scope,epoch:scope.epoch+1}}));
    await assert.rejects(readTransferProgress({...remote,peerSha256:other.hash}));
    await assert.rejects(readTransferProgress({...remote,...other}));
    const {createTask3DevelopmentHttp}=await import("../src/server/orchestration/task3PlanningHttp.ts");
    const handler=createTask3DevelopmentHttp({token:"operator"},{pair:receiver});
    const http=await import("node:http");
    const ui=http.createServer((req,res)=>void handler(req,res,new URL(req.url!,"http://localhost")));
    await new Promise<void>(ok=>ui.listen(0,"127.0.0.1",ok));
    try{
      const addr=ui.address();assert.ok(addr&&typeof addr==="object");
      const api="http://127.0.0.1:"+addr.port+"/api/planning/development/progress";
      const headers={cookie:"ebi_auth=operator","X-Negi-Progress-ID":link.id};
      const read=(extra={})=>fetch(api,{headers:{...headers,...extra}});
      assert.equal((await fetch(api)).status,401);
      assert.equal((await read({forwarded:"for=192.0.2.1"})).status,404);
      assert.equal((await read({"X-Negi-Progress-ID":"other"})).status,404);
      assert.equal((await read({"If-None-Match":"bad"})).status,400);
      assert.equal((await fetch(api,{method:"POST",headers})).status,405);
      const first=await read();
      assert.equal(first.headers.get("etag"),initial!.tag);
      assert.deepEqual(await first.json(),initial!.progress);
      assert.equal((await read({"If-None-Match":initial!.tag})).status,304);
    }finally{ui.close();ui.closeAllConnections();}
    assert.equal(db.transferStatus(input.taskId),undefined);
    await assert.rejects(receiver.start({}));
    receiver.close();
    assert.equal(receiver.progressInfo(),undefined);
    await assert.rejects(receiver.progress(link.id));
    assert.equal(receiver.receiver(),undefined);
  }finally{sender.close();}
  const close=await serveTransfer({...common,...pi,bind:"127.0.0.1",owner:{host:"pi",agent:"codex"},peerSha256:win.hash},
    {transferProgress:(...args)=>db.transferProgress(...args),
    requestTransferReview(...args){
      const reply=db.requestTransferReview(...args);
      if(lostReview){lostReview=false;throw Error("lost review response");}
      return reply;
    },resumeTransfer(...args){
      if(lostFinish&&args[2].action==="finish"){lostFinish=false;throw Error("interrupted finish");}
      return db.resumeTransfer(...args);
    },transferExecution(...args){
      if(lost&&args[4]==="accept"){lost=false;throw Error("connection lost");}
      return db.transferExecution(...args);
    }},{async handoffContext(_scope,id,results){return projectHandoffContext(fixtureContext,id,evidence,results);},
      async collectHandoff(...args){
        await execution.collectHandoff(...args);
        if(loseCollectionReply){loseCollectionReply=false;throw Error("lost collection reply");}
      },
      async handoffPolicy(){return verificationPolicy(["edited example"],verification);},
      async handoffPacket(s,c){calls++;return {workflow,packet:await exportGitHandoff(s,source,c),boundary:[
      {id:"inspect",completed:true,access:"read-only"},{id:"edit",completed:false,access:"workspace-write"},
      {id:"check",completed:false,access:"read-only"}]};}},()=>true);
  release.push(close);
  await assert.rejects(discoverTransfer(client));
  const {createTask3PlanningHttp}=await import("../src/server/orchestration/task3PlanningHttp.ts");
  const {createServer:http}=await import("node:http");
  const {createDestination}=await import("../src/server/orchestration/task3Destination.ts");
  const edit={...client,receipt:join(root,scope.pin.taskId+"-1-2.json"),
    step:{id:"edit",path:"src/b",expected:"remove\n",replaceWith:"edited\n"}};
  const last={...edit,receipt:join(root,"check.receipt"),step:{id:"check",path:"src/b",expected:"edited\n"}};
  assert.throws(()=>createDestination({...client,file:"other/b",receiptRoot:root}));
  assert.throws(()=>createDestination({...edit,file:"src/b",receiptRoot:root}));
  let dispatches=0,selectionRef="selected";
  const profile={active:true,project:"walk",repository:dest.repository,allowedPaths:["src"],config:{verification}};
  assert.throws(()=>createDestination({...client,verification,file:"src/b",receiptRoot:root}));
  const newDestination=()=>createDestination({...client,file:"src/b",receiptRoot:root},()=>false,{
    status:()=>({phase:"ready",account:"chatgpt",selectedAccount:{ready:true,selectionRef}} as any),
    async suggestHandoff(input,beforeSend){
      assert.equal(input.model,"gpt-6.3-astra");
      assert.equal(input.effort,"medium");
      assert.doesNotMatch(input.text,/not forwarded/);
      assert.equal(JSON.parse(input.text).content,"remove\n");
      await beforeSend();
      dispatches++;
      return "edited\n";
    }
  },[profile]);
  const destination=newDestination();
  const localHandler=createTask3PlanningHttp(null,{token:"operator"},undefined,undefined,undefined,undefined,undefined,destination);
  const local=http((req,res)=>void localHandler(req,res,new URL(req.url!,"http://localhost")));
  await new Promise<void>(ok=>local.listen(0,"127.0.0.1",ok));
  release.push(()=>local.close());
  const bind=local.address();assert.ok(bind&&typeof bind==="object");
  const home="http://127.0.0.1:"+bind.port,api=home+"/api/planning/development";
  const localHeaders={origin:home,cookie:"ebi_auth=operator","content-type":"application/json"};
  const info=await (await fetch(api,{headers:localHeaders})).json();
  assert.equal(info.destination.taskId,scope.pin.taskId);
  assert.ok(!JSON.stringify(info).includes(root));
  const localPost=(operation:string,data={},extra={})=>fetch(api+"/destination",{method:"POST",
    headers:{...localHeaders,...extra},body:JSON.stringify({operation,registration:info.destination.registration,...data})});
  assert.equal((await localPost("receive",{},{cookie:""})).status,401);
  assert.equal((await localPost("receive",{},{origin:"https://example.org"})).status,403);
  assert.equal((await localPost("receive",{},{"x-forwarded-for":"127.0.0.1"})).status,404);
  assert.equal((await localPost("receive",{registration:scope.pin.taskId})).status,409);
  assert.equal((await localPost("receive",{checkout:root})).status,409);
  await assert.rejects(receiveTransfer({...client,...other}));
  await assert.rejects(receiveTransfer({...client,peerSha256:other.hash}));
  await assert.rejects(receiveTransfer({...client,checkpoint:"a".repeat(64)}));
  await assert.rejects(receiveTransfer({...client,expires:1}));
  assert.equal(calls,0);
  assert.equal((await localPost("receive")).status,409);
  assert.equal(calls,1);
  const before=await stat(join(dest.checkout,"src","a"));
  db.close();db=new Participants(path);
  assert.ok(db.transferredDraft(scope.pin.draftId));
  assert.throws(()=>db.consumeExecution(scope.pin));
  // Start a fresh destination process for each operation. Nothing about the
  // previous connection or approval may depend on an in-memory client.
  const agentConfig = join(root,"destination.json");
  const runAgent = async (input:object, operation?:"preview"|"request"|"execute"|"recover", approval?:string) => {
    await writeFile(agentConfig, JSON.stringify(input), {mode:0o600});
    const args = operation
      ? ["scripts/resume-handoff.mjs",operation,agentConfig,...(approval ? [approval] : [])]
      : ["scripts/receive-handoff.mjs",agentConfig];
    const {stdout} = await promisify(execFile)(process.execPath,["--import","tsx",...args],{timeout:60000});
    return JSON.parse(stdout);
  };
  assert.deepEqual(await runAgent(client),{checkpoint,received:true,executionAuthorized:false});
  assert.equal((await receiveTransfer(client)).received,true);
  assert.equal((await stat(join(dest.checkout,"src","a"))).ino,before.ino);
  assert.throws(()=>db.consumeExecution(scope.pin));
  const {previewResume,requestResumeReview,executeResume,recoverResume}=await import("../src/server/orchestration/task3Resume.ts");
  await assert.rejects(previewResume({...edit,step:{...edit.step,id:"inspect"}}));
  const preview=await previewResume(edit);
  assert.deepEqual(await runAgent(edit,"preview"),preview);
  assert.deepEqual(preview.summary.remote.completed,["inspect"]);
  await assert.rejects(executeResume({...edit,step:{...edit.step,replaceWith:"other"}},preview.approval));
  await assert.rejects(executeResume(edit,preview.approval));
  const {HumanReviewProofStore}=await import("../src/server/orchestration/humanReviewProof.ts");
  const {Task3ExecutionHost}=await import("../src/server/orchestration/task3ExecutionHost.ts");
  const proofs=join(root,"transfer-proofs");
  const config={configSha256:scope.pin.config,runId:"steps-run",assignment:{workflow,baseSha:scope.baseSha,
    hash:"f".repeat(64),roles:workflow.steps.map(s=>({definition:{id:s.role.id,access:s.id==="edit"?"workspace-write":"read-only"}}))}};
  const registration={hash:scope.pin.approval,config};
  const {Task3WorkflowJournal}=await import("../src/server/orchestration/task3WorkflowJournal.ts");
  const boundary=["inspect","edit","check"].map((id,i)=>({id,status:i?"waiting":"completed"}));
  t.mock.method(Task3WorkflowJournal,"readExisting",async (_path:string,_config:unknown,read:Function)=>
    read({status:async()=>({phase:"ready",configSha256:config.configSha256,steps:boundary})}));
  const authority={root,registrations:await HumanReviewProofStore.open(proofs),
    readRegistration:async()=>registration,
    withRegisteredWorktreeRead:async(_id:string,read:Function)=>read({config,worktreeRoot:root,repository:source.repository,
      source:{scope,verification:["edited example"]},verification})};
  const execution=new Task3ExecutionHost(authority as any,()=>{throw Error()},{} as any,()=>true,undefined,id=>db.transferredDraft(id));
  const handler=createTask3PlanningHttp({
    authorityId:async()=>"auth",catalog:async()=>{throw Error();},submit:async()=>{throw Error();},status:async()=>null
  },{token:"operator"},undefined,undefined,undefined,undefined,()=>db,undefined,execution);
  const server=http((req,res)=>void handler(req,res,new URL(req.url!,"http://localhost")));
  await new Promise<void>(ok=>server.listen(0,"127.0.0.1",ok));
  release.push(()=>server.close());
  const addr=server.address();assert.ok(addr && typeof addr==="object");
  const origin="http://127.0.0.1:"+addr.port,url=origin+"/api/planning/development";
  const headers={origin,cookie:"ebi_auth=operator","content-type":"application/json","x-negi-planning-authority":"auth"};
  const status=async()=>{
    const res=await fetch(url,{headers});
    assert.equal(res.status,200);
    const data=await res.json();
    assert.ok(!JSON.stringify(data).includes(root));
    assert.doesNotMatch(JSON.stringify(data),/remove\\n|edited\\n|edit.receipt/);
    return data.rows[0].transfer;
  };
  const post=async(input:object,extra={})=>(await fetch(url+"/resume",{
    method:"POST",headers:{...headers,...extra},body:JSON.stringify(input)})).status;
  const page=await (await fetch(origin+"/planning/development",{headers})).text();
  assert.match(page,/この工程だけ再開を許可/);
  new Function(page.split("<script>")[1].split("</script>")[0]);
  assert.equal((await status()).review,undefined);
  assert.throws(()=>db.stageTransferReview({...preview,approval:"0".repeat(64)}));
  const initialPlan=await (await localPost("status")).json();
  assert.deepEqual(initialPlan.plan.map((s:any)=>s.id),["inspect","edit","check"]);
  assert.deepEqual(initialPlan.plan[1].dependsOn,["inspect"]);
  assert.deepEqual(initialPlan.plan[2].contextFrom,["edit"]);
  assert.equal(initialPlan.plan[1].role.version,2);
  assert.equal(initialPlan.plan[1].access,"workspace-write");
  assert.equal(initialPlan.step.expected,"remove\n");
  assert.equal(initialPlan.step.replaceWith,undefined);
  const base={version:initialPlan.version,approval:initialPlan.approval};
  assert.equal((await localPost("request",base)).status,409);
  const change={...base,replacement:"edited\n"};
  assert.equal((await localPost("prepare",{...change,version:1})).status,409);
  assert.equal((await localPost("prepare",{...change,path:"src/a"})).status,409);
  const infoForModel=await (await localPost("context",base)).json();
  assert.deepEqual(infoForModel.context.predecessors,[{stepId:"inspect",outputs:[{name:"note",text:"edit the sample"}]}]);
  assert.doesNotMatch(JSON.stringify(infoForModel),/not forwarded/);
  const suggestion={...base,consent:infoForModel.consent};
  assert.equal((await localPost("suggest",base)).status,409);
  assert.equal((await localPost("suggest",{...suggestion,model:"other"})).status,409);
  selectionRef="another";
  assert.equal((await localPost("suggest",suggestion)).status,409);
  selectionRef="selected";
  assert.equal(dispatches,0);
  const displayed=await (await localPost("suggest",suggestion)).json();
  assert.equal(dispatches,1);
  assert.equal((await localPost("suggest",suggestion)).status,409);
  const restarted=newDestination();
  const afterRestart={registration:restarted.info.registration,...base};
  const previous=await restarted.run({...afterRestart,operation:"context"}) as any;
  assert.equal(previous.attempted,true);
  assert.equal(previous.consent,null);
  await assert.rejects(restarted.run({...afterRestart,operation:"suggest",...suggestion}),/Suggestion held/);
  const restored=await restarted.run({registration:restarted.info.registration,operation:"status"}) as any;
  assert.equal(restored.restored,true);
  assert.deepEqual(restored.step,displayed.step);
  assert.equal(restored.approval,displayed.approval);
  const draftPath=edit.receipt+".draft";
  const stored=await readFile(draftPath,"utf8");
  const corrupt=newDestination();
  await writeFile(draftPath,JSON.stringify({...JSON.parse(stored),replacement:"unexpected"}));
  await assert.rejects(corrupt.run({registration:corrupt.info.registration,operation:"status"}),/Draft mismatch/);
  await writeFile(draftPath,stored);
  assert.equal(dispatches,1);
  assert.equal((await status()).review,undefined);
  assert.equal(await readFile(join(dest.checkout,"src/b"),"utf8"),"remove\n");
  assert.notEqual(displayed.approval,initialPlan.approval);
  assert.equal((await localPost("request",base)).status,409);
  assert.deepEqual(displayed.step,edit.step);
  assert.ok(!JSON.stringify(displayed).includes(root));
  const selection={approval:displayed.approval,version:displayed.version};
  assert.equal((await localPost("request",{...selection,path:"outside"})).status,409);
  assert.equal((await localPost("request",selection)).status,409);
  const pending=(await status()).review;
  assert.ok(pending);
  const requested=await readTransferProgress(client);
  assert.ok(requested);
  assert.deepEqual(requested.progress,{version:2,phase:"received",host:scope.target.host,agent:scope.target.agent,
    completed:1,total:3,stepApproval:"requested"});
  assert.equal(await readTransferProgress(client,requested.tag),null);
  const currentEvidence=db.transferStatus(scope.pin.taskId)!.evidence;
  // The original receiver parses strict JSON and does not request the extra field.
  const {get}=await import("node:https");
  const [legacyCert,legacyKey,legacyCA]=await Promise.all([client.cert,client.key,client.ca].map(path=>readFile(path)));
  const legacy=await new Promise<string>((resolve,reject)=>{
    get({hostname:client.hostname,port:client.port,path:"/v1/progress",agent:false,
      cert:legacyCert,key:legacyKey,ca:legacyCA,headers:{"x-checkpoint":client.checkpoint,
        "x-progress-id":progressLink(client).id}},res=>{
      let data="";
      res.on("data",part=>data+=part).on("end",()=>resolve(data)).on("error",reject);
    }).on("error",reject);
  });
  const {stepApproval,...basic}=requested.progress;
  assert.deepEqual(JSON.parse(legacy),basic);
  db.close();db=new Participants(path);
  const request=await (await localPost("request",selection)).json();
  assert.equal(request.approval,selection.approval);
  assert.equal((await localPost("execute",selection)).status,409);
  const staged=await runAgent(edit,"request");
  assert.equal(staged.executionAuthorized,false);
  assert.deepEqual(staged.summary,preview.summary);
  assert.notEqual(staged.approval,preview.approval);
  assert.equal(staged.expires,pending.expires);
  assert.deepEqual(await requestResumeReview(edit),staged);
  await assert.rejects(requestResumeReview({...edit,step:{...edit.step,replaceWith:"different"}}));
  await assert.rejects(executeResume(edit,staged.approval));
  assert.equal(await readFile(join(dest.checkout,"src/b"),"utf8"),"remove\n");
  const state=await status();
  assert.deepEqual(state.review,pending);
  assert.equal(state.review.path,"src/b");
  assert.match(request.comparison,/^[a-f0-9]{64}$/);
  assert.equal(state.review.comparison,request.comparison);
  assert.equal(state.next,"edit");
  assert.ok(!JSON.stringify(state).includes(staged.approval));
  assert.equal(db.transferReview(scope.pin.taskId,"wrong"),undefined);
  const submit={taskId:scope.pin.taskId,version:state.version,ticket:state.review.ticket,approval:staged.approval};
  assert.equal(await post(submit,{cookie:""}),401);
  assert.equal(await post(submit,{origin:"https://example.org"}),403);
  assert.equal(await post(submit,{"x-negi-planning-authority":"other"}),409);
  for(const change of [{approval:preview.approval},{version:1},{result:checkpoint},{approval:"a".repeat(64)}])
    assert.equal(await post({...submit,...change}),409);
  await assert.rejects(executeResume(edit,preview.approval));
  const paired={taskId:submit.taskId,version:submit.version,ticket:submit.ticket,comparison:request.comparison};
  assert.equal(await post(paired,{"x-forwarded-for":"127.0.0.1"}),409);
  assert.equal(await post({...paired,comparison:"0".repeat(64)}),409);
  assert.equal(await post({...paired,approval:staged.approval}),409);
  assert.deepEqual((await Promise.all([post(paired),post(paired)])).sort(),[200,409]);
  assert.equal((await status()).authorizedUntil,staged.expires);
  const allowed=await readTransferProgress(client,requested.tag);
  assert.ok(allowed);
  assert.deepEqual(allowed.progress,{...requested.progress,stepApproval:"granted"});
  assert.notEqual(requested.tag,allowed.tag);
  // Same version. Expiry alone must change the status, with no renewal.
  const clock=t.mock.method(Date,"now",()=>staged.expires);
  try{
    assert.deepEqual(db.transferProgress(scope,currentEvidence),{...allowed.progress,stepApproval:"expired"});
  }finally{clock.mock.restore();}
  assert.equal((await status()).authorizedUntil,staged.expires);
  assert.throws(()=>db.stageTransferReview(preview));
  await assert.rejects(requestResumeReview(edit));
  await assert.rejects(executeResume(edit,preview.approval));
  await assert.rejects(executeResume({...edit,receipt:join(root,"other.receipt")},staged.approval));
  assert.equal((await localPost("execute",{...selection,approval:"0".repeat(64)})).status,409);
  assert.equal((await localPost("execute",selection)).status,409); // finish interrupted
  const unconfirmed=await (await localPost("status")).json();
  assert.equal(unconfirmed.phase,"claimed");
  const started=await readTransferProgress(client,allowed.tag);
  assert.equal(started?.progress.phase,"claimed");
  assert.equal(started?.progress.stepApproval,undefined);
  assert.equal((await localPost("execute",selection)).status,409);
  const result=await (await localPost("recover",{version:unconfirmed.version})).json();
  assert.equal(result.next.id,"check");
  assert.equal(await readFile(join(dest.checkout,"src","b"),"utf8"),"edited\n");
  db.close();db=new Participants(path);
  assert.deepEqual(await recoverResume(edit),result);
  await unlink(edit.receipt);
  assert.deepEqual(await runAgent(edit,"recover"),result); // crash after write, before receipt
  await assert.rejects(executeResume(edit,preview.approval));
  await assert.rejects(previewResume({...last,step:{...last.step,replaceWith:"no"}}));
  const checkPlan=await (await localPost("status")).json();
  assert.equal(checkPlan.editable,false);
  assert.equal(checkPlan.step.expected,"edited\n");
  assert.equal((await localPost("prepare",{version:checkPlan.version,approval:checkPlan.approval,replacement:"bad"})).status,409);
  const referenced=await (await localPost("context",{version:checkPlan.version,approval:checkPlan.approval})).json();
  assert.deepEqual(referenced.context.predecessors,[{stepId:"edit",outputs:[
    {name:"handoff",text:"承認済みの編集を反映しました。"},{name:"checkpoint",text:result.checkpoint}]}]);
  const lastPreview=await previewResume(last);
  assert.throws(()=>db.stageTransferReview(preview));
  assert.equal(await post(submit),409);
  const stale=db.stageTransferReview(lastPreview);
  await assert.rejects(requestResumeReview(last));
  const previewPath=join(root,"preview.json");
  await writeFile(previewPath,JSON.stringify(lastPreview));
  const lastTicket=JSON.parse((await promisify(execFile)(process.execPath,
    ["--import","tsx","scripts/manage-handoff.mjs","stage",previewPath],
    {env:{...process.env,EBI_PARTICIPANTS_DIR:root}})).stdout);
  assert.equal(await post({taskId:scope.pin.taskId,version:stale.version,ticket:stale.ticket,
    approval:lastPreview.approval}),409);
  assert.equal((await status()).review.after,null);
  assert.equal(await post({taskId:scope.pin.taskId,version:lastTicket.version,ticket:lastTicket.ticket,
    approval:lastPreview.approval}),200);
  const end=await runAgent(last,"execute",lastPreview.approval);
  assert.equal((await (await localPost("status")).json()).phase,"review");
  assert.equal(end.phase,"review");
  assert.deepEqual(end.completed,["inspect","edit","check"]);
  assert.equal((await status()).phase,"review");
  assert.equal((await status()).review,undefined);
  assert.equal(end.next,null);
  const final={version:end.version};
  const mismatched=createDestination({...client,file:"src/b",receiptRoot:root},undefined,undefined,
    [{...profile,config:{verification:[{...verification[0],args:["-v"]}]}}]);
  for(const profiles of [[{...profile,active:false}],[{...profile,allowedPaths:["other"]}],[profile,profile]]){
    const unbound=createDestination({...client,file:"src/b",receiptRoot:root},undefined,undefined,profiles);
    await assert.rejects(unbound.run({...final,registration:unbound.info.registration,operation:"final"}));
  }
  await assert.rejects(mismatched.run({...final,registration:mismatched.info.registration,operation:"final"}));
  const reviewed=await (await localPost("final",final)).json();
  assert.equal(reviewed.final.preview.find((x:any)=>x.path==="src/b").after,"edited\n");
  const verify={...final,approval:reviewed.final.approval};
  assert.equal((await localPost("verify",final)).status,409);
  assert.equal((await localPost("verify",{...verify,commands:[]})).status,409);
  await writeFile(join(dest.checkout,"src/b"),"changed");
  assert.equal((await localPost("verify",verify)).status,409);
  await writeFile(join(dest.checkout,"src/b"),"edited\n");
  const verified=await (await localPost("verify",verify)).json();
  assert.equal(verified.final?.returned,true);
  assert.equal((await (await localPost("status")).json()).returned,true);
  assert.ok(verified.final?.verified?.digest,JSON.stringify(verified));
  assert.equal((await localPost("verify",verify)).status,409);
  const report=await status();
  const retry={version:report.version,approval:verified.final.verified.digest};
  assert.equal(verified.version,report.version);
  assert.equal((await localPost("collect",{...retry,version:report.version-1})).status,409);
  // The receiver saved the packet but its response did not reach the sender.
  // Read the stored verification record again without invoking verify.
  loseCollectionReply=true;
  assert.equal((await localPost("collect",retry)).status,409);
  assert.equal(loseCollectionReply,false);
  const resumed=await (await localPost("status")).json();
  assert.equal(resumed.returned,undefined);
  assert.equal(resumed.verified.digest,report.verified.digest);
  assert.equal(resumed.version,report.version);
  const recovered=await (await localPost("collect",{version:resumed.version,approval:resumed.verified.digest})).json();
  assert.equal(recovered.returned,true);
  assert.equal((await (await localPost("status")).json()).returned,true);
  assert.equal(recovered.verified.digest,report.verified.digest);
  assert.deepEqual(await status(),report);
  assert.equal(await readFile(join(source.repository,"src/b"),"utf8"),"remove\n");
  const accept=async(data:object,extra={})=>(await fetch(url+"/accept-transfer",{
    method:"POST",headers:{...headers,...extra},body:JSON.stringify(data)})).status;
  const approvalInput={taskId:scope.pin.taskId,version:report.version,digest:verified.final.verified.digest};
  const receipt=(data:object,extra={})=>fetch(url+"/transfer-receipt",{
    method:"POST",headers:{...headers,...extra},body:JSON.stringify(data)});
  assert.equal((await receipt(approvalInput)).status,409);
  assert.equal(await accept({...approvalInput,digest:"0".repeat(64)}),409);
  assert.equal(await accept(approvalInput,{"x-negi-planning-authority":"other"}),409);
  assert.equal(await accept(approvalInput),200);
  assert.equal(await accept(approvalInput),409);
  db.close();db=new Participants(path);
  const accepted=await status();
  assert.ok(accepted.verified.acceptedAt);
  const pin={...approvalInput,version:accepted.version};
  assert.equal((await receipt(approvalInput)).status,409);
  assert.equal((await receipt(pin,{"x-negi-planning-authority":"wrong"})).status,409);
  assert.equal((await receipt({...pin,repository:root})).status,409);
  registration.hash="other";
  assert.equal((await receipt(pin)).status,409);
  registration.hash=scope.pin.approval;
  boundary[1].status="completed";
  assert.equal((await receipt(pin)).status,409);
  boundary[1].status="waiting";
  const signed=await (await receipt(pin)).json();
  assert.match(signed.receiptSha256,/^[a-f0-9]{64}$/);
  assert.equal(signed.target.ready,true);
  assert.equal(signed.target.head,scope.baseSha);
  assert.equal(signed.target.ref,"refs/heads/main");
  assert.ok(!JSON.stringify(signed).includes(root));
  authority.registrations=await HumanReviewProofStore.openExisting(proofs);
  assert.deepEqual(await (await receipt(pin)).json(),signed);
  if(process.platform==="linux"){
    const action=async(operation:string,extra={})=>fetch(url+"/transfer-application",{method:"POST",headers,
      body:JSON.stringify({...pin,receiptSha256:signed.receiptSha256,operation,...extra})});
    const ready=await (await action("preview")).json();
    assert.equal(ready.status,"ready");
    assert.equal(ready.files.find((f:any)=>f.path==="src/b").after,"edited\n");
    const confirm={previewSha256:ready.previewSha256};
    assert.equal((await action("apply",{...confirm,path:"src/b"})).status,409);
    assert.equal((await action("apply",{...confirm,receiptSha256:"f".repeat(64)})).status,409);
    assert.equal((await action("apply",{previewSha256:"0".repeat(64)})).status,409);
    const applied=await (await action("apply",confirm)).json();
    assert.equal(applied.status,"applied");
    const file=join(source.repository,"src/b");
    assert.equal(await readFile(file,"utf8"),"edited\n");
    assert.equal((await action("apply",confirm)).status,409);
    authority.registrations=await HumanReviewProofStore.openExisting(proofs);
    assert.equal((await (await action("preview")).json()).previewSha256,applied.previewSha256);
    const publish=async(operation:string,previewSha256?:string)=>{
      const res=await action(operation,{previewSha256});
      assert.equal(res.status,200,operation);
      return res.json();
    };
    const plan=await publish("publication");
    assert.equal(plan.status,"commit_ready");
    assert.equal((await action("commit",confirm)).status,409);
    const local=await publish("commit",plan.previewSha256);
    assert.equal(local.status,"committed");
    assert.equal(git(source.repository,"rev-parse","HEAD"),scope.baseSha);
    assert.equal(git(source.repository,"diff","--cached","--name-only"),"");
    assert.equal(git(source.repository,"show",local.commit+":src/b"),"edited");
    assert.equal(git(bare,"branch","--list",local.branch),"");
    authority.registrations=await HumanReviewProofStore.openExisting(proofs);
    assert.deepEqual(await publish("publication"),local);
    assert.equal((await action("push",{previewSha256:local.previewSha256})).status,409);
    const remote=await publish("remote",local.previewSha256);
    assert.equal(remote.status,"push_ready");
    const ref="refs/heads/"+local.branch;
    git(bare,"update-ref",ref,scope.baseSha);
    assert.equal((await action("push",{previewSha256:remote.previewSha256})).status,409);
    assert.equal(git(bare,"rev-parse",ref),scope.baseSha);
    git(bare,"update-ref","-d",ref);
    assert.equal(db.handoffOccupied(scope),true);
    assert.throws(()=>db.finishPublication("other",pin.taskId,pin.version,pin.digest,local.commit));
    const receipt=db.transferStatus(pin.taskId)!;
    const saved=db.transferProgress(scope,receipt.evidence);
    assert.equal(saved.phase,"accepted");
    assert.throws(()=>db.transferProgress(scope,"0".repeat(64)));
    assert.throws(()=>db.transferProgress({...scope,repositoryId:"different"},receipt.evidence));
    const published=await publish("push",remote.previewSha256);
    assert.equal(published.status,"published");
    db.close();db=new Participants(path);
    assert.equal(db.handoffOccupied(scope),false);
    const complete=db.transferProgress(scope,receipt.evidence);
    assert.equal(complete.phase,"published");
    assert.equal(complete.version,saved.version);
    assert.equal(db.transferredDraft(scope.pin.draftId),true);
    assert.throws(()=>db.assertLocalExecution(pin.taskId));
    assert.throws(()=>db.finishPublication("auth",pin.taskId,pin.version,pin.digest,"a".repeat(40)));
    assert.equal(git(bare,"rev-parse",ref),local.commit);
    assert.equal(git(bare,"rev-parse","main"),scope.baseSha);
    assert.deepEqual(await publish("remote",local.previewSha256),published);
    const undo={previewSha256:applied.previewSha256};
    await writeFile(file,"user edit");
    assert.equal((await action("undo",undo)).status,409);
    assert.equal(await readFile(file,"utf8"),"user edit");
    assert.equal((await action("publication")).status,409);
    await writeFile(file,"edited\n");
    assert.equal((await (await action("undo",undo)).json()).status,"rolled_back");
    assert.equal(await readFile(file,"utf8"),"remove\n");
    assert.equal((await action("apply",confirm)).status,409);
    assert.equal((await action("undo",undo)).status,409);
  }
  await writeFile(join(source.repository,"src/a"),"independent local change");
  const conflict=await (await receipt(pin)).json();
  assert.equal(conflict.receiptSha256,signed.receiptSha256);
  assert.equal(conflict.target.ready,false);
  assert.equal(await readFile(join(source.repository,"src/a"),"utf8"),"independent local change");
  await writeFile(join(proofs,pin.taskId+".json"),"damaged");
  assert.equal((await receipt(pin)).status,409);
  assert.equal(await readFile(join(dest.repository,"src/b"),"utf8"),"remove\n");
  await unlink(last.receipt);
  await assert.rejects(recoverResume(last)); // unchanged bytes cannot establish a completed read
  await assert.rejects(recoverResume(edit));
  await writeFile(join(dest.checkout,"src","a"),"local edit");
  await assert.rejects(receiveTransfer(client));
  assert.equal(await readFile(join(dest.checkout,"src","a"),"utf8"),"local edit");
});

test("one T3 ledger accepts the edited return once and requires a fresh check grant",async t=>{
  const {Participants}=await import("../src/server/participants/store.ts");
  const {scope,source,dest,release}=await fixture(t);
  const db=new Participants(join(source.repository,"..","round.sqlite"));
  release.push(()=>db.close());
  const token=db.invite({project:"walk",agent:"navi",access:"speak",capabilities:["design"],expiresAt:Date.now()+600000});
  db.handle(token,{version:1,project:"walk",op:"accept",requestId:"join"});
  const taskId=String(db.handle(token,{version:1,project:"walk",op:"submitDevelopment",requestId:"one",
    revision:1,confirm:true,operation:"plan",executionBudgetMicros:0,goal:"歩数",later:"GPS",success:"試験"}).taskId);
  const req=db.claimDevelopment(taskId,"walk",1,"auth","choice");
  Object.assign(scope.pin,{taskId,planningId:req.requestId});
  db.recordDevelopment("auth",{...req,phase:"completed"});
  db.consumeExecution({...scope.pin,generation:0});
  const owner={host:"pi",agent:"codex"},proof="e".repeat(64),peer="d".repeat(64);
  const first=(await inspectGitHandoff(scope,source)).checkpoint;
  db.transferExecution(scope,owner,first,proof,"offer",[
    {id:"inspect",completed:true,access:"read-only"},{id:"edit",completed:false,access:"workspace-write"},
    {id:"check",completed:false,access:"read-only"}]);
  await restoreGitHandoff(scope,dest,first,await exportGitHandoff(scope,source,first));
  db.transferExecution(scope,owner,first,proof,"accept");
  const back={...scope,epoch:2,target:owner};
  const initial=(await inspectGitHandoff(back,dest)).checkpoint;
  await assert.rejects(db.acceptReturnedWork(taskId,2,initial,peer,dest));
  await writeFile(join(dest.checkout,"src","b"),"edited\n");
  const current=(await inspectGitHandoff(scope,dest)).checkpoint;
  const editGrant="a".repeat(64);
  db.decideTransfer({taskId,version:2,action:"approve",approval:editGrant,result:current,proof});
  const edit=db.resumeTransfer(taskId,proof,{action:"claim",version:2,approval:editGrant,checkpoint:first});
  db.resumeTransfer(taskId,proof,{action:"finish",version:3,claim:edit.claim!,result:current});
  const checkpoint=(await inspectGitHandoff(back,dest)).checkpoint;
  const returned={...source,checkout:join(source.repository,"..","return"),hooksRoot:dest.hooksRoot};
  await restoreGitHandoff(back,returned,checkpoint,await exportGitHandoff(back,dest,checkpoint));
  await assert.rejects(db.acceptReturnedWork(taskId,4,initial,peer,source)); // valid new binding, wrong work
  await assert.rejects(db.acceptReturnedWork(taskId,4,first,peer,returned));
  const r=await db.acceptReturnedWork(taskId,4,checkpoint,peer,returned);
  assert.equal(r.version,5);
  await assert.rejects(db.acceptReturnedWork(taskId,4,checkpoint,peer,returned));
  assert.throws(()=>db.resumeTransfer(taskId,proof,{action:"preview"}));
  assert.throws(()=>db.decideTransfer({taskId,version:5,action:"cancel",proof}));
  const plan=db.resumeTransfer(taskId,r.evidence,{action:"preview"});
  assert.deepEqual(plan.completed,["inspect","edit"]);
  assert.equal(plan.epoch,3);
  assert.throws(()=>db.resumeTransfer(taskId,r.evidence,{action:"claim",version:5,approval:editGrant,checkpoint}));
  const approval="b".repeat(64);
  db.decideTransfer({taskId,version:5,action:"approve",approval,result:checkpoint,proof});
  const claim=db.resumeTransfer(taskId,r.evidence,{action:"claim",version:5,approval,checkpoint});
  const end=db.resumeTransfer(taskId,r.evidence,{action:"finish",version:6,claim:claim.claim!,result:checkpoint});
  assert.equal(end.phase,"review");
  assert.equal(end.version,7);
});

test("destination compares portable Node checks without relaxing the arguments or scope",async()=>{
  const {verificationPolicy}=await import("../src/server/orchestration/task3TransferVerification.ts");
  const command={requirement:"steps",program:join(tmpdir(),"pi","node"),args:["test.mjs"],timeoutMs:5000};
  const pin=(values:Partial<typeof command>)=>verificationPolicy(["steps"],[{...command,...values}]);
  assert.equal(pin({}),pin({program:join(tmpdir(),"win","node.exe")}));
  assert.notEqual(pin({}),pin({program:join(tmpdir(),"other.exe")}));
  assert.notEqual(pin({}),pin({args:["other.mjs"]}));
  assert.notEqual(pin({}),pin({timeoutMs:9000}));
  assert.throws(()=>pin({requirement:"different"}));
  assert.throws(()=>pin({program:"node"}));
});

test("registered offer restores its exact file scope after pause without caller-supplied paths",async t=>{
  const {inspectRegisteredHandoff}=await import("../src/server/orchestration/task3RegisteredHandoff.ts");
  const {scope,source,dest}=await fixture(t);
  const {pin,epoch,target,repositoryId,baseSha}=scope;
  const config={checkout:source.checkout,configSha256:pin.config,assignment:{baseSha}};
  const contract={baseSha,scope:{allowedPaths:["src/a"]}};
  const authority={
    readRegistration:async()=>({config,hash:pin.approval}),
    withRegisteredWorktreeRead:async (_:string,read:Function)=>read({config,repository:source.repository,source:contract})
  } as unknown as Parameters<typeof inspectRegisteredHandoff>[0];
  const request={pin,epoch,target,repositoryId};
  const offer=await inspectRegisteredHandoff(authority,request);
  assert.deepEqual(offer.scope.allowedPaths,["src/a"]);
  const bytes=await exportGitHandoff(offer.scope,source,offer.checkpoint);
  await restoreGitHandoff(offer.scope,dest,offer.checkpoint,bytes);
  assert.deepEqual(await readFile(join(dest.checkout,"src/a")),await readFile(join(source.checkout,"src/a")));
  await assert.rejects(inspectRegisteredHandoff(authority,{...request,pin:{...pin,approval:"other"}}));
  await assert.rejects(inspectRegisteredHandoff(authority,{...request,pin:{...pin,config:"other"}}));
  contract.baseSha="0".repeat(40);
  await assert.rejects(inspectRegisteredHandoff(authority,request));
});

test("local development intake requires the operator, same origin, catalog and unique submission",async t=>{
  const {Participants}=await import("../src/server/participants/store.ts");
  const {createTask3PlanningHttp}=await import("../src/server/orchestration/task3PlanningHttp.ts");
  const {createServer}=await import("node:http");
  const db=new Participants(":memory:");
  let hold:string|null=null;
  const choice="a".repeat(64);
  let sent=0,planned="";
  const official={async list(){return planned?[{projectId:"walk",requestId:planned}]:[];},
    planning:{project:"walk",ready:()=>true,async prepare(row:any,selection:string,authority:string){
      assert.equal(selection,choice);
      assert.equal(authority,"auth");
      assert.equal(row.state,"pending");
      return async({requestId,projectId}:any)=>{
        sent++;
        planned=requestId;
        assert.equal(db.executionSource(requestId)?.state,"planning");
        return {requestId,projectId,phase:"completed"};
      };
    }}};
  const handler=createTask3PlanningHttp({authorityId:async()=>"auth",
    catalog:async()=>({available:!hold,unavailableReason:hold,projects:[{id:"walk",latestRequestId:null,choices:[{id:choice,handoffRequired:false}]}]} as any),
    submit:async()=>{throw Error("creation cannot start a model");},status:async()=>null},
    {token:"operator"},undefined,undefined,undefined,undefined,()=>db,undefined,undefined,{official:official as any});
  const server=createServer((req,res)=>void handler(req,res,new URL(req.url!,"http://localhost")));
  t.after(()=>{server.close();db.close();});
  await new Promise<void>(ok=>server.listen(0,"127.0.0.1",ok));
  const bind=server.address();assert.ok(bind&&typeof bind==="object");
  const origin="http://127.0.0.1:"+bind.port;
  const submit=(headers={},extra={})=>fetch(origin+"/api/planning/development/create",{method:"POST",
    headers:{cookie:"ebi_auth=operator",origin,"content-type":"application/json","x-negi-planning-authority":"auth",...headers},
    body:JSON.stringify({op:"submitDevelopment",version:1,project:"walk",requestId:submission,goal:"edit",
      later:"no push",success:"test",operation:"plan",revision:1,confirm:true,executionBudgetMicros:0,...extra})});
  const submission=crypto.randomUUID();
  assert.equal((await submit({cookie:""})).status,401);
  assert.equal((await submit({origin:"https://foreign.invalid"})).status,403);
  assert.equal((await submit({"x-forwarded-for":"127.0.0.1"})).status,404);
  assert.equal((await submit({}, {project:"other"})).status,409);
  assert.equal((await submit({}, {executionBudgetMicros:1})).status,409);
  assert.equal((await submit()).status,200);
  assert.equal((await submit()).status,409);
  const rows=db.listDevelopment();
  assert.equal(rows.length,1);
  assert.equal(rows[0].state,"pending");
  assert.equal(rows[0].agent,"端末管理者");
  assert.match(db.claimDevelopment(String(rows[0].taskId),"walk",1,"auth","choice").text,/edit/);

  const endpoint=origin+"/api/planning/development";
  const headers={cookie:"ebi_auth=operator",origin,"content-type":"application/json","x-negi-planning-authority":"auth"};
  const view=async()=>await (await fetch(endpoint,{headers})).json();
  const offline={requestId:crypto.randomUUID(),goal:"save offline"};
  for(hold of ["storage-held","host-held","busy"]){
    assert.equal((await view()).canCreate,false);
    assert.equal((await submit({},offline)).status,409);
  }
  hold="subscription-held";
  assert.equal((await view()).canCreate,true);
  assert.equal((await submit({},{...offline,project:"other"})).status,409);
  assert.equal((await submit({},offline)).status,200);
  assert.equal((await submit({},offline)).status,409);
  const saved=db.listDevelopment().find(r=>r.goal===offline.goal)!;
  assert.equal((await fetch(endpoint,{method:"POST",headers,body:JSON.stringify({
    taskId:saved.taskId,revision:1,project:"walk",selectionId:choice})})).status,409);
  hold=null;
  assert.equal((await view()).rows.find((r:{taskId:string})=>r.taskId===saved.taskId).state,"pending");
  assert.equal((await view()).officialProject,"walk");
  const plan=async(extra={},fields={})=>(await fetch(endpoint,{method:"POST",headers:{...headers,...extra},
    body:JSON.stringify({taskId:saved.taskId,revision:1,project:"walk",selectionId:choice,official:true,...fields})})).status;
  assert.equal(await plan({"x-forwarded-for":"127.0.0.1"}),409);
  assert.equal(await plan({},{executable:"other"}),409);
  assert.equal(sent,0);
  hold="runtime-held";
  assert.equal((await view()).catalog.available,true);
  assert.equal(await plan({},{official:undefined}),409);
  assert.equal(await plan(),200);
  assert.equal(await plan(),409);
  assert.equal(sent,1);
  assert.deepEqual((await view()).drafts[planned],[planned]);
});

test("plan review only shows a single matching GitHub origin and never contacts it",async t=>{
  const {githubDestination}=await import("../src/server/orchestration/task3TransferPublish.ts");
  const {source:{repository},git}=await fixture(t);
  const url="https://github.com/example/trial.git";
  assert.equal(await githubDestination(repository),null);
  git(repository,"remote","add","origin",url);
  assert.equal(await githubDestination(repository),url);
  git(repository,"remote","set-url","--push","origin","git@github.com:example/other.git");
  assert.equal(await githubDestination(repository),null);
  git(repository,"remote","set-url","--push","origin",url);
  git(repository,"remote","set-url","--add","--push","origin",url);
  assert.equal(await githubDestination(repository),null);
  git(repository,"config","--unset-all","remote.origin.pushurl");
  git(repository,"remote","set-url","origin","https://user:private@github.com/example/trial.git");
  assert.equal(await githubDestination(repository),null);
  git(repository,"remote","set-url","origin","git@github.com:example/trial.git");
  assert.equal(await githubDestination(repository),"git@github.com:example/trial.git");
  git(repository,"config","url.https://example.invalid/.insteadOf","https://github.com/");
  assert.equal(await githubDestination(repository),null);
});

test("publish only a complete return, preserve interrupted staging and refuse a changed retry",async t=>{
  const {scope,source,dest}=await fixture(t);
  const {collectTransfer}=await import("../src/server/orchestration/task3TransferApplication.ts");
  const worktreeRoot=dest.checkout;
  await mkdir(worktreeRoot);
  const old=join(worktreeRoot,"collect-interrupted");
  await mkdir(old);
  const {checkpoint}=await inspectGitHandoff(scope,source);
  const packet=await exportGitHandoff(scope,source,checkpoint);
  const published=join(worktreeRoot,"return-"+checkpoint);
  const registration={worktreeRoot,repository:dest.repository,source:{scope},
    config:{configSha256:scope.pin.config,assignment:{baseSha:scope.baseSha}}};
  const {existsSync}=await import("node:fs");
  let rejectClosing=true,locked=false;
  const authority:Parameters<typeof collectTransfer>[0]={
    async withRegisteredWorktreeRead(id,read){
      assert.equal(id,scope.pin.draftId);
      locked=true;
      try{
        const value=await read(registration as any);
        if(rejectClosing){
          assert.equal(existsSync(published),false);
          throw Error("closing check failed");
        }
        return value;
      }finally{locked=false;}
    }
  };
  const collect=(check:()=>void)=>collectTransfer(authority,scope,checkpoint,packet,()=>{
    assert.equal(locked,false);
    check();
  });
  await assert.rejects(collect(()=>assert.fail("published before closing")),/closing check failed/);
  assert.deepEqual(await readdir(worktreeRoot),["collect-interrupted"]);
  rejectClosing=false;
  await assert.rejects(collect(()=>{assert.equal(existsSync(published),false);throw Error("shutdown");}),/shutdown/);
  assert.equal(existsSync(published),false);
  await collect(()=>assert.equal(existsSync(published),false));
  assert.ok(existsSync(old));
  await collect(()=>assert.fail("already published"));
  const file=join(published,"tree","src","a");
  await writeFile(file,"local change");
  await assert.rejects(collect(()=>{}));
  assert.equal(await readFile(file,"utf8"),"local change");
});

test("combine two pinned parallel results once and verify both files together in a third checkout",async t=>{
  const {scope,source,dest}=await fixture(t);
  const {combineGitHandoffs}=await import("../src/server/orchestration/task3GitHandoff.ts");
  const {reviewParallelResults}=await import("../src/server/orchestration/task3ParallelReview.ts");
  const repository=source.repository;
  await createTask3StandaloneGit({...dest,baseSha:scope.baseSha,entries:await task3GitBaseTree(dest.repository,scope.baseSha)});
  await writeFile(join(dest.checkout,"notes.txt"),"second\n");
  const part=async(s:typeof scope,w:typeof source)=>{
    const {checkpoint}=await inspectGitHandoff(s,w);
    return {scope:s,checkpoint,packet:await exportGitHandoff(s,w,checkpoint)};
  };
  await writeFile(join(source.checkout,"src/a"),"changed\n");
  const a=await part(scope,source);
  const b=await part({...scope,pin:{...scope.pin,taskId:"two"},allowedPaths:["notes.txt"]},dest);
  const target=join(repository,"..","combined");
  const fixed={required:["both"],commands:[{requirement:"both",program:process.execPath,timeoutMs:5000,args:["-e",
    "const r=require('fs').readFileSync;if(r('src/a','utf8')!=='changed\\n'||r('notes.txt','utf8')!=='second\\n')process.exit(1)"]}]};
  for(const bad of [a,{...b,scope:{...b.scope,baseSha:"0".repeat(40)}},
    {...b,scope:{...b.scope,allowedPaths:["SRC/a"]}},{...b,packet:a.packet},
    {...b,packet:Buffer.from(JSON.stringify({...JSON.parse(b.packet.toString()),contents:["QQ=="]}))}]){
    await assert.rejects(reviewParallelResults(repository,target,[a,bad],fixed));
    await assert.rejects(stat(target),{code:"ENOENT"});
  }
  const result=await reviewParallelResults(repository,target,[a,b],fixed);
  assert.equal(result.outcome,"passed",await readFile(join(target,"verification.json"),"utf8"));
  assert.equal(result.humanAcceptance,null);
  const failed=await reviewParallelResults(repository,target+"-failed",[a,b],{
    required:["both"],commands:[{...fixed.commands[0],args:["-e","process.exit(1)"]}]});
  assert.equal(failed.outcome,"failed");
  assert.equal(failed.humanAcceptance,null);
  assert.deepEqual(result.paths,["notes.txt","src/a"]);
  assert.equal(result.checkpoint,(await combineGitHandoffs(repository,[b,a])).checkpoint);
  await assert.rejects(reviewParallelResults(repository,target,[a,b],fixed),{code:"EEXIST"});
  assert.equal(await readFile(join(repository,"src/a"),"utf8"),"base\n");
  await assert.rejects(stat(join(source.checkout,"notes.txt")),{code:"ENOENT"});
  assert.equal(await readFile(join(dest.checkout,"src/a"),"utf8"),"base\n");
});

test("official planning checkpoint survives restart, stays local, never releases a second dispatch",async t=>{
  const {Participants}=await import("../src/server/participants/store.ts");
  const {createTask3PlanningHttp}=await import("../src/server/orchestration/task3PlanningHttp.ts");
  const {createServer}=await import("node:http");
  const dir=await mkdtemp(join(tmpdir(),"negi-plan-checkpoint-"));
  const path=join(dir,"state.sqlite");
  let db=new Participants(path);
  t.after(async()=>{db.close(); await rm(dir,{recursive:true,force:true});});
  const {taskId}=db.submitLocalDevelopment({op:"submitDevelopment",version:1,project:"walk",requestId:crypto.randomUUID(),
    goal:"edit",later:"no push",success:"test",operation:"plan",revision:1,confirm:true,executionBudgetMicros:0});
  let calls=0,closed=0;
  const id="a".repeat(64);
  const official={list:async()=>[],planning:{project:"walk",ready:()=>true,
    async discontinue(){closed++;},
    async prepare(){return async (_:unknown,report:(stage:string)=>void)=>{
      calls++;
      report("reservation");
      report("dispatch");
      report("acknowledged");
      report("sensitive provider text");
      throw Error("sensitive provider text");
    }}
  }};
  const handler=createTask3PlanningHttp({authorityId:async()=>"auth",
    catalog:async()=>({available:true,projects:[{id:"walk",choices:[{id,handoffRequired:false}]}]} as any),
    submit:async()=>{throw Error("unexpected submission")},status:async requestId=>({
      requestId,projectId:"walk",phase:"needs-reconciliation",text:"",draftIds:[],executionStarted:false,noAutomaticRetry:true
    })},{token:"operator"},undefined,undefined,undefined,undefined,()=>db,undefined,undefined,{official:official as any});
  const server=createServer((req,res)=>void handler(req,res,new URL(req.url!,"http://localhost")));
  await new Promise<void>(ok=>server.listen(0,"127.0.0.1",ok));
  t.after(()=>{server.close()});
  const bind=server.address(); assert.ok(bind&&typeof bind==="object");
  const origin="http://127.0.0.1:"+bind.port;
  const endpoint=origin+"/api/planning/development";
  const headers={cookie:"ebi_auth=operator",origin,"content-type":"application/json","x-negi-planning-authority":"auth"};
  const send=()=>fetch(endpoint,{method:"POST",headers,body:JSON.stringify({taskId,revision:1,project:"walk",selectionId:id,official:true})});
  const failed=await send();
  assert.equal(failed.status,409);
  assert.doesNotMatch(await failed.text(),/sensitive/);
  db.close(); db=new Participants(path);
  const view=await (await fetch(endpoint,{headers})).json();
  const row=view.rows[0];
  assert.equal(row.phase,"needs-reconciliation");
  assert.equal(row.planningStage,"acknowledged");
  assert.equal(db.planningStage("wrong",row.planningId),undefined);
  assert.doesNotMatch(JSON.stringify(view),/sensitive/);
  const remote=await (await fetch(endpoint,{headers:{...headers,"x-forwarded-for":"127.0.0.1"}})).json();
  assert.equal(remote.rows[0].planningStage,undefined);
  assert.equal((await send()).status,409);
  assert.equal(calls,1);
  const close=(extra={},fields={})=>fetch(endpoint+"/discontinue",{method:"POST",headers:{...headers,...extra},
    body:JSON.stringify({taskId,requestId:row.planningId,confirm:"stop-with-delivery-unknown",...fields})});
  assert.equal((await close({origin:"https://other.invalid"})).status,403);
  assert.equal((await close({"x-forwarded-for":"127.0.0.1"})).status,404);
  assert.equal((await close({"x-negi-planning-authority":"stale"})).status,409);
  assert.equal((await close({},{taskId:crypto.randomUUID()})).status,409);
  assert.equal((await close({},{confirm:false})).status,409);
  assert.equal(closed,0);
  assert.equal((await close()).status,200);
  assert.equal((await close()).status,409);
  assert.equal(closed,1);
  db.close(); db=new Participants(path);
  const after=await (await fetch(endpoint,{headers})).json();
  assert.equal(after.rows[0].phase,"interrupted");
  assert.equal(after.rows[0].state,"closed");
  assert.equal((await send()).status,409);
  assert.equal(calls,1);
  assert.equal(db.planningStage("auth",row.planningId),undefined);
});
