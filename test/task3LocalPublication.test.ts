import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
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

test("local publication through authenticated HTTP uses only the reviewed Git change and reconciles a lost push", {
  skip: process.platform!=="linux" && "test transport uses a local POSIX shell"
}, async t => {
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
  const file = join(repo,"run.sh");
  await writeFile(file,"before\n"); await chmod(file,0o755);
  git(repo,"add","run.sh"); git(repo,"commit","-m","base"); git(dir,"clone","--bare","--no-hardlinks","repo",remote);
  const target = await captureTaskCorrectionDispatchTarget(repo), gitPins = await taskApplicationGitPins(target);
  const after = "after\n", files = [{path:"run.sh",after:{sha256:createHash("sha256").update(after).digest("hex")}}];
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
      readApplied:async()=>(await assertApplicationUndoHostState(history,"applied")).result});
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
  proofs=await HumanReviewProofStore.openExisting(proofRoot);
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
});
