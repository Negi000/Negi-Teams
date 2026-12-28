import {stoppedDispatch,planningPolicy,prepareDevelopmentPlan,dispatchOfficialPlan} from "./task3OfficialDispatch.ts";
import {developmentText} from "./developmentExecution.ts";
import type {CodexSubscriptionConnection} from "./codexSubscription.ts";
import type {Participants} from "../participants/store.ts";
import {githubDestination} from "./task3TransferPublish.ts";
import {Task3ExecutionAuthority} from "./task3ExecutionAuthority.ts";
import {Task3PreparationInputs} from "./task3PreparationInputs.ts";
import {TaskExecutionAssignmentPreparation} from "./taskExecutionAssignmentPreparation.ts";
import {assertTask3PlannerEvidence,assertTask3PlannerPreparedSource} from "./taskExecutionAssignmentEvidence.ts";
import {isAbsolute,join,resolve} from "node:path";
import {z} from "zod";
import {LocalProjectSetup} from "./projectSetup.ts";
import {LocalProjectConfiguration} from "./projectConfiguration.ts";
import {Task3OfficialIssuer} from "./task3OfficialIssuer.ts";
import {Task3PlanningRequests} from "./task3PlanningRequests.ts";
import {HumanReviewProofStore} from "./humanReviewProof.ts";

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const path=z.string().refine(isAbsolute);
const selection=z.strictObject({projectId:z.string().min(1),requestId:z.string().uuid(),
  receiptSha256:digest});
const prepared=selection.extend({preparationSha256:digest});
const approval=prepared.extend({approvalSha256:digest});

// The registered stores, never a browser-supplied location, define the source.
// Only the current request per project may be advanced to a fresh review.
export async function openOfficialReview(raw:unknown, canPrepare?:()=>boolean,canApprove?:(sameSetup:boolean)=>boolean,
  runtime?:{configuration:LocalProjectConfiguration;available:()=>boolean;
    applied?:(project:string,id:string,receipt:string)=>Promise<boolean>;
    planner?:{subscription:CodexSubscriptionConnection;connectionRoot:string;available:()=>boolean}}){
  const config=z.strictObject({setup:path,requests:path,plans:path,planning:planningPolicy.optional()}).parse(raw);
  const project=await LocalProjectConfiguration.openExisting(await LocalProjectSetup.openExisting(config.setup));
  await HumanReviewProofStore.openExisting(config.requests,100_000);
  const requests=await Task3PlanningRequests.open(config.requests);
  const connected=runtime?.configuration.setup.root===project.setup.root?runtime:undefined;
  const issuer=new Task3OfficialIssuer(project,requests,await HumanReviewProofStore.openExisting(config.plans,100_000),
    connected?.applied);
  const approvalReady=()=>canApprove?.(!!connected)===true;
  const history:import("./task3PreparationInputs.ts").OfficialHistory|undefined=connected?
    (preview,history)=>issuer.historicalSource(connected.configuration,preview,history):undefined;
  async function prepare({projectId,requestId,receiptSha256}:z.infer<typeof selection>){
      if(!canPrepare)throw Error("Preparation disabled");
      const reference="official-plan:"+requestId+"#sha256="+receiptSha256;
      const currentHead=async()=>{
        if(!canPrepare?.() || (await requests.heads()).get(projectId)?.requestId!==requestId)throw Error("Planning request changed");
      };
      const current=async()=>{
        await currentHead();
        if((await issuer.read(projectId,requestId)).receiptSha256!==receiptSha256)throw Error("Planning request changed");
      };
      // preparationSource authenticates the selected receipt on entry and exit.
      await currentHead();
      const {original,configurationHash}=await issuer.preparationSource(projectId,requestId,receiptSha256);
      const inputs=new Task3PreparationInputs({configuration:project,planner:{async savedSource(ref){
        if(ref!==reference)throw Error("Planning reference changed");
        await current();
        return structuredClone(original);
      }}});
      const store=await TaskExecutionAssignmentPreparation.open(project,{
        verifyInputs:inputs.verifyInputs,
        async verifyPlanner(preview,bytes){
          await current();
          assertTask3PlannerEvidence(preview,bytes);
          assertTask3PlannerPreparedSource(preview.assignment,original.receipt.data,bytes);
        }
      });
      if(await store.proofs.read(requestId)){
        // Reopen the signed bytes. Execution conditions still get a fresh
        // semantic check under the existing authority before any approval.
        const {preview}=await store.readWithPlannerEvidence(requestId);
        await current();
        return {request:null,store,preview,current};
      }
      const request=await inputs.stage(reference,configurationHash);
      const preview=await store.preview(request);
      await issuer.reviewForPreparation(projectId,requestId,receiptSha256);
      await current();
      return {request,store,preview,current};
  }
  return {
    history,
    // Only the saved project's own request store can identify its local transfer history.
    ...(connected && resolve(config.requests)===join(project.setup.root,"authoring","task3-planning-requests") &&
      {historyAuthority:()=>requests.authorityId()}),
    ...(config.planning && {planning:{
      project:config.planning.project,
      ready:()=>process.platform==="win32"&&!!connected?.planner?.available()&&
        connected.planner.subscription.status().selectedAccount?.ready===true,
      discontinued:issuer.discontinued.bind(issuer),
      canFollow:issuer.canFollow.bind(issuer),
      async discontinue(row:Record<string,unknown>,authority:string){
        const native=connected?.planner,policy=config.planning;
        const requestId=String(row.planningId);
        if(!native||!policy||!native.available()||row.authority!==authority||row.project!==policy.project||
          row.epoch!=="local-owner"||row.state!=="planning"||row.phase!=="needs-reconciliation"||row.draftId||
          await requests.authorityId()!==authority)throw Error("Unavailable request");
        const head=(await requests.heads()).get(policy.project);
        if(!head||head.requestId!==requestId||head.text!==developmentText(String(row.taskId),Number(row.revision),row)||
          await requests.wasNotSent(head))throw Error("Request changed");
        if(await issuer.discontinued(policy.project,requestId))return;
        const {facts}=await prepareDevelopmentPlan(project,policy,String(row.selectionId),row,"discontinue");
        const evidence=await stoppedDispatch(native.connectionRoot,requestId);
        if(!native.available()||(await requests.heads()).get(policy.project)?.requestId!==requestId)
          throw Error("Request changed");
        await issuer.discontinue(policy.project,requestId,facts,evidence);
      },
      async prepare(row:Record<string,unknown>,selectionId:string,authority:string,previousRequestId:string|null=null){
        const native=connected?.planner,policy=config.planning;
        if(!native||!policy||process.platform!=="win32"||!native.available()||
          await requests.authorityId()!==authority||
          ((await requests.heads()).get(policy.project)?.requestId??null)!==previousRequestId||
          (previousRequestId!==null&&!await issuer.canFollow(policy.project,previousRequestId)))
          throw Error("Official planning predecessor unavailable");
        const prepared=await prepareDevelopmentPlan(project,policy,selectionId,row);
        const state=native.subscription.status();
        const executable=state.setupExecutable;
        if(!executable||!state.selectedAccount?.ready||
          !state.models.some(m=>m.model===prepared.model&&m.efforts.includes(prepared.effort)))
          throw Error("Selected planner unavailable");
        return async(request:ReturnType<Participants["claimDevelopment"]>,
          report?:import("./officialPlanningStage.ts").ReportPlanningStage)=>{
          const {requestId,projectId,text}=request;
          if(!native.available()||projectId!==policy.project||request.selectionId!==selectionId||
            text!==developmentText(String(row.taskId),Number(row.revision),row))throw Error("Request changed");
          const sender=await issuer.admit({schema:"negi-task3-planning-intent/2",requestId,
            previousRequestId,choice:prepared.choice,text},prepared.facts);
          const issued=await dispatchOfficialPlan(native.subscription,executable,native.connectionRoot,
            requestId,sender,native.available,report);
          if(issued.executionAuthorized||issued.requestId!==requestId||
            (await issuer.read(projectId,requestId)).receiptSha256!==issued.receiptSha256)
            throw Error("Plan unconfirmed");
          report?.("published");
          return {requestId,projectId,phase:"completed"};
        };
      }
    }}),
    executionOrigin:connected?issuer.executionOrigin.bind(issuer):undefined,
    ...(canPrepare && {
      async preview(input:unknown){
        const pin=selection.parse(input);
        const {preview,request}=await prepare(pin);
        return {...pin,preparationSaved:request===null,preparationSha256:preview.hash,
          roles:preview.assignment.roles.map(r=>r.binding.role.id),executionAuthorized:false};
      },
      async savePreparation(input:unknown){
        const {preparationSha256,...pin}=prepared.parse(input);
        const {request,store,preview,current}=await prepare(pin);
        if(preview.hash!==preparationSha256)throw Error("Preparation changed");
        // prepare just closed with current(). Only publication crosses a new boundary.
        if(request){
          await store.confirm(request,preparationSha256);
          await current();
        }
        const authority=await Task3ExecutionAuthority.open(project,store);
        const {subject,hash}=await authority.preview(pin.requestId);
        await current();
        if(subject.preparation.hash!==preparationSha256)throw Error("Preparation changed");
        const {roles,policy}=subject.preparation.assignment;
        const registration=await authority.registrations.read(pin.requestId)?await authority.readRegistration(pin.requestId):null;
        const approved=registration??(await authority.approvals.read(pin.requestId)?await authority.read(pin.requestId):null);
        if(approved && approved.hash!==hash)throw Error("Approval changed");
        await current();
        return {...pin,preparationSha256,approvalSha256:hash,executionAuthorized:!!approved,
          executionAvailable:!!connected?.available(),canApprove:approvalReady(),registered:!!registration,configSha256:approved?.config.configSha256,
          roles:roles.map(({definition,binding})=>({id:definition.id,model:binding.profile.model,access:definition.access})),
          filesystem:policy.filesystem,network:policy.network,tools:policy.tools,
          verification:subject.verification.map(v=>v.requirement)};
      }
    }),
    ...(canPrepare && canApprove && {
      async approveAndRegister(input:unknown){
        const pin=approval.parse(input);
        if(!approvalReady())throw Error("Approval disabled");
        const {store,preview,current}=await prepare(pin);
        if(preview.hash!==pin.preparationSha256)throw Error("Preparation changed");
        const authority=await Task3ExecutionAuthority.open(project,store,"existing");
        const conditions=await authority.preview(pin.requestId);
        if(conditions.subject.preparation.hash!==preview.hash||conditions.hash!==pin.approvalSha256)
          throw Error("Execution conditions changed");
        await current();
        if(!approvalReady())throw Error("Approval disabled");
        const approved=await authority.confirm(pin.requestId,conditions.hash);
        await current();
        if(!approvalReady())throw Error("Registration disabled");
        const registered=await authority.register(pin.requestId,approved.config.configSha256);
        await current();
        return {...pin,configSha256:registered.config.configSha256,runId:registered.config.runId,
          executionAvailable:!!connected?.available(),registered:registered.registered,dispatchHeld:registered.dispatchHeld};
      }
    }),
    async list(onUnavailable?:()=>void){
      return listOfficialPlans(await requests.heads(),issuer,onUnavailable);
    },
    async review(input:unknown){
      const {projectId,requestId,receiptSha256}=selection.parse(input);
      const current=async()=>{
        if((await requests.heads()).get(projectId)?.requestId!==requestId)throw Error("Planning request changed");
      };
      await current();
      const result=await issuer.reviewForPreparation(projectId,requestId,receiptSha256);
      const repository=(await project.current())?.projects.find(p=>p.id===projectId)?.preview.settings.repository;
      const githubUrl=repository?await githubDestination(repository):null;
      await current();
      return {...result,githubUrl,...(canPrepare?.() && {canPrepare:true})};
    }
  };
}
export type OfficialReview=Omit<Awaited<ReturnType<typeof openOfficialReview>>,"history"|"executionOrigin">;

// Verify the shared inventory first. An unavailable individual receipt must
// never become an actionable row or conceal verified plans in other projects.
export async function listOfficialPlans(heads:ReadonlyMap<string,{requestId:string}>,
  issuer:Pick<Task3OfficialIssuer,"discontinued"|"read">,onUnavailable?:()=>void){
  const rows=[];
  for(const [projectId,{requestId}] of heads){
    try{
      if(await issuer.discontinued(projectId,requestId))continue;
      const {proposal,receiptSha256}=await issuer.read(projectId,requestId);
      rows.push({projectId,requestId,receiptSha256,title:proposal.task.title});
    }catch(error){
      if(!onUnavailable)throw error;
      onUnavailable();
    }
  }
  return rows;
}
