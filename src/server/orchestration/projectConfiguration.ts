// Human-confirmed settings revisions. Old execution profiles are never rewritten;
// saving a revision holds new intents until a verified server restart.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readFile, readdir, unlink } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HumanReviewProofStore, isReviewRequestId } from "./humanReviewProof.ts";
import { LocalProjectSetup, type ProjectSettings, type ProjectSetupPreview } from "./projectSetup.ts";
import { preflightWriters, recoverWriter, type WriterOperation } from "./writerRecovery.ts";
import { assertModelRegistryHistory, registerExecutionProfile,
  setRoleBinding, type ModelRegistry, type ProviderCatalog, type RoleBinding } from "./modelRegistry.ts";
import { resolveTaskRolePin } from "./taskModelBinding.ts";
import { selectProjectModel, type ProjectModelSelection } from "./projectModelSettings.ts";
import { withConfigurationAdmission } from "./configurationAdmission.ts";
import { parseExecutionSettings, assertExecutionSettingsPublication, assertExecutionSettingsProjects,
  resolveExecutionSettings, type ExecutionSettings } from "./executionSettings.ts";
import { assertExecutionContractDataBudget, type TypedProviderCatalog } from "./providerExecutionContract.ts";
import { createSourcedExecutionAssignment, parseExecutionSettingsSource,
  type SourcedAssignmentInput, type TaskExecutionOverride } from "./sourcedExecutionAssignment.ts";
import { configurationRevision as revision, configurationRegistry as registryOf, rebuildConfiguration as rebuilt,
  configurationIdentity as identity, readProjectConfigurationEvidence, configurationPreviewSha256,
  executionSettingsChanges, validateExecutionSettingsPreview, type SavedExecutionSettings } from "./savedProjectConfigurationEvidence.ts";

const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
export class ProjectHoldError extends Error {}
export type ConfigurationChange={kind:"hold_dirty";scope:"active"}|{kind:"upsert";settings:ProjectSettings}|{kind:"archive";id:string}|{kind:"restore";version:number}|
  {kind:"register_profile";profile:unknown}|{kind:"set_role_binding";binding:unknown}|{kind:"select_model";selection:ProjectModelSelection}|
  {kind:"prepare_execution_settings";settings:ExecutionSettings};
interface ProjectVersion { id:string; executionId:string; preview:ProjectSetupPreview }
interface ConfigurationBase { version:number;previousHash:string;projects:ProjectVersion[];hash:string }
export type ProjectConfiguration = ConfigurationBase & ({schema:"negi-project-configuration/1"}|
  {schema:"negi-project-configuration/2";modelRegistry:ModelRegistry});
export interface ConfigurationPreview { configuration:ProjectConfiguration; change:ConfigurationChange; affected:string[];
  /** CR-02 stores choices only. Task/resident dispatch adopts them in CR-03/04. */
  modelChanges?: {registered:string[];bindings:boolean;appliedToExecution:false};
  executionSettingsChanges?:ReturnType<typeof executionSettingsChanges> }
interface Publication { requestId:string; preview:ConfigurationPreview }
async function json<T>(path:string):Promise<T>{
  const f=await lstat(path);if(!f.isFile()||f.isSymbolicLink()||f.size>500_000)throw Error("Configuration record invalid");
  const bytes=await readFile(path);if(bytes.length>500_000)throw Error("Configuration record grew");return JSON.parse(bytes.toString("utf8"));
}
export class ConfigurationPendingError extends Error {
  constructor(){super("設定を保存済みです。プロジェクト設定で版を確認し、サーバーを再起動してください。新しい作業は開始していません。");this.name="ConfigurationPendingError";}
}
export type ConfigurationAdmission=<T>(operation:()=>Promise<T>)=>Promise<T>;
interface VaultWriter { requestId:string;hash:string;complete?:boolean }
// A scheduler replay or a read-only worktree inspection may repeat historical
// lookups. Only those lookups inside the observed callbacks share a snapshot.
// Each pass closes with a fresh authenticated read, before any decision escapes.
type HistoryEvidence = Awaited<ReturnType<typeof readProjectConfigurationEvidence>>;
type HistoryBatch = {active:boolean; snapshots:Map<LocalProjectConfiguration,Promise<HistoryEvidence>>};
const replayHistory = new AsyncLocalStorage<HistoryBatch>();
export type RegistrationReader = <T>(read:()=>Promise<T>)=>Promise<T>;
export async function withRegistrationHistory<T>(operation:(observe:RegistrationReader)=>Promise<T>):Promise<T>{
  const batch:HistoryBatch={active:true,snapshots:new Map()};
  try {
    return await operation(read=>{
      if(!batch.active || replayHistory.getStore())throw Error("Registration observation expired or nested");
      return replayHistory.run(batch,read);
    });
  } finally {
    batch.active=false;
    await Promise.allSettled(batch.snapshots.values());
    for(const [configuration,snapshot] of batch.snapshots){
      if(!isDeepStrictEqual(await snapshot,await configuration.executionSettingsSnapshot()))
        throw Error("Signed configuration changed during scheduler replay");
    }
  }
}

export class LocalProjectConfiguration {
  private constructor(readonly setup:LocalProjectSetup,private readonly proofs:HumanReviewProofStore,private readonly root:string){}
  static async open(setup:LocalProjectSetup){
    const root=join(setup.root,"configuration-revisions");await mkdir(root,{recursive:true});
    if((await lstat(root)).isSymbolicLink())throw Error("Configuration history cannot be a link");
    return new LocalProjectConfiguration(setup,await HumanReviewProofStore.open(join(setup.root,"configuration-approvals")),root);
  }
  /** Inspect original or archived revisions; never mkdir or generate a key. */
  static async openExisting(setup:LocalProjectSetup){
    const root=join(setup.root,"configuration-revisions"),info=await lstat(root);
    if(!info.isDirectory()||info.isSymbolicLink())throw Error("Configuration history cannot be linked or missing");
    return new LocalProjectConfiguration(setup,await HumanReviewProofStore.openExisting(join(setup.root,"configuration-approvals")),root);
  }
  private path(version:number){return join(this.root,String(version).padStart(5,"0")+".json");}
  private pendingPath(version:number){return join(this.root,String(version).padStart(5,"0")+".pending.json");}
  async history():Promise<ProjectConfiguration[]>{return this.readHistory();}
  async saveSetup(settings:unknown,expectedHash:string,requestId:string){
    if(!isReviewRequestId(requestId)||! /^[0-9a-f]{64}$/.test(expectedHash))throw Error("Setup writer identity invalid");
    return this.locked(async()=>{await this.history();return this.setup.save(settings,expectedHash,requestId)},
      {domain:"project-setup",requestId:requestId.toLowerCase(),hash:expectedHash});
  }
  async completeSetup(requestId:string,expectedHash:string){
    await this.setup.authorizeCompletion(requestId,expectedHash);
    const rows=await this.history(),operation:WriterOperation={domain:"project-setup",requestId:requestId.toLowerCase(),hash:expectedHash};
    const [shared]=await preflightWriters([{root:this.setup.root,kind:"configuration"},{root:this.setup.root,kind:"setup"}],operation);
    // A leftover initial shared writer cannot coexist with later revisions.
    if(shared.state!=="absent"&&rows.length>1)throw Error("Initial writer and later settings history require reconciliation");
    await this.releaseDeadWriter(operation);
    return this.locked(async()=>{
      await this.history();return this.setup.complete(requestId,expectedHash);
    },operation);
  }
  /** Trusted file creation shares the writer and every historical source root. */
  async withStableHistory<T>(operation:(history:ProjectConfiguration[])=>Promise<T>,writer?:VaultWriter):Promise<T>{
    if(writer&&(!isReviewRequestId(writer.requestId)||! /^[0-9a-f]{64}$/.test(writer.hash)))throw Error("Vault writer identity invalid");
    if(writer?.complete){
      // Explicit completion requires a signed Vault request and intact settings
      // history before releasing a known dead shared writer. Partial/live/unknown
      // ownership is retained by releaseDeadWriter; reads never repair it.
      await this.setup.vaults.authorizeCompletion(writer.requestId,writer.hash);
      await this.setup.assertIdle();
      await this.history();
      const operation:WriterOperation={domain:"vault-initialization",requestId:writer.requestId.toLowerCase(),hash:writer.hash};
      await preflightWriters([{root:this.setup.root,kind:"configuration"},{root:this.setup.vaults.root,kind:"vault"},{root:this.setup.root,kind:"setup"}],operation);
      await this.releaseDeadWriter(operation);
    }
    return this.locked(async()=>operation(await this.history()),writer?{domain:"vault-initialization",requestId:writer.requestId,hash:writer.hash}:undefined);
  }
  private async readEvidence(pendingRequestId?:string){
    return readProjectConfigurationEvidence({first:()=>this.setup.current(),names:()=>readdir(this.root),
      publication:version=>json<Publication>(this.path(version)),proofNames:()=>readdir(this.proofs.root),
      readProof:id=>this.proofs.read(id)},pendingRequestId);
  }
  private async readHistory(pendingRequestId?:string):Promise<ProjectConfiguration[]>{return (await this.readEvidence(pendingRequestId)).history;}
  async executionSettingsHistory():Promise<SavedExecutionSettings[]>{return (await this.readEvidence()).executionSettings;}
  /** Return project revisions and execution settings from the same signed history read. */
  async executionSettingsSnapshot(){return this.readEvidence();}
  private async historicalEvidence(){
    const batch=replayHistory.getStore();
    if(!batch)return this.readEvidence();
    if(!batch.active)throw Error("Registration observation expired");
    let snapshot=batch.snapshots.get(this);
    if(!snapshot){
      snapshot=this.readEvidence();
      batch.snapshots.set(this,snapshot);
    }
    const evidence=await snapshot;
    if(!batch.active)throw Error("Registration observation expired");
    return evidence;
  }
  async historicalProjectRevision(configuration:Pick<ProjectConfiguration,"version"|"hash">){
    const {history}=await this.historicalEvidence();
    return structuredClone(history.find(row=>row.version===configuration.version && row.hash===configuration.hash));
  }
  /** The signed project revision and settings source must come from one authenticated history read. */
  async readHistoricalExecutionSources(configuration: Pick<ProjectConfiguration, "hash" | "version">,
    source: SavedExecutionSettings["source"]) {
    const evidence = await this.historicalEvidence();
    return structuredClone({
      revision: evidence.history.find(row => row.hash === configuration.hash && row.version === configuration.version),
      saved: evidence.executionSettings.find(row => isDeepStrictEqual(row.source, source)),
    });
  }
  async executionSettingsView(){
    const evidence=await this.readEvidence();
    return {configurationHash:evidence.history.at(-1)?.hash??null,current:evidence.executionSettings.at(-1)??null,
      history:evidence.executionSettings.map(saved=>saved.source),runtime:"staged" as const,appliedToExecution:false as const};
  }
  async current(){return (await this.history()).at(-1)??null;}
  async writerHeld(){
    try{await lstat(join(this.setup.root,"configuration-writer.lock"));return true}
    catch(e){if((e as NodeJS.ErrnoException).code==="ENOENT")return false;throw e}
  }
  async preview(raw:unknown,expectedCurrentHash:string,catalogs:readonly ProviderCatalog[]=[],executionCatalogs:readonly TypedProviderCatalog[]=[]):Promise<ConfigurationPreview>{
    const evidence=await this.readEvidence(),rows=evidence.history,current=rows.at(-1);
    if(!current||current.hash!==expectedCurrentHash||current.version>=64)throw Error("Configuration changed or history is full");
    const input=raw as Record<string,unknown>;if(!input||Array.isArray(input)||Object.keys(input).length!==2)throw Error("Configuration change invalid");
    if(input.kind==="prepare_execution_settings"&&"settings" in input){
      const settings=parseExecutionSettings(input.settings);
      assertExecutionSettingsPublication(evidence.executionSettings.at(-1)?.settings??null,settings,executionCatalogs);
      assertExecutionSettingsProjects(settings,[...new Set(rows.flatMap(row=>row.projects.map(p=>p.id)))],current.projects.map(p=>p.id));
      const preview:ConfigurationPreview={configuration:revision(current.version+1,current.hash,current.projects,
        current.schema==="negi-project-configuration/2"?current.modelRegistry:undefined),change:{kind:"prepare_execution_settings",settings},
        affected:[],executionSettingsChanges:executionSettingsChanges(settings)};
      if(Buffer.byteLength(JSON.stringify({requestId:randomUUID(),preview})+"\n","utf8")>500_000)throw Error("Configuration publication exceeds byte bound");
      return preview;
    }
    if(input.kind==="register_profile"&&"profile" in input||input.kind==="set_role_binding"&&"binding" in input||input.kind==="select_model"&&"selection" in input){
      const previous=registryOf(current),registry=input.kind==="register_profile"?registerExecutionProfile(previous,input.profile,catalogs):
        input.kind==="select_model"?selectProjectModel(previous,input.selection,catalogs,current.projects.map(p=>p.id)).registry:
        setRoleBinding(previous,input.binding,current.projects.map(p=>p.id));
      assertModelRegistryHistory(previous,registry);
      if(isDeepStrictEqual(previous,registry))throw Error("Configuration has no changes");
      const change:ConfigurationChange=input.kind==="select_model"?{kind:"select_model",selection:structuredClone(input.selection) as ProjectModelSelection}:
        input.kind==="register_profile"?{kind:"register_profile",profile:structuredClone(input.profile)}:
        {kind:"set_role_binding",binding:structuredClone(input.binding)};
      return {configuration:revision(current.version+1,current.hash,current.projects,registry),change,affected:[],
        modelChanges:{registered:registry.profiles.filter(p=>!previous.profiles.some(old=>old.id===p.id&&old.version===p.version)).map(p=>`${p.id}@${p.version}`),
          bindings:input.kind!=="register_profile",appliedToExecution:false}};
    }
    let settings:ProjectSettings[],change:ConfigurationChange;
    if(input.kind==="upsert"&&"settings" in input){
      const p=await this.setup.preview(input.settings),s=p.settings;
      const prior=rows.flatMap(r=>r.projects).find(p=>p.id===s.id);
      if(prior&&identity(prior.preview.settings)!==identity(s))throw Error("Project location is immutable; add a separate project");
      if(rows.flatMap(r=>r.projects).some(p=>p.id!==s.id&&identity(p.preview.settings)===identity(s)))throw Error("Project namespace is reserved by its original identity");
      // One resident Astra plans for every project. The preview names all affected projects.
      settings=current.projects.filter(p=>p.id!==s.id).map(p=>({...p.preview.settings,astra:s.astra,executable:s.executable}));settings.push(s);
      change={kind:"upsert",settings:s};
    }else if(input.kind==="hold_dirty"&&input.scope==="active"){
      // Repeat the scan inside save's writer lock. The approved configuration
      // hash binds the exact remaining projects, including their execution IDs.
      settings=[];
      for(const project of current.projects){
        const s=project.preview.settings;
        if(!await this.setup.hasLocalChanges(s.repository))settings.push(s);
      }
      if(!settings.length)throw new ProjectHoldError("全案件に未コミットの変更があります。少なくとも1件の作業を保全し、変更を整理してから確認してください。");
      if(settings.length===current.projects.length)throw new ProjectHoldError("現在、未コミットの変更はありません。設定を変えずにTeamsを再起動して状態を確認してください。");
      change={kind:"hold_dirty",scope:"active"};
    }else if(input.kind==="archive"&&typeof input.id==="string"){
      if(!current.projects.some(p=>p.id===input.id))throw Error("Project missing");
      settings=current.projects.filter(p=>p.id!==input.id).map(p=>p.preview.settings);change={kind:"archive",id:input.id};
    }else if(input.kind==="restore"&&Number.isSafeInteger(input.version)){
      const old=rows.find(r=>r.version===input.version);if(!old)throw Error("Configuration version missing");
      settings=old.projects.map(p=>p.preview.settings);change={kind:"restore",version:Number(input.version)};
    }else throw Error("Configuration operation invalid");
    if(!settings.length||settings.length>20||new Set(settings.map(identity)).size!==settings.length||new Set(settings.map(p=>p.id.toLowerCase())).size!==settings.length)throw Error("Keep one to twenty distinct projects");
    const overlaps=(a:string,b:string)=>{const r=relative(process.platform==="win32"?a.toLowerCase():a,process.platform==="win32"?b.toLowerCase():b);return !r||(!r.startsWith("..")&&!isAbsolute(r));};
    for(const a of settings)for(const b of settings)if(overlaps(a.repository,b.vault)||overlaps(b.vault,a.repository))throw Error("Project code and specification roots overlap");
    settings.sort((a,b)=>a.id.localeCompare(b.id));const projects:ProjectVersion[]=[],affected:string[]=[];
    for(const s of settings){
      const old=current.projects.find(p=>p.id===s.id);
      if(old&&isDeepStrictEqual(old.preview.settings,s)){projects.push(old);continue}
      const preview=await this.setup.preview(s),executionId="cfg-"+String(current.version+1)+"-"+hash([s.id,preview.hash]).slice(0,24);
      projects.push({id:s.id,executionId,preview});affected.push(s.id);
    }
    for(const old of current.projects)if(!projects.some(p=>p.id===old.id))affected.push(old.id);
    if(!affected.length)throw Error("Configuration has no changes");
    return {configuration:revision(current.version+1,current.hash,projects,current.schema==="negi-project-configuration/2"?current.modelRegistry:undefined),change,affected:affected.sort()};
  }
  private async locked<T>(operation:()=>Promise<T>,writer?:WriterOperation):Promise<T>{
    const path=join(this.setup.root,"configuration-writer.lock"),lock=await open(path,"wx",0o600);
    try{
      if(writer?.domain!=="project-setup")await this.setup.assertIdle();
      await lock.writeFile(JSON.stringify({schema:"negi-configuration-writer/1",pid:process.pid,owner:randomUUID(),createdAt:new Date().toISOString(),
        ...(writer?{operation:{domain:writer.domain,requestId:writer.requestId.toLowerCase(),hash:writer.hash}}:{})})+"\n");await lock.sync();
      return await operation();
    }finally{await lock.close();await unlink(path)}
  }
  async save(change:unknown,expectedCurrentHash:string,expectedHash:string,requestId:string,catalogs:readonly ProviderCatalog[]=[],
    beforePublish?:(preview:ConfigurationPreview)=>Promise<void>,executionApproval?:{previewSha256:string;settingsHash:string;catalogs:readonly TypedProviderCatalog[]}){
    if(!isReviewRequestId(requestId)||! /^[0-9a-f]{64}$/.test(expectedHash))throw Error("Configuration approval identity invalid");
    requestId=requestId.toLowerCase();
    const typed=(change as Record<string,unknown>)?.kind==="prepare_execution_settings";
    if(typed!==!!executionApproval||executionApproval&&(!/^[0-9a-f]{64}$/.test(executionApproval.previewSha256)||
      !/^[0-9a-f]{64}$/.test(executionApproval.settingsHash)))throw Error("Execution settings preview approval required");
    const normalized=typed?{kind:"prepare_execution_settings",settings:parseExecutionSettings((change as Record<string,unknown>).settings)}:change;
    return this.locked(async()=>{
      const history=await this.history();
      for(const c of history.slice(1)){
        const saved=await json<Publication>(this.path(c.version));
        if(saved.requestId===requestId){if(c.hash!==expectedHash||c.previousHash!==expectedCurrentHash||!isDeepStrictEqual(saved.preview.change,normalized)||
          executionApproval&&(configurationPreviewSha256(saved.preview)!==executionApproval.previewSha256||
            saved.preview.executionSettingsChanges?.settingsHash!==executionApproval.settingsHash))throw Error("Request reused");return saved.preview}
      }
      if(await this.proofs.read(requestId))throw Error("Signed configuration publication requires reconciliation");
      const preview=await this.preview(normalized,expectedCurrentHash,catalogs,executionApproval?.catalogs);
      if(preview.configuration.hash!==expectedHash)throw Error("Project settings or references changed before approval");
      if(executionApproval&&(configurationPreviewSha256(preview)!==executionApproval.previewSha256||
        preview.executionSettingsChanges?.settingsHash!==executionApproval.settingsHash))throw Error("Execution settings preview changed before approval");
      await beforePublish?.(preview);
      const bytes=JSON.stringify({requestId,preview})+"\n";
      if(Buffer.byteLength(bytes,"utf8")>500_000)throw Error("Configuration publication exceeds byte bound");
      // Preserve complete bytes before authorization/publication. A crash retains a
      // pending record; only an exact signed one can be completed by the human.
      const pending=this.pendingPath(preview.configuration.version),file=await open(pending,"wx",0o600);
      try{await file.writeFile(bytes);await file.sync()}finally{await file.close()}
      await this.proofs.create({id:requestId,action:"operation",caseId:"project-configuration",runId:String(preview.configuration.version),
        artifactSha256:expectedHash,verificationRef:null,data:{domain:"project-configuration",previewSha256:hash(preview)}});
      await link(pending,this.path(preview.configuration.version));await this.syncDirectory();
      await unlink(pending);await this.syncDirectory();
      return preview;
    },{domain:"project-configuration",requestId,hash:expectedHash});
  }
  private async syncDirectory(){
    // Windows does not expose directory fsync through Node. Missing final entries
    // are still detected by their independent signed approval; never roll back.
    if(process.platform==="win32")return;
    const directory=await open(this.root,"r");try{await directory.sync()}finally{await directory.close()}
  }
  async recovery(){
    const names=(await readdir(this.root)).filter(n=>/^[0-9]{5}\.pending\.json$/.test(n));if(!names.length)return null;
    if(names.length!==1)throw Error("Multiple partial configuration publications");
    const saved=await json<Publication>(join(this.root,names[0])),evidence=await this.readEvidence(saved.requestId),rows=evidence.history,c=saved.preview.configuration;
    const last=rows.at(-1)!,published=c.version===last.version,previous=published?rows.at(-2):last,receipt=await this.proofs.read(saved.requestId);
    if(!previous||names[0]!==String(c.version).padStart(5,"0")+".pending.json"||c.version!==previous.version+1||c.previousHash!==previous.hash||
      !isDeepStrictEqual(c,rebuilt(c))||!receipt||receipt.action!=="operation"||receipt.caseId!=="project-configuration"||
      receipt.runId!==String(c.version)||receipt.artifactSha256!==c.hash||receipt.verificationRef!==null||
      !isDeepStrictEqual(receipt.data,{domain:"project-configuration",previewSha256:hash(saved.preview)})||
      (published&&!isDeepStrictEqual(await json(this.path(c.version)),saved)))throw Error("Partial configuration cannot be safely completed");
    validateExecutionSettingsPreview(saved.preview,previous,evidence.executionSettings.filter(row=>row.source.configuration.version<c.version).at(-1)?.settings??null,
      [...new Set(rows.filter(row=>row.version<c.version).flatMap(row=>row.projects.map(p=>p.id)))]);
    return {requestId:saved.requestId,preview:saved.preview,published};
  }
  /** Signed latest final also authorizes cleanup after pending unlink completed. */
  async recoveryCandidate(){
    const pending=await this.recovery();if(pending)return pending;
    const current=await this.current();if(!current||current.version<2)return null;
    const saved=await json<Publication>(this.path(current.version));
    return {...saved,published:true};
  }
  async recover(requestId:string,expectedHash:string){
    if(!isReviewRequestId(requestId)||! /^[0-9a-f]{64}$/.test(expectedHash))throw Error("Recovery target invalid");
    // This explicit human action may release only the exact dead writer for an
    // already signed pending publication. Never guess, steal a live lock or kill.
    const candidate=await this.recovery();
    if(candidate&&(candidate.requestId!==requestId.toLowerCase()||candidate.preview.configuration.hash!==expectedHash))throw Error("Recovery target differs");
    if(!candidate){
      // Publication may have finished before the owner's final writer cleanup.
      // Verify the signed latest final as strictly as a pending publication.
      const current=await this.current();
      if(!current||current.version<2||current.hash!==expectedHash||
        (await json<Publication>(this.path(current.version))).requestId!==requestId.toLowerCase())throw Error("Recovery already changed");
    }
    const writer:WriterOperation={domain:"project-configuration",requestId:requestId.toLowerCase(),hash:expectedHash};
    await this.setup.assertIdle();
    await preflightWriters([{root:this.setup.root,kind:"configuration"},{root:this.setup.root,kind:"setup"}],writer);
    await this.releaseDeadWriter(writer);
    return this.locked(async()=>{
      const pending=await this.recovery();if(!pending){const c=await this.current();if(!c||c.hash!==expectedHash||
        (await json<Publication>(this.path(c.version))).requestId!==requestId.toLowerCase())throw Error("Recovery already changed");return c;}
      const c=pending.preview.configuration;if(pending.requestId!==requestId.toLowerCase()||c.hash!==expectedHash)throw Error("Recovery target differs");
      if(!pending.published){await link(this.pendingPath(c.version),this.path(c.version));await this.syncDirectory();}
      await unlink(this.pendingPath(c.version));await this.syncDirectory();return (await this.current())!;
    },writer);
  }
  private async releaseDeadWriter(writer:WriterOperation){return recoverWriter(this.setup.root,"configuration",writer);}
  /** Shares the settings writer with every new durable intent; existing work and stop/read stay available. */
  async admit<T>(bootHash:string,operation:()=>Promise<T>):Promise<T>{
    return this.admitWithHistory(bootHash,()=>operation());
  }
  /** One authenticated history read within the existing settings lease. */
  async admitWithHistory<T>(configurationHash:string,operation:(current:ProjectConfiguration,history:ProjectConfiguration[])=>Promise<T>):Promise<T>{
    return this.admitWithEvidence(configurationHash,evidence=>operation(evidence.history.at(-1)!,evidence.history));
  }
  private async admitWithEvidence<T>(configurationHash:string,operation:(evidence:Awaited<ReturnType<LocalProjectConfiguration["readEvidence"]>>)=>Promise<T>):Promise<T>{
    const admitted=async()=>{
      if(await this.setup.writerHeld())throw new ConfigurationPendingError();
      const evidence=await this.readEvidence(),current=evidence.history.at(-1);
      if(!current||current.hash!==configurationHash)throw new ConfigurationPendingError();
      return operation(evidence);
    };
    if(process.platform==="win32")return withConfigurationAdmission(this.setup.root,configurationHash,async()=>{
      await this.setup.assertNoPendingSetupApproval();return admitted();
    },{requireIdleSetup:true});
    return this.locked(admitted);
  }
  /** Read an authenticated staged source under the existing lease. This is not
   * a Task3 approval/adoption and must not be passed off as an active binding. */
  async resolveSavedExecutionSettings(input:{configurationHash:string;projectId:string;source:SavedExecutionSettings["source"]}){
    assertExecutionContractDataBudget(input);
    const request=structuredClone(input);
    return this.withSavedExecutionSettings(request,async saved=>
      ({source:saved.source,...resolveExecutionSettings(saved.settings,request.projectId),appliedToExecution:false as const}));
  }
  /** Trusted Task3 authoring may use the full source inside the same lease. The
   * callback must independently authenticate planner/compiler/human evidence. */
  async withSavedExecutionSettings<T>(input:{configurationHash:string;projectId:string;source:SavedExecutionSettings["source"]},
    operation:(saved:SavedExecutionSettings,current:ProjectConfiguration)=>Promise<T>):Promise<T>{
    assertExecutionContractDataBudget(input);
    const request=structuredClone(input);
    if(!request||Object.keys(request).sort().join()!=="configurationHash,projectId,source"||! /^[0-9a-f]{64}$/.test(request.configurationHash)||
      typeof request.projectId!=="string")throw Error("Execution settings source request invalid");
    request.source=parseExecutionSettingsSource(request.source);
    return this.admitWithEvidence(request.configurationHash,async evidence=>{
      if(!evidence.history.at(-1)!.projects.some(p=>p.id===request.projectId))throw Error("Execution settings project is not active");
      const saved=evidence.executionSettings.find(row=>isDeepStrictEqual(row.source,request.source));
      if(!saved)throw Error("Execution settings signed source differs");
      return operation(structuredClone(saved),structuredClone(evidence.history.at(-1)!));
    });
  }
  async prepareSavedExecutionAssignment(input:{configurationHash:string;source:SavedExecutionSettings["source"];
    assignment:Omit<SourcedAssignmentInput,"configuration">;taskOverrides?:TaskExecutionOverride[]}){
    assertExecutionContractDataBudget(input);
    const request=structuredClone(input);
    if(Object.keys(request).some(key=>!["configurationHash","source","assignment","taskOverrides"].includes(key)))
      throw Error("Execution assignment preparation fields invalid");
    return this.withSavedExecutionSettings({configurationHash:request.configurationHash,projectId:request.assignment.projectId,source:request.source},
      async(saved,current)=>({assignment:createSourcedExecutionAssignment({...request.assignment,configuration:{version:current.version,hash:current.hash}},saved,request.taskOverrides),
        state:"prepared" as const,appliedToExecution:false as const}));
  }
  /** Resolve new Task choices from authenticated settings under the same writer.
   * Catalogs are server observations, never browser/model-supplied authority.
   * A saved pin is subsequently replayed, not resolved against current defaults. */
  async resolveTaskModelSettings(input:{configurationHash:string;projectId:string;
    overrides?:Partial<Record<"coordinator"|"implementer",Pick<RoleBinding,"profileId"|"profileVersion"|"profileHash">>>},
    catalogs:readonly ProviderCatalog[]){
    const request=structuredClone(input);
    if(!request||Object.keys(request).some(key=>!["configurationHash","projectId","overrides"].includes(key))||
      !/^[0-9a-f]{64}$/.test(request.configurationHash)||typeof request.projectId!=="string"||
      request.overrides!==undefined&&(!request.overrides||typeof request.overrides!=="object"||Array.isArray(request.overrides)||
        Object.keys(request.overrides).some(key=>key!=="coordinator"&&key!=="implementer")))throw Error("Task model selection invalid");
    const observed=structuredClone(catalogs);
    return this.admit(request.configurationHash,async()=>{
      const configuration=(await this.current())!;
      if(!configuration.projects.some(project=>project.id===request.projectId))throw Error("Task model project is not active");
      const registry=registryOf(configuration);
      return {configuration:{version:configuration.version,hash:configuration.hash},projectId:request.projectId,
        roles:{coordinator:resolveTaskRolePin(registry,observed,{role:"coordinator",projectId:request.projectId,override:request.overrides?.coordinator}),
          implementer:resolveTaskRolePin(registry,observed,{role:"implementer",projectId:request.projectId,override:request.overrides?.implementer})}};
    });
  }
  async startup(configuration:ProjectConfiguration,options:{allowMissingExecutable?:boolean;allowDirtyHistory?:boolean}={}){
    if(await this.writerHeld())throw Error("Configuration writer requires reconciliation before startup");
    const rows=await this.history();if(!isDeepStrictEqual(rows.at(-1),configuration))throw Error("Configuration changed before startup");
    const all=new Map<string,ProjectVersion>();for(const r of rows)for(const p of r.projects)all.set(p.executionId,p);
    const active=new Set(configuration.projects.map(p=>p.executionId));
    const runtime=await this.setup.runtimeProfiles([...configuration.projects,...[...all.values()].filter(p=>!active.has(p.executionId))]
      .map(p=>({id:p.executionId,preview:p.preview,active:active.has(p.executionId)})),options);
    return {...runtime,registeredModelSettings:{registry:registryOf(configuration),configurationHash:configuration.hash,appliedToExecution:false as const}};
  }
}
