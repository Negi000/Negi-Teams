// Host-only planning authority. The structured answer is never a dynamic tool
// call, browser approval, execution assignment or permission to change files.
import { resolveExecutionSettings } from "./executionSettings.ts";
import { decodeProcessTreeExitEvidence } from "../master/windowsProcessTree.ts";
import { createHash } from "node:crypto";
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import { verifyOfficialDispatch, createOfficialObservationSigner, type Observation } from "./officialPlanEvidence.ts";
import { officialPlanPayload, OfficialTask3Plan } from "./officialTask3Plan.ts";
import { prepareOfficialPlanInput, prepareOfficialProposalCandidate, type OfficialPlanFacts } from "./task3OfficialPlanning.ts";
import { type Task3PlanningIntent, type Task3PlanningRequests, planningRequestId } from "./task3PlanningRequests.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";

type Configuration = Parameters<typeof prepareOfficialPlanInput>[0];
type Requests = Pick<Task3PlanningRequests,"claim"|"read"|"withStorage"|"observeIntentForRead"|"wasNotSent"|"authorityId">;
type Session = {
  cwd:string;
  version:string;
  rpc:Parameters<OfficialTask3Plan["run"]>[0];
  plan:OfficialTask3Plan;
  identity:Observation["exit"]["identity"];
  account:(digest:string)=>Observation["account"];
  assertActive:()=>void;
  persistDispatch:(marker:Buffer,publicKey:string)=>Promise<void>;
};
const hash = (value:string|Buffer)=>createHash("sha256").update(value).digest("hex");
function check(value:unknown): asserts value {
  if (!value) throw Error("Official T3 publication unconfirmed");
}
function pinId(id:string) {
  const h=hash("negi-official-key/1\0"+id);
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20,32)].join("-");
}
const stopCase="task3-official-discontinued-v1";
const pinCase="task3-official-key-v1", planCase="task3-official-plan-v1";
export class Task3OfficialIssuer {
  constructor(private readonly configuration:Configuration, private readonly requests:Requests,
    private readonly proofs:HumanReviewProofStore,
    private readonly applied?:(project:string,id:string,receipt:string)=>Promise<boolean>) {}

  async canFollow(projectId:string,requestId:string) {
    if(await this.discontinued(projectId,requestId))return true;
    if(!this.applied)return false;
    const plan=await this.read(projectId,requestId);
    return this.applied(projectId,requestId,plan.receiptSha256);
  }

  private async record(requestId:string, kind:string, payload?:string) {
    check(planningRequestId.test(requestId));
    const id=kind===pinCase ? pinId(requestId) : requestId;
    return this.proofs.withTaskAuthority(async()=>{
      if (payload!==undefined) {
        check(!await this.proofs.readTaskAuthorityReceipt(id));
        await this.proofs.createCommitted({id,action:"operation",caseId:kind,runId:requestId,
          verificationRef:null,artifactSha256:hash(payload),data:{payload}});
      }
      const saved=await this.proofs.readTaskAuthorityReceipt(id), row=saved?.receipt;
      check(saved && row && row.action==="operation" && row.id===id && row.caseId===kind &&
        row.runId===requestId && row.verificationRef===null && Object.keys(row.data).join()==="payload");
      const text=row.data.payload;
      check(typeof text==="string" && hash(text)===row.artifactSha256 && (payload===undefined || text===payload));
      return {at:row.at,value:JSON.parse(text),sha256:hash(saved.bytes)};
    });
  }

  // A decision occupies the same write-once slot as a plan. A late publication
  // cannot coexist with it. This does not imply the provider never received a turn.
  async discontinued(projectId:string,requestId:string) {
    const saved=await this.proofs.withTaskAuthority(()=>this.proofs.readTaskAuthorityReceipt(requestId));
    if(saved?.receipt.caseId!==stopCase)return false;
    const decision=await this.record(requestId,stopCase);
    const pin=await this.record(requestId,pinCase);
    check(decision.value.pin===pin.sha256 && decision.value.delivery==="unknown" &&
      pin.value.requestId===requestId && pin.value.projectId===projectId &&
      pin.value.authority===await this.requests.authorityId());
    return true;
  }

  async discontinue(projectId:string,requestId:string,facts:OfficialPlanFacts,
    evidence:{marker:Buffer;publicKey:string;exit:Buffer}) {
    const pin=await this.record(requestId,pinCase);
    const input=await prepareOfficialPlanInput(this.configuration,this.requests,projectId,requestId,facts,"");
    const {marker,publicKey,exit}=evidence;
    check(pin.value.requestId===requestId && pin.value.projectId===projectId &&
      pin.value.authority===await this.requests.authorityId() &&
      verifyOfficialDispatch(input,marker,pin.value.fingerprint,publicKey).digest===pin.value.digest);
    const proof=decodeProcessTreeExitEvidence(exit,JSON.parse(marker.toString("utf8")).identity);
    check(proof && proof.receipt.rootCode===0 && proof.receipt.activeProcesses===0);
    await this.record(requestId,stopCase,JSON.stringify({pin:pin.sha256,delivery:"unknown",
      dispatchSha256:hash(marker),exitSha256:proof.sha256}));
    check(await this.discontinued(projectId,requestId));
  }

  // A successor always has a new ID. claim atomically verifies its predecessor.
  async admit(raw:Task3PlanningIntent, supplied:OfficialPlanFacts) {
    const intent=structuredClone(raw), facts=structuredClone(supplied);
    const {requestId,choice:{projectId}}=intent;
    check(intent.schema==="negi-task3-planning-intent/2" && (intent.previousRequestId===null ||
      (intent.previousRequestId!==requestId && await this.canFollow(projectId,intent.previousRequestId))));
    const signer=createOfficialObservationSigner();
    check(await this.requests.claim(intent));
    const args=[this.configuration,this.requests,projectId,requestId,facts] as const;
    const prepare=async(cwd:string)=>{
      check(!await this.requests.wasNotSent(intent));
      return prepareOfficialPlanInput(...args,cwd);
    };
    const input=await prepare("");
    const digest=officialPlanPayload(input).digest;
    const key={requestId,projectId,authority:await this.requests.authorityId(),digest,fingerprint:signer.fingerprint};
    const pin=await this.record(requestId,pinCase,JSON.stringify(key));
    const confirm=async()=>{
      check((await this.record(requestId,pinCase)).sha256===pin.sha256 &&
        await this.requests.authorityId()===key.authority && officialPlanPayload(await prepare("")).digest===digest);
    };
    let started=false;
    return {fingerprint:key.fingerprint,run:async(session:Session)=>{
      check(!started);
      started=true;
      const execution=await prepare(session.cwd);
      check(officialPlanPayload(execution).digest===digest);
      const dispatch={digest,version:session.version};
      let reserved:{marker:Buffer;account:Observation["account"]}|undefined;
      const preview=await session.plan.run(session.rpc,execution,async(actual,threadId)=>{
        check(actual===digest && !reserved);
        await confirm();
        session.assertActive();
        const account=session.account(digest);
        const marker=signer.reserve(execution,{dispatch,threadId,identity:session.identity,account});
        await session.persistDispatch(Buffer.from(marker),signer.publicKey);
        await confirm();
        session.assertActive();
        reserved={marker,account};
      });
      check(reserved);
      const {marker,account}=reserved;
      let finished=false;
      return async(proof:Pick<Observation,"exit"|"jobProof">,persist:(bytes:Buffer)=>Promise<void>)=>{
        check(!finished);
        finished=true;
        const bytes=signer.seal(execution,{exit:proof.exit,jobProof:proof.jobProof,dispatch,preview,account});
        await persist(Buffer.from(bytes));
        const candidate=await prepareOfficialProposalCandidate(...args,bytes,key.fingerprint,marker);
        check(candidate.source.inputDigest===digest);
        await confirm();
        const payload=JSON.stringify({schema:"negi-official-plan/1",pinSha256:pin.sha256,candidate});
        await this.record(requestId,planCase,payload);
        return this.read(projectId,requestId);
      };
    }};
  }

  // History is independent of today's checkout. Revalidating a plan against a
  // newer working tree or authorizing execution requires a separate decision.
  async read(projectId:string,requestId:string) {
    return (await this.verified(projectId,requestId)).plan;
  }

  // Called only by the local start gate. Never return request text to the browser.
  async executionOrigin(projectId:string,requestId:string,receiptSha256:string){
    const {plan,intent,authority}=await this.verified(projectId,requestId);
    check(plan.receiptSha256===receiptSha256);
    return {text:intent.text,authority:String(authority)};
  }

  // Use only the signed plan as input. A historical receipt stays readable
  // after a checkout change, but must not become a fresh preparation.
  async reviewForPreparation(projectId:string,requestId:string,receiptSha256:string){
    return (await this.reviewedSource(projectId,requestId,receiptSha256)).review;
  }

  private async reviewedSource(projectId:string,requestId:string,receiptSha256:string){
    const {plan,source}=await this.verified(projectId,requestId);
    check(plan.receiptSha256===receiptSha256);
    const {implementationPlan,allowedPaths,maxAttempts,timeLimitMinutes,...facts}=plan.proposal.task;
    const input=await prepareOfficialPlanInput(this.configuration,this.requests,projectId,requestId,facts,"");
    const {digest,fixed,steps,execution}=officialPlanPayload(input);
    check(execution && digest===source.inputDigest && execution.settingsHash===source.settingsHash &&
      input.request?.inspectionDigest===hash(JSON.stringify(["negi-official-plan-base/1",source.inspectionDigest,source.baseSha])) &&
      canonicalTaskBindingJson({...fixed,task:{...fixed.task,implementationPlan}})===canonicalTaskBindingJson(plan.proposal) &&
      steps.length===implementationPlan.length && steps.every((id,i)=>implementationPlan[i].startsWith("["+id+"] ")));
    const closing=await this.verified(projectId,requestId);
    check(closing.plan.receiptSha256===receiptSha256);
    return {closing,review:{projectId,requestId,receiptSha256,baseSha:String(source.baseSha),settingsHash:execution.settingsHash,
      model:input.model,effort:input.effort,allowedPaths,maxAttempts,timeLimitMinutes,implementationPlan,
      executionAuthorized:false as const}};
  }

  async preparationSource(projectId:string,requestId:string,receiptSha256:string) {
    // Use the closing signed observation from this review, never a stored UI result.
    const {closing:{source,plan,at,intent}}=await this.reviewedSource(projectId,requestId,receiptSha256);
    check(intent && intent.choice.projectId===projectId && plan.receiptSha256===receiptSha256);
    return this.configuration.withSavedExecutionSettings(intent.choice,async(saved,current)=>{
      return this.materialize(intent,source,plan,at,saved,current);
    });
  }

  // Execution history is read inside the scheduler's existing configuration
  // lease. Reconstruct the signed source at its original revision, even after
  // a later plan or a changed checkout. Fresh admission is checked separately.
  async historicalSource(configuration:Pick<import("./projectConfiguration.ts").LocalProjectConfiguration,"readHistoricalExecutionSources">,
    preview:import("./taskExecutionAssignmentEvidence.ts").Task3AssignmentPreparation,
    history?:import("./taskExecutionAssignmentPreparation.ts").PreparationHistory){
    const {assignment,requestId}=preview;
    const {projectId,planner}=assignment;
    check("kind" in planner && planner.requestId===requestId);
    const {source,plan,at,intent}=await this.verified(projectId,requestId);
    const {revision,saved}=history??await configuration.readHistoricalExecutionSources(assignment.configuration,assignment.settingsSource);
    check(saved && revision && revision.hash===assignment.configuration.hash &&
      revision.version===assignment.configuration.version &&
      canonicalTaskBindingJson(saved.source)===canonicalTaskBindingJson(assignment.settingsSource) &&
      plan.receiptSha256===planner.receiptSha256 &&
      canonicalTaskBindingJson(intent.choice.source)===canonicalTaskBindingJson(saved.source));
    return this.materialize(intent,source,plan,at,saved,revision).original;
  }

  private materialize(intent:Task3PlanningIntent,source:{baseSha:string;profileHash:string;planSha256:string;inputDigest:string},
    plan:Awaited<ReturnType<Task3OfficialIssuer["read"]>>,at:string,
    saved:import("./savedProjectConfigurationEvidence.ts").SavedExecutionSettings,current:import("./projectConfiguration.ts").ProjectConfiguration){
      const {projectId,requestId,receiptSha256}=plan;
      const project=current.projects.find(p=>p.id===projectId);
      const resolved=resolveExecutionSettings(saved.settings,projectId);
      const binding=[...resolved.sources.project,...resolved.sources.global].find(b=>b.role.id===resolved.planner.id);
      check(project && current.hash===intent.choice.configurationHash && binding && binding.profile.hash===source.profileHash);
      const original={
        project,inputSchema:"negi-official-plan/1",receipt:{id:requestId,at,data:{
          runId:"task-"+requestId,projectId,projectExecutionId:project.executionId,baseSha:source.baseSha,
          settingsSource:saved.source,argumentsJson:canonicalTaskBindingJson(plan.proposal),planSha256:source.planSha256,
          planner:{kind:"official-plan",requestId,receiptSha256,role:binding.role,
            profileHash:binding.profile.hash,inputDigest:String(source.inputDigest)}
        }}
      } satisfies import("./task3PreparationInputs.ts").OfficialPreparationSource;
      return {original,configurationHash:current.hash};
  }

  private async verified(projectId:string,requestId:string) {
    const pin=await this.record(requestId,pinCase), plan=await this.record(requestId,planCase);
    const {candidate,schema,pinSha256}=plan.value;
    const key=pin.value;
    check(schema==="negi-official-plan/1" && pinSha256===pin.sha256 && key.requestId===requestId &&
      key.projectId===projectId && key.authority===await this.requests.authorityId());
    const observed=await this.requests.withStorage(()=>this.requests.observeIntentForRead(requestId),true);
    const {source,argumentsJson,candidateSha256}=candidate;
    check(observed && observed.intent.choice.projectId===projectId && !await this.requests.wasNotSent(observed.intent) &&
      source.requestReceiptSha256===observed.receiptSha256 && source.schema==="negi-official-proposal-candidate/1" &&
      source.requestId===requestId && source.projectId===projectId && source.fingerprint===key.fingerprint &&
      source.inputDigest===key.digest && hash(canonicalTaskBindingJson(source))===candidateSha256 &&
      hash(argumentsJson)===source.argumentsSha256);
    const proposal=readTaskPlannerProposal(JSON.parse(argumentsJson));
    check(canonicalTaskBindingJson(proposal)===argumentsJson && hash(proposal.task.implementationPlan.join("\n"))===source.planSha256);
    return {source,authority:key.authority,intent:observed.intent,at:plan.at,plan:{schema:"negi-official-plan/1" as const,projectId,requestId,proposal,receiptSha256:plan.sha256,
      executionAuthorized:false as const}};
  }
}
