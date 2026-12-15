import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { link, mkdtemp, readFile, readdir, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";
import { WindowsProcessTree } from "../src/server/master/windowsProcessTree.ts";
import { TaskExecutionOwner, inspectVersionedTaskExecutionOwner, releaseDeadVersionedTaskExecutionGuard,
  type VersionedTaskExecutionIdentity } from "../src/server/orchestration/taskExecutionOwner.ts";
import { inspectVersionedTaskOwnerExitEvidence } from "../src/server/orchestration/versionedTaskOwnerExitEvidence.ts";

const windows=process.platform==="win32";
const exec=promisify(execFile);
const identity:VersionedTaskExecutionIdentity={runId:"owner-evidence",configSha256:"a".repeat(64),bindingHash:"b".repeat(64),
  claimKey:"owner-evidence:dispatch",attemptId:"attempt",intentId:"intent"};
const roles=["implementer"] as const;
async function fixture(operation:(root:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),"negi-owner-evidence-"));
  try{await operation(root)}finally{await rm(root,{recursive:true,force:true,maxRetries:20,retryDelay:100})}
}
async function completedJob(root:string){
  const owner=await TaskExecutionOwner.acquireRecoverableVersioned(root,identity);
  let tree:WindowsProcessTree|null=null;
  try{
    await owner.launching("implementer");
    tree=await WindowsProcessTree.launch({executable:process.execPath,args:["-e","setInterval(()=>{},1000)"],
      cwd:root,env:process.env,trustedRoot:owner.processTreeRoot});
    await owner.started("implementer",tree.identity.rootPid,tree.identity);
    const receipt=await tree.stop();await owner.exited("implementer",tree.identity.rootPid,receipt);
    return {owner,tree,receipt};
  }catch(error){try{await tree?.stop()}catch{}finally{await owner.hold()}throw error}
}
async function evidenceFile(root:string,id:string){
  const files=(await readdir(root)).filter(name=>name.includes(id)&&name.endsWith(".json"));
  assert.equal(files.length,1,"exactly one durable Job envelope expected");return join(root,files[0]);
}
async function records(root:string){
  return Promise.all(["execution-owner.json","execution-children.jsonl","execution-guard.lock"].map(leaf=>readFile(join(root,leaf))));
}
async function inventory(root:string,prefix=""):Promise<{path:string;bytes:string}[]>{
  const output:{path:string;bytes:string}[]=[];
  for(const entry of (await readdir(join(root,prefix),{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    const path=join(prefix,entry.name);
    if(entry.isDirectory())output.push(...await inventory(root,path));
    else output.push({path,bytes:(await readFile(join(root,path))).toString("base64")});
  }
  return output;
}

test("new owner retains native creation identity; signed Job evidence is read-only and cannot release a live owner",{skip:!windows},async()=>fixture(async root=>{
  const {owner}=await completedJob(root);
  try{
    const saved=JSON.parse(await readFile(join(root,"execution-owner.json"),"utf8"));
    assert.equal(saved.schema,"negi-task-execution-owner/3");assert.equal(saved.processIdentity.pid,process.pid);
    assert.equal(saved.processIdentity.platform,"windows");assert.match(saved.processIdentity.startToken,/^[1-9][0-9]{0,19}$/);
    assert.equal(saved.processProbe.schema,"negi-windows-process-probe/2");assert.match(saved.processProbe.sha256,/^[a-f0-9]{64}$/);
    const before=await records(root),view=await inspectVersionedTaskOwnerExitEvidence(root,identity,roles);
    assert.equal(view.status,"held");assert.equal(view.reason,"owner-live");assert.equal(view.allRegisteredJobsEnded,true);
    assert.equal(view.recordedExitCount,1);assert.match(view.sourceSha256!,/^[a-f0-9]{64}$/);
    assert.deepEqual(await records(root),before);await assert.rejects(stat(join(root,"execution-finished.json")),{code:"ENOENT"});
    await assert.rejects(releaseDeadVersionedTaskExecutionGuard(root,identity,view.ownerSha256!),/native evidence recovery/);
    await owner.finish();
    const finished=await inspectVersionedTaskOwnerExitEvidence(root,identity,roles);
    assert.equal(finished.status,"finished");assert.equal(finished.allRegisteredJobsEnded,true);assert.equal(finished.guardPresent,false);
    assert.equal((await inspectVersionedTaskExecutionOwner(root,identity,roles)).jobExit,"confirmed");
  }finally{await owner.hold()}
}));

test("proof tampering, owner PID reuse, unknown locks, and identical-file replacement do not become lifecycle authority",{skip:!windows},async()=>fixture(async root=>{
  const {owner,tree}=await completedJob(root);
  try{
    const proofPath=await evidenceFile(owner.processTreeRoot,tree.identity.id),proofBytes=await readFile(proofPath);
    const original=await inspectVersionedTaskOwnerExitEvidence(root,identity,roles);
    await writeFile(proofPath,"{partial");
    assert.equal((await inspectVersionedTaskOwnerExitEvidence(root,identity,roles)).status,"held");
    await assert.rejects(owner.assertProcessesEnded(),/durable process exit evidence/);
    await writeFile(proofPath,proofBytes);
    const proofAlias=join(root,"proof-alias.json");await link(proofPath,proofAlias);
    assert.equal((await inspectVersionedTaskOwnerExitEvidence(root,identity,roles)).allRegisteredJobsEnded,false);
    await unlink(proofAlias);
    await unlink(proofPath);await writeFile(proofPath,proofBytes);
    const replaced=await inspectVersionedTaskOwnerExitEvidence(root,identity,roles);
    assert.equal(replaced.allRegisteredJobsEnded,true);assert.notEqual(replaced.sourceSha256,original.sourceSha256);
    const lock=join(root,"execution-recovery.lock");await writeFile(lock,"foreign-lock");
    assert.equal((await inspectVersionedTaskOwnerExitEvidence(root,identity,roles)).reason,"ownership-conflict");
    assert.equal(await readFile(lock,"utf8"),"foreign-lock");await unlink(lock);
    const pending=join(root,"execution-finished.json.pending");await writeFile(pending,"foreign-pending");
    assert.equal((await inspectVersionedTaskOwnerExitEvidence(root,identity,roles)).reason,"ownership-conflict");
    assert.equal(await readFile(pending,"utf8"),"foreign-pending");await unlink(pending);
    const ownerPath=join(root,"execution-owner.json"),guardPath=join(root,"execution-guard.lock"),ownerBytes=await readFile(ownerPath);
    const changed=JSON.parse(ownerBytes.toString("utf8"));changed.processIdentity.startToken=String(BigInt(changed.processIdentity.startToken)+1n);
    const changedBytes=JSON.stringify(changed)+"\n";await writeFile(ownerPath,changedBytes);await writeFile(guardPath,changedBytes);
    const reused=await inspectVersionedTaskOwnerExitEvidence(root,identity,roles);
    assert.equal(reused.status,"held");assert.equal(reused.reason,"owner-reused");assert.equal(reused.allRegisteredJobsEnded,true);
    await writeFile(ownerPath,ownerBytes);await writeFile(guardPath,ownerBytes);
    assert.equal((await inspectVersionedTaskOwnerExitEvidence(root,{...identity,intentId:"wrong"},roles)).status,"held");
    assert.equal((await inspectVersionedTaskOwnerExitEvidence(root,identity,["implementer","verification-0"])).status,"held");
    await assert.rejects(inspectVersionedTaskOwnerExitEvidence(root,identity,["implementer","implementer"]),/Original execution roles/);
    await assert.rejects(stat(join(root,"execution-finished.json")),{code:"ENOENT"});
  }finally{await owner.hold()}
}));

test("legacy owner and synthetic Job receipt cannot be promoted to crash-recovery evidence",async()=>fixture(async root=>{
  const owner=await TaskExecutionOwner.acquireVersioned(root,identity);
  try{
    const tree={schema:"negi-windows-job/1" as const,id:randomUUID(),rootPid:process.pid,supervisorPid:process.pid+1,helperSha256:"c".repeat(64)};
    await owner.launching("implementer");await owner.started("implementer",process.pid,tree);
    await owner.exited("implementer",process.pid,{...tree,activeProcesses:0,rootCode:0,at:new Date().toISOString()});
    const before=await records(root),view=await inspectVersionedTaskOwnerExitEvidence(root,identity,roles);
    assert.equal(view.status,"held");assert.equal(view.reason,"legacy-owner");assert.equal(view.allRegisteredJobsEnded,false);
    assert.deepEqual(await records(root),before);
  }finally{await owner.hold()}
}));

test("host death after started retains signed native exit evidence without fabricating Task/owner completion",{skip:!windows},async()=>fixture(async root=>{
  const ownerModule=pathToFileURL(resolve("src/server/orchestration/taskExecutionOwner.ts")).href;
  const treeModule=pathToFileURL(resolve("src/server/master/windowsProcessTree.ts")).href;
  const program=`import {TaskExecutionOwner} from ${JSON.stringify(ownerModule)};
import {WindowsProcessTree} from ${JSON.stringify(treeModule)};
const owner=await TaskExecutionOwner.acquireRecoverableVersioned(${JSON.stringify(root)},${JSON.stringify(identity)});
await owner.launching('implementer');
const tree=await WindowsProcessTree.launch({executable:process.execPath,args:['-e','setInterval(()=>{},1000)'],cwd:owner.root,env:process.env,trustedRoot:owner.processTreeRoot});
await owner.started('implementer',tree.identity.rootPid,tree.identity);
process.stdout.write(JSON.stringify(tree.identity)+'\\n');await new Promise(()=>{});`;
  const parent=spawn(process.execPath,["--import","tsx","--input-type=module","-e",program],{cwd:process.cwd(),windowsHide:true,stdio:["ignore","pipe","pipe"]});
  let output="",diagnostic="";
  const closed=new Promise<void>((resolve,reject)=>{parent.once("error",reject);parent.once("close",()=>resolve())});void closed.catch(()=>{});
  parent.stderr.on("data",chunk=>{diagnostic=(diagnostic+String(chunk)).slice(-2000)});
  const started=new Promise<void>((resolve,reject)=>{
    parent.stdout.on("data",chunk=>{output+=String(chunk);if(output.includes("\n"))resolve()});
    parent.once("error",reject);parent.once("close",()=>{if(!output.includes("\n"))reject(Error("Owner exited before started: "+diagnostic))});
  });void started.catch(()=>{});
  const startupTimer=setTimeout(()=>parent.kill(),30_000);
  try{
    await started;clearTimeout(startupTimer);parent.kill();await closed;
    const before=await records(root),until=Date.now()+15_000;
    let view=await inspectVersionedTaskOwnerExitEvidence(root,identity,roles);
    while(view.status!=="ended"&&Date.now()<until){await new Promise(r=>setTimeout(r,50));view=await inspectVersionedTaskOwnerExitEvidence(root,identity,roles)}
    assert.equal(view.status,"ended",JSON.stringify(view));assert.equal(view.ownerProcess,"dead");assert.equal(view.allRegisteredJobsEnded,true);
    assert.equal(view.recordedExitCount,0);assert.equal(view.jobs.length,1);assert.equal(view.jobs[0].receipt.rootCode,143);assert.equal(view.guardPresent,true);
    assert.deepEqual(await records(root),before);await assert.rejects(stat(join(root,"execution-finished.json")),{code:"ENOENT"});
    await assert.rejects(stat(join(root,"run.jsonl")),{code:"ENOENT"});
    const inspectionModule=pathToFileURL(resolve("src/server/orchestration/versionedTaskOwnerExitEvidence.ts")).href;
    const inspectionProgram=`import {inspectVersionedTaskOwnerExitEvidence} from ${JSON.stringify(inspectionModule)};
const view=await inspectVersionedTaskOwnerExitEvidence(${JSON.stringify(root)},${JSON.stringify(identity)},['implementer']);
process.stdout.write(JSON.stringify(view));`;
    const treeBefore=await inventory(root);
    const fresh=JSON.parse((await exec(process.execPath,["--import","tsx","--input-type=module","-e",inspectionProgram],
      {cwd:process.cwd(),windowsHide:true,timeout:20_000,maxBuffer:64_000})).stdout);
    assert.equal(fresh.status,"ended");assert.equal(fresh.sourceSha256,view.sourceSha256);
    assert.deepEqual(await inventory(root),treeBefore,"a fresh recovery host cannot write or compile inside the evidence root");
    const saved=JSON.parse((await readFile(join(root,"execution-owner.json"))).toString("utf8"));
    const probePath=join(root,"process-trees",...saved.processProbe.relativePath.split("/")),probeBytes=await readFile(probePath);
    await unlink(probePath);
    const missingBefore=await inventory(root);
    const missing=JSON.parse((await exec(process.execPath,["--import","tsx","--input-type=module","-e",inspectionProgram],
      {cwd:process.cwd(),windowsHide:true,timeout:20_000,maxBuffer:64_000})).stdout);
    assert.equal(missing.status,"held");assert.equal(missing.reason,"owner-unconfirmed");
    assert.deepEqual(await inventory(root),missingBefore,"a missing original probe must stay missing");
    await writeFile(probePath,probeBytes);
    await assert.rejects(releaseDeadVersionedTaskExecutionGuard(root,identity,view.ownerSha256!),/native evidence recovery/);
    assert.equal((await stat(join(root,"execution-guard.lock"))).isFile(),true);
  }finally{clearTimeout(startupTimer);parent.kill();await closed}
}));
