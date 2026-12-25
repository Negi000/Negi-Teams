import { createHash, randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { MasterConversationInventory } from "./masterConversationInventory.ts";
import { RuntimeJournalInventory } from "./runtimeJournalInventory.ts";
import { MasterConversationAuthority } from "./masterConversations.ts";
import { FileScheduler, type SchedulerSnapshot } from "./scheduler.ts";
import type { TaskStorageRegistration } from "./taskService.ts";
import { StorageBootstrap } from "./storageBootstrap.ts";
import type { TaskStartupHoldReason } from "./taskStartupHold.ts";
import { MasterTurnReconciler, type MasterTurnInspectionRegistration } from "./masterTurnReconciliation.ts";

export type StorageOperation = "authority-initialize" | "stage-adopt" | "runtime-adopt" | "database-recover" | "scheduler-repair";
export interface StorageDecision {
  operation: StorageOperation; decisionId: string; proofSha256: string; registrationSha256: string;
}
export interface StorageConsoleState {
  maintenance: boolean; executionHeld: boolean; startupError: string | null;
  storageMode?: "legacy" | "indexed" | "invalid";
  indexedSetupAvailable?: boolean;
  startupHoldReason?: TaskStartupHoldReason | null;
}
const operations: readonly StorageOperation[] = ["authority-initialize", "stage-adopt", "runtime-adopt", "database-recover", "scheduler-repair"];
type SchedulerRecoveryParticipants = Pick<NonNullable<ConstructorParameters<typeof FileScheduler>[1]>,
  "versionedTasks" | "verifyResultRevision" | "verifyRevisionCandidateAbandon" | "verifyCorrectionRestore" | "task3Source">;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha = /^[0-9a-f]{64}$/;
export function checkedStorageDecision(raw: unknown): StorageDecision {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("Storage decision invalid");
  const row = raw as Record<string, unknown>;
  if (Object.keys(row).sort().join() !== "decisionId,operation,proofSha256,registrationSha256" ||
      !operations.includes(row.operation as StorageOperation) || typeof row.decisionId !== "string" || !uuid.test(row.decisionId) ||
      typeof row.proofSha256 !== "string" || !sha.test(row.proofSha256) ||
      typeof row.registrationSha256 !== "string" || !sha.test(row.registrationSha256)) throw Error("Storage decision fields invalid");
  return { operation: row.operation as StorageOperation, decisionId: row.decisionId,
    proofSha256: row.proofSha256, registrationSha256: row.registrationSha256 };
}

/** Fixed server registration. Neither paths nor a storage mode come from HTTP.
 * Adoption remains separate from normal server startup; this console never starts,
 * dispatches, retries or reports completion of a provider operation. */
export class LocalStorageConsole {
  readonly registrationSha256: string;
  private readonly stage: MasterConversationInventory;
  private readonly runtime: RuntimeJournalInventory;
  private readonly bootstrap: StorageBootstrap;
  private readonly recoveryScheduler: FileScheduler;
  private applying = false;
  private masterTurns: MasterTurnReconciler | null = null;
  private readonly registration: Readonly<TaskStorageRegistration & { masterId: string }>;
  constructor(registration: TaskStorageRegistration & { masterId: string }, private readonly host: () => StorageConsoleState,
    schedulerParticipants: SchedulerRecoveryParticipants = {}) {
    this.registration = Object.freeze({ ...registration });
    this.stage = new MasterConversationInventory({ root: registration.root, masterId: registration.masterId,
      recoveryContext: { turnRoot: registration.turnRoot, schedulerPath: registration.schedulerPath } });
    this.runtime = new RuntimeJournalInventory(registration);
    this.recoveryScheduler = new FileScheduler(registration.schedulerPath, { ...schedulerParticipants, journal: this.runtime.schedulerJournal() });
    this.bootstrap = new StorageBootstrap(this.registration);
    this.registrationSha256 = createHash("sha256").update(JSON.stringify(this.registration)).digest("hex");
  }
  /** Before opening any default service, fence registered stage/runtime storage
   * and sidecars. No index activation or opportunistic root initialization. */
  async assertLegacyExecutionAllowed() {
    await new MasterConversationAuthority({ ...this.registration,
      scheduler: new FileScheduler(this.registration.schedulerPath) }).assertStorageCompatible();
  }
  supportsMaster(id: string): boolean { return id === this.registration.masterId; }
  /** Trusted host composition only. No HTTP/model caller selects these sources. */
  registerMasterTurnInspection(source: Omit<MasterTurnInspectionRegistration, "masterId" | "turnRoot" | "scheduler" | "withStorage">) {
    if (this.masterTurns) throw Error("Master inspection already registered");
    this.masterTurns = new MasterTurnReconciler({ ...source, masterId: this.registration.masterId,
      turnRoot: this.registration.turnRoot, scheduler: this.recoveryScheduler, withStorage: run => this.runtime.withStorage(run) });
  }
  async inspectMasterTurn(workId: string) {
    const state = this.host();
    if (!this.masterTurns || !state.maintenance || !state.executionHeld || this.applying)
      throw Error("Master inspection requires registered maintenance");
    const result = await this.masterTurns.inspect(workId);
    const after = this.host();
    if (!after.maintenance || !after.executionHeld || this.applying) throw Error("Master inspection maintenance changed");
    return result;
  }
  async pendingMasterTurns() {
    const state = this.host();
    if (!this.masterTurns || !state.maintenance || !state.executionHeld || this.applying)
      throw Error("Master inspection requires registered maintenance");
    const turns = await this.masterTurns.pending(), after = this.host();
    if (!after.maintenance || !after.executionHeld || this.applying) throw Error("Master inspection maintenance changed");
    return { turns, schedulerSettled: false, executionStarted: false, automaticResend: false };
  }
  async conversationStatus(requestId: string) {
    const authority = new MasterConversationAuthority({ ...this.registration, scheduler: this.recoveryScheduler,
      stageStorage: "indexed", runtimeStorage: "indexed" });
    const result = await authority.status(requestId);
    return { result, ownerPending: !result && await authority.pendingResidentRequest(requestId) };
  }
  /** Read the existing indexed authority while the execution service is closed.
   * Missing/unadopted storage never means that no resident exists. */
  async residentForModelSettings(cwd: string, task3Source?: FileScheduler) {
    const admitted = () => {
      const state = this.host();
      return state.maintenance && state.executionHeld && state.storageMode === "indexed" &&
        state.indexedSetupAvailable === true && !this.applying;
    };
    if (!admitted()) throw Error("Model settings require indexed setup maintenance");
    await this.requireExistingAuthority();
    const bootstrap = await this.bootstrap.status();
    if (!["ready", "existing"].includes(bootstrap.state)) throw Error("Storage preparation requires reconciliation");
    const scheduler = task3Source ? new FileScheduler(this.registration.schedulerPath,
      { task3Source, journal: this.runtime.schedulerJournal() }) : this.recoveryScheduler;
    const resident = await new MasterConversationAuthority({ ...this.registration, scheduler,
      stageStorage: "indexed", runtimeStorage: "indexed" }).resident(cwd);
    if (!admitted()) throw Error("Model settings maintenance changed");
    return resident;
  }
  /** Validate the exact registered Master before any Task state is opened.
   * Pending/unknown work stays held; startup never adopts, repairs or resends. */
  async assertIndexedExecutionAllowed(cwd: string, startup?: {
    scheduler: FileScheduler; inspect: (state: SchedulerSnapshot | null) => void;
  }) {
    if (startup && startup.scheduler.path !== this.registration.schedulerPath) throw Error("Startup scheduler registration changed");
    await this.requireExistingAuthority();
    const bootstrap = await this.bootstrap.status();
    if (!["ready", "existing"].includes(bootstrap.state)) throw Error("Storage preparation requires reconciliation");
    await new MasterConversationAuthority({ ...this.registration,
      scheduler: startup?.scheduler ?? this.recoveryScheduler,
      stageStorage: "indexed", runtimeStorage: "indexed" }).assertStartupSafe(cwd, startup?.inspect);
  }
  private async requireExistingAuthority() {
    const root = await lstat(this.registration.root), key = await lstat(join(this.registration.root, "signing-key.json"));
    if (!root.isDirectory() || root.isSymbolicLink() || !key.isFile() || key.isSymbolicLink()) throw Error("Existing storage authority required");
  }
  async status() {
    // Audit does not create a missing root, key or database. Keep failures visible
    // without exposing helper output, file contents or private signing material.
    let stage: { state: "clean" | "pending" | "held"; artifactCount: number | null } = { state: "held", artifactCount: null };
    let runtime: { state: "clean" | "pending" | "held"; artifactCount: number | null } = { state: "held", artifactCount: null };
    let exists = false;try { await this.requireExistingAuthority();exists = true; } catch {}
    if (exists) {
      try { const result = await this.stage.audit();stage = { state: result.state, artifactCount: result.artifactCount }; } catch {}
      try { const result = await this.runtime.audit();runtime = { state: result.state, artifactCount: result.artifactCount }; } catch {}
    }
    const state = this.host(), bootstrap = await this.bootstrap.status();
    return { ...state, registration: this.registration, registrationSha256: this.registrationSha256,
      stage: { ...stage, scope: "master" as const, masterId: this.registration.masterId },
      runtime: { ...runtime, scope: "root" as const }, bootstrap,
      registrationReady: ["ready", "existing"].includes(bootstrap.state) && stage.state === "clean" && runtime.state === "clean",
      applying: this.applying, canApply: state.maintenance && state.executionHeld && !this.applying };
  }
  async preview(operation: StorageOperation) {
    if (!operations.includes(operation)) throw Error("Storage preview operation invalid");
    if (operation === "authority-initialize") {
      const result = await this.bootstrap.preview();
      return { decision: { operation, decisionId: result.decisionId, proofSha256: result.proofSha256,
        registrationSha256: this.registrationSha256 }, summary: result };
    }
    await this.requireExistingAuthority();
    if (operation === "scheduler-repair") {
      const result = await this.recoveryScheduler.inspectJournalPrefix();
      return { decision: { operation, decisionId: randomUUID(), proofSha256: result.previewSha256,
        registrationSha256: this.registrationSha256 }, summary: result };
    }
    const result = operation === "stage-adopt" ? await this.stage.previewLegacyMigration() :
      operation === "runtime-adopt" ? await this.runtime.previewBaseline() : await this.stage.previewDatabaseRecovery();
    return { decision: { operation, decisionId: randomUUID(), proofSha256: result.proofSha256,
      registrationSha256: this.registrationSha256 }, summary: result };
  }
  async apply(input: StorageDecision) {
    const decision = checkedStorageDecision(input);
    const state = this.host();
    if (decision.registrationSha256 !== this.registrationSha256 || !state.maintenance || !state.executionHeld || this.applying)
      throw Error("Storage maintenance registration held");
    this.applying = true;
    try {
      const current = this.host();if (!current.maintenance || !current.executionHeld) throw Error("Storage maintenance ended");
      const proof = { decisionId: decision.decisionId, expectedProofSha256: decision.proofSha256 };
      if (decision.operation === "authority-initialize") {
        const result = await this.bootstrap.apply(proof);
        return { decision, result, executionStarted: false, activation: "held" as const };
      }
      await this.requireExistingAuthority();
      if (decision.operation === "scheduler-repair") {
        // The native helper compares a fresh source to this opaque preview before
        // semantic acknowledgement or any scheduler CREATE_NEW/append.
        await this.recoveryScheduler.repairJournalPrefix(decision.proofSha256);
        return { decision, result: { status: "saved" as const, modelTurnStarted: false as const, checksRerun: false as const },
          executionStarted: false, activation: "held" as const };
      }
      const result = decision.operation === "stage-adopt" ? await this.stage.migrateLegacy(proof) :
        decision.operation === "runtime-adopt" ? await this.runtime.adoptBaseline(proof) : await this.stage.recoverDatabase(proof);
      return { decision, result, executionStarted: false, activation: "held" as const };
    } finally { this.applying = false; }
  }
}
