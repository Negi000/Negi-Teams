// Trusted host only. The caller supplies a new private directory and fixed local
// checks. A successful review does not accept, apply or publish either task.
import {mkdir,readFile,realpath,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {combineGitHandoffs,inspectGitHandoff,restoreGitHandoff,type HandoffPart} from "./task3GitHandoff.ts";
import {localChecks,verificationPolicy} from "./task3TransferVerification.ts";
import {verifyConfiguredCheckout} from "./checkoutVerification.ts";
import type {VerificationCommand} from "./vaultRunConfig.ts";

export async function reviewParallelResults(repository:string,root:string,parts:readonly HandoffPart[],
    fixed:{required:string[];commands:VerificationCommand[]}){
  const commands=localChecks.parse(fixed.commands),requiredVerification=[...fixed.required];
  const policy=verificationPolicy(requiredVerification,commands);
  const {scope,checkpoint,packet,sources,runId,paths}=await combineGitHandoffs(repository,parts);
  await mkdir(root,{mode:0o700});
  if(await realpath(root)!==root)throw Error("Expected canonical integration directory");
  const checkout=join(root,"tree"),hooksRoot=join(root,"hooks");
  await mkdir(hooksRoot);
  await restoreGitHandoff(scope,{repository,checkout,hooksRoot},checkpoint,packet);
  const result=await verifyConfiguredCheckout({runId,checkout,outputDir:root,baseSha:scope.baseSha,
    allowedPaths:paths,requiredVerification,commands});
  const current=await inspectGitHandoff(scope,{repository,checkout});
  const bytes=await readFile(join(root,"verification.json"));
  const digest=createHash("sha256").update(bytes).digest("hex");
  if(current.checkpoint!==checkpoint || !result.evidenceRef.endsWith("#sha256="+digest) ||
     JSON.stringify(JSON.parse(bytes.toString("utf8")).changedPaths.sort())!==JSON.stringify(paths))
    throw Error("Integrated tree or verification changed");
  const record={sources,baseSha:scope.baseSha,checkpoint,paths,policy,digest,outcome:result.outcome,humanAcceptance:null};
  await writeFile(join(root,"integration.json"),JSON.stringify(record)+"\n",{flag:"wx",mode:0o600});
  return record;
}
