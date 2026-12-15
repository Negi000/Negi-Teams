// Unregistered account observation. App-owned source namespace only; no Task settlement.
import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AppServerTransport } from './appServerTransport.ts';
import { assertLocalCanonicalPath, directoryChain, pathIdentity, pathsOverlap } from './accountCandidatePaths.ts';
import { accountRuntimeLocation, ACCOUNT_RUNTIME_PROFILE, verifyAccountRuntimePackage, assertAccountRuntimePackageUnchanged, assertExternalAccountRuntimeDisjoint, type VerifiedAccountRuntimePackage } from './accountRuntimePackage.ts';
import { captureCredentialHomeBinding, assertCredentialHomeBindingUnchanged, type CredentialHomeBinding } from './credentialHomeBinding.ts';
import { isProtectedAccountReferenceAuthority, type ProtectedAccountReferenceAuthority } from '../orchestration/protectedAccountReference.ts';
import { isSelectedAccountSource, prepareSelectedAccountRun, readPreparedSelectedAccountRun, releasePreparedSelectedAccountRun,
  type SelectedAccountSource, type PreparedSelectedAccountRun } from '../orchestration/selectedAccountSource.ts';
import { parseAccountIdentityResponse, assertAccountInitialization, isPassiveInitializationNotice } from './accountIdentityResponse.ts';
import { WINDOWS_ATTESTED_SUPERVISOR, windowsLaunchPathIdentity, type WindowsRootLaunchProof } from './windowsRootAttestation.ts';
import { windowsJobSource } from './windowsJobSource.ts';
import { WindowsProcessTree, observeWindowsRootLaunch, bindWindowsRootConnection, verifyWindowsRootConnection, revokeWindowsRootConnection,
  matchesProcessTreeReceipt, type WindowsRootConnectionLease, type ProcessTreeReceipt } from './windowsProcessTree.ts';

const location=accountRuntimeLocation();
const profile=Object.freeze({...ACCOUNT_RUNTIME_PROFILE,id:'negi-current-account-v18',
  supervisorSourceSha256:createHash('sha256').update(windowsJobSource).digest('hex'),
  rpcTimeoutMs:12000,stopTimeoutMs:15000,idleTimeoutMs:30000,observationTimeoutMs:60000});

export interface CurrentAccountCandidatePaths {taskCwd:string;codexHome:string;runRoot:string}
export interface CurrentAccountObservation {
  readonly schema:'negi-current-account-observation/1';readonly profileId:string;readonly at:string;
  readonly accountRef:string;readonly authorityRef:string;readonly referenceVersion:'protected-account-v1';
  readonly backendIdentityVerified:true;readonly taskProvenance:'none';readonly fixtureOnly:true;
  readonly rootReceipt:Readonly<ProcessTreeReceipt>;
  readonly registered:false;readonly executionEnabled:false;readonly accountProvenanceVerified:false;
  readonly configuredAccountMatched:false;readonly originalDispatchAccountVerified:false;
  readonly canClose:false;readonly schedulerSettled:false;readonly automaticResend:false;
}
export interface CurrentAccountCandidateSession {observe():Promise<CurrentAccountObservation>;stop():Promise<void>}
export interface SelectedAccountObservation extends Omit<CurrentAccountObservation,'schema'|'fixtureOnly'> {
  readonly schema:'negi-selected-account-observation/1';readonly fixtureOnly:false;
  readonly sourceRef:string;readonly sourceVersion:number;readonly selectedAccountMatched:true;
}
export interface SelectedAccountCandidateSession {observe():Promise<SelectedAccountObservation>;stop():Promise<void>}
type AccountObservation=CurrentAccountObservation|SelectedAccountObservation;
type AccountSession=CurrentAccountCandidateSession|SelectedAccountCandidateSession;
type Admission={paths:CurrentAccountCandidatePaths;namespace:string;source:SelectedAccountSource|null;
  home:CredentialHomeBinding;signer:ProtectedAccountReferenceAuthority;envSha256:string;runtimePackage:VerifiedAccountRuntimePackage};
const admissions=new WeakMap<WindowsProcessTree,Admission>();
const observations=new WeakSet<object>();
const selectedObservations=new WeakSet<object>();
export function isCurrentAccountObservation(value:unknown):value is CurrentAccountObservation {return value!==null&&typeof value==='object'&&observations.has(value);}
export function isSelectedAccountObservation(value:unknown):value is SelectedAccountObservation {return value!==null&&typeof value==='object'&&selectedObservations.has(value);}
/** Diagnostics only; neither these paths nor this value grant an admission. */
export function currentAccountCandidateLocation(){return Object.freeze({fixtureRoot:location.fixtureRoot,profileId:profile.id,mainIntegrated:true as const});}

function assertCodeOwnedTree(tree:WindowsProcessTree,proof:WindowsRootLaunchProof):Admission {
  const admission=admissions.get(tree);
  if(!admission||proof.schema!=='negi-windows-root-launch/3'||proof.envPolicy!=='credential-direct-sanitized-v1'||
    proof.imageSha256!==profile.imageSha256||proof.imageSizeBytes!==profile.imageSizeBytes||windowsLaunchPathIdentity(proof.imagePath)!==windowsLaunchPathIdentity(location.executable)||
    proof.abi!==profile.abi||proof.descriptor!==profile.descriptor||!isDeepStrictEqual(proof.args,profile.args)||
    proof.supervisorSourceSha256!==profile.supervisorSourceSha256||proof.helperSha256!==WINDOWS_ATTESTED_SUPERVISOR.sha256||
    proof.envSha256!==admission.envSha256||pathIdentity(proof.cwd)!==pathIdentity(admission.paths.taskCwd)||!isDeepStrictEqual(proof.credentialPin,admission.home.credentialPin))
    throw Error('Current-account root admission invalid');
  return admission;
}
async function assertSources(admission:Admission) {
  if(admission.source)await admission.source.assertUnchanged();
  await assertCredentialHomeBindingUnchanged(admission.home,admission.namespace,[admission.paths.runRoot,admission.paths.taskCwd]);
  await admission.signer.assertUnchanged();
}

/** No tree, streams, transport, callback, nonce or request API escapes this class. */
class BoundCurrentAccountClient {
  #tree:WindowsProcessTree;#lease:WindowsRootConnectionLease;#transport:AppServerTransport;#closed=false;#stderrBytes=0;
  constructor(tree:WindowsProcessTree,onClose:()=>void) {
    const proof=observeWindowsRootLaunch(tree);if(!proof)throw Error('Current-account root unavailable');assertCodeOwnedTree(tree,proof);
    this.#tree=tree;this.#lease=bindWindowsRootConnection(tree,this,tree.child.stdout,tree.child.stdin);
    const invalidate=()=>{this.#closed=true;revokeWindowsRootConnection(this.#lease,this);onClose();};
    const rejectUnexpected=()=>this.close();
    this.#transport=new AppServerTransport(tree.child.stdout,tree.child.stdin,{timeoutMs:profile.rpcTimeoutMs,maxLineBytes:8192,
      onClose:invalidate,onUnknownMessage:rejectUnexpected,onServerRequest:rejectUnexpected,
      onNotification:(method,params)=>{
        // The frozen native host sends this passive notification at initialize.
        // It is ignored and never contributes to identity or session authority.
        if(!isPassiveInitializationNotice(method,params))rejectUnexpected();
      }});
    // Drain without retaining or exposing stderr. Excess output invalidates the
    // admitted connection; the session owner then stops the exact owned Job.
    tree.child.stderr.on('data',(chunk:Buffer|string)=>{
      this.#stderrBytes+=Buffer.isBuffer(chunk)?chunk.length:Buffer.byteLength(chunk);
      if(this.#stderrBytes>65536)this.close();
    });
    tree.child.stderr.on('error',()=>this.close());
  }
  close(){if(this.#closed)return;this.#closed=true;revokeWindowsRootConnection(this.#lease,this);this.#transport.close(Error('Current-account connection closed'));}
  async renew():Promise<void> {
    try {
      if(this.#closed)throw Error();
      const proof=await verifyWindowsRootConnection(this.#lease,this,this.#tree.child.stdout,this.#tree.child.stdin);
      if(!proof)throw Error();await assertSources(assertCodeOwnedTree(this.#tree,proof));
      if(this.#closed)throw Error();
    }catch{this.close();throw Error('Current-account connection verification failed');}
  }
  async #request(method:'initialize'|'account/identity/read',params:unknown):Promise<unknown> {
    try {await this.renew();const result=await this.#transport.request(method,params);await this.renew();return result;}
    catch{this.close();throw Error('Current-account request failed');}
  }
  async initialize():Promise<void> {
    const raw=await this.#request('initialize',{clientInfo:{name:'negi_current_account',version:'18'},capabilities:{experimentalApi:false}});
    const admission=admissions.get(this.#tree);
    try{if(!admission)throw Error();assertAccountInitialization(raw,profile.descriptor,admission.paths.codexHome);}
    catch{this.close();throw Error('Current-account descriptor invalid');}
    this.#transport.notify('initialized',{});
  }
  async observeIdentity():Promise<string> {
    const nonce=randomBytes(32).toString('hex');
    return parseAccountIdentityResponse(await this.#request('account/identity/read',{nonce}),nonce);
  }
}

type SessionState={tree:WindowsProcessTree;client:BoundCurrentAccountClient;admission:Admission;
  phase:'new'|'observing'|'finalizing'|'complete'|'invalid';timer:NodeJS.Timeout|null;
  receipt:ProcessTreeReceipt|null;cleanup:()=>Promise<ProcessTreeReceipt>;release:()=>Promise<void>;invalidate:()=>void;onFinished:(confirmed:boolean)=>void};
const sessions=new WeakMap<object,SessionState>();
/** Copies for QA diagnostics only. These values cannot mint an observation. */
export function inspectCurrentAccountCandidateSession(session:CurrentAccountCandidateSession) {
  const state=sessions.get(session);if(!state)throw Error('Current-account session is not original');
  return Object.freeze({schema:'negi-current-account-session-diagnostic/1' as const,diagnosticOnly:true as const,
    phase:state.phase,rootPid:state.tree.identity.rootPid,treeId:state.tree.identity.id,signedJobZeroConfirmed:state.receipt!==null,
    registered:false as const,executionEnabled:false as const,taskProvenance:'none' as const});
}
const methods={
  async observe(this:AccountSession):Promise<AccountObservation> {
    const state=sessions.get(this);
    if(!state||state.phase!=='new')throw Error('Current-account session unavailable or consumed');
    state.phase='observing';if(state.timer)clearTimeout(state.timer);state.timer=setTimeout(state.invalidate,profile.observationTimeoutMs);
    try {
      await state.client.initialize();if(state.phase!=='observing')throw Error();
      const accountId=await state.client.observeIdentity();if(state.phase!=='observing')throw Error();
      // No raw account ID crosses this module boundary or enters an evidence file.
      const accountRef=await state.admission.signer.derive('openai',accountId);
      if(state.admission.source&&accountRef!==state.admission.source.accountRef)throw Error();
      await state.client.renew();if(state.phase!=='observing')throw Error();
      state.phase='finalizing';if(state.timer){clearTimeout(state.timer);state.timer=null;}
      const receipt=await state.cleanup(),exit=await state.tree.exited;
      if(state.phase!=='finalizing'||exit.error||exit.code!==0||!matchesProcessTreeReceipt(state.tree.identity,receipt)||receipt.activeProcesses!==0)throw Error();
      await assertSources(state.admission);
      await assertAccountRuntimePackageUnchanged(state.admission.runtimePackage);if(state.phase!=='finalizing')throw Error();
      await state.release();
      if(state.admission.source)await state.admission.source.assertUnchanged();
      await state.admission.signer.assertUnchanged();if(state.phase!=='finalizing')throw Error();
      state.phase='complete';
      const source=state.admission.source;
      const result:AccountObservation=Object.freeze({...source?{schema:'negi-selected-account-observation/1' as const,fixtureOnly:false as const,
          sourceRef:source.sourceRef,sourceVersion:source.version,selectedAccountMatched:true as const}:
        {schema:'negi-current-account-observation/1' as const,fixtureOnly:true as const},profileId:profile.id,at:new Date().toISOString(),accountRef,
        authorityRef:state.admission.signer.authorityRef,referenceVersion:state.admission.signer.referenceVersion,
        backendIdentityVerified:true,taskProvenance:'none',rootReceipt:Object.freeze({...receipt}),
        registered:false,executionEnabled:false,accountProvenanceVerified:false,configuredAccountMatched:false,originalDispatchAccountVerified:false,
        canClose:false,schedulerSettled:false,automaticResend:false});
      (source?selectedObservations:observations).add(result);state.onFinished(true);return result;
    }catch{state.invalidate();try{await state.cleanup();}catch{}let confirmed=state.receipt!==null;
      if(confirmed)try{await state.release();}catch{confirmed=false;}state.onFinished(confirmed);throw Error('Current-account observation unavailable');}
  },
  async stop(this:AccountSession):Promise<void> {
    const state=sessions.get(this);if(!state)throw Error('Current-account session is not original');
    if(state.phase==='complete')return;state.invalidate();
    try{await state.cleanup();}catch{throw Error('Current-account termination unconfirmed');}
  },
};

async function launchWithAuthority(input:CurrentAccountCandidatePaths,signer:ProtectedAccountReferenceAuthority,onTerminal:(confirmed:boolean)=>void,signal:AbortSignal,
  selected:PreparedSelectedAccountRun|null=null):Promise<AccountSession> {
  const assertAdmission=()=>{if(signal.aborted)throw Error('Current-account admission cancelled');};assertAdmission();
  const selection=selected?readPreparedSelectedAccountRun(selected):null;
  const namespace=selection?.namespace??location.fixtureRoot;
  // Capture all caller data before the first async boundary. There are no overrides.
  if(process.platform!=='win32'||process.arch!=='x64'||!input||Reflect.ownKeys(input).length!==3||
      !Reflect.ownKeys(input).every(key=>typeof key==='string'&&['taskCwd','codexHome','runRoot'].includes(key)))throw Error('Current-account candidate paths invalid');
  const paths={taskCwd:input.taskCwd,codexHome:input.codexHome,runRoot:input.runRoot};
  for(const path of Object.values(paths)){
    assertLocalCanonicalPath(path);
    if(!pathIdentity(path).startsWith(pathIdentity(namespace)+'\\'))throw Error('Current-account candidate requires owned source');
  }
  assertExternalAccountRuntimeDisjoint(...Object.values(paths));
  if(selection&&(!isSelectedAccountSource(selection.source)||selection.source.authorityRef!==signer.authorityRef||
    !isDeepStrictEqual(paths,selection.paths)))throw Error('Current-account source admission differs');
  if(pathsOverlap(paths.taskCwd,paths.runRoot)||pathsOverlap(paths.codexHome,paths.runRoot)||pathsOverlap(paths.codexHome,paths.taskCwd))throw Error('Current-account candidate directories overlap');
  const fixtureChain=await directoryChain(namespace);assertAdmission();
  for(const path of Object.values(paths)){
    const chain=await directoryChain(path);assertAdmission();
    // Physical ancestry prevents case-sensitive Windows siblings from using a
    // case-folded lexical prefix to enter a different namespace.
    if(chain.length<=fixtureChain.length||!chain.slice(-fixtureChain.length).every((row,index)=>row.identity===fixtureChain[index]!.identity))
      throw Error('Current-account fixture ancestry differs');
  }
  const home=selection?.home??await captureCredentialHomeBinding(paths.codexHome,namespace,[paths.runRoot,paths.taskCwd]);
  if(selection)await selection.source.assertUnchanged();
  assertAdmission();await signer.assertUnchanged();assertAdmission();
  const runtimePackage=await verifyAccountRuntimePackage();assertAdmission();
  const env={CODEX_HOME:paths.codexHome,HOME:paths.runRoot,USERPROFILE:paths.runRoot,TEMP:paths.runRoot,TMP:paths.runRoot,APPDATA:paths.runRoot,LOCALAPPDATA:paths.runRoot,
    PATH:'C:\\Windows\\System32;C:\\Windows',SystemRoot:'C:\\Windows',WINDIR:'C:\\Windows'};
  const envSha256=createHash('sha256').update(JSON.stringify(Object.keys(env).sort().map(key=>[key,env[key as keyof typeof env]]))).digest('hex');
  const admission:Admission={paths,namespace,source:selection?.source??null,home,signer,envSha256,runtimePackage};
  let tree:WindowsProcessTree;
  try {
    assertAdmission();tree=await WindowsProcessTree.launch({executable:location.executable,args:[...profile.args],cwd:paths.taskCwd,env,trustedRoot:paths.runRoot,signal,
      rootAttestation:{imageSha256:profile.imageSha256,abi:profile.abi,descriptor:profile.descriptor,credentialPin:home.credentialPin}});
  }catch{onTerminal(false);throw Error('Current-account candidate admission failed');}
  let client:BoundCurrentAccountClient|null=null;
  try {
    assertAdmission();await assertAccountRuntimePackageUnchanged(runtimePackage);assertAdmission();await assertSources(admission);assertAdmission();admissions.set(tree,admission);
    let lifecycleClosed=false,invalidate=()=>{lifecycleClosed=true;};
    client=new BoundCurrentAccountClient(tree,()=>invalidate());
    let cleanupPromise:Promise<ProcessTreeReceipt>|null=null;
    const state:SessionState={tree,client,admission,phase:'new',timer:null,receipt:null,onFinished:onTerminal,
      release:()=>selected?releasePreparedSelectedAccountRun(selected):Promise.resolve(),
      cleanup:()=>cleanupPromise??=(async()=>{
        try {
          const receipt=await tree.stop(profile.stopTimeoutMs),exit=await tree.exited;
          if(exit.error||exit.code!==0||!matchesProcessTreeReceipt(tree.identity,receipt)||receipt.activeProcesses!==0)throw Error('Current-account termination unconfirmed');
          state.receipt=receipt;client!.close();if(state.phase!=='finalizing'){await state.release();onTerminal(true);}return receipt;
        }catch{onTerminal(false);throw Error('Current-account termination unconfirmed');}
      })(),invalidate:()=>{}};
    state.invalidate=()=>{
      if(state.phase==='complete')return;state.phase='invalid';if(state.timer){clearTimeout(state.timer);state.timer=null;}
      client!.close();void state.cleanup().catch(()=>{});
    };
    invalidate=()=>{if(state.phase!=='finalizing'&&state.phase!=='complete')state.invalidate();};
    if(lifecycleClosed)state.invalidate();
    if(state.phase!=='new')throw Error('Current-account connection closed during admission');
    state.timer=setTimeout(state.invalidate,profile.idleTimeoutMs);
    const session=Object.freeze({observe:methods.observe,stop:methods.stop}) as AccountSession;sessions.set(session,state);return session;
  }catch{client?.close();try{
    const receipt=await tree.stop(profile.stopTimeoutMs),exit=await tree.exited;
    if(exit.error||exit.code!==0||!matchesProcessTreeReceipt(tree.identity,receipt)||receipt.activeProcesses!==0)throw Error();
    if(selected)await releasePreparedSelectedAccountRun(selected);onTerminal(true);
  }catch{onTerminal(false);}throw Error('Current-account candidate admission failed');}
}

export interface CurrentAccountObserver {
  readonly authorityRef:string;readonly referenceVersion:'protected-account-v1';
  launch(paths:CurrentAccountCandidatePaths):Promise<CurrentAccountCandidateSession>;
  inspect():Readonly<{closed:boolean;terminationUnconfirmed:boolean;activeSessions:number}>;
  stop():Promise<void>;
}
export interface SelectedCurrentAccountObserver extends Omit<CurrentAccountObserver,'launch'> {
  readonly sourceRef:string;
  launch():Promise<SelectedAccountCandidateSession>;
}
type AccountObserver=Omit<CurrentAccountObserver,'launch'>&{readonly sourceRef?:string;launch(paths?:CurrentAccountCandidatePaths):Promise<AccountSession>};
// One lifecycle per protected source identity, including separately reopened
// capabilities. A second wrapper cannot bypass busy or an unconfirmed exit.
const observerOwners=new Map<string,AccountObserver>();
/** Trusted server composition only. HTTP/model inputs never supply a capability.
 * The original protected capability is captured; no callback or transport seam exists. */
export function createCurrentAccountObserver(authority:ProtectedAccountReferenceAuthority):CurrentAccountObserver {
  return createAccountObserver(authority,null) as CurrentAccountObserver;
}
/** Selected source and expected reference are trusted composition inputs; launch takes no paths. */
export function createSelectedCurrentAccountObserver(authority:ProtectedAccountReferenceAuthority,source:SelectedAccountSource):SelectedCurrentAccountObserver {
  if(!isSelectedAccountSource(source)||source.authorityRef!==authority.authorityRef||source.referenceVersion!==authority.referenceVersion)
    throw Error('Original matching selected source required');
  return createAccountObserver(authority,source) as SelectedCurrentAccountObserver;
}
function createAccountObserver(authority:ProtectedAccountReferenceAuthority,source:SelectedAccountSource|null):AccountObserver {
  if(!isProtectedAccountReferenceAuthority(authority))throw Error('Original protected account authority required');
  const existing=observerOwners.get(authority.authorityRef);
  if(existing){if((existing.sourceRef??null)!==(source?.sourceRef??null))throw Error('Account observer is already bound to another source');return existing;}
  let owner!:AccountObserver,closed=false,terminationUnconfirmed=false;
  const admissionAbort=new AbortController();
  const active=new Set<AccountSession>();let pending:Promise<AccountSession>|null=null;
  const assertOwner=(value:unknown)=>{if(value!==owner)throw Error('Account observer is not original');};
  owner=Object.freeze({authorityRef:authority.authorityRef,referenceVersion:authority.referenceVersion,...source?{sourceRef:source.sourceRef}:{},
    async launch(this:AccountObserver,input?:CurrentAccountCandidatePaths) {
      assertOwner(this);if(closed||terminationUnconfirmed||pending||active.size)throw Error('Account observer is unavailable or busy');
      if(source&&arguments.length!==0||!source&&!input)throw Error('Account observer inputs invalid');
      let session:AccountSession|null=null,terminal=false;
      let prepared:PreparedSelectedAccountRun|null=null;
      const launch=async()=>{
        prepared=source?await prepareSelectedAccountRun(source):null;
        if(admissionAbort.signal.aborted)throw Error('Account observer admission cancelled');
        const paths=prepared?readPreparedSelectedAccountRun(prepared).paths:input!;
        return launchWithAuthority(paths,authority,confirmed=>{
        terminal=true;if(!confirmed)terminationUnconfirmed=true;if(session)active.delete(session);
        },admissionAbort.signal,prepared);
      };
      const operation=launch().then(async value=>{
        session=value;
        if(closed||terminationUnconfirmed||terminal||sessions.get(value)?.phase!=='new'){
          try{await value.stop();}catch{terminationUnconfirmed=true;}throw Error('Account observer admission cancelled');
        }
        active.add(value);return value;
      });
      pending=operation;
      try{return await operation;}catch{
        if(prepared&&!terminal)try{await releasePreparedSelectedAccountRun(prepared);}catch{terminationUnconfirmed=true;}
        throw Error('Account observer admission failed');}
      finally{if(pending===operation)pending=null;}
    },
    inspect(this:AccountObserver){assertOwner(this);return Object.freeze({closed,terminationUnconfirmed,activeSessions:Math.max(active.size,pending?1:0)});},
    async stop(this:AccountObserver){
      assertOwner(this);closed=true;admissionAbort.abort();
      if(pending)try{await pending;}catch{/* admission owns cleanup */}
      const results=await Promise.allSettled([...active].map(session=>session.stop()));
      if(results.some(result=>result.status==='rejected'))terminationUnconfirmed=true;
      if(terminationUnconfirmed)throw Error('Account observer termination unconfirmed');
    }});
  observerOwners.set(authority.authorityRef,owner);return owner;
}
