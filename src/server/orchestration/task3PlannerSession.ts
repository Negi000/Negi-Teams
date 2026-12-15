import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { MasterBrain, MasterEvent } from "../master/brain.ts";
import { CodexAppServerBrain } from "../master/codexAppServerBrain.ts";
import type { MasterConversationAuthority } from "./masterConversations.ts";
import { MasterInputNotSentError, type MasterTurnAdmission } from "./masterTurnAdmission.ts";
import type { LocalProjectConfiguration } from "./projectConfiguration.ts";
import type { HumanReviewProofStore } from "./humanReviewProof.ts";
import type { RegisteredTaskTools } from "./taskDispatchTools.ts";
import { sameTask3PlannerProject, Task3PlannerGeneration } from "./task3PlannerGeneration.ts";
import { registerTask3PlannerOwner, task3PlannerMasterId } from "./task3PlannerOwners.ts";
import { Task3PlannerSourceProvenance, type Task3PlannerChoice } from "./task3PlannerSourceProvenance.ts";
import { task3PlannerInput, task3PlannerInputPrefix } from "./task3PlannerSourceEvidence.ts";
import { createTypedExecutionProfile } from "./providerExecutionContract.ts";
import { residentTask3PlanningCatalog } from "./codexExecutionCatalog.ts";
import { resolveExecutionSettings } from "./executionSettings.ts";

type Pin = ReturnType<Task3PlannerGeneration["pin"]>;
export interface Task3PlannerAdapterContext {
  pin: Pin; masterId: string; conversations: MasterConversationAuthority;
  admission: MasterTurnAdmission; planner: Task3PlannerSourceProvenance;
  withModelGeneration: NonNullable<ConstructorParameters<typeof CodexAppServerBrain>[0]["withModelGeneration"]>;
  withSource: <T>(operation: () => Promise<T>) => Promise<T>;
}
type Completion = { state: "completed" | "failed" | "interrupted" | "needs-reconciliation"; executionStarted: false };
type Active = { requestId: string; input: string; resolve(value: Completion): void; completion: Promise<Completion> };
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Task3 planner session: " + message); }

/** Production codec. Only the code-owned native launcher can satisfy the tool hold. */
export function createCodexTask3PlannerAdapter(context: Task3PlannerAdapterContext, options: {
  executable: string; args?: readonly string[]; turnTimeoutMs: number;
  launch: NonNullable<ConstructorParameters<typeof CodexAppServerBrain>[0]["launch"]>;
  accountReference: (opaqueAccountId: string) => Promise<string>; taskTools: RegisteredTaskTools;
}) {
  const profile = context.pin.binding.profile;
  check(profile.adapterId === "codex-app-server" && profile.adapterVersion === "negi-codex-adapter.1" && profile.providerId === "openai" &&
    Object.keys(profile.parameters).join() === "effort" && typeof profile.parameters.effort === "string", "installed planner codec unsupported");
  const names = new Set(["negi_list_projects", "negi_read_project", "negi_propose_task"]);
  const definitions = options.taskTools.definitions.filter(row => names.has(row.name));
  check(definitions.length === 3 && new Set(definitions.map(row => row.name)).size === 3, "registered planning tools required");
  const tools: RegisteredTaskTools = { definitions: structuredClone(definitions),
    limits: Object.fromEntries(Object.entries(options.taskTools.limits ?? {}).filter(([name]) => names.has(name))),
    invoke: call => {
      if (!["negi_list_projects", "negi_read_project"].includes(call.tool)) throw Error("Planner tool cannot dispatch or fall back to legacy authoring");
      return options.taskTools.invoke(call);
    } };
  let observed: ReturnType<typeof residentTask3PlanningCatalog> = null;
  return new CodexAppServerBrain({ executable: options.executable, args: [...(options.args ?? [])], launch: options.launch, effort: profile.parameters.effort,
    turnTimeoutMs: options.turnTimeoutMs, subscriptionOnly: true, toolPolicy: "registered-tools-only", accountReference: options.accountReference,
    taskTools: tools, conversations: context.conversations, admission: context.admission, masterId: context.masterId,
    plannerProvenance: context.planner, withModelGeneration: context.withModelGeneration,
    onCatalogObservation: (_models, accountRef, execution) => {
      observed = accountRef && execution ? residentTask3PlanningCatalog(execution.models, accountRef, new Date().toISOString()) : null;
    },
    admitModelCatalog: (_models, accountRef) => {
      check(observed && accountRef === profile.accountRef && observed.accountRef === profile.accountRef, "selected planner account/catalog unavailable");
      createTypedExecutionProfile({ id: profile.id, version: profile.version, adapterId: profile.adapterId, adapterVersion: profile.adapterVersion,
        providerId: profile.providerId, accountRef: profile.accountRef, model: profile.model, parameters: profile.parameters,
        requiredInputModalities: profile.requiredInputModalities, requiredCapabilities: profile.requiredCapabilities }, observed);
    } });
}

/** One selected project/source, one registered conversation identity and one
 * owned adapter. A different profile/source requires explicit later handoff. */
export class Task3PlannerSession {
  private state: "new" | "starting" | "ready" | "running" | "held" | "stopping" | "stopped" = "new";
  private brain: MasterBrain | null = null;
  private pump: Promise<void> | null = null;
  private active: Active | null = null;
  private sessionObserved = false;
  private confirmSession: ((matched: boolean) => void) | null = null;
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<void> | null = null;
  private readonly pin: Pin;
  readonly masterId: string;
  private constructor(private readonly generation: Task3PlannerGeneration, private readonly options: {
    configuration: LocalProjectConfiguration; choice: Task3PlannerChoice; residentChoice?: Task3PlannerChoice; proofs: HumanReviewProofStore;
    root: string; turnRoot: string; originalMasterId: string;
    conversations: (masterId: string) => MasterConversationAuthority;
    createAdapter: (context: Task3PlannerAdapterContext) => MasterBrain;
    assertWritable: () => void; onEvent?: (event: MasterEvent) => void;
  }) {
    this.pin = generation.pin(); this.masterId = task3PlannerMasterId(this.pin.choice.projectId);
  }
  static async open(options: Task3PlannerSession["options"]) {
    options.assertWritable(); const choice = structuredClone(options.choice);
    const generation = await Task3PlannerGeneration.capture(options.configuration, choice);
    options.assertWritable(); return new Task3PlannerSession(generation, Object.freeze({ ...options, choice,
      residentChoice: options.residentChoice && structuredClone(options.residentChoice) }));
  }
  status() { return { state: this.state, projectId: this.pin.choice.projectId, masterId: this.masterId,
    source: structuredClone(this.pin.saved.source), profileHash: this.pin.binding.profile.hash, executionStarted: false as const }; }
  private complete(state: Completion["state"]) { const active = this.active; this.active = null; active?.resolve({ state, executionStarted: false }); }
  private async events(brain: MasterBrain) {
    try {
      for await (const event of brain.events()) {
        if (event.kind === "session") {
          if (event.model !== this.pin.binding.profile.model || this.sessionObserved) { this.confirmSession?.(false); this.state = "held"; this.complete("needs-reconciliation"); void this.stop().catch(() => {}); }
          else { this.sessionObserved = true; this.confirmSession?.(true); }
        }
        if (event.kind === "turnEnd" && this.active) {
          this.complete(event.aborted ? "interrupted" : event.ok ? "completed" : "failed");
          if (this.state === "running") this.state = "ready";
        }
        if (event.kind === "notice" && event.level === "error" && this.state !== "stopping" && this.state !== "stopped") { this.confirmSession?.(false); this.state = "held"; this.complete("needs-reconciliation"); }
        if (event.kind === "exit" && this.state !== "stopping" && this.state !== "stopped") { this.confirmSession?.(false); this.state = "held"; this.complete("needs-reconciliation"); }
        try { this.options.onEvent?.(structuredClone(event)); } catch { /* display observer cannot change authority */ }
      }
      this.confirmSession?.(false);
      if (this.state !== "stopping" && this.state !== "stopped") { this.state = "held"; this.complete("needs-reconciliation"); }
    } catch { this.confirmSession?.(false); this.state = "held"; this.complete("needs-reconciliation"); }
  }
  start(): Promise<void> {
    check(this.state === "new", "startup already attempted"); this.options.assertWritable(); this.state = "starting";
    this.startPromise = this.startOwned(); return this.startPromise;
  }
  private async residentPrompt() {
    const { choice, current, saved, binding, project } = this.pin;
    const origin = this.options.residentChoice;
    let promptVersion = current, promptSource = saved;
    if (origin && !isDeepStrictEqual(origin, choice)) {
      // Resume the original resident with its original prompt bytes. The
      // current signed selection still supplies the per-turn input in send().
      check(origin.projectId === choice.projectId, "resident project differs");
      const original = (await this.options.configuration.history()).find(row => row.hash === origin.configurationHash);
      check(original, "resident configuration unavailable");
      const { revision, saved: historical } = await this.options.configuration.readHistoricalExecutionSources(original, origin.source);
      const previousProject = revision?.projects.find(row => row.id === project.id);
      check(revision && historical && previousProject && sameTask3PlannerProject(previousProject,project),
        "resident project registration differs");
      const before = resolveExecutionSettings(historical.settings, choice.projectId), after = resolveExecutionSettings(saved.settings, choice.projectId);
      const previousBinding = [...before.sources.project, ...before.sources.global].find(row => row.role.id === before.planner.id);
      check(previousBinding?.role.hash === binding.role.hash && previousBinding.profile.hash === binding.profile.hash &&
        before.workflow.hash === after.workflow.hash && before.policy.hash === after.policy.hash, "resident planner or instructions differ");
      promptVersion = revision;
      promptSource = historical;
    }
    const generation = { schema: "negi-task3-planner-generation/1", configuration: { version: promptVersion.version, hash: promptVersion.hash },
      projectId: choice.projectId, profileHash: binding.profile.hash };
    return JSON.stringify(generation) + "\n" + task3PlannerInputPrefix(promptSource, choice.projectId);
  }
  private async startOwned() {
    try {
      await this.generation.run(async () => {
        check(this.state === "starting", "startup interrupted before admission");
        this.options.assertWritable();
        await registerTask3PlannerOwner({ root: this.options.root, originalMasterId: this.options.originalMasterId, projectId: this.pin.choice.projectId });
        check(this.state === "starting", "startup interrupted before adapter creation");
        this.options.assertWritable();
        const conversations = this.options.conversations(this.masterId);
        const admission: MasterTurnAdmission = {
          reserve: request => this.generation.admit(this.pin.choice, async () => {
            this.options.assertWritable();
            const active = this.active; check(active && request.text === active.input, "original active input required");
            try { await lstat(join(this.options.turnRoot, "master-" + active.requestId)); }
            catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") {
              this.options.assertWritable(); return conversations.admitTurn({ ...request, requestId: active.requestId }, { resident: true });
            } throw error; }
            this.state = "held"; throw new MasterInputNotSentError("この計画依頼は送信済みか結果の照合が必要です。同じ依頼は再送していません。");
          }),
          assertIdle: cwd => conversations.assertStartupSafe(cwd), assertStorageCompatible: () => conversations.assertStorageCompatible(),
          withStorage: run => conversations.withStorage(run),
        };
        const planner = new Task3PlannerSourceProvenance({ configuration: this.options.configuration, proofs: this.options.proofs,
          conversations, turnRoot: this.options.turnRoot, masterId: this.masterId, choice: async () => structuredClone(this.pin.choice), reviewAvailable: true,
          withSavedSettings: (input, operation) => this.generation.admit(input, async (saved, current) => {
            this.options.assertWritable(); const result = await operation(saved, current); this.options.assertWritable(); return result;
          }) });
        const brain = this.options.createAdapter({ pin: this.generation.pin(), masterId: this.masterId, conversations, admission, planner,
          withModelGeneration: async operation => {
            this.options.assertWritable(); return this.generation.run(async scope => {
              this.options.assertWritable(); const result = await operation(scope); this.options.assertWritable(); return result;
            });
          },
          withSource: operation => this.generation.admit(this.pin.choice, async () => {
            this.options.assertWritable(); const result = await operation(); this.options.assertWritable(); return result;
          }) });
        const firstSession = new Promise<boolean>(resolve => { this.confirmSession = resolve; });
        this.brain = brain; this.pump = this.events(brain);
        const systemPrompt = await this.residentPrompt();
        this.options.assertWritable();
        await brain.start({ cwd: this.pin.project.preview.settings.repository, model: this.pin.binding.profile.model, permissionMode: "plan",
          systemPrompt,
          controlMcp: null, mcpConfigPath: null, resumeSessionId: null, extraArgs: [] });
        check(await firstSession && this.state === "starting" && this.sessionObserved, "matching planner session was not observed"); this.options.assertWritable();
      });
      check(this.state === "starting", "startup interrupted"); this.state = "ready";
    } catch (error) {
      this.confirmSession?.(false); this.state = "held"; await this.brain?.stop(); await this.pump; throw error;
    }
  }
  supportsImages() { return this.state === "ready" && this.brain?.capabilities.images === true; }
  async send(requestId: string, text: string, separatePlanningFromExecution = true, image?: Buffer) {
    check(this.state === "ready" && this.brain && !this.active, "planner is not ready");
    this.options.assertWritable();
    check(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId), "request identity invalid");
    const input = task3PlannerInput(this.pin.saved, this.pin.choice.projectId, text, separatePlanningFromExecution);
    let resolve!: Active["resolve"]; const completion = new Promise<Completion>(accept => { resolve = accept; });
    const active: Active = { requestId, input, resolve, completion }; this.active = active; this.state = "running";
    try {
      const ack = await this.brain.send({ text: input, ...(image ? { images: [{ mediaType: "image/png", base64: image.toString("base64") }] } : {}) });
      check(ack.acked, "input acknowledgement unavailable"); return { acked: true as const, completion };
    }
    catch (error) {
      if (this.active === active) this.complete("needs-reconciliation");
      this.state = "held"; await this.brain.stop();
      throw error;
    }
  }
  stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    const held = this.state === "held"; this.state = "stopping"; this.confirmSession?.(false);
    // Interrupt an already-created adapter now, then await the complete startup
    // (including registration and native source release) before acknowledging
    // stop. Startup catches never call stop(), avoiding a promise cycle.
    const stopping = this.brain?.stop();
    this.stopPromise = (async () => {
      try { await stopping; await this.startPromise?.catch(() => {}); await this.brain?.stop(); await this.pump;
        if (this.active) this.complete("needs-reconciliation"); this.generation.assertReleased();
        this.state = held || this.state === "held" ? "held" : "stopped"; }
      catch (error) { this.state = "held"; throw error; }
    })(); return this.stopPromise;
  }
}
