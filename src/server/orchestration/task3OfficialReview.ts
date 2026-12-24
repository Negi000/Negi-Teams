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

const path=z.string().refine(isAbsolute);
const selection=z.strictObject({projectId:z.string().min(1),requestId:z.string().uuid(),
  receiptSha256:z.string().regex(/^[a-f0-9]{64}$/)});

// The registered stores, never a browser-supplied location, define the source.
// Only the current request per project may be advanced to a fresh review.
export async function openOfficialReview(raw:unknown, canPrepare?:()=>boolean){
  const config=z.strictObject({setup:path,requests:path,plans:path}).parse(raw);
  const project=await LocalProjectConfiguration.openExisting(await LocalProjectSetup.openExisting(config.setup));
  await HumanReviewProofStore.openExisting(config.requests,100_000);
  const requests=await Task3PlanningRequests.open(config.requests);
  const issuer=new Task3OfficialIssuer(project,requests,await HumanReviewProofStore.openExisting(config.plans,100_000));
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
      const request=await inputs.stage(reference,configurationHash);
      const preview=await store.preview(request);
      await issuer.reviewForPreparation(projectId,requestId,receiptSha256);
      await current();
      return {request,store,preview,current};
  }
  return {
    ...(canPrepare && {
      async preview(input:unknown){
        const pin=selection.parse(input);
        const {preview}=await prepare(pin);
        return {...pin,preparationSha256:preview.hash,
          roles:preview.assignment.roles.map(r=>r.binding.role.id),executionAuthorized:false};
      },
      async savePreparation(input:unknown){
        const {preparationSha256,...pin}=selection.extend({preparationSha256:z.string().regex(/^[a-f0-9]{64}$/)}).parse(input);
        const {request,store,preview,current}=await prepare(pin);
        if(preview.hash!==preparationSha256)throw Error("Preparation changed");
        await current();
        await store.confirm(request,preparationSha256);
        await current();
        const authority=await Task3ExecutionAuthority.open(project,store);
        const {subject,hash}=await authority.preview(pin.requestId);
        await current();
        if(subject.preparation.hash!==preparationSha256)throw Error("Preparation changed");
        const {roles,policy}=subject.preparation.assignment;
        return {...pin,preparationSha256,approvalSha256:hash,executionAuthorized:false,
          roles:roles.map(({definition,binding})=>({id:definition.id,model:binding.profile.model,access:definition.access})),
          filesystem:policy.filesystem,network:policy.network,tools:policy.tools,
          verification:subject.verification.map(v=>v.requirement)};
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
      await current();
      return {...result,...(canPrepare?.() && {canPrepare:true})};
    }
  };
}
export type OfficialReview=Awaited<ReturnType<typeof openOfficialReview>>;
