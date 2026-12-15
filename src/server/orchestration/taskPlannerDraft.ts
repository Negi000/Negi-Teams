// A live proposal gets one server-owned run identity and the original settings,
// repository baseline and Vault closure. A draft grants no execution permission.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import type { LocalProjectConfiguration, ProjectConfiguration } from "./projectConfiguration.ts";
import { providerCatalog, type ProviderCatalog } from "./modelRegistry.ts";
import { assertTaskRolePinTrustedCatalog, canonicalTaskBindingHash, canonicalTaskBindingJson, resolveTaskRolePin, verifyTaskRolePin, type FinalizedRunBinding } from "./taskModelBinding.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import type { VaultTaskContract } from "./vaultTaskContract.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { taskKnowledgeProofRef } from "./taskContractStaging.ts";
import type { RuntimeModelGenerations } from "./runtimeModelGenerations.ts";

type Origin = Pick<FinalizedRunBinding["planner"], "masterId" | "threadId" | "turnId" | "callId">;
export interface TaskPlannerDraft {
  schema: "negi-task-planner-draft/1";
  runId: string;
  projectId: string;
  projectExecutionId: string;
  configuration: FinalizedRunBinding["configuration"];
  baseSha: string;
  rolesSha256: string;
  rolesRef: string;
  catalogsRef: string;
  sources: VaultTaskContract["sourceNotes"];
}
const exec = promisify(execFile);
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Planner draft: " + message); }
export function plannerDraftId(origin: Origin): string {
  const ids = [origin.masterId, origin.threadId, origin.turnId, origin.callId];
  check(ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 200 && !/[\0\r\n]/.test(id)), "call identity invalid");
  const bytes = createHash("sha256").update("negi-task-planner-draft/1\0" + JSON.stringify(ids)).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 15) | 64; bytes[8] = (bytes[8]! & 63) | 128;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export function parseTaskPlannerDraft(value: unknown): TaskPlannerDraft {
  const draft = value as TaskPlannerDraft;
  check(draft && typeof draft === "object" && !Array.isArray(draft) && Object.keys(draft).sort().join() ===
    "baseSha,catalogsRef,configuration,projectExecutionId,projectId,rolesRef,rolesSha256,runId,schema,sources", "fields invalid");
  check(draft.schema === "negi-task-planner-draft/1" && /^task-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(draft.runId) &&
    [draft.projectId, draft.projectExecutionId].every(id => typeof id === "string" && /^[a-zA-Z0-9._-]{1,100}$/.test(id)) &&
    /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(draft.baseSha) && /^[0-9a-f]{64}$/.test(draft.rolesSha256), "identity invalid");
  check([draft.rolesRef, draft.catalogsRef].every(ref => typeof ref === "string" && ref.length <= 2200 && /^.+#sha256=[0-9a-f]{64}$/.test(ref) && !/[\0\r\n]/.test(ref)), "artifact refs invalid");
  check(draft.configuration && Object.keys(draft.configuration).sort().join() === "hash,version" &&
    Number.isSafeInteger(draft.configuration.version) && draft.configuration.version > 0 &&
    /^[0-9a-f]{64}$/.test(draft.configuration.hash), "configuration invalid");
  check(Array.isArray(draft.sources) && draft.sources.length > 0 && draft.sources.length <= 50 && draft.sources.every(source =>
    source && Object.keys(source).sort().join() === "id,kind,path,sha256,version" &&
    typeof source.id === "string" && /^[a-zA-Z0-9._-]{1,100}$/.test(source.id) && typeof source.kind === "string" && source.kind.length > 0 && source.kind.length <= 100 &&
    Number.isSafeInteger(source.version) && source.version > 0 && /^[0-9a-f]{64}$/.test(source.sha256) &&
    typeof source.path === "string" && source.path.length > 0 && source.path.length <= 500 && !/[\0\r\n\\]/.test(source.path) &&
    source.path.split("/").every(part => part && part !== "." && part !== "..")) &&
    new Set(draft.sources.map(source => source.id.toLowerCase())).size === draft.sources.length, "source closure invalid");
  check(Buffer.byteLength(JSON.stringify(draft)) <= 12_000, "saved draft exceeds bound");
  return structuredClone(draft);
}
export function assertPlannerDraftBinding(draft: TaskPlannerDraft, binding: FinalizedRunBinding,
  executionId: string, sources: TaskPlannerDraft["sources"]): void {
  const sorted = (items: TaskPlannerDraft["sources"]) => [...items].sort((a, b) => a.id.localeCompare(b.id));
  check(draft.runId === binding.runId && draft.projectId === binding.projectId && draft.projectExecutionId === executionId &&
    canonicalTaskBindingJson(draft.configuration) === canonicalTaskBindingJson(binding.configuration) && draft.baseSha === binding.baseSha &&
    draft.rolesSha256 === canonicalTaskBindingHash(binding.roles) &&
    canonicalTaskBindingJson(sorted(draft.sources)) === canonicalTaskBindingJson(sorted(sources)), "original proposal baseline, sources or settings differ");
}

/** Original artifact and signed-history comparison; no filesystem or provider access. */
export function taskPlannerDraftArtifacts(root: string, raw: TaskPlannerDraft, roleBytes: Buffer, catalogBytes: Buffer,
  history: readonly ProjectConfiguration[]) {
  const draft = parseTaskPlannerDraft(raw);
  for (const [reference, name] of [[draft.rolesRef, "roles.json"], [draft.catalogsRef, "catalogs.json"]])
    check(normalized(reference!.split("#sha256=")[0]!) === normalized(join(root, name!)), "saved artifact path differs");
  const values: unknown = JSON.parse(catalogBytes.toString("utf8"));
  check(Array.isArray(values) && values.length > 0 && values.length <= 4, "saved catalog inventory invalid");
  const catalogs = values.map(value => {
    check(value && typeof value === "object", "saved catalog invalid");
    const { schema: _schema, hash: _hash, ...core } = value as ProviderCatalog, rebuilt = providerCatalog(core);
    check(canonicalTaskBindingJson(value) === canonicalTaskBindingJson(rebuilt), "saved catalog differs"); return rebuilt;
  });
  const roles = JSON.parse(roleBytes.toString("utf8")) as FinalizedRunBinding["roles"];
  check(roles && Object.keys(roles).sort().join() === "coordinator,implementer" && canonicalTaskBindingHash(roles) === draft.rolesSha256, "saved role pins differ");
  for (const role of ["coordinator", "implementer"] as const)
    check(assertTaskRolePinTrustedCatalog(roles[role], catalogs).role === role, "saved role identity differs");
  const original = history.find(row => row.version === draft.configuration.version && row.hash === draft.configuration.hash);
  check(original?.schema === "negi-project-configuration/2" && original.projects.some(project =>
    project.id === draft.projectId && project.executionId === draft.projectExecutionId), "original signed configuration differs");
  for (const role of ["coordinator", "implementer"] as const)
    check(verifyTaskRolePin(roles[role], original.modelRegistry, catalogs, draft.projectId), "saved roles differ from original settings");
  return { roles, catalogs };
}

export function assertTaskPlannerFinalBinding(draft: TaskPlannerDraft, binding: FinalizedRunBinding,
  executionId: string, sources: TaskPlannerDraft["sources"], saved: ReturnType<typeof taskPlannerDraftArtifacts>,
  history: readonly ProjectConfiguration[]): void {
  assertPlannerDraftBinding(draft, { ...binding, roles: saved.roles }, executionId, sources);
  check(canonicalTaskBindingJson(binding.roles.coordinator) === canonicalTaskBindingJson(saved.roles.coordinator), "original coordinator differs");
  if (canonicalTaskBindingJson(binding.roles.implementer) === canonicalTaskBindingJson(saved.roles.implementer)) return;
  const original = history.find(row => row.version === draft.configuration.version && row.hash === draft.configuration.hash);
  check(original?.schema === "negi-project-configuration/2" && binding.roles.implementer.selectionSource === "task" &&
    verifyTaskRolePin(binding.roles.implementer, original.modelRegistry, saved.catalogs, draft.projectId), "final implementer override differs");
}

export class TaskPlannerDraftAuthority {
  private readonly catalogs: () => ProviderCatalog[];
  constructor(private readonly options: { configuration: LocalProjectConfiguration; bootHash: string;
    catalogs: readonly ProviderCatalog[] | (() => readonly ProviderCatalog[]); knowledgeProofDirectory?: string;
    modelGenerations?: RuntimeModelGenerations }) {
    check(/^[0-9a-f]{64}$/.test(options.bootHash), "boot revision required");
    const source = options.catalogs;
    if (typeof source === "function") this.catalogs = () => structuredClone([...source()]);
    else { const saved = structuredClone([...source]); this.catalogs = () => structuredClone(saved); }
    this.options = Object.freeze({ ...options });
  }
  private get activeHash() { return this.options.modelGenerations?.activeHash ?? this.options.bootHash; }
  private admitCurrent<T>(operation: () => Promise<T>): Promise<T> {
    return this.options.modelGenerations ? this.options.modelGenerations.admitCurrent(operation) :
      this.options.configuration.admit(this.activeHash, operation);
  }
  async assertProofStore(root: string): Promise<void> {
    const expected = join(this.options.configuration.setup.root, "authoring", "approvals"), entry = await lstat(root);
    check(normalized(root) === normalized(expected) && entry.isDirectory() && !entry.isSymbolicLink() &&
      normalized(await realpath(root)) === normalized(expected), "original authoring proof store required");
  }
  private root(runId: string) { return join(this.options.configuration.setup.root, "authoring", "runs", runId); }
  async loadArtifacts(raw: TaskPlannerDraft) {
    const draft = parseTaskPlannerDraft(raw), root = this.root(draft.runId);
    for (const [reference, name] of [[draft.rolesRef, "roles.json"], [draft.catalogsRef, "catalogs.json"]])
      check(normalized(reference!.split("#sha256=")[0]!) === normalized(join(root, name!)), "saved artifact path differs");
    const [roleBytes, catalogBytes] = await Promise.all([readTaskArtifactRef(root, draft.rolesRef), readTaskArtifactRef(root, draft.catalogsRef)]);
    return taskPlannerDraftArtifacts(root, draft, roleBytes, catalogBytes, await this.options.configuration.history());
  }
  /** The planner's original roles remain evidence. Only the final implementer
   * may differ, using a Task pin from that same signed registry and catalog. */
  async assertFinalBinding(draft: TaskPlannerDraft, binding: FinalizedRunBinding,
    executionId: string, sources: TaskPlannerDraft["sources"]): Promise<void> {
    const saved = await this.loadArtifacts(draft);
    assertTaskPlannerFinalBinding(draft, binding, executionId, sources, saved,
      canonicalTaskBindingJson(binding.roles.implementer) === canonicalTaskBindingJson(saved.roles.implementer) ? [] : await this.options.configuration.history());
  }
  private async saveArtifact(root: string, name: string, bytes: Buffer): Promise<void> {
    const path = join(root, name), reference = `${path}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
    try { await readTaskArtifactRef(root, reference); return; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const file = await open(path, "wx", 0o600);
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    await readTaskArtifactRef(root, reference);
  }
  private async references(vault: string, project: string, references: string[]) {
    const script = ["../../../scripts/negi_task_authoring.py", "../../../../scripts/negi_task_authoring.py"]
      .map(path => fileURLToPath(new URL(path, import.meta.url))).find(existsSync);
    check(script, "bundled Vault compiler missing");
    let proofRef: string | undefined;
    if (this.options.knowledgeProofDirectory) {
      check(normalized(this.options.knowledgeProofDirectory) === normalized(join(this.options.configuration.setup.root, "knowledge")), "Knowledge root differs from saved setup");
      proofRef = await taskKnowledgeProofRef(this.options.knowledgeProofDirectory);
    }
    return JSON.parse((await exec("python", [script, "--vault", vault, "inspect", "--project", project,
      "--task-class", "code", ...(proofRef ? ["--knowledge-proof-ref", proofRef] : []),
      ...references.flatMap(id => ["--reference", id])], { windowsHide: true, timeout: 20_000, maxBuffer: 300_000,
      env: { ...withoutControlPlaneEnv(), PYTHONIOENCODING: "utf-8" } })).stdout) as { sources: TaskPlannerDraft["sources"]; context: string };
  }
  /** Current planning input only; historical Task replay never calls this. */
  async readProjectReferences(executionId: string, references: string[] = []) {
    check(references.length <= 50 && references.every(id => typeof id === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(id)), "project references invalid");
    return this.admitCurrent(async () => {
      const current = await this.options.configuration.current(), project = current?.projects.find(row => row.executionId === executionId);
      check(project, "current project execution registration missing");
      return this.references(project.preview.settings.vault, project.preview.settings.project, references);
    });
  }
  async withDraft<T>(raw: unknown, origin: Origin, coordinatorHash: string, operation: (draft: TaskPlannerDraft) => Promise<T>, beforePublish?: () => Promise<void>): Promise<T> {
    const proposal = readTaskPlannerProposal(structuredClone(raw)), id = plannerDraftId(origin);
    return this.admitCurrent(async () => {
      const current = (await this.options.configuration.current())!;
      check(current.schema === "negi-project-configuration/2", "versioned settings required");
      const project = current.projects.find(project => project.executionId === proposal.profile_id);
      check(project, "original project execution registration required");
      const settings = project.preview.settings, task = proposal.task;
      check(task.allowedPaths.every(path => !/[\\:*?\[\]{}\0\r\n]/.test(path) && path.split("/").every(part =>
        part && part !== "." && part !== ".." && part.toLowerCase() !== ".git") &&
        settings.allowedPaths.some(root => path === root || path.startsWith(root + "/"))) &&
        task.maxAttempts <= settings.maxAttempts && task.timeLimitMinutes <= settings.timeLimitMinutes, "proposal exceeds registered scope or limits");
      // Startup may precede provider discovery. Capture one real host catalog
      // here; saved drafts always replay their original immutable artifact.
      const available = this.catalogs();
      const roles = { coordinator: resolveTaskRolePin(current.modelRegistry, available, { role: "coordinator", projectId: project.id }),
        implementer: resolveTaskRolePin(current.modelRegistry, available, { role: "implementer", projectId: project.id }) };
      check(roles.coordinator.profile.hash === coordinatorHash, "resident coordinator differs from original selection");
      const catalogs = available.filter(catalog => Object.values(roles).some(pin =>
        pin.profile.providerId === catalog.providerId && pin.profile.accountRef === catalog.accountRef));
      check(catalogs.length > 0 && catalogs.length <= 4, "catalog inventory exceeds bound");
      const root = this.root(`task-${id}`), roleBytes = Buffer.from(JSON.stringify(roles)), catalogBytes = Buffer.from(JSON.stringify(catalogs));
      check(catalogBytes.length <= 2_000_000, "catalog artifact exceeds bound");
      const artifactRef = (name: string, bytes: Buffer) => `${join(root, name)}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
      const inspect = async () => {
        for (const path of [settings.repository, settings.vault]) {
          const entry = await lstat(path);
          check(entry.isDirectory() && !entry.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "source directory alias");
        }
        const git = async (args: string[]) => (await exec("git", args, { cwd: settings.repository, windowsHide: true,
          timeout: 10_000, maxBuffer: 1_000_000, env: withoutControlPlaneEnv() })).stdout.trim();
        check(normalized(await git(["rev-parse", "--show-toplevel"])) === normalized(settings.repository) &&
          !await git(["status", "--porcelain", "--untracked-files=all"]), "source repository is dirty or differs");
        const baseSha = await git(["rev-parse", "HEAD"]);
        const result = await this.references(settings.vault, settings.project, task.references.map(ref => ref.id));
        const draft = parseTaskPlannerDraft({ schema: "negi-task-planner-draft/1", runId: `task-${id}`, projectId: project.id,
          projectExecutionId: project.executionId, configuration: { version: current.version, hash: current.hash }, baseSha,
          rolesSha256: canonicalTaskBindingHash(roles), rolesRef: artifactRef("roles.json", roleBytes), catalogsRef: artifactRef("catalogs.json", catalogBytes), sources: result.sources });
        const refs = draft.sources.map(({ id, version, sha256 }) => ({ id, version, sha256 })).sort((a, b) => a.id.localeCompare(b.id));
        check(canonicalTaskBindingJson(refs) === canonicalTaskBindingJson([...task.references].sort((a, b) => a.id.localeCompare(b.id))), "proposal source references are stale or incomplete");
        return draft;
      };
      const draft = await inspect();
      check(canonicalTaskBindingJson(await inspect()) === canonicalTaskBindingJson(draft), "sources changed before publication");
      await beforePublish?.();
      for (const path of [join(this.options.configuration.setup.root, "authoring"), join(this.options.configuration.setup.root, "authoring", "runs"), root]) {
        try { await mkdir(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
        const entry = await lstat(path);
        check(entry.isDirectory() && !entry.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "draft input directory alias");
      }
      await this.saveArtifact(root, "roles.json", roleBytes); await this.saveArtifact(root, "catalogs.json", catalogBytes);
      const result = await operation(structuredClone(draft));
      check(canonicalTaskBindingJson(await inspect()) === canonicalTaskBindingJson(draft), "sources changed during publication; inspect saved draft");
      return result;
    });
  }
}
