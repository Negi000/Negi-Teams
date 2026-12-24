import {githubDestination} from "./task3TransferPublish.ts";
import {Task3ExecutionAuthority} from "./task3ExecutionAuthority.ts";
import {Task3PreparationInputs} from "./task3PreparationInputs.ts";
import {TaskExecutionAssignmentPreparation} from "./taskExecutionAssignmentPreparation.ts";
import {assertTask3PlannerEvidence,assertTask3PlannerPreparedSource} from "./taskExecutionAssignmentEvidence.ts";
import {isAbsolute} from "node:path";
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
export async function openOfficialReview(raw:unknown, canPrepare?:()=>boolean,canApprove?:()=>boolean,
  runtime?:{configuration:LocalProjectConfiguration;available:()=>boolean}){
  const config=z.strictObject({setup:path,requests:path,plans:path}).parse(raw);
  const project=await LocalProjectConfiguration.openExisting(await LocalProjectSetup.openExisting(config.setup));
  await HumanReviewProofStore.openExisting(config.requests,100_000);
  const requests=await Task3PlanningRequests.open(config.requests);
  const issuer=new Task3OfficialIssuer(project,requests,await HumanReviewProofStore.openExisting(config.plans,100_000));
  const connected=runtime?.configuration.setup.root===project.setup.root?runtime:undefined;
  const history:import("./task3PreparationInputs.ts").OfficialHistory|undefined=connected?
    preview=>issuer.historicalSource(connected.configuration,preview):undefined;
  async function prepare({projectId,requestId,receiptSha256}:z.infer<typeof selection>){
      if(!canPrepare)throw Error("Preparation disabled");
      const reference="official-plan:"+requestId+"#sha256="+receiptSha256;
      const current=async()=>{
        if(!canPrepare?.() || (await requests.heads()).get(projectId)?.requestId!==requestId ||
          (await issuer.read(projectId,requestId)).receiptSha256!==receiptSha256)throw Error("Planning request changed");
      };
      await current();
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
        await current();
        if(request)await store.confirm(request,preparationSha256);
        await current();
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
          executionAvailable:!!connected?.available(),canApprove:!!canApprove?.(),registered:!!registration,configSha256:approved?.config.configSha256,
          roles:roles.map(({definition,binding})=>({id:definition.id,model:binding.profile.model,access:definition.access})),
          filesystem:policy.filesystem,network:policy.network,tools:policy.tools,
          verification:subject.verification.map(v=>v.requirement)};
      }
    }),
    ...(canPrepare && canApprove && {
      async approveAndRegister(input:unknown){
        const pin=approval.parse(input);
        if(!canApprove())throw Error("Approval disabled");
        const {store,preview,current}=await prepare(pin);
        if(preview.hash!==pin.preparationSha256)throw Error("Preparation changed");
        const authority=await Task3ExecutionAuthority.open(project,store,"existing");
        const conditions=await authority.preview(pin.requestId);
        if(conditions.subject.preparation.hash!==preview.hash||conditions.hash!==pin.approvalSha256)
          throw Error("Execution conditions changed");
        await current();
        if(!canApprove())throw Error("Approval disabled");
        const approved=await authority.confirm(pin.requestId,conditions.hash);
        await current();
        if(!canApprove())throw Error("Registration disabled");
        const registered=await authority.register(pin.requestId,approved.config.configSha256);
        await current();
        return {...pin,configSha256:registered.config.configSha256,runId:registered.config.runId,
          executionAvailable:!!connected?.available(),registered:registered.registered,dispatchHeld:registered.dispatchHeld};
      }
    }),
    async list(){
      const rows=[];
      for(const [projectId,{requestId}] of await requests.heads()){
        const {proposal,receiptSha256}=await issuer.read(projectId,requestId);
        rows.push({projectId,requestId,receiptSha256,title:proposal.task.title});
      }
      return rows;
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
