import type {DevelopmentPin} from "./developmentExecution.ts";
import type {Task3ExecutionAuthority} from "./task3ExecutionAuthority.ts";
import {inspectGitHandoff,type HandoffScope} from "./task3GitHandoff.ts";

export class HandoffNotPaused extends Error {
  constructor(readonly reason: "step-failed" | "still-running" | "not-paused") {
    super("Pause between completed steps first");
  }
}

// Build the complete offer from the original signed registration. Callers
// select a destination, never a base commit or a list of writable files.
export async function inspectRegisteredHandoff(
  authority:Pick<Task3ExecutionAuthority,"readRegistration"|"withRegisteredWorktreeRead">,
  request:Pick<HandoffScope,"repositoryId"|"epoch"|"target"> & {pin:DevelopmentPin}
){
  const {repositoryId,epoch,target,pin}=structuredClone(request);
  const registration=await authority.readRegistration(pin.draftId);
  if(registration.hash!==pin.approval || registration.config.configSha256!==pin.config)
    throw Error("Handoff approval or configuration changed");
  return authority.withRegisteredWorktreeRead(pin.draftId,async ({config,repository,source})=>{
    if(config.configSha256!==pin.config || source.baseSha!==config.assignment.baseSha)
      throw Error("Handoff base or configuration changed");
    const scope:HandoffScope={pin,repositoryId,epoch,target,baseSha:source.baseSha,
      allowedPaths:[...source.scope.allowedPaths]};
    const {checkpoint}=await inspectGitHandoff(scope,{repository,checkout:config.checkout});
    return {scope,checkpoint};
  });
}
