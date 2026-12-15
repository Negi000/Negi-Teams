import assert from "node:assert/strict";
import {createServer} from "node:http";
import test from "node:test";
import {createTaskHttp} from "../src/server/orchestration/taskHttp.ts";
import type {LocalTaskService} from "../src/server/orchestration/taskService.ts";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {join,relative,resolve,isAbsolute} from "node:path";
import {tmpdir} from "node:os";
import {applicationActionHistory} from "../src/server/orchestration/taskApplicationActions.ts";
import type {HumanReviewProofStore} from "../src/server/orchestration/humanReviewProof.ts";
test("streaming action catalog does not stop unrelated runs at 6001 cumulative receipts",async()=>{
 const root=await mkdtemp(join(tmpdir(),"negi-application-catalog-"));let reads=0;
 try{
  const names=Array.from({length:6001},(_,i)=>"task-application-00000000-0000-4000-8000-"+i.toString(16).padStart(12,"0")+".json");
  for(let offset=0;offset<names.length;offset+=32)await Promise.all(names.slice(offset,offset+32).map(name=>writeFile(join(root,name),"{}")));
  // Enumerable-file/streaming fixture; genuine HMAC authority is covered by
  // the native service test and existing signed proof reader contracts.
  const proofs={root,readTaskApplicationReceiptById:async()=>{reads++;return {receipt:{runId:"task-other"}}}} as unknown as HumanReviewProofStore;
  const history=await applicationActionHistory(proofs,{runId:"task-selected",configSha256:"a".repeat(64),bindingHash:"b".repeat(64)},true);
  assert.equal(reads,6001);assert.equal(history.status,"ready");assert.deepEqual(history.entries,[]);
 }finally{const target=relative(resolve(tmpdir()),resolve(root));assert.ok(target.startsWith("negi-application-catalog-")&&!target.startsWith("..")&&!isAbsolute(target));await rm(root,{recursive:true,force:true})}
});
test("application and undo HTTP authenticate opaque exact identities and never accept target or commands",async()=>{
 const calls:unknown[]=[];const read=async(...args:unknown[])=>{calls.push(args);return {read:true}},write=async(...args:unknown[])=>{calls.push(args);if(args[1]==="0".repeat(64))throw Error("PRIVATE_TARGET");return {saved:true}};
 const service={applicationActions:read,applicationAction:read,applicationUndoPreview:read,applyApplicationRequest:write,undoApplicationRequest:write} as unknown as LocalTaskService;
 const handler=createTaskHttp(service,{token:"fixture-token"}),server=createServer(async(req,res)=>{await handler(req,res,new URL(req.url!,`http://${req.headers.host}`))});
 await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));const address=server.address();assert.ok(address&&typeof address!=="string");
 const base=`http://127.0.0.1:${address.port}`,endpoint=base+"/api/tasks/task-fixture/",headers={cookie:"ebi_auth=fixture-token",origin:base,"content-type":"application/json"};
 const input={configSha256:"a".repeat(64),operationId:"00000000-0000-4000-8000-000000000001",previewSha256:"b".repeat(64)};
 try {
  for(const route of ["application-actions","application-action?operationId="+input.operationId,"application-undo-preview?operationId="+input.operationId]){
   assert.equal((await fetch(endpoint+route)).status,401);assert.equal((await fetch(endpoint+route,{headers})).status,200);
   assert.equal((await fetch(endpoint+route+(route.includes("?")?"&":"?")+"target=outside",{headers})).status,409);
  }
  assert.equal((await fetch(endpoint+"application-action?operationId="+input.operationId+"&operationId="+input.operationId,{headers})).status,409);
  const count=calls.length;
  for(const route of ["apply-application","undo-application"]){
   const post=(data:unknown,origin=base,extra="",auth=true)=>fetch(endpoint+route+extra,{method:"POST",headers:{...headers,origin,...(!auth?{cookie:""}:{})},body:JSON.stringify(data)});
   assert.equal((await fetch(endpoint+route,{headers})).status,405);
   assert.equal((await post(input,base,"",false)).status,401);assert.equal((await post(input,"https://foreign.invalid")).status,403);
   for(const data of [{...input,target:"outside"},{...input,commands:[]},{...input,previewSha256:"B".repeat(64)},{...input,operationId:"../outside"},{...input,configSha256:"A".repeat(64)}])assert.equal((await post(data)).status,409);
   assert.equal((await post(input,base,"?retry=1")).status,409);
   assert.equal(calls.length,count+(route==="undo-application"?2:0));
   assert.equal((await post(input)).status,200);const failed=await post({...input,configSha256:"0".repeat(64)});assert.equal(failed.status,409);assert.doesNotMatch(await failed.text(),/PRIVATE_TARGET/);
  }
 }finally{await new Promise<void>(r=>server.close(()=>r()))}
});
