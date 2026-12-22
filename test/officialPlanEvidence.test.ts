import { test } from "node:test";
import assert from "node:assert/strict";
import { signedPlanJob } from "./helpers/signedPlanJob.ts";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { officialPlanPayload } from "../src/server/orchestration/officialTask3Plan.ts";
import { observationAccountBinding, createOfficialObservationSigner, verifyOfficialObservation } from "../src/server/orchestration/officialPlanEvidence.ts";

const input = {profile_id:"walk",model:"example",effort:"medium",steps:["inspect"],cwd:"",
  task:{title:"Walk",objective:"Inspect",inScope:["mood"],outOfScope:["edits"],allowedPaths:["mood.mjs"],
    invariants:["no writes"],acceptance:["review"],escalation:["conflict"],maxAttempts:1,timeLimitMinutes:10,
    references:[{id:"walk",version:1,sha256:"1".repeat(64)}]}};
function fixture(rootCode=0,activeProcesses=0) {
  const {digest,fixed}=officialPlanPayload(input);
  const preview={schema:"negi-official-plan-preview/1",diagnosticOnly:true,threadId:"thread",turnId:"turn",
    model:input.model,effort:input.effort,digest,proposal:{...fixed,task:{...fixed.task,implementationPlan:["[inspect] read"]}}};
  return {account:{binding:observationAccountBinding("account-"+"a".repeat(64),digest),enrollmentExitSha256:"7".repeat(64)},dispatch:{digest,version:"0.179.0"},preview,...signedPlanJob(rootCode,activeProcesses)};
}

test("one-use host signature binds the answer, turn and original signed Job proof",()=>{
  const signer=createOfficialObservationSigner(), record=fixture(), bytes=signer.seal(input,record);
  const verify=(b:Buffer)=>verifyOfficialObservation(input,b,signer.fingerprint);
  assert.equal(verify(bytes).diagnosticOnly,true);
  assert.throws(()=>signer.seal(input,record));
  assert.throws(()=>verifyOfficialObservation(input,bytes,createOfficialObservationSigner().fingerprint));
  assert.throws(()=>verifyOfficialObservation({...input,effort:"low"},bytes,signer.fingerprint));
  for (const change of [
    (r:typeof record)=>{r.preview.proposal.task.implementationPlan[0]="[inspect] changed";},
    (r:typeof record)=>{r.preview.turnId="foreign";},
    (r:typeof record)=>{r.dispatch.version="0.180.0";},
    (r:typeof record)=>{r.account.binding="8".repeat(64);},
    (r:typeof record)=>{r.jobProof=fixture().jobProof;},
  ]) {
    const copy=JSON.parse(bytes.toString());
    change(copy.record);
    assert.throws(()=>verify(Buffer.from(JSON.stringify(copy))));
  }
});

test("no seal for an unsuccessful, nonempty or unrelated Job, or a missing dispatch",()=>{
  const wrong=fixture(), missing=fixture();
  wrong.exit=fixture().exit;
  missing.dispatch.digest="";
  for(const invalid of [fixture(1),fixture(0,1),wrong,missing])
    assert.throws(()=>createOfficialObservationSigner().seal(input,invalid));
});

test("offline verification runs without an account or Windows host",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"official-plan-"));
  try {
    const signer=createOfficialObservationSigner(), file=join(dir,"input.json"), result=join(dir,"observation.json");
    await writeFile(file,JSON.stringify(input));
    await writeFile(result,signer.seal(input,fixture()));
    const output=execFileSync(process.execPath,["--import","tsx","scripts/verify-official-plan.mjs",file,result,signer.fingerprint],
      {encoding:"utf8",env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}});
    assert.match(output,/diagnosticOnly: true/);
  } finally {await rm(dir,{force:true,recursive:true});}
});
