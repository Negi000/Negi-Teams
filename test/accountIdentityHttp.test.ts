import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { createAccountIdentityHttp } from "../src/server/orchestration/accountIdentityHttp.ts";
import { composeAccountIdentityService } from "../src/server/orchestration/accountIdentityService.ts";
import { loginReturnTo } from "../src/server/auth.ts";

test("account status is strictly cookie-authenticated and GET-only, including loopback",async t=>{
  const service=await composeAccountIdentityService({env:{},dotenvDeclaredKeys:[],authConfigured:true,excludedRoots:[],hostHeld:()=>false,modelWritableRoots:()=>[]});
  let inspections=0;const handler=createAccountIdentityHttp({inspect:()=>{inspections++;return service.inspect();}},{token:"synthetic-api-token-v17"});
  const server=createServer((req,res)=>{void handler(req,res,new URL(req.url!,"http://localhost")).then(handled=>{if(!handled){res.writeHead(404);res.end();}});});
  await new Promise<void>(ready=>server.listen(0,"127.0.0.1",ready));t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const port=(server.address() as {port:number}).port,url=`http://127.0.0.1:${port}/api/account-identity/status`;
  const unauthenticatedHeaders:Record<string,string>[]=[{},{Authorization:"Bearer synthetic-api-token-v17"},{Cookie:"ebi_auth=wrong"}];
  for(const headers of unauthenticatedHeaders)assert.equal((await fetch(url,{headers})).status,401);
  assert.equal(inspections,0);
  const headers={Cookie:"ebi_auth=synthetic-api-token-v17"};
  assert.equal((await fetch(url,{headers,method:"POST",body:'{"codexHome":"C:\\\\private"}'})).status,405);assert.equal(inspections,0);
  const response=await fetch(url,{headers});assert.equal(response.status,200);assert.equal(response.headers.get("cache-control"),"no-store");
  assert.equal(response.headers.get("x-content-type-options"),"nosniff");assert.equal((await response.json()).state,"unconfigured");assert.equal(inspections,1);
  assert.equal((await fetch(url.replace("/status","/observe"),{headers,method:"POST"})).status,403);assert.equal(inspections,1);
});

test("selected account observation requires same-origin JSON and the exact selection reference only",async t=>{
  assert.equal(loginReturnTo("/account-identity"),"/account-identity");assert.equal(loginReturnTo("//foreign.invalid/account-identity"),"/");
  const selectionRef="source-"+"a".repeat(64);let calls=0;
  const handler=createAccountIdentityHttp({inspect:async()=>({} as never),observeSelected:async ref=>{
    assert.equal(ref,selectionRef);calls++;return {schema:"negi-selected-account-observation/1",at:"2026-10-16T00:00:00Z",sourceRef:ref,sourceVersion:1,
      selectedAccountMatched:true,accountRef:"private-raw-identifier-for-exclusion",rootReceipt:{privatePath:"E:/private"}} as never;
  }},{token:"synthetic-observation-token"});
  const server=createServer((req,res)=>{void handler(req,res,new URL(req.url!,"http://localhost")).then(handled=>{if(!handled){res.writeHead(404);res.end();}});});
  await new Promise<void>(ready=>server.listen(0,"127.0.0.1",ready));t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const origin=`http://127.0.0.1:${(server.address() as {port:number}).port}`,url=origin+"/api/account-identity/observe";
  const headers={Cookie:"ebi_auth=synthetic-observation-token",Origin:origin,"Content-Type":"application/json"};
  assert.equal((await fetch(url,{method:"POST",headers:{...headers,Cookie:""},body:JSON.stringify({selectionRef})})).status,401);
  assert.equal((await fetch(url,{method:"POST",headers:{...headers,Origin:"http://foreign.invalid"},body:JSON.stringify({selectionRef})})).status,403);
  assert.equal((await fetch(url,{headers})).status,405);
  for(const body of [{selectionRef,codexHome:"C:\\private"},{selectionRef,secret:"forbidden"},{selectionRef,nonce:"forbidden"},{selectionRef:"bad"},{selectionRef,unused:"x".repeat(2500)}]){
    assert.equal((await fetch(url,{method:"POST",headers,body:JSON.stringify(body)})).status,409);
  }
  assert.equal(calls,0);
  const response=await fetch(url,{method:"POST",headers,body:JSON.stringify({selectionRef})});assert.equal(response.status,200);assert.equal(calls,1);
  const data=await response.json();assert.equal(data.selectedAccountMatched,true);assert.equal(data.accountProvenanceVerified,false);assert.equal(data.originalDispatchAccountVerified,false);
  assert.equal(data.canClose,false);assert(!JSON.stringify(data).includes("private"));assert(!("rootReceipt" in data));assert(!("accountRef" in data));
  const page=await fetch(origin+"/account-identity",{headers});assert.equal(page.status,200);assert((await page.text()).includes("アカウントを照合"));assert.equal(calls,1);
  const unauthenticated=await fetch(origin+"/account-identity",{redirect:"manual"});assert.equal(unauthenticated.status,302);assert.equal(unauthenticated.headers.get("location"),"/login?returnTo=/account-identity");
});
test("unconfigured authentication and service errors return generic failures",async()=>{
  for(const [token,status] of [[null,503],["test",503]] as const){
    let text="",code=0;const res={writeHead:(value:number)=>{code=value;},end:(value:string)=>{text=value;}};
    const handler=createAccountIdentityHttp({inspect:async()=>{throw Error("private-path-and-secret");}},{token});
    await handler({method:"GET",headers:{cookie:"ebi_auth=test"}} as never,res as never,new URL("http://localhost/api/account-identity/status"));
    assert.equal(code,status);assert(!text.includes("private-path"));
  }
});
