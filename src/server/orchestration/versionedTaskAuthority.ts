import { verifyVersionedTaskBindingEvidence } from "./versionedTaskLedgerEvidence.ts";
// Saved-setup V2 Task authority. Original signed settings and exact approved
// artifacts remain authoritative after defaults change. Production installs
// this participant only with the independent planner call authority and recovery.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { lstat, mkdir, open, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { BigIntStats } from "node:fs";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import { TaskExecutionTrace } from "../taskExecutionTrace.ts";
import { HumanReviewProofStore, isReviewRequestId } from "./humanReviewProof.ts";
import { assertTaskApprovalCatalogCapacity } from "./taskApprovalCatalog.ts";
import { LocalProjectConfiguration, type ProjectConfiguration } from "./projectConfiguration.ts";
import { canonicalTaskBindingJson,
  type FinalizedRunBinding } from "./taskModelBinding.ts";
import { parseVersionedTaskExecutionConfig, type VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import type { VersionedContractRef, VersionedTaskVerifier } from "./versionedTaskLedger.ts";
import { loadVaultTaskSourceSnapshot } from "./vaultTaskContract.ts";
import { assertVaultRunOutputPaths } from "./vaultRunConfig.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import { stageTaskContract, publishStagedTaskContract, taskKnowledgeProofRef, withTaskContractReadPair } from "./taskContractStaging.ts";
import { withTaskAuthoringWriter } from "./taskAuthoringWriter.ts";
import { versionedTaskApprovalScope, versionedTaskApprovalCatalogs, versionedTaskApprovalKnowledge, versionedTaskApprovalEvidence,
  versionedTaskApprovedInput, type TaskApprovalMode } from "./versionedTaskApprovalEvidence.ts";

export interface VersionedTaskApprovalInput {
  config: VersionedTaskExecutionConfig;
  sourceSnapshotRef: string;
  catalogsRef: string;
  planRef: string;
  proposalRef: string;
  plannerEvidenceRef: string;
  /** Optional for existing V2 approvals. New drafts stage outside the Vault. */
  stagedTaskRef?: string;
  stagingRef?: string;
  /** Original compiler source/runtime manifest, authenticated by this approval. */
  compilerManifestRef?: string;
  /** Exact original Lesson bytes and authenticated activation prefixes. */
  knowledgeSelectionRef?: string;
  /** Complete original candidate metadata, fixed at new human approval. */
  dependencyInventoryRef?: string;
}
export interface VersionedPlannerAuthorityRequest {
  binding: FinalizedRunBinding;
  projectExecutionId: string;
  catalogsRef: string;
  proposal: unknown;
  contract: VersionedContractRef;
  plan: { text: string; outputRef: string };
  evidenceRef: string;
}
export interface VersionedTaskAuthorityOptions {
  configuration: LocalProjectConfiguration;
  bootHash: string;
  modelGenerations?: import("./runtimeModelGenerations.ts").RuntimeModelGenerations;
  proofs: HumanReviewProofStore;
  /** Must authenticate a DURABLE observed coordinator/call receipt, including
   * account, settings, turn request and plan. ID-only display records cannot do so. */
  verifyPlanner: (request: VersionedPlannerAuthorityRequest) => Promise<boolean>;
  versionedTasks?: true;
  knowledgeProofDirectory?: string;
}
interface AuthenticatedTask {
  /** Resolved from the original signed project revision, never current defaults. */
  repository: string;
  config: VersionedTaskExecutionConfig;
  configSha256: string;
  contract: VersionedContractRef;
  plan: { text: string; outputRef: string };
  proposal: unknown;
  data: Record<string, string>;
  previewSha256: string;
}
interface ConnectedReadScope {
  active: boolean;
  config: VersionedTaskExecutionConfig;
  connected: Awaited<ReturnType<VersionedTaskAuthority["connect"]>>;
  parent?: ConnectedReadScope;
}
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
const exec = promisify(execFile);
function check(ok: unknown, reason: string): asserts ok { if (!ok) throw Error("Task binding authority: " + reason); }
async function directory(path: string) {
  const entry = await lstat(path);
  check(entry.isDirectory() && !entry.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "directory alias");
}
async function destination(path: string, kind: "file" | "directory") {
  try {
    const entry = await lstat(path);
    check(!entry.isSymbolicLink() && (kind === "directory" ? entry.isDirectory() : entry.isFile() && entry.nlink === 1) &&
      normalized(await realpath(path)) === normalized(path), "unsafe output destination");
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") await directory(dirname(path)); else throw error; }
}
async function fileRef(root: string, path: string) {
  const entry = await lstat(path);
  check(entry.isFile() && !entry.isSymbolicLink() && entry.nlink === 1 && entry.size <= 2_000_000, "input file unsafe or oversized");
  const bytes = await readFile(path);
  const ref = `${path}#sha256=${hash(bytes)}`;
  return { ref, bytes: await readTaskArtifactRef(root, ref) };
}
async function marker(root: string, name: string): Promise<unknown | null> {
  try { return JSON.parse((await fileRef(root, join(root, name))).bytes.toString("utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
async function saveMarker(root: string, name: string, value: unknown) {
  check(await marker(root, name) === null, "worktree marker already exists; preserve and inspect it");
  const file = await open(join(root, name), "wx", 0o600);
  try { await file.writeFile(JSON.stringify(value) + "\n"); await file.sync(); } finally { await file.close(); }
  check(same(await marker(root, name), value), "worktree marker changed");
}
function refPath(ref: string) {
  const match = /^(.+)#sha256=([0-9a-f]{64})$/.exec(ref);
  check(match && isAbsolute(match[1]!), "artifact reference invalid");
  return match[1]!;
}

/** A host-only capability for one already prepared, signed worktree. It grants
 * no provider admission, account observation, model turn or execution claim. */
export interface PreparedTaskWorktree { readonly schema: "negi-prepared-task-worktree/1" }
export interface PreparedTaskWorktreeClaim { readonly schema: "negi-prepared-task-worktree-claim/1" }
type DirectoryPin = Readonly<{ path: string; identity: string }>;
type FilePin = Readonly<{ path: string; identity: string; sha256: string }>;
type WorktreePins = Readonly<{ directories: readonly DirectoryPin[]; files: readonly FilePin[] }>;
type WorktreeState = {
  readonly config: VersionedTaskExecutionConfig; readonly configSha256: string; readonly pins: WorktreePins;
  readonly refresh: () => Promise<WorktreePins>; readonly refreshPhysical: () => Promise<WorktreePins>; invalid: boolean;
};
const originalTaskAuthorities = new WeakSet<object>();
const preparedWorktrees = new WeakMap<object, WorktreeState>();
const worktreeClaims = new Map<string, PreparedTaskWorktreeClaim>();
const originalClaims = new WeakMap<object, { key: string; worktree: PreparedTaskWorktree; released: boolean }>();
type PreparedWorktreeReadScope = {
  active: boolean; readonly worktree: PreparedTaskWorktree; readonly claim: PreparedTaskWorktreeClaim; readonly state: WorktreeState;
};
const preparedWorktreeReads = new AsyncLocalStorage<PreparedWorktreeReadScope>();
const directoryIdentity = (info: BigIntStats) => [info.dev, info.ino, info.mode].join(":");
const fileIdentity = (info: BigIntStats) => [directoryIdentity(info), info.nlink, info.size, info.mtimeNs, info.ctimeNs].join(":");
async function worktreeDirectoryPins(path: string): Promise<readonly DirectoryPin[]> {
  const pins: DirectoryPin[] = [];
  for (let current = path, depth = 0;; depth++) {
    check(depth < 128, "prepared worktree ancestry too deep");
    const info = await lstat(current, { bigint: true });
    check(info.isDirectory() && !info.isSymbolicLink() && normalized(await realpath(current)) === normalized(current),
      "prepared worktree directory alias");
    pins.push(Object.freeze({ path: current, identity: directoryIdentity(info) }));
    const parent = dirname(current);
    if (parent === current) return Object.freeze(pins);
    current = parent;
  }
}
async function worktreeFilePin(path: string): Promise<{ pin: FilePin; text: string }> {
  const valid = (info: BigIntStats) => info.isFile() && !info.isSymbolicLink() && info.nlink === 1n && info.size <= 32_768n;
  const before = await lstat(path, { bigint: true });
  check(valid(before) && normalized(await realpath(path)) === normalized(path), "prepared worktree metadata unsafe");
  const handle = await open(path, "r");
  try {
    check(valid(await handle.stat({ bigint: true })) && fileIdentity(before) === fileIdentity(await handle.stat({ bigint: true })),
      "prepared worktree metadata changed before read");
    const buffer = Buffer.alloc(32_769), read = await handle.read(buffer, 0, buffer.length, 0);
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    check(valid(after) && valid(named) && BigInt(read.bytesRead) === after.size && fileIdentity(before) === fileIdentity(after) &&
      fileIdentity(after) === fileIdentity(named) && normalized(await realpath(path)) === normalized(path),
      "prepared worktree metadata changed during read");
    const bytes = buffer.subarray(0, read.bytesRead), text = bytes.toString("utf8");
    check(Buffer.from(text, "utf8").equals(bytes), "prepared worktree metadata encoding invalid");
    return { pin: Object.freeze({ path, identity: fileIdentity(after), sha256: hash(bytes) }), text };
  } finally { await handle.close(); }
}
async function capturePreparedWorktree(config: VersionedTaskExecutionConfig, repository: string, worktrees: string): Promise<WorktreePins> {
  check(normalized(config.checkout) === normalized(join(worktrees, config.runId)), "prepared worktree destination differs");
  // Repository routing cannot be supplied through inherited GIT_* variables or
  // a global fsmonitor. These reads never create a worktree or change HEAD.
  const env = { ...Object.fromEntries(Object.entries(withoutControlPlaneEnv()).filter(([key]) => !key.toUpperCase().startsWith("GIT_"))),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" };
  const git = async (cwd: string, args: string[]) => (await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args],
    { cwd, env, windowsHide: true, timeout: 10_000, maxBuffer: 32_000 })).stdout.trim();
  const common = async (cwd: string) => resolve(await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  const top = await git(config.checkout, ["rev-parse", "--show-toplevel"]), commonDirectory = await common(repository);
  const gitDirectory = resolve(await git(config.checkout, ["rev-parse", "--absolute-git-dir"]));
  check(normalized(top) === normalized(config.checkout) && normalized(await common(config.checkout)) === normalized(commonDirectory) &&
    await git(config.checkout, ["rev-parse", "HEAD"]) === config.binding.baseSha &&
    await git(config.checkout, ["rev-parse", "--abbrev-ref", "HEAD"]) === "HEAD", "prepared worktree Git ownership or detached base differs");
  check(normalized(dirname(gitDirectory)) === normalized(join(commonDirectory, "worktrees")), "prepared worktree Git directory differs");
  const directories = (await Promise.all([worktrees, config.checkout, repository, commonDirectory, gitDirectory].map(worktreeDirectoryPins))).flat();
  const metadata = await Promise.all([join(config.checkout, ".git"), join(gitDirectory, "gitdir"), join(gitDirectory, "commondir"),
    join(gitDirectory, "HEAD")].map(worktreeFilePin));
  const oneLine = (text: string) => { check(/^[^\r\n\x00]+\r?\n?$/.test(text), "prepared worktree metadata invalid"); return text.trimEnd(); };
  check(oneLine(metadata[0]!.text).startsWith("gitdir: ") &&
    normalized(resolve(config.checkout, oneLine(metadata[0]!.text).slice(8))) === normalized(gitDirectory) &&
    normalized(resolve(gitDirectory, oneLine(metadata[1]!.text))) === normalized(join(config.checkout, ".git")) &&
    normalized(resolve(gitDirectory, oneLine(metadata[2]!.text))) === normalized(commonDirectory) &&
    oneLine(metadata[3]!.text) === config.binding.baseSha, "prepared worktree Git backlinks differ");
  return Object.freeze({ directories: Object.freeze(directories), files: Object.freeze(metadata.map(row => row.pin)) });
}
function originalPreparedWorktree(value: unknown): WorktreeState {
  const state = value !== null && typeof value === "object" ? preparedWorktrees.get(value) : undefined;
  check(state && !state.invalid, "original prepared Task worktree capability required");
  return state;
}
/** Copies are diagnostic data. Only the original capability is accepted. */
export function readPreparedTaskWorktree(value: PreparedTaskWorktree) {
  check(arguments.length === 1, "prepared worktree inspection takes one original capability");
  const state = originalPreparedWorktree(value);
  return Object.freeze({ schema: "negi-prepared-task-worktree-diagnostic/1" as const, diagnosticOnly: true as const,
    checkout: state.config.checkout, runId: state.config.runId, configSha256: state.configSha256,
    bindingHash: state.config.binding.hash, baseSha: state.config.binding.baseSha, executionEnabled: false as const });
}
export async function assertPreparedTaskWorktreeUnchanged(value: PreparedTaskWorktree): Promise<void> {
  check(arguments.length === 1, "prepared worktree verification takes one original capability");
  const state = originalPreparedWorktree(value), scope = preparedWorktreeReads.getStore();
  if (scope) assertPreparedReadScope(scope, value, state);
  try {
    const pins = scope ? await state.refreshPhysical() : await state.refresh();
    check(same(pins, state.pins) && !state.invalid, "prepared worktree ownership changed");
  } catch { state.invalid = true; throw Error("Task binding authority: prepared worktree capability invalidated"); }
  if (scope) assertPreparedReadScope(scope, value, state);
}
/** Atomic host ownership across all capabilities and account factories for the
 * same physical checkout. The opaque claim stays private inside the factory. */
export function claimPreparedTaskWorktree(worktree: PreparedTaskWorktree): PreparedTaskWorktreeClaim {
  check(arguments.length === 1, "prepared worktree claim takes one original capability");
  const state = originalPreparedWorktree(worktree);
  const leaf = state.pins.directories.find(row => normalized(row.path) === normalized(state.config.checkout));
  check(leaf && !worktreeClaims.has(leaf.identity), "prepared worktree already claimed");
  const claim = Object.freeze({ schema: "negi-prepared-task-worktree-claim/1" as const });
  originalClaims.set(claim, { key: leaf.identity, worktree, released: false });
  worktreeClaims.set(leaf.identity, claim);
  return claim;
}
function originalWorktreeClaim(value: unknown) {
  const state = value !== null && typeof value === "object" ? originalClaims.get(value) : undefined;
  check(state && !state.released && worktreeClaims.get(state.key) === value, "original active prepared worktree claim required");
  return state;
}
export async function assertPreparedTaskWorktreeClaimUnchanged(worktree: PreparedTaskWorktree, claim: PreparedTaskWorktreeClaim): Promise<void> {
  check(arguments.length === 2 && originalWorktreeClaim(claim).worktree === worktree, "prepared worktree claim differs");
  await assertPreparedTaskWorktreeUnchanged(worktree);
  check(originalWorktreeClaim(claim).worktree === worktree, "prepared worktree claim changed during verification");
}
function assertPreparedReadScope(scope: PreparedWorktreeReadScope, worktree: PreparedTaskWorktree, state: WorktreeState): void {
  check(scope.active && scope.worktree === worktree && scope.state === state && originalPreparedWorktree(worktree) === state,
    "prepared read scope expired or worktree differs");
  check(originalWorktreeClaim(scope.claim).worktree === worktree, "prepared read scope claim differs");
}
/** Internal host composition only. Runner supplies its private fixed source
 * refresh, which performs reads only. No scope/token is passed to the callback.
 * Full approval/physical/claim checks bracket it; nested assertions still read
 * the actual marker, directories and Git pins twice, without recompiling the
 * same approval. No writer or provider work may inherit this scope. */
export async function withPreparedTaskWorktreeRead<T>(worktree: PreparedTaskWorktree, claim: PreparedTaskWorktreeClaim,
  read: () => Promise<T>): Promise<T> {
  check(arguments.length === 3 && typeof read === "function", "prepared read requires two original capabilities and a host read");
  const state = originalPreparedWorktree(worktree);
  check(originalWorktreeClaim(claim).worktree === worktree, "prepared read claim differs");
  check(!preparedWorktreeReads.getStore(), "prepared read scope cannot be reentered or inherited after closing");
  await assertPreparedTaskWorktreeClaimUnchanged(worktree, claim);
  const scope: PreparedWorktreeReadScope = { active: true, worktree, claim, state };
  try { return await preparedWorktreeReads.run(scope, read); }
  finally {
    scope.active = false;
    await assertPreparedTaskWorktreeClaimUnchanged(worktree, claim);
  }
}
/** Trusted holder only: release before a native attempt, or after confirmed
 * Job-zero AND final freshness. Unknown termination must retain the claim. */
export function releasePreparedTaskWorktreeClaim(claim: PreparedTaskWorktreeClaim): void {
  check(arguments.length === 1, "prepared worktree claim release takes one original claim");
  const state = originalWorktreeClaim(claim);
  state.released = true; worktreeClaims.delete(state.key);
}
export class VersionedTaskAuthority {
  readonly #trace = new TaskExecutionTrace();
  private readonly compilerReadRequests = new WeakSet<VersionedTaskExecutionConfig>();
  private get activeHash() { return this.#options.modelGenerations?.activeHash ?? this.#options.bootHash; }
  private admitTask<T>(config: VersionedTaskExecutionConfig, operation: () => Promise<T>): Promise<T> {
    check(!preparedWorktreeReads.getStore(), "prepared read scope must close before admission");
    return this.#options.modelGenerations
      ? this.#options.modelGenerations.admitTask(config.binding.configuration, config.binding.projectId, operation)
      : this.#options.configuration.admit(this.#options.bootHash, operation);
  }
  private readonly connectedReads = new AsyncLocalStorage<ConnectedReadScope>();
  get approvalProofs(): HumanReviewProofStore { return this.#options.proofs; }
  readonly #options: Readonly<VersionedTaskAuthorityOptions>;
  constructor(options: VersionedTaskAuthorityOptions) {
    check(typeof options.verifyPlanner === "function" && /^[0-9a-f]{64}$/.test(options.bootHash), "original planner authority and boot revision required");
    this.#options = Object.freeze({ ...options });
    originalTaskAuthorities.add(this);
  }
  /** Consume an existing signed approval and prepared marker without enabling
   * the authoring writer, creating a checkout, or admitting provider work. */
  async prepareRuntimeWorktree(raw: VersionedTaskExecutionConfig): Promise<PreparedTaskWorktree> {
    check(arguments.length === 1 && originalTaskAuthorities.has(this), "original Task authority required for prepared worktree");
    const config = parseVersionedTaskExecutionConfig(structuredClone(raw));
    const expected = await this.#captureRuntimeWorktree(config);
    const capability = Object.freeze({ schema: "negi-prepared-task-worktree/1" as const });
    const markerRoot = join(this.#options.configuration.setup.root, "authoring", "runs", config.runId);
    const expectedMarker = Object.freeze({ schema: "negi-task-worktree/2", configSha256: expected.configSha256,
      bindingHash: config.binding.hash, baseSha: config.binding.baseSha });
    preparedWorktrees.set(capability, { config, configSha256: expected.configSha256, pins: expected.pins, invalid: false,
      refreshPhysical: async () => {
        check(same(await marker(markerRoot, "worktree-created.json"), expectedMarker), "prepared worktree marker changed");
        const pins = await capturePreparedWorktree(config, expected.repository, expected.worktrees);
        check(same(pins, expected.pins) && same(await marker(markerRoot, "worktree-created.json"), expectedMarker) &&
          same(await capturePreparedWorktree(config, expected.repository, expected.worktrees), expected.pins),
          "prepared worktree physical ownership changed during read");
        return pins;
      },
      refresh: async () => {
        const fresh = await this.#captureRuntimeWorktree(config);
        check(fresh.configSha256 === expected.configSha256, "prepared worktree approval changed");
        return fresh.pins;
      } });
    return capability;
  }
  async #captureRuntimeWorktree(config: VersionedTaskExecutionConfig) {
    const root = join(this.#options.configuration.setup.root, "authoring", "runs", config.runId);
    const worktrees = join(this.#options.configuration.setup.root, "worktrees");
    const before = await this.#loadApproved(config, "replay");
    const expected = { schema: "negi-task-worktree/2", configSha256: before.configSha256,
      bindingHash: config.binding.hash, baseSha: config.binding.baseSha };
    check(same(await marker(root, "worktree-created.json"), expected), "prepared worktree marker missing or differs");
    const pins = await capturePreparedWorktree(config, before.repository, worktrees);
    const after = await this.#loadApproved(config, "replay");
    check(before.configSha256 === after.configSha256 && same(before.data, after.data) &&
      same(await marker(root, "worktree-created.json"), expected) &&
      same(pins, await capturePreparedWorktree(config, after.repository, worktrees)), "prepared worktree changed during authentication");
    return { pins, configSha256: before.configSha256, repository: before.repository, worktrees };
  }
  async #authenticate(raw: VersionedTaskApprovalInput, history: ProjectConfiguration[], mode: TaskApprovalMode = "replay", allowReadPair = false): Promise<AuthenticatedTask> {
    const setup = this.#options.configuration.setup;
    const scope = versionedTaskApprovalScope(raw, history, { setupRoot: setup.root, proofRoot: this.#options.proofs.root,
      knowledgeProofDirectory: this.#options.knowledgeProofDirectory }, mode);
    const { input, config, binding, settings, root, refs } = scope;
    for (const path of [root, config.vault, this.#options.proofs.root, join(setup.root, "worktrees")]) await directory(path);
    check(normalized(await realpath(config.adapterLaunch.executable)) === normalized(settings.executable), "registered execution paths differ");
    await destination(config.outputDir, "directory"); await destination(config.schedulerPath, "file");
    const common = async (cwd: string) => normalized(await realpath((await exec("git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, windowsHide: true,
        timeout: 10_000, maxBuffer: 32_000, env: withoutControlPlaneEnv() })).stdout.trim()));
    // The concrete approval precedes worktree creation. Replay/dispatch requires
    // its exact existing checkout, but a preview never creates one to validate it.
    let checkoutExists = true;
    try { await directory(config.checkout); }
    catch (error) { if (mode !== "replay" && (error as NodeJS.ErrnoException).code === "ENOENT") checkoutExists = false; else throw error; }
    const assertNewSource = async () => {
      try { await lstat(config.checkout); throw Error("Task binding authority: new Task checkout already exists; preserve and inspect it"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      await directory(settings.repository);
      const git = async (args: string[]) => (await exec("git", args, { cwd: settings.repository, windowsHide: true,
        timeout: 10_000, maxBuffer: 1_000_000, env: withoutControlPlaneEnv() })).stdout.trim();
      check(normalized(await git(["rev-parse", "--show-toplevel"])) === normalized(settings.repository) &&
        await git(["rev-parse", "HEAD"]) === binding.baseSha && !await git(["status", "--porcelain", "--untracked-files=all"]),
        "new approval base changed or source repository is dirty");
    };
    if (mode === "new" || mode === "preparation") await assertNewSource();
    if (checkoutExists) {
      await assertVaultRunOutputPaths(config);
      check(await common(config.checkout) === await common(settings.repository), "checkout belongs to another repository");
    }
    const inputBytes = await Promise.all(refs.map(ref => readTaskArtifactRef(root, ref)));
    versionedTaskApprovalCatalogs(scope, inputBytes[1]!);
    let knowledgeProofRef: string | undefined;
    if (input.knowledgeSelectionRef) {
      knowledgeProofRef = await taskKnowledgeProofRef(join(setup.root, "knowledge"));
      versionedTaskApprovalKnowledge(inputBytes.at(-1)!, knowledgeProofRef);
    }
    const retained = input.compilerManifestRef ? { compilerManifestRef: input.compilerManifestRef, current: mode === "new",
      published: mode === "replay" || mode === "published" || mode === "execution",
      ...(input.dependencyInventoryRef ? { dependencyInventoryRef: input.dependencyInventoryRef } : {}),
      ...(input.knowledgeSelectionRef ? { knowledgeSelectionRef: input.knowledgeSelectionRef, knowledgeProofRef,
        historicalKnowledge: mode === "replay" || mode === "retry" } : {}) } : undefined;
    const authenticate = async (readStage: () => ReturnType<typeof stageTaskContract>) => {
    const staged = input.stagedTaskRef ? await this.#trace.measure("authority-stage-before", readStage) : null;
    const source = staged && (retained || mode !== "replay" && mode !== "published") ? staged.source :
      await loadVaultTaskSourceSnapshot(config.vault, refPath(input.sourceSnapshotRef));
    const snapshot = await fileRef(root, config.snapshot), context = await readTaskArtifactRef(root,
      `${config.contextPack.path}#sha256=${binding.contextSha256}`);
    const value = versionedTaskApprovalEvidence(scope, { inputBytes, source, staged, snapshotBytes: snapshot.bytes, context, knowledgeProofRef });
    check(await this.#trace.measure("authority-planner", () => this.#options.verifyPlanner(value.plannerRequest)), "durable observed planner/call authority missing or differs");
    // Re-read all pinned input bytes after the independent origin check. Never
    // sign a changed artifact that happened to be read by a different stage.
    for (let i = 0; i < refs.length; i++)
      check((await readTaskArtifactRef(root, refs[i]!)).equals(inputBytes[i]!), "approval inputs changed");
    check((await readTaskArtifactRef(root, snapshot.ref)).equals(snapshot.bytes) &&
      (await readTaskArtifactRef(root, `${config.contextPack.path}#sha256=${binding.contextSha256}`)).equals(context), "fixed input bytes changed");
    if (staged) {
      check(same(await this.#trace.measure("authority-stage-after", readStage), staged),
        "active Vault context or authority changed during approval");
      if (!retained && (mode === "published" || mode === "replay")) check(same(await loadVaultTaskSourceSnapshot(config.vault, refPath(input.sourceSnapshotRef)), source),
        "published Vault Task changed during approval");
    }
    else check(same(await loadVaultTaskSourceSnapshot(config.vault, refPath(input.sourceSnapshotRef)), source), "active Vault sources changed during approval");
    if (mode === "new" || mode === "preparation") await assertNewSource();
    return value.candidate;
    };
    return allowReadPair && mode === "replay" && input.stagedTaskRef && retained ?
      withTaskContractReadPair(config.vault, refPath(input.stagedTaskRef), settings.project, config.approvedPlan.requestId, retained, authenticate) :
      authenticate(() => stageTaskContract(config.vault, refPath(input.stagedTaskRef!), settings.project, config.approvedPlan.requestId, retained));
  }
  /** A concrete preview for an authenticated finalization endpoint. No writes,
   * Git changes, provider launch or model turns occur in this operation. */
  async preview(raw: VersionedTaskApprovalInput) {
    const input = structuredClone(raw), activeHash = this.activeHash;
    return this.#options.configuration.admit(activeHash, async () => {
      check(input.config.binding.configuration.hash === activeHash, "new approval requires current signed revision");
      const value = await this.#authenticate(input, await this.#options.configuration.history(), "new");
      return { previewSha256: value.previewSha256, configSha256: value.configSha256,
        binding: structuredClone(value.config.binding), contract: structuredClone(value.contract), plan: structuredClone(value.plan), proposal: structuredClone(value.proposal) };
    });
  }
  /** Only authenticated concrete human finalization may call this host method.
   * Opt-in is separate from the default-off service writer gate. */
  async confirm(raw: VersionedTaskApprovalInput, expectedPreviewSha256: string, beforeNewApproval?: () => Promise<void>) {
    check(this.#options.versionedTasks === true, "V2 Task confirmation writer is held");
    const input = structuredClone(raw);
    const existing = async () => {
      const saved = await this.#loadApproved(input.config, "retry");
      check(saved.previewSha256 === expectedPreviewSha256 && saved.data.sourceSnapshotRef === input.sourceSnapshotRef &&
          saved.data.catalogsRef === input.catalogsRef && saved.data.planRef === input.planRef && saved.data.proposalRef === input.proposalRef && saved.data.plannerEvidenceRef === input.plannerEvidenceRef && saved.data.stagedTaskRef === input.stagedTaskRef && saved.data.stagingRef === input.stagingRef && saved.data.compilerManifestRef === input.compilerManifestRef && saved.data.knowledgeSelectionRef === input.knowledgeSelectionRef && saved.data.dependencyInventoryRef === input.dependencyInventoryRef,
        "existing concrete approval differs");
      return { configSha256: saved.configSha256, previewSha256: saved.previewSha256 };
    };
    // Exact retries are read-only and must remain available while another
    // process leaves the shared writer lock for recovery inspection.
    if (await this.#options.proofs.read(input.config.approvedPlan.requestId)) return existing();
    const activeHash = this.activeHash;
    return this.#options.configuration.admit(activeHash, () => this.withApprovalWriter(() => this.#options.proofs.withTaskAuthority(async () => {
      // The first read raced with the writer lock; recheck inside it before any
      // new authentication, capacity decision, or publication.
      if (await this.#options.proofs.read(input.config.approvedPlan.requestId)) return existing();
      check(input.config.binding.configuration.hash === activeHash, "new approval requires current signed revision");
      const value = await this.#authenticate(input, await this.#options.configuration.history(), "new");
      check(value.previewSha256 === expectedPreviewSha256 && isReviewRequestId(value.config.approvedPlan.requestId), "approval preview changed");
      await assertTaskApprovalCatalogCapacity(this.#options.proofs);
      // Concrete authoring selections share this writer. Verify the selected
      // revision here so another preview cannot replace it before publication.
      await beforeNewApproval?.();
      await this.#options.proofs.createCommitted({ id: value.config.approvedPlan.requestId, action: "operation",
        caseId: `task-plan:${value.config.runId}`, runId: value.config.runId, artifactSha256: value.config.binding.contractSha256,
        verificationRef: null, data: value.data });
      return { configSha256: value.configSha256, previewSha256: value.previewSha256 };
    })));
  }
  private async withApprovalWriter<T>(operation: () => Promise<T>): Promise<T> {
    check(!preparedWorktreeReads.getStore(), "prepared read scope must close before authoring writer");
    return withTaskAuthoringWriter(join(this.#options.configuration.setup.root, "authoring"), operation);
  }
  /** Publish exactly the existing human approval and prepare its isolated Git
   * checkout. This operation never calls a provider, starts a Task or registers
   * a legacy alias. An intent retry inspects the checkout and never repeats Git. */
  async completeStaged(raw: VersionedTaskApprovalInput, expectedPreviewSha256: string) {
    check(this.#options.versionedTasks === true, "V2 Task preparation writer is held");
    const input = structuredClone(raw), config = parseVersionedTaskExecutionConfig(input.config);
    check(input.stagedTaskRef && input.stagingRef, "concrete staged contract required");
    const root = join(this.#options.configuration.setup.root, "authoring", "runs", config.runId);
    const expectedMarker = { schema: "negi-task-worktree/2", configSha256: "", bindingHash: config.binding.hash, baseSha: config.binding.baseSha };
    const approved = async (mode: "confirmed" | "replay") => {
      const saved = await this.#loadApproved(config, mode);
      check(saved.previewSha256 === expectedPreviewSha256 && saved.data.compilerManifestRef === input.compilerManifestRef && saved.data.knowledgeSelectionRef === input.knowledgeSelectionRef && saved.data.dependencyInventoryRef === input.dependencyInventoryRef && same(saved.data, {
        ...saved.data, sourceSnapshotRef: input.sourceSnapshotRef, catalogsRef: input.catalogsRef, planRef: input.planRef,
        proposalRef: input.proposalRef, plannerEvidenceRef: input.plannerEvidenceRef,
        stagedTaskRef: input.stagedTaskRef, stagingRef: input.stagingRef }), "existing concrete approval differs");
      return saved;
    };
    const result = (value: AuthenticatedTask) => ({ config: value.config, configSha256: value.configSha256,
      previewSha256: value.previewSha256, status: "prepared" as const, executionStarted: false as const });
    // A completed retry is read-only, including when a later writer needs
    // reconciliation. Existing work in its checkout is preserved.
    const created = await marker(root, "worktree-created.json");
    if (created !== null) {
      const saved = await approved("replay");
      check(same(created, { ...expectedMarker, configSha256: saved.configSha256 }), "created marker differs");
      return result(saved);
    }
    return this.admitTask(config, () => this.withApprovalWriter(() => this.#options.proofs.withTaskAuthority(async () => {
      check((await this.#options.configuration.current())?.projects.some(project => project.id === config.binding.projectId), "registered project is no longer active");
      const saved = await approved("confirmed"), mark = { ...expectedMarker, configSha256: saved.configSha256 };
      const history = await this.#options.configuration.history();
      const original = history.find(row => row.version === config.binding.configuration.version && row.hash === config.binding.configuration.hash);
      const project = original?.projects.find(row => row.id === config.binding.projectId);
      check(project, "original project missing");
      const git = async (cwd: string, args: string[]) => (await exec("git", args, { cwd, windowsHide: true,
        timeout: 120_000, maxBuffer: 1_000_000, env: withoutControlPlaneEnv() })).stdout.trim();
      const cleanCheckout = async () => {
        await directory(config.checkout);
        const common = async (cwd: string) => normalized(await realpath(await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"])));
        check(normalized(await git(config.checkout, ["rev-parse", "--show-toplevel"])) === normalized(config.checkout) &&
          await common(config.checkout) === await common(project.preview.settings.repository) &&
          await git(config.checkout, ["rev-parse", "HEAD"]) === config.binding.baseSha &&
          !await git(config.checkout, ["status", "--porcelain", "--untracked-files=all"]), "worktree is not the exact clean original base; preserve and inspect it");
      };
      const existingCreated = await marker(root, "worktree-created.json");
      if (existingCreated !== null) {
        check(same(existingCreated, mark), "created marker differs");
        return result(await approved("replay"));
      }
      const intent = await marker(root, "worktree-intent.json");
      if (intent !== null) {
        check(same(intent, mark), "worktree intent differs; preserve it");
        // No Git retry even after an unknown add result. Only the existing
        // exact clean checkout can finish this intent; absence/dirty state holds.
        await cleanCheckout();
      } else {
        await this.#authenticate(input, history, "preparation");
      }
      // Receipt-only and intent-only recovery both restore the exact approved
      // note. A conflicting note is held; no approved Vault note is deleted.
      const published = await publishStagedTaskContract(config.vault, this.#options.proofs.root, config.approvedPlan.requestId);
      check(same(published, JSON.parse((await readTaskArtifactRef(root, input.sourceSnapshotRef)).toString("utf8"))), "published contract differs");
      await this.#authenticate(input, history, "published");
      if (intent === null) {
        // Recheck source repository and all staged inputs after publication and
        // before recording any Git intent. A failure preserves the approved Task.
        await this.#authenticate(input, history, "preparation");
        await mkdir(config.outputDir, { recursive: true }); await directory(config.outputDir);
        await saveMarker(root, "worktree-intent.json", mark);
        await git(project.preview.settings.repository, ["worktree", "add", "--detach", config.checkout, config.binding.baseSha]);
        await cleanCheckout();
      }
      await approved("replay");
      await saveMarker(root, "worktree-created.json", mark);
      return result(await approved("replay"));
    })));
  }
  async load(raw: VersionedTaskExecutionConfig): Promise<AuthenticatedTask> {
    return this.#loadApproved(raw, "replay", this.compilerReadRequests.delete(raw));
  }
  private async readonlyLoad(config: VersionedTaskExecutionConfig): Promise<AuthenticatedTask> {
    // A one-shot identity capability keeps ordinary load/writer calls out, even
    // when they overlap a readonly call. It is consumed before any await.
    const input = structuredClone(config); this.compilerReadRequests.add(input);
    try { return await this.load(input); } finally { this.compilerReadRequests.delete(input); }
  }
  /** Historical destination for the accepted-result flow. No arbitrary path or
   * active-project fallback is accepted, and no Git mutation is performed. */
  async applicationTarget(raw: VersionedTaskExecutionConfig) {
    const original = await this.load(raw);
    return { repository: original.repository, configSha256: original.configSha256 };
  }
  /** Normal saved-setup composition can authenticate a registered run before
   * opening its scheduler. Revision verifiers must not recursively read that
   * scheduler or depend on today's default model/catalog. No dispatch occurs. */
  async loadRegistered(runId: string) {
    check(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(runId), "registered run identity invalid");
    const root = join(this.#options.configuration.setup.root, "task-state", "versioned-tasks", runId);
    const saved = await fileRef(root, join(root, "registration.json"));
    const registration = JSON.parse(saved.bytes.toString("utf8"));
    check(registration && Object.keys(registration).sort().join() === "config,configSha256,schema,title" &&
      registration.schema === "negi-task-service-registration/2", "saved registration invalid");
    const config = parseVersionedTaskExecutionConfig(registration.config);
    check(config.runId === runId, "saved registration identity differs");
    const parent = this.connectedReads.getStore();
    const active = (scope: typeof parent): boolean => Boolean(scope?.active && (!scope.parent || active(scope.parent)));
    const authenticate = async (connected: Awaited<ReturnType<VersionedTaskAuthority["connect"]>>) => {
      check(connected.title === registration.title && connected.configSha256 === registration.configSha256,
        "saved registration differs from original authority");
      check((await readTaskArtifactRef(root, saved.ref)).equals(saved.bytes), "saved registration changed during authentication");
      return { config, configSha256: connected.configSha256, title: connected.title, contract: connected.contract };
    };
    if (active(parent) && same(parent!.config, config))
      return this.withConnectedReplay(config, authenticate);
    return authenticate(await this.connect(config));
  }
  /** Display-only recovery metadata. This authenticates the original receipt
   * and proposal, and deliberately grants no dispatch or Vault freshness. */
  async registration(raw: VersionedTaskExecutionConfig) {
    const config = parseVersionedTaskExecutionConfig(raw);
    return this.#options.proofs.withTaskAuthority(async () => {
      const receipt = await this.#options.proofs.read(config.approvedPlan.requestId);
      check(receipt?.action === "operation" && receipt.caseId === `task-plan:${config.runId}` && receipt.runId === config.runId &&
        receipt.data.domain === "task-authoring-v2" && receipt.data.config === JSON.stringify(config) &&
        receipt.artifactSha256 === config.binding.contractSha256 && /^[0-9a-f]{64}$/.test(receipt.data.configSha256), "original registration receipt differs");
      const root = join(this.#options.configuration.setup.root, "authoring", "runs", config.runId);
      const proposal = readTaskPlannerProposal(JSON.parse((await readTaskArtifactRef(root, receipt.data.proposalRef, 12_000)).toString("utf8")));
      return { title: proposal.task.title, configSha256: receipt.data.configSha256 };
    });
  }
  async #loadApproved(raw: VersionedTaskExecutionConfig, mode: "replay" | "confirmed" | "execution" | "retry", allowReadPair = false): Promise<AuthenticatedTask> {
    const config = parseVersionedTaskExecutionConfig(raw);
    return this.#trace.measure("authority-load", () => this.#options.proofs.withTaskAuthority(async () => {
      const proofPath = join(this.#options.proofs.root, `${config.approvedPlan.requestId}.json`);
      const original = await fileRef(this.#options.proofs.root, proofPath);
      const receipt = await this.#options.proofs.read(config.approvedPlan.requestId);
      const input=versionedTaskApprovedInput(config,receipt),data=receipt!.data;
      const value = await this.#authenticate(input, await this.#trace.measure("authority-history", () => this.#options.configuration.history()), mode, allowReadPair);
      check(same(data, value.data), "signed approval inputs differ");
      check((await readTaskArtifactRef(this.#options.proofs.root, original.ref)).equals(original.bytes), "approval changed during read");
      return value;
    }));
  }
  /** Real callbacks for the V2 runner and ledger. Existing runs are verified
   * against their archived revision; dispatch still holds the current boot lock. */
  async connect(raw: VersionedTaskExecutionConfig) {
    const config = parseVersionedTaskExecutionConfig(raw), initial = await this.load(config);
    return (await this.connection(config, initial)).connected;
  }
  /** Trusted authoring startup only. Authenticate the exact original prepared
   * child without admitting a provider or granting access to its parent. */
  async verifyPreparedAuthoringWorktree(raw: VersionedTaskExecutionConfig, worktreeRoot: string,
    configSha256: string): Promise<boolean> {
    const config = parseVersionedTaskExecutionConfig(raw);
    if (normalized(worktreeRoot) !== normalized(join(this.#options.configuration.setup.root, "worktrees")) ||
        normalized(config.checkout) !== normalized(join(worktreeRoot, config.runId))) return false;
    const root = join(this.#options.configuration.setup.root, "authoring", "runs", config.runId);
    const expected = { schema: "negi-task-worktree/2", configSha256, bindingHash: config.binding.hash, baseSha: config.binding.baseSha };
    await this.withConnectedReplay(config, async connected => {
      check(connected.configSha256 === configSha256, "registered authoring worktree digest changed");
      check(same(await marker(root, "worktree-created.json"), expected), "authoring worktree marker missing or differs");
    });
    check(same(await marker(root, "worktree-created.json"), expected), "authoring worktree marker changed during authentication");
    return true;
  }
  /** One trusted, read-only connection and replay. The initial authenticated
   * connection is the opening boundary, not an extra authority compilation.
   * Each call owns its scope; no cached decision survives the closing check.
   * Incoming ledger appends and provider admission must stay outside this read. */
  async withConnectedReplay<T>(raw: VersionedTaskExecutionConfig,
    read: (connection: Awaited<ReturnType<VersionedTaskAuthority["connect"]>>) => Promise<T>): Promise<T> {
    const config = parseVersionedTaskExecutionConfig(raw), parent = this.connectedReads.getStore();
    const active = (scope: typeof parent): boolean => Boolean(scope?.active && (!scope.parent || active(scope.parent)));
    if (active(parent) && same(parent!.config, config)) {
      const scope = { active: true, config, connected: parent!.connected, parent };
      try {
        // The nested binding scope expires before the enclosing read, including
        // callbacks that escaped this projection. Writers use ordinary connect.
        const value = await this.connectedReads.run(scope, () => scope.connected.withBindingReplay(() => read(scope.connected)));
        check(active(parent), "enclosing readonly read expired before nested projection completed");
        return value;
      } finally { scope.active = false; }
    }
    const initial = await this.readonlyLoad(config);
    const { connected, runReplay } = await this.connection(config, initial);
    const scope = { active: true, config, connected };
    return runReplay(initial, () => this.connectedReads.run(scope, async () => {
      try { return await read(connected); } finally { scope.active = false; }
    }), true);
  }
  private async connection(config: VersionedTaskExecutionConfig, initial: AuthenticatedTask) {
    const assertPreparedWorktree = async () => { if (initial.data.stagedTaskRef) {
      const root = join(this.#options.configuration.setup.root, "authoring", "runs", config.runId);
      check(same(await marker(root, "worktree-created.json"), { schema: "negi-task-worktree/2", configSha256: initial.configSha256,
        bindingHash: config.binding.hash, baseSha: config.binding.baseSha }), "prepared worktree marker missing or differs");
    } };
    await assertPreparedWorktree();
    interface Scope { active: boolean; value: AuthenticatedTask; sharedRead?: boolean; appendReview?: boolean; parent?: Scope }
    const replay = new AsyncLocalStorage<Scope>();
    const isActive = (scope: Scope | undefined): scope is Scope => Boolean(scope?.active && (!scope.parent || isActive(scope.parent)));
    const runReplay = async <T>(value: AuthenticatedTask, operation: () => Promise<T>, sharedRead = false, appendReview = false): Promise<T> => {
      const scope: Scope = { active: true, value: structuredClone(value), sharedRead, appendReview };
      let result: T;
      try { result = await replay.run(scope, operation); }
      finally {
        scope.active = false;
        const after = await (sharedRead ? this.readonlyLoad(config) : this.load(config));
        await assertPreparedWorktree();
        check(after.configSha256 === scope.value.configSha256 && after.previewSha256 === scope.value.previewSha256 &&
          same(after.data, scope.value.data) && same(after.contract, scope.value.contract) && same(after.plan, scope.value.plan),
        "signed binding authority changed during replay");
      }
      return result;
    };
    const withBindingReplay = async <T>(operation: () => Promise<T>): Promise<T> => {
      const parent = replay.getStore();
      if (!isActive(parent) || !parent.sharedRead && !parent.appendReview) return runReplay(await this.load(config), operation);
      // This journal is inside the same read's authenticated boundaries. A
      // nested scope expires independently, including detached callbacks.
      const scope: Scope = { active: true, value: parent.value, sharedRead: true, parent };
      try { return await replay.run(scope, operation); } finally { scope.active = false; }
    };
    const withBindingAppendReview = async <T>(operation: () => Promise<T>): Promise<T> => {
      check(!preparedWorktreeReads.getStore(), "prepared read scope must close before append review");
      const reader = this.connectedReads.getStore();
      const activeReader = (scope: ConnectedReadScope | undefined): boolean => Boolean(scope?.active && (!scope.parent || activeReader(scope.parent)));
      check(!isActive(replay.getStore()) && !activeReader(reader), "append review must own fresh boundaries outside a readonly or append scope");
      // Only journal replay/incoming proof checks run here, under its own file
      // lock. Closing authentication finishes before the journal can write.
      return runReplay(await this.load(config), operation, false, true);
    };
    const verifyBinding: VersionedTaskVerifier = async review => {
      const scope = replay.getStore(), value = isActive(scope) ? scope.value : await this.load(config);
      return verifyVersionedTaskBindingEvidence(config, value, review);
    };
    const admission = <T>(operation: () => Promise<T>, execution: boolean) => this.#trace.measure("admission", () => this.admitTask(config, async () => {
      const active = (await this.#options.configuration.current())?.projects.find(project => project.id === config.binding.projectId);
      check(active, "registered project is no longer active");
      const fresh = () => execution && initial.data.knowledgeSelectionRef ? this.#loadApproved(config, "execution") : this.load(config);
      await this.#trace.measure("admission-before", fresh);
      const result = await this.#trace.measure("admission-operation", operation);
      await this.#trace.measure("admission-after", fresh);
      return result;
    }));
    // Metadata, completed results and repair authenticate original evidence.
    // Only fresh preparation/provider work depends on current Knowledge.
    const admit = <T>(operation: () => Promise<T>) => admission(operation, false);
    const admitExecution = <T>(operation: () => Promise<T>) => admission(operation, true);
    const connected = { configSha256: initial.configSha256, title: readTaskPlannerProposal(initial.proposal).task.title,
      contract: initial.contract, plan: initial.plan, verifyBinding, withBindingReplay, withBindingAppendReview, admit, admitExecution,
      accountReference: (providerId: string, opaqueId: string) => this.#options.configuration.setup.accountReference(providerId, opaqueId) };
    return { connected, runReplay };
  }
}
