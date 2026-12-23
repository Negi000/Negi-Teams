import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile, unlink, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WorkContinuity } from "../src/server/orchestration/workContinuity.ts";
import { createTask3StandaloneGit, task3GitBaseTree } from "../src/server/orchestration/task3WorktreeGit.ts";
import { inspectGitHandoff,exportGitHandoff,restoreGitHandoff } from "../src/server/orchestration/task3GitHandoff.ts";

async function fixture(t:TestContext){
  const root=await realpath(await mkdtemp(join(tmpdir(),"t35-")));
  t.after(()=>rm(root,{recursive:true,force:true}));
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
  return {scope,source:{repository,checkout},dest,git};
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
