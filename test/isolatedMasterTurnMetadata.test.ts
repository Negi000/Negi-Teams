import assert from "node:assert/strict";
import {PassThrough} from "node:stream";
import {test} from "node:test";
import * as processExports from "../src/server/master/appServerProcess.ts";
import {AppServerProcess,isAttestedMetadataCandidateInspection} from "../src/server/master/appServerProcess.ts";
import {CodexAppServerClient} from "../src/server/master/appServerClient.ts";
import {createIsolatedMasterTurnMetadataObserver} from "../src/server/orchestration/masterTurnProviderInspection.ts";

test("MAIN exposes an opaque metadata session without raw admission or client factories",()=>{
  assert.equal(typeof AppServerProcess.launchMetadataCandidate,"function");
  for(const name of ["launchCodeOwnedMetadataTree","assertCodeOwnedMetadataTree","BoundMetadataInspectionClient","ISOLATED_METADATA_HOST_CANDIDATE"])
    assert(!(name in processExports),name);
  assert(!("createBoundMetadataCandidate" in CodexAppServerClient));
  assert(!("verifyMetadataRoot" in CodexAppServerClient.prototype));
  for(const fake of [null,{}, {schema:"negi-attested-metadata-inspection/1",processSafety:{complete:true,currentSelectionVerified:true,noExecutableItems:true}}])
    assert.equal(isAttestedMetadataCandidateInspection(fake),false);
});

test("master metadata consumer rejects malformed Task expectations before native launch",async()=>{
  const cwd=process.cwd(),observer=createIsolatedMasterTurnMetadataObserver({taskCwd:cwd,codexHome:cwd,runRoot:cwd});
  const valid={threadId:"thread",turnId:"turn",model:"model",effort:"high"};
  for(const input of [null,{}, {...valid,proof:{}},{...valid,model:""},{...valid,threadId:1},{...valid,effort:"high\0"},
    {...valid,turnId:"x".repeat(201)},{...valid,effort:{verified:true}}])
    await assert.rejects(observer(input as never),/expectation invalid/);
  assert.throws(()=>createIsolatedMasterTurnMetadataObserver({...{taskCwd:cwd,codexHome:cwd,runRoot:cwd},env:{}} as never),/registration invalid/);
});

test("internal RPC and close hooks observe transport failure without granting source authority",async()=>{
  class HookedClient extends CodexAppServerClient {
    methods:string[]=[];closeReasons:Error[]=[];
    protected override request(method:string,params:unknown):Promise<unknown>{this.methods.push(method);return super.request(method,params)}
    protected override onTransportClosed(reason:Error):void{this.closeReasons.push(reason)}
  }
  const readable=new PassThrough(),writable=new PassThrough();
  writable.on("data",chunk=>{const request=JSON.parse(chunk.toString());if(request.method==="initialize")readable.write(JSON.stringify({id:request.id,
    result:{userAgent:"negi-isolated-app-server/2;tools=;metadata=current-selection-v1"}})+"\n")});
  const client=new HookedClient(readable,writable);await client.initialize();assert.deepEqual(client.methods,["initialize"]);
  readable.write(Buffer.from([0xff,0x0a]));assert.equal(client.closeReasons.length,1);assert(client.dispatchBlocked);
  assert(!readable.destroyed);assert(!writable.destroyed);client.close();assert.equal(client.closeReasons.length,1);
  assert(!isAttestedMetadataCandidateInspection(client));
});
