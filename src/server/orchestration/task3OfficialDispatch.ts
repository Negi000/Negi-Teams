// Native host only. No browser-supplied executable, account, paths or tools.
import {createHash} from "node:crypto";
import {lstat,mkdir,open,readFile} from "node:fs/promises";
import {join} from "node:path";
import {AppServerTransport} from "../master/appServerTransport.ts";
import {WindowsProcessTree,readProcessTreeExitSnapshot} from "../master/windowsProcessTree.ts";
import {cliEnvironment,codexConnectionArgs,codexInitialize,matchesCodexVersion,probeOfficialCli} from "../backends/officialCli.ts";
import {readManagedSubscriptionTaskAccount,type CodexSubscriptionConnection} from "./codexSubscription.ts";
import {readManagedAccountEnrollment,inspectManagedAccountEnrollment,readSavedManagedSubscriptionSelection,
  assertSavedManagedSubscriptionSelection} from "./codexAccountEnrollment.ts";
import {observationAccountBinding} from "./officialPlanEvidence.ts";
import {OfficialTask3Plan} from "./officialTask3Plan.ts";
import type {Task3OfficialIssuer} from "./task3OfficialIssuer.ts";
import type {LocalProjectConfiguration} from "./projectConfiguration.ts";
import {inspectPlannerReferences} from "./task3PlannerTools.ts";
import {readTaskPlannerProposal} from "./taskPlannerProposal.ts";
import {resolveExecutionSettings} from "./executionSettings.ts";
import {z} from "zod";

const items=z.array(z.string().trim().min(1).max(300)).min(1).max(20);
export const planningPolicy=z.strictObject({
  project:z.string().min(1),references:z.array(z.string()).max(50),invariants:items,escalation:items
});
function check(ok:unknown):asserts ok{if(!ok)throw Error("Official planning unavailable");}

export async function prepareDevelopmentPlan(configuration:LocalProjectConfiguration,policy:z.infer<typeof planningPolicy>,
  selectionId:string,row:Record<string,unknown>,purpose:"create"|"discontinue"="create"){
  const {history,executionSettings}=await configuration.executionSettingsSnapshot();
  const current=history.at(-1),projectId=policy.project;
  const project=current?.projects.find(p=>p.id===projectId);
  check(current&&project&&row.project===projectId&&row.state===(purpose==="create"?"pending":"planning"));
  const selected=executionSettings.map(saved=>({saved,choice:{configurationHash:current.hash,projectId,source:saved.source}}))
    .find(({choice})=>createHash("sha256").update(JSON.stringify(choice)).digest("hex")===selectionId);
  check(selected);
  const resolved=resolveExecutionSettings(selected.saved.settings,projectId);
  const profile=[...resolved.sources.project,...resolved.sources.global].find(b=>b.role.id===resolved.planner.id)?.profile;
  check(profile?.adapterId==="codex-app-server"&&profile.adapterVersion==="negi-codex-adapter.1"&&profile.providerId==="openai");
  const {allowedPaths,maxAttempts,timeLimitMinutes}=project.preview.settings;
  const refs=await inspectPlannerReferences(project.preview.settings,join(configuration.setup.root,"knowledge"),policy.references);
  const facts={title:project.preview.settings.title,objective:String(row.goal),inScope:allowedPaths,
    outOfScope:[String(row.later)],acceptance:[String(row.success)],invariants:policy.invariants,escalation:policy.escalation,
    references:refs.sources.map(({id,version,sha256})=>({id,version,sha256}))};
  readTaskPlannerProposal({profile_id:project.executionId,task:{...facts,allowedPaths,maxAttempts,timeLimitMinutes,implementationPlan:["pending"]}});
  return {facts,choice:selected.choice,model:profile.model,effort:String(profile.parameters.effort)};
}

export async function stoppedDispatch(connectionRoot:string,id:string) {
  z.string().uuid().parse(id);
  const base=join(connectionRoot,"tmp","plan-"+id);
  const read=async(name:string)=>{
    const path=join(base,name),info=await lstat(path);
    check(info.isFile()&&info.nlink===1&&info.size<=16384);
    return readFile(path);
  };
  const marker=await read("dispatch.json");
  const publicKey=(await read("dispatch-public-key.txt")).toString("utf8");
  const snapshot=await readProcessTreeExitSnapshot(join(base,"job"),JSON.parse(marker.toString("utf8")).identity);
  check(snapshot);
  const observed=await lstat(join(base,"observation.json")).catch(error=>{
    if(error.code!=="ENOENT")throw error;
    return null;
  });
  check(!observed);
  return {marker,publicKey,exit:snapshot.bytes};
}

export async function dispatchOfficialPlan(subscription:CodexSubscriptionConnection,executable:string,connectionRoot:string,
  requestId:string,sender:Awaited<ReturnType<Task3OfficialIssuer["admit"]>>,available:()=>boolean,
  report?:import("./officialPlanningStage.ts").ReportPlanningStage){
  report?.("connection");
  const probe=await probeOfficialCli("codex",executable);
  const saved=await readSavedManagedSubscriptionSelection(connectionRoot);
  check(probe.ok&&saved&&available());
  const base=join(connectionRoot,"tmp","plan-"+requestId);
  await mkdir(base,{mode:0o700});
  const cwd=join(base,"empty"),trustedRoot=join(base,"job");
  await mkdir(cwd);
  async function save(name:string,bytes:Buffer|string){
    const path=join(base,name);
    const f=await open(path,"wx",0o600);
    try{await f.writeFile(bytes);await f.sync();}finally{await f.close();}
    check(Buffer.from(bytes).equals(await readFile(path)));
  }
  const {finish,proof}=await subscription.withSelectedAccount(async(selected,signal)=>{
    const lease=readManagedSubscriptionTaskAccount(selected);
    const {source}=await readManagedAccountEnrollment(lease.enrollment);
    const enrollment=inspectManagedAccountEnrollment(lease.enrollment);
    const assertActive=()=>{lease.assertActive();signal.throwIfAborted();check(available());};
    await assertSavedManagedSubscriptionSelection(saved,connectionRoot);
    assertActive();
    const job=await WindowsProcessTree.launch({executable,args:[...codexConnectionArgs(),"-c",'forced_login_method="chatgpt"'],
      env:cliEnvironment(executable,join(connectionRoot,"home"),base),cwd,trustedRoot,signal});
    const child=job.child;
    child.stderr.resume();
    const plan=new OfficialTask3Plan(report);
    const rpc=new AppServerTransport(child.stdout,child.stdin,{
      onNotification:plan.observe,onClose:plan.reject,
      onServerRequest(id){plan.reject();rpc.rejectServerRequest(id,-32601,"Unexpected planner request");}
    });
    let finish;
    const timeout=setTimeout(()=>{plan.reject();rpc.close();},240000);
    try{
      const init=codexInitialize();
      init.capabilities.experimentalApi=true;
      const hello=await rpc.request("initialize",init) as {userAgent?:string};
      check(matchesCodexVersion(hello?.userAgent,probe.version));
      rpc.notify("initialized",{});
      finish=await sender.run({cwd,version:probe.version,rpc,plan,identity:job.identity,assertActive,
        account:digest=>({binding:observationAccountBinding(source.accountRef,digest),enrollmentExitSha256:enrollment.exitEvidenceSha256}),
        async persistDispatch(marker,publicKey){
          await assertSavedManagedSubscriptionSelection(saved,connectionRoot);
          await save("dispatch-public-key.txt",publicKey);
          await save("dispatch.json",marker);
          report?.("reservation");
          await assertSavedManagedSubscriptionSelection(saved,connectionRoot);
        }});
      report?.("validated");
    }finally{
      clearTimeout(timeout);
      rpc.close();child.stdin.end();
      const timer=setTimeout(()=>job.stop().catch(()=>{}),8000);
      try{await job.exited;}finally{clearTimeout(timer);}
    }
    const snapshot=await readProcessTreeExitSnapshot(trustedRoot,job.identity);
    check(snapshot&&snapshot.receipt.activeProcesses===0&&snapshot.receipt.rootCode===0);
    assertActive();
    await assertSavedManagedSubscriptionSelection(saved,connectionRoot);
    return {finish,proof:{exit:{identity:job.identity,sha256:snapshot.sha256},jobProof:snapshot.bytes.toString("base64")}};
  });
  check(available());
  report?.("observation");
  return finish(proof,async bytes=>{
    await save("observation.json",bytes);
    report?.("publication");
  });
}
