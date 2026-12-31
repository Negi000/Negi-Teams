import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Participants } from "../src/server/participants/store.ts";
import { createTask3AuthoringHttp } from "../src/server/orchestration/task3AuthoringHttp.ts";
import { DevelopmentExecution } from "../src/server/orchestration/developmentExecution.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { publishTaskResult } from "../src/server/orchestration/task3TransferPublish.ts";
import { assertApplicationUndoHostState } from "../src/server/orchestration/taskApplicationUndoPreview.ts";
import { captureTaskCorrectionDispatchTarget, taskApplicationGitPins } from "../src/server/orchestration/versionedTaskApplication.ts";
import type { Task3ExecutionHost } from "../src/server/orchestration/task3ExecutionHost.ts";

function registered() {
  const store = new Participants(":memory:"), project = "negi-navi", authority = "planning";
  const taskId = store.submitLocalDevelopment({version:1, project, op:"submitDevelopment", requestId:randomUUID(),
    revision:1, confirm:true, operation:"plan", executionBudgetMicros:0, goal:"edit", later:"other files", success:"tests"}).taskId;
  const plan = store.claimDevelopment(taskId, project, 1, authority, "choice");
  store.recordDevelopment(authority,{...plan, phase:"completed"});
  const pin = {taskId, project, authority, revision:1, planningId:plan.requestId, draftId:randomUUID(),
    generation:0, config:"a".repeat(64), approval:"c".repeat(64)};
  const view = {id:pin.draftId, registered:true, phase:"registered", configSha256:pin.config, approvalSha256:pin.approval,
    planningReceipt:{projectId:project, requestId:pin.planningId}, scope:{allowedPaths:["run.sh"]}} as Parameters<DevelopmentExecution["publication"]>[0];
  const development = new DevelopmentExecution(() => store, {authorityId:async()=>authority,
    status:async()=>assert.fail(), originalRequest:async()=>assert.fail()});
  return {store, pin, view, development};
}

test("publication needs the same consumed registration and loses authority on a new generation or handoff", async t => {
  const {store, pin, view, development} = registered();
  t.after(()=>store.close());
  await assert.rejects(development.publication(view));
  store.consumeExecution(pin);
  for (const change of [{id:randomUUID()}, {configSha256:"0".repeat(64)}, {approvalSha256:"0".repeat(64)}])
    await assert.rejects(development.publication({...view, ...change}));
  const first = await development.publication(view);
  assert.equal(first.taskId,pin.taskId);
  store.consumeExecution({...pin,generation:1});
  assert.throws(first.assertCurrent);
  const second = await development.publication(view);
  store.transferExecution({pin:{...pin,generation:2},epoch:1,baseSha:"b".repeat(40),repositoryId:pin.project,
    target:{host:"pi",agent:"codex"},allowedPaths:view.scope.allowedPaths}, {host:"win",agent:"codex"},
    "b".repeat(64),"e".repeat(64),"offer",[{id:"inspect",completed:true,access:"read-only"},{id:"edit",completed:false,access:"workspace-write"}]);
  assert.throws(second.assertCurrent);
  await assert.rejects(development.publication(view));
});

const localOnly={skip: process.platform!=="linux" && "test transport uses a local POSIX shell"};
async function localFixture(t:TestContext, diverged=false, crlf=false) {
  const dir = await mkdtemp(join(tmpdir(),"negi-local-publish-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const repo = join(dir,"repo"), remote = join(dir,"remote.git"), shim = join(dir,"ssh-local");
  const git = (cwd:string,...args:string[]) => execFileSync("git",args,{cwd,encoding:"utf8",stdio:"pipe"}).trim();
  git(dir,"init","-b","main","repo");
  // The only SSH transport is a temporary bare Git repository. No credentials or network.
  await writeFile(shim,`#!/bin/sh
case "$*" in
  *git-upload-pack*) exec git upload-pack ../remote.git ;;
  *git-receive-pack*) exec git receive-pack ../remote.git ;;
  *) exit 1 ;;
esac
`,{mode:0o700});
  for (const [key,value] of [["user.name","Test"],["user.email","test@example.invalid"],["core.sshCommand",shim],
    ["ssh.variant","simple"],["remote.origin.url","git@github.com:example/test.git"]]) git(repo,"config",key,value);
  git(repo,"config","core.autocrlf",String(crlf));
  const file = join(repo,"run.sh");
  await writeFile(file,"before\n"); await chmod(file,0o755);
  git(repo,"add","run.sh"); git(repo,"commit","-m","base"); git(dir,"clone","--bare","--no-hardlinks","repo",remote);
  if(diverged){
    await writeFile(file,"earlier fix\n");await writeFile(join(repo,"private.txt"),"never publish this\n");
    git(repo,"add",".");git(repo,"commit","-m","private first message");
    await writeFile(file,"earlier fix\nsecond fix\n");git(repo,"commit","-am","private second message");
  }
  const target = await captureTaskCorrectionDispatchTarget(repo), gitPins = await taskApplicationGitPins(target);
  const after = (diverged?"earlier fix\nsecond fix\n":"")+(crlf?"after\r\n":"after\n");
  const files = [{path:"run.sh",operation:"modify",before:{mode:"100755",blob:git(repo,"rev-parse","HEAD:run.sh")},
    after:{mode:"100755",bytes:Buffer.byteLength(after),sha256:createHash("sha256").update(after).digest("hex")}}];
  await writeFile(file,after);
  // Supply the released Windows record at the platform boundary. The current Git
  // identity, pins, bytes, commit receipt, branch creation and transport are real.
  const history = {intent:{manifest:{target,files},gitPins}} as Parameters<typeof assertApplicationUndoHostState>[0];
  const {store,pin,view,development} = registered();
  t.after(()=>store.close());
  store.consumeExecution(pin);
  const review = "e".repeat(64), proofRoot = join(dir,"proofs");
  let proofs = await HumanReviewProofStore.open(proofRoot);
  const publishLocal: Task3ExecutionHost["publishLocal"] = async (source,operation,expectedHash) => {
    if(operation==="publication")assert.equal(expectedHash,review);
    const result = await publishTaskResult({operation,taskId:source.taskId,receiptSha256:review,application:"signed-release",
      previewSha256:expectedHash,proofs,runId:"task-local",repository:repo,checkout:repo,dir,fresh:source.assertCurrent,
      history});
    return {...result,taskId:source.taskId};
  };
  const handler = createTask3AuthoringHttp({status:async()=>view} as Parameters<typeof createTask3AuthoringHttp>[0],
    {token:"local-session"},{publishLocal} as Task3ExecutionHost,false,false,undefined,undefined,development);
  const server = createServer(async(req,res)=>{await handler(req,res,new URL(req.url!,"http://localhost"));});
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>server.close());
  const address=server.address(); assert.ok(address&&typeof address!=="string");
  const origin="http://127.0.0.1:"+address.port, url=origin+"/api/task-plans/v3/"+pin.draftId+"/publication";
  const headers={origin,cookie:"ebi_auth=local-session","content-type":"application/json"};
  const call=(operation:string,expectedHash=review,extra={},h={})=>fetch(url,{method:"POST",headers:{...headers,...h},
    body:JSON.stringify({operation,expectedHash,...extra})});
  const ok=async(operation:string,digest?:string)=>{
    const response=await call(operation,digest);
    assert.equal(response.status,200,operation);
    const body=await response.json();
    assert.ok(!JSON.stringify(body).includes(dir));
    return body;
  };
  const reopen=async()=>{proofs=await HumanReviewProofStore.openExisting(proofRoot);};
  return {repo,remote,dir,git,file,target,after,call,ok,headers,url,review,pin,reopen};
}

test("local publication through authenticated HTTP uses only the reviewed Git change and reconciles a lost push", localOnly, async t => {
  const {repo,remote,git,file,target,after,call,ok,headers,url,review,pin,reopen}=await localFixture(t);
  assert.equal((await fetch(url,{headers})).status,405);
  assert.equal((await call("publication",review,{},{cookie:""})).status,401);
  for(const h of [{origin:"http://elsewhere.invalid"},{"x-forwarded-for":"127.0.0.1"},{"x-negi-mobile-task-view":"1"}])
    assert.equal((await call("publication",review,{},h)).status,403);
  assert.equal((await call("commit",review,{branch:"main"})).status,400);
  assert.equal((await call("other")).status,400);
  const plan=await ok("publication");
  assert.equal(plan.status,"commit_ready");assert.equal(plan.branch,"negi/task-"+pin.taskId);
  assert.deepEqual(plan.files,["run.sh"]);
  assert.equal((await call("commit",review)).status,409);
  await writeFile(file,"unrelated\n");
  assert.equal((await call("commit",plan.previewSha256)).status,409);
  await writeFile(file,after);
  const local=await ok("commit",plan.previewSha256);
  assert.equal(local.status,"committed");
  assert.equal(git(repo,"rev-parse","HEAD"),target.head);
  assert.equal(git(repo,"diff","--cached","--name-only"),"");
  assert.equal(git(repo,"show",local.commit+":run.sh"),"after");
  assert.match(git(repo,"ls-tree",local.commit,"run.sh"),/^100755 blob /);
  assert.equal(git(remote,"branch","--list",plan.branch),"");
  await reopen();
  assert.deepEqual(await ok("publication"),local);
  assert.equal((await call("push",local.previewSha256)).status,409);
  git(remote,"update-ref", "refs/heads/"+plan.branch, target.head);
  const conflict=await call("remote",local.previewSha256);
  assert.equal(conflict.status,409);
  assert.match((await conflict.json()).error,/同名ブランチ/);
  git(remote,"update-ref","-d","refs/heads/"+plan.branch);
  git(remote,"update-ref","-d","refs/heads/main");
  const missing=await call("remote",local.previewSha256);
  assert.equal(missing.status,409);
  assert.match((await missing.json()).error,/基準コミット/);
  git(remote,"update-ref","refs/heads/main",target.head);
  const ready=await ok("remote",local.previewSha256);
  assert.equal(ready.status,"push_ready");
  const pushed=await ok("push",ready.previewSha256);
  assert.equal(pushed.status,"published");
  assert.deepEqual(await ok("remote",local.previewSha256),pushed);
  assert.equal(git(remote,"rev-parse",plan.branch),local.commit);
  assert.equal(git(remote,"rev-parse",plan.branch+"^"),target.head);
  assert.equal(git(remote,"rev-parse","main"),target.head);
  assert.equal(await readFile(file,"utf8"),after);
  assert.equal((await call("finish",ready.previewSha256)).status,409);
  assert.equal(git(repo,"rev-parse","HEAD"),target.head);
  git(remote,"update-ref","-d","refs/heads/"+plan.branch);
  assert.equal((await call("finish",pushed.previewSha256)).status,409);
  git(remote,"update-ref","refs/heads/"+plan.branch,local.commit);
  const finished=await ok("finish",pushed.previewSha256);
  assert.equal(finished.clean,true);
  assert.equal(git(repo,"rev-parse","HEAD"),local.commit);
  assert.equal(git(repo,"status","--porcelain"),"");
  assert.equal(await readFile(file,"utf8"),after);
  await reopen();
  const settled=await ok("publication");
  assert.equal(settled.clean,true);
  assert.equal((await ok("remote",settled.previewSha256)).status,"published");
  assert.equal((await call("finish",pushed.previewSha256)).status,409);
});

for(const existing of [true,false])test("diverged work exports the reviewed paths as one change and keeps both histories ("+
    (existing?"already committed":"awaiting cleanup")+")",localOnly,async t=>{
  const {repo,remote,dir,git,after,call,ok,reopen}=await localFixture(t,true);
  const upstream=join(dir,"other");
  git(dir,"clone",remote,upstream);
  git(upstream,"config","user.name","Other");
  git(upstream,"config","user.email","other@example.invalid");
  const change=async(path:string,text:string)=>{
    await writeFile(join(upstream,path),text);
    git(upstream,"add",".");git(upstream,"commit","-m","doc update");git(upstream,"push","origin","main");
    return git(upstream,"rev-parse","HEAD");
  };
  const original=git(remote,"rev-parse","main");
  await change("doc.md","independent change\n");
  if(existing)git(repo,"commit","-am","private third message");
  const first=await ok("publication");
  const local=existing?first:await ok("commit",first.previewSha256);
  assert.equal(local.status,"committed");
  assert.equal(local.clean,existing);
  assert.equal(local.workBranch,"main");
  const old=await ok("remote",local.previewSha256);
  assert.equal(old.status,"push_ready");
  assert.equal(old.sourceCommit,local.commit);
  assert.equal(old.ahead,3);
  assert.equal(old.common,original);
  assert.match(old.patch,/\+earlier fix/);
  assert.match(old.patch,/\+second fix/);
  assert.match(old.patch,/\+after/);
  assert.doesNotMatch(JSON.stringify(old),/private|never publish|independent change/);
  const latest=await change("doc.md","newer update\n");
  const stale=await call("push",old.previewSha256);
  assert.equal(stale.status,409);assert.match((await stale.json()).error,/送信条件/);
  assert.equal(git(remote,"branch","--list",local.branch),"");
  const ready=await ok("remote",local.previewSha256);
  assert.equal(ready.base,latest);
  assert.notEqual(old.commit,ready.commit);
  const pushed=await ok("push",ready.previewSha256);
  assert.equal(pushed.status,"published");
  assert.equal(git(remote,"show",local.branch+":run.sh"),after.trim());
  assert.equal(git(remote,"show",local.branch+":doc.md"),"newer update");
  assert.equal(git(remote,"rev-list","--parents","-1",local.branch),pushed.commit+" "+latest);
  assert.equal(git(remote,"rev-parse","main"),latest);
  assert.equal(git(remote,"ls-tree",local.branch,"private.txt"),"");
  assert.equal(git(remote,"diff","--name-only",latest,pushed.commit),"run.sh");
  assert.throws(()=>git(remote,"cat-file","-e",local.commit));
  await change("doc.md","later still\n");
  await reopen();
  const restored=await ok("publication");
  assert.deepEqual(await ok("remote",restored.previewSha256),pushed);
  if(!existing)assert.equal((await ok("finish",pushed.previewSha256)).clean,true);
  assert.equal(git(repo,"rev-parse","HEAD"),local.commit);
  assert.equal(git(repo,"status","--porcelain"),"");
  assert.equal(git(repo,"show","HEAD:private.txt"),"never publish this");
  assert.equal((await ok("remote",(await ok("publication")).previewSha256)).status,"published");
});

test("an edit on GitHub to the same file blocks even a previously previewed push", localOnly, async t=>{
  const {dir,repo,remote,git,call,ok}=await localFixture(t,true);
  git(repo,"commit","-am","existing result");
  const local=await ok("publication"),ready=await ok("remote",local.previewSha256);
  const other=join(dir,"other");git(dir,"clone",remote,other);
  await writeFile(join(other,"run.sh"),"concurrent change\n");
  git(other,"-c","user.name=Other","-c","user.email=other@example.invalid","commit","-am","same file");
  git(other,"push","origin","main");
  const stale=await call("push",ready.previewSha256);
  assert.equal(stale.status,409);assert.match((await stale.json()).error,/対象ファイル/);
  assert.equal(git(remote,"branch","--list",local.branch),"");
  assert.equal(git(remote,"show","main:run.sh"),"concurrent change");
  assert.equal(git(repo,"rev-parse","HEAD"),local.commit);
});

test("automatic commit keeps Windows working bytes and normalizes Git text just like git add",localOnly,async t=>{
  const {git,repo,remote,file,after,ok}=await localFixture(t,false,true);
  const plan=await ok("publication");
  const commit=await ok("commit",plan.previewSha256);
  const ready=await ok("remote",commit.previewSha256),published=await ok("push",ready.previewSha256);
  await ok("finish",published.previewSha256);
  assert.equal(git(remote,"rev-parse",published.branch+":run.sh"),git(repo,"hash-object","--path=run.sh","run.sh"));
  assert.equal(git(repo,"status","--porcelain"),"");
  assert.equal(await readFile(file,"utf8"),after);
  assert.equal((await ok("publication")).clean,true);
});
