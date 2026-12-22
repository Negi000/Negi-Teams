import { test } from "node:test";
import assert from "node:assert/strict";
import { signedPlanJob } from "./helpers/signedPlanJob.ts";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { officialPlanPayload } from "../src/server/orchestration/officialTask3Plan.ts";
import { verifyOfficialDispatch, observationAccountBinding, createOfficialObservationSigner, verifyOfficialObservation } from "../src/server/orchestration/officialPlanEvidence.ts";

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

function reserve(signer:ReturnType<typeof createOfficialObservationSigner>,record:ReturnType<typeof fixture>) {
  return signer.reserve(input,{dispatch:record.dispatch,account:record.account,identity:record.exit.identity,threadId:record.preview.threadId});
}

test("one-use host signature binds the answer, turn and original signed Job proof",()=>{
  const signer=createOfficialObservationSigner(), record=fixture(), marker=reserve(signer,record), bytes=signer.seal(input,record);
  const verify=(b:Buffer)=>verifyOfficialObservation(input,b,signer.fingerprint,marker);
  assert.equal(verify(bytes).diagnosticOnly,true);
  assert.throws(()=>signer.seal(input,record));
  assert.throws(()=>verifyOfficialObservation(input,bytes,createOfficialObservationSigner().fingerprint,marker));
  assert.throws(()=>verifyOfficialObservation({...input,effort:"low"},bytes,signer.fingerprint,marker));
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
    assert.throws(()=>{
      const signer=createOfficialObservationSigner();
      reserve(signer,invalid);
      signer.seal(input,invalid);
    });
});

test("offline verification runs without an account or Windows host",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"official-plan-"));
  try {
    const signer=createOfficialObservationSigner(), file=join(dir,"input.json"), result=join(dir,"observation.json");
    await writeFile(file,JSON.stringify(input));
    const record=fixture(), marker=join(dir,"dispatch.json");
    await writeFile(marker,reserve(signer,record));
    await writeFile(join(dir,"dispatch-public-key.txt"),signer.publicKey);
    const pending=execFileSync(process.execPath,["--import","tsx","scripts/verify-official-plan.mjs","--dispatch-only",file,dir,signer.fingerprint],
      {encoding:"utf8",env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}});
    assert.match(pending,/needs-reconciliation/);
    assert.doesNotMatch(pending,/threadId|account|turnId/);
    await writeFile(result,signer.seal(input,record),{flag:"wx"});
    const output=execFileSync(process.execPath,["--import","tsx","scripts/verify-official-plan.mjs",file,result,signer.fingerprint,marker],
      {encoding:"utf8",env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}});
    assert.match(output,/diagnosticOnly: true/);
    assert.match(output,/dispatchVerified: true/);
  } finally {await rm(dir,{force:true,recursive:true});}
});

test("dispatch is single-use and cannot be removed, changed or replaced",()=>{
  const record=fixture(), signer=createOfficialObservationSigner();
  assert.throws(()=>createOfficialObservationSigner().seal(input,record));
  const marker=reserve(signer,record);
  assert.throws(()=>reserve(signer,record));
  const bytes=signer.seal(input,record);
  assert.throws(()=>verifyOfficialObservation(input,bytes,signer.fingerprint));
  const wrong=reserve(createOfficialObservationSigner(),record);
  assert.throws(()=>verifyOfficialObservation(input,bytes,signer.fingerprint,wrong));
  const altered=JSON.parse(marker.toString());
  altered.signature=Buffer.alloc(64).toString("base64");
  assert.throws(()=>verifyOfficialObservation(input,bytes,signer.fingerprint,Buffer.from(JSON.stringify(altered))));
});

test("even a valid exit proof cannot replace the Job selected before dispatch",()=>{
  const record=fixture();
  for (const alternate of [fixture(),{...record,preview:{...record.preview,threadId:"other"}},
    {...record,account:{...record.account,enrollmentExitSha256:"f".repeat(64)}},
    {...record,dispatch:{...record.dispatch,version:"0.180.0"}}]) {
    const signer=createOfficialObservationSigner();
    reserve(signer,record);
    assert.throws(()=>signer.seal(input,alternate));
    assert.throws(()=>signer.seal(input,record));
  }
});

test("a reservation alone never proves a send or completion",()=>{
  const signer=createOfficialObservationSigner(), record=fixture(), marker=reserve(signer,record);
  const other=createOfficialObservationSigner();
  const inspect=(bytes:Buffer)=>verifyOfficialDispatch(input,bytes,signer.fingerprint,signer.publicKey);
  assert.deepEqual(inspect(marker),{state:"needs-reconciliation",diagnosticOnly:true,dispatchVerified:true,digest:record.dispatch.digest});
  assert.throws(()=>verifyOfficialDispatch(input,marker,other.fingerprint,signer.publicKey));
  assert.throws(()=>verifyOfficialDispatch(input,marker,signer.fingerprint,other.publicKey));
  assert.throws(()=>verifyOfficialDispatch({...input,effort:"low"},marker,signer.fingerprint,signer.publicKey));
  assert.throws(()=>inspect(Buffer.from(marker.toString().replace('"threadId":"thread"','"threadId":"other"'))));
  assert.throws(()=>inspect(Buffer.concat([marker,Buffer.from(" ")])));
  assert.throws(()=>inspect(Buffer.alloc(16385)));
  assert.throws(()=>verifyOfficialObservation(input,marker,signer.fingerprint,marker));
});
