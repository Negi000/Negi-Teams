// Dedicated authenticated preparation participant. It never registers a Task,
// publishes a Vault note, starts a provider or borrows a Task2 approval domain.
import { createHash } from "node:crypto";
import { link, lstat, mkdir, open, readdir, realpath, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import { initializeTask3Store } from "./task3StoreOpening.ts";
import type { LocalProjectConfiguration, ProjectConfiguration } from "./projectConfiguration.ts";
import type { SavedExecutionSettings } from "./savedProjectConfigurationEvidence.ts";
import type { Original as Task3SavedPlannerSource } from "./task3PreparationInputs.ts";
import { withTaskAuthoringWriter } from "./taskAuthoringWriter.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { canonicalTaskBindingHash as canonicalSourceHash } from "./taskModelBinding.ts";
import { assertExecutionContractDataBudget } from "./providerExecutionContract.ts";
import { createSourcedExecutionAssignment, assertSourcedAssignmentSavedSettings, type SourcedAssignmentInput,
  type ExecutionSettingsSource, type TaskExecutionOverride } from "./sourcedExecutionAssignment.ts";
import { createTask3AssignmentPreparation, parseTask3PreparationPublication, assertTask3PreparationReceipt, assertTask3PlannerEvidence,
  task3PreparationRequestId, task3InputNames, TASK3_PREPARATION_MAX_BYTES,
  type Task3AssignmentPreparation, type Task3PreparationArtifacts } from "./taskExecutionAssignmentEvidence.ts";

export interface Task3PreparationRequest {
  requestId: string; configurationHash: string; source: ExecutionSettingsSource;
  assignment: Omit<SourcedAssignmentInput, "configuration">; taskOverrides: TaskExecutionOverride[];
  artifacts: Task3PreparationArtifacts;
}
type InputBytes = { [K in keyof Task3PreparationArtifacts]: Buffer };
// One observation only. A closing read always obtains its own signed revision.
export type PreparationHistory = { revision: ProjectConfiguration; saved: SavedExecutionSettings };
type VerifyPlanner = (preview: Task3AssignmentPreparation, bytes: InputBytes, history?: PreparationHistory) => Promise<Task3SavedPlannerSource | void>;
export interface Task3PreparationVerifier {
  /** Must authenticate a new Task3 planner/source proof, not a Task2 receipt. */
  verifyPlanner: VerifyPlanner;
  withPlannerObservation?: <T>(preview: Task3AssignmentPreparation, bytes: InputBytes,
    inspect: (verify: VerifyPlanner) => Promise<T>) => Promise<T>;
  /** Must verify compiler/Knowledge/dependencies, original project/base and fixed
   * contract/context/proposal/plan. A content hash alone is insufficient. */
  verifyInputs: (preview: Task3AssignmentPreparation, bytes: InputBytes, current: ProjectConfiguration,
    mode?: "preparation" | "execution", history?: PreparationHistory) => Promise<void>;
}
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task3 preparation: " + reason); }
async function directory(path: string) {
  const info = await lstat(path); check(info.isDirectory() && !info.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "directory alias");
}
async function boundedRead(path: string, links = 1): Promise<Buffer> {
  await directory(dirname(path)); const before = await lstat(path, { bigint: true }), expectedLinks = BigInt(links), maximum = BigInt(TASK3_PREPARATION_MAX_BYTES);
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === expectedLinks && before.size <= maximum &&
    normalized(await realpath(path)) === normalized(path), "unsafe publication");
  const file = await open(path, "r");
  try {
    const first = await file.stat({ bigint: true });
    check(first.isFile() && first.dev === before.dev && first.ino === before.ino && first.nlink === expectedLinks && first.size === before.size &&
      first.mtimeNs === before.mtimeNs && first.ctimeNs === before.ctimeNs && first.size <= maximum, "publication replaced");
    const buffer = Buffer.alloc(Number(first.size) + 1); let length = 0;
    while (length < buffer.length) { const part = await file.read(buffer, length, buffer.length - length, length); if (!part.bytesRead) break; length += part.bytesRead; }
    const last = await file.stat({ bigint: true }), current = await lstat(path, { bigint: true });
    check(BigInt(length) === first.size && length <= TASK3_PREPARATION_MAX_BYTES && last.dev === first.dev && last.ino === first.ino &&
      last.size === first.size && last.mtimeNs === first.mtimeNs && last.ctimeNs === first.ctimeNs &&
      last.nlink === expectedLinks && current.nlink === expectedLinks && current.dev === first.dev && current.ino === first.ino &&
      current.isFile() && !current.isSymbolicLink() && current.size === last.size && current.mtimeNs === last.mtimeNs && current.ctimeNs === last.ctimeNs,
      "publication changed during read");
    return buffer.subarray(0, length);
  } finally { await file.close(); }
}
function requestInput(request: Task3PreparationRequest): Task3PreparationRequest {
  assertExecutionContractDataBudget(request); const input = structuredClone(request);
  check(input && Object.keys(input).sort().join() === "artifacts,assignment,configurationHash,requestId,source,taskOverrides", "request fields invalid");
  check(input.assignment && Object.keys(input.assignment).sort().join() === "baseSha,contextSha256,contractSha256,planner,projectId,runId", "assignment input fields invalid");
  task3PreparationRequestId(input.requestId); return input;
}
export class TaskExecutionAssignmentPreparation {
  private constructor(readonly root: string, readonly inputRoot: string, readonly proofs: HumanReviewProofStore,
    private readonly configuration: LocalProjectConfiguration, private readonly verifier: Task3PreparationVerifier) {}
  static async open(configuration: LocalProjectConfiguration, verifier: Task3PreparationVerifier, mode: "initialize" | "existing" = "initialize") {
    check(typeof verifier?.verifyPlanner === "function" && typeof verifier?.verifyInputs === "function", "independent verifiers required");
    const root = join(configuration.setup.root, "authoring", "task3-preparations"), inputRoot = join(root, "inputs");
    const openStore = async () => {
      await directory(configuration.setup.root);
      let prior = mode === "existing";
      if (!prior) {
        try { await lstat(root); prior = true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      }
      if (prior) {
        for (const path of [dirname(root), root, inputRoot]) await directory(path);
        return new TaskExecutionAssignmentPreparation(root, inputRoot, await HumanReviewProofStore.openExisting(join(root, "approvals")), configuration, verifier);
      }
      for (const path of [dirname(root), root, inputRoot]) { await mkdir(path, { recursive: false }).catch(error => { if (error.code !== "EEXIST") throw error; }); await directory(path); }
      return new TaskExecutionAssignmentPreparation(root, inputRoot, await HumanReviewProofStore.open(join(root, "approvals")), configuration, verifier);
    };
    return mode === "existing" ? openStore() : initializeTask3Store(configuration, openStore);
  }
  private path(id: string, pending = false) { return join(this.root, task3PreparationRequestId(id) + (pending ? ".pending.json" : ".json")); }
  private async pending() { return (await readdir(this.root)).filter(name => name.endsWith(".pending.json")); }
  private async syncDirectory() { if (process.platform !== "win32") { const file = await open(this.root, "r"); try { await file.sync(); } finally { await file.close(); } } }
  private async inputs(preview: Task3AssignmentPreparation): Promise<InputBytes> {
    const root = join(this.inputRoot, preview.requestId); await directory(root);
    const slots = Object.entries(task3InputNames).map(([key, name]) => {
      const reference = preview.artifacts[key as keyof Task3PreparationArtifacts], path = join(root, name);
      check(normalized(reference.split("#sha256=")[0]) === normalized(path), "input is outside its retained slot");
      return { key, reference, limit: key === "sourceRef" || key === "dependencyInventoryRef" ? 2_000_000 : 500_000 };
    });
    // Drain every bounded read before releasing the authority if one file fails.
    const reads = await Promise.allSettled(slots.map(async ({ key, reference, limit }) => [key, await readTaskArtifactRef(root, reference, limit)] as const));
    return Object.fromEntries(reads.map(result => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    })) as InputBytes;
  }
  private async originalSettingsAndProject(preview: Task3AssignmentPreparation) {
    const { revision, saved } = await this.configuration.readHistoricalExecutionSources(preview.assignment.configuration, preview.assignment.settingsSource);
    check(saved, "original signed settings source missing"); assertSourcedAssignmentSavedSettings(preview.assignment, saved);
    const project = revision?.projects.find(row => row.id === preview.assignment.projectId)?.preview.settings;
    check(revision && project, "original project revision missing");
    return { source: { saved, project }, history: { revision, saved } };
  }
  private async build(request: Task3PreparationRequest, operation: (preview: Task3AssignmentPreparation) => Promise<unknown>) {
    const input = requestInput(request);
    return this.configuration.withSavedExecutionSettings({ configurationHash: input.configurationHash, projectId: input.assignment.projectId, source: input.source },
      async (saved, current) => {
        const assignment = createSourcedExecutionAssignment({ ...input.assignment, configuration: { version: current.version, hash: current.hash } }, saved, input.taskOverrides);
        const preview = createTask3AssignmentPreparation(input.requestId, assignment, input.artifacts), bytes = await this.inputs(preview);
        assertTask3PlannerEvidence(preview, bytes);
        await this.verifier.verifyPlanner(structuredClone(preview), Object.fromEntries(Object.entries(bytes).map(([key, value]) => [key, Buffer.from(value)])) as InputBytes);
        await this.verifier.verifyInputs(structuredClone(preview), Object.fromEntries(Object.entries(bytes).map(([key, value]) => [key, Buffer.from(value)])) as InputBytes, current);
        const after = await this.inputs(preview); check(Object.keys(bytes).every(key => bytes[key as keyof InputBytes].equals(after[key as keyof InputBytes])), "fixed inputs changed during verification");
        return operation(preview);
      });
  }
  async preview(request: Task3PreparationRequest): Promise<Task3AssignmentPreparation> {
    check(!(await this.pending()).length, "partial preparation requires reconciliation");
    return await this.build(request, async preview => preview) as Task3AssignmentPreparation;
  }
  private async readVerified(id: string) {
    check(!(await this.pending()).length, "partial preparation requires reconciliation");
    const bytes = await boundedRead(this.path(id)), saved = parseTask3PreparationPublication(bytes, id);
    assertTask3PreparationReceipt(saved.preview, await this.proofs.read(id), sha(bytes));
    const { source, history } = await this.originalSettingsAndProject(saved.preview);
    const inputs = await this.inputs(saved.preview);
    check(!(await this.pending()).length, "partial preparation requires reconciliation");
    return { preparation: { preview: saved.preview, humanConfirmed: true as const, registered: false as const, executionStarted: false as const }, inputs, source, history };
  }
  async read(id: string) {
    return (await this.readVerified(id)).preparation;
  }
  /** Replay original planner/source/conversation provenance without demanding
   * that today's repository or Knowledge still match a past approved Task. */
  async readWithPlannerEvidence(id: string) {
    return (await this.readVerifiedPlannerEvidence(id)).preparation;
  }
  /** Use the same closing history that authenticated the original preparation. */
  async readHistoricalApprovalSource(id: string) {
    return this.approvalSource(await this.readVerifiedPlannerEvidence(id));
  }
  private approvalSource({ preparation, source, planner }: Awaited<ReturnType<TaskExecutionAssignmentPreparation["closePlannerEvidence"]>>) {
    return { prepared: preparation.preview, ...source, planner };
  }
  get observesHistoricalPlanner() { return Boolean(this.verifier.withPlannerObservation); }
  /** Only the indexed conversation observation is shared. Both preparation
   * reads still authenticate their own receipt, fixed inputs and settings. */
  async withHistoricalApprovalSource<T>(id: string, inspect: (
    source: Awaited<ReturnType<TaskExecutionAssignmentPreparation["readHistoricalApprovalSource"]>>,
    reread: () => ReturnType<TaskExecutionAssignmentPreparation["readHistoricalApprovalSource"]>) => Promise<T>): Promise<T> {
    const observe = this.verifier.withPlannerObservation;
    const reread = () => this.readHistoricalApprovalSource(id);
    if (!observe) return inspect(await reread(), reread);
    return this.proofs.withTaskAuthority(async () => {
      const opening = await this.readVerified(id), { preview } = opening.preparation;
      assertTask3PlannerEvidence(preview, opening.inputs);
      let closing: ReturnType<TaskExecutionAssignmentPreparation["readVerified"]> | undefined;
      const result = await observe(structuredClone(preview), structuredCloneBuffers(opening.inputs), async verify => {
        const planner = await verify(structuredClone(preview), structuredCloneBuffers(opening.inputs), structuredClone(opening.history));
        const original = this.approvalSource(await this.closePlannerEvidence(id, opening, planner));
        return inspect(original, async () => {
          check(!closing, "historical closing read already started");
          closing = this.readVerified(id);
          const { preparation, inputs, source, history } = await closing;
          assertTask3PlannerEvidence(preparation.preview, inputs);
          const planner = await verify(structuredClone(preparation.preview), structuredCloneBuffers(inputs), structuredClone(history));
          return { prepared: preparation.preview, ...source, planner };
        });
      });
      // Check the closing preparation after the native conversation audit,
      // while the surrounding authority still holds its storage lease.
      if (closing) await this.closePlannerEvidence(id, await closing, undefined);
      return result;
    });
  }
  private async readVerifiedPlannerEvidence(id: string) {
    return this.proofs.withTaskAuthority(async () => {
      const opening = await this.readVerified(id), { preview } = opening.preparation;
      assertTask3PlannerEvidence(preview, opening.inputs);
      const planner = await this.verifier.verifyPlanner(structuredClone(preview), structuredCloneBuffers(opening.inputs), structuredClone(opening.history));
      return this.closePlannerEvidence(id, opening, planner);
    });
  }
  private async closePlannerEvidence(id: string, opening: Awaited<ReturnType<TaskExecutionAssignmentPreparation["readVerified"]>>,
    planner: Task3SavedPlannerSource | void) {
    const { preparation: original, inputs: bytes, source } = opening;
    const closing = await this.readVerified(id);
    check(isDeepStrictEqual(closing.preparation.preview, original.preview) &&
      Object.keys(bytes).every(key => bytes[key as keyof InputBytes].equals(closing.inputs[key as keyof InputBytes])), "historical preparation changed");
    check(isDeepStrictEqual(closing.source, source), "historical preparation sources changed");
    return { preparation: original, inputs: closing.inputs, source: closing.source, planner };
  }
  /** Trusted execution approval/registration requires fresh semantic admission.
   * Historical read alone never proves current compiler/Knowledge/base state.
   * The admission remains held until the caller's publication and closing
   * independent verification finish. This grants no provider permission. */
  async withVerifiedPreparation<T>(id: string, operation: (preview: Task3AssignmentPreparation,
    saved: SavedExecutionSettings, current: ProjectConfiguration) => Promise<T>): Promise<T> {
    return this.proofs.withTaskAuthority(async () => {
      const original = (await this.read(id)).preview;
      return this.configuration.withSavedExecutionSettings({ configurationHash: original.assignment.configuration.hash,
        projectId: original.assignment.projectId, source: original.assignment.settingsSource }, async (saved, current) => {
        const verify = async () => {
          const { preparation: { preview: retained }, inputs: bytes } = await this.readVerified(id);
          check(isDeepStrictEqual(retained, original), "prepared assignment changed");
          assertTask3PlannerEvidence(retained, bytes);
          await this.verifier.verifyPlanner(structuredClone(retained), structuredCloneBuffers(bytes));
          await this.verifier.verifyInputs(structuredClone(retained), structuredCloneBuffers(bytes), structuredClone(current));
          const closing = await this.inputs(retained);
          check(Object.keys(bytes).every(key => bytes[key as keyof InputBytes].equals(closing[key as keyof InputBytes])), "fixed inputs changed during verification");
        };
        await verify();
        const result = await operation(structuredClone(original), structuredClone(saved), structuredClone(current));
        await verify(); return result;
      });
    });
  }
  /** Execute a registered, immutable Task against its original signed revision.
   * Later settings do not rebind the Task. Its project must still be active and
   * retained compiler/source/Knowledge checks run both sides of the callback.
   * This grants local worktree preparation only, never provider permission. */
  async withVerifiedExecutionInputs<T>(id: string, operation: (preview: Task3AssignmentPreparation,
    original: ProjectConfiguration) => Promise<T>): Promise<T> {
    return this.configuration.withStableHistory(history => this.proofs.withTaskAuthority(async () => {
      const opening = await this.readVerified(id), first = opening.preparation.preview;
      const original = history.find(row =>
        row.version === first.assignment.configuration.version && row.hash === first.assignment.configuration.hash);
      check(original && history.at(-1)!.projects.some(project => project.id === first.assignment.projectId), "original revision or active project missing");
      const verify = ({ preparation: { preview: retained }, inputs: bytes, source, history: observed }: typeof opening) => this.proofs.withTaskAuthority(async () => {
        check(isDeepStrictEqual(retained, first), "execution preparation changed");
        assertTask3PlannerEvidence(retained, bytes);
        await this.verifier.verifyPlanner(structuredClone(retained), structuredCloneBuffers(bytes), structuredClone(observed));
        await this.verifier.verifyInputs(structuredClone(retained), structuredCloneBuffers(bytes), structuredClone(original), "execution", structuredClone(observed));
        // Close both verifiers with a fresh signed read before using the result.
        const closing = await this.readVerified(id);
        check(isDeepStrictEqual(closing.preparation.preview, retained) && isDeepStrictEqual(closing.source, source) &&
          Object.keys(bytes).every(key => bytes[key as keyof InputBytes].equals(closing.inputs[key as keyof InputBytes])),
        "execution preparation or inputs changed during verification");
      });
      await verify(opening);
      const result = await operation(structuredClone(first), structuredClone(original));
      await verify(await this.readVerified(id));
      return result;
    }));
  }
  /** Read-only inspection may share its original planner observation. The
   * result stays private until that observation closes and compiler/inputs
   * are checked again. Mutating worktree preparation uses the method above. */
  async withVerifiedExecutionInputRead<T>(id: string, inspect: (preview: Task3AssignmentPreparation,
    original: ProjectConfiguration) => Promise<T>): Promise<T> {
    const observe = this.verifier.withPlannerObservation;
    if (!observe) return this.withVerifiedExecutionInputs(id, inspect);
    return this.configuration.withStableHistory(history => this.proofs.withTaskAuthority(async () => {
      const opening = await this.readVerified(id), first = opening.preparation.preview;
      const original = history.find(row => row.version === first.assignment.configuration.version && row.hash === first.assignment.configuration.hash);
      check(original && history.at(-1)!.projects.some(project => project.id === first.assignment.projectId), "original revision or active project missing");
      const same = (record: typeof opening) => {
        check(isDeepStrictEqual(record.preparation.preview, first) && isDeepStrictEqual(record.source, opening.source) &&
          Object.keys(opening.inputs).every(key => opening.inputs[key as keyof InputBytes].equals(record.inputs[key as keyof InputBytes])),
        "execution preparation or inputs changed during inspection");
        assertTask3PlannerEvidence(record.preparation.preview, record.inputs);
      };
      const compiler = async (record: typeof opening) => {
        same(record);
        await this.verifier.verifyInputs(structuredClone(first), structuredCloneBuffers(record.inputs), structuredClone(original), "execution", structuredClone(record.history));
        same(await this.readVerified(id));
      };
      let entered = false, closing: typeof opening | undefined;
      same(opening);
      const result = await observe(structuredClone(first), structuredCloneBuffers(opening.inputs), async verifyPlanner => {
        check(!entered, "execution input inspection already entered"); entered = true;
        await verifyPlanner(structuredClone(first), structuredCloneBuffers(opening.inputs), structuredClone(opening.history));
        await compiler(opening);
        const value = await inspect(structuredClone(first), structuredClone(original));
        closing = await this.readVerified(id); same(closing);
        await verifyPlanner(structuredClone(first), structuredCloneBuffers(closing.inputs), structuredClone(closing.history));
        return value;
      });
      check(entered && closing, "execution input inspection was not completed");
      // The native conversation's closing audit is an async boundary. Keep
      // the second compiler check and fixed-byte fence after it.
      await compiler(closing);
      return result;
    }));
  }
  /** Only an authenticated concrete human-confirmation route may call this.
   * Its proof authorizes preparation, not an executable Task registration. */
  async confirm(request: Task3PreparationRequest, expectedHash: string) {
    const input = requestInput(request);
    check(typeof expectedHash === "string" && /^[0-9a-f]{64}$/.test(expectedHash), "review hash required");
    return withTaskAuthoringWriter(this.root, async () => {
      let existing = false; try { await lstat(this.path(input.requestId)); existing = true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      if (existing) {
        const saved = await this.read(input.requestId), prepared = saved.preview;
        check(prepared.hash === expectedHash && prepared.assignment.configuration.hash === input.configurationHash &&
          isDeepStrictEqual(prepared.assignment.settingsSource, input.source) && isDeepStrictEqual(prepared.artifacts, input.artifacts), "request reused");
        const original = (await this.configuration.executionSettingsHistory()).find(row => isDeepStrictEqual(row.source, input.source));
        check(original && isDeepStrictEqual(prepared.assignment, createSourcedExecutionAssignment({ ...input.assignment, configuration: prepared.assignment.configuration }, original, input.taskOverrides)), "request reused");
        return saved;
      }
      check(!(await this.pending()).length && !await this.proofs.read(input.requestId), "partial or signed preparation requires reconciliation");
      await this.build(input, async preview => {
        check(preview.hash === expectedHash, "preview changed before confirmation");
        const bytes = Buffer.from(JSON.stringify({ requestId: input.requestId, preview }) + "\n"), path = this.path(input.requestId, true);
        const file = await open(path, "wx", 0o600); try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
        check(bytes.equals(await boundedRead(path)), "pending bytes changed before authorization");
        await this.proofs.createCommitted({ id: input.requestId, action: "operation", caseId: "task3-preparation:" + preview.assignment.runId,
          runId: preview.assignment.runId, artifactSha256: preview.hash, verificationRef: null,
          data: { domain: "task3-preparation/1", publicationSha256: sha(bytes), assignmentHash: preview.assignment.hash,
            settingsSourceHash: canonicalSourceHash(preview.assignment.settingsSource) } });
        check(bytes.equals(await boundedRead(path)), "pending bytes changed before publication");
        await link(path, this.path(input.requestId)); await this.syncDirectory(); await unlink(path); await this.syncDirectory();
      });
      return this.read(input.requestId);
    });
  }
  /** Complete only the exact already signed pending bytes. No replanning or
   * provider retries occur, and unsigned/unknown partial files remain held. */
  async recover(id: string, expectedHash: string) {
    task3PreparationRequestId(id); check(/^[0-9a-f]{64}$/.test(expectedHash), "recovery hash required");
    return withTaskAuthoringWriter(this.root, async () => {
      const names = await this.pending();
      if (!names.length) { const current = await this.read(id); check(current.preview.hash === expectedHash, "recovery target differs"); return current; }
      check(names.length === 1 && names[0] === id + ".pending.json", "recovery target differs");
      const pending = this.path(id, true), final = this.path(id); let published = false;
      try { await lstat(final); published = true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      const bytes = await boundedRead(pending, published ? 2 : 1), saved = parseTask3PreparationPublication(bytes, id);
      check(saved.preview.hash === expectedHash, "recovery target differs"); assertTask3PreparationReceipt(saved.preview, await this.proofs.read(id), sha(bytes));
      await this.originalSettingsAndProject(saved.preview); await this.inputs(saved.preview);
      if (published) {
        const a = await lstat(pending), b = await lstat(final);
        check(a.dev === b.dev && a.ino === b.ino && bytes.equals(await boundedRead(final, 2)), "published pending bytes differ");
      } else { await link(pending, final); await this.syncDirectory(); }
      await unlink(pending); await this.syncDirectory(); return this.read(id);
    });
  }
}
function structuredCloneBuffers(bytes: InputBytes): InputBytes {
  return Object.fromEntries(Object.entries(bytes).map(([key, value]) => [key, Buffer.from(value)])) as InputBytes;
}
