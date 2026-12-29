// Host-only /3 approval and registration. The registry is deliberately separate
// from the /2 scheduler: retaining arbitrary workflows must never imply that
// the legacy two-role runtime can execute them.
import { createHash } from "node:crypto";
import { link, lstat, mkdir, open, readdir, realpath, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HumanReviewProofStore, type HumanReviewReceipt } from "./humanReviewProof.ts";
import { initializeTask3Store } from "./task3StoreOpening.ts";
import type { LocalProjectConfiguration, ProjectConfiguration } from "./projectConfiguration.ts";
import type { ProjectSettings } from "./projectSetup.ts";
import type { SavedExecutionSettings } from "./savedProjectConfigurationEvidence.ts";
import type { Original as Task3SavedPlannerSource } from "./task3PreparationInputs.ts";
import { assertSourcedAssignmentSavedSettings } from "./sourcedExecutionAssignment.ts";
import { TaskExecutionAssignmentPreparation } from "./taskExecutionAssignmentPreparation.ts";
import { parseTask3AssignmentPreparation, task3PreparationRequestId, type Task3AssignmentPreparation } from "./taskExecutionAssignmentEvidence.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { withTaskAuthoringWriter } from "./taskAuthoringWriter.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { createTypedExecutionCatalog, createTypedTaskExecutionConfig, createTypedTaskExecutionSubject,
  parseTypedTaskExecutionConfig, parseTypedTaskExecutionSubject,
  type TypedTaskExecutionConfig, type TypedTaskExecutionSubject } from "./typedTaskExecutionConfig.ts";
import { assertExecutionContractDataBudget } from "./providerExecutionContract.ts";
import type { VaultTaskContract } from "./vaultTaskContract.ts";
import type { Task3Registration } from "./task3WorkflowAdmission.ts";

export type Task3RegistrationDisplay = (saved: Task3Registration, planner: Task3SavedPlannerSource) => void;

const LIMIT = 2_000_000;
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const encode = (value: unknown) => Buffer.from(json(value));
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task3 execution: " + reason); }
function expectedHash(value: string) { check(typeof value === "string" && /^[0-9a-f]{64}$/.test(value), "review hash required"); }
async function exists(path: string) {
  try { await lstat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
async function directory(path: string) {
  const info = await lstat(path);
  check(info.isDirectory() && !info.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "directory alias");
  return info;
}
async function ensureDirectory(path: string) {
  await directory(dirname(path));
  await mkdir(path).catch(error => { if (error.code !== "EEXIST") throw error; }); await directory(path);
}
async function bounded(path: string, links = 1) {
  await directory(dirname(path)); const before = await lstat(path, { bigint: true });
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === BigInt(links) && before.size <= BigInt(LIMIT) &&
    normalized(await realpath(path)) === normalized(path), "unsafe file");
  const file = await open(path, "r");
  try {
    const first = await file.stat({ bigint: true });
    const same = (a: typeof first, b: typeof first) => a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
      a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.nlink === BigInt(links) && b.nlink === BigInt(links);
    check(same(first, before), "file replaced");
    const buffer = Buffer.alloc(Number(first.size) + 1); let length = 0;
    while (length < buffer.length) { const part = await file.read(buffer, length, buffer.length - length, length); if (!part.bytesRead) break; length += part.bytesRead; }
    const closing = await file.stat({ bigint: true }), current = await lstat(path, { bigint: true });
    check(length <= LIMIT && BigInt(length) === first.size && same(first, closing) && same(first, current) &&
      current.isFile() && !current.isSymbolicLink(), "file changed during read");
    return Buffer.from(buffer.subarray(0, length));
  } finally { await file.close(); }
}
async function writeNew(path: string, bytes: Buffer) {
  check(bytes.length <= LIMIT, "publication exceeds bound"); await directory(dirname(path));
  const file = await open(path, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  check((await bounded(path)).equals(bytes), "written bytes differ");
}
async function immutable(path: string, bytes: Buffer) {
  if (await exists(path)) check((await bounded(path)).equals(bytes), "immutable artifact differs");
  else await writeNew(path, bytes);
}
async function syncDirectory(path: string) {
  if (process.platform === "win32") return;
  const file = await open(path, "r"); try { await file.sync(); } finally { await file.close(); }
}

export interface Task3ExecutionApprovalSubject {
  schema: "negi-task3-execution-subject/1";
  config: TypedTaskExecutionSubject;
  approvalIdentity: { proofDirectory: string; path: string; requestId: string };
  preparation: Task3AssignmentPreparation;
  snapshotSha256: string;
  verification: ProjectSettings["verification"];
}
export interface Task3WorktreeSource {
  config: TypedTaskExecutionConfig; repository: string; worktreeRoot: string;
  source: VaultTaskContract; verification: ProjectSettings["verification"];
  snapshotSha256: string; preparationHash: string;
}
interface Registration {
  schema: "negi-task3-registration/1"; requestId: string; configSha256: string;
  approvalRef: string; assignmentHash: string; dispatchHeld: true; executionStarted: false;
}
interface ObservedApprovalSource {
  original: { prepared: Task3AssignmentPreparation; saved: SavedExecutionSettings; project: ProjectSettings };
  reread?: true;
}
export type Task3PlannerReadScope = <T>(read: () => Promise<T>, reuseHelper?: boolean) => Promise<T>;
export function parseTask3ExecutionApprovalSubject(value: unknown): Task3ExecutionApprovalSubject {
  assertExecutionContractDataBudget(value);
  const row = value as Task3ExecutionApprovalSubject;
  check(row && Object.keys(row).sort().join() === "approvalIdentity,config,preparation,schema,snapshotSha256,verification" &&
    row.schema === "negi-task3-execution-subject/1", "approval subject fields invalid");
  parseTypedTaskExecutionSubject(row.config); parseTask3AssignmentPreparation(row.preparation);
  check(row.approvalIdentity && Object.keys(row.approvalIdentity).sort().join() === "path,proofDirectory,requestId" &&
    row.approvalIdentity.requestId === row.preparation.requestId && isDeepStrictEqual(row.config.assignment, row.preparation.assignment), "approval subject identity differs");
  expectedHash(row.snapshotSha256); return structuredClone(row);
}
export function assertTask3ExecutionReceipt(receipt: HumanReviewReceipt, id: string, runId: string, domain: string, digest: string, data: Record<string, string>) {
  check(receipt.id === id && receipt.schema === "negi-human-review/1" && receipt.source === "authenticated-browser" &&
    receipt.action === "operation" && receipt.caseId === domain + ":" + runId && receipt.runId === runId &&
    receipt.artifactSha256 === digest && receipt.verificationRef === null && isDeepStrictEqual(receipt.data, { domain, ...data }), "dedicated approval receipt differs");
}

export function task3RegistrationRecord(id: string, config: TypedTaskExecutionConfig): Registration {
  return { schema: "negi-task3-registration/1", requestId: id, configSha256: config.configSha256,
    approvalRef: config.approvedPlan.path + "#sha256=" + config.approvedPlan.sha256, assignmentHash: config.assignment.hash,
    dispatchHeld: true, executionStarted: false };
}

export class Task3ExecutionAuthority {
  private readonly identities = new Map<string, { dev: number; ino: number }>();
  private constructor(readonly root: string, readonly approvals: HumanReviewProofStore, readonly registrations: HumanReviewProofStore,
    private readonly configuration: LocalProjectConfiguration, private readonly preparation: TaskExecutionAssignmentPreparation,
    private readonly plannerReadScope?: Task3PlannerReadScope) {}
  /** Only initialization creates keys. Reopening an existing authority requires
   * both original keys; deleting one never silently resets history. */
  static async open(configuration: LocalProjectConfiguration, preparation: TaskExecutionAssignmentPreparation,
    mode: "initialize" | "existing" = "initialize", withPlannerRead?: Task3PlannerReadScope) {
    const root = join(configuration.setup.root, "authoring", "task3-execution");
    check(normalized(preparation.root) === normalized(join(configuration.setup.root, "authoring", "task3-preparations")), "preparation authority belongs to another setup");
    const openAuthority = async () => {
      await directory(configuration.setup.root); await directory(dirname(root));
      const prior = mode === "existing" || await exists(root);
      if (!prior) await ensureDirectory(root); else await directory(root);
      for (const name of ["runs", "approved", "registered"]) {
        if (prior) await directory(join(root, name)); else await ensureDirectory(join(root, name));
      }
      const store = (name: string) => prior ? HumanReviewProofStore.openExisting(join(root, name)) : HumanReviewProofStore.open(join(root, name));
      const service = new Task3ExecutionAuthority(root, await store("approval-proofs"), await store("registration-proofs"),
        configuration, preparation, withPlannerRead);
      for (const path of [configuration.setup.root, dirname(root), root, ...["runs", "approved", "registered", "approval-proofs", "registration-proofs"].map(name => join(root, name))]) {
        const info = await directory(path); service.identities.set(path, { dev: info.dev, ino: info.ino });
      }
      return service;
    };
    return mode === "existing" ? openAuthority() : initializeTask3Store(configuration, openAuthority);
  }
  private async fence() {
    for (const [path, pin] of this.identities) { const info = await directory(path); check(info.dev === pin.dev && info.ino === pin.ino, "authority directory replaced"); }
  }
  private path(kind: "approved" | "registered", id: string, pending = false) {
    return join(this.root, kind, task3PreparationRequestId(id) + (pending ? ".pending.json" : ".json"));
  }
  private async noPending(allowedKind?: "approved" | "registered", allowedId?: string) {
    for (const name of ["approved", "registered"]) check(!(await readdir(join(this.root, name))).some(file =>
      file.endsWith(".pending.json") && !(name === allowedKind && file === allowedId + ".pending.json")), "partial publication requires reconciliation");
  }
  private async approvalSource(prepared: Task3AssignmentPreparation, verifiedRevision?: ProjectConfiguration) {
    const { revision, saved } = await this.configuration.readHistoricalExecutionSources(
      prepared.assignment.configuration, prepared.assignment.settingsSource);
    check(saved, "original signed settings missing"); assertSourcedAssignmentSavedSettings(prepared.assignment, saved);
    check(revision && (!verifiedRevision || isDeepStrictEqual(revision, verifiedRevision)),
      "original project revision differs");
    const project = revision.projects.find(row => row.id === prepared.assignment.projectId)?.preview.settings;
    check(project, "original signed project missing"); return { prepared, saved, project };
  }
  private async historical(id: string) {
    return this.preparation.proofs.withTaskAuthority(() => this.preparation.readHistoricalApprovalSource(id));
  }
  /** Host-only indexed read scope. Nested checks still authenticate fresh data. */
  withHistoricalPlannerRead<T>(read: () => Promise<T>, reuseHelper = false): Promise<T> {
    return this.plannerReadScope ? this.plannerReadScope(read, reuseHelper) : read();
  }
  private async subject(prepared: Task3AssignmentPreparation, saved: SavedExecutionSettings, project: ProjectSettings) {
    const id = prepared.requestId, runRoot = join(this.root, "runs", id);
    const source = await readTaskArtifactRef(join(this.preparation.inputRoot, id), prepared.artifacts.sourceRef, LIMIT);
    const snapshotBytes = encode({ schema: "negi-task-contract/3", preparationHash: prepared.hash, assignment: prepared.assignment,
      source: JSON.parse(source.toString("utf8")), verification: project.verification });
    const catalog = createTypedExecutionCatalog({ path: join(runRoot, "catalog.json"), catalogs: saved.settings.catalogs });
    const catalogBytes = encode({ schema: catalog.snapshot.schema, catalogs: catalog.snapshot.catalogs });
    check(sha(catalogBytes) === catalog.reference.sha256, "catalog core digest differs");
    const config = createTypedTaskExecutionSubject({ runId: prepared.assignment.runId, projectId: prepared.assignment.projectId,
      checkout: join(this.configuration.setup.root, "worktrees3", "task-" + id), vault: project.vault, snapshot: join(runRoot, "contract.json"),
      outputDir: join(runRoot, "output"), schedulerPath: join(this.root, "scheduler3.jsonl"), assignment: prepared.assignment, catalog,
      contract: { path: prepared.artifacts.taskRef.split("#sha256=")[0]!, sha256: prepared.assignment.contractSha256 },
      context: { path: prepared.artifacts.contextRef.split("#sha256=")[0]!, sha256: prepared.assignment.contextSha256 } });
    const subject: Task3ExecutionApprovalSubject = { schema: "negi-task3-execution-subject/1", config,
      approvalIdentity: { proofDirectory: this.approvals.root, path: join(this.approvals.root, id + ".json"), requestId: id },
      preparation: prepared, snapshotSha256: sha(snapshotBytes), verification: structuredClone(project.verification) };
    parseTask3ExecutionApprovalSubject(subject); check(encode(subject).length <= LIMIT, "subject exceeds storage bound");
    return { subject, runRoot, snapshotBytes, catalogBytes };
  }
  private async artifacts(built: Awaited<ReturnType<Task3ExecutionAuthority["subject"]>>, create: boolean) {
    if (create) await ensureDirectory(built.runRoot); else await directory(built.runRoot);
    for (const [path, bytes] of [[built.subject.config.snapshot, built.snapshotBytes], [built.subject.config.catalog.reference.path, built.catalogBytes]] as const) {
      if (create) await immutable(path, bytes); else check((await bounded(path)).equals(bytes), "retained artifact differs");
    }
  }
  private async subjectArtifacts(subject: Task3ExecutionApprovalSubject) {
    const runRoot = join(this.root, "runs", subject.preparation.requestId); await directory(runRoot);
    await readTaskArtifactRef(runRoot, subject.config.snapshot + "#sha256=" + subject.snapshotSha256, LIMIT);
    const catalog = await readTaskArtifactRef(runRoot, subject.config.catalog.reference.path + "#sha256=" + subject.config.catalog.reference.sha256, LIMIT);
    check(catalog.equals(encode({ schema: subject.config.catalog.snapshot.schema, catalogs: subject.config.catalog.snapshot.catalogs })), "catalog bytes differ");
  }
  private async authenticatedConfig(subject: Task3ExecutionApprovalSubject) {
    const id = subject.preparation.requestId, signed = await this.approvals.readTaskAuthorityReceipt(id);
    check(signed, "execution approval missing");
    assertTask3ExecutionReceipt(signed.receipt, id, subject.config.runId, "task3-execution-approval/1", hash(subject),
      { preparationHash: subject.preparation.hash, subjectSha256: hash(subject) });
    const config = createTypedTaskExecutionConfig({ ...subject.config, approvedPlan: { ...subject.approvalIdentity, sha256: sha(signed.bytes) } });
    const { approvedPlan, configSha256, ...reconstructed } = config;
    void configSha256;
    check(isDeepStrictEqual(reconstructed, subject.config) && isDeepStrictEqual({ ...approvedPlan, sha256: undefined },
      { ...subject.approvalIdentity, sha256: undefined }), "approved config subject differs");
    return config;
  }
  async preview(id: string) {
    task3PreparationRequestId(id);
    return withTaskAuthoringWriter(this.root, async () => {
      await this.fence(); await this.noPending();
      const result = await this.preparation.withVerifiedPreparation(id, async (prepared, saved, current) => {
        const project = current.projects.find(row => row.id === prepared.assignment.projectId)!.preview.settings;
        const built = await this.subject(prepared, saved, project); await this.artifacts(built, true);
        return { subject: built.subject, hash: hash(built.subject), registered: false as const, executionStarted: false as const };
      });
      await this.subjectArtifacts(result.subject); await this.fence(); return result;
    });
  }
  async read(id: string) { return this.readApproved(id); }
  /** Use the closing planner proof from this approval read for the display. */
  async readAuthoringStatus(id: string, registered: boolean) {
    const display: { planner?: Task3SavedPlannerSource } = {};
    const capture = (planner: Task3SavedPlannerSource | void) => { if (planner) display.planner = planner; };
    const saved = registered ? await this.readRegistered(id, undefined, capture) : await this.readApproved(id, false, undefined, capture);
    check(display.planner?.receipt.id === id, "original planner source unavailable for status");
    return { saved, planner: display.planner };
  }
  private async readApproved(id: string, pendingRegistration = false,
    observedSource?: ObservedApprovalSource, capturePlanner?: (planner: Task3SavedPlannerSource | void) => void) {
    const read = async () => {
      await this.fence(); await this.noPending(pendingRegistration ? "registered" : undefined, id);
      const bytes = await bounded(this.path("approved", id)), subject = parseTask3ExecutionApprovalSubject(JSON.parse(bytes.toString("utf8")));
      const verify = async (original: ObservedApprovalSource["original"], reread?: () => ReturnType<Task3ExecutionAuthority["historical"]>) => {
        check(original.prepared.requestId === id, "approval source belongs to another request");
        const built = await this.subject(original.prepared, original.saved, original.project);
        check(bytes.equals(encode(built.subject)) && isDeepStrictEqual(subject, built.subject), "signed subject differs from original evidence");
        await this.artifacts(built, false); const config = await this.authenticatedConfig(subject);
        const savedConfig = parseTypedTaskExecutionConfig(JSON.parse((await bounded(join(built.runRoot, "execution.json"))).toString("utf8")));
        check(isDeepStrictEqual(savedConfig, config), "saved execution config differs");
        const closing = await reread?.();
        if (closing) check(isDeepStrictEqual(closing.prepared, original.prepared), "historical provenance changed");
        return { config, planner: closing?.planner };
      };
      // Callers supplying an observed source authenticate it in their own
      // scope, with independent checks before returning the result.
      const { config, planner } = observedSource
        ? await verify(observedSource.original, observedSource.reread ? () => this.historical(id) : undefined)
        : await this.preparation.withHistoricalApprovalSource(id, verify);
      await this.fence(); await this.noPending(pendingRegistration ? "registered" : undefined, id);
      capturePlanner?.(planner);
      return { subject, hash: hash(subject), config, humanConfirmed: true as const, registered: false as const, executionStarted: false as const };
    };
    // The registered project planners share one indexed storage guard.
    return this.approvals.withTaskAuthority(() => observedSource ? read() : this.withHistoricalPlannerRead(read, Boolean(capturePlanner)));
  }
  /** A concrete authenticated human route must supply the displayed subject's
   * hash. Preparation confirmation and preview never call this operation. */
  async confirm(id: string, reviewHash: string) {
    task3PreparationRequestId(id); expectedHash(reviewHash);
    return withTaskAuthoringWriter(this.root, async () => {
      await this.fence(); await this.noPending();
      if (await exists(this.path("approved", id))) { const prior = await this.read(id); check(prior.hash === reviewHash, "approval request reused"); return prior; }
      await this.approvals.withTaskAuthority(async () => {
        check(!await this.approvals.readTaskAuthorityReceipt(id), "signed partial requires reconciliation");
        const subject = await this.preparation.withVerifiedPreparation(id, async (prepared, saved, current) => {
          const built = await this.subject(prepared, saved, current.projects.find(row => row.id === prepared.assignment.projectId)!.preview.settings);
          check(hash(built.subject) === reviewHash, "review changed before approval"); await this.artifacts(built, false);
          const bytes = encode(built.subject), pending = this.path("approved", id, true); await writeNew(pending, bytes);
          await this.approvals.withTaskAuthority(() => this.approvals.createCommitted({ id, action: "operation", caseId: "task3-execution-approval/1:" + prepared.assignment.runId,
            runId: prepared.assignment.runId, artifactSha256: reviewHash, verificationRef: null,
            data: { domain: "task3-execution-approval/1", preparationHash: prepared.hash, subjectSha256: reviewHash } }));
          const config = await this.authenticatedConfig(built.subject);
          await immutable(join(built.runRoot, "execution.json"), encode(config));
          check((await bounded(pending)).equals(bytes), "pending approval differs"); await this.fence();
          await link(pending, this.path("approved", id)); await syncDirectory(dirname(pending));
          return built.subject;
        });
        await this.subjectArtifacts(subject);
        const config = await this.authenticatedConfig(subject);
        check((await bounded(join(this.root, "runs", id, "execution.json"))).equals(encode(config)), "execution config changed before approval acknowledgement");
        await this.fence();
      });
      await this.finishLinked("approved", id); return this.read(id);
    });
  }
  private async finishLinked(kind: "approved" | "registered", id: string) {
    const pending = this.path(kind, id, true), final = this.path(kind, id), a = await lstat(pending), b = await lstat(final);
    check(a.dev === b.dev && a.ino === b.ino && (await bounded(pending, 2)).equals(await bounded(final, 2)), "linked publication differs");
    await unlink(pending); await syncDirectory(dirname(final));
  }
  /** Publication recovery authenticates the original signed subject. It never
   * re-signs, resolves new defaults, runs a planner or grants runtime admission. */
  async recoverApproval(id: string, reviewHash: string) {
    task3PreparationRequestId(id); expectedHash(reviewHash);
    return withTaskAuthoringWriter(this.root, async () => {
      await this.fence(); const pending = this.path("approved", id, true), final = this.path("approved", id);
      if (!await exists(pending)) { const prior = await this.read(id); check(prior.hash === reviewHash, "recovery target differs"); return prior; }
      await this.noPending("approved", id);
      await this.approvals.withTaskAuthority(async () => {
        const linked = await exists(final), bytes = await bounded(pending, linked ? 2 : 1), subject = parseTask3ExecutionApprovalSubject(JSON.parse(bytes.toString("utf8")));
        check(subject.preparation.requestId === id && hash(subject) === reviewHash, "recovery target differs");
        const original = await this.historical(id), built = await this.subject(original.prepared, original.saved, original.project);
        check(bytes.equals(encode(built.subject)), "pending subject differs"); await this.artifacts(built, false);
        const config = await this.authenticatedConfig(subject); await immutable(join(built.runRoot, "execution.json"), encode(config));
        check((await bounded(pending, linked ? 2 : 1)).equals(bytes), "pending approval changed");
        if (!linked) { await link(pending, final); await syncDirectory(dirname(final)); }
        await this.fence();
      });
      await this.finishLinked("approved", id); return this.read(id);
    });
  }
  async readRegistration(id: string) { return this.readRegistered(id); }
  private async verifyRegistration(id: string, config: TypedTaskExecutionConfig) {
    const expected = task3RegistrationRecord(id, config), bytes = await bounded(this.path("registered", id));
    check(bytes.equals(encode(expected)), "registration differs");
    const signed = await this.registrations.readTaskAuthorityReceipt(id); check(signed, "registration receipt missing");
    assertTask3ExecutionReceipt(signed.receipt, id, config.runId, "task3-registration/1", sha(bytes), { approvalRef: expected.approvalRef });
    await this.fence(); await this.noPending();
  }
  private async readRegistered(id: string, observedSource?: ObservedApprovalSource, capturePlanner?: (planner: Task3SavedPlannerSource | void) => void) {
    return this.registrations.withTaskAuthority(async () => {
      const approved = observedSource || capturePlanner ? await this.readApproved(id, false, observedSource, capturePlanner) : await this.read(id);
      await this.verifyRegistration(id, approved.config);
      return { ...approved, registered: true as const, dispatchHeld: true as const, executionStarted: false as const };
    });
  }
  /** Span one status read with the indexed planner audit. The final registration
   * is independently checked after both the scheduler and planner audits close. */
  async withStatusRegistration<T>(id: string, read: (registration: Task3Registration) => Promise<{ value: T; recheck: boolean }>,
    display?: Task3RegistrationDisplay) {
    const verified = await this.withHistoricalPlannerRead(async () => {
      let opening: Task3Registration, result: { value: T; recheck: boolean }, closing: Task3Registration | undefined;
      let planner: Task3SavedPlannerSource | void = undefined;
      if (this.plannerReadScope && this.preparation.observesHistoricalPlanner) {
        const observed = await this.preparation.withHistoricalApprovalSource(id, async (source, reread) => {
          const opening = await this.readRegistered(id, { original: source });
          const result = await read(opening);
          const after = await reread();
          check(isDeepStrictEqual(source.prepared, after.prepared), "historical provenance changed");
          return { opening, result, source: after };
        });
        ({ opening, result } = observed);
        if (display) planner = observed.source.planner;
        if (result.recheck) closing = await this.readRegistered(id, { original: observed.source });
        else await this.registrations.withTaskAuthority(() => this.verifyRegistration(id, opening.config));
      } else {
        opening = await this.readRegistration(id);
        result = await read(opening);
        if (result.recheck) closing = await this.readRegistration(id);
      }
      if (closing) check(isDeepStrictEqual(opening, closing), "original signed Task changed during scheduler read");
      return { value: result.value, closing, planner, saved: closing ?? opening };
    }, true);
    // The caller may project this proof only after the planner lease closes.
    if (display && verified.planner) {
      check(verified.planner.receipt.id === id, "original planner source unavailable for status");
      display(verified.saved, verified.planner);
    }
    return { value: verified.value, closing: verified.closing };
  }
  /** A host worktree participant receives only the original signed Task/source.
   * Both admission and closing provenance are verified; current model/workflow
   * settings are never substituted for this Task's approved snapshot. */
  async withRegisteredWorktreeSource<T>(id: string, operation: (source: Task3WorktreeSource) => Promise<T>): Promise<T> {
    return this.withWorktreeSource(id, operation, false);
  }
  /** Read-only consumer; no result escapes before the planner observation and
   * the independent closing compiler/registration checks have all completed. */
  async withRegisteredWorktreeRead<T>(id: string, inspect: (source: Task3WorktreeSource) => Promise<T>): Promise<T> {
    return this.withWorktreeSource(id, inspect, true);
  }
  private async withWorktreeSource<T>(id: string, operation: (source: Task3WorktreeSource) => Promise<T>, readOnly: boolean): Promise<T> {
    task3PreparationRequestId(id);
    const verify = readOnly ? this.preparation.withVerifiedExecutionInputRead.bind(this.preparation) :
      this.preparation.withVerifiedExecutionInputs.bind(this.preparation);
    return verify(id, async (prepared, original) => {
      // This scope has just authenticated the complete original preparation.
      // Read the approval and registration afresh, and keep the independent closing reads.
      const registration = await this.readRegistered(id, { original: await this.approvalSource(prepared, original), reread: true }), config = registration.config;
      check(isDeepStrictEqual(prepared, registration.subject.preparation), "worktree preparation differs from registration");
      const project = original.projects.find(project => project.id === config.projectId)?.preview.settings;
      check(project && normalized(config.checkout) === normalized(join(this.configuration.setup.root, "worktrees3", "task-" + id)) &&
        normalized(config.vault) === normalized(project.vault), "worktree namespace or original project differs");
      const runRoot = join(this.root, "runs", id), snapshot = JSON.parse((await readTaskArtifactRef(runRoot,
        config.snapshot + "#sha256=" + registration.subject.snapshotSha256)).toString("utf8"));
      const bytes = await readTaskArtifactRef(join(this.preparation.inputRoot, id), prepared.artifacts.sourceRef);
      const source = JSON.parse(bytes.toString("utf8")) as VaultTaskContract;
      check(snapshot.schema === "negi-task-contract/3" && snapshot.preparationHash === prepared.hash &&
        isDeepStrictEqual(snapshot.assignment, config.assignment) && isDeepStrictEqual(snapshot.source, source) &&
        isDeepStrictEqual(snapshot.verification, project.verification) && source.baseSha === config.assignment.baseSha &&
        source.sha256 === config.assignment.contractSha256, "worktree snapshot differs from approved source");
      check(source.scope.allowedPaths.every(path => project.allowedPaths.some(root => path === root || path.startsWith(root + "/"))) &&
        project.verification.length > 0 && project.verification.every(command => source.verification.includes(command.requirement)),
      "worktree scope or fixed verification exceeds original project");
      const result = await operation({ config, repository: project.repository, worktreeRoot: join(this.configuration.setup.root, "worktrees3"),
        source, verification: structuredClone(project.verification), snapshotSha256: registration.subject.snapshotSha256, preparationHash: prepared.hash });
      // Close with fresh signed approval and registration reads in the same
      // preparation scope, which independently rechecks the original inputs.
      const closing = await this.readRegistered(id, { original: await this.approvalSource(prepared, original) });
      check(isDeepStrictEqual(closing.config, config), "registration changed during worktree operation");
      return result;
    });
  }
  async register(id: string, configSha256: string) {
    task3PreparationRequestId(id); expectedHash(configSha256);
    return withTaskAuthoringWriter(this.root, async () => {
      await this.fence(); await this.noPending();
      if (await exists(this.path("registered", id))) { const prior = await this.readRegistration(id); check(prior.config.configSha256 === configSha256, "registration request reused"); return prior; }
      await this.registrations.withTaskAuthority(() => this.approvals.withTaskAuthority(async () => {
        check(!await this.registrations.readTaskAuthorityReceipt(id), "signed registration requires reconciliation");
        const approved = await this.read(id); check(approved.config.configSha256 === configSha256, "registration config differs");
        await this.preparation.withVerifiedPreparation(id, async prepared => {
          check(isDeepStrictEqual(prepared, approved.subject.preparation), "registration preparation differs");
          const record = task3RegistrationRecord(id, approved.config), bytes = encode(record), pending = this.path("registered", id, true);
          await writeNew(pending, bytes);
          await this.registrations.withTaskAuthority(() => this.registrations.createCommitted({ id, action: "operation", caseId: "task3-registration/1:" + approved.config.runId,
            runId: approved.config.runId, artifactSha256: sha(bytes), verificationRef: null, data: { domain: "task3-registration/1", approvalRef: record.approvalRef } }));
          check((await bounded(pending)).equals(bytes), "pending registration differs");
          await link(pending, this.path("registered", id)); await syncDirectory(dirname(pending));
        });
        check(isDeepStrictEqual((await this.readApproved(id, true)).config, approved.config), "approval changed during registration");
        await this.fence();
      }));
      await this.finishLinked("registered", id); return this.readRegistration(id);
    });
  }
  /** Finish only the exact signed registration. Unlike historical approval
   * publication, registration recovery still requires current semantic admission. */
  async recoverRegistration(id: string, configSha256: string) {
    task3PreparationRequestId(id); expectedHash(configSha256);
    return withTaskAuthoringWriter(this.root, async () => {
      await this.fence(); const pending = this.path("registered", id, true), final = this.path("registered", id);
      if (!await exists(pending)) { const prior = await this.readRegistration(id); check(prior.config.configSha256 === configSha256, "recovery config differs"); return prior; }
      await this.noPending("registered", id);
      await this.registrations.withTaskAuthority(() => this.approvals.withTaskAuthority(async () => {
        const approved = await this.readApproved(id, true); check(approved.config.configSha256 === configSha256, "recovery config differs");
        await this.preparation.withVerifiedPreparation(id, async prepared => {
          check(isDeepStrictEqual(prepared, approved.subject.preparation), "recovery preparation differs");
          const linked = await exists(final), bytes = await bounded(pending, linked ? 2 : 1), record = task3RegistrationRecord(id, approved.config);
          check(bytes.equals(encode(record)), "pending registration differs");
          const signed = await this.registrations.readTaskAuthorityReceipt(id); check(signed, "unsigned registration remains held");
          assertTask3ExecutionReceipt(signed.receipt, id, approved.config.runId, "task3-registration/1", sha(bytes), { approvalRef: record.approvalRef });
          check((await bounded(pending, linked ? 2 : 1)).equals(bytes), "pending registration changed");
          if (!linked) { await link(pending, final); await syncDirectory(dirname(final)); }
        });
        check(isDeepStrictEqual((await this.readApproved(id, true)).config, approved.config), "approval changed during recovery"); await this.fence();
      }));
      await this.finishLinked("registered", id); return this.readRegistration(id);
    });
  }
}
