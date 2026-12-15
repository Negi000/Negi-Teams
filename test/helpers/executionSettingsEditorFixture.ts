import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { join, relative, resolve, isAbsolute, sep } from "node:path";
import { tmpdir } from "node:os";
import { LocalProjectSetup } from "../../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../../src/server/orchestration/projectConfiguration.ts";
import { createProjectSetupHttp } from "../../src/server/orchestration/projectSetupHttp.ts";
import { createTypedProviderCatalog, createParameterSchema } from "../../src/server/orchestration/providerExecutionContract.ts";
import type { ExecutionSettingsEdit } from "../../src/server/orchestration/executionSettingsEditing.ts";
import { setup } from "./taskAuthoringFixture.ts";

/** Temporary Git, native configuration lease and signed publication, with a
 * synthetic catalog only. No provider/session/Task3 dispatch is installed. */
export async function executionSettingsEditorFixture() {
  const f = await setup();
  await f.tasks.close();
  const project = await LocalProjectSetup.open(join(f.root,"editor-settings"),[f.repo]);
  const initial = await project.preview({id:"docs-project",title:"文書プロジェクト",project:"fixture",repository:f.repo,
    vault:f.vault,executable:process.execPath,allowedPaths:["docs"],astra:f.config.astra,sol:f.config.sol,
    verification:f.config.verification,maxAttempts:1,timeLimitMinutes:5});
  await project.save(initial.settings,initial.hash,randomUUID());
  const manager = await LocalProjectConfiguration.open(project), token=randomUUID();
  const definitions = createParameterSchema({id:"editor-parameters",version:1,definitions:[
    {name:"effort",kind:"enum",required:false,choices:["low","high"]},
    {name:"budget",kind:"integer",required:false,minimum:1,maximum:64},
    {name:"temperature",kind:"number",required:false,minimum:0,maximum:1},
    {name:"cache",kind:"boolean",required:false},
    {name:"label",kind:"string",required:false,maximumLength:40},
  ]});
  const catalog = createTypedProviderCatalog({adapterId:"fixture-adapter",adapterVersion:"fixture.1",providerId:"fixture-provider",
    accountRef:"account-"+"b".repeat(64),accountIdentity:"verified",observedAt:"2026-10-12T05:00:00.000Z",
    models:[{model:"future-model-alpha",inputModalities:["text"],executionCapabilities:["workspace-write","interrupt"],parameterSchema:definitions},
      {model:"future-model-beta",inputModalities:["text","image"],executionCapabilities:["workspace-write","interrupt"],
        parameterSchema:createParameterSchema({id:"no-parameters",version:1,definitions:[]})}]});
  let observed=[catalog];
  const bootHash=(await manager.current())!.hash;
  const http = createProjectSetupHttp(project,{token},()=>({legacyConfigured:false,active:true,bootHash,versionedModels:false}),
    manager,()=>[],async()=>null,null,async()=>observed);
  const requests:{method:string;path:string;status:number}[]=[];
  const server=createServer((req,res)=>{const url=new URL(req.url!,"http://"+req.headers.host);
    res.on("finish",()=>requests.push({method:req.method!,path:url.pathname,status:res.statusCode}));
    if(url.pathname==="/fixture-login") {res.writeHead(302,{Location:"/setup#execution-settings","Set-Cookie":"ebi_auth="+token+"; HttpOnly; SameSite=Strict; Path=/"});res.end();return;}
    void http(req,res,url).then(handled=>{if(!handled){res.writeHead(404);res.end();}}).catch(()=>{res.writeHead(500);res.end();});
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const address=server.address();if(!address||typeof address==="string")throw Error("Fixture listener missing");
  const base="http://127.0.0.1:"+address.port;
  const draft:ExecutionSettingsEdit={scope:{kind:"global"},plannerRoleId:"document-author",roles:[{kind:"edit",value:{id:"document-author",
    title:"文書担当",instructions:"指定された文書を編集し検証してください。",inputs:["request"],outputs:["diff"],
    requiredInputModalities:["text"],requiredCapabilities:[],access:"workspace-write"}}],profiles:[{kind:"edit",value:{id:"profile-next",
    catalogHash:catalog.hash,model:catalog.models[0].model,parameters:{effort:"high",budget:8,cache:false},requiredInputModalities:["text"],requiredCapabilities:[]}}],
    assignments:[{roleId:"document-author",profileId:"profile-next"}],workflow:{kind:"edit",value:{id:"document-workflow",title:"文書編集",
      steps:[{id:"edit",roleId:"document-author",dependsOn:[],contextFrom:[]}]}},policy:{kind:"edit",value:{id:"document-policy",
      filesystem:"workspace-write",network:"denied",tools:["provider-native"],verificationRequirements:["fixed-check"],humanReview:"required"}}};
  async function request(path:string,body?:unknown,options:{authenticated?:boolean;origin?:string}={}){
    return fetch(base+path,{method:body===undefined?"GET":"POST",headers:{...(options.authenticated===false?{}:{Cookie:"ebi_auth="+token}),
      ...(body===undefined?{}:{"Content-Type":"application/json",Origin:options.origin??base})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  }
  return {...f,project,manager,catalog,draft,server,base,requests,request,setCatalogs:(value:typeof observed)=>{observed=value},
    close:async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
      const child=relative(tmpdir(),resolve(f.root));
      if(isAbsolute(child)||child.startsWith("..")||!child.startsWith("negi-authoring-")||child.includes(sep))throw Error("Fixture cleanup root escaped");
      await f.close();}};
}
