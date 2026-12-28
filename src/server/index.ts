// .env を最初に読み込む（他 import が module-level で process.env を読む前に適用）。
import { dotenvKeys, loadedEnvKeys } from "./env.ts";
import { coreConfigurationPath, coreDefaultWorkspace, coreOutputPath, coreStateDirectory } from "./coreStatePaths.ts";
import { DevelopmentExecution } from "./orchestration/developmentExecution.ts";
import { StartupTrace } from "./startupTrace.ts";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, isAbsolute, join, extname, normalize, relative, resolve, sep } from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import {
  Registry,
  hasControlBridge,
  isNotifyMode,
  supportsChannelInject,
  type DeliverOutcome,
  type WorktreeMeta,
} from "./registry.ts";
import { Mailbox } from "./mailbox.ts";
import { configureDeliveryLog, deliveryLogPath, logDelivery } from "./deliveryLog.ts";
import { buildAckFatalMessage, decideAckFailureAction } from "./ackRespawn.ts";
import { buildFinalReportRelayText } from "./finalReport.ts";
import type { Agent, SpawnConfig, AgentHandlers, LaunchParams } from "./agent.ts";
import {
  BASE_ALLOWED_DEV_CHANNELS,
  DEFAULT_BACKEND_ID,
  EBI_CONTROL_MCP_NAME,
  applyEnvDenyList,
  buildLaunchArgs,
  getBackend,
  initialInjectFor,
  resolveBackend,
  resolveBackendId,
  type BackendId,
  type BackendLaunchInput,
  type ControlMcpSpec,
} from "./backends/index.ts";
import { addWorktree, removeWorktree } from "./git.ts";
import { Supervisor } from "./supervisor.ts";
import {
  loadFixedEbi,
  supervisorEngineFrom,
  loadRawCustomRoles,
  loadDevChannelsAllowlist,
  loadBackendSettings,
  validatePermissionMode,
  DEFAULT_PERMISSION_MODE,
  EMPTY_BACKEND_SETTINGS,
  type BackendSettings,
  type FixedEbiSpec,
} from "./config.ts";
import { EBI_ROLES, resolveRole, registerCustomRoles, unknownRoleError } from "./roles.ts";
import { isRunningFromSrc, mcpConfigPathFor, type McpConfigRole } from "./mcpConfigPath.ts";
import { needsPreflight, runPreflight } from "./backendPreflight.ts";
import {
  FixedEbiManager,
  applyMasterBackendFailsafe,
  applyMasterMcpConfig,
  applyMasterUiOverride,
} from "./fixedEbi.ts";
import { MasterSession, sanitizeReplyRef } from "./master/session.ts";
import { CodexAppServerBrain } from "./master/codexAppServerBrain.ts";
import { registeredTaskTools } from "./orchestration/taskDispatchTools.ts";
import { codexMasterLaunchOptions } from "./master/codexMasterLaunch.ts";
import { LocalReviewService } from "./orchestration/reviewService.ts";
import { createReviewHttp } from "./orchestration/reviewHttp.ts";
import { LocalKnowledgeService } from "./orchestration/knowledgeService.ts";
import { createKnowledgeHttp } from "./orchestration/knowledgeHttp.ts";
import { LocalPolicyService } from "./orchestration/policyService.ts";
import { createPolicyHttp } from "./orchestration/policyHttp.ts";
import { LocalIntegrationReviewService } from "./orchestration/integrationReviewService.ts";
import { LocalTaskService,preflightClosureForStartup } from "./orchestration/taskService.ts";
import { createTaskHttp } from "./orchestration/taskHttp.ts";
import { LocalTaskAuthoringService } from "./orchestration/taskAuthoring.ts";
import { createTaskAuthoringHttp } from "./orchestration/taskAuthoringHttp.ts";
import { createVersionedTaskAuthoringHttp } from "./orchestration/versionedTaskAuthoringHttp.ts";
import { openTask3AuthoringStartup } from "./orchestration/task3AuthoringStartup.ts";
import { createTask3AuthoringHttp } from "./orchestration/task3AuthoringHttp.ts";
import { createTask3FileBridgeHttp } from "./orchestration/task3FileBridgeHttp.ts";
import { readTask3ReviewEvidence } from "./orchestration/task3CheckoutVerification.ts";
import { createTask3DecisionObserver } from "./orchestration/task3DecisionShadow.ts";
import { Task3ExecutionHost } from "./orchestration/task3ExecutionHost.ts";
import { startupIntake } from "./startupIntake.ts";
import { createTask3PlanningHttp } from "./orchestration/task3PlanningHttp.ts";
import { readTask3FollowUp } from "./orchestration/task3CheckoutVerification.ts";
import { readTask3MobileProgress } from "./orchestration/task3MobileProgress.ts";
import { TransferService } from "./orchestration/fileBridge.ts";
import { previewDriveTransfer, readDriveExchangeDestination, readDriveTransferReceipts } from "./orchestration/fileBridgeDrive.ts";
import { FileBridgeMuseResults } from "./orchestration/fileBridgeMuse.ts";
import { FileBridgeDotsResults } from "./orchestration/fileBridgeDotsResults.ts";
import { createDotsReviewResultsHttp } from "./orchestration/fileBridgeDotsResultsHttp.ts";
import { createFileBridgeHttp } from "./orchestration/fileBridgeHttp.ts";
import { masterStorageReadyForShutdown } from "./orchestration/masterStorageGuard.ts";
import { createCodexTask3PlannerAdapter } from "./orchestration/task3PlannerSession.ts";
import { createTask3ResidentPlannerLaunch, verifyTask3ResidentPlannerRuntime, type VerifiedTask3ResidentPlannerRuntime } from "./master/task3ResidentPlannerRuntime.ts";
import { task3PlannerTools } from "./orchestration/task3PlannerTools.ts";
import { initialModelSettingsSource, existingVersionedSchedulerParticipants, openVersionedTaskStartup, versionedTaskStartupEnabled } from "./orchestration/versionedTaskStartup.ts";
import { createConversationHttp } from "./orchestration/conversationHttp.ts";
import { LocalIntegrationExecutionService } from "./orchestration/integrationExecution.ts";
import { createIntegrationHttp } from "./orchestration/integrationHttp.ts";
import { LocalProjectSetup } from "./orchestration/projectSetup.ts";
import { acquireStorageHostLease, storageHostLeaseRoot } from "./orchestration/storageHostLease.ts";
import { LocalProjectConfiguration, type ConfigurationAdmission, type ProjectConfiguration } from "./orchestration/projectConfiguration.ts";
import { savedSetupCodexCatalog, type ProviderCatalog } from "./orchestration/modelRegistry.ts";
import { LiveCodexExecutionCatalog } from "./orchestration/codexExecutionCatalog.ts";
import { readSetupTask3Catalogs } from "./orchestration/setupTask3Catalogs.ts";
import { createProjectSetupHttp } from "./orchestration/projectSetupHttp.ts";
import { createResidentDiagnosticHttp } from "./orchestration/residentDiagnosticHttp.ts";
import { startConfirmedSetupMaster, projectSetupMasterStartupMessage, residentToolIsolationHeld, officialApprovalAvailable } from "./orchestration/projectSetupStartup.ts";
import { createHash } from "node:crypto";
import { StartupCheckpoint } from "./orchestration/startupCheckpoint.ts";
import { startupInspections } from "./orchestration/scheduler.ts";
import { LocalStorageConsole } from "./orchestration/storageConsole.ts";
import { startupHoldMessage, taskStartupHoldReason, type TaskStartupHoldReason } from "./orchestration/taskStartupHold.ts";
import { createStorageHttp } from "./orchestration/storageHttp.ts";
import { createMasterTurnProviderInspector } from "./orchestration/masterTurnProviderInspection.ts";
import { composeAccountIdentityService } from "./orchestration/accountIdentityService.ts";
import { createAccountIdentityHttp } from "./orchestration/accountIdentityHttp.ts";
import { type CodexSubscriptionConnection, configuredCodexConnection } from "./orchestration/codexSubscription.ts";
import { createCodexSubscriptionHttp } from "./orchestration/codexSubscriptionHttp.ts";
import { accountRuntimeLocation } from "./master/accountRuntimePackage.ts";
import { directoryChain } from "./master/accountCandidatePaths.ts";
import { LocalArchiveOrigin } from "./orchestration/storageArchiveOrigin.ts";
import { createStorageArchiveOriginHttp } from "./orchestration/storageArchiveOriginHttp.ts";
import { parseStorageMode, taskStorageForStartup, type StorageMode } from "./orchestration/storageStartup.ts";
import { ChatAttachmentStore, MAX_ATTACHMENTS_PER_TURN } from "./chatAttachments.ts";
import { shareChatImage } from "./chatImages.ts";
import { configureFixedEbiLog, fixedEbiLogPath, logFixedEbi } from "./fixedEbiLog.ts";
import { NoticeBuffer, DEFAULT_NOTICE_BUFFER_SIZE } from "./noticeBuffer.ts";
import { createControlApi, type GeneralizedSpawnParams } from "./control.ts";
import { UsageStore } from "./usageStore.ts";
import { configureUsageHistory, usageHistoryPath } from "./usageHistory.ts";
import { ContextGuard, contextGuardConfigFromEnv, type GuardNotice } from "./contextGuard.ts";
import { ViewerRegistry } from "./viewerRegistry.ts";
import { startPtmxWatch } from "./ptmxWatch.ts";
import {
  loadAuthConfig,
  isLoopback,
  authorize,
  tokenMatches,
  buildAuthCookie,
  loginPageHtml,
  checkRateLimit,
  recordFailure,
  recordSuccess,
  delay,
  FAILURE_DELAY_MS,
} from "./auth.ts";
import {
  type ClientMessage,
  type ServerMessage,
  type AgentStatus,
  type SpawnMessage,
  type SubscribeMessage,
  type UnsubscribeMessage,
  type ChatHistoryMessage,
} from "../shared/protocol.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const startupTrace = new StartupTrace(process.env.NEGI_STARTUP_TRACE === "1");
startupTrace.point("module-ready");

// ===== 設定（環境変数で上書き可能）=====
const PORT = Number(process.env.EBI_PORT ?? 8787);
// bind するホスト。制御API を外部に晒さないため既定 127.0.0.1（loopback 限定）。
const HOST = process.env.EBI_HOST ?? "127.0.0.1";
// アプリ層トークン認証の設定（EBI_AUTH_TOKEN）。
// 未設定なら token=null（＝非 loopback からのアクセスは全拒否の安全側デフォルト）。
// loopback（母艦ローカル・内部 MCP 呼び）は token の有無に関わらず常に無認証で通す。
const authConfig = loadAuthConfig();
const legacyProjectConfiguration=Boolean(process.env.NEGI_TASK_CONFIG||process.env.NEGI_REVIEW_CONFIG||
  process.env.NEGI_TASK_AUTHORING_CONFIG||process.env.NEGI_INTEGRATION_CONFIG||process.env.NEGI_KNOWLEDGE_CONFIG);
if(process.env.NEGI_SETUP_ROOT&&!authConfig.token)throw Error("NEGI_SETUP_ROOT requires EBI_AUTH_TOKEN");
const storageMaintenance=process.env.NEGI_STORAGE_MAINTENANCE==="1";
if(storageMaintenance&&!authConfig.token)throw Error("Storage maintenance requires EBI_AUTH_TOKEN");
// Hold even while idle, during maintenance and before setup writers open. OS
// exit releases this only after the entire host ends; do not release it when
// HTTP closes while provider/owner shutdown may still be in progress.
const savedSetupRoot = process.env.NEGI_SETUP_ROOT && coreOutputPath(process.env.NEGI_SETUP_ROOT);
const storageHostLease = savedSetupRoot
  ? await startupTrace.measure("host-lease", () => acquireStorageHostLease(savedSetupRoot))
  : undefined;
let storageMode:StorageMode="legacy",storageModeInvalid=false;
try{storageMode=parseStorageMode(process.env.NEGI_STORAGE_MODE)}catch{storageModeInvalid=true}
// Dispatch authority is independent of the storage format. A Task catalog or
// saved-project host must not also start unaccounted CLI/PTY work, including
// before setup is complete or after a runtime service fails to open.
const managedTasksOnly=storageMode==="indexed"||Boolean(process.env.NEGI_TASK_CONFIG||process.env.NEGI_SETUP_ROOT);
const managedTaskNotice="この環境では、作業一覧から契約を確認して担当を開始してください。統括への依頼はチャットから送信できます。";
const legacyExecutionControls=new Set(["/control/spawn","/control/inject","/control/reverse-inject",
  "/control/send","/control/summarize","/control/setMode","/control/chat-permission"]);
let projectSetup:LocalProjectSetup|null=null,projectConfiguration:LocalProjectConfiguration|null=null;
let bootConfiguration:ProjectConfiguration|null=null,configurationStartupHeld=false;
let shuttingDown = false;
let fixedEbiStartup: Promise<void> | undefined;
let task3Startup:Awaited<ReturnType<typeof openTask3AuthoringStartup>>|null=null;
let task3Execution:Task3ExecutionHost|null=null;
let task3OwnerRoot:string|null=null;
let task3PlannerRuntime:VerifiedTask3ResidentPlannerRuntime|null=null;
let setupModelCatalog:ProviderCatalog|null=null;
const setupExecutionCatalog=new LiveCodexExecutionCatalog();
// A pinned packaged launch uses its own workspace; the shell's current folder
// may contain the separately selected state/setup/account directories.
const launchWorkingDirectory = coreDefaultWorkspace();
const DEFAULT_CWD = process.env.EBI_DEFAULT_CWD === undefined ? launchWorkingDirectory : coreOutputPath(process.env.EBI_DEFAULT_CWD);
// Capture only trusted server configuration before opening setup writers. These
// callbacks run after composition and never accept HTTP/model authority inputs.
const accountIdentityService=await composeAccountIdentityService({env:process.env,dotenvDeclaredKeys:dotenvKeys(),authConfigured:!!authConfig.token,
  excludedRoots:[launchWorkingDirectory,coreStateDirectory(),DEFAULT_CWD],hostHeld:()=>executionHeld(),modelWritableRoots:()=>[
    launchWorkingDirectory,DEFAULT_CWD,...(projectSetup?[projectSetup.root]:[]),
    ...(taskService?.knowledgeRegistrations().flatMap(row=>[row.vault,row.checkout])??[]),
    ...(taskAuthoringService?.policyWritableRoots()??[]),...(reviewService?.knowledgeWritableRoots()??[])]});
const sharedAccountRuntime=accountRuntimeLocation().externalPackageRoot;
const sharedAccountRuntimeReady=sharedAccountRuntime ? await directoryChain(sharedAccountRuntime).then(()=>true,()=>false) : false;
const accountProtectedRoots=[...accountIdentityService.protectedRoots(),
  ...(sharedAccountRuntime&&sharedAccountRuntimeReady?[sharedAccountRuntime]:[]),
  ...(process.env.NEGI_CODEX_CONNECTION_ROOT?[resolve(process.env.NEGI_CODEX_CONNECTION_ROOT)]:[])];
let codexSubscription:CodexSubscriptionConnection|null=null;
if(process.env.NEGI_CODEX_CONNECTION_ROOT)try{
  if(sharedAccountRuntime&&!sharedAccountRuntimeReady)throw Error("Shared account runtime directory unavailable");
  codexSubscription=await configuredCodexConnection(process.env.NEGI_CODEX_CONNECTION_ROOT);
}catch{/* An unavailable optional CLI holds this feature; it must not abort the whole host. */}
const codexSubscriptionApi=createCodexSubscriptionHttp(codexSubscription,authConfig,"ebi_auth",()=>projectSetup!==null,true,
  !process.env.NEGI_CODEX_CONNECTION_ROOT ? undefined : sharedAccountRuntime && !sharedAccountRuntimeReady ? "runtime" :
  process.env.NEGI_CLI_UPDATE_ROOT ? "managed" : "cli");
try{
  projectSetup=process.env.NEGI_SETUP_ROOT&&!legacyProjectConfiguration?
    await startupTrace.measure("setup-open",()=>LocalProjectSetup.open(process.env.NEGI_SETUP_ROOT!,[launchWorkingDirectory,DEFAULT_CWD,...accountProtectedRoots])):null;
  projectConfiguration=projectSetup?await startupTrace.measure("configuration-open",()=>LocalProjectConfiguration.open(projectSetup!)):null;
}catch{configurationStartupHeld=true;}
try{bootConfiguration=projectConfiguration?await startupTrace.measure("configuration-current",()=>projectConfiguration!.current()):null}catch{configurationStartupHeld=true;}
let setupStartup:Awaited<ReturnType<LocalProjectConfiguration["startup"]>>|null=null;
if(bootConfiguration)try{setupStartup=await startupTrace.measure("configuration-startup",()=>projectConfiguration!.startup(bootConfiguration!,{allowMissingExecutable:true,
  allowDirtyHistory:storageMode==="indexed"&&process.env.NEGI_VERSIONED_TASKS==="saved-setup/1"}))}catch{configurationStartupHeld=true;}
const executionRuntimeHeld=setupStartup?.executionRuntimeAvailable===false;
let openingTaskReaders=true;
let residentIsolationHeld=false;
let setupModelsVerified=!setupStartup&&!configurationStartupHeld;
let setupActivationError:string|null=configurationStartupHeld?"設定・作業場所の起動条件を確認できません。プロジェクト設定で保存状態を確認してください。":null;
const reviewConfigPath = process.env.NEGI_REVIEW_CONFIG;
let reviewService: LocalReviewService | null = null;
const taskConfigPath = process.env.NEGI_TASK_CONFIG;
let taskService: LocalTaskService | null = null;
let taskAuthoringService:LocalTaskAuthoringService|null=null;
let versionedStartup:Awaited<ReturnType<typeof openVersionedTaskStartup>>|null=null;
const integrationConfigPath = process.env.NEGI_INTEGRATION_CONFIG;
let integrationReviewService: LocalIntegrationReviewService | null = null;
const knowledgeConfigPath = process.env.NEGI_KNOWLEDGE_CONFIG;
let integrationExecutionService:LocalIntegrationExecutionService|null=null;
let knowledgeService:LocalKnowledgeService|null=null;
let taskCatalog:unknown=null,storageStartupHeld=false;
let storageStartupHoldReason:TaskStartupHoldReason|null=null;
const task3StorageHeld=()=>configurationStartupHeld||storageStartupHeld||storageMaintenance||executionRuntimeHeld;
const executionHeld=()=>task3StorageHeld()||!!setupStartup&&!setupModelsVerified;
const storageHost=()=>({maintenance:storageMaintenance&&!storageModeInvalid,executionHeld:executionHeld(),startupError:setupActivationError,
  startupHoldReason:storageStartupHoldReason,
  storageMode:storageModeInvalid?"invalid" as const:storageMode,indexedSetupAvailable:!!setupStartup&&!configurationStartupHeld&&!legacyProjectConfiguration});
let storageConsole:LocalStorageConsole|null=null;
let initialModelSource:Awaited<ReturnType<typeof initialModelSettingsSource>>|null|undefined;
const readServiceConfig=async(path:string,limit=256_000)=>{
  if(!isAbsolute(path)||!authConfig.token)throw Error("Service requires an absolute config path and EBI_AUTH_TOKEN");
  const bytes=await readFile(path);if(bytes.length>limit)throw Error("Service config exceeds local size limit");
  return JSON.parse(bytes.toString("utf8")) as unknown;
};
let officialConfigDigest = "";
let officialReview:Awaited<ReturnType<typeof import("./orchestration/task3OfficialReview.ts").openOfficialReview>>|undefined;
if(process.env.NEGI_T3_OFFICIAL_REVIEW){
  try{
    const {openOfficialReview}=await import("./orchestration/task3OfficialReview.ts");
    const config = await readServiceConfig(process.env.NEGI_T3_OFFICIAL_REVIEW);
    officialConfigDigest = createHash("sha256").update(JSON.stringify(config)).digest("hex");
    officialReview=await openOfficialReview(config,
      process.env.NEGI_T3_OFFICIAL_PREPARATION==="1"?()=>!task3StorageHeld()&&!shuttingDown:undefined,
      process.env.NEGI_T3_OFFICIAL_APPROVAL==="1"?sameSetup=>officialApprovalAvailable({
        shuttingDown,storageHeld:task3StorageHeld(),legacyHeld:executionHeld(),sameSetup,residentIsolationHeld,
        historicalCliOnly:setupStartup?.legacyAuthoringAvailable===false && setupStartup.executionRuntimeAvailable &&
          !setupStartup.dirtyCheckout && !setupActivationError,
        task3Ready:!!task3Startup && task3Execution?.readyForOfficialApproval===true
      }):undefined,
      projectConfiguration?{configuration:projectConfiguration,available:()=>!!task3Execution && !!task3Startup,
        applied:async(project,id,receipt)=>await task3Execution?.appliedOfficialPlan(project,id,receipt)===true,
        planner:codexSubscription && process.env.NEGI_CODEX_CONNECTION_ROOT?{
          subscription:codexSubscription,connectionRoot:process.env.NEGI_CODEX_CONNECTION_ROOT,
          available:()=>!!task3Startup&&!task3StorageHeld()&&!shuttingDown}:undefined}:undefined);
  }catch{console.warn("[ebi-team] 公式計画の照合設定を確認してください。");}
}
const openParticipants = async () => process.env.EBI_PARTICIPANTS_DIR
  ? (await import("./participants/http.ts")).startParticipants(
      coreOutputPath(process.env.EBI_PARTICIPANTS_DIR), Number(process.env.EBI_PARTICIPANTS_PORT ?? 8790),
      () => intake.stopped ? null : intake.ready ? {
        planner: task3Startup?.planningService ?? undefined, execution: task3Execution ?? undefined,
      } : { starting: true })
  : undefined;
let participants: Awaited<ReturnType<typeof openParticipants>>;
const intake = startupIntake(authConfig, () => participants?.participantStore);
const httpServer = createServer(serveHttp);
const earlyIntake = HOST === "127.0.0.1" && !!storageHostLease && !!authConfig.token &&
  !!process.env.EBI_PARTICIPANTS_DIR && storageMode === "indexed" && !storageMaintenance &&
  process.env.NEGI_VERSIONED_TASKS === "saved-setup/1" && !!setupStartup &&
  !configurationStartupHeld && !legacyProjectConfiguration;
if (earlyIntake) {
  // The normal shutdown routine needs services still being constructed.
  process.on("SIGTERM", intake.stop);
  process.on("SIGINT", intake.stop);
  participants = await openParticipants();
  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(PORT, HOST, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });
  startupTrace.point("intake-listening");
}
try{
  const inspectStartup = startupInspections();
  // Capture the trusted catalog before opening any runtime service, so its
  // read-only maintenance registration survives a later storage failure.
  taskCatalog=taskConfigPath?await readServiceConfig(taskConfigPath):setupStartup?.tasks??null;
  if(taskCatalog){
    const registration=await startupTrace.measure("storage-registration",()=>LocalTaskService.inspectStorageRegistration(taskCatalog));
    task3OwnerRoot=registration.root;
    storageConsole=new LocalStorageConsole({...registration,
      masterId:setupStartup?"negi-master":process.env.NEGI_STORAGE_MASTER_ID??"negi-master"},storageHost);
    const versionedRequested=versionedTaskStartupEnabled(process.env.NEGI_VERSIONED_TASKS);
    if(versionedRequested&&(!setupStartup||!projectConfiguration||!bootConfiguration||configurationStartupHeld||storageMode!=="indexed"))
      throw Error("V2 startup requires a verified indexed saved setup");
    if (versionedRequested && storageMaintenance) {
      if (bootConfiguration!.schema==="negi-project-configuration/1") {
        initialModelSource=null; // A failed history check must not fall back to an unbound reader.
        initialModelSource=await initialModelSettingsSource(projectConfiguration!,bootConfiguration!.hash,registration,officialReview?.history);
      } else {
        const participants = await existingVersionedSchedulerParticipants({ official:officialReview?.history,configuration: projectConfiguration!, bootHash: bootConfiguration!.hash,
          registration, reviewProofDirectory: setupStartup!.reviews.storageRoot });
        storageConsole = new LocalStorageConsole({ ...registration, masterId: "negi-master" }, storageHost, participants);
      }
    }
    if(storageModeInvalid)throw Error("Storage startup mode invalid");
    if(!storageMaintenance){
      taskStorageForStartup(storageMode,{saved:!!setupStartup,legacyConfigured:legacyProjectConfiguration});
      if(storageMode==="indexed"){
        if(!versionedRequested)await startupTrace.measure("indexed-storage-admission",()=>storageConsole!.assertIndexedExecutionAllowed(setupStartup!.config.checkout));
      }else await startupTrace.measure("legacy-storage-admission",()=>storageConsole!.assertLegacyExecutionAllowed());
    }
    if(versionedRequested&&!storageMaintenance){
      versionedStartup=await startupTrace.measure("versioned-open",()=>openVersionedTaskStartup({official:officialReview?.history,configuration:projectConfiguration!,bootHash:bootConfiguration!.hash,trace:startupTrace,
        registration,openReviews:()=>LocalReviewService.open(setupStartup!.reviews),
        reviewProofDirectory:setupStartup!.reviews.storageRoot,
        admitStorage:async history=>{
          storageConsole=new LocalStorageConsole({...registration,masterId:"negi-master"},storageHost,history);
          const checkpoint = participants && history.task3Authority && (!process.env.NEGI_T3_OFFICIAL_REVIEW || officialReview)
            ? new StartupCheckpoint(participants.participantStore,history.task3Authority.registrations,
              JSON.stringify([bootConfiguration!.hash,officialConfigDigest]),registration.schedulerPath)
            : undefined;
          await inspectStartup(()=>storageConsole!.assertIndexedExecutionAllowed(setupStartup!.config.checkout),checkpoint);
        },
        registerRun:(...args)=>{if(!taskService||executionHeld())throw Error("V2 Task registration is held");return taskService.registerVersionedRun(...args)}}));
      reviewService=versionedStartup.reviews;
      storageConsole=new LocalStorageConsole({...registration,masterId:"negi-master"},storageHost,versionedStartup.schedulerParticipants);
    }
  }else if(versionedTaskStartupEnabled(process.env.NEGI_VERSIONED_TASKS))throw Error("V2 startup registration missing");
  if(!storageMaintenance&&!configurationStartupHeld){
    if(storageModeInvalid||storageMode==="indexed"&&!taskCatalog)throw Error("Storage startup registration missing");
    const reviews=reviewConfigPath?await readServiceConfig(reviewConfigPath):setupStartup?.reviews;
    if(reviews&&!reviewService)reviewService=await startupTrace.measure("reviews-open",()=>LocalReviewService.open(reviews));
    if(taskCatalog)taskService=await startupTrace.measure("tasks-open",()=>LocalTaskService.open(taskCatalog,undefined,
      {...taskStorageForStartup(storageMode,{saved:!!setupStartup,legacyConfigured:legacyProjectConfiguration}),
         holdExecutionScheduling:executionRuntimeHeld||setupStartup?.legacyAuthoringAvailable===false,
         ...preflightClosureForStartup(process.env.NEGI_PREFLIGHT_CLOSURE),
         ...(versionedStartup?{versionedTasks:versionedStartup.participant,task3History:versionedStartup.task3History,initialResultRecovery:"host" as const,
           inspectIndexedStartup:(scheduler,inspect)=>startupTrace.measure("indexed-storage-admission",()=>
             inspectStartup(()=>storageConsole!.assertIndexedExecutionAllowed(setupStartup!.config.checkout,{scheduler,inspect})))}:{})}));
    // V2 open already connected this exact Review participant before recovery.
    // Keep the legacy/different-participant connection and fresh result recovery.
    if(taskService&&reviewService&&versionedStartup?.participant.reviews!==reviewService)await startupTrace.measure("reviews-connect",()=>taskService!.connectReviews(reviewService!));
    if(process.env.NEGI_TASK_AUTHORING_CONFIG){
      if(!taskService)throw Error("Task authoring requires authenticated Tasks");
      taskAuthoringService=await startupTrace.measure("authoring-open",async()=>LocalTaskAuthoringService.open(await readServiceConfig(process.env.NEGI_TASK_AUTHORING_CONFIG!),taskService!));
    }else if(setupStartup&&taskService&&!executionRuntimeHeld&&setupStartup.legacyAuthoringAvailable)taskAuthoringService=await startupTrace.measure("authoring-open",()=>LocalTaskAuthoringService.open(setupStartup!.authoring,taskService!));
    if(taskAuthoringService&&versionedStartup)taskAuthoringService.bindVersionedReadReferences(versionedStartup.readProjectReferences);
    if(integrationConfigPath){
      if(!reviewService)throw Error("Integration review requires authenticated reviews");
      integrationReviewService=await startupTrace.measure("integration-review-open",async()=>LocalIntegrationReviewService.open(await readServiceConfig(integrationConfigPath),reviewService!,taskAuthoringService,
        taskStorageForStartup(storageMode,{saved:!!setupStartup,legacyConfigured:legacyProjectConfiguration})));
    }
    if(knowledgeConfigPath||setupStartup){
      if(!taskService||!reviewService)throw Error("Knowledge requires authenticated Tasks and reviews");
      knowledgeService=await startupTrace.measure("knowledge-open",async()=>knowledgeConfigPath?
        await LocalKnowledgeService.open(await readServiceConfig(knowledgeConfigPath,16_000),taskService!,reviewService!):
        await LocalKnowledgeService.open({storageRoot:setupStartup!.knowledge.storageRoot},taskService!,reviewService!,
          setupStartup!.knowledge.registrations,{automaticReferenceAvailable:true}));
    }
    if(taskAuthoringService&&taskService&&reviewService)integrationExecutionService=await startupTrace.measure("integration-execution-open",()=>LocalIntegrationExecutionService.open(taskAuthoringService!,taskService!,reviewService!));
    if(versionedStartup&&projectConfiguration&&codexSubscription)try {
      task3PlannerRuntime=await verifyTask3ResidentPlannerRuntime();
    }catch{/* The exact planner binary is optional. Keep the planning intake held. */}
    if(versionedStartup&&projectConfiguration)task3Startup=await startupTrace.measure("task3-authoring-open",()=>openTask3AuthoringStartup({
      official:officialReview?.history,configuration:projectConfiguration!,conversations:versionedStartup!.conversations,turnRoot:versionedStartup!.turnRoot,
      masterId:"negi-master",legacyPlanner:versionedStartup!.planner,plannerReadsShareStorage:true,
      planning:{root:task3OwnerRoot!,hostHold:()=>{
        if(task3StorageHeld())return "storage-held";
        if(!codexSubscription)return "subscription-held";
        return task3PlannerRuntime?null:"runtime-held";
      },
        subscription:codexSubscription??undefined,conversations:id=>taskService!.masterConversationAuthority(id),createAdapter:(context,account)=>{
        if(!account)throw Error("Task3 planner requires the original selected account");
        if(!task3PlannerRuntime)throw Error("Task3 planner requires the verified Windows runtime");
        const root=projectConfiguration!.setup.root;
        const launch=createTask3ResidentPlannerLaunch(task3PlannerRuntime,account,root,context.masterId,context.pin.binding.profile.accountRef);
        return createCodexTask3PlannerAdapter(context,{...launch,turnTimeoutMs:180_000,taskTools:task3PlannerTools(context,join(root,"knowledge"))});
      }},
      assertWritable:()=>{if(configurationStartupHeld||storageStartupHeld||storageMaintenance||executionRuntimeHeld&&!openingTaskReaders)throw Error("Task3 authoring storage is held")}}));
    if(task3Startup&&versionedStartup&&taskService){
      const authority=versionedStartup.task3Authority??task3Startup.authoring.authority,tasks=taskService;
      // The indexed history stays readable before a subscription connection is configured.
      // A signed Task3 uses its original isolated runtime and selected account.
      // The resident Master still has its own provider/tool admission gate.
      task3Execution=new Task3ExecutionHost(authority,()=>tasks.task3Admission(authority),executionRuntimeHeld?null:codexSubscription,()=>!task3StorageHeld(),
        undefined,id=>participants?.participantStore.transferredDraft(id)??false);
    }
  }
}catch(error){
  storageStartupHeld=true;setupModelsVerified=false;
  storageStartupHoldReason=taskStartupHoldReason(error);
  // Await started service work before discarding it; do not retry or reopen.
  for(const service of [task3Execution,task3Startup,integrationExecutionService,integrationReviewService,taskService])try{await service?.close()}catch{}
  taskService=null;taskAuthoringService=null;reviewService=null;integrationExecutionService=null;integrationReviewService=null;knowledgeService=null;
  versionedStartup=null;
  task3Startup=null;
  task3Execution=null;
  setupActivationError=startupHoldMessage(storageStartupHoldReason,startupTrace.failurePhase(error),!!setupStartup?.dirtyCheckout);
}
openingTaskReaders=false;
if(setupStartup?.dirtyCheckout&&!storageStartupHeld)setupActivationError="作業フォルダに未コミットの変更があります。変更内容を確認し、Gitの作業状態を整理してからTeamsを再起動してください。";
else if(executionRuntimeHeld&&!storageStartupHeld)setupActivationError="設定済みのCodex実行ファイルが見つかりません。履歴は閲覧できますが、実行は保留しています。";
if(Boolean(process.env.NEGI_RESTORE_ARCHIVE)!==Boolean(process.env.NEGI_RESTORE_SHA256))
  throw Error("NEGI_RESTORE_ARCHIVE and NEGI_RESTORE_SHA256 must be configured together");
const archiveOrigin=process.env.NEGI_RESTORE_ARCHIVE&&projectConfiguration?
  new LocalArchiveOrigin(projectConfiguration,{archivePath:process.env.NEGI_RESTORE_ARCHIVE,archiveSha256:process.env.NEGI_RESTORE_SHA256!}):null;
const archiveOriginApi=createStorageArchiveOriginHttp(archiveOrigin,authConfig,
  process.env.NEGI_MOBILE_ARCHIVE_FOLLOW_UP_ORIGIN?.trim());
// Metadata inspection remains available in explicit maintenance even when the
// production planner is held. It never supplies an execution or release bypass.
if (storageConsole && storageMode === "indexed" && projectSetup && projectConfiguration && setupStartup && bootConfiguration?.schema === "negi-project-configuration/2") {
  const savedConfiguration = bootConfiguration, setup = projectSetup, configurations = projectConfiguration;
  storageConsole.registerMasterTurnInspection({ cwd: setupStartup.config.checkout,
    assertCurrent: async () => { if ((await configurations.current())?.hash !== savedConfiguration.hash) throw Error("Master inspection configuration changed"); },
    configuredAccount: async (model, effort) => {
      const refs = [...new Set(savedConfiguration.modelRegistry.profiles.filter(profile => profile.providerId === "openai" &&
        profile.adapterId === "codex-app-server" && profile.model === model && profile.effort === effort &&
        /^account-[0-9a-f]{64}$/.test(profile.accountRef)).map(profile => profile.accountRef))];
      return refs.length === 1 ? refs[0]! : null;
    },
    inspectProvider: createMasterTurnProviderInspector({ executable: setupStartup.config.executable,
      treeRoot: join(process.env.NEGI_SETUP_ROOT!, "master-inspection-process-trees"),
      accountReference: id => setup.accountReference("openai", id) }) });
}
const storageApi=createStorageHttp(storageConsole,authConfig,storageHost);
const taskAuthoringApi=createTaskAuthoringHttp(taskAuthoringService,authConfig);
const fileBridgeRoot = process.env.NEGI_FILE_BRIDGE_ROOT?.trim();
const fileBridge = fileBridgeRoot && isAbsolute(fileBridgeRoot) ? new TransferService(fileBridgeRoot) : null;
let handoffDestination:import("./orchestration/task3Destination.ts").LocalDestination|undefined;
if(process.env.NEGI_T35_DESTINATION){
  try{
    const {createDestination}=await import("./orchestration/task3Destination.ts");
    handoffDestination=createDestination(await readServiceConfig(process.env.NEGI_T35_DESTINATION),
      ()=>shuttingDown||task3StorageHeld(),codexSubscription??undefined,setupStartup?.authoring.profiles);
  }catch{console.warn("[ebi-team] T3.5 の受信設定を確認できないため、移行先の操作を停止しました。");}
}
let handoffPair:import("./orchestration/task3Pair.ts").Task3Pair|undefined;
if(process.env.NEGI_T35_PAIR && !process.env.NEGI_T35_OFFER && !process.env.NEGI_T35_DESTINATION){
  try{
    const {createPair}=await import("./orchestration/task3Pair.ts");
    const peer=await readServiceConfig(process.env.NEGI_T35_PAIR);
    const held=()=>shuttingDown||task3StorageHeld();
    if(process.env.NEGI_T35_PI_PROFILE){
      if(codexSubscription||projectConfiguration)throw Error("Separate receiver required");
      const {createPiReceiver}=await import("./orchestration/task3PiReceiver.ts");
      handoffPair=await createPiReceiver(peer,await readServiceConfig(process.env.NEGI_T35_PI_PROFILE),held);
    }else handoffPair=createPair(peer,held,task3Execution,codexSubscription??undefined,setupStartup?.authoring.profiles);
  }catch{console.warn("[ebi-team] T3.5 の端末ペア設定を確認してください。");}
}
const task3PlanningApi=createTask3PlanningHttp(task3Startup?.planningService??null,authConfig,
  task3Startup ? readTask3MobileProgress(task3Startup.authoring, task3Execution) : undefined,
  task3Startup ? (taskId, reviewSha256) => readTask3FollowUp(task3Startup.authoring.authority, taskId, reviewSha256) : undefined,
  task3Startup && archiveOrigin ? pin => archiveOrigin.task3FollowUp(pin) : undefined,
  fileBridge ?? undefined, () => participants?.participantStore,handoffDestination,task3Execution??undefined,{pair:handoffPair,official:officialReview,dirtyCheckout:setupStartup?.dirtyCheckout,dirtyProjectIds:setupStartup?.dirtyProjectIds});
const dotsReviewResults = fileBridgeRoot && fileBridge ? new FileBridgeDotsResults(fileBridgeRoot) : null;
const dotsReviewResultsApi = createDotsReviewResultsHttp(dotsReviewResults, authConfig);
const planningOverview = task3Startup?.planningService;
const task3AuthoringApi=createTask3AuthoringHttp(task3Startup?.authoring??null,authConfig,task3Execution,
  dotsReviewResults!==null,fileBridge!==null,createTask3DecisionObserver(process.env.NEGI_DECISIONS_MODE),
  planningOverview?.overview.bind(planningOverview),
  planningOverview ? new DevelopmentExecution(() => participants?.participantStore, planningOverview, Date.now, officialReview?.executionOrigin,handoffPair?.repository) : undefined);
const fileBridgeApi = createFileBridgeHttp(fileBridge, authConfig,
  fileBridgeRoot && fileBridge ? manifest => readDriveTransferReceipts(fileBridgeRoot, manifest) : undefined,
  fileBridgeRoot && fileBridge ? new FileBridgeMuseResults(fileBridgeRoot) : undefined,
  process.env.NEGI_FILE_BRIDGE_SOURCE_ROOT?.trim(),
  fileBridgeRoot && fileBridge ? (task, destination, includeMuseReturn) => previewDriveTransfer(fileBridgeRoot, task, destination, includeMuseReturn) : undefined,
  Boolean(planningOverview),
  fileBridgeRoot && fileBridge ? () => readDriveExchangeDestination(fileBridgeRoot) : undefined);
const task3FileBridgeApi = createTask3FileBridgeHttp(fileBridge, task3Startup ?
  (id, config, review) => readTask3ReviewEvidence(task3Startup!.authoring.authority, id, config, review) : null, authConfig);
const versionedTaskAuthoringApi=createVersionedTaskAuthoringHttp(versionedStartup&&taskService?{
  status:id=>versionedStartup!.authoring.status(id),
  models:async id=>{const view=await versionedStartup!.authoring.models(id);return {...view,mutable:view.mutable&&!executionHeld()}},
  review:(id,override)=>{if(executionHeld())throw Error("V2 contract review is held");return versionedStartup!.authoring.review(id,override)},
  confirm:(id,preview)=>{if(executionHeld())throw Error("V2 contract confirmation is held");return versionedStartup!.authoring.confirm(id,preview)}
}:null,authConfig);
const conversationApi=createConversationHttp(taskService,taskAuthoringService,authConfig);
const accountIdentityApi=createAccountIdentityHttp(accountIdentityService,authConfig);
const residentDiagnosticApi=createResidentDiagnosticHttp(authConfig);
const projectSetupApi=createProjectSetupHttp(projectSetup,authConfig,()=>({legacyConfigured:legacyProjectConfiguration,
  active:!!setupStartup&&!executionHeld()&&!!taskAuthoringService&&!!masterSession&&masterSession.state!=="stopped"&&masterSession.state!=="starting",activationError:setupActivationError,bootHash:versionedStartup?.modelGenerations.activeHash??bootConfiguration?.hash,
  versionedModels:!!versionedStartup&&setupModelsVerified,
  task3PlanningAvailable:!!task3Startup?.planningService&&!task3StorageHeld()}),projectConfiguration,
  async()=>{
    if(codexSubscription){const selected=await codexSubscription.setupModelCatalog();return selected?[selected]:[]}
    return setupModelCatalog?[structuredClone(setupModelCatalog)]:[];
  },async()=>{
    if(!setupStartup||configurationStartupHeld||initialModelSource===null)return {state:"held"};
    try{
      const resident=taskService&&!storageMaintenance
        ?await taskService.masterConversationAuthority("negi-master").resident(setupStartup.config.checkout)
        :await storageConsole!.residentForModelSettings(setupStartup.config.checkout,initialModelSource);
      if(!resident.current)return {state:"none"};
      const original=resident.current.request;
      return {state:"registered",model:original.model,effort:original.effort,providerId:original.provider??resident.current.identity!.modelProvider};
    }catch{return {state:"held"}}
  },versionedStartup?.modelGenerations??null,async()=>{
    const task3Catalogs=await readSetupTask3Catalogs(codexSubscription,verifyTask3ResidentPlannerRuntime);
    const catalogs=setupExecutionCatalog.read(masterSession,
      !!masterSession&&masterSession.state!=="starting"&&masterSession.state!=="stopped"&&!executionHeld());
    for(const catalog of task3Catalogs)if(!catalogs.some(c=>c.hash===catalog.hash))catalogs.push(catalog);
    return catalogs;
  });
const integrationApi=createIntegrationHttp(integrationExecutionService,authConfig);
if(projectConfiguration&&bootConfiguration){
  const admission:ConfigurationAdmission=operation=>{
    if(executionHeld())throw Error("保存・担当モデルの起動条件を確認できないため保留しています。");
    return versionedStartup?versionedStartup.modelGenerations.admitCurrent(operation):projectConfiguration.admit(bootConfiguration.hash,operation);
  };
  taskService?.bindConfigurationAdmission(admission,versionedStartup?operation=>versionedStartup!.modelGenerations.deferAfterTurn(operation):undefined);
  taskAuthoringService?.bindConfigurationAdmission(admission);
  integrationExecutionService?.bindConfigurationAdmission(admission);
}
const taskApi=createTaskHttp(taskService,authConfig,taskAuthoringService!==null,integrationExecutionService!==null,fileBridge!==null);
const knowledgeApi = createKnowledgeHttp(knowledgeService, authConfig);
let policyService: LocalPolicyService | null = null;
if (process.env.NEGI_POLICY_CONFIG && authConfig.token && !executionHeld() &&
    process.env.NEGI_POLICY_SIGNING_SECRET && process.env.NEGI_POLICY_SIGNING_SECRET.length >= 32 &&
    !dotenvKeys().some(key => key.toUpperCase() === "NEGI_POLICY_SIGNING_SECRET")) {
  try {
    const writableRoots = [launchWorkingDirectory, coreStateDirectory(), DEFAULT_CWD,
      ...(taskService?.knowledgeRegistrations().flatMap(row => [row.vault, row.checkout]) ?? []),
      ...(taskAuthoringService?.policyWritableRoots() ?? []),
      ...(reviewService?.knowledgeWritableRoots() ?? [])];
    const configPath = await realpath(process.env.NEGI_POLICY_CONFIG);
    const roots = await Promise.all(writableRoots.map(root => realpath(root)));
    if (roots.some(root => { const rel = relative(root, configPath);
      return rel === "" || !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`); })) throw Error("Policy config is model-writable");
    policyService = await LocalPolicyService.open(await readServiceConfig(configPath), roots, process.env.NEGI_POLICY_SIGNING_SECRET);
  } catch { /* Only policy use is held; existing explicit Task profiles remain available. */ }
}
const policyApi = createPolicyHttp(policyService, authConfig, process.env.NEGI_POLICY_CONFIG ? "held" : "unconfigured");
if(policyService)taskService?.connectResearchPolicy(policyService);
const reviewApi = createReviewHttp(reviewService, authConfig);
// spawn する対象コマンド。claude が PATH に無い環境では EBI_COMMAND=bash 等で fallback。
const COMMAND = process.env.EBI_COMMAND ?? "claude";
// config 由来のバックエンド既定（top-level "defaultBackend" / "backends"）。
// listen 前に loadAndApplyBackendSettings() が確定させる（それまでは「既定なし」）。
let backendSettings: BackendSettings = EMPTY_BACKEND_SETTINGS;
// サーバ既定のバックエンド id。優先度は spawn 引数 > 役割(EbiRole.backend) >
// config.defaultBackend > env EBI_BACKEND > "claude"。
// 未実装 id を指定されたら起動前に throw する（黙って claude に落とさない）。
let BACKEND_ID = resolveBackendId({ env: process.env.EBI_BACKEND });
const COMMAND_ARGS = process.env.EBI_ARGS ? process.env.EBI_ARGS.split(" ") : [];
// agent のデフォルト cwd。
// idle 判定しきい値（ms）。出力がこの時間止まったら idle とみなす。
const IDLE_THRESHOLD_MS = Number(process.env.EBI_IDLE_MS ?? 900);
// send_message が ready（入力受付）になるまで待つ最大時間（ms）。超えたら ready timeout。
const READY_WAIT_MS = Number(process.env.EBI_READY_WAIT_MS ?? 30000);
// send_message が「notification 経路の購読確立」を待つ最大時間（ms）。
// spawn 直後は claude 起動→MCP 接続→control-server ブリッジの初回 subscribe まで数秒かかる。
// この時間内に購読が確立しなければ、待たずに従来の PTY 経路（ready 待ち+inject）へフォールバックする。
const SUBSCRIBE_WAIT_MS = Number(process.env.EBI_SUBSCRIBE_WAIT_MS ?? 20000);
// registry のダンプ先。
const stateDirectory = coreStateDirectory();
const DUMP_PATH = coreOutputPath(process.env.EBI_DUMP_PATH ?? join(stateDirectory, "registry.json"));
// 配送イベントの恒久ログ（JSONL）。tty の console だけでは事後追跡できなかった反省から、
// フォールバック・二重購読・滞留・破棄をファイルにも残す。env EBI_DELIVERY_LOG_PATH で変更、
// "off" で無効化（console のみ）。
const DELIVERY_LOG_PATH =
  process.env.EBI_DELIVERY_LOG_PATH === "off"
    ? null
    : coreOutputPath(process.env.EBI_DELIVERY_LOG_PATH ?? join(stateDirectory, "delivery.log"));
configureDeliveryLog(DELIVERY_LOG_PATH);
// 固定エビ（master/supervisor）のライフサイクル恒久ログ（JSONL）。spawn 失敗・短命死・
// crashloop 停止をここに残す（配送ログとは別系統。env EBI_FIXED_EBI_LOG_PATH で変更、"off" で無効）。
const FIXED_EBI_LOG_PATH =
  process.env.EBI_FIXED_EBI_LOG_PATH === "off"
    ? null
    : coreOutputPath(process.env.EBI_FIXED_EBI_LOG_PATH ?? join(stateDirectory, "fixed-ebi.log"));
configureFixedEbiLog(FIXED_EBI_LOG_PATH);
// レート制限使用率（rate_limits）の恒久ログ（JSONL）。statusLine が運んでくる five_hour /
// seven_day の used_percentage を、値が変わったときだけ追記する（in-memory の latest しか
// 持っておらず「先週どれだけ枠を使ったか」を後から追えなかった反省から）。
// env EBI_USAGE_HISTORY_PATH で変更、"off" で無効化。
const USAGE_HISTORY_PATH =
  process.env.EBI_USAGE_HISTORY_PATH === "off"
    ? null
    : coreOutputPath(process.env.EBI_USAGE_HISTORY_PATH ?? join(stateDirectory, "usage-history.jsonl"));
configureUsageHistory(USAGE_HISTORY_PATH);
// master チャット（ui:"chat"）の会話 JSONL。再接続・サーバ再起動後の snapshot 復元に使う。
// env EBI_MASTER_CHAT_LOG_PATH で変更、"off" で無効化（メモリのみ）。
const MASTER_CHAT_LOG_PATH =
  process.env.EBI_MASTER_CHAT_LOG_PATH === "off"
    ? null
    : coreOutputPath(process.env.EBI_MASTER_CHAT_LOG_PATH ?? join(stateDirectory, "master-chat.jsonl"));
// チャット添付（ペースト/ドロップ画像・大きな貼り付け）の保存先。
// 既定は状態ディレクトリの `chat-attachments/`。env EBI_CHAT_ATTACH_DIR で変更できる
//（e2e / スクショ取得では mkdtemp 配下を指してリポジトリを汚さない）。
const CHAT_ATTACH_DIR =
  coreOutputPath(process.env.EBI_CHAT_ATTACH_DIR ?? join(stateDirectory, "chat-attachments"));
const chatAttachments = new ChatAttachmentStore(CHAT_ATTACH_DIR);
// 再アタッチ用スクロールバックのリングバッファ上限（バイト相当・既定 1MB）。
// インライン TUI 化（agent.ts の INLINE_TUI_ENV）以降、ここには代替スクリーンの再描画ノイズでは
// なく「実ログ」が積まれるため、リロード後に十分遡れるよう既定を広げている。
const SCROLLBACK_BYTES = Number(process.env.EBI_SCROLLBACK_BYTES ?? 1024 * 1024);
// 固定エビ config のパス（無ければ固定エビ機能 OFF）。
const CONFIG_PATH = process.env.EBI_CONFIG_PATH ?? coreConfigurationPath("ebi-team.config.json");
// 役割別 MCP config（reply_to_master 等の最小権限）のパス。
// dev（tsx 実行・src 起点）か本番（dist 起点）かを __dirname で判定して既定を選ぶ。
// env EBI_ENGINEER_MCP_CONFIG で明示上書き可（テスト/特殊配置用）。
// ファイル名規約（dev: <role>-control.dev.mcp.json / 本番: <role>-control.mcp.json）は
// 生成側スクリプトと共有するため mcpConfigPath.ts に切り出してある。
const RUNNING_FROM_SRC = isRunningFromSrc(__dirname);
function defaultMcpConfigPath(mcpRole: McpConfigRole): string {
  return mcpConfigPathFor(mcpRole, { fromSrc: RUNNING_FROM_SRC, baseDir: process.cwd(), stateDirectory });
}
// master 分も同じ仕組みで持つ（2026-08-12: master だけ config 手書きだったため npm start で
// 存在しない .dev パスを指し、claude が起動即死 → crashloop 停止していた。fixedEbi.ts の
// applyMasterMcpConfig が spawn 時にこの値を付与する）。
const ROLE_MCP_CONFIG: Record<McpConfigRole, string> = {
  engineer: process.env.EBI_ENGINEER_MCP_CONFIG ?? defaultMcpConfigPath("engineer"),
  master: process.env.EBI_MASTER_MCP_CONFIG ?? defaultMcpConfigPath("master"),
};
// --dangerously-load-development-channels に渡す channel 指定子は backends/claude.ts が持つ
// （EBI_CONTROL_CHANNEL_SPEC）。付与条件も含めてバックエンド実装に閉じている。

/**
 * backend 別の追加起動引数。EBI_ARGS は claude 向けの設定なので非 claude には渡さず、
 * `EBI_CODEX_ARGS` を使う（フラグ体系が違うため取り違えると即起動失敗になる）。
 */
/** 空文字を「未指定」として扱う（config / 役割の defaultModel は空文字を許容するため）。 */
function nonEmpty(v: string | null | undefined): string | null {
  return v != null && v !== "" ? v : null;
}

function extraArgsForBackend(id: BackendId): string[] {
  if (id === DEFAULT_BACKEND_ID) return [...spawnConfig.args];
  const raw = process.env[`EBI_${id.toUpperCase()}_ARGS`];
  return raw ? raw.split(" ").filter((a) => a.length > 0) : [];
}

/**
 * 制御MCP（ebi-control）の中立表現。設定ファイルではなく**起動引数に焼く** backend
 * （codex の `-c mcp_servers.*`）が使う。生成規約は scripts/gen-master-mcp.mjs と同じ
 * （dev = tsx で src、本番 = node で dist）。
 * EBI_ID をここで焼くのは、codex では pty env 継承だけに頼れないため（PoC の起動形も同じ）。
 */
function controlMcpSpecFor(mcpRole: McpConfigRole, agentId: string): ControlMcpSpec {
  const root = process.cwd();
  // dev（src 起点）でも `npx tsx` ではなく **同じ node バイナリ ＋ tsx ローダ**で起動する。
  // npx は解決に数秒かかり、codex の MCP 起動待ちに間に合わずツールが使えないまま
  // セッションが始まる（= reply_to_master が飛ばない静かな故障。PR-D の e2e で実測）。
  const server = RUNNING_FROM_SRC
    ? {
        command: process.execPath,
        args: ["--import", "tsx", join(root, "src/mcp/control-server.ts")],
      }
    : { command: "node", args: [join(root, "dist/server/mcp/control-server.js")] };
  return {
    name: EBI_CONTROL_MCP_NAME,
    command: server.command,
    args: server.args,
    cwd: root,
    env: {
      EBI_CONTROL_URL: `http://${HOST}:${PORT}`,
      EBI_MCP_ROLE: mcpRole,
      EBI_ID: agentId,
      EBI_CONFIG_PATH: resolve(CONFIG_PATH),
      // channel 注入非対応の backend は PTY 注入で受けるため、購読ループは回さない。
      EBI_NOTIFY_SUBSCRIBE: "off",
    },
  };
}

const spawnConfig: SpawnConfig = {
  command: COMMAND,
  args: COMMAND_ARGS,
  idleThresholdMs: IDLE_THRESHOLD_MS,
  scrollbackBytes: SCROLLBACK_BYTES,
  // 起動ゲート自動応答の許可リスト（正確値）。組込みを初期値に持ち、起動時に
  // ebi-team.config.json の devChannelsAllowlist をマージする（loadAndApplyDevChannelsAllowlist）。
  // Registry は本オブジェクト参照を保持するため、listen 前のマージが後続の spawn に反映される。
  devChannelsAllowlist: [...BASE_ALLOWED_DEV_CHANNELS],
};

// notification 注入方式（mcp notifications/claude/channel）の郵便受け。
// 各エビの制御MCP ブリッジ（src/mcp/control-server.ts）が /control/subscribe に long-poll し、
// ここに push されたメッセージを受け取って自分のセッションへ notification として注入する。
//
// liveness window（配送ゲート判定）は「ブリッジの long-poll timeout ＋ 再接続の余裕」を満たす
// 必要がある。ブリッジ側 EBI_SUBSCRIBE_TIMEOUT_MS（既定 25s）を上げた場合はこちらも
// EBI_LIVENESS_WINDOW_MS で合わせて上げること（下回るとライブなブリッジを誤って dead 判定する）。
const LIVENESS_WINDOW_MS =
  Number(process.env.EBI_LIVENESS_WINDOW_MS) || Mailbox.DEFAULT_LIVENESS_WINDOW_MS;
// 購読所有権の失効時間（ms）。所有者の long-poll がこの時間 1 度も張り直されなければ、
// 別トークンの購読者が引き継げる（正当な再接続の救済。既定 30s < long-poll 25s の 2 周期）。
const SUBSCRIBER_TAKEOVER_MS =
  Number(process.env.EBI_SUBSCRIBER_TAKEOVER_MS) || Mailbox.DEFAULT_SUBSCRIBER_TAKEOVER_MS;
const mailbox = new Mailbox(LIVENESS_WINDOW_MS, SUBSCRIBER_TAKEOVER_MS);

const registry = new Registry(spawnConfig, DUMP_PATH, mailbox);

// 固定エビ（master/supervisor）の自動起動・自動再起動マネージャ。
// config が無ければ start() に空配列が渡るだけで何も起きない。
const fixedEbi = new FixedEbiManager(registry);

// 監督・要約（既定 OFF）。OFF / キー無しなら enabled=false で API は一切呼ばない。
// 監督・要約エンジン（ワンショット）。既定は claude/haiku。
// config の supervisor 固定エビが backend=gemini なら、起動直前に同じ backend/model へ差し替える
// （loadAndApplySupervisorEngine）。let なのはその 1 点のためだけ。
let supervisor = new Supervisor();

// 使用状況（usage）ストア。各エビの statusLine が /control/usage に POST してくる
// cost/context/model と、アカウント単位の rate_limits を最新値で保持する。
const usageStore = new UsageStore();

// viewer（読み取り専用の md/txt プレビュー）コレクション。master の open_viewer で開き、
// クライアントは registry サイドバーに合成行として出す。プロセスは持たない。
// viewers.json（open 中の viewer の永続化先）。再起動後に同じタブを復元するために使う。
const VIEWERS_PATH = coreOutputPath(process.env.EBI_VIEWERS_PATH ?? join(stateDirectory, "viewers.json"));
const viewerRegistry = new ViewerRegistry({ storePath: VIEWERS_PATH });

// ===== 接続中の WebSocket クライアント集合 =====
const clients = new Set<WebSocket>();

// broadcast した notice の直近履歴。新規接続時に replay して「開いた時には消えている」を防ぐ
// （固定エビの再起動 / crashloop 停止通知は起動から十数秒で流れ終わるため）。
// EBI_NOTICE_BUFFER_SIZE=0 で無効化できる。
const NOTICE_BUFFER_SIZE = Number(
  process.env.EBI_NOTICE_BUFFER_SIZE ?? DEFAULT_NOTICE_BUFFER_SIZE,
);
const noticeBuffer = new NoticeBuffer(
  Number.isFinite(NOTICE_BUFFER_SIZE) ? NOTICE_BUFFER_SIZE : DEFAULT_NOTICE_BUFFER_SIZE,
);

// ===== per-pane 購読（output の購読制）=====
// 各 WS 接続が「どの agent の output を受け取るか」を保持する。
// output はこの集合に含まれる agent の分だけ各接続へ送る。
// MVP ではクライアントが表示中の全 agent を購読するため実挙動は全配信と同じだが、
// 将来 per-pane に絞れるようサーバ側にフィルタの土台を入れておく。
const subscriptions = new WeakMap<WebSocket, Set<string>>();

function subsOf(ws: WebSocket): Set<string> {
  let set = subscriptions.get(ws);
  if (!set) {
    set = new Set<string>();
    subscriptions.set(ws, set);
  }
  return set;
}

function send(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(msg: ServerMessage): void {
  // notice は直近分をリングバッファに残す（接続前に流れた通知を新規接続へ replay するため）。
  if (msg.type === "notice") noticeBuffer.push(msg.id, msg.text);
  const text = JSON.stringify(msg);
  for (const ws of clients) {
    if (ws.readyState === WebSocket.OPEN) ws.send(text);
  }
}

/** 指定 agent の output を、その agent を購読している接続にだけ配信する。 */
function broadcastOutput(id: string, data: string): void {
  const text = JSON.stringify({ type: "output", id, data } satisfies ServerMessage);
  for (const ws of clients) {
    if (ws.readyState !== WebSocket.OPEN) continue;
    if (subsOf(ws).has(id)) ws.send(text);
  }
}

function broadcastRegistry(): void {
  broadcast({ type: "registry", agents: registry.list() });
}

/** 現在の使用状況スナップショットを全クライアントへ broadcast する。 */
function broadcastUsage(): void {
  broadcast(usageStore.snapshot());
}

// ===== コンテキスト枯渇ガード（context-guard）=====
// master のコンテキスト使用率を監視し、自動 compact に食われて PM 文脈が消える前に「促す」。
// **compact も /clear もサーバは実行しない**（既存方針どおり促すだけ）。設計は
// docs/plans/context-guard-plan.md。判定本体は contextGuard.ts の純粋ステートマシン。
const contextGuardConfig = contextGuardConfigFromEnv();
const contextGuard = new ContextGuard(contextGuardConfig, (n) => onContextGuardNotice(n));

/**
 * ガードの発火を 2 経路へ流す（ボス裁定 X-2）:
 *  - ebi-team UI の notice（NoticeBuffer に載るので、通知時にブラウザを開いていなくても replay される）
 *  - master セッションへの inject（master は notifySubscribe:false ＝ PTY 注入固定で最も堅い）
 * 発火履歴はデバッグ用に info ログへ残す。
 */
function onContextGuardNotice(n: GuardNotice): void {
  console.info(
    `[context-guard] fire kind=${n.kind} level=${n.level} pct=${n.usedPct ?? "null"} ` +
      `quiescent=${n.quiescent} busyDynamic=${n.busyDynamic} target=${contextGuardConfig.targetId}`,
  );
  broadcast({ type: "notice", id: "context-guard", text: n.text });
  // 到達確認（ACK 待ち）を含むため async。促すだけの通知なので投げっぱなしにする。
  void registry
    .reverseInject("context-guard", contextGuardConfig.targetId, n.text, "reply")
    .then((result) => {
      if (result.delivered.length === 0 && result.rejected.length > 0) {
        console.warn(
          `[context-guard] ${contextGuardConfig.targetId} への通知を配信できませんでした: ` +
            `${result.rejected[0]?.reason}（UI notice には出ています）`,
        );
      }
    })
    .catch((err) => {
      console.warn("[context-guard] 通知の配信中にエラー:", err);
    });
}

/** usage 取り込みのたびに呼ぶ。監視対象の最新 usage だけをガードへ渡す。 */
function observeContextGuard(ebiId: string): void {
  if (!contextGuardConfig.enabled) return;
  if (ebiId !== contextGuardConfig.targetId) return;
  const target = usageStore.snapshot().agents.find((a) => a.id === contextGuardConfig.targetId);
  if (!target) return;
  try {
    contextGuard.observe(target, registry.list());
  } catch (err) {
    // 監視の失敗で usage 取り込み自体を壊さない（best-effort）。
    console.warn("[context-guard] 判定中にエラー:", err);
  }
}

// ===== master チャット（ui:"chat"）=====
// ui:"chat" の master は PTY を一切起動せず、MasterBrain（ヘッドレス CLI）を抱えた
// MasterSession で動く。ui 未指定/terminal のときはこの変数が null のままで、
// 既存の PTY 経路と**完全に同一**の外形になる（設計書 §6.1）。
let masterSession: MasterSession | null = null;
taskService?.subscribeResults(results => {
  broadcast({ type: "taskResults", results: results.slice(-20).reverse() });
  for (const result of results) masterSession?.notifyTaskResult(result);
});
let startupResultsRecovered = false;
if (taskService) {
  try { await startupTrace.measure("result-recovery",()=>taskService!.recoverResultNotifications()); startupResultsRecovered = true; }
  catch { broadcast({ type: "notice", id: "task-results", text: "Taskの結果通知を復元できません。Task画面で現在の状態を確認してください。" }); }
}

/** MasterSession を作って起動し、registry へ chat 配送先として登録する。 */
async function startMasterChatSession(spec: FixedEbiSpec, setupOptions?:ReturnType<typeof codexMasterLaunchOptions>): Promise<void> {
  // Configuration admission can finish after shutdown captured the current
  // session. Do not create a late session outside that stop operation.
  if(shuttingDown)throw Error("サーバーの終了中は統括を起動できません。");
  if(configurationStartupHeld||storageStartupHeld||storageMaintenance)throw Error("Storage or configuration requires reconciliation before starting a Master");
  const codexReadOnly = setupOptions ?? (spec.brain === "codex"
    ? codexMasterLaunchOptions({ masterId: spec.id, model: spec.launch.model, extraArgs: spec.extraArgs })
    : null);
  if(managedTasksOnly&&(spec.kind!=="master"||spec.ui!=="chat"||spec.brain!=="codex"||!codexReadOnly))
    throw Error("Task環境の統括には、共有実行枠を使うCodexチャットを設定してください。");
  if (codexReadOnly && !taskService)
    throw new Error("Codex chat master requires NEGI_TASK_CONFIG for shared turn admission");
  // config の args に --mcp-config を手書きしている場合はそちらを尊重する
  //（applyMasterMcpConfig と同じ方針。二重指定を作らない）。
  const hasManualMcp = spec.extraArgs.includes("--mcp-config");
  const session = new MasterSession({
    id: spec.id,
    brainId: spec.brain,
    cwd: spec.launch.cwd,
    model: spec.launch.model,
    permissionMode: codexReadOnly ? "plan" : spec.permissionMode,
    systemPrompt: spec.launch.systemPrompt ?? null,
    mcpConfigPath: codexReadOnly || hasManualMcp ? null : ROLE_MCP_CONFIG.master,
    extraArgs: codexReadOnly ? [] : spec.extraArgs,
    logPath: MASTER_CHAT_LOG_PATH,
    registeredConversations: Boolean(codexReadOnly && storageMode === "indexed"),
    ...(codexReadOnly ? { createBrain: () => {
      const executionObservation=setupOptions?setupExecutionCatalog.begin(session):null;
      return new CodexAppServerBrain({ ...codexReadOnly, startupTrace,
      ...(setupOptions ? {accountReference:(opaqueAccountId:string)=>projectSetup!.accountReference("openai",opaqueAccountId),onCatalogObservation:(models,accountRef,execution)=>{
        try{setupModelCatalog=savedSetupCodexCatalog(models,new Date().toISOString(),accountRef)}catch{setupModelCatalog=null}
        executionObservation!.observe(execution,accountRef,new Date().toISOString());
      }} : {}),
      ...(versionedStartup?{plannerProvenance:task3Startup?.router??versionedStartup.planner,admitModelCatalog:versionedStartup.admitModelCatalog,
        withModelGeneration:operation=>versionedStartup!.modelGenerations.withCurrentTurn(operation)}:{}),
      admission: taskService!.masterTurnAdmission(spec.id, storageMode === "indexed" ? { resident: true } : undefined),
      ...(storageMode === "indexed" ? { conversations: taskService!.masterConversationAuthority(spec.id), masterId: spec.id } : {}),
      ...(taskService ? { taskTools: (()=>{
        const tools=registeredTaskTools(taskService,spec.id,taskAuthoringService?{
          service:taskAuthoringService,planner:{model:spec.launch.model??"",effort:codexReadOnly.effort}}:undefined);
        if(versionedStartup){
          tools.definitions=tools.definitions.filter(tool=>
            !["negi_propose_task_decomposition","negi_propose_resolution_task"].includes(tool.name));
          const allowedNames=new Set(tools.definitions.map(tool=>tool.name));
          tools.limits=Object.fromEntries(Object.entries(tools.limits??{}).filter(([name])=>allowedNames.has(name)));
        }
        return tools;
      })() } : {}) }); } } : {}),
    handlers: {
      onEvent: (id, envelope) => {
        broadcast({ type: "chatEvent", id, seq: envelope.seq, ts: envelope.ts, event: envelope.event });
      },
      onState: (id, state, pending) => {
        if(setupOptions&&state==="stopped")setupExecutionCatalog.invalidate(session);
        broadcast({ type: "chatState", id, state, pending, threadId: masterSession?.currentThreadId ?? null });
        // registry の status（idle/busy）にも写るので一覧を更新する。
        broadcastRegistry();
      },
      onNotice: (id, text) => broadcast({ type: "notice", id, text }),
      onUsage: (id, usage) => {
        // statusLine の代替。UsageStore を経由して WS usage と contextGuard に載せる。
        usageStore.updateFromChat(id, usage);
        broadcastUsage();
        observeContextGuard(id);
      },
      onRateLimits: (id, limits) => {
        usageStore.updateRateLimits(id, limits);
        broadcastUsage();
      },
      onRegistryChange: () => broadcastRegistry(),
    },
  });
  masterSession = session;
  registry.setChatTarget(spec.id, {
    record: () => session.record(),
    deliver: (input) => session.deliverFromEbi(input),
  });
  broadcastRegistry();
  logFixedEbi({
    event: "master-chat-start",
    level: "info",
    msg:
      `起動: ${spec.id} (master/chat) brain=${spec.brain} model=${spec.launch.model ?? "-"} ` +
      `cwd=${spec.launch.cwd}`,
    id: spec.id,
    kind: spec.kind,
    brain: spec.brain,
    cwd: spec.launch.cwd,
    args: spec.extraArgs,
  });
  if(setupOptions)await startupTrace.measure("master-provider-ready",()=>startConfirmedSetupMaster(session));else await session.start();
  if(shuttingDown)return;
  if (taskService) {
    try {
      // Consume the startup hydration allowance once. Later Master restarts
      // retain fresh recovery, and any intervening failed result publication
      // also forces recovery before this historical display.
      const useStartupRecovery = startupResultsRecovered; startupResultsRecovered = false;
      const results = await startupTrace.measure("master-results-display",()=>useStartupRecovery ? taskService!.resultNotificationsAfterRecovery() : taskService!.resultNotifications());
      for (const result of results) session.notifyTaskResult(result);
    } catch {
      broadcast({ type: "notice", id: session.id, text: "Taskの結果通知を復元できません。Task画面で現在の状態を確認してください。" });
    }
  }
}

/** 接続直後の chat 復元（state ＋ 直近の会話）。chat master が居ないときは何もしない。 */
function sendChatSnapshot(ws: WebSocket): void {
  const session = masterSession;
  if (!session) return;
  send(ws, { type: "chatState", id: session.id, state: session.state, pending: session.pendingCount, threadId: session.currentThreadId });
  const snap = session.snapshot();
  send(ws, { type: "chatSnapshot", id: session.id, events: snap.events, hasMore: snap.hasMore, threadId: session.currentThreadId });
}

const conversationRequestsInFlight = new Set<string>();
async function sendConversationStatus(ws: WebSocket, id: string, requestId: string, fallback?: string): Promise<void> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId) ||
      storageMode !== "indexed" || !storageConsole?.supportsMaster(id)) {
    send(ws, { type: "error", text: "会話の確認要求または登録が不正です。" }); return;
  }
  try {
    const { result, ownerPending } = await storageConsole.conversationStatus(requestId);
    send(ws, { type: "chatConversationResult", id, requestId,
      state: !result ? (ownerPending || conversationRequestsInFlight.has(id + ":" + requestId) ? "attention" : "missing") : result.stage === "completed" && !result.exclusionHeld ? "completed" :
        result.stage === "cancelled" && !result.exclusionHeld ? "cancelled" : "attention",
      oldThreadId: result?.request.oldThreadId ?? null, newThreadId: result?.identity?.threadId ?? null,
      reason: result?.reason ?? fallback ?? (!result ? ownerPending || conversationRequestsInFlight.has(id + ":" + requestId)
        ? "会話の作成を確認しています。同じ要求IDを保持しています。" : "会話の作成記録はありません。現在の会話を確認してください。" : null) });
  } catch {
    send(ws, { type: "chatConversationResult", id, requestId, state: "attention", oldThreadId: null, newThreadId: null,
      reason: "会話の作成結果を照合できません。同じ要求を保持して確認してください。自動では再作成しません。" });
  }
}

/** chat 系 WS メッセージの宛先解決。id 違い/未起動は error を返して null。 */
function chatSessionFor(ws: WebSocket, id: string): MasterSession | null {
  const session = masterSession;
  if (!session || session.id !== id) {
    send(ws, { type: "error", text: `チャット対象の master が見つかりません: ${id}` });
    return null;
  }
  return session;
}

/** `chatHistory`（過去ログのページング）。 */
function handleChatHistory(ws: WebSocket, msg: ChatHistoryMessage): void {
  const session = chatSessionFor(ws, msg.id);
  if (!session) return;
  const snap = session.snapshot({
    ...(msg.before === undefined ? {} : { before: msg.before }),
    ...(msg.limit === undefined ? {} : { limit: msg.limit }),
  });
  send(ws, { type: "chatSnapshot", id: session.id, events: snap.events, hasMore: snap.hasMore });
}

/** 現在の viewer 一覧を全クライアントへ broadcast する（open/close 時）。 */
function broadcastViewers(): void {
  broadcast({ type: "viewers", viewers: viewerRegistry.list() });
}

/**
 * worktree 由来 agent の kill/exit 後に git worktree を remove する。
 * 未コミット変更等で remove が失敗した場合は **force せず**、残置して notice で通知する
 * （データ保護優先）。成功時も通知する。
 */
async function cleanupWorktree(id: string, meta: WorktreeMeta): Promise<void> {
  try {
    const result = await removeWorktree(meta.repo, meta.path);
    if (result.removed) {
      broadcast({ type: "notice", id, text: `worktree を削除しました: ${meta.path}` });
    } else {
      broadcast({
        type: "notice",
        id,
        text: `未コミット変更等のため worktree を残置しました（${meta.path}）: ${result.reason ?? "理由不明"}`,
      });
    }
  } catch (err) {
    broadcast({ type: "notice", id, text: `worktree 削除中にエラー: ${(err as Error).message}` });
  }
}

// Agent 由来イベントは全クライアントへブロードキャストする
// （どのペインがどの agent を見ているかはクライアント側でフィルタする）。
const handlers: AgentHandlers = {
  onData(id, data) {
    // output は購読している接続にだけ配信する（per-pane 購読）。
    broadcastOutput(id, data);
  },
  onStatus(id, status: AgentStatus) {
    registry.touch();
    broadcast({ type: "status", id, status });
  },
  onExit(id, exitCode) {
    // プロセスが自然終了したら registry からも除去する。
    // worktree 由来ならクリーンアップ用にメタを除去前に控えておく。
    const meta = registry.worktreeMetaOf(id);
    // 固定エビかどうかは「マネージャの管理対象か」で判定する
    // （remove で Agent が消える前に控える）。
    const managed = fixedEbi.manages(id);
    registry.remove(id);
    // 静かな故障の作り直し用に控えた spawn 引数も破棄する（作り直し経路は remove の前に
    // 自分で取り出して delete 済みなので、ここで消えるのは通常終了ぶんだけ）。
    ackRespawnParams.delete(id);
    broadcast({ type: "exited", id, exitCode });
    broadcastRegistry();
    if (meta) void cleanupWorktree(id, meta);
    // 固定エビなら自動再起動を予約する（crashloop 時はマネージャ側で停止）。
    if (managed) fixedEbi.onExit(id, handlers);
  },
  onNotice(id, text) {
    broadcast({ type: "notice", id, text });
  },
  onAckFailure(id, reason) {
    // 役割プロンプト ACK の「静かな故障」検知（codex）。kill →同一 id・同一引数で 1 回だけ
    // 作り直す。投げっぱなし（spawn の応答を待たせない）にするが、例外は握り潰さない。
    void handleAckFailure(id, reason).catch((err) => {
      console.error(`[ebi-team] [${id}] 静かな故障の再 spawn 処理で例外:`, err);
      broadcast({
        type: "notice",
        id,
        text: `${id} の作り直しに失敗しました: ${(err as Error).message}`,
      });
    });
  },
  onFinalReport(id, report) {
    // [C] 最終報告の自動転送。エビが reply_to_master を呼ばずに最終メッセージへ
    // `imagegen_result:` 等を書いて idle になった場合に Agent から呼ばれる。
    // 本文ごと master へ [reply] で届ける（B と違い、master が read_scrollback する必要が無い）。
    const text = buildFinalReportRelayText(id, report);
    void registry
      .reverseInject(id, "master", text, "reply")
      .then((result) => {
        if (result.delivered.length === 0 && result.rejected.length > 0) {
          console.warn(
            `[ebi-team] 最終報告の自動転送に失敗（${id}）: ${result.rejected[0]?.reason}`,
          );
          broadcast({
            type: "notice",
            id,
            text: `最終報告の自動転送に失敗しました: ${result.rejected[0]?.reason}`,
          });
        }
      })
      .catch((err) => {
        console.error(`[ebi-team] [${id}] 最終報告の自動転送で例外:`, err);
      });
  },
  onIdleNotify(id) {
    // [B] idle 自動通知（保険）。busy→idle のエッジで、master/supervisor 以外かつ
    // ready 済みのエビが「直近に A の明示リプライ無し・クールダウン超過」のとき Agent から
    // 呼ばれる。本文抽出はせず「待機に入った／read_scrollback で確認可」の軽い通知だけ送る。
    // reverseInject は到達確認（ACK 待ち）を含むため async。保険通知なので投げっぱなしにする。
    void registry
      .reverseInject(
        id,
        "master",
        "待機に入りました。詳細は read_scrollback で確認できます。",
        "idle",
      )
      .then((result) => {
        if (result.delivered.length === 0 && result.rejected.length > 0) {
          // master が居ない等で配信不能でも致命ではない（保険の通知なので notice のみ）。
          console.warn(`[ebi-team] idle 自動通知の配信不可（${id}）: ${result.rejected[0]?.reason}`);
        }
      });
  },
};

// ===== HTTP サーバ（本番ビルドの静的配信。dev は Vite が担当）=====
// emit 後の構成: dist/server/server/index.js → クライアントは dist/client。
const CLIENT_DIST = join(__dirname, "..", "..", "client");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

// 127.0.0.1 限定の制御API（master 仲介の stdio 制御MCP から叩く）。
// inject はここで registry.resolveAndInject をラップする（WS 経由と同ロジック）。
const controlApi = createControlApi({
  registry,
  spawnAgent,
  inject: (to, from, message) => registry.resolveAndInject(to, from, message),
  sendMessage,
  broadcastRegistry,
  summarize: summarizeAgent,
  ingestUsage: (ebiId, json) => {
    usageStore.update(ebiId, json);
    // 更新のたびに全クライアントへ最新スナップショットを配信する。
    broadcastUsage();
    // コンテキスト枯渇ガード（監視対象は既定 master）。判定は同期・通知は onNotice 経由。
    observeContextGuard(ebiId);
  },
  // 各エビの制御MCP ブリッジが自分宛メッセージを long-poll 購読するための経路。
  // 初回購読の確立はサーバログに出す（notification 経路が生きているかの観測点）。
  subscribe: async (id, timeoutMs, opts) => {
    // 二重購読（同一 id を別プロセスが名乗る）をここで検出・拒否する。
    // 旧実装は互いを蹴り出し合い、push の瞬間に座っていた方へ coin flip で配送していた
    // （幽霊プロセスが master 宛の約半分を横取りした実障害の直接原因）。
    const claim = mailbox.claimSubscriber(id, opts?.token);
    if (!claim.ok) {
      logDelivery({
        event: "duplicate-subscriber",
        msg:
          `id=${id} への二重購読を拒否（先着 token=${claim.holder.token} が保持中・` +
          `拒否 ${claim.holder.rejected} 回目）。同じ EBI_ID を名乗る別プロセスが居ないか確認すること`,
        id,
        rejectedToken: opts?.token ?? null,
        holder: claim.holder,
      });
      return { rejected: { reason: claim.reason, holder: claim.holder } };
    }
    if (claim.mode === "claimed") {
      console.log(`[ebi-team] notification 購読が確立: id=${id} token=${opts?.token ?? "(未提示)"}`);
    } else if (claim.mode === "takeover") {
      logDelivery({
        event: "subscriber-takeover",
        level: "info",
        msg:
          `id=${id} の購読を引き継ぎ（旧 token=${claim.previousToken} が ` +
          `${SUBSCRIBER_TAKEOVER_MS}ms 無音 → 新 token=${opts?.token}）`,
        id,
        previousToken: claim.previousToken ?? null,
        token: opts?.token ?? null,
      });
    } else if (claim.mode === "untracked" && !mailbox.everSubscribed(id)) {
      console.log(`[ebi-team] notification 購読が確立: id=${id}（token 未提示・二重購読検出は無効）`);
    }
    const messages = await mailbox.subscribe(id, timeoutMs, opts);
    return { messages };
  },
  // master の open_viewer からの viewer 追加。登録後に viewers を broadcast する。
  openViewer: async (path, title) => {
    const rec = await viewerRegistry.open({ path, title });
    broadcastViewers();
    return rec;
  },
  // 画像 viewer のバイナリ配信（クライアントの <img src="/control/viewer-file?id=..."> が叩く）。
  readViewerFile: (id) => viewerRegistry.readImage(id),
  // チャット添付（PR-M4）。chat モードの master が居ないときは受け付けない
  //（ui:"terminal" 構成に新しい書き込み口を作らない）。
  saveChatAttachment: async (bytes, mediaType) => {
    if (!masterSession) throw new Error('チャット添付は ui:"chat" の master が居るときだけ使えます');
    return chatAttachments.save(bytes, mediaType);
  },
  readChatAttachment: async (name) => (masterSession ? chatAttachments.read(name) : null),
  // master がチャットへ共有する画像（PR-M10）。許可ルート検証（open_viewer と同一）→
  // 保管庫へコピー → トランスクリプトへ載せる。chat master が居ない構成では null を返し、
  // 制御API 側が open_viewer へ自動フォールバックする（ツールを失敗させない・裁定 Q-4）。
  shareChatImage: async (path, title, caption) => {
    const session = masterSession;
    if (!session) return null;
    const image = await shareChatImage(
      path,
      { title: title ?? null, caption: caption ?? null },
      {
        roots: viewerRegistry.getRoots(),
        maxBytes: viewerRegistry.limits.maxBytes,
        maxImageBytes: viewerRegistry.limits.maxImageBytes,
        save: (bytes, mediaType) => chatAttachments.save(bytes, mediaType),
      },
    );
    session.shareImage([image]);
    return image;
  },
  // 承認/質問（PR-M5）。claude の --permission-prompt-tool → 制御MCP → ここ。
  // ボスが UI で答えるまで resolve しない（未応答は待ち続ける・自動拒否しない）。
  requestChatPermission: async (req, signal) => {
    if (!masterSession) throw new Error('承認 UI は ui:"chat" の master が居るときだけ使えます');
    return masterSession.handlePermissionRequest(
      { toolName: req.toolName, input: req.input, toolUseId: req.toolUseId },
      signal,
    );
  },
});

/** HTML を期待するリクエスト（ブラウザ遷移）かを Accept ヘッダで大まかに判定する。 */
function wantsHtml(req: IncomingMessage): boolean {
  const accept = req.headers["accept"];
  return typeof accept === "string" && accept.includes("text/html");
}

async function serveHttp(req: IncomingMessage, res: ServerResponse) {
  if (intake.stopped) { res.writeHead(503); res.end(); return; }
  let url: URL;
  try { url = new URL(req.url ?? "/", "http://127.0.0.1"); }
  catch { res.writeHead(400); res.end(); return; }
  const urlPath = url.pathname;

  // ---- ログイン導線（認証ゲートより前・常に到達可能）----
  // GET /login: トークン入力ページを返す。POST /login: 照合して Cookie を発行する。
  if (urlPath === "/login" && (req.method ?? "GET") === "GET") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(loginPageHtml(url.searchParams.get("returnTo") ?? "/"));
    return;
  }
  if (urlPath === "/login" && req.method === "POST") {
    // レート制限（ブルートフォース対策）。ブロック中は 429。
    const rl = checkRateLimit(req);
    if (rl.blocked) {
      res.writeHead(429, {
        "Content-Type": "application/json; charset=utf-8",
        "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)),
      });
      res.end(JSON.stringify({ error: "too many attempts" }));
      return;
    }
    let token = "";
    try {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const parsed = JSON.parse(Buffer.concat(chunks).toString() || "{}");
      token = typeof parsed?.token === "string" ? parsed.token : "";
    } catch {
      token = "";
    }
    // token 未設定運用（authConfig.token=null）ではログインは常に失敗させる
    // （非 loopback は安全側デフォルトで拒否のため、cookie を配っても意味がない）。
    if (authConfig.token && tokenMatches(token, authConfig.token)) {
      recordSuccess(req);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": buildAuthCookie(authConfig.token),
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    recordFailure(req);
    await delay(FAILURE_DELAY_MS);
    res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "invalid token" }));
    return;
  }

  await intake.serve(req, res, url);
}

async function serveApplication(req: IncomingMessage, res: ServerResponse, url: URL) {
  const urlPath = url.pathname;
  const loopback = isLoopback(req);
  // Reviews require an authenticated browser cookie, even on loopback.
  if (await archiveOriginApi(req, res, url)) return;
  if (await storageApi(req, res, url)) return;
  if (await residentDiagnosticApi(req, res, url)) return;
  if (await projectSetupApi(req, res, url)) return;
  if (await accountIdentityApi(req, res, url)) return;
  if (await codexSubscriptionApi(req, res, url)) return;
  if (await fileBridgeApi(req, res, url)) return;
  if (await task3FileBridgeApi(req, res, url)) return;
  if (await dotsReviewResultsApi(req, res, url)) return;
  if (await task3PlanningApi(req, res, url)) return;
  // Task3 validates its own provider and signed assignment; legacy model readiness is separate.
  const taskMutationHeld = /^\/api\/task-plans\/v3(?:\/|$)/.test(url.pathname) ? task3StorageHeld() : executionHeld();
  if(taskMutationHeld&&req.method==="POST"&&!url.pathname.endsWith("/stop")&&!/^\/api\/task-plans\/v3\/[^/]+\/pause$/.test(url.pathname)&&(/^\/api\/tasks(?:\/|$)/.test(url.pathname)||/^\/api\/task-plans(?:\/|$)/.test(url.pathname)||/^\/api\/integrations(?:\/|$)/.test(url.pathname))){
    res.writeHead(503,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});res.end(JSON.stringify({error:"担当モデルの接続・利用条件を確認できないため、新しい作業を保留しています。プロジェクト設定を確認してください。"}));return;
  }
  if (await reviewApi(req, res, url)) return;
  if (await knowledgeApi(req, res, url)) return;
  if (await policyApi(req, res, url)) return;
  if (await task3AuthoringApi(req, res, url)) return;
  if (await versionedTaskAuthoringApi(req, res, url)) return;
  if (await taskAuthoringApi(req, res, url)) return;
  if (await conversationApi(req, res, url)) return;
  if (await integrationApi(req, res, url)) return;
  if (await taskApi(req, res, url)) return;

  // ---- 認証ゲート（loopback は常に素通り／非 loopback は token 必須）----
  const auth = authorize(req, loopback, authConfig, url.searchParams);
  if (!auth.ok) {
    if (urlPath.startsWith("/control/")) {
      // 制御API は JSON で 401（内部 MCP からの loopback 呼びはここに来ない）。
      res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    if (wantsHtml(req)) {
      // ブラウザ遷移はログイン画面へ誘導する。
      res.writeHead(302, { Location: "/login" });
      res.end();
      return;
    }
    res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Unauthorized");
    return;
  }

  // 制御API（/control/*）を最優先で処理する。該当すれば静的配信へは進まない。
  if(executionHeld()&&urlPath.startsWith("/control/")){
    res.writeHead(503,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
    res.end(JSON.stringify({error:"保存・起動条件の確認中です。新しい実行・旧ツールの操作を保留しています。"}));return;
  }
  if(managedTasksOnly&&req.method==="POST"&&legacyExecutionControls.has(urlPath)){
    res.writeHead(409,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
    res.end(JSON.stringify({error:managedTaskNotice}));return;
  }
  if (await controlApi(req, res, urlPath, url.searchParams)) return;
  let filePath = join(CLIENT_DIST, normalize(urlPath === "/" ? "/index.html" : urlPath));
  // ディレクトリトラバーサル防止。
  if (!filePath.startsWith(CLIENT_DIST)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  try {
    const body = await readFile(filePath);
    res.writeHead(200, { "Content-Type": MIME[extname(filePath)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    // SPA フォールバック（ビルド未実施でも dev は Vite を使うので問題なし）。
    res.writeHead(404);
    res.end("Not Found（dev では Vite の 5173 番を使ってください）");
  }
}

// ===== WebSocket =====
// HTTP 入口と同じ二段判定でハンドシェイクをゲートする。ここを塞がないと WS だけ
// 素通りしてしまう（plan §7-2）。token は Cookie ebi_auth / ?token= から拾う。
const wss = new WebSocketServer({
  server: httpServer,
  path: "/ws",
  verifyClient: (info, cb) => {
    if (!intake.ready) return cb(false, 503, "Unavailable");
    const req = info.req;
    const loopback = isLoopback(req);
    const query = new URL(req.url ?? "/ws", "http://127.0.0.1").searchParams;
    const auth = authorize(req, loopback, authConfig, query);
    if (auth.ok) {
      cb(true);
    } else {
      cb(false, 401, "Unauthorized");
    }
  },
});

wss.on("connection", (ws) => {
  clients.add(ws);
  // 接続直後にサーバ能力（監督が有効か）を送る。クライアントはこれで要約 UI の出し分けをする。
  send(ws, { type: "capabilities", supervisor: !managedTasksOnly&&supervisor.enabled, reviews: reviewService !== null, tasks: taskService !== null,taskAuthoring:taskAuthoringService!==null&&setupModelsVerified,projectSetup:!!authConfig.token,managedTasksOnly,codexConversations:storageMode==="indexed",conversationAuthority:storageConsole?.registrationSha256 });
  // master が ui:"chat" なら、registry より**先に** state と直近の会話を送る。
  // クライアントは「chatState を受けた id＝chat モードの master」と判定して xterm ペインを
  // 作らない分岐に入るので、registry を先に送ると一瞬だけ PTY ペインが生えてしまう。
  sendChatSnapshot(ws);
  if (taskService) void taskService.resultNotificationSnapshot().then(results => send(ws, { type: "taskResults", results: results.slice(0, 20) })).catch(() => {});
  // 接続直後に現在の registry を送る。
  send(ws, { type: "registry", agents: registry.list() });
  // 接続直後に現在の使用状況スナップショットも送る（ダッシュボードの初期表示用）。
  send(ws, usageStore.snapshot());
  // 接続直後に現在の viewer 一覧も送る（再接続時に開いている viewer を復元するため）。
  send(ws, { type: "viewers", viewers: viewerRegistry.list() });
  // 接続前に broadcast された notice を古い順に replay する（replay:true・当時の ts 付き）。
  // 起動直後に固定エビが crashloop 停止しても、後からブラウザを開いた人が気づけるようにする。
  for (const n of noticeBuffer.list()) {
    send(ws, { type: "notice", id: n.id, text: n.text, ts: n.ts, replay: true });
  }

  ws.on("message", (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as ClientMessage;
    } catch {
      send(ws, { type: "error", text: "不正な JSON です" });
      return;
    }
    handleClientMessage(ws, msg);
  });

  ws.on("close", () => {
    clients.delete(ws);
    subscriptions.delete(ws);
  });
  ws.on("error", () => {
    clients.delete(ws);
    subscriptions.delete(ws);
  });
});

/** subscribe/unsubscribe の id 指定（id 単体 / ids 配列）を正規化する。 */
function idsOf(msg: SubscribeMessage | UnsubscribeMessage): string[] {
  const ids: string[] = [];
  if (msg.id) ids.push(msg.id);
  if (msg.ids) ids.push(...msg.ids);
  return ids;
}

function handleClientMessage(ws: WebSocket, msg: ClientMessage): void {
  if(managedTasksOnly&&["spawn","input","setMode","summarize"].includes(msg.type)){
    send(ws,{type:"error",text:managedTaskNotice});return;
  }
  if(executionHeld()&&["input","setMode","summarize","chatAnswer"].includes(msg.type)){
    send(ws,{type:"error",text:"保存・起動条件の確認中です。新しい入力や実行を保留しています。"});return;
  }
  switch (msg.type) {
    case "spawn": {
      void handleSpawn(ws, msg);
      break;
    }
    case "kill": {
      // 固定エビ（pinned・master/supervisor や minaebi 等の常駐エビ）は削除不可。
      // kill を拒否して notice を返す。
      if (registry.isPinned(msg.id)) {
        send(ws, {
          type: "notice",
          id: msg.id,
          text: "固定エビ（削除不可の常駐エビ）は削除できません",
        });
        break;
      }
      // worktree 由来ならクリーンアップ用にメタを除去前に控える。
      const meta = registry.worktreeMetaOf(msg.id);
      const ok = registry.remove(msg.id);
      if (ok) {
        broadcast({ type: "exited", id: msg.id, exitCode: null });
        broadcastRegistry();
        if (meta) void cleanupWorktree(msg.id, meta);
      } else {
        send(ws, { type: "error", text: `agent が見つかりません: ${msg.id}` });
      }
      break;
    }
    case "input": {
      registry.get(msg.id)?.write(msg.data);
      break;
    }
    case "resize": {
      registry.get(msg.id)?.resize(msg.cols, msg.rows);
      break;
    }
    case "setMode": {
      const ok = registry.setMode(msg.id, msg.mode);
      if (ok) {
        broadcastRegistry();
      } else {
        send(ws, { type: "error", text: `agent が見つかりません: ${msg.id}` });
      }
      break;
    }
    case "subscribe": {
      const set = subsOf(ws);
      for (const id of idsOf(msg)) {
        // 既に購読済みなら scrollback を再送しない（重複防止のガード）。
        // 「初回 subscribe 時のみ」スクロールバックを一括送信する。
        const isNew = !set.has(id);
        set.add(id);
        if (!isNew) continue;
        const agent = registry.get(id);
        if (!agent) continue;
        const scrollback = agent.getScrollback();
        if (scrollback.length > 0) {
          // 順序保証: scrollback を購読集合に入れた「後」かつ live output 配信の前に
          // この接続へ一括送信する。以降の onData→broadcastOutput は scrollback の後に届く。
          send(ws, { type: "scrollback", id, data: scrollback });
        }
      }
      break;
    }
    case "unsubscribe": {
      const set = subsOf(ws);
      for (const id of idsOf(msg)) set.delete(id);
      break;
    }
    case "list": {
      send(ws, { type: "registry", agents: registry.list() });
      break;
    }
    case "summarize": {
      void handleSummarize(ws, msg.id);
      break;
    }
    case "closeViewer": {
      // viewer を閉じる（プロセスは持たないので kill とは別経路）。
      if (viewerRegistry.close(msg.id)) broadcastViewers();
      break;
    }
    case "listDir": {
      // ユーザーが自分でファイルを開くためのファイルピッカーのディレクトリ列挙。
      // 許可ルート配下に限定して検証（ルート外・symlink 脱出・非ディレクトリは拒否）。
      void (async () => {
        try {
          const listing = await viewerRegistry.listDir(msg.path);
          send(ws, { type: "dirListing", listing });
        } catch (err) {
          // ルート外の存在有無を漏らさない汎用メッセージ（viewerRegistry 側で整形済み）。
          send(ws, { type: "dirListing", error: (err as Error).message });
        }
      })();
      break;
    }
    case "openViewer": {
      // ユーザー操作による viewer オープン。master の open_viewer と同一の
      // ViewerRegistry.open 検証を通す（許可ルート/拡張子/サイズ/symlink 脱出）。
      // 成功時は viewers を broadcast（既存の自動フォーカス経路に載る）。失敗は notice。
      void (async () => {
        try {
          await viewerRegistry.open({ path: msg.path, title: msg.title });
          broadcastViewers();
        } catch (err) {
          send(ws, { type: "notice", id: "viewer-open", text: `ファイルを開けません: ${(err as Error).message}` });
        }
      })();
      break;
    }
    case "chatSend": {
      if (msg.requestId !== undefined && (typeof msg.requestId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(msg.requestId))) {
        send(ws, { type: "error", text: "チャット送信の識別子が不正です" });
        break;
      }
      const report = (accepted: boolean, reason?: string) => {
        if (msg.requestId) send(ws, { type: "chatSendResult", id: msg.id, requestId: msg.requestId,
          accepted, ...(reason ? { reason } : {}) });
        else if (!accepted) send(ws, { type: "error", text: reason ?? "送信できませんでした" });
      };
      if(executionHeld()){report(false,"保存・担当モデルの起動条件を確認できないため保留しています。今回の入力は未送信です。");break}
      const session = chatSessionFor(ws, msg.id);
      if (!session) { report(false, "統括が起動していません。今回の入力は未送信です。"); break; }
      void (async () => {
        if(projectConfiguration&&bootConfiguration&&(await projectConfiguration.current())?.hash!==(versionedStartup?.modelGenerations.activeHash??bootConfiguration.hash)){
          report(false,"設定を保存済みです。担当モデル画面で新しいTaskへの適用、または再起動を確認してください。今回の入力は未送信です。");return;
        }
        // 添付は「保存済み basename」でしか参照できない（クライアントは任意パスを送れない）。
        // ここで実体を読み直して base64 化し、stream-json の image ブロックに載せる。
        const attachments = (msg.attachments ?? []).slice(0, MAX_ATTACHMENTS_PER_TURN);
        const images: { mediaType: string; base64: string }[] = [];
        const resolved: typeof attachments = [];
        for (const a of attachments) {
          const file = await chatAttachments.read(a.name);
          if (!file) {
            send(ws, { type: "error", text: `添付が見つかりません: ${a.name}` });
            continue;
          }
          resolved.push({ ...a, path: file.path, mediaType: file.mediaType });
          if (file.mediaType.startsWith("image/")) {
            images.push({ mediaType: file.mediaType, base64: file.bytes.toString("base64") });
          }
        }
        // 引用は clamp / 制御文字除去してから通す（クライアント由来の文字列を信用しない）。
        const replyTo = sanitizeReplyRef(msg.replyTo);
        const r = await session.sendUserText(msg.text, {
          images,
          attachments: resolved,
          ...(msg.requestId ? { requestId: msg.requestId } : {}),
          ...(replyTo ? { replyTo } : {}),
        });
        report(r.accepted, r.reason);
      })().catch((err) => {
        report(false, `送信に失敗しました: ${(err as Error).message}`);
      });
      break;
    }
    case "chatStop": {
      const session = chatSessionFor(ws, msg.id);
      if (!session) break;
      void session.interrupt().catch((err) => {
        send(ws, { type: "error", text: `中断に失敗しました: ${(err as Error).message}` });
      });
      break;
    }
    case "chatNew": {
      // 「新しい会話」。ヘッドレス CLI に `/clear` が無いので、頭脳プロセスを
      // Registered Codex rotates in its resident process; other brains restart.
      const session = chatSessionFor(ws, msg.id);
      if (!session) break;
      const key = msg.id + ":" + msg.requestId;
      if (storageMode === "indexed" && msg.requestId && conversationRequestsInFlight.has(key)) {
        void sendConversationStatus(ws, msg.id, msg.requestId); break;
      }
      if (storageMode === "indexed" && msg.requestId) conversationRequestsInFlight.add(key);
      void (async()=>{
        if (storageMode === "indexed" && taskService && msg.requestId) {
          const recorded = await taskService.masterConversationAuthority(msg.id).status(msg.requestId);
          if (recorded) {
            if (recorded.request.mode !== "rotate" || recorded.request.oldThreadId !== msg.oldThreadId)
              throw Error("同じ確認要求IDへ別の会話条件を指定できません。");
            await sendConversationStatus(ws, msg.id, msg.requestId); return;
          }
        }
        if(executionHeld())throw Error("保存・担当モデルの起動条件を確認できないため保留しています。");
        const request = msg.requestId && msg.oldThreadId ? { requestId: msg.requestId, oldThreadId: msg.oldThreadId } : undefined;
        if(versionedStartup)await versionedStartup.modelGenerations.admitCurrent(()=>session.newConversation(request));
        else if(projectConfiguration&&bootConfiguration)await projectConfiguration.admit(bootConfiguration.hash,()=>session.newConversation(request));
        else await session.newConversation(request);
        if (storageMode === "indexed" && msg.requestId) await sendConversationStatus(ws, msg.id, msg.requestId);
      })().catch(async (err) => {
        conversationRequestsInFlight.delete(key);
        if (storageMode === "indexed" && msg.requestId) await sendConversationStatus(ws, msg.id, msg.requestId, (err as Error).message);
        else send(ws, { type: "error", text: `新しい会話を開始できませんでした: ${(err as Error).message}` });
      }).finally(() => conversationRequestsInFlight.delete(key));
      break;
    }
    case "chatConversationStatus": {
      void sendConversationStatus(ws, msg.id, msg.requestId);
      break;
    }
    case "chatAnswer": {
      const session = chatSessionFor(ws, msg.id);
      if (!session) break;
      void session
        .answer(msg.requestId, {
          ...(msg.allow === undefined ? {} : { allow: msg.allow }),
          ...(msg.choice === undefined ? {} : { choice: msg.choice }),
          ...(msg.text === undefined ? {} : { text: msg.text }),
        })
        .catch((err) => {
          send(ws, { type: "error", text: `応答の送信に失敗しました: ${(err as Error).message}` });
        });
      break;
    }
    case "chatHistory": {
      handleChatHistory(ws, msg);
      break;
    }
    default: {
      send(ws, { type: "error", text: "未知の message type です" });
    }
  }
}

/**
 * spawn 処理（WS 経由）。worktree 有効時は git worktree を切ってから隔離パスで起動する。
 * worktree 無効時は従来どおり cwd 直指定で起動する。
 * 失敗時は WS へ error を返す。
 */
async function handleSpawn(ws: WebSocket, msg: SpawnMessage): Promise<void> {
  try {
    await spawnAgent({
      id: msg.id,
      cwd: msg.cwd,
      useWorktree: msg.useWorktree,
      repoPath: msg.repoPath,
      branch: msg.branch,
      // UI ヘッダの backend セレクトからの指定（未指定なら役割/config/env の既定）。
      backend: msg.backend,
    });
  } catch (err) {
    send(ws, { type: "error", text: `spawn 失敗: ${(err as Error).message}` });
  }
}

/**
 * spawn の中核（WS / 制御API 共通）。
 * model / appendSystemPrompt / permissionMode / kind まで受けられるよう一般化し、
 * engineer 等の動的エビを制御API からも起動できるようにする。
 * worktree 有効時は git worktree を切ってから隔離パスで起動する。
 * spawned / registry のブロードキャストもここで行い、起動した agent id を返す。
 */
async function spawnAgent(params: GeneralizedSpawnParams): Promise<string> {
  if(executionHeld())throw Error("保存・起動条件を確認できないため開始を保留しています。");
  if(managedTasksOnly)throw Error(managedTaskNotice);
  const cwd = params.cwd && params.cwd.trim() ? params.cwd.trim() : DEFAULT_CWD;

  // 役割（EBI_ROLES）を解決する。後方互換: asEngineer=true は role="engineer" と等価。
  // 未知の role 文字列は 400 相当のエラーにする（黙って素の dynamic にしない）。
  const roleId = params.role ?? (params.asEngineer ? "engineer" : undefined);
  const role = resolveRole(roleId);
  if (roleId && !role) {
    // 許容ロールは EBI_ROLES のキーから動的に生成する（カスタム役割を足せば自動で反映される）。
    // メッセージ生成は roles.ts の unknownRoleError が SoT（MCP ブリッジ側の
    // 説明文と同じ一覧を使う＝呼び出し側が役割名を推測しなくて済む）。
    throw unknownRoleError(roleId);
  }

  // 適用優先度: 明示指定 > 役割既定 > サーバ既定。
  const permissionMode = params.permissionMode
    ? validatePermissionMode(params.permissionMode)
    : (role?.permissionMode ?? DEFAULT_PERMISSION_MODE);
  const appendSystemPrompt = params.appendSystemPrompt ?? role?.appendSystemPrompt ?? null;

  // バックエンド解決: spawn 引数 > 役割既定（EbiRole.backend）> config.defaultBackend >
  // env EBI_BACKEND > claude（PR-E）。
  // 実装済みでない backend を明示指定された場合はここで throw し、制御API が
  // 400 相当のエラーで返す（黙って claude に落とさない）。
  const backendId = resolveBackendId({
    explicit: params.backend,
    role: role?.backend,
    configDefault: backendSettings.defaultBackend,
    env: process.env.EBI_BACKEND,
  });
  const backend = getBackend(backendId);

  // モデル名の語彙は backend ごとに別物（claude の "opus"/"sonnet" は codex では通らず、
  // ChatGPT アカウントでは `The 'sonnet' model is not supported` で毎ターン 400 になる）。
  // よって役割の defaultModel（claude 語彙）は claude にだけ効かせ、非 claude では
  //   明示指定 > EBI_<ID>_MODEL > 未指定（CLI 既定モデル）
  // の順で解決する（PR-D）。
  // 役割の defaultModel は「役割の既定 backend で起動したとき」だけ効かせる（PR-E）。
  // 役割 backend 未指定の役割は claude 語彙とみなす（従来どおり）。
  const roleBackendId = role?.backend ?? DEFAULT_BACKEND_ID;
  const roleModel = role && roleBackendId === backendId ? nonEmpty(role.defaultModel) : null;
  const model =
    params.model ??
    roleModel ??
    nonEmpty(backendSettings.backends[backendId]?.defaultModel) ??
    (backendId === DEFAULT_BACKEND_ID
      ? null
      : (process.env[`EBI_${backendId.toUpperCase()}_MODEL`] ?? null));

  // 起動バイナリの解決。サーバ既定 command（EBI_COMMAND / 既定 "claude"）がその backend の
  // ものでなければ backend の既定バイナリを使う（claude サーバから gemini/codex エビを起動する経路）。
  // ただし **どの backend にも一致しない command（EBI_COMMAND=bash 等のスタブ起動）は
  // そのまま尊重する**（テスト用の逃げ道を潰さないため。従来挙動と同一）。
  const serverBackend = resolveBackend(spawnConfig.command);
  const command =
    serverBackend === null || serverBackend.id === backendId
      ? spawnConfig.command
      : (backendSettings.backends[backendId]?.command ?? backend.defaultCommand);

  // 役割付きなら ebi-control MCP（最小権限・reply_to_master 等）を追加する。
  // 「どのフラグをどう付けるか」はバックエンド実装（backends/claude.ts の buildArgs）に閉じており、
  // ここでは抽象パラメータ（mcpConfigPath / notifyMode）を渡すだけにする。
  // - 非対応 command（EBI_COMMAND=bash 等のスタブ起動）では buildLaunchArgs が固有フラグを
  //   一切付けない（bash が解釈できず即終了→crashloop になるのを防ぐ、従来からの方針）。
  // - notify モードが有効なときだけ dev-channels フラグが付き、ebi-control MCP がセッションの
  //   channel として register される。これが無いと notification 注入が成立しない
  //   （2026-07-11 harness バイナリ解析＋実機検証で確定。capability 宣言は control-server.ts 側）。
  //   このフラグを付けた claude は起動時に development channels 警告ダイアログを出すが、
  //   agent.ts の起動ゲート自動応答（maybeAnswerStartupGates）が "1"+Enter で越える
  //   （運用者承認のもと有効化・live e2e 19/20 OK）。安全限定＝dev-channels 値が
  //   server:ebi-control ちょうど1個のときのみ自動応答（別サーバ名・複数指定は応答しない）。
  //   既定は notify（isNotifyMode()=true）。EBI_INJECT_MODE=pty で旧方式へロールバック可。
  // - id は先に予約しておき、worktree 有無に関わらず EBI_ID として pty env に注入する
  //   （子の stdio MCP が継承し、reply_to_master の from が自分の id になる）。
  const agentId = registry.reserveId(params.id);
  // EBI_ID は全 spawn 経路（master/supervisor/dynamic/engineer）で必ず注入する。
  // - engineer: 子の stdio MCP が継承し reply_to_master の from を自分の id にする。
  // - 全エビ共通: statusLine スクリプトがこの id で usage を /control/usage へ POST し、
  //   どのエビの cost/context かを識別できるようにする（ダッシュボード）。
  // command 種別に関わらず注入してよい（bash テストでも env 継承の確認ができる）。
  const launchEnv = { EBI_ID: agentId };

  // バックエンド固有の起動引数を組み立てる（claude なら
  // --model / --permission-mode / --append-system-prompt / --mcp-config / dev-channels）。
  const mcpConfigPath = role ? ROLE_MCP_CONFIG[role.mcpRole] : null;
  // 制御MCP の渡し方は backend の方言で異なる（claude=JSON ファイルパス / gemini=env /
  // codex=`-c` に焼く）。どれを使うかは backend 実装が決めるので、ここでは全部渡す。
  const launchInputFor = (trustPaths: readonly string[]): BackendLaunchInput => ({
    model,
    permissionMode,
    systemPrompt: appendSystemPrompt,
    mcpConfigPath,
    controlMcp: role ? controlMcpSpecFor(role.mcpRole, agentId) : null,
    // フォルダ信頼ゲートを出させないために宣言するディレクトリ（codex のみ使用）。
    trustPaths,
    notifyMode: isNotifyMode(),
    extraArgs: extraArgsForBackend(backendId),
  });

  // 起動前チェック（認証ファイル / 必須 env / CLI バージョン）。
  // 確認すべきことを 1 つも持たない backend（claude）では実行されない＝外形ゼロ差分。
  // errors があれば spawn を止めて明示エラーにする（起動即死 → crashloop より原因が分かる）。
  if (needsPreflight(backend)) {
    const pf = await runPreflight(backend, {
      command,
      env: applyEnvDenyList(process.env, backend.envDenyList),
    });
    for (const w of pf.warnings) {
      console.warn(`[preflight:${backendId}] 警告: ${w}`);
    }
    if (!pf.ok) {
      throw new Error(
        `backend "${backendId}" の起動前チェックに失敗しました: ${pf.errors.join(" / ")}`,
      );
    }
  }

  // worktree なし: cwd 直指定で起動。
  if (!params.useWorktree) {
    const input = launchInputFor([cwd]);
    const launch: LaunchParams = {
      command,
      args: buildLaunchArgs(command, input),
      cwd,
      model,
      env: launchEnv,
      backend: backendId,
      mcpConfigPath,
      systemPrompt: appendSystemPrompt,
      // 役割プロンプトを起動引数で渡せない backend（codex）は ready 後に PTY 注入する。
      initialInject: initialInjectFor(command, input),
      // 役割別の ACK 監視窓（imagegen のように 1 ターンが長い役割で誤 respawn を避ける）。
      ackWatchMs: role?.ackWatchMs ?? null,
    };
    const agent = registry.spawn(cwd, handlers, { id: agentId, kind: params.kind, role: role?.id, launch });
    watchEarlyExit(agent, backend, params);
    watchAckFailure(agent, backend, params);
    broadcast({ type: "spawned", agent: agent.toRecord() });
    broadcastRegistry();
    return agent.id;
  }

  // worktree 有効。対象 repo は指定があればそれ、無ければ cwd。
  // agentId は冒頭で予約済み（EBI_ID 注入と既定ブランチ名サジェストに共用する）。
  const repoPath = params.repoPath && params.repoPath.trim() ? params.repoPath.trim() : cwd;
  const branch = params.branch && params.branch.trim() ? params.branch.trim() : `ebi/${agentId}`;

  const wt = await addWorktree(repoPath, branch);
  if (wt.reused) broadcast({ type: "notice", id: agentId, text: wt.reused });
  // worktree は git のサブディレクトリ扱いなので、repo root と worktree の**両方**を
  // 信頼済みとして宣言する（codex のフォルダ信頼ゲート対策・PoC §3.1）。
  const input = launchInputFor([wt.repoTop, wt.worktreePath]);
  const launch: LaunchParams = {
    command,
    args: buildLaunchArgs(command, input),
    cwd: wt.worktreePath,
    model,
    env: launchEnv,
    backend: backendId,
    mcpConfigPath,
    systemPrompt: appendSystemPrompt,
    initialInject: initialInjectFor(command, input),
    ackWatchMs: role?.ackWatchMs ?? null,
  };
  const agent = registry.spawn(wt.worktreePath, handlers, {
    id: agentId,
    kind: params.kind,
    role: role?.id,
    launch,
    branch: wt.branch,
    worktreeRepo: wt.repoTop,
    worktreePath: wt.worktreePath,
  });
  watchEarlyExit(agent, backend, params);
  watchAckFailure(agent, backend, params);
  broadcast({ type: "spawned", agent: agent.toRecord() });
  broadcastRegistry();
  return agent.id;
}

/**
 * 役割プロンプト ACK の「静かな故障」検知で作り直すために、spawn 引数を控えておく。
 *
 * 背景（docs/backends/codex.md §7.1）: codex エビは一定確率で、役割プロンプトへの ACK に
 * 「reply_to_master ツールが利用できない」と書き、以後タスクを実行しない。プロセスは生きて
 * idle に戻るため、master からは「起動して落ち着いているが報告が来ない」ようにしか見えず、
 * タスクが 1 件静かに消える。検知（agent.ts の maybeDetectAckFailure）と、その後の
 * 「kill →同一 id・同一引数で 1 回だけ再 spawn」をここで繋ぐ。
 *
 * ackFailureWatch を持たない backend（claude / gemini）では何も登録しない＝挙動不変。
 */
const ackRespawnParams = new Map<string, GeneralizedSpawnParams>();

/** 作り直し時に旧プロセスの exit を待つ上限(ms)。プロセスグループ kill の猶予より長く取る。 */
const ACK_RESPAWN_EXIT_WAIT_MS = Number(process.env.EBI_ACK_RESPAWN_EXIT_WAIT_MS) || 8000;

function watchAckFailure(
  agent: Agent,
  backend: ReturnType<typeof getBackend>,
  params: GeneralizedSpawnParams,
): void {
  if (!backend.ackFailureWatch) return;
  ackRespawnParams.set(agent.id, params);
}

/**
 * 「静かな故障」を検知したエビを 1 回だけ作り直す。
 *
 * - 1 回目: kill（プロセスグループ）→ 同一 id・同一引数で再 spawn。旧エビの注入キューに
 *   滞留していた本文（master が送ったタスク）は新エビへ引き継ぐ（捨てると「作り直したが
 *   タスクは消えた」という、直そうとしている故障そのものになる）。
 * - 2 回目: 作り直さず **fatal として master へ通知**する（reverseInject＝既存の通知経路）。
 *   黙って idle のまま放置するのが一番困るため、報告は必ず出す。
 */
async function handleAckFailure(id: string, reason: string): Promise<void> {
  const params = ackRespawnParams.get(id);
  const agent = registry.get(id);
  const action = decideAckFailureAction({
    hasParams: params !== undefined,
    agentAlive: agent !== undefined,
    isRetry: params?.retryOfAckFailure === true,
  });
  ackRespawnParams.delete(id);
  if (action === "ignore" || params === undefined || agent === undefined) return;
  const backendId = agent.backend;

  if (action === "fatal") {
    const text = buildAckFatalMessage(id, backendId, reason);
    logDelivery({
      event: "ack-failure-fatal",
      level: "warn",
      msg: `${id} が再 spawn 後も静かな故障（${reason}）。master へ fatal 通知`,
      id,
      backend: backendId,
      reason,
      attempt: 2,
    });
    broadcast({ type: "notice", id, text });
    const r = await registry.reverseInject(id, "master", text, "reply");
    if (r.delivered.length === 0) {
      console.error(`[ebi-team] [${id}] fatal 通知を master へ配信できませんでした`);
    }
    return;
  }

  logDelivery({
    event: "ack-failure-respawn",
    level: "warn",
    msg: `${id} の役割プロンプト ACK で静かな故障（${reason}）。kill して 1 回だけ再 spawn する`,
    id,
    backend: backendId,
    reason,
    attempt: 1,
  });
  broadcast({
    type: "notice",
    id,
    text: `${id}（backend=${backendId}）が「${reason}」。kill して 1 回だけ作り直します`,
  });

  // 作り直しで引き継ぐ本文（master のタスク）を先に取り出してから kill する。
  // ready 直後のエビは idle なので、タスクは**注入キューを経ずに PTY へ直接書かれる**。
  // よってキューの中身だけでは足りず、ACK 監視中に届いた本文（takeAckWindowBodies）を使う
  // （キューに滞留したぶんもそこに含まれる。drain は二重注入と破棄ログの抑止）。
  // registry.remove() は worktree を消さない（cleanupWorktree は呼び出し側の責務）ので、
  // 同じ worktree／ブランチのまま作り直せる。
  const pending = agent.takeAckWindowBodies();
  agent.drainInjectQueue();
  registry.remove(id);
  broadcast({ type: "exited", id, exitCode: null });
  broadcastRegistry();
  // 旧プロセスの exit が処理されるまで待ってから作り直す。exit ハンドラは id だけを見て
  // registry から remove するため、待たずに新エビを立てると遅れて届いた旧 exit が
  // 新エビを kill してしまう（同一 id で作り直すこの経路に固有の罠）。
  if (!(await agent.awaitExit(ACK_RESPAWN_EXIT_WAIT_MS))) {
    console.warn(`[ebi-team] [${id}] 旧プロセスの exit を待てませんでした（作り直しは続行）`);
  }

  await spawnAgent({ ...params, id, retryOfAckFailure: true });

  if (pending.length === 0) return;
  const next = registry.get(id);
  if (!next) return;
  const ready = await next.waitUntilReady(READY_WAIT_MS);
  if (!ready) {
    logDelivery({
      event: "ack-failure-requeue-failed",
      level: "warn",
      msg: `${id} の再 spawn 後に ready 到達せず、滞留していた注入 ${pending.length} 件を引き継げませんでした`,
      id,
      count: pending.length,
    });
    return;
  }
  for (const body of pending) next.injectRaw(body);
  logDelivery({
    event: "ack-failure-requeued",
    level: "info",
    msg: `${id} の再 spawn 後に滞留注入 ${pending.length} 件を引き継ぎました`,
    id,
    count: pending.length,
  });
}

/**
 * ready 到達前の予期せぬ exit を 1 回だけ再試行する（backend.retryOnEarlyExit が true のとき）。
 *
 * 非ブロッキング（spawn の応答は待たせない）。判定は
 *   「READY_WAIT_MS 以内に ready にならず、かつ registry から消えている（= exit 済み）」
 * で行う。ready 待ちタイムアウトだけ（プロセスは生きている）では再試行しない
 * ——生きているエビを二重起動しないため。
 * 2 回目も ready 前に落ちたら notice で明示する（黙って消えるのが一番困る）。
 */
function watchEarlyExit(
  agent: Agent,
  backend: ReturnType<typeof getBackend>,
  params: GeneralizedSpawnParams,
): void {
  if (!backend.retryOnEarlyExit) return;
  const agentId = agent.id;
  void (async () => {
    const ready = await agent.waitUntilReady(READY_WAIT_MS);
    if (ready) return;
    // まだ registry に居る＝プロセスは生きている（単なる ready 待ちタイムアウト）。何もしない。
    if (registry.get(agentId) === agent) return;
    if (params.retryOfEarlyExit) {
      broadcast({
        type: "notice",
        id: agentId,
        text: `${agentId}（backend=${backend.id}）が ready 前に再び終了しました。再試行は打ち切ります（起動条件を確認してください）`,
      });
      console.error(`[spawn:${backend.id}] ${agentId} が ready 前に 2 回終了しました`);
      return;
    }
    broadcast({
      type: "notice",
      id: agentId,
      text: `${agentId}（backend=${backend.id}）が ready 前に終了しました。1 回だけ再起動します`,
    });
    try {
      await spawnAgent({ ...params, id: agentId, retryOfEarlyExit: true });
    } catch (err) {
      broadcast({
        type: "notice",
        id: agentId,
        text: `${agentId} の再起動に失敗しました: ${(err as Error).message}`,
      });
    }
  })();
}

/** sendMessage の入力パラメータ。 */
export interface SendMessageParams {
  /** 送信先エビ id。 */
  to: string;
  /** 送る本文。 */
  message: string;
  /** 送信元タグ（既定 "user"）。 */
  from?: string;
  /** 送信先が存在しない場合に engineer として spawn するか（既定 false）。 */
  spawnIfMissing?: boolean;
  /** spawn 時のモデル（既定 opus）。 */
  model?: string | null;
  /** spawn 時の cwd。 */
  cwd?: string;
  /** spawn 時に worktree を切るか。 */
  useWorktree?: boolean;
  /** worktree の元 repo パス。 */
  repoPath?: string;
  /** worktree ブランチ名。 */
  branch?: string;
  /** spawnIfMissing で起動する際の役割（EBI_ROLES id。未指定は engineer）。 */
  role?: string;
  /** spawnIfMissing で起動する際のバックエンド（未指定は役割の既定→サーバ既定）。 */
  backend?: string;
  /** 【後方互換】spawnIfMissing で起動する際 engineer 役割にするか（既定 true 相当）。role が優先。 */
  asEngineer?: boolean;
}

/** sendMessage の結果。 */
export type SendMessageResult =
  | {
      ok: true;
      id: string;
      spawned: boolean;
      status: AgentStatus;
      /** 実際に使った配送経路（notify / pty-fallback / pty）。運用の可観測性・e2e の判定に使う。 */
      via: DeliverOutcome["via"];
      /** PTY 注入が busy で滞留した（idle 復帰時に flush）か。滞留は「相手が受け取った」ではない。 */
      queued: boolean;
    }
  | { ok: false; error: string; spawned: boolean };

/**
 * 統一メッセージ送信オーケストレーション。
 *
 * 「送信先セッションが立ち上がっているか／まだか」を自動判定して確実に届ける:
 *  1. 宛先が存在しない:
 *     - spawnIfMissing=false → { ok:false, error:"not found" }（notice も）
 *     - spawnIfMissing=true  → engineer として spawn（id は `to` を採用）→ spawned=true
 *  2. spawn 直後なら ready（起動ゲート応答済み＋入力受付）まで待つ。ここで待つのは、
 *     起動ゲート表示中に notification を push しても harness に黙って捨てられるため。
 *  3. notification 経路（購読 live）なら registry.deliver へ。deliver は ACK に加えて
 *     セッション到達（本文エコー）まで確認し、取れなければ PTY 注入へフォールバックする。
 *  4. notification が使えないなら ready を待って agent.inject（idle→即送信／busy→キュー）。
 *
 * 「すでに立ち上がっている」= 1・2 をスキップし 3/4 で送信。
 * 「まだ」= 1 で spawn → 2 で ready 待ち → 3/4 で送信。分岐はこの関数内で完結する。
 */
async function sendMessage(params: SendMessageParams): Promise<SendMessageResult> {
  if(executionHeld())throw Error("保存・起動条件を確認できないため送信を保留しています。");
  if(managedTasksOnly)throw Error(managedTaskNotice);
  const { to, message } = params;
  const from = params.from ?? "user";

  let spawned = false;
  let agent = registry.get(to);

  // ---- 0. 宛先が chat master（PTY 無し）ならそのまま stdin へ投入して終わる ----
  // これが無いと spawnIfMissing 経路が「master という名前の PTY エビ」を新規 spawn してしまい、
  // chat セッションと同名の二重エビができる。
  if (!agent && registry.isChatTarget(to)) {
    const outcome = await registry.deliver(to, from, message);
    if (!outcome.ok) return { ok: false, error: "master（chat）へ投入できませんでした", spawned: false };
    return { ok: true, id: to, spawned: false, status: "idle", via: outcome.via, queued: false };
  }

  // ---- 1. 存在判定・必要なら spawn ----
  if (!agent) {
    if (!params.spawnIfMissing) {
      broadcast({ type: "notice", id: to, text: `送信先エビが見つかりません: ${to}（spawnIfMissing 未指定）` });
      return { ok: false, error: "not found", spawned: false };
    }
    // 役割付きで spawn（id は to を採用）。既定 role は engineer。
    // prompt / permissionMode / 既定モデルは spawnAgent 内で EBI_ROLES から適用される
    //（model 明示指定があればそちらが勝つ）。
    // 後方互換: asEngineer=false が明示されたときだけ役割なしの素の dynamic にする。
    const roleId = params.role ?? ((params.asEngineer ?? true) ? "engineer" : undefined);
    await spawnAgent({
      id: to,
      model: params.model ?? undefined,
      cwd: params.cwd,
      useWorktree: params.useWorktree,
      repoPath: params.repoPath,
      branch: params.branch,
      kind: "dynamic",
      role: roleId,
      backend: params.backend,
    });
    spawned = true;
    agent = registry.get(to);
    if (!agent) {
      // 通常起きないが、spawn 直後に消えた場合の保険。
      return { ok: false, error: "spawn したが agent を取得できません", spawned };
    }
  }

  // ---- 1.5. spawn 直後は「入力受付（ready）」まで待ってから経路を選ぶ ----
  // 【2026-07-25 spawn 直後の本文消失の根治】
  // spawn 直後の claude は起動ゲート（dev-channels 警告 / workspace trust）で止まっており、
  // その間はセッションに ebi-control が channel として登録されていない（TUI に
  // `server:ebi-control · no MCP server configured with that name` が出る）。一方、制御MCP
  // ブリッジは別プロセスとして数百 ms で立ち上がり購読を張ってしまうため、購読確立だけを合図に
  // notification を push すると harness に黙って捨てられ、本文が痕跡ゼロで消えていた。
  // ready 判定は「起動ゲート応答済み＋idle」に強化してある（agent.ts）ので、spawn 直後だけ
  // ここで ready を待ってレース窓を潰す。ready を待てなくても配送自体は続行する
  // （notification 経路のセッション到達確認＋PTY フォールバックが後段で担保するため、
  // ここで失敗にして本文を捨てるより届ける方を優先する）。
  if (spawned) {
    const bootReady = await agent.waitUntilReady(READY_WAIT_MS);
    if (!bootReady) {
      broadcast({
        type: "notice",
        id: to,
        text: `${to} を spawn しましたが ready 待ちがタイムアウトしました（${READY_WAIT_MS}ms）。配送は継続します`,
      });
    }
  }

  // ---- 2. notification 経路（優先）----
  // mailbox 経由の配送が有効 かつ 対象が制御MCP ブリッジを持つ（claude + --mcp-config）なら、
  // 購読確立を最大 SUBSCRIBE_WAIT_MS 待ってから mailbox へ push する。
  // 通知方式は PTY の idle/busy 判定が原理上不要なため、確立さえすれば busy 中でも即届く。
  // 購読が確立しない（ブリッジ非搭載 or 起動に失敗）場合は待たず PTY 経路へフォールバックする。
  //
  // ただし notifySubscribe:false のエビ（外部チャンネル待機セッション minaebi 等・受信 PTY 固定）は
  // この経路に入らず PTY 注入へ直行する。自セッションに ebi-control channel を登録しないため
  // notification は harness に黙って捨てられる＝購読は永遠に確立せず、待つだけ無駄になるため。
  // さらに、backend が channel 注入に対応しない場合（codex）もこの経路へ入らない。
  // 制御MCP ブリッジは持つ（reply_to_master は使える）が、受信側の channel が無いため
  // 購読は永遠に確立せず、待つだけ無駄になる。
  if (
    registry.notifyEnabled() &&
    hasControlBridge(agent) &&
    supportsChannelInject(agent) &&
    agent.notifySubscribe !== false
  ) {
    const subscribed =
      registry.hasActiveSubscriber(to) || (await registry.waitForSubscriber(to, SUBSCRIBE_WAIT_MS));
    if (subscribed) {
      // deliver は ACK＋セッション到達（本文エコー）確認を含み、取れなければ内部で PTY 注入へ
      // フォールバックする。
      const outcome = await registry.deliver(to, from, message);
      return { ok: true, id: to, spawned, status: agent.getStatus(), via: outcome.via, queued: outcome.queued };
    }
    broadcast({
      type: "notice",
      id: to,
      text: `${to} の notification 購読が確立しませんでした（${SUBSCRIBE_WAIT_MS}ms）。PTY 注入にフォールバックします`,
    });
  }

  // ---- 3. ready（入力受付）まで待つ（PTY フォールバック経路）----
  const ready = await agent.waitUntilReady(READY_WAIT_MS);
  if (!ready) {
    broadcast({
      type: "notice",
      id: to,
      text: spawned
        ? `${to} を spawn しましたが ready 待ちがタイムアウトしました（${READY_WAIT_MS}ms）`
        : `${to} の ready 待ちがタイムアウトしました（${READY_WAIT_MS}ms）`,
    });
    return { ok: false, error: "ready timeout", spawned };
  }

  // ---- 4. 送信（idle→即送信／busy→キューは Agent.inject に委ねる）----
  const state = agent.inject(from, message);
  return { ok: true, id: to, spawned, status: agent.getStatus(), via: "pty", queued: state === "queued" };
}

/**
 * 要約エンジンの共通呼び出し（WS / 制御API 共通）。
 * 対象エビの直近スクロールバックを 1 回だけワンショット要約エンジン
 * （`claude --print --model haiku`・サブスク課金）に渡す。全ログ常時送出はしない。
 * agent が無ければ理由を返す（呼び出し側で 404/notice に振り分ける）。
 */
async function summarizeAgent(
  id: string,
): Promise<{ ok: true; text: string } | { ok: false; reason: string }> {
  if(executionHeld())return {ok:false,reason:"保存・起動条件の確認中のため要約を保留しています。"};
  if(managedTasksOnly)return {ok:false,reason:managedTaskNotice};
  const agent = registry.get(id);
  if (!agent) return { ok: false, reason: `agent が見つかりません: ${id}` };
  return supervisor.summarize(agent.getScrollback());
}

/**
 * オンデマンド要約処理（WS 経由）。
 * claude が無い（supervisor 無効）ときは API を呼ばず notice を返す。
 * 成功時のみ `summary` を要求元の接続へ返す。失敗時は notice。
 */
async function handleSummarize(ws: WebSocket, id: string): Promise<void> {
  if (!supervisor.enabled) {
    send(ws, {
      type: "notice",
      id,
      text: "監督・要約は無効です（claude CLI が見つかりません）",
    });
    return;
  }
  if (!registry.has(id)) {
    send(ws, { type: "error", text: `agent が見つかりません: ${id}` });
    return;
  }
  const result = await summarizeAgent(id);
  if (result.ok) {
    send(ws, { type: "summary", id, text: result.text });
  } else {
    send(ws, { type: "notice", id, text: result.reason });
  }
}

/**
 * 固定エビ config を読み、自動起動する。
 * config が無ければ何もしない。読み込み/検証失敗時は警告のみで起動は継続する
 * （動的エビ運用は config 無しでも成立するため、サーバごと落とさない）。
 */
async function startFixedEbi(): Promise<void> {
  try {
    const raw = await loadFixedEbi(CONFIG_PATH, { command: COMMAND, backend: BACKEND_ID });
    if(shuttingDown)return;
    // Historical CLI paths are retained for audit, never substituted or resumed.
    // The explicitly started Task3 planner/worker uses its own selected account.
    if(setupStartup?.legacyAuthoringAvailable===false)return;
    if(configurationStartupHeld||storageStartupHeld||storageMaintenance||executionRuntimeHeld)throw Error("Storage/configuration requires reconciliation before starting any fixed agent");
    if(setupStartup){
      if(raw.length)throw Error("Saved project setup conflicts with fixed agents; choose the startup configuration explicitly");
      const config=setupStartup.config,coordinator=versionedStartup?.coordinator,spec:FixedEbiSpec={id:"negi-master",kind:"master",ui:"chat",brain:"codex",permissionMode:"plan",extraArgs:[],notifySubscribe:false,
        launch:{command:config.executable,args:[],cwd:config.checkout,model:coordinator?.model??config.astra.model,backend:"codex",systemPrompt:"統括として必須仕様を読み、利用者の目的を契約案へまとめる。Taskの開始は登録済みTaskの操作だけを使う。追加のCLI、別チャット、隠れた子agentを起動しない。"}};
      await startupTrace.measure("master-admission",()=>projectConfiguration!.admit(bootConfiguration!.hash,()=>startMasterChatSession(spec,{...codexMasterLaunchOptions({masterId:spec.id,model:spec.launch.model,extraArgs:[]},
        {...process.env,EBI_CODEX_READ_ONLY_MASTER:"1",EBI_CODEX_APP_SERVER_EXE:config.executable,EBI_CODEX_MASTER_EFFORT:coordinator?.effort??config.astra.effort}),requiredModels:versionedStartup?.requiredModels??setupStartup!.requiredModels})));
      if(shuttingDown)return;
      setupModelsVerified=true;
      startupTrace.point("execution-ready");
      broadcast({type:"capabilities",supervisor:!managedTasksOnly&&supervisor.enabled,reviews:reviewService!==null,tasks:taskService!==null,taskAuthoring:taskAuthoringService!==null,projectSetup:!!authConfig.token,managedTasksOnly,codexConversations:storageMode==="indexed",conversationAuthority:storageConsole?.registrationSha256});
      return;
    }
    // master には役割別 MCP config を spawn 直前に自動付与する（config への手書きを不要にし、
    // dev / 本番のファイル名差分をサーバ側で吸収する）。args に明示があればそちらを優先。
    // master は backend=claude に固定する（config/env で他 backend を既定にしても統括系は落とさない）。
    // env EBI_MASTER_UI で ui を上書きできる（config を書き換えずに切り戻せる口）。
    const specs = raw.map((s) =>
      applyMasterUiOverride(
        applyMasterBackendFailsafe(applyMasterMcpConfig(s, ROLE_MCP_CONFIG.master)),
        process.env.EBI_MASTER_UI,
      ),
    );
    // Validate the entire set before any member starts; a later incompatible
    // fixed agent must not leave an earlier planner or PTY running.
    if(managedTasksOnly&&specs.length>1)
      throw Error("Task環境の統括は1つにしてください。複数の会話を同時に起動できません。");
    if(managedTasksOnly)for(const spec of specs){
      if(spec.kind!=="master"||spec.ui!=="chat"||spec.brain!=="codex")
        throw Error("Task環境では旧CLIの固定担当を起動できません。共有実行枠を使うCodexチャットを設定してください。");
      codexMasterLaunchOptions({masterId:spec.id,model:spec.launch.model,extraArgs:spec.extraArgs});
    }
    if (specs.length === 0) {
      console.log(`[ebi-team] 固定エビ: なし（${CONFIG_PATH} 未配置または fixedEbi 空）`);
      return;
    }
    // ui:"chat" の master だけ PTY 経路から外し、MasterSession（ヘッドレス頭脳）で起動する。
    // それ以外（ui 未指定/terminal）は従来どおり FixedEbiManager が PTY で spawn する
    // ＝ chat を使わない構成では外形ゼロ差分。
    const chatSpecs = specs.filter((s) => s.kind === "master" && s.ui === "chat");
    const ptySpecs = specs.filter((s) => !(s.kind === "master" && s.ui === "chat"));
    console.log(
      `[ebi-team] 固定エビを自動起動: ` +
        specs.map((s) => `${s.id}(${s.kind}${s.ui === "chat" ? "/chat" : ""})`).join(", "),
    );
    if (ptySpecs.length > 0) fixedEbi.start(ptySpecs, handlers);
    for (const spec of chatSpecs) {
      if(shuttingDown)return;
      await startMasterChatSession(spec).catch((err) => {
        console.warn(`[ebi-team] master（chat）の起動に失敗:`, err);
        broadcast({
          type: "notice",
          id: spec.id,
          text: `master（chat）の起動に失敗しました: ${(err as Error).message}`,
        });
      });
    }
  } catch (err) {
    if(shuttingDown)return;
    residentIsolationHeld=residentToolIsolationHeld(err);
    if(setupStartup&&!storageMaintenance&&!storageStartupHeld&&!configurationStartupHeld)setupActivationError=projectSetupMasterStartupMessage(err)??"担当モデル・ログイン・起動設定を確認できないため保留しています。現在の設定とサーバーの起動状態を確認してください。";
    if(managedTasksOnly)broadcast({type:"notice",id:"fixed-startup",text:"統括の起動設定を確認できません。Task環境では旧CLIの担当を起動せず、作業一覧の登録済みTaskを使用します。"});
    console.warn(`[ebi-team] 固定エビ config の読み込みに失敗:`, err);
  }
}

/**
 * ebi-team.config.json の top-level "roles"（カスタム動的ロール）を読み、EBI_ROLES
 * レジストリへマージする。通常APIの有効化 より前（＝ spawn 要求を一切受け付けられない
 * 段階）で完了させ、role 解決が常にマージ後のレジストリを見るようにする。
 * config が無い/roles 未指定なら何もしない。検証失敗時は警告のみで起動は継続する
 * （公開版の既定 engineer のみでも成立するため、サーバごと落とさない）。
 */
async function loadAndRegisterCustomRoles(): Promise<void> {
  try {
    const raw = await loadRawCustomRoles(CONFIG_PATH);
    registerCustomRoles(raw);
    const customIds = Object.keys(EBI_ROLES).filter((id) => id !== "engineer");
    if (customIds.length > 0) {
      console.log(`[ebi-team] カスタム役割を登録: ${customIds.join(", ")}`);
    }
  } catch (err) {
    console.warn(`[ebi-team] カスタム役割 config の読み込みに失敗（engineer のみで継続）:`, err);
  }
}

/**
 * ebi-team.config.json の top-level "devChannelsAllowlist" を読み、spawnConfig.devChannelsAllowlist
 * （組込み BASE_ALLOWED_DEV_CHANNELS で初期化済み）へ「追加」マージする。重複は無視する。
 * 通常APIの有効化／固定エビ自動起動より前に完了させ、以降の spawn が常にマージ後の
 * 許可リストを見るようにする（Registry は spawnConfig 参照を保持する）。
 * config が無い/未指定なら何もしない。検証失敗時は警告のみで起動を継続する。
 */
async function loadAndApplyDevChannelsAllowlist(): Promise<void> {
  try {
    const extra = await loadDevChannelsAllowlist(CONFIG_PATH);
    for (const v of extra) {
      if (!spawnConfig.devChannelsAllowlist!.includes(v)) spawnConfig.devChannelsAllowlist!.push(v);
    }
    if (extra.length > 0) {
      console.log(
        `[ebi-team] 起動ゲート許可リスト（dev channels）: ${spawnConfig.devChannelsAllowlist!.join(", ")}`,
      );
    }
  } catch (err) {
    console.warn(`[ebi-team] devChannelsAllowlist の読み込みに失敗（組込みのみで継続）:`, err);
  }
}

/**
 * ebi-team.config.json の top-level "defaultBackend" / "backends" を読み、サーバ既定へ反映する。
 * 通常APIの有効化／固定エビ自動起動より前に完了させ、以降の spawn（および固定エビの
 * backend 解決）が常に config 反映後の既定を見るようにする。
 * config が無い/未指定なら何もしない。検証失敗時は警告のみで起動を継続する
 *（env EBI_BACKEND → claude の従来経路で動く）。
 */
async function loadAndApplyBackendSettings(): Promise<void> {
  try {
    backendSettings = await loadBackendSettings(CONFIG_PATH);
    BACKEND_ID = resolveBackendId({
      configDefault: backendSettings.defaultBackend,
      env: process.env.EBI_BACKEND,
    });
    if (backendSettings.defaultBackend || Object.keys(backendSettings.backends).length > 0) {
      console.log(
        `[ebi-team] バックエンド既定: ${BACKEND_ID}` +
          `（config 設定あり: ${Object.keys(backendSettings.backends).join(", ") || "なし"}）`,
      );
    }
  } catch (err) {
    console.warn(`[ebi-team] backends 設定の読み込みに失敗（env/既定で継続）:`, err);
  }
}

/**
 * ワンショット要約エンジン（ask_supervisor / WS summarize）の backend / model を
 * config の supervisor 固定エビから引き継ぐ。
 *
 * 常駐 supervisor セッションと要約エンジンで別々に backend を書かせない（config 1 箇所で揃う）。
 * supervisor 固定エビが無い / config が無い / 読み込みに失敗した場合は既定（claude/haiku）のまま。
 * EBI_SUMMARY_CMD（テスト用スタブ）が優先されるのは resolveSummaryEngine 側で担保している。
 */
async function loadAndApplySupervisorEngine(): Promise<void> {
  try {
    const specs = await loadFixedEbi(CONFIG_PATH, { command: COMMAND, backend: BACKEND_ID });
    const engine = supervisorEngineFrom(specs);
    if (!engine || engine.backend === DEFAULT_BACKEND_ID) return;
    supervisor = new Supervisor({ backend: engine.backend, model: engine.model });
  } catch (err) {
    console.warn(`[ebi-team] 監督・要約エンジン設定の読み込みに失敗（既定 claude で継続）:`, err);
  }
}

// spawn 要求（WS / 制御API いずれも）を受け付ける前にカスタム役割・許可リスト・
// バックエンド既定を確定させる。
await startupTrace.measure("backend-settings",loadAndApplyBackendSettings);
await startupTrace.measure("custom-roles",loadAndRegisterCustomRoles);
await startupTrace.measure("dev-channel-settings",loadAndApplyDevChannelsAllowlist);
await startupTrace.measure("supervisor-settings",loadAndApplySupervisorEngine);

// 前回終了時に開いていた viewer を復元する（fail-soft: 個別エントリの失敗は warn して掃除）。
const viewerRestore = await startupTrace.measure("viewer-restore",()=>viewerRegistry.restore());

// ===== 起動 / 終了処理 =====
if (!earlyIntake && !intake.stopped) participants = await openParticipants();
let stopTransfer:(()=>void)|undefined;
if(!intake.stopped && process.env.NEGI_T35_OFFER){
  try{
    if(!participants || !task3Execution || !planningOverview)throw Error("T3 unavailable");
    const {serveTransfer}=await import("./orchestration/task3Transfer.ts");
    const offer=await readServiceConfig(process.env.NEGI_T35_OFFER) as Parameters<typeof serveTransfer>[0];
    stopTransfer=await serveTransfer(offer,participants.participantStore,task3Execution);
  }catch{console.warn("[ebi-team] T3.5 の転送を保留しました。期限、証明書、実行環境を確認してください。");}
}
function onStarted() {
  if(shuttingDown)return;
  startupTrace.point("http-listening");
  // Restore only the already-selected subscription, once, after HTTP is up.
  // The connection owner drains this work on shutdown; no Task is dispatched.
  if (codexSubscription) void codexSubscription.restoreSavedAccount().catch(() => {
    console.warn("[ebi-team] 保存済みサブスク接続の復帰を保留しました。接続画面で状態を確認してください。自動再送はしていません。");
  });
  console.log(`[ebi-team] サーバ起動: http://${HOST}:${PORT}  (WS: ws://${HOST}:${PORT}/ws)`);
  if (loadedEnvKeys.length > 0) {
    // キー名のみ表示（値・トークンは出さない）。
    console.log(`[ebi-team] .env 読み込み: ${loadedEnvKeys.length}件 (${loadedEnvKeys.join(", ")})`);
  }
  console.log(`[ebi-team] 制御API: http://${HOST}:${PORT}/control/*  (loopback 無認証 / 非loopbackはトークン必須)`);
  if (authConfig.token) {
    console.log(`[ebi-team] 認証: EBI_AUTH_TOKEN 設定あり（非 loopback はトークン必須・/login で入力）`);
  } else if (HOST === "127.0.0.1" || HOST === "localhost") {
    console.log(`[ebi-team] 認証: 未設定（loopback 限定 bind のためローカル運用）`);
  } else {
    console.warn(
      `[ebi-team] 認証: EBI_AUTH_TOKEN 未設定のまま非 loopback に bind（${HOST}）。` +
        `非 loopback からのアクセスは全拒否されます。外部アクセスには EBI_AUTH_TOKEN を設定してください。`,
    );
  }
  console.log(`[ebi-team] spawn コマンド: ${COMMAND} ${COMMAND_ARGS.join(" ")}`.trim());
  console.log(`[ebi-team] デフォルト cwd: ${DEFAULT_CWD}`);
  console.log(`[ebi-team] idle しきい値: ${IDLE_THRESHOLD_MS}ms / registry ダンプ: ${DUMP_PATH}`);
  console.log(`[ebi-team] viewer 許可ルート: ${viewerRegistry.getRoots().join(", ")}`);
  console.log(
    `[ebi-team] context-guard: ${contextGuardConfig.enabled ? "on" : "off"}`
      + ` / 監視対象=${contextGuardConfig.targetId}`
      + ` / soft=${contextGuardConfig.softPct}% notify=${contextGuardConfig.hardPct}% critical=${contextGuardConfig.criticalPct}%`,
  );
  console.log(
    `[ebi-team] viewer 永続化: ${VIEWERS_PATH}（復元 ${viewerRestore.restored.length}件` +
      `${viewerRestore.skipped.length > 0 ? ` / skip ${viewerRestore.skipped.length}件` : ""}）`,
  );
  console.log(`[ebi-team] 配送ログ: ${deliveryLogPath() ?? "（無効・console のみ）"}`);
  console.log(`[ebi-team] 固定エビログ: ${fixedEbiLogPath() ?? "（無効・console のみ）"}`);
  console.log(`[ebi-team] 使用率履歴: ${usageHistoryPath() ?? "（無効）"}`);
  console.log(`[ebi-team] master MCP config: ${ROLE_MCP_CONFIG.master}`);
  // 監督機能の状態のみ表示。キー値は出さない。
  console.log(`[ebi-team] ${supervisor.describeStartup()}`);
  console.log(`[ebi-team] dev フロント: http://localhost:5173 （Vite）`);
  // pty master fd（/dev/ptmx）の保持本数を起動時＋5 分ごとにログする保険。
  // 枯渇すると spawn が "posix_spawnp failed." で失敗し続けるため、閾値超えは UI notice にも出す。
  startPtmxWatch({
    liveCount: () => registry.list().length,
    onAlert: (level, message) => {
      broadcast({ type: "notice", id: "ptmx-watch", text: `[${level}] ${message}` });
    },
  });
  // 固定エビの自動起動（非同期・失敗してもサーバは継続）。
  fixedEbiStartup = startFixedEbi();
}

process.off("SIGTERM", intake.stop);
process.off("SIGINT", intake.stop);
if (!intake.activate(serveApplication)) shutdown();
else if (earlyIntake) onStarted();
else httpServer.listen(PORT, HOST, onStarted);

function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  intake.stop();
  handoffPair?.close();
  stopTransfer?.();
  participants?.close();
  // Stop existing owners immediately, then drain the whole fixed startup too:
  // it may still own configuration admission or result-display storage reads.
  const operationsClosed = Promise.allSettled([fixedEbiStartup,task3Execution?.close(),task3Startup?.close(),taskService?.close(),
    integrationExecutionService?.close(), integrationReviewService?.close(),masterSession?.stop(),accountIdentityService.stop(),codexSubscription?.stop()]);
  console.log("\n[ebi-team] 終了処理: 全 agent を kill します");
  // 固定エビの監視を先に止め、kill による exit で再起動が走らないようにする。
  fixedEbi.stop();
  // chat master（PTY を持たない）は registry.killAll() の対象外なので個別に止める。
  registry.killAll();
  for (const ws of clients) ws.close();
  httpServer.close(() => { clearTimeout(closeConnections);void operationsClosed.then(results => {
    const failed = results.some(result => result.status === "rejected") ||
      !masterStorageReadyForShutdown(storageHostLease && storageHostLeaseRoot(storageHostLease.root));
    if(failed)console.error("[ebi-team] 終了処理の完了を確認できません。元の保存記録を保持し、次回起動時に状態を確認してください。");
    process.exit(failed?1:0);
  }); });
  // Close only this server's connections after the grace period. A storage
  // helper may still be committing: elapsed time cannot authorize process exit.
  const closeConnections=setTimeout(()=>{for(const ws of clients)ws.terminate();httpServer.closeAllConnections();},5000);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
