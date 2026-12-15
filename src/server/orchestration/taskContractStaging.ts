import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import type { VaultTaskContract } from "./vaultTaskContract.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { taskDependencyInventoryEvidence, TASK_RETAINED_INVENTORY_OUTPUT_LIMIT, type TaskDependencyInventory, type TaskStagingAuthority } from "./taskDependencyInventory.ts";
import { withCompilerReadPair } from "./taskCompilerReadPair.ts";

const exec = promisify(execFile);
function bundledScript(name: string) {
  const script = [`../../../scripts/${name}`, `../../../../scripts/${name}`]
    .map(path => fileURLToPath(new URL(path, import.meta.url))).find(existsSync);
  if (!script) throw Error("Bundled V2 Task compiler missing");
  return script;
}
async function retainedCompiler(args: string[]) {
  const inventory=args.includes("--capture-dependency-inventory")||args.includes("--dependency-inventory-ref");
  return JSON.parse((await exec("python", ["-I", bundledScript("negi_task_compiler_bundle.py"), ...args], {
    windowsHide: true, timeout: 25_000, maxBuffer: inventory?TASK_RETAINED_INVENTORY_OUTPUT_LIMIT:500_000, env: withoutControlPlaneEnv(),
  })).stdout) as unknown;
}
/** Save an exact immutable read-only compiler before staging a new draft. */
export async function retainTaskCompiler(runRoot: string): Promise<string> {
  const value = await retainedCompiler(["capture", "--directory", join(runRoot, "compiler")]);
  if (typeof value !== "string" || !value.startsWith(join(runRoot, "compiler", "manifest.json") + "#sha256=") ||
    !/#sha256=[0-9a-f]{64}$/.test(value)) throw Error("Retained Task compiler reference invalid");
  return value;
}
export interface TaskCompilerReadOptions {
  compilerManifestRef: string;
  /** New approvals must use today's exact sources; signed replay uses its pin. */
  current: boolean;
  /** Replay also requires the actual published Task and original source export. */
  published: boolean;
  knowledgeProofRef?: string;
  knowledgeSelectionRef?: string;
  historicalKnowledge?: boolean;
  /** Capture only after the fixed Knowledge selection is available. */
  captureDependencyInventory?: boolean;
  /** Signed original inventory. Replay preserves its historical universe. */
  dependencyInventoryRef?: string;
}
export interface TaskKnowledgeSelection {
  schema: "negi-task-knowledge-selection/1";
  project: string;
  requestId: string;
  taskId: string;
  proofRef: string;
  contextIds: string[];
  lessons: { id: string; path: string; content: string }[];
  receipts: unknown[];
}
/** Read an existing trusted key identity only; creation remains storage-admitted. */
export async function taskKnowledgeProofRef(directory: string): Promise<string> {
  const normalize = (value: string) => process.platform === "win32" ? resolve(value).toLowerCase() : resolve(value);
  const root = await lstat(directory), path = join(directory, "server-signing-key"), info = await lstat(path);
  if (!root.isDirectory() || root.isSymbolicLink() || normalize(await realpath(directory)) !== normalize(directory) ||
      !info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size !== 32) throw Error("Knowledge original key unavailable");
  const bytes = await readFile(path), ref = `${path}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
  if (bytes.length !== 32 || !(await readTaskArtifactRef(directory, ref, 32)).equals(bytes)) throw Error("Knowledge original key changed");
  return ref;
}
async function compiler(vault: string, args: string[]) {
  const script = bundledScript("negi_task_authoring_v2.py");
  // Publication performs two isolated retained reads (20 s each). Let their
  // timeout/cleanup unwind the current writer before the outer process ends.
  const timeout = args[0] === "apply" ? 50_000 : 20_000;
  return JSON.parse((await exec("python", [script, "--vault", vault, ...args], { windowsHide: true, timeout,
    maxBuffer: 500_000, env: { ...withoutControlPlaneEnv(), PYTHONIOENCODING: "utf-8" } })).stdout) as unknown;
}
interface StagedTaskContract {
  source: VaultTaskContract; context: string; authority: TaskStagingAuthority;
  knowledge?: TaskKnowledgeSelection; dependencyInventory?: TaskDependencyInventory;
}
function retainedStageArguments(vault: string, path: string, project: string, requestId: string, retained: TaskCompilerReadOptions): string[] {
  const args = ["stage", "--content", path, "--project", project, "--request-id", requestId];
  return [...args, "--vault", vault, "--manifest-ref", retained.compilerManifestRef,
    ...(retained.current ? ["--current"] : []), ...(retained.published ? ["--published"] : []),
    ...(retained.knowledgeProofRef ? ["--knowledge-proof-ref", retained.knowledgeProofRef] : []),
    ...(retained.knowledgeSelectionRef ? ["--knowledge-selection-ref", retained.knowledgeSelectionRef] : []),
    ...(retained.historicalKnowledge ? ["--historical-knowledge"] : []),
    ...(retained.captureDependencyInventory ? ["--capture-dependency-inventory"] : []),
    ...(retained.dependencyInventoryRef ? ["--dependency-inventory-ref", retained.dependencyInventoryRef] : [])];
}
/** Pure staging uses the same semantic Vault exporter with a virtual Task. */
export function stageTaskContract(vault: string, path: string, project: string, requestId: string, retained?: TaskCompilerReadOptions): Promise<StagedTaskContract> {
  return readStageContract(vault, path, project, requestId, retained, retainedCompiler);
}
/** One readonly authentication only. Writers and ordinary stage calls retain
 * their fresh interpreter; no staging result or file snapshot is cached. */
export function withTaskContractReadPair<T>(vault: string, path: string, project: string, requestId: string, retained: TaskCompilerReadOptions,
  operation: (read: () => Promise<StagedTaskContract>) => Promise<T>): Promise<T> {
  const args = retainedStageArguments(vault, path, project, requestId, retained);
  const limit = args.includes("--dependency-inventory-ref") ? TASK_RETAINED_INVENTORY_OUTPUT_LIMIT : 500_000;
  return withCompilerReadPair({ script: bundledScript("negi_task_compiler_bundle.py"), args, limit, fresh: retainedCompiler },
    read => operation(() => readStageContract(vault, path, project, requestId, retained, read)));
}
async function readStageContract(vault: string, path: string, project: string, requestId: string, retained: TaskCompilerReadOptions | undefined,
  read: (args: string[]) => Promise<unknown>): Promise<StagedTaskContract> {
  const value = (retained ? await read(retainedStageArguments(vault, path, project, requestId, retained)) :
    await compiler(vault, ["stage", "--content", path, "--project", project, "--request-id", requestId])) as StagedTaskContract;
  const capture = Boolean(retained?.knowledgeProofRef && !retained.knowledgeSelectionRef);
  const inventory=Boolean(retained?.captureDependencyInventory||retained?.dependencyInventoryRef);
  const expected=["authority","context","source",...(capture?["knowledge"]:[]),...(inventory?["dependencyInventory"]:[])].sort().join();
  if (!value || Object.keys(value).sort().join() !== expected || value.source?.schemaVersion !== "negi-task-contract/1" ||
    value.authority?.schema !== (inventory?"negi-task-staging-authority/2":"negi-task-staging-authority/1") || !/^[0-9a-f]{64}$/.test(value.authority.epoch) ||
    typeof value.context !== "string" || !value.context.trim() || value.context.length > 14_000)
    throw Error("Staged Task compiler output invalid");
  if (capture && (!value.knowledge || Object.keys(value.knowledge).sort().join() !== "contextIds,lessons,project,proofRef,receipts,requestId,schema,taskId" ||
      value.knowledge.schema !== "negi-task-knowledge-selection/1" || value.knowledge.project !== project || value.knowledge.requestId !== requestId ||
      value.knowledge.taskId !== value.source.vaultId || value.knowledge.proofRef !== retained!.knowledgeProofRef ||
      !Array.isArray(value.knowledge.contextIds) || !value.knowledge.contextIds.length || !Array.isArray(value.knowledge.lessons) ||
      !Array.isArray(value.knowledge.receipts) || Buffer.byteLength(JSON.stringify(value.knowledge)) > 400_000))
    throw Error("Staged Knowledge selection invalid");
  if(inventory){
    if(!value.dependencyInventory||!retained)throw Error("Staged dependency inventory missing");
    if(Buffer.byteLength(JSON.stringify(value.source))>2_000_000)throw Error("Staged Task source exceeds bound");
    taskDependencyInventoryEvidence(Buffer.from(canonicalTaskBindingJson(value.dependencyInventory)),{
      source:value.source,context:Buffer.from(value.context),authority:value.authority,taskId:value.source.vaultId,project,taskClass:"code",
      compilerManifestRef:retained.compilerManifestRef,knowledgeProofRef:retained.knowledgeProofRef,knowledgeSelectionRef:retained.knowledgeSelectionRef});
  }
  return value;
}
/** Only an existing exact human approval can publish the staged note. */
export async function publishStagedTaskContract(vault: string, proofsRoot: string, requestId: string): Promise<VaultTaskContract> {
  return await compiler(vault, ["apply", "--proof-dir", proofsRoot, "--request-id", requestId]) as VaultTaskContract;
}
