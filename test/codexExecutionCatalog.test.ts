import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { CodexAppServerClient } from "../src/server/master/appServerClient.ts";
import { codexExecutionCatalog, LiveCodexExecutionCatalog, nativeTask3ExecutionCatalog } from "../src/server/orchestration/codexExecutionCatalog.ts";
import { createTypedExecutionProfile, parameterState } from "../src/server/orchestration/providerExecutionContract.ts";

function fixture(pages:unknown[]){
  const input=new PassThrough(),output=new PassThrough();let buffer="",page=0;const methods:string[]=[];
  output.on("data",chunk=>{buffer+=chunk;let end;while((end=buffer.indexOf("\n"))>=0){
    const message=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);methods.push(message.method);
    if(message.id!==undefined)input.write(JSON.stringify({id:message.id,jsonrpc:"2.0",result:message.method==="initialize"?{userAgent:"strict-model-observation-fixture"}:pages[page++]})+"\n");
  }});
  return {client:new CodexAppServerClient(input,output),methods};
}
const valid=(model="model-of-tomorrow")=>({model,supportedReasoningEfforts:[{reasoningEffort:"future-effort"},{reasoningEffort:"low"}],inputModalities:["text","image"]});
test("strict side observation keeps legacy discovery unchanged and retains specified versus unspecified parameters without extra RPC",async()=>{
  const f=fixture([{data:[valid(),{model:"unknown-reasoning",inputModalities:["text"]}],nextCursor:null}]);
  try{
    await f.client.initialize();assert.equal(f.client.executionModelObservation(),null);
    assert.deepEqual(await f.client.discoverModels(),[{model:"model-of-tomorrow",efforts:["future-effort","low"],inputModalities:["text","image"]},
      {model:"unknown-reasoning",efforts:[],inputModalities:["text"]}]);
    const observation=f.client.executionModelObservation()!;assert.equal(observation.models.length,1);assert.deepEqual(observation.held,[{model:"unknown-reasoning",reason:"parameter-schema-unconfirmed"}]);
    const catalog=codexExecutionCatalog(observation,"account-"+"1".repeat(64),"2026-10-12T00:00:00.000Z")!;
    const native=nativeTask3ExecutionCatalog([
      ...observation.models, {model:"image-only",efforts:["low"],inputModalities:["image"]},
    ],catalog.accountRef,catalog.observedAt)!;
    assert.equal(native.adapterVersion,"negi-codex-task3.1");
    assert.equal(native.accountRef,catalog.accountRef);
    assert.deepEqual(native.models.map(model=>[model.model,model.inputModalities,model.executionCapabilities]),
      [["model-of-tomorrow",["text"],["read-only-tool-isolation","workspace-write"]]]);
    assert.equal(native.models[0].parameterSchema.id,catalog.models[0].parameterSchema.id);
    const changed=codexExecutionCatalog({models:[{...observation.models[0],efforts:["low","new-choice"]}],held:[]},catalog.accountRef,catalog.observedAt)!;
    assert.notEqual(changed.models[0].parameterSchema.id,catalog.models[0].parameterSchema.id);
    const input={id:"selected-model",version:1,adapterId:catalog.adapterId,adapterVersion:catalog.adapterVersion,providerId:catalog.providerId,
      accountRef:catalog.accountRef,model:catalog.models[0].model,requiredInputModalities:["text"],requiredCapabilities:["interrupt"]};
    const omitted=createTypedExecutionProfile({...input,parameters:{}},catalog),specified=createTypedExecutionProfile({...input,parameters:{effort:"future-effort"}},catalog);
    assert.deepEqual(parameterState(omitted,"effort"),{state:"supported-but-unspecified"});
    assert.deepEqual(parameterState(specified,"effort"),{state:"specified",value:"future-effort"});
    observation.models[0].efforts.push("tampered");assert.equal(f.client.executionModelObservation()!.models[0].efforts.includes("tampered"),false);
    assert.equal(codexExecutionCatalog(f.client.executionModelObservation(),null,catalog.observedAt),null);
    assert.deepEqual(f.methods,["initialize","initialized","model/list"]);
  }finally{f.client.close();}
});

test("missing, malformed, empty or duplicate effort metadata is held and never becomes unsupported",async()=>{
  const variants=[undefined,null,[],[{reasoningEffort:7}],[{reasoningEffort:"low"},{reasoningEffort:"low"}],[{reasoningEffort:"low"},{}]];
  const data=variants.map((efforts,i)=>({model:"unknown-"+i,inputModalities:["text"],...(efforts===undefined?{}:{supportedReasoningEfforts:efforts})}));
  const f=fixture([{data,nextCursor:null}]);try{
    await f.client.initialize();await f.client.discoverModels();const seen=f.client.executionModelObservation()!;
    assert.equal(seen.models.length,0);assert.equal(seen.held.length,variants.length);
    assert.equal(codexExecutionCatalog(seen,"account-"+"1".repeat(64),"2026-10-12T00:00:00.000Z"),null);
  }finally{f.client.close();}
});

test("duplicate model identity, invalid cursor or failed refresh invalidates the typed observation",async()=>{
  for(const pages of [[{data:[valid(),valid()],nextCursor:null}],[{data:[valid()],nextCursor:17}],
    [{data:[valid()],nextCursor:null},{unexpected:true}]]){
    const f=fixture(pages);try{
      await f.client.initialize();await f.client.discoverModels();
      if(pages.length===2){assert.ok(f.client.executionModelObservation());await assert.rejects(f.client.discoverModels(),/schema mismatch/);}
      assert.equal(f.client.executionModelObservation(),null);
    }finally{f.client.close();}
  }
});
test("live observation belongs to one active session generation and stop, failed restart or late callback cannot restore it",()=>{
  const cache=new LiveCodexExecutionCatalog(),first={},second={},observed={models:[{model:"future-model",efforts:["low"],inputModalities:["text"]}],held:[]};
  const at="2026-10-12T00:00:00.000Z",account="account-"+"1".repeat(64),a=cache.begin(first);
  a.observe(observed,account,at);assert.equal(cache.read(first,true).length,1);assert.deepEqual(cache.read(first,false),[]);
  assert.equal(cache.read(first,true).length,1,"a new conversation temporarily suspends the same live brain observation");
  cache.invalidate(first);assert.deepEqual(cache.read(first,true),[]);a.observe(observed,account,at);assert.deepEqual(cache.read(first,true),[]);
  const b=cache.begin(first);assert.deepEqual(cache.read(first,true),[]);a.observe(observed,account,at);assert.deepEqual(cache.read(first,true),[]);
  b.observe(observed,account,at);assert.equal(cache.read(first,true).length,1);
  b.observe(observed,null,at);assert.deepEqual(cache.read(first,true),[]);
  const c=cache.begin(second);c.observe(observed,account,at);cache.invalidate(first);b.observe(observed,account,at);
  assert.deepEqual(cache.read(first,true),[]);assert.equal(cache.read(second,true).length,1);
  const copy=cache.read(second,true);copy[0].models[0].model="tamper";assert.equal(cache.read(second,true)[0].models[0].model,"future-model");
});
