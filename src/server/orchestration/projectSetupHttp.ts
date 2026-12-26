import type { IncomingMessage, ServerResponse } from "node:http";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import type { LocalProjectSetup } from "./projectSetup.ts";
import { projectSetupPageHtml } from "./projectSetupPage.ts";
import { ProjectHoldError, type LocalProjectConfiguration } from "./projectConfiguration.ts";
import { readSetupRecovery } from "./setupRecovery.ts";
import { emptyModelRegistry, type ProviderCatalog } from "./modelRegistry.ts";
import { assertCoordinatorConstraint, projectModelRuntime, type CoordinatorConstraint } from "./projectModelSettings.ts";
import { configurationPreviewSha256 } from "./savedProjectConfigurationEvidence.ts";
import type { TypedProviderCatalog } from "./providerExecutionContract.ts";
import { composeExecutionSettingsEdit, initialExecutionSettingsDraft, type ExecutionSettingsEdit } from "./executionSettingsEditing.ts";

export function createProjectSetupHttp(service:LocalProjectSetup|null,auth:AuthConfig,host:()=>{legacyConfigured:boolean;active:boolean;activationError?:string|null;bootHash?:string|null;versionedModels?:boolean;task3PlanningAvailable?:boolean},configuration?:LocalProjectConfiguration|null,
  catalogs:()=>readonly ProviderCatalog[]|Promise<readonly ProviderCatalog[]>=()=>[],coordinatorConstraint:()=>Promise<CoordinatorConstraint|null>=async()=>null,
  modelGenerations?: Pick<import("./runtimeModelGenerations.ts").RuntimeModelGenerations,"inspect"|"activate">|null,
  executionCatalogs:()=>readonly TypedProviderCatalog[]|Promise<readonly TypedProviderCatalog[]>=()=>[]) {
  const json=(res:ServerResponse,status:number,value:unknown)=>{res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});res.end(JSON.stringify(value))};
  return async(req:IncomingMessage,res:ServerResponse,url:URL):Promise<boolean>=>{
    if(url.pathname!=="/setup"&&url.pathname!=="/api/setup"&&!url.pathname.startsWith("/api/setup/"))return false;
    if(!auth.token){json(res,503,{error:"プロジェクト設定には、サーバーのEBI_AUTH_TOKEN設定が必要です。"});return true}
    const cookie=parseCookie(req.headers.cookie,"ebi_auth");if(!cookie||!tokenMatches(cookie,auth.token)){
      if(req.method==="GET"&&url.pathname==="/setup"){res.writeHead(302,{Location:"/login?returnTo=/setup","Cache-Control":"no-store"});res.end()}
      else json(res,401,{error:"ログインして設定を確認してください。"});return true;
    }
    if(req.method==="GET"&&url.pathname==="/setup"){res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"});res.end(projectSetupPageHtml());return true}
    let modelOperation=["/api/setup/models","/api/setup/model-activation"].includes(url.pathname);
    const executionSettingsOperation=["/api/setup/execution-settings","/api/setup/execution-settings-edit-preview","/api/setup/execution-settings-preview","/api/setup/execution-settings-save"].includes(url.pathname);
    try{
      const state=host();
      const generation=(current:import("./projectConfiguration.ts").ProjectConfiguration|null)=>{
        const value=modelGenerations?.inspect(current)??null;
        if(value&&(!state.active||!state.versionedModels))value.canActivate=false;
        return value;
      };
      if(req.method==="GET"&&url.pathname==="/api/setup/execution-settings"){
        if(!configuration||state.legacyConfigured||await configuration.writerHeld())throw Error("Execution settings unavailable");
        const view=await configuration.executionSettingsView();
        if(!view.configurationHash||await configuration.writerHeld())throw Error("Execution settings publication held");
        const observed=structuredClone([...await executionCatalogs()]);
        json(res,200,{...view,catalogs:observed,...(!view.current?{starter:initialExecutionSettingsDraft(observed)}:{}),canPrepare:true,
          reason:"新しいTask3の依頼時に使う保存版を選びます。"});return true;
      }
      if(req.method==="GET"&&url.pathname==="/api/setup/models"){
        if(!configuration||state.legacyConfigured||await configuration.writerHeld())throw Error("Model settings unavailable");
        const history=await configuration.history(),current=history.at(-1);if(!current)throw Error("Saved project required");
        const observed=structuredClone([...await catalogs()]),runtime=projectModelRuntime(current,history.find(c=>c.hash===state.bootHash)??null,state,observed);
        const modelGeneration=generation(current);
        json(res,200,{configurationHash:current.hash,registry:current.schema==="negi-project-configuration/2"?current.modelRegistry:emptyModelRegistry(),
          catalogs:observed,runtime,modelGeneration,coordinatorConstraint:await coordinatorConstraint(),appliedToExecution:runtime.status==="ready",reason:runtime.reason});return true;
      }
      if(req.method==="GET"&&url.pathname==="/api/setup"){
        let history:Awaited<ReturnType<LocalProjectConfiguration["history"]>>=[],recovery:Awaited<ReturnType<LocalProjectConfiguration["recovery"]>>=null,configurationError:string|null=null,historyValid=true;
        if(configuration)try{history=await configuration.history()}catch{
          historyValid=false;
          try{recovery=await configuration.recovery()}catch{}
          configurationError=recovery?"設定の保存が途中で止まりました。署名した条件を確認してから保存を完了してください。":"設定の保存記録を照合できません。現在の記録を保持し、サーバーの保存状態を確認してください。";
        }
        const current=history.at(-1)??null;
        const reconciliation=service&&!state.legacyConfigured?await readSetupRecovery(service,configuration,historyValid,history.length):null;
        if(reconciliation?.initialError&&!configurationError)configurationError=reconciliation.initialError;
        const writerHeld=reconciliation?.holdsSetup??(configuration?await configuration.writerHeld():false);
        if(writerHeld&&!configurationError)configurationError="設定・作業開始の確認が進行中、または停止後の照合待ちです。状態を更新し、停止している場合は保存記録を保持して確認してください。";
        let vaultInitializations:Awaited<ReturnType<LocalProjectSetup["vaults"]["history"]>>=[],vaultInitializationError:string|null=null;
        if(reconciliation){vaultInitializations=reconciliation.vaultInitializations.filter(v=>v.state==="approved");vaultInitializationError=reconciliation.vaultError;}
        else if(service&&!state.legacyConfigured&&historyValid)try{vaultInitializations=(await service.vaults.history()).filter(v=>v.state==="approved")}catch{
          vaultInitializationError="Vault作成の保存記録を照合できません。記録を保持して確認してください。既存プロジェクトの設定は引き続き表示できます。";
        }
        let initialPreview=null;if(service&&!current)try{initialPreview=await service.current()}catch{configurationError??="初回設定の保存記録を照合できません。記録を保持して確認してください。";}
        json(res,200,{preview:current?.projects[0].preview??initialPreview,configuration:current,
          modelGeneration:historyValid&&!writerHeld?generation(current):null,
          history:history.map(c=>({version:c.version,hash:c.hash,titles:c.projects.map(p=>p.preview.settings.title)})),
          vaultInitializations,vaultInitializationError,recoveries:reconciliation?.recoveries??[],writerStates:reconciliation?.writerStates??null,
          canCreateVault:!!service&&!state.legacyConfigured&&!configurationError&&!vaultInitializationError&&!reconciliation?.holdsVault,
          recovery,pending:!!configurationError||!!current&&current.hash!==state.bootHash,canManage:!!configuration&&!state.legacyConfigured&&!configurationError,
          canSave:!!service&&!state.legacyConfigured&&!configurationError,active:state.active&&!configurationError&&(!current||current.hash===state.bootHash),activationError:configurationError??state.activationError??null,
          task3PlanningAvailable:state.task3PlanningAvailable===true&&!state.legacyConfigured&&!configurationError&&!writerHeld&&!!current&&current.hash===state.bootHash,
          reason:state.legacyConfigured?"既存の実行設定があります。現在のTaskと起動設定を確認してください。":"初回設定を保存するには、サーバーのNEGI_SETUP_ROOTへ作業場所・Vault外の絶対パスを設定してください。"});return true}
      const vaultOperation=["/api/setup/vault-preview","/api/setup/vault-save","/api/setup/vault-complete"].includes(url.pathname);
      if(req.method!=="POST"||!vaultOperation&&!["/api/setup/preview","/api/setup/save","/api/setup/setup-complete","/api/setup/configuration-preview","/api/setup/configuration-save","/api/setup/configuration-recover","/api/setup/model-activation","/api/setup/execution-settings-edit-preview","/api/setup/execution-settings-preview","/api/setup/execution-settings-save"].includes(url.pathname)){json(res,405,{error:"Method not allowed"});return true}
      let same=false;try{const origin=new URL(String(req.headers.origin));same=["http:","https:"].includes(origin.protocol)&&origin.host===req.headers.host}catch{}
      if(!same){json(res,403,{error:"同じ画面から設定してください。"});return true}
      if(!service||state.legacyConfigured)throw Error("Setup unavailable");
      if(!req.headers["content-type"]?.startsWith("application/json"))throw Error("JSON required");
      const chunks:Buffer[]=[];let size=0;for await(const c of req){size+=c.length;if(size>(executionSettingsOperation?400_000:vaultOperation?32000:18000))throw Error("Setup request too large");chunks.push(Buffer.from(c))}
      const input=JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string,unknown>;
      if(!input||Array.isArray(input))throw Error("Setup request invalid");
      if(executionSettingsOperation){
        if(!configuration||typeof input.expectedCurrentHash!=="string")throw Error("Execution settings unavailable");
        if(url.pathname.endsWith("-edit-preview")){
          if(Object.keys(input).sort().join()!=="draft,expectedCurrentHash,expectedSettingsHash"||
            !(input.expectedSettingsHash===null||typeof input.expectedSettingsHash==="string")||await configuration.writerHeld())
            throw Error("Execution settings edit fields or writer invalid");
          // Read-only composition from authenticated history. Preview and save
          // independently re-read the base and full settings chain; no authority
          // is granted by the browser's draft or by a composed hash.
          const view=await configuration.executionSettingsView();
          if(view.configurationHash!==input.expectedCurrentHash||(view.current?.settings.hash??null)!==input.expectedSettingsHash)
            throw Error("Execution settings edit base changed");
          const current=await configuration.current(),draft=input.draft as ExecutionSettingsEdit,targetScope=draft?.scope;
          if(!current||current.hash!==input.expectedCurrentHash||targetScope?.kind==="project"&&
            !current.projects.some(project=>project.id===targetScope.projectId))
            throw Error("Execution settings edit project is not active");
          const observed=structuredClone([...await executionCatalogs()]);
          const settings=composeExecutionSettingsEdit(view.current?.settings??null,draft,observed);
          const preview=await configuration.preview({kind:"prepare_execution_settings",settings},input.expectedCurrentHash,[],observed);
          if(await configuration.writerHeld())throw Error("Execution settings publication held");
          json(res,200,{preview,previewSha256:configurationPreviewSha256(preview),settingsHash:settings.hash,
            appliedToExecution:false,executionStarted:false});return true;
        }
        const change={kind:"prepare_execution_settings",settings:input.settings};
        if(url.pathname.endsWith("-preview")){
          if(Object.keys(input).sort().join()!=="expectedCurrentHash,settings")throw Error("Execution settings preview fields invalid");
          const preview=await configuration.preview(change,input.expectedCurrentHash,[],await executionCatalogs());
          json(res,200,{preview,previewSha256:configurationPreviewSha256(preview),settingsHash:preview.executionSettingsChanges!.settingsHash,
            appliedToExecution:false,executionStarted:false});return true;
        }
        if(Object.keys(input).sort().join()!=="expectedCurrentHash,expectedHash,expectedPreviewSha256,requestId,settings,settingsHash"||
          typeof input.expectedHash!=="string"||typeof input.expectedPreviewSha256!=="string"||typeof input.settingsHash!=="string"||
          typeof input.requestId!=="string")throw Error("Execution settings approval fields invalid");
        const preview=await configuration.save(change,input.expectedCurrentHash,input.expectedHash,input.requestId,[],undefined,
          {previewSha256:input.expectedPreviewSha256,settingsHash:input.settingsHash,catalogs:await executionCatalogs()});
        json(res,200,{preview,previewSha256:configurationPreviewSha256(preview),settingsHash:preview.executionSettingsChanges!.settingsHash,
          runtime:"staged",activation:"restart_required",appliedToExecution:false,executionStarted:false,providerTurnStarted:false});return true;
      }
      modelOperation=modelOperation||["select_model","register_profile","set_role_binding"].includes(String((input.change as Record<string,unknown>)?.kind));
      if(url.pathname==="/api/setup/model-activation"){
        if(!configuration||!modelGenerations||!state.active||!state.versionedModels||Object.keys(input).length!==1||
          typeof input.configurationHash!=="string"||!/^[0-9a-f]{64}$/.test(input.configurationHash))throw Error("Model activation held");
        json(res,200,{modelGeneration:await modelGenerations.activate(input.configurationHash),executionStarted:false,providerTurnStarted:false});return true;
      }
      if(url.pathname.endsWith("/setup-complete")){
        if(!configuration||Object.keys(input).length!==2||typeof input.requestId!=="string"||typeof input.expectedHash!=="string")throw Error("Initial completion target invalid");
        json(res,200,{preview:await configuration.completeSetup(input.requestId,input.expectedHash),activation:"restart_required",executionStarted:false});return true;
      }
      if(vaultOperation){
        const operation=async(roots:string[])=>{
          if(typeof input.requestId!=="string")throw Error("Vault request identity invalid");
          if(url.pathname.endsWith("vault-complete")){
            if(Object.keys(input).length!==2||typeof input.expectedHash!=="string")throw Error("Vault completion fields invalid");
            return service.vaults.complete(input.requestId,input.expectedHash,roots);
          }
          if(url.pathname.endsWith("vault-preview")){
            if(Object.keys(input).length!==2||!("input" in input))throw Error("Vault preview fields invalid");
            return service.vaults.preview(input.input,input.requestId,roots);
          }
          if(Object.keys(input).length!==4||!("input" in input)||typeof input.expectedHash!=="string"||typeof input.updated!=="string")throw Error("Vault approval fields invalid");
          return service.vaults.save(input.input,input.expectedHash,input.requestId,input.updated,roots);
        };
        if(!configuration)throw Error("Stable project history required for Vault creation");
        const roots=(rows:Awaited<ReturnType<LocalProjectConfiguration["history"]>>)=>rows.flatMap(c=>c.projects.flatMap(p=>[p.preview.settings.repository,p.preview.settings.vault]));
        if(url.pathname.endsWith("vault-preview")){
          if(await configuration.writerHeld())throw Error("Settings writer held");
          const before=await configuration.history(),value=await operation(roots(before)),after=await configuration.history();
          if(await configuration.writerHeld()||JSON.stringify(before.map(c=>c.hash))!==JSON.stringify(after.map(c=>c.hash)))throw Error("Settings history changed during preview");
          json(res,200,value);return true;
        }
        const complete=url.pathname.endsWith("vault-complete");
        if(typeof input.requestId!=="string"||typeof input.expectedHash!=="string"||
          complete&&Object.keys(input).length!==2||!complete&&(Object.keys(input).length!==4||typeof input.updated!=="string"||!("input" in input)))throw Error("Vault writer fields invalid");
        const value=await configuration.withStableHistory(rows=>operation(roots(rows)),{requestId:input.requestId,hash:input.expectedHash,complete});
        json(res,200,value);return true;
      }
      if(url.pathname.includes("/configuration-")){
        if(url.pathname.endsWith("-recover")){
          if(!configuration||Object.keys(input).length!==2||typeof input.requestId!=="string"||typeof input.expectedHash!=="string")throw Error("Recovery target invalid");
          json(res,200,{configuration:await configuration.recover(input.requestId,input.expectedHash),activation:"restart_required",executionStarted:false});return true;
        }
        if(!configuration||typeof input.expectedCurrentHash!=="string")throw Error("Configuration management unavailable");
        const validate=async(preview:Awaited<ReturnType<LocalProjectConfiguration["preview"]>>)=>{
          const constraint=await coordinatorConstraint();
          if(preview.change.kind==="hold_dirty"&&constraint?.state==="held"){
            const retained=preview.configuration.projects.map(project=>project.id);
            throw new ProjectHoldError(
              `継続候補（${retained.length}件） ${retained.join("、")}。保留候補（${preview.affected.length}件） ${preview.affected.join("、")}。`+
              "統括の実行状態を確認できないため、この変更は保存できません。設定画面を更新し、起動状態を確認してください。");
          }
          assertCoordinatorConstraint(preview.configuration,constraint);
        };
        if(url.pathname.endsWith("-preview")){
          if(Object.keys(input).length!==2||!("change" in input))throw Error("Configuration preview fields invalid");
          const preview=await configuration.preview(input.change,input.expectedCurrentHash,await catalogs());await validate(preview);
          json(res,200,preview);return true;
        }
        if(Object.keys(input).length!==4||!("change" in input)||typeof input.expectedHash!=="string"||typeof input.requestId!=="string")throw Error("Configuration save fields invalid");
        json(res,200,{preview:await configuration.save(input.change,input.expectedCurrentHash,input.expectedHash,input.requestId,await catalogs(),validate),activation:"restart_required",executionStarted:false});return true;
      }
      if(url.pathname.endsWith("/preview")){if(Object.keys(input).length!==1||!("settings" in input))throw Error("Setup preview fields invalid");json(res,200,await service.preview(input.settings));return true}
      if(Object.keys(input).length!==3||typeof input.expectedHash!=="string"||typeof input.requestId!=="string")throw Error("Setup approval fields invalid");
      const save=()=>service.save(input.settings,input.expectedHash as string,input.requestId as string);
      json(res,200,{preview:configuration?await configuration.saveSetup(input.settings,input.expectedHash,input.requestId):await save(),activation:"restart_required",executionStarted:false});
    }catch(error){json(res,409,{error:error instanceof ProjectHoldError?error.message:executionSettingsOperation?
      "五設定を保存・確認できません。現在版、表示した設定と承認の版、確認済みモデル一覧を更新して確認してください。保存を繰り返さず、保存済み・照合待ちの状態を確認してください。":modelOperation?
      "担当モデルを確認・保存できません。状態を更新し、現在のモデル一覧・推論強度・担当割当・保存版を確認してください。保存操作は繰り返さず、保存済みの状態を確認してください。":url.pathname.includes("/vault-")?
      "Vaultを作成・確認できません。新しい保存先と存在する親フォルダー、未コミット変更のないGit、仕様本文を確認してください。保存操作は繰り返さず、状態を更新して途中の作成を確認してください。":
      "設定を保存・確認できません。絶対パス、未コミット変更のないGit、Vaultの必須仕様、入力条件、保存先の既存記録を確認してください。保存操作は繰り返さず、この画面を更新して現在の状態を確認してください。"})}
    return true;
  };
}
