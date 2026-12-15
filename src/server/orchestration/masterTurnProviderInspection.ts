// Metadata-only provider observation. This launcher never starts/resumes a
// thread or dispatches a model. Failed physical exit invalidates the observation.
import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { AppServerProcess, isAttestedMetadataCandidateInspection, type MetadataCandidatePaths } from "../master/appServerProcess.ts";
import { boundedAppServerArgs, subscriptionChildEnv } from "../master/boundedAppServer.ts";
import { readProcessTreeExitEvidence } from "../master/windowsProcessTree.ts";
import type { MasterTurnInspectionRegistration } from "./masterTurnReconciliation.ts";

type InspectionProcess = Pick<AppServerProcess, "treeIdentity" | "stop"> & {
  client: Pick<AppServerProcess["client"], "initialize" | "readChatgptAccountReference" | "inspectProviderTurnProcessSafety">;
};
/** Trusted composition/test seam; never selected by HTTP or model input. */
export interface MasterProviderInspectionDependencies {
  launch(options: Parameters<typeof AppServerProcess.launchContained>[0], treeRoot: string): Promise<InspectionProcess>;
  readExitEvidence: typeof readProcessTreeExitEvidence;
}
/** The installed app-server starts plugin maintenance before thread creation.
 * CLI overlays cannot establish its final managed feature state before startup.
 * Preserve global plugin/auth/config state until a dedicated metadata harness
 * fixes PluginStartupTasks::Skip in code. Test participants stay explicit. */
export function assertNativeMasterInspectionIsolation(): void {
  throw Error("Master metadata inspection requires an isolated provider harness; installed plugin startup is unverified");
}

/** A diagnostic source observation is separate from an account-matched Master proof. */
export interface IsolatedMasterTurnMetadataObservation {
  schema:"negi-master-isolated-metadata/1";
  threadId:string;turnId:string;status:"completed"|"failed"|"interrupted"|"inProgress"|null;
  currentSelectionMetadataVerified:true;inspectorJobEmptyVerified:true;
  accountProvenanceVerified:false;configuredAccountMatched:false;originalDispatchAccountVerified:false;
  itemInventory:{complete:true;itemCount:number;itemTypes:readonly string[];sha256:string;noExecutableItems:true};
  observedAtMs:number;
  registered:false;executionEnabled:false;canClose:false;schedulerSettled:false;executionStarted:false;automaticResend:false;
}
// Capture the actual process-owned factory. A replacement public method cannot
// inject a fake session into this consumer after composition.
const launchMetadataSession=AppServerProcess.launchMetadataCandidate.bind(AppServerProcess);
export function createIsolatedMasterTurnMetadataObserver(paths:MetadataCandidatePaths):
  (input:{threadId:string;turnId:string;model:string;effort:string|null})=>Promise<IsolatedMasterTurnMetadataObservation>{
  if(!paths||Object.keys(paths).sort().join(",")!=="codexHome,runRoot,taskCwd"||
    !Object.values(paths).every(value=>typeof value==="string"&&isAbsolute(value)))throw Error("Isolated metadata registration invalid");
  const registered=Object.freeze({...paths});
  return async input=>{
    const boundedLabel=(value:unknown):value is string=>typeof value==="string"&&value.length>0&&value.length<=200&&!/[\r\n\0]/.test(value);
    if(!input||Object.keys(input).sort().join(",")!=="effort,model,threadId,turnId"||
      !boundedLabel(input.threadId)||!boundedLabel(input.turnId)||!boundedLabel(input.model)||
      !(input.effort===null||boundedLabel(input.effort)))throw Error("Isolated metadata Task expectation invalid");
    const captured={...input},session=await launchMetadataSession(registered);
    try{
      const observed=await session.inspect(captured.threadId,captured.turnId,{cwd:registered.taskCwd,modelProvider:"openai",model:captured.model,reasoningEffort:captured.effort});
      // Check the exact object before any cloning or conversion. Public client
      // booleans, a v10 external result and result-shaped JSON are insufficient.
      if(!isAttestedMetadataCandidateInspection(observed)||observed.threadId!==captured.threadId||observed.turnId!==captured.turnId||
        !observed.processSafety.complete||!observed.processSafety.currentSelectionVerified||!observed.processSafety.noExecutableItems||
        observed.accountProvenanceVerified!==false||observed.registered!==false||observed.executionEnabled!==false)
        throw Error("Isolated metadata source authority unavailable");
      return Object.freeze({schema:"negi-master-isolated-metadata/1" as const,threadId:observed.threadId,turnId:observed.turnId,status:observed.status,
        currentSelectionMetadataVerified:true as const,inspectorJobEmptyVerified:true as const,
        accountProvenanceVerified:false as const,configuredAccountMatched:false as const,originalDispatchAccountVerified:false as const,
        itemInventory:Object.freeze({complete:true as const,itemCount:observed.processSafety.itemCount,
          itemTypes:Object.freeze([...observed.processSafety.itemTypes]),sha256:observed.processSafety.sha256,noExecutableItems:true as const}),
        observedAtMs:observed.observedAtMs,registered:false as const,executionEnabled:false as const,
        canClose:false as const,schedulerSettled:false as const,executionStarted:false as const,automaticResend:false as const});
    }finally{await session.stop()}
  };
}

export function createMasterTurnProviderInspector(options: {
  executable: string; treeRoot: string; accountReference: (id: string) => Promise<string>;
}, dependencies: MasterProviderInspectionDependencies = {
  launch: (options, root) => { assertNativeMasterInspectionIsolation(); return AppServerProcess.launchContained(options, root); },
  readExitEvidence: readProcessTreeExitEvidence,
}): MasterTurnInspectionRegistration["inspectProvider"] {
  if (!isAbsolute(options.executable) || !isAbsolute(options.treeRoot) || typeof options.accountReference !== "function")
    throw Error("Master inspection provider registration invalid");
  const registered = Object.freeze({ ...options });
  const launch = dependencies.launch.bind(dependencies), readExitEvidence = dependencies.readExitEvidence.bind(dependencies);
  return async input => {
    const expected = structuredClone(input);
    // Inspection must not have an uncontained platform fallback.
    const provider = await launch({ executable: await realpath(registered.executable), cwd: expected.cwd,
      args: boundedAppServerArgs(true), env: subscriptionChildEnv(), stderrLimitBytes: 0,
      client: { transportTimeoutMs: 20_000 } }, registered.treeRoot);
    try {
      await provider.client.initialize();
      const accountRef = await provider.client.readChatgptAccountReference(registered.accountReference);
      if (accountRef !== expected.accountRef) throw Error("Master inspection account mismatch");
      const inspection = await provider.client.inspectProviderTurnProcessSafety(expected.threadId, expected.turnId,
        { cwd: expected.cwd, modelProvider: "openai", model: expected.model });
      if (await provider.client.readChatgptAccountReference(registered.accountReference) !== accountRef)
        throw Error("Master inspection account changed");
      return { ...inspection, cwd: expected.cwd, model: expected.model, providerId: "openai", accountRef };
    } finally {
      const exit = await provider.stop();
      const identity = provider.treeIdentity;
      if (!identity || identity.schema !== "negi-windows-job/2" || !exit.treeReceipt || exit.error ||
        !await readExitEvidence(registered.treeRoot, identity))
        throw Error("Master inspection process exit unconfirmed");
    }
  };
}
