import { realpath } from "node:fs/promises";
import { accountRuntimeLocation, assertExternalAccountRuntimeDisjoint, inspectAccountRuntimePackage } from "../master/accountRuntimePackage.ts";
import { directoryChain, pathsOverlap } from "../master/accountCandidatePaths.ts";
import { createCurrentAccountObserver, isCurrentAccountObservation, type CurrentAccountCandidatePaths,
  createSelectedCurrentAccountObserver, isSelectedAccountObservation, type SelectedAccountObservation, type SelectedCurrentAccountObserver,
  type CurrentAccountObservation, type CurrentAccountObserver } from "../master/currentAccountCandidate.ts";
import { openProtectedAccountReferenceAuthority, type ProtectedAccountReferenceAuthority } from "./protectedAccountReference.ts";

import { openSelectedAccountSource, type SelectedAccountSource } from "./selectedAccountSource.ts";

export const ACCOUNT_REFERENCE_ENV = ["NEGI_ACCOUNT_REFERENCE_ROOT", "NEGI_ACCOUNT_REFERENCE_SECRET", "NEGI_ACCOUNT_SOURCE_ROOT"] as const;
type HoldReason = "configuration-invalid" | "host-held" | "source-unavailable" | "runtime-unavailable" | "closed" | "termination-unconfirmed";
export interface AccountIdentityStatus {
  readonly schema: "negi-account-identity-status/1";
  readonly state: "unconfigured" | "held" | "ready";
  readonly reason: HoldReason | null;
  readonly authorityAvailable: boolean;
  readonly packageVerified: boolean;
  readonly activeSessions: number;
  readonly fixtureOnly: boolean;
  readonly selectedSource: Readonly<{selectionRef:string;sourceId:string;version:number}> | null;
  readonly selectedSourceReady: boolean;
  readonly taskProvenance: "none";
  readonly registered: false; readonly executionEnabled: false; readonly accountProvenanceVerified: false;
  readonly configuredAccountMatched: false; readonly originalDispatchAccountVerified: false;
  readonly canClose: false; readonly schedulerSettled: false; readonly automaticResend: false;
  readonly defaultNativeLaunchHold: true;
}
export interface AccountIdentityService {
  inspect(): Promise<Readonly<AccountIdentityStatus>>;
  /** Trusted composition only. No HTTP route accepts paths or triggers this operation. */
  observeFixture(paths: CurrentAccountCandidatePaths): Promise<CurrentAccountObservation>;
  observeSelected(selectionRef: string): Promise<SelectedAccountObservation>;
  protectedRoots(): readonly string[];
  /** Server setup exclusion only; never serialize this value to an API. */
  protectedRoot(): string | null;
  stop(): Promise<void>;
}

/** Open existing server-owned authority only. Missing configuration performs no key I/O. */
export async function composeAccountIdentityService(options: {
  env: NodeJS.ProcessEnv; dotenvDeclaredKeys: readonly string[]; authConfigured: boolean;
  excludedRoots: readonly string[]; hostHeld: () => boolean; modelWritableRoots: () => readonly string[];
}): Promise<AccountIdentityService> {
  const { hostHeld, modelWritableRoots, authConfigured } = options;
  const excludedRoots = [...options.excludedRoots], declared = [...options.dotenvDeclaredKeys];
  const entries = Object.entries(options.env).filter(([key]) => ACCOUNT_REFERENCE_ENV.some(name => key.toUpperCase() === name));
  const configured = entries.length > 0 || declared.some(key => ACCOUNT_REFERENCE_ENV.some(name => key.toUpperCase() === name));
  const rootValue = options.env.NEGI_ACCOUNT_REFERENCE_ROOT, secretValue = options.env.NEGI_ACCOUNT_REFERENCE_SECRET;
  let root: string | null = null, authority: ProtectedAccountReferenceAuthority | null = null;
  let observer: CurrentAccountObserver | null = null, selectedObserver: SelectedCurrentAccountObserver | null = null;
  let selected:SelectedAccountSource|null=null,sourceRoot:string|null=null,invalid=false,closed=false;
  const sourceValue=options.env.NEGI_ACCOUNT_SOURCE_ROOT;
  const { applicationRoot } = accountRuntimeLocation();
  if (configured) {
    try {
      if (!authConfigured || entries.length !== (sourceValue === undefined ? 2 : 3) || entries.some(([key]) => !ACCOUNT_REFERENCE_ENV.includes(key as typeof ACCOUNT_REFERENCE_ENV[number])) ||
          declared.some(key => ACCOUNT_REFERENCE_ENV.some(name => key.toUpperCase() === name)) || !rootValue || !secretValue) throw Error();
      // The app-owned fixture namespace is inside the app root; exclude it even
      // when the host was started from a different working directory.
      assertExternalAccountRuntimeDisjoint(rootValue, ...(sourceValue ? [sourceValue] : []));
      authority = await openProtectedAccountReferenceAuthority({ root: rootValue, secret: secretValue, excludedRoots: [...excludedRoots, applicationRoot] });
      root = await realpath(rootValue);
      if(sourceValue!==undefined){
        if(!sourceValue)throw Error();
        selected=await openSelectedAccountSource({root:sourceValue,authority,excludedRoots:[...excludedRoots,applicationRoot,root]});
        sourceRoot=await realpath(sourceValue);selectedObserver=createSelectedCurrentAccountObserver(authority,selected);
      }else observer = createCurrentAccountObserver(authority);
    } catch { invalid = true; }
  }
  async function guard(): Promise<void> {
    const owner=selectedObserver??observer;
    if (closed || invalid || !root || !authority || !owner || hostHeld()) throw Error();
    const roots = [...modelWritableRoots()];
    if (!roots.length || roots.length > 2048) throw Error();
    assertExternalAccountRuntimeDisjoint(...roots);
    for (const path of roots) {
      await directoryChain(path);
      if (pathsOverlap(root, path)||sourceRoot&&pathsOverlap(sourceRoot,path)) throw Error();
    }
    await authority.assertUnchanged();
    if(selected)await selected.assertUnchanged();
    const state = owner.inspect();
    if (state.closed || state.terminationUnconfirmed || hostHeld()) throw Error();
  }
  const service: AccountIdentityService = Object.freeze({
    async inspect() {
      let reason: HoldReason | null = null, packageVerified = false, authorityAvailable = false;
      if (configured) {
        if (closed) reason = "closed";
        else if (invalid) reason = "configuration-invalid";
        else if ((selectedObserver??observer)?.inspect().terminationUnconfirmed) reason = "termination-unconfirmed";
        else if (hostHeld()) reason = "host-held";
        else {
          try { await guard(); authorityAvailable = true; } catch { reason = "source-unavailable"; }
          if (!reason) {
            packageVerified = (await inspectAccountRuntimePackage()).packageVerified;
            if (!packageVerified) reason = "runtime-unavailable";
            else try{await guard();}catch{reason="source-unavailable";authorityAvailable=false;}
          }
        }
      }
      return Object.freeze({ schema: "negi-account-identity-status/1", state: !configured ? "unconfigured" : reason ? "held" : "ready", reason,
        authorityAvailable, packageVerified, activeSessions: (selectedObserver??observer)?.inspect().activeSessions ?? 0,
        selectedSource:selected?Object.freeze({selectionRef:selected.sourceRef,sourceId:selected.sourceId,version:selected.version}):null,
        selectedSourceReady:!!selected&&!reason,fixtureOnly: !selected, taskProvenance: "none", registered: false, executionEnabled: false, accountProvenanceVerified: false,
        configuredAccountMatched: false, originalDispatchAccountVerified: false, canClose: false, schedulerSettled: false,
        automaticResend: false, defaultNativeLaunchHold: true });
    },
    async observeFixture(input: CurrentAccountCandidatePaths) {
      // Capture caller data before guard's first await. Extra keys never become overrides.
      let paths: CurrentAccountCandidatePaths;
      try {
        if (!input || Reflect.ownKeys(input).length !== 3 || !Reflect.ownKeys(input).every(key =>
          typeof key === "string" && ["taskCwd", "codexHome", "runRoot"].includes(key))) throw Error();
        paths = { taskCwd: input.taskCwd, codexHome: input.codexHome, runRoot: input.runRoot };
      } catch { throw Error("Current-account observation unavailable"); }
      let session: Awaited<ReturnType<CurrentAccountObserver["launch"]>> | null = null;
      try {
        await guard();if(selected||!observer)throw Error();session = await observer.launch(paths);
        const result = await session.observe(); await guard();
        if (!isCurrentAccountObservation(result) || result.authorityRef !== authority!.authorityRef || result.referenceVersion !== authority!.referenceVersion) throw Error();
        return result;
      } catch { throw Error("Current-account observation unavailable"); }
      finally { if (session) try { await session.stop(); } catch { /* observer retains the termination hold */ } }
    },
    async observeSelected(selectionRef:string){
      let session:Awaited<ReturnType<SelectedCurrentAccountObserver["launch"]>>|null=null;
      try{
        if(!selected||!selectedObserver||selectionRef!==selected.sourceRef||!/^source-[a-f0-9]{64}$/.test(selectionRef))throw Error();
        await guard();session=await selectedObserver.launch();const result=await session.observe();await guard();
        if(!isSelectedAccountObservation(result)||result.sourceRef!==selected.sourceRef||result.sourceVersion!==selected.version||
          result.accountRef!==selected.accountRef||result.authorityRef!==authority!.authorityRef||result.referenceVersion!==selected.referenceVersion)throw Error();
        return result;
      }catch{throw Error("Selected-account observation unavailable");}
      finally{if(session)try{await session.stop();}catch{/* observer retains termination hold */}}
    },
    protectedRoots(){return Object.freeze([...(root?[root]:[]),...(sourceRoot?[sourceRoot]:[])]);},
    protectedRoot() { return root; },
    async stop() { closed = true; if(selectedObserver)await selectedObserver.stop();if (observer) await observer.stop(); },
  });
  return service;
}
