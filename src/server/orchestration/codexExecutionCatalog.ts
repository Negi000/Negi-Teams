// Trusted host projection of the raw model/list observation. Missing/empty or
// malformed reasoning metadata remains held, never "confirmed unsupported".
import type { CodexExecutionModelObservation, CodexModelCapability } from "../master/appServerClient.ts";
import { createParameterSchema, createTypedProviderCatalog, type TypedProviderCatalog } from "./providerExecutionContract.ts";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { TASK3_NATIVE_CODEC } from "./task3NativePolicy.ts";

export const TASK3_PLANNER_CODEC = Object.freeze({ adapterId: "codex-app-server", adapterVersion: "negi-codex-adapter.1", providerId: "openai" });
function modelEntries(models: readonly CodexModelCapability[], executionCapabilities: string[]) {
  return models.map(model => ({ model: model.model, inputModalities: model.inputModalities, executionCapabilities,
    // Optional describes omission on the wire. It does not claim a provider default.
    parameterSchema: createParameterSchema({ id: "codex-effort-" + canonicalTaskBindingHash({ choices: [...model.efforts].sort() }),
      version: 1, definitions: [{ name: "effort", kind: "enum", required: false, choices: model.efforts }] }) }));
}
export function codexExecutionCatalog(observation:CodexExecutionModelObservation|null,accountRef:string|null,observedAt:string){
  if(!observation||!accountRef||!observation.models.length)return null;
  return createTypedProviderCatalog({adapterId:"codex-app-server",adapterVersion:"negi-codex-adapter.1",providerId:"openai",
    accountRef,accountIdentity:"verified",observedAt,models:modelEntries(observation.models,
      ["interrupt","thread-inspection","thread-resume","workspace-write"])});
}

/** Project planning uses the subscription list for selection and confirms the
 * exact model again in the pinned read-only native process before start. */
export function residentTask3PlanningCatalog(models: readonly CodexModelCapability[], accountRef: string, observedAt: string, includeImages = false) {
  const textModels = models.filter(model => model.inputModalities.includes("text")).map(model => ({ ...model,
    inputModalities: includeImages && model.inputModalities.includes("image") ? ["text", "image"] : ["text"] }));
  return textModels.length ? createTypedProviderCatalog({ ...TASK3_PLANNER_CODEC,
    accountRef, accountIdentity: "verified", observedAt, models: modelEntries(textModels, ["interrupt", "thread-inspection", "thread-resume"]) }) : null;
}

/** Intersect the selected account's model list with the installed Task3 codec. */
export function nativeTask3ExecutionCatalog(models: readonly CodexModelCapability[], accountRef: string, observedAt: string) {
  const textModels = models.filter(model => model.inputModalities.includes("text")).map(model => ({ ...model, inputModalities: ["text"] }));
  return textModels.length ? createTypedProviderCatalog({ ...TASK3_NATIVE_CODEC, accountRef, accountIdentity: "verified", observedAt,
    models: modelEntries(textModels, ["read-only-tool-isolation", "workspace-write"]) }) : null;
}
/** Process-local observation, bound to one current host session and brain
 * generation. Failure/stop cannot turn an older account's cache into authority. */
export class LiveCodexExecutionCatalog {
  private current:{owner:object;generation:object;catalog:TypedProviderCatalog|null}|null=null;
  begin(owner:object){
    const generation={};this.current={owner,generation,catalog:null};
    return {observe:(observation:CodexExecutionModelObservation|null,accountRef:string|null,observedAt:string)=>{
      if(this.current?.owner!==owner||this.current.generation!==generation)return;
      this.current.catalog=null;
      try{this.current.catalog=codexExecutionCatalog(observation,accountRef,observedAt)}catch{ /* Retain no previous observation. */ }
    }};
  }
  invalidate(owner:object){if(this.current?.owner===owner)this.current=null;}
  read(owner:object|null,active:boolean):TypedProviderCatalog[]{
    return active&&owner!==null&&this.current?.owner===owner&&this.current.catalog?[structuredClone(this.current.catalog)]:[];
  }
}
