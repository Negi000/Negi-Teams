// Shared original signed settings interpretation. No filesystem, Git, provider,
// compiler, signing or publication operation is performed by this module.
// IO must return authenticated receipts and immutable bytes from one read scope.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { isReviewRequestId, type HumanReviewReceipt } from "./humanReviewProof.ts";
import { assertRetainedModelProfiles, emptyModelRegistry, parseModelRegistry, type ModelRegistry } from "./modelRegistry.ts";
import type { ProjectSettings, ProjectSetupPreview } from "./projectSetup.ts";
import type { ProjectConfiguration, ConfigurationPreview } from "./projectConfiguration.ts";
import { parseExecutionSettings, assertExecutionSettingsHistory, assertExecutionSettingsProjects,
  type ExecutionSettings } from "./executionSettings.ts";

const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
interface ProjectVersion { id:string;executionId:string;preview:ProjectSetupPreview }
export interface SignedSetupPublication { requestId:string;preview:ProjectSetupPreview }
export interface ConfigurationPublication { requestId:string;preview:ConfigurationPreview }
export interface SavedExecutionSettings {
  source: { requestId:string; configuration:{version:number;hash:string}; previewSha256:string; settingsHash:string };
  settings:ExecutionSettings;
}
export const configurationPreviewSha256 = hash;
export function executionSettingsChanges(settings:ExecutionSettings) {
  return {settingsHash:settings.hash,previousSettingsHash:settings.previousSettingsHash,runtime:"staged" as const,appliedToExecution:false as const};
}
export function validateExecutionSettingsPreview(preview:ConfigurationPreview,previous:ProjectConfiguration,
  previousSettings:ExecutionSettings|null,projectIds:string[]):ExecutionSettings|null{
  if(preview.change?.kind!=="prepare_execution_settings"){
    if(preview.executionSettingsChanges!==undefined)throw Error("Execution settings metadata without publication");return null;
  }
  if(Object.keys(preview).sort().join()!=="affected,change,configuration,executionSettingsChanges"||
    Object.keys(preview.change).sort().join()!=="kind,settings")throw Error("Execution settings publication fields invalid");
  const settings=parseExecutionSettings(preview.change.settings);
  if(!isDeepStrictEqual(settings,preview.change.settings)||!isDeepStrictEqual(preview.affected,[])||
    !isDeepStrictEqual(preview.executionSettingsChanges,executionSettingsChanges(settings))||
    !isDeepStrictEqual(preview.configuration,configurationRevision(previous.version+1,previous.hash,previous.projects,
      previous.schema==="negi-project-configuration/2"?previous.modelRegistry:undefined)))throw Error("Execution settings publication projection differs");
  assertExecutionSettingsHistory(previousSettings,settings);assertExecutionSettingsProjects(settings,projectIds,previous.projects.map(p=>p.id));return settings;
}
export interface ConfigurationHistoryReadIO {
  first():Promise<ProjectSetupPreview|null>;
  names():Promise<string[]>;
  publication(version:number):Promise<ConfigurationPublication>;
  proofNames():Promise<string[]>;
  readProof(id:string):Promise<HumanReviewReceipt|null>;
}
// Preserve V1 property order and bytes: old hashes and human proofs are frozen.
export function configurationRevision(version:number,previousHash:string,projects:ProjectVersion[],registry?:ModelRegistry):ProjectConfiguration{
  if(registry){const core={schema:"negi-project-configuration/2" as const,version,previousHash,projects,modelRegistry:parseModelRegistry(registry)};return {...core,hash:hash(core)}}
  const core={schema:"negi-project-configuration/1" as const,version,previousHash,projects};return {...core,hash:hash(core)};
}
export function configurationRegistry(configuration:ProjectConfiguration):ModelRegistry{
  return configuration.schema==="negi-project-configuration/2"?parseModelRegistry(configuration.modelRegistry):emptyModelRegistry();
}
export function rebuildConfiguration(configuration:ProjectConfiguration):ProjectConfiguration{
  if(configuration.schema!=="negi-project-configuration/1"&&configuration.schema!=="negi-project-configuration/2")throw Error("Configuration schema unsupported");
  if(configuration.schema==="negi-project-configuration/2"&&Object.keys(configuration).sort().join()!=="hash,modelRegistry,previousHash,projects,schema,version")throw Error("Configuration V2 fields invalid");
  return configurationRevision(configuration.version,configuration.previousHash,configuration.projects,
    configuration.schema==="negi-project-configuration/2"?configuration.modelRegistry:undefined);
}
export function configurationIdentity(p:ProjectSettings){return JSON.stringify([p.repository,p.vault,p.project]);}

export async function readSignedSetupPublication(publication:SignedSetupPublication,
  readProof:(id:string)=>Promise<HumanReviewReceipt|null>):Promise<SignedSetupPublication>{
    if(!publication||Object.keys(publication).sort().join()!=="preview,requestId"||!isReviewRequestId(publication.requestId))throw Error("Setup publication identity invalid");
    const {hash:expected,...core}=publication.preview??{},receipt=await readProof(publication.requestId);
    if(!receipt||core.schema!=="negi-project-setup/1"||! /^[0-9a-f]{64}$/.test(expected??"")||expected!==hash(core)||receipt.action!=="operation"||
      receipt.caseId!=="project-setup"||receipt.runId!==core.settings?.id||receipt.artifactSha256!==expected||
      receipt.verificationRef!==null||!isDeepStrictEqual(receipt.data,{domain:"project-setup",preview:JSON.stringify(publication.preview)}))throw Error("Signed setup configuration differs");
    return {requestId:publication.requestId.toLowerCase(),preview:publication.preview};

}

/** The live reader and relocated archive use the exact same history rules.
 * A partial publication remains held; this function cannot repair or create it. */
export async function readProjectConfigurationEvidence(io:ConfigurationHistoryReadIO,pendingRequestId?:string){
    const first=await io.first(),names=(await io.names()).sort();
    if(!first){if(names.length||(await io.proofNames()).length>1)throw Error("Configuration anchor missing");return {history:[],executionSettings:[]} as {history:ProjectConfiguration[];executionSettings:SavedExecutionSettings[]}}
    const pending=names.filter(n=>/^[0-9]{5}\.pending\.json$/.test(n));
    if(pending.length&&(!pendingRequestId||pending.length!==1))throw Error("Configuration publication requires reconciliation");
    const finals=names.filter(n=>/^[0-9]{5}\.json$/.test(n));
    if(finals.length+pending.length!==names.length||finals.length>63)throw Error("Configuration history limit or file identity invalid");
    const rows=[configurationRevision(1,first.hash,[{id:first.settings.id,executionId:first.settings.id,preview:first}])],published=new Set<string>();
    const executionSettings:SavedExecutionSettings[]=[];
    const versions = finals.map((name, index) => {
      const version = index + 2;
      if(name!==String(version).padStart(5,"0")+".json")throw Error("Configuration history has a gap or partial publication");
      return version;
    });
    // Bound the concurrent reads, then check the signed chain in version order.
    // Drain each batch before returning an error to the enclosing read scope.
    const batchSize = 4;
    for (let offset = 0; offset < versions.length; offset += batchSize) {
      const batch = await Promise.allSettled(versions.slice(offset, offset + batchSize).map(async version => {
        const saved = await io.publication(version);
        return { version, saved, receipt: await io.readProof(saved.requestId) };
      }));
      for (const result of batch) {
        if (result.status === "rejected") throw result.reason;
        const { version, saved, receipt } = result.value;
        const previous = rows.at(-1)!, c = saved.preview?.configuration;
        if(!c||c.version!==version||c.previousHash!==previous.hash||
          !Array.isArray(c.projects)||!c.projects.length||c.projects.length>20||
          !isDeepStrictEqual(c,rebuildConfiguration(c))||!isReviewRequestId(saved.requestId)||
          !receipt||receipt.action!=="operation"||receipt.caseId!=="project-configuration"||receipt.runId!==String(version)||
          receipt.artifactSha256!==c.hash||receipt.verificationRef!==null||
          !isDeepStrictEqual(receipt.data,{domain:"project-configuration",previewSha256:hash(saved.preview)}))throw Error("Signed configuration differs");
        if(saved.preview.change?.kind==="prepare_execution_settings"){
          if(Object.keys(saved).sort().join()!=="preview,requestId")throw Error("Execution settings publication fields invalid");
          const settings=validateExecutionSettingsPreview(saved.preview,previous,executionSettings.at(-1)?.settings??null,
            [...new Set(rows.flatMap(row=>row.projects.map(project=>project.id)))])!;
          executionSettings.push({source:{requestId:saved.requestId.toLowerCase(),configuration:{version,hash:c.hash},
            previewSha256:hash(saved.preview),settingsHash:settings.hash},settings});
        }else if(saved.preview.executionSettingsChanges!==undefined)throw Error("Execution settings metadata without publication");
        rows.push(c);
        published.add(saved.requestId.toLowerCase());
      }
    }
    const proofs=await io.proofNames();if(proofs.length>64)throw Error("Configuration approvals require reconciliation");
    if(pendingRequestId)published.add(pendingRequestId.toLowerCase());
    for(const name of proofs)if(name!=="server-signing-key"){
      if(!/^[0-9a-f-]{36}\.json$/.test(name)||!published.has(name.slice(0,-5)))throw Error("Signed configuration was not completely published; preserve and reconcile it");
    }
    const all=new Map<string,ProjectVersion>();let previousRegistry=emptyModelRegistry(),registryStarted=false;
    for(const c of rows){
      if(registryStarted&&c.schema!=="negi-project-configuration/2")throw Error("Model registry was removed from configuration history");
      // Each V2 row already matched the canonical rebuild above.
      const registry=c.schema==="negi-project-configuration/2"?c.modelRegistry:emptyModelRegistry();
      assertRetainedModelProfiles(previousRegistry,registry);previousRegistry=registry;
      registryStarted||=c.schema==="negi-project-configuration/2";
      if(new Set(c.projects.map(p=>p.id)).size!==c.projects.length||new Set(c.projects.map(p=>configurationIdentity(p.preview.settings))).size!==c.projects.length)
        throw Error("Project identity repeated");
      const planner=c.projects[0].preview.settings.astra;
      for(const p of c.projects){
        const {hash:expected,...core}=p.preview;
        if(p.id!==p.preview.settings.id||!/^[-a-zA-Z0-9._]{1,100}$/.test(p.executionId)||expected!==hash(core)||
          !isDeepStrictEqual(p.preview.settings.astra,planner)||p.preview.settings.executable!==c.projects[0].preview.settings.executable)throw Error("Project profile identity or shared planner differs");
        const prior=all.get(p.executionId);if(prior&&!isDeepStrictEqual(prior,p))throw Error("Execution version was rewritten");all.set(p.executionId,p);
      }
      for(const binding of registry.bindings){const scope=binding.scope;
        if(scope.kind==="resident")throw Error("Resident model binding requires registered CR-04 authority");
        if(scope.kind==="project"&&![...all.values()].some(p=>p.id===scope.projectId))throw Error("Model binding project identity missing");}
    }
    return {history:rows,executionSettings};

}
/** Preserve the original caller contract while sharing the authenticated read. */
export async function readProjectConfigurationHistory(io:ConfigurationHistoryReadIO,pendingRequestId?:string):Promise<ProjectConfiguration[]>{
  return (await readProjectConfigurationEvidence(io,pendingRequestId)).history;
}
