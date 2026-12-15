import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { assertTaskApprovalCatalogCapacity, readTaskApprovalCatalog, TASK_APPROVAL_CATALOG_LIMIT } from "../src/server/orchestration/taskApprovalCatalog.ts";

async function fixture(operation:(proofs:HumanReviewProofStore)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),"negi-approval-catalog-"));
  try{await operation(await HumanReviewProofStore.open(root))}finally{await rm(root,{recursive:true,force:true})}
}
async function human(proofs:HumanReviewProofStore,domain:string){
  return proofs.create({id:randomUUID(),action:"operation",caseId:"catalog-fixture",runId:domain,artifactSha256:"a".repeat(64),verificationRef:null,data:{domain}});
}
async function execution(proofs:HumanReviewProofStore){
  return proofs.createTaskExecutionReceipt({runId:"catalog-run",configSha256:"b".repeat(64),bindingHash:"c".repeat(64),
    attemptId:"attempt",intentId:"intent",action:"thread",data:{threadId:"worker-thread"}});
}
async function planner(proofs:HumanReviewProofStore){
  return proofs.createTaskPlannerReceipt({masterId:"master",threadId:"thread",turnId:"turn",callId:"call",workId:"work",
    settingsSha256:"1".repeat(64),turnRequestSha256:"2".repeat(64),profileHash:"3".repeat(64),conversationRequestId:"request",
    conversationSha256:"4".repeat(64),requestRef:"request-ref",providerRef:"provider-ref",projectExecutionId:"project",
    planSha256:"5".repeat(64),argumentsSha256:createHash("sha256").update("{}").digest("hex"),argumentsJson:"{}",model:"model",providerId:"openai",effort:"medium",
    accountRef:"account-"+"7".repeat(64),cwd:"E:/repo",tool:"negi_propose_task"});
}

test("shared signed catalog enforces the 100 human receipt boundary in both version orders",async()=>fixture(async proofs=>{
  await execution(proofs);await planner(proofs);
  const pendingId=randomUUID();await writeFile(join(proofs.root,`task-execution-${pendingId}.json.pending-${randomUUID()}`),"partial\n");
  await human(proofs,"task-authoring-v2");
  for(let i=1;i<100;i++)await human(proofs,"task-authoring-v1");
  const full=await readTaskApprovalCatalog(proofs);
  assert.equal(full.human.length,TASK_APPROVAL_CATALOG_LIMIT);
  assert.ok(full.ignored.includes("server-signing-key"));assert.equal(full.ignored.filter(name=>name.startsWith("task-execution-")).length,2);
  await assert.rejects(assertTaskApprovalCatalogCapacity(proofs),/shared human approval catalog is full/);

  const reverseRoot=await mkdtemp(join(tmpdir(),"negi-approval-catalog-reverse-"));
  try{
    const reverse=await HumanReviewProofStore.open(reverseRoot);await execution(reverse);await planner(reverse);
    await human(reverse,"task-authoring-v1");
    for(let i=1;i<100;i++)await human(reverse,"task-authoring-v2");
    assert.equal((await readTaskApprovalCatalog(reverse)).human.length,100);
    await assert.rejects(assertTaskApprovalCatalogCapacity(reverse),/shared human approval catalog is full/);
  }finally{await rm(reverseRoot,{recursive:true,force:true})}
}));

test("malformed, partial and unknown human entries hold catalog inspection",async()=>fixture(async proofs=>{
  await writeFile(join(proofs.root,"unexpected.tmp"),"unknown\n");
  await assert.rejects(readTaskApprovalCatalog(proofs),/shared human approval catalog is full or requires reconciliation/);
  await rm(join(proofs.root,"unexpected.tmp"),{force:true});
  const id=randomUUID();await writeFile(join(proofs.root,`${id}.json`),"{\"receipt\":");
  await assert.rejects(readTaskApprovalCatalog(proofs),/JSON|receipt|invalid/i);
}));
