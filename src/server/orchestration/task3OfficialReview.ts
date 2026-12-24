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
export async function openOfficialReview(raw:unknown){
  const config=z.strictObject({setup:path,requests:path,plans:path}).parse(raw);
  const project=await LocalProjectConfiguration.openExisting(await LocalProjectSetup.openExisting(config.setup));
  await HumanReviewProofStore.openExisting(config.requests,100_000);
  const requests=await Task3PlanningRequests.open(config.requests);
  const issuer=new Task3OfficialIssuer(project,requests,await HumanReviewProofStore.openExisting(config.plans,100_000));
  return {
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
      return result;
    }
  };
}
export type OfficialReview=Awaited<ReturnType<typeof openOfficialReview>>;
