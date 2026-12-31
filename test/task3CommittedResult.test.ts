import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test,type TestContext} from "node:test";
import {readCommittedResult} from "../src/server/orchestration/task3CommittedResult.ts";
import {captureTaskApplication,taskApplicationGitPins} from "../src/server/orchestration/versionedTaskApplication.ts";
import {captureVersionedGitResult} from "../src/server/orchestration/versionedTaskReview.ts";

async function setup(t:TestContext,crlf=false){
  const repository=await mkdtemp(join(tmpdir(),"negi-child-")),checkout=repository+"-worker";
  t.after(async()=>{for(const path of [checkout,repository])await rm(path,{recursive:true,force:true});});
  const git=(...args:string[])=>execFileSync("git",args,{cwd:repository,encoding:"utf8",stdio:"pipe"}).trim();
  git("init","-b","main");
  for(const [key,value] of [["user.name","Example"],["user.email","fixture@example.invalid"],["core.autocrlf",String(crlf)]])
    git("config",key,value);
  const line=(s:string)=>s+(crlf?"\r\n":"\n");
  for(const name of ["phone.js","remove","unrelated"])await writeFile(join(repository,name),line("before"));
  git("add",".");git("commit","-m","base");git("worktree","add","--detach",checkout);
  async function apply(dir:string){
    await rm(join(dir,"remove"));
    await writeFile(join(dir,"phone.js"),line("after"));await writeFile(join(dir,"new file"),line("new"));
  }
  await apply(checkout);
  const identity={runId:"task-"+randomUUID(),configSha256:"1".repeat(64),bindingHash:"2".repeat(64),resultRevision:0,
    resultRef:"result",reviewId:"review",artifactSha256:"4".repeat(64),acceptanceRef:"user:http-review:"+randomUUID()};
  const {manifest}=await captureTaskApplication({repository,checkout,result:await captureVersionedGitResult(checkout),identity});
  const gitPins=await taskApplicationGitPins(manifest.target);
  const history={intent:{manifest,gitPins}} as Parameters<typeof readCommittedResult>[0];
  await apply(repository);
  assert.equal(await readCommittedResult(history),undefined);
  git("add","-A");git("commit","-m","manual");
  return {history,git,repository,head:git("rev-parse","HEAD")};
}

test("a direct child may commit the signed edit, addition and deletion without modifying the index",async t=>{
  const {git,history,head,repository}=await setup(t);
  const index=join(repository,".git","index"),bytes=await readFile(index);
  assert.equal(await readCommittedResult(history),head);
  assert.deepEqual(await readFile(index),bytes);
  git("switch","-c","other");
  await assert.rejects(readCommittedResult(history));
  git("switch","main");
  git("config","user.name","Changed");
  await assert.rejects(readCommittedResult(history));
});

test("only the blob may normalize approved CRLF working bytes to LF",async t=>{
  const {history,head,repository}=await setup(t,true);
  assert.equal(await readCommittedResult(history),head);
  await writeFile(join(repository,"phone.js"),"after\n");
  await assert.rejects(readCommittedResult(history));
});

test("pending work, hidden files and foreign changes on the same child cannot be published",async t=>{
  const {history,git,repository}=await setup(t);
  const extra=join(repository,"foreign");
  await writeFile(extra,"new");
  await assert.rejects(readCommittedResult(history));
  await rm(extra);
  git("update-index","--assume-unchanged","unrelated");
  await assert.rejects(readCommittedResult(history));
  git("update-index","--no-assume-unchanged","unrelated");
  await writeFile(join(repository,"unrelated"),"different\n");
  await assert.rejects(readCommittedResult(history));
  git("add","unrelated");
  await writeFile(join(repository,"unrelated"),"before\n");
  await assert.rejects(readCommittedResult(history));
  git("commit","--amend","--no-edit");git("restore","unrelated");
  assert.equal(git("status","--porcelain"),"");
  await assert.rejects(readCommittedResult(history));
});

test("equal file names never authorize different content, modes, directory identity, extra parents or descendants",async t=>{
  const {history,git,repository,head}=await setup(t);
  const tree=git("rev-parse","HEAD^{tree}"),base=history.intent.manifest.target.head;
  const replaced=structuredClone(history);
  replaced.intent.manifest.target.identitySha256="f".repeat(64);
  await assert.rejects(readCommittedResult(replaced));
  await writeFile(join(repository,"phone.js"),"extra\n");git("add","phone.js");
  git("commit","--amend","--no-edit");
  await assert.rejects(readCommittedResult(history));
  git("restore","--source="+head,"--staged","--worktree","phone.js");
  git("update-index","--chmod=+x","phone.js");git("commit","--amend","--no-edit");
  await assert.rejects(readCommittedResult(history));
  for(const parents of [["-p",head],["-p",base,"-p",head]]){
    git("update-ref","HEAD",git("commit-tree",tree,...parents,"-m","another"));
    git("read-tree","HEAD");
    await assert.rejects(readCommittedResult(history));
  }
});
