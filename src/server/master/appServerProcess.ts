// Explicit local process boundary for the App Server client. This module is
// not wired to the existing master or worker startup paths. It never retries.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { CodexAppServerClient, type AppServerClientOptions } from "./appServerClient.ts";
import { WindowsProcessTree, type ContainedProcessOptions, type ProcessTreeIdentity, type ProcessTreeReceipt } from "./windowsProcessTree.ts";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import { WINDOWS_ATTESTED_SUPERVISOR, windowsLaunchPathIdentity, type WindowsRootLaunchProof } from "./windowsRootAttestation.ts";
import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { win32 } from "node:path";
import { windowsJobSource } from "./windowsJobSource.ts";
import { bindWindowsRootConnection, verifyWindowsRootConnection, observeWindowsRootConnection, revokeWindowsRootConnection, observeWindowsRootLaunch, type WindowsRootConnectionLease } from "./windowsProcessTree.ts";
import type { CodexProviderTurnInspection } from "./appServerClient.ts";
import { createGuardedAppServerClient } from "./guardedAppServerClient.ts";
import { metadataRuntimeLocation, verifyMetadataRuntimePackage, assertMetadataRuntimePackageUnchanged, type VerifiedMetadataRuntimePackage } from "./metadataRuntimePackage.ts";
import { captureMetadataHomeBinding, assertMetadataHomeBindingUnchanged, assertMetadataSelectedPathBound, type MetadataHomeBinding } from "./metadataHomeBinding.ts";

// App-owned offline package; production registry/default hold stays off.
const ISOLATED_METADATA_HOST_CANDIDATE = Object.freeze({
  profileId:"negi-offline-metadata-v12",
  upstreamCommit:"740e5af33c71225640e0c1c1555c514c2c93ab74",
  executable:metadataRuntimeLocation().executable,
  imageSha256:"2505ab604f317a853fb43eddc3bf809077262a41bf48753b0ec7cf23b93e8190",
  imageSizeBytes:275523584,
  abi:"negi-isolated-app-server/2",
  descriptor:"negi-isolated-app-server/2;tools=;metadata=current-selection-v1",
  args:Object.freeze(["--tools","[]"]),
  supervisor:WINDOWS_ATTESTED_SUPERVISOR,
  supervisorSourceSha256:createHash("sha256").update(windowsJobSource).digest("hex"),
  rootRenewalTimeoutMs:3000,rpcTimeoutMs:10_000,startupTimeoutMs:15_000,stopTimeoutMs:15_000,
  sessionIdleTimeoutMs:30_000,sessionInspectionTimeoutMs:120_000,
  environmentPolicy:"direct-sanitized-v1",
  registered:false,executionEnabled:false,defaultNativeLaunchHold:true,
});
export interface MetadataCandidatePaths {taskCwd:string;codexHome:string;runRoot:string}
type Admission={paths:MetadataCandidatePaths;envSha256:string;runtimePackage:VerifiedMetadataRuntimePackage;homeBinding:MetadataHomeBinding};
const admissions=new WeakMap<WindowsProcessTree,Admission>();
const fixtureRoot=metadataRuntimeLocation().fixtureRoot;
async function canonicalDirectory(value:unknown):Promise<string>{
  if(typeof value!=="string"||value.length>4096||!win32.isAbsolute(value)||value.includes("\0"))throw Error("Candidate runtime directory invalid");
  const path=win32.resolve(value),base=windowsLaunchPathIdentity(fixtureRoot);
  if(windowsLaunchPathIdentity(value)!==windowsLaunchPathIdentity(path))throw Error("Candidate runtime path must be canonical");
  if(!windowsLaunchPathIdentity(path).startsWith(base+"/"))throw Error("Offline candidate directory must be inside the app-owned metadata fixtures");
  let current=path;
  for(let depth=0;;depth++){
    if(depth>64)throw Error("Candidate runtime ancestry too deep");
    const info=await lstat(current);
    if(!info.isDirectory()||info.isSymbolicLink()||windowsLaunchPathIdentity(await realpath(current))!==windowsLaunchPathIdentity(current))throw Error("Candidate runtime directory alias rejected");
    const parent=win32.dirname(current);if(parent===current)break;current=parent;
  }
  return path;
}
async function launchCodeOwnedMetadataTree(input:MetadataCandidatePaths):Promise<WindowsProcessTree>{
  if(!input||Object.keys(input).sort().join(",")!=="codexHome,runRoot,taskCwd")throw Error("Candidate paths require exactly three inputs");
  const captured={...input};
  const paths={taskCwd:await canonicalDirectory(captured.taskCwd),codexHome:await canonicalDirectory(captured.codexHome),runRoot:await canonicalDirectory(captured.runRoot)};
  const overlaps=(left:string,right:string)=>{
    const a=windowsLaunchPathIdentity(left),b=windowsLaunchPathIdentity(right);
    return a===b||a.startsWith(b+"/")||b.startsWith(a+"/");
  };
  if(overlaps(paths.codexHome,paths.runRoot)||overlaps(paths.taskCwd,paths.runRoot))throw Error("Candidate run output must be separate");
  const homeBinding=await captureMetadataHomeBinding(paths.codexHome,fixtureRoot,[paths.runRoot,paths.taskCwd]);
  const profile=ISOLATED_METADATA_HOST_CANDIDATE,runtimePackage=await verifyMetadataRuntimePackage();
  const env={CODEX_HOME:paths.codexHome,HOME:paths.codexHome,USERPROFILE:paths.codexHome,TEMP:paths.runRoot,TMP:paths.runRoot,
    PATH:"C:\\Windows\\System32;C:\\Windows",SystemRoot:"C:\\Windows",WINDIR:"C:\\Windows"};
  const envSha256=createHash("sha256").update(JSON.stringify(Object.keys(env).sort().map(key=>[key,env[key as keyof typeof env]]))).digest("hex");
  const tree=await WindowsProcessTree.launch({executable:profile.executable,args:[...profile.args],cwd:paths.taskCwd,env,trustedRoot:paths.runRoot,
    rootAttestation:{imageSha256:profile.imageSha256,abi:profile.abi,descriptor:profile.descriptor}});
  try{
    // Native image/ancestor handles now pin the measured executable through Job0.
    await assertMetadataRuntimePackageUnchanged(runtimePackage);
    await assertMetadataHomeBindingUnchanged(homeBinding,fixtureRoot,[paths.runRoot,paths.taskCwd]);
    admissions.set(tree,{paths,envSha256,runtimePackage,homeBinding});return tree;
  }catch(error){try{await tree.stop(profile.stopTimeoutMs)}catch{}throw error}
}
function assertCodeOwnedMetadataTree(tree:WindowsProcessTree,proof:WindowsRootLaunchProof):void{
  const admission=admissions.get(tree),profile=ISOLATED_METADATA_HOST_CANDIDATE;
  if(!admission||proof.imageSizeBytes!==profile.imageSizeBytes||proof.imageSha256!==profile.imageSha256||
    windowsLaunchPathIdentity(proof.imagePath)!==windowsLaunchPathIdentity(profile.executable)||proof.abi!==profile.abi||proof.descriptor!==profile.descriptor||
    JSON.stringify(proof.args)!==JSON.stringify(profile.args)||proof.envSha256!==admission.envSha256||
    windowsLaunchPathIdentity(proof.cwd)!==windowsLaunchPathIdentity(admission.paths.taskCwd)||proof.helperSha256!==profile.supervisor.sha256||
    proof.supervisorSourceSha256!==profile.supervisorSourceSha256||proof.envPolicy!==profile.environmentPolicy)
    throw Error("Tree has no complete code-owned metadata admission");
}

/** Module-private client: neither the tree nor its streams can escape via a factory. */
const closedMetadataClients=new WeakSet<CodexAppServerClient>();
const metadataClientLifecycle=new WeakMap<CodexAppServerClient,{revoke:()=>void;invalidate:()=>void}>();
class BoundMetadataInspectionClient extends CodexAppServerClient {
  #binding:{tree:WindowsProcessTree;lease:WindowsRootConnectionLease}|null=null;
  constructor(tree:WindowsProcessTree,onLifecycleClose:()=>void){
    const proof=observeWindowsRootLaunch(tree);if(!proof)throw Error("Candidate root unavailable");assertCodeOwnedMetadataTree(tree,proof);
    super(tree.child.stdout,tree.child.stdin,{transportTimeoutMs:ISOLATED_METADATA_HOST_CANDIDATE.rpcTimeoutMs});
    try{
      const lease=bindWindowsRootConnection(tree,this,tree.child.stdout,tree.child.stdin);this.#binding={tree,lease};
      const lifecycle={revoke:()=>revokeWindowsRootConnection(lease,this),invalidate:onLifecycleClose};metadataClientLifecycle.set(this,lifecycle);
      if(closedMetadataClients.has(this)){lifecycle.revoke();lifecycle.invalidate()}
    }
    catch(error){this.close(error as Error);throw error}
  }
  protected override onTransportClosed(_reason:Error):void {
    closedMetadataClients.add(this);const lifecycle=metadataClientLifecycle.get(this);lifecycle?.revoke();lifecycle?.invalidate();
  }
  async renew():Promise<void>{
    const bound=this.#binding;if(!bound||closedMetadataClients.has(this))throw Error("Metadata root authority unavailable");
    const proof=await verifyWindowsRootConnection(bound.lease,this,bound.tree.child.stdout,bound.tree.child.stdin);
    if(!proof){this.close(Error("Fresh metadata root verification failed"));throw Error("Fresh metadata root verification failed")}
    try{
      assertCodeOwnedMetadataTree(bound.tree,proof);
      const admission=admissions.get(bound.tree);if(!admission)throw Error("Metadata home admission unavailable");
      await assertMetadataHomeBindingUnchanged(admission.homeBinding,fixtureRoot,[admission.paths.runRoot,admission.paths.taskCwd]);
    }catch(error){this.close(error as Error);throw error}
  }
  protected override async request(method:string,params:unknown):Promise<unknown>{
    try{
      if(!new Set(["initialize","account/read","thread/read","thread/turns/list","thread/items/list"]).has(method))throw Error("Metadata candidate RPC is outside its fixed allowlist");
      await this.renew();const result=await super.request(method,params);await this.renew();
      if(method==="initialize"&&(!result||typeof result!=="object"||Array.isArray(result)||
        (result as Record<string,unknown>).userAgent!==ISOLATED_METADATA_HOST_CANDIDATE.descriptor))throw Error("Frozen metadata descriptor differs");
      return result;
    }catch(error){this.close(error as Error);throw error}
  }
}

type CandidateExpected={cwd:string;modelProvider:string;model:string;reasoningEffort:string|null};
type RawSafety=Awaited<ReturnType<CodexAppServerClient["inspectProviderTurnProcessSafety"]>>;
export interface AttestedMetadataCandidateInspection extends CodexProviderTurnInspection {
  schema:"negi-attested-metadata-inspection/1";
  profileId:string;
  processSafety:RawSafety["processSafety"];
  rootReceipt:ProcessTreeReceipt;
  registered:false;executionEnabled:false;accountProvenanceVerified:false;
}
export interface MetadataCandidateSession {
  inspect(threadId:string,turnId:string,expected:CandidateExpected):Promise<AttestedMetadataCandidateInspection>;
  stop():Promise<void>;
}
type SessionState={process:AppServerProcess;client:BoundMetadataInspectionClient;tree:WindowsProcessTree;paths:MetadataCandidatePaths;phase:"new"|"inspecting"|"finalizing"|"complete"|"invalid";timer:NodeJS.Timeout|null;invalidate:()=>void};
const metadataSessions=new WeakMap<MetadataCandidateSession,SessionState>();
const metadataResults=new WeakSet<AttestedMetadataCandidateInspection>();
/** A cloned or JSON-deserialized result has no authority in this process. */
export function isAttestedMetadataCandidateInspection(value:unknown):value is AttestedMetadataCandidateInspection {
  return typeof value==="object"&&value!==null&&metadataResults.has(value as AttestedMetadataCandidateInspection);
}
const passiveItemTypes=new Set(["agentMessage","userMessage","reasoning","plan","contextCompaction"]);
const candidateSessionMethods={
  async inspect(this:MetadataCandidateSession,threadId:string,turnId:string,expected:CandidateExpected):Promise<AttestedMetadataCandidateInspection>{
    const state=metadataSessions.get(this);
    if(!state||state.phase!=="new")throw Error("Metadata candidate session is unavailable or already consumed");
    state.phase="inspecting";
    if(state.timer)clearTimeout(state.timer);
    state.timer=setTimeout(state.invalidate,ISOLATED_METADATA_HOST_CANDIDATE.sessionInspectionTimeoutMs);
    try{
      if(!expected||Object.keys(expected).sort().join(",")!=="cwd,model,modelProvider,reasoningEffort"||
        typeof expected.cwd!=="string"||windowsLaunchPathIdentity(expected.cwd)!==windowsLaunchPathIdentity(state.paths.taskCwd)||
        !expected.model||!expected.modelProvider||!(expected.reasoningEffort===null||typeof expected.reasoningEffort==="string"))throw Error("Metadata candidate requires complete registered Task expectations");
      const captured={...expected};
      await state.client.renew();
      await state.process.client.initialize();
      const raw=await state.process.client.inspectProviderTurnProcessSafety(threadId,turnId,captured);
      if(state.phase!=="inspecting"||!raw.found||!raw.completeSearch||!raw.processSafety.inventoryComplete||
        raw.processSafety.metadataSnapshotConsistent!==true||!raw.metadataSnapshot?.historyRevision||
        raw.processSafety.itemTypes.some(type=>!passiveItemTypes.has(type)))throw Error("Metadata candidate inspection is incomplete or contains executable items");
      const admitted=admissions.get(state.tree);if(!admitted)throw Error("Metadata home admission unavailable");
      assertMetadataSelectedPathBound(admitted.homeBinding,raw.metadataSnapshot.selectedPath,raw.metadataSnapshot.archived);
      await state.client.renew();
      if(state.phase!=="inspecting"||state.process.client.dispatchBlocked)throw Error("Metadata candidate was invalidated during inspection");
      state.phase="finalizing";
      if(state.timer){clearTimeout(state.timer);state.timer=null}
      const exit=await state.process.stop(ISOLATED_METADATA_HOST_CANDIDATE.stopTimeoutMs);
      const receipt=exit.treeReceipt;
      if(state.phase!=="finalizing"||exit.error||!receipt||receipt.schema!=="negi-windows-job/2"||receipt.activeProcesses!==0||receipt.id!==state.tree.identity.id||
        receipt.rootPid!==state.tree.identity.rootPid)throw Error("Metadata candidate lacks matching signed empty-Job receipt");
      const admission=admissions.get(state.tree);if(!admission)throw Error("Metadata package admission unavailable");
      await assertMetadataRuntimePackageUnchanged(admission.runtimePackage);
      await assertMetadataHomeBindingUnchanged(admission.homeBinding,fixtureRoot,[state.paths.runRoot,state.paths.taskCwd]);
      if(state.phase!=="finalizing")throw Error("Metadata candidate invalidated during package finalization");
      state.phase="complete";
      const result=Object.freeze({...raw,schema:"negi-attested-metadata-inspection/1" as const,profileId:ISOLATED_METADATA_HOST_CANDIDATE.profileId,
        metadataSnapshot:Object.freeze({...raw.metadataSnapshot}),
        processSafety:Object.freeze({...raw.processSafety,itemTypes:Object.freeze([...raw.processSafety.itemTypes]) as unknown as string[],
          currentSelectionVerified:true,complete:true,noExecutableItems:true}),
        rootReceipt:Object.freeze({...receipt}),registered:false as const,executionEnabled:false as const,accountProvenanceVerified:false as const});
      metadataResults.add(result);return result;
    }catch(error){state.invalidate();state.phase="invalid";try{await state.process.stop(ISOLATED_METADATA_HOST_CANDIDATE.stopTimeoutMs)}catch{}throw error}
  },
  async stop(this:MetadataCandidateSession):Promise<void>{
    const state=metadataSessions.get(this);if(!state)throw Error("Metadata candidate session is not owned");
    if(state.phase==="complete")return;
    if(state.timer){clearTimeout(state.timer);state.timer=null}
    state.phase="invalid";state.process.client.close(Error("Metadata candidate session explicitly stopped"));await state.process.stop(ISOLATED_METADATA_HOST_CANDIDATE.stopTimeoutMs);
  },
};

export interface AppServerProcessOptions {
  executable: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  stderrLimitBytes?: number;
  client?: AppServerClientOptions;
  signal?: AbortSignal;
  /** Requires launchContained; a plain spawn must never ignore this contract. */
  rootAttestation?: ContainedProcessOptions["rootAttestation"];
}
export interface AppServerExit {
  code: number | null;
  signal: NodeJS.Signals | null;
  error: string | null;
  stderrBytes: number;
  treeReceipt?: ProcessTreeReceipt | null;
}
/** Host-owned lifecycle port; this interface grants no tool or account admission. */
export interface AppServerProcessOwner {
  readonly client: CodexAppServerClient;
  readonly pid: number | null;
  readonly exited: Promise<AppServerExit>;
  stop(graceMs?: number): Promise<AppServerExit>;
}
/** A factory retained a durable fence because cleanup or integrity is unknown. */
export class AppServerLaunchHeldError extends Error {}

/** The model process does not need the browser's application login secret. */
export function appServerChildEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return withoutControlPlaneEnv(env);
}

export class AppServerProcess {
  readonly client: CodexAppServerClient;
  readonly pid: number | null;
  readonly exited: Promise<AppServerExit>;
  readonly treeIdentity: ProcessTreeIdentity | null;
  private stderrTail: Buffer = Buffer.alloc(0);
  private stderrBytes = 0;
  private readonly stderrLimitBytes: number;
  private settled = false;

  private constructor(private readonly child: ChildProcessWithoutNullStreams,
                      options: AppServerProcessOptions,private readonly tree?:WindowsProcessTree,boundClient?:CodexAppServerClient,
                      private readonly connectionLifecycle?: Pick<ReturnType<typeof createGuardedAppServerClient>, "failure" | "beginShutdown" | "processExited">) {
    this.pid = tree?.identity.rootPid ?? child.pid ?? null;
    this.treeIdentity=tree?.identity??null;
    this.stderrLimitBytes = options.stderrLimitBytes ?? 16_384;
    this.client = boundClient??new CodexAppServerClient(child.stdout, child.stdin, options.client);
    this.exited = tree ? tree.exited.then(result=>{
      this.settled=true;this.connectionLifecycle?.processExited();this.client.close(new Error(result.error??"Contained App Server exited"));
      return {code:result.receipt?.rootCode??result.code,signal:null,error:result.error??this.connectionLifecycle?.failure()?.message??null,stderrBytes:this.stderrBytes,treeReceipt:result.receipt};
    }) : new Promise<AppServerExit>((resolve) => {
      let spawnError: Error | null = null;
      child.on("error", (error) => { spawnError = error; });
      child.on("close", (code, signal) => {
        if (this.settled) return;
        this.settled = true;
        const reason = spawnError ?? new Error(`App Server process exited (code=${code}, signal=${signal})`);
        this.client.close(reason);
        resolve({ code, signal, error: spawnError?.message ?? null,
          stderrBytes: this.stderrBytes });
      });
    });
    child.stderr.on("data", (chunk: Buffer | string) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      this.stderrBytes += bytes.length;
      this.stderrTail = this.stderrLimitBytes === 0 ? Buffer.alloc(0) :
        bytes.length >= this.stderrLimitBytes
          ? bytes.subarray(bytes.length - this.stderrLimitBytes)
          : Buffer.concat([this.stderrTail, bytes]).subarray(
            Math.max(0, this.stderrTail.length + bytes.length - this.stderrLimitBytes));
    });
  }

  static launch(options: AppServerProcessOptions): AppServerProcess {
    if (options.rootAttestation !== undefined) throw Error("Root attestation requires a contained App Server launch");
    if (!options.executable || !options.cwd || !Array.isArray(options.args) ||
        options.args.some((arg) => typeof arg !== "string") ||
        (options.stderrLimitBytes !== undefined &&
          (!Number.isSafeInteger(options.stderrLimitBytes) || options.stderrLimitBytes < 0 ||
           options.stderrLimitBytes > 65_536))) {
      throw new Error("App Server process options invalid");
    }
    const child = spawn(options.executable, options.args, {
      cwd: options.cwd, env: appServerChildEnv(options.env),
      stdio: ["pipe", "pipe", "pipe"], shell: false, windowsHide: true, signal: options.signal,
    });
    try { return new AppServerProcess(child, options); }
    catch (error) { child.kill(); throw error; }
  }

  /** Explicit containment, no fallback. Job membership begins at CreateProcess. */
  static async launchContained(options:AppServerProcessOptions,trustedRoot:string):Promise<AppServerProcess>{
    const tree=await WindowsProcessTree.launch({...options,env:appServerChildEnv(options.env),trustedRoot});
    try {
      if (!options.rootAttestation) return new AppServerProcess(tree.child,options,tree);
      // The Windows root registry binds this owner to the original streams;
      // copied proof JSON or a detached/fake tree cannot acquire this lease.
      const owner = Object.freeze({ kind: "attested-app-server-connection" });
      const lease = bindWindowsRootConnection(tree, owner, tree.child.stdout, tree.child.stdin);
      const connection = createGuardedAppServerClient(tree.child.stdout, tree.child.stdin, {
        async renew() {
          if (!await verifyWindowsRootConnection(lease, owner, tree.child.stdout, tree.child.stdin))
            throw Error("App Server root connection is unavailable");
        },
        assertLive() {
          if (!observeWindowsRootConnection(lease, owner, tree.child.stdout, tree.child.stdin))
            throw Error("App Server root connection is no longer live");
        },
        revoke() { revokeWindowsRootConnection(lease, owner); },
      }, options.client, () => { void tree.stop().catch(() => {}); });
      await connection.renew();
      return new AppServerProcess(tree.child,options,tree,connection.client,connection);
    } catch(error) { await tree.stop(); throw error; }
  }

  /** Offline, one-shot, code-owned factory. No raw process/client/stream escapes. */
  static async launchMetadataCandidate(paths:MetadataCandidatePaths):Promise<MetadataCandidateSession>{
    const captured={...paths},tree=await launchCodeOwnedMetadataTree(captured);
    try{
      let lifecycleClosed=false,notifyLifecycleClose:()=>void=()=>{lifecycleClosed=true};
      const client=new BoundMetadataInspectionClient(tree,()=>notifyLifecycleClose());
      const processOwner=new AppServerProcess(tree.child,{executable:ISOLATED_METADATA_HOST_CANDIDATE.executable,
        args:[...ISOLATED_METADATA_HOST_CANDIDATE.args],cwd:captured.taskCwd,stderrLimitBytes:0},tree,client);
      const session=Object.freeze({...candidateSessionMethods});
      const state:SessionState={process:processOwner,client,tree,paths:captured,phase:"new",timer:null,invalidate:()=>{}};metadataSessions.set(session,state);
      // Unexpected lifecycle termination poisons the session before asynchronous cleanup.
      const invalidate=()=>{
        if(state.phase!=="new"&&state.phase!=="inspecting")return;
        state.phase="invalid";if(state.timer){clearTimeout(state.timer);state.timer=null}
        client.close(Error("Metadata candidate lifecycle or deadline invalidated"));
        void processOwner.stop(ISOLATED_METADATA_HOST_CANDIDATE.stopTimeoutMs).catch(()=>{});
      };
      state.invalidate=invalidate;state.timer=setTimeout(invalidate,ISOLATED_METADATA_HOST_CANDIDATE.sessionIdleTimeoutMs);
      notifyLifecycleClose=invalidate;if(lifecycleClosed)invalidate();
      tree.child.stdout.on("end",invalidate);tree.child.stdout.on("close",invalidate);tree.child.stdout.on("error",invalidate);
      tree.child.stdin.on("finish",invalidate);tree.child.stdin.on("close",invalidate);tree.child.stdin.on("error",invalidate);tree.child.on("close",invalidate);
      return session;
    }catch(error){try{await tree.stop(15_000)}catch{}throw error}
  }

  /** Bounded diagnostic only. Never logged automatically. */
  get stderr(): { bytes: number; tail: string } {
    return { bytes: this.stderrBytes, tail: this.stderrTail.toString("utf8") };
  }

  /** Flush the original contained process via EOF before closing its Job. */
  async finishContained(graceMs = 15_000): Promise<AppServerExit> {
    if (!this.tree || !Number.isSafeInteger(graceMs) || graceMs < 1 || graceMs > 120_000)
      throw Error("Orderly contained finish options invalid");
    this.connectionLifecycle?.beginShutdown();
    this.child.stdin.end();
    const timer = setTimeout(() => void this.tree!.stop().catch(() => {}), graceMs);
    try { return await this.exited; } finally { clearTimeout(timer); }
  }

  /** Stop only this owned child. No automatic restart or fallback. */
  async stop(graceMs = 3000): Promise<AppServerExit> {
    if (!Number.isSafeInteger(graceMs) || graceMs < 1 || (this.tree && graceMs > 120_000)) throw new Error("stop grace invalid");
    this.connectionLifecycle?.beginShutdown();
    if(this.tree){await this.tree.stop(graceMs);return this.exited}
    if (!this.settled) this.child.kill();
    const timer = setTimeout(() => {
      if (!this.settled) this.child.kill("SIGKILL");
    }, graceMs);
    try { return await this.exited; }
    finally { clearTimeout(timer); }
  }
}
