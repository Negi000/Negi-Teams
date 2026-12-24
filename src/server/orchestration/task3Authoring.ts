// One normal-host participant for the independent /3 authoring transitions.
// Confirmation creates local authority only; no provider or /2 runtime is called.
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { LocalProjectConfiguration } from "./projectConfiguration.ts";
import type { Task3PlannerSourceProvenance } from "./task3PlannerSourceProvenance.ts";
import { Task3PreparationInputs, preparationParticipants, type Original, type OfficialHistory } from "./task3PreparationInputs.ts";
import { TaskExecutionAssignmentPreparation } from "./taskExecutionAssignmentPreparation.ts";
import type { Task3ExecutionHost } from "./task3ExecutionHost.ts";
import { Task3ExecutionAuthority, type Task3PlannerReadScope } from "./task3ExecutionAuthority.ts";
import { task3PreparationRequestId } from "./taskExecutionAssignmentEvidence.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import type { SourcedExecutionAssignment } from "./sourcedExecutionAssignment.ts";
import { task3PlannerMasterId } from "./task3PlannerOwners.ts";
import { projectTask3NativeTools } from "./task3NativePolicy.ts";
import { task3WorkflowOrder } from "./task3Workflow.ts";
import { Task3WorkflowJournal } from "./task3WorkflowJournal.ts";
import { decodeTask3CheckoutEvidence } from "./task3CheckoutVerification.ts";
import { task3PlanningProjectId, task3PlanningRequestId } from "../../shared/task3Planning.ts";

export type Task3AuthoringPhase = "draft" | "preparation-preview" | "prepared" | "approval-preview" | "approved" | "registered" | "attention";
export interface Task3AuthoringView {
  schema: "negi-task-authoring/3"; id: string; phase: Task3AuthoringPhase;
  title: string; project: string; objective: string;
  officialReceiptSha256?:string;
  planningReceipt?: { projectId: string; requestId: string };
  scope: { in: string[]; out: string[]; allowedPaths: string[] }; plan: string[];
  acceptance: string[]; invariants: string[]; escalation: string[]; verification: string[];
  limits: { maxAttempts: number; timeLimitMinutes: number };
  references: { id: string; kind: string; version: number }[];
  roles: { id: string; title: string; version: number; instructions: string; inputs: string[]; outputs: string[];
    access: string; model: string; provider: string; adapter: string; parameters: Record<string, string | number | boolean>;
    source: "global" | "project" | "task" }[];
  workflow: { title: string; version: number; steps: { id: string; roleId: string; dependsOn: string[]; contextFrom: string[]; effectiveTools?: string[] }[] } | null;
  policy: { filesystem: string; network: string; tools: string[]; humanReview: string; verificationRequirements: string[] } | null;
  preparationSha256?: string; approvalSha256?: string; configSha256?: string;
  registered: boolean; dispatchHeld: true; executionStarted: false; message?: string;
}
async function exists(path: string) {
  try { await lstat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
export class Task3Authoring {
  private constructor(private readonly configuration: LocalProjectConfiguration, readonly planner: Task3PlannerSourceProvenance,
    readonly inputs: Task3PreparationInputs, readonly preparation: TaskExecutionAssignmentPreparation,
    readonly authority: Task3ExecutionAuthority, private readonly assertWritable: () => void) {}
  static async open(options: { configuration: LocalProjectConfiguration; planner: Task3PlannerSourceProvenance;
    assertWritable: () => void; official?:OfficialHistory; withPlannerRead?: Task3PlannerReadScope }) {
    options.assertWritable();
    const {inputs,verifier}=preparationParticipants(options.configuration,options.planner,options.official,!!options.withPlannerRead);
    const preparation=await TaskExecutionAssignmentPreparation.open(options.configuration,verifier);
    const authority = await Task3ExecutionAuthority.open(options.configuration, preparation, "initialize", options.withPlannerRead);
    options.assertWritable(); return new Task3Authoring(options.configuration, options.planner, inputs, preparation, authority, options.assertWritable);
  }
  private async original(id: string) {
    task3PreparationRequestId(id); const original = await this.planner.recoverDraft(id);
    if (!original) throw Error("Task3 signed source unavailable"); return original;
  }
  private view(original: Original, phase: Task3AuthoringPhase,
    assignment?: SourcedExecutionAssignment, pins: Pick<Task3AuthoringView, "preparationSha256" | "approvalSha256" | "configSha256"> = {}): Task3AuthoringView {
    const data = original.receipt.data, task = readTaskPlannerProposal(JSON.parse(data.argumentsJson)).task;
    // A resident conversation can retain its original request ID across turns.
    // The signed work ID belongs to the specific planning receipt for this Task.
    const requestId = "kind" in data.planner ? data.planner.requestId : data.planner.workId.startsWith("master-") ? data.planner.workId.slice("master-".length) : "", projectId = data.projectId;
    const result: Task3AuthoringView = { schema: "negi-task-authoring/3", id: original.receipt.id, phase,
      title: task.title, project: original.project.preview.settings.title, objective: task.objective,
      ...("kind" in data.planner ? {officialReceiptSha256:data.planner.receiptSha256}:{}),
      ...(task3PlanningProjectId.test(projectId) && task3PlanningRequestId.test(requestId) && ("kind" in data.planner || data.planner.masterId === task3PlannerMasterId(projectId))
        ? { planningReceipt: { projectId, requestId } } : {}),
      scope: { in: task.inScope, out: task.outOfScope, allowedPaths: task.allowedPaths }, plan: task.implementationPlan,
      acceptance: task.acceptance, invariants: task.invariants, escalation: task.escalation,
      verification: original.project.preview.settings.verification.map(command => command.requirement),
      limits: { maxAttempts: task.maxAttempts, timeLimitMinutes: task.timeLimitMinutes },
      references: task.references.map(reference => ({ id: reference.id, version: reference.version,
        kind: original.project.preview.sources.find(source => source.id === reference.id)?.kind ?? "Spec" })),
      roles: assignment?.roles.map(({ definition, binding }) => ({ id: definition.id, title: definition.title, version: definition.version,
        instructions: definition.instructions, inputs: definition.inputs, outputs: definition.outputs, access: definition.access,
        model: binding.profile.model, provider: binding.profile.providerId, adapter: binding.profile.adapterId + " / " + binding.profile.adapterVersion,
        parameters: binding.profile.parameters, source: binding.scope.kind })) ?? [],
      workflow: assignment ? { title: assignment.workflow.title, version: assignment.workflow.version,
        steps: task3WorkflowOrder({ assignment }).map(step => {
          const role = assignment.roles.find(({ definition }) => definition.id === step.role.id);
          const tools = role && projectTask3NativeTools(assignment, role);
          return { id: step.id, roleId: step.role.id, dependsOn: step.dependsOn, contextFrom: step.contextFrom,
            ...(tools && { effectiveTools: tools }) };
        }) } : null,
      policy: assignment ? { filesystem: assignment.policy.filesystem, network: assignment.policy.network, tools: assignment.policy.tools,
        humanReview: assignment.policy.humanReview, verificationRequirements: assignment.policy.verificationRequirements } : null,
      ...pins, registered: phase === "registered", dispatchHeld: true, executionStarted: false };
    return structuredClone(result);
  }
  private async partial() {
    for (const root of [this.preparation.root, this.preparation.inputRoot, this.authority.root]) {
      if (await exists(join(root, "writer.lock"))) return true;
    }
    for (const root of [this.preparation.root, join(this.authority.root, "approved"), join(this.authority.root, "registered")]) {
      if ((await readdir(root)).some(name => name.endsWith(".pending.json"))) return true;
    }
    return false;
  }
  private savedView({ saved, planner }: Awaited<ReturnType<Task3ExecutionAuthority["readAuthoringStatus"]>>) {
    return this.view(planner, saved.registered ? "registered" : "approved", saved.config.assignment,
      { preparationSha256: saved.subject.preparation.hash, approvalSha256: saved.hash, configSha256: saved.config.configSha256 });
  }

  /** Surface the recorded outcome while the separate scheduler audit is running. */
  async projectRecord(projectId: string, requestId: string) {
    const id = await this.planner.registeredTaskCandidate(projectId, requestId);
    if (!id || await this.partial() || !await exists(join(this.authority.root, "registered", id + ".json"))) return null;
    const registration = await this.authority.readAuthoringStatus(id, true);
    const contract = this.savedView(registration);
    if (!contract.registered || contract.id !== id || contract.planningReceipt?.projectId !== projectId ||
        contract.planningReceipt.requestId !== requestId) return null;
    const { config } = registration.saved;
    const verification = await Task3WorkflowJournal.readExisting(join(this.authority.root, "runs", id, "workflow"), config, async journal => {
      const evidence = await journal?.readCheckoutEvidence(config.configSha256);
      if (evidence?.phase !== "recorded") return null;
      const { verification } = decodeTask3CheckoutEvidence(config, evidence.resultBytes, evidence.verificationBytes, evidence.intent.deltaSha256);
      const checks: unknown = verification.checks;
      if (!Array.isArray(checks) || !checks.length || !checks.every(check => typeof check?.passed === "boolean")) return null;
      return { at: evidence.verifiedAt, passed: checks.filter(check => check.passed).length, total: checks.length };
    }).catch(() => null);
    return await this.partial() ? null : { projectId, requestId, id, title: contract.title, verification };
  }

  /** Reuse the authenticated registration already read by the execution host. */
  async detail(id: string, readExecution: Task3ExecutionHost["status"]) {
    task3PreparationRequestId(id);
    if (await this.partial() || !await exists(join(this.authority.root, "registered", id + ".json"))) {
      return { contract: await this.status(id), execution: null };
    }
    const verified: { contract?: Task3AuthoringView } = {};
    const execution = await readExecution(id, (saved, planner) => {
      verified.contract = this.savedView({ saved, planner });
    }).catch(() => null);
    if (await this.partial()) return { contract: await this.status(id), execution: null };
    const contract = (execution && verified.contract) || await this.status(id);
    const matches = contract.phase === "registered" && contract.id === id && execution?.id === id &&
      execution.configSha256 === contract.configSha256;
    return { contract, execution: matches ? execution : null };
  }

  /** Historical status is read-only, even after acknowledgement loss. It never
   * stages, signs, registers, repairs or admits a provider. */
  async status(id: string): Promise<Task3AuthoringView> {
    task3PreparationRequestId(id);
    const attention = async () => ({ ...this.view(await this.original(id), "attention"),
      message: "保存処理の照合が必要です。元の記録を保持し、同じ操作を再送せずに保存状態を確認してください。" });
    if (await this.partial()) return attention();
    const registered = await exists(join(this.authority.root, "registered", id + ".json"));
    if (registered || await exists(join(this.authority.root, "approved", id + ".json"))) {
      const source = await this.authority.readAuthoringStatus(id, registered);
      if (await this.partial()) return attention();
      return this.savedView(source);
    }
    if (await exists(join(this.preparation.root, id + ".json"))) {
      const { prepared, planner } = await this.preparation.readHistoricalApprovalSource(id);
      if (planner?.receipt.id !== id) throw Error("Task3 signed source unavailable");
      if (await this.partial()) return attention();
      return this.view(planner, "prepared", prepared.assignment, { preparationSha256: prepared.hash });
    }
    const original = await this.original(id);
    return await this.partial() ? attention() : this.view(original, "draft");
  }
  private async request(id: string) {
    task3PreparationRequestId(id);
    const reference = await this.planner.findDraftReference(id);
    if (!reference) throw Error("Task3 signed source unavailable");
    const current = await this.configuration.current();
    if (!current) throw Error("Task3 project configuration unavailable");
    // Staging authenticates the complete original before writing its inputs.
    return this.inputs.stage(reference, current.hash);
  }
  async previewPreparation(id: string) {
    this.assertWritable(); const request = await this.request(id), preview = await this.preparation.preview(request);
    this.assertWritable(); return this.view(await this.original(id), "preparation-preview", preview.assignment, { preparationSha256: preview.hash });
  }
  async confirmPreparation(id: string, expectedHash: string) {
    this.assertWritable(); const request = await this.request(id), confirmed = await this.preparation.confirm(request, expectedHash);
    this.assertWritable(); return this.view(await this.original(id), "prepared", confirmed.preview.assignment, { preparationSha256: confirmed.preview.hash });
  }
  // Official approvals require the local development screen's receipt pins
  // and availability checks. Reject this route before any publication.
  private async requireResidentPreparation(id:string) {
    if ("kind" in (await this.preparation.read(id)).preview.assignment.planner)
      throw Error("Official plan requires its registered approval route");
  }
  async previewApproval(id: string) {
    this.assertWritable(); await this.requireResidentPreparation(id); const preview = await this.authority.preview(id); this.assertWritable();
    return this.view(await this.original(id), "approval-preview", preview.subject.config.assignment,
      { preparationSha256: preview.subject.preparation.hash, approvalSha256: preview.hash });
  }
  async confirm(id: string, expectedHash: string) {
    this.assertWritable(); await this.requireResidentPreparation(id); const approved = await this.authority.confirm(id, expectedHash); this.assertWritable();
    return this.view(await this.original(id), "approved", approved.config.assignment,
      { preparationSha256: approved.subject.preparation.hash, approvalSha256: approved.hash, configSha256: approved.config.configSha256 });
  }
  async register(id: string, expectedHash: string) {
    this.assertWritable(); await this.requireResidentPreparation(id); const registered = await this.authority.register(id, expectedHash); this.assertWritable();
    return this.view(await this.original(id), "registered", registered.config.assignment,
      { preparationSha256: registered.subject.preparation.hash, approvalSha256: registered.hash, configSha256: registered.config.configSha256 });
  }
}
