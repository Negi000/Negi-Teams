import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { LocalProjectSetup } from "../../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../../src/server/orchestration/projectConfiguration.ts";
import { LocalStorageConsole } from "../../src/server/orchestration/storageConsole.ts";
import { LocalTaskService } from "../../src/server/orchestration/taskService.ts";
import { savedSetupCodexCatalog } from "../../src/server/orchestration/modelRegistry.ts";
import { setup } from "./taskAuthoringFixture.ts";

// A real child process speaking a synthetic provider protocol. No model access.
const provider = String.raw`
const fs=require('node:fs');let data='',pendingTool=null;const statePath=process.argv[2],volatileThreads={};
const load=()=>fs.existsSync(statePath)?JSON.parse(fs.readFileSync(statePath,'utf8')):{threads:{},nextThread:0,nextTurn:0};
const save=s=>fs.writeFileSync(statePath,JSON.stringify(s));
const reply=t=>({thread:{...t,turns:[]},cwd:t.cwd,model:t.model,modelProvider:t.modelProvider,reasoningEffort:t.reasoningEffort,approvalPolicy:'on-request',approvalsReviewer:'user',sandbox:t.sandbox==='workspace-write'?{type:'workspaceWrite',networkAccess:false,excludeTmpdirEnvVar:true,excludeSlashTmp:true,writableRoots:[t.cwd]}:{type:'readOnly',networkAccess:false}});
const finish=(threadId,turnId)=>{
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'item/completed',params:{threadId,turnId,item:{type:'agentMessage',phase:'final_answer',text:'通常起動の合成応答です。'}}})+'\n');
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'turn/completed',params:{threadId,turn:{id:turnId,status:'completed'}}})+'\n');
};
process.stdin.on('data',chunk=>{data+=chunk;let end;while((end=data.indexOf('\n'))>=0){
 const q=JSON.parse(data.slice(0,end));data=data.slice(end+1);fs.appendFileSync(process.argv[1],JSON.stringify(q)+'\n');
 if(q.id===undefined)continue;
 if(!q.method){if(pendingTool&&q.id===pendingTool.id){const s=load();s.toolReply=q;save(s);finish(pendingTool.threadId,pendingTool.turnId);pendingTool=null;}continue;}
 let result={};
 if(q.method==='initialize')result={userAgent:'indexed-startup-fixture'};
 if(q.method==='account/read')result={account:{type:'chatgpt',...(load().accountId?{id:load().accountId}:{})},requiresOpenaiAuth:true};
 if(q.method==='account/rateLimits/read')result=load().accountId?{accountId:load().accountId}:{};
 if(q.method==='model/list')result={data:(load().models??['gpt-6-astra','gpt-6.1-sol'].map(model=>({model,efforts:['medium']}))).map(m=>({model:m.model,supportedReasoningEfforts:m.efforts.map(reasoningEffort=>({reasoningEffort})),inputModalities:['text']})),nextCursor:null};
 const state=load();let activeThread,activeTurn;
 if(q.method==='thread/start'){activeThread='fixture-thread-'+(++state.nextThread);const t={id:activeThread,cwd:q.params.cwd,model:q.params.model,modelProvider:'openai',reasoningEffort:q.params.config?.model_reasoning_effort??'medium',ephemeral:q.params.ephemeral??false,status:{type:'idle'},turns:[],dynamicTools:q.params.dynamicTools,sandbox:q.params.sandbox};volatileThreads[activeThread]=t;if(q.params.ephemeral!==false||q.params.sandbox==='workspace-write')state.threads[t.id]=t;save(state);result=reply(t);if(state.fault==='response-cwd')result.cwd='E:/foreign';}
 if(q.method==='thread/inject_items'){const t=volatileThreads[q.params.threadId];if(!t||q.params.items.length!==1||q.params.items[0].role!=='developer')throw Error('invalid history bootstrap');t.bootstrap=q.params.items;state.threads[t.id]=t;save(state);if(state.fault==='inject-ack')result={unexpected:true};}
 if(q.method==='thread/resume')result=reply(state.threads[q.params.threadId]);
 if(q.method==='thread/read')result={thread:{...state.threads[q.params.threadId],turns:[]}};
 if(q.method==='thread/turns/list')result={data:state.threads[q.params.threadId].turns,nextCursor:null};
 if(q.method==='turn/start'){activeThread=q.params.threadId;activeTurn='fixture-turn-'+(++state.nextTurn);state.threads[activeThread].turns.push({id:activeTurn,status:'completed'});save(state);result={turn:{id:activeTurn}};}
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result})+'\n');
 if(q.method==='turn/start'){
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'turn/started',params:{threadId:activeThread,turn:{id:activeTurn,status:'inProgress'}}})+'\n');
  if(state.threads[activeThread].sandbox==='workspace-write'){
   const path=require('node:path');if(!state.workerFixture)throw Error('Synthetic worker fixture not enabled');
   const cwd=state.threads[activeThread].cwd;
   if(state.workerScenario==='correction-restore'){
    const count=(state.workerTurns??0)+1;state.workerTurns=count;save(state);
    if(count===1)fs.writeFileSync(path.join(cwd,'docs/result.txt'),'original result\r\n');
    else if(count===2){fs.writeFileSync(path.join(cwd,'docs/result.txt'),'failed candidate\n');fs.unlinkSync(path.join(cwd,'docs/restore-large.bin'));fs.writeFileSync(path.join(cwd,'docs/candidate-new.txt'),'candidate addition\r\n');}
    else if(count===3)fs.writeFileSync(path.join(cwd,'docs/result.txt'),'corrected result\r\n');
    else throw Error('Unexpected synthetic correction resend');
   }else fs.writeFileSync(path.join(cwd,'docs/result.txt'),'indexed fixture '+state.threads[activeThread].model+'\n');
   finish(activeThread,activeTurn);
  }
  else if(state.proposal){pendingTool={id:'tool-rpc-'+activeTurn,threadId:activeThread,turnId:activeTurn};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:pendingTool.id,method:'item/tool/call',params:{threadId:activeThread,turnId:activeTurn,callId:'proposal-'+activeTurn,tool:'negi_propose_task',arguments:state.proposal}})+'\n');}
  else finish(activeThread,activeTurn);
 }
}});
`;

export async function indexedStartupFixture(verification?: Parameters<typeof setup>[0], options: { timeLimitMinutes?: number } = {}) {
  const f = await setup(verification);await f.tasks.close();
  try {
    const timeLimitMinutes = options.timeLimitMinutes ?? 5;
    f.fields.timeLimitMinutes = timeLimitMinutes;
    const project = await LocalProjectSetup.open(join(f.root,"settings"),[f.repo]);
    const settings={id:"docs-project",title:"通常起動の確認",project:"fixture",repository:f.repo,vault:f.vault,
      executable:process.execPath,allowedPaths:["docs"],astra:f.config.astra,sol:f.config.sol,
      verification:f.config.verification,maxAttempts:1,timeLimitMinutes};
    const preview=await project.preview(settings);await project.save(preview.settings,preview.hash,randomUUID());
    const manager=await LocalProjectConfiguration.open(project),configuration=(await manager.current())!,bundle=await manager.startup(configuration);
    const registration={...await LocalTaskService.inspectStorageRegistration(bundle.tasks),masterId:"negi-master"};
    const console=new LocalStorageConsole(registration,()=>({maintenance:true,executionHeld:true,startupError:null,indexedSetupAvailable:true}));
    const config=join(f.root,"server-config.json"),serverHome=join(f.root,"server-home");await mkdir(serverHome);await writeFile(config,JSON.stringify({fixedEbi:[]}));
    const prepare=async()=>{for(const operation of ["authority-initialize","stage-adopt","runtime-adopt"] as const){const p=await console.preview(operation);await console.apply(p.decision)}};
    const providerState=join(f.root,"provider-state.json");
    const launch=async(options:{mode?:string;maintenance?:boolean;built?:boolean;port?:number;
      preload?:string;env?:Record<string,string>;observeStartup?:boolean}={})=>{
      const wire=join(f.root,randomUUID()+".wire.jsonl"),preload=join(f.root,randomUUID()+".preload.mjs");await writeFile(wire,"");
      const modulePath=resolve(options.built?"dist/server/server/master/appServerProcess.js":"src/server/master/appServerProcess.ts");
      await writeFile(preload,`import { AppServerProcess } from ${JSON.stringify(pathToFileURL(modulePath).href)};\n`+
        `const fixtureOptions=options=>({...options,executable:process.execPath,args:['-e',${JSON.stringify(provider)},${JSON.stringify(wire)},${JSON.stringify(providerState)}]});\n`+
        `const launch=AppServerProcess.launch.bind(AppServerProcess);AppServerProcess.launch=options=>launch(fixtureOptions(options));\n`+
        `const contained=AppServerProcess.launchContained.bind(AppServerProcess);AppServerProcess.launchContained=(options,root)=>contained(fixtureOptions(options),root);\n`+(options.preload??""));
      const probe=createServer();await new Promise<void>(accept=>probe.listen(options.port ?? 0,"127.0.0.1",accept));const port=(probe.address() as {port:number}).port;
      await new Promise<void>(accept=>probe.close(()=>accept()));
      const env={...process.env,EBI_PORT:String(port),EBI_HOST:"127.0.0.1",EBI_AUTH_TOKEN:"indexed-fixture-token",EBI_CONFIG_PATH:config,
        NEGI_SETUP_ROOT:project.root,NEGI_TASK_CONFIG:"",NEGI_REVIEW_CONFIG:"",NEGI_TASK_AUTHORING_CONFIG:"",NEGI_INTEGRATION_CONFIG:"",NEGI_KNOWLEDGE_CONFIG:"",
        NEGI_STORAGE_MAINTENANCE:options.maintenance?"1":"0",EBI_IDLE_NOTIFY:"off",EBI_CONTEXT_GUARD:"off"};
      delete env.NEGI_STORAGE_MODE;if(options.mode!==undefined)env.NEGI_STORAGE_MODE=options.mode;
      Object.assign(env,options.env);
      const args=[...(options.built && options.observeStartup ? [] : ["--import",import.meta.resolve("tsx")]),"--import",pathToFileURL(preload).href,resolve(options.built?"dist/server/server/index.js":"src/server/index.ts")];
      const started=performance.now();
      const child=spawn(process.execPath,args,{cwd:serverHome,env,windowsHide:true,stdio:["ignore","pipe","pipe"]});let output="",closed=false;
      child.stdout!.on("data",bytes=>{output+=bytes});child.stderr!.on("data",bytes=>{output+=bytes});
      const exited=new Promise<void>(accept=>child.once("close",()=>{closed=true;accept()}));
      const stop=async()=>{if(!closed)child.kill();await exited};
      const base=`http://127.0.0.1:${port}`,headers={cookie:"ebi_auth="+env.EBI_AUTH_TOKEN};
      const status=async()=>{const r=await fetch(base+"/api/storage",{headers});if(!r.ok)throw Error("Storage HTTP unavailable");return r.json()};
      const until=async(test:(v:Awaited<ReturnType<typeof status>>)=>boolean)=>{
        const deadline=Date.now()+120_000;let lastState:unknown=null;
        for(;;){if(closed)throw Error("Server closed: "+output);
          try{const value=await status();lastState={executionHeld:value.executionHeld,startupError:value.startupError,
            maintenance:value.maintenance,storageMode:value.storageMode,registrationReady:value.registrationReady,
            stage:value.stage?.state,runtime:value.runtime?.state,bootstrap:value.bootstrap?.state};if(test(value))return value}
          catch(error){if(Date.now()>deadline)throw error}
          if(Date.now()>deadline)throw Error("Server state timeout: "+JSON.stringify(lastState)+"\n"+output);
          await new Promise(accept=>setTimeout(accept,100));}
      };
      if(!options.observeStartup)try{await until(()=>true)}catch(error){await stop();throw error}
      return{child,base,headers,wire,status,until,stop,started,output:()=>output,messages:async()=> (await readFile(wire,"utf8")).trim().split("\n").filter(Boolean).map(row=>JSON.parse(row))};
    };
    return{...f,project,manager,bundle,registration,console,prepare,launch,providerState,serverConfig:config,
      close:async(retain=false)=>{if(retain)await f.tasks.close();else await f.close()}};
  } catch(error){await f.close();throw error}
}

export async function prepareIndexedStartup(f: Awaited<ReturnType<typeof indexedStartupFixture>>) {
  const accountRef = await f.project.accountReference("openai", "private-startup-fixture");
  const catalog = savedSetupCodexCatalog([f.config.astra.model, f.config.sol.model].map(model =>
    ({ model, efforts: ["medium"], inputModalities: ["text"] })), new Date().toISOString(), accountRef);
  const apply = async (change: unknown) => {
    const current = (await f.manager.current())!, preview = await f.manager.preview(change, current.hash, [catalog]);
    await f.manager.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
  };
  for (const [role, model] of [["coordinator", f.config.astra.model], ["implementer", f.config.sol.model]] as const) {
    await apply({ kind: "register_profile", profile: { id: role, version: 1, adapterId: catalog.adapterId,
      adapterVersion: catalog.adapterVersion, providerId: "openai", accountRef, model, effort: "medium", requiredInputModalities: ["text"] } });
    const current = (await f.manager.current())!;
    if (current.schema !== "negi-project-configuration/2") throw Error("registry missing");
    const profile = current.modelRegistry.profiles.find(row => row.id === role)!;
    await apply({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role,
      profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash } });
  }
  await f.prepare();
  await writeFile(f.providerState, JSON.stringify({ accountId: "private-startup-fixture", threads: {}, nextThread: 0, nextTurn: 0 }));
}
