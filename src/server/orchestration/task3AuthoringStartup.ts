import { lstat, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { withTask3StartupStores } from "./task3StoreOpening.ts";
import type { LocalProjectConfiguration } from "./projectConfiguration.ts";
import { MasterConversationAuthority } from "./masterConversations.ts";
import type { PlannerProvenanceParticipant } from "../master/codexAppServerBrain.ts";
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import { Task3PlannerSourceProvenance } from "./task3PlannerSourceProvenance.ts";
import { Task3Authoring } from "./task3Authoring.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import { assertTaskPlannerTurnPaths } from "./taskPlannerEvidence.ts";
import { Task3PlannerSession, type Task3PlannerAdapterContext } from "./task3PlannerSession.ts";
import type { MasterBrain, MasterEvent } from "../master/brain.ts";
import type { Task3PlannerChoice } from "./task3PlannerSourceProvenance.ts";
import { Task3PlanningService } from "./task3PlanningService.ts";
import { preparationParticipants, type OfficialHistory } from "./task3PreparationInputs.ts";
import { TaskExecutionAssignmentPreparation } from "./taskExecutionAssignmentPreparation.ts";
import { Task3ExecutionAuthority } from "./task3ExecutionAuthority.ts";
import { Task3StepScheduler } from "./task3StepScheduling.ts";
import { FileScheduler } from "./scheduler.ts";
import type { TaskStorageRegistration } from "./taskService.ts";
import type { CodexSubscriptionConnection, ManagedSubscriptionTaskAccount } from "./codexSubscription.ts";
import type { Task3PlanningHostHold } from "../../shared/task3Planning.ts";
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
class PlanningHostClosedError extends Error { constructor() { super("Task3 planning host closed"); } }
class PlanningHostUnavailableError extends Error { constructor() { super("Task3 planning host temporarily unavailable"); } }
async function directory(path: string) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || normalized(await realpath(path)) !== normalized(path)) throw Error("Task3 authoring directory alias");
}
/** Existing history joins the same indexed scheduler before storage admission.
 * A fresh setup has no Task3 binding and does not need proof initialization. */
export async function existingTask3SchedulerHistory(configuration: LocalProjectConfiguration,
  registration: TaskStorageRegistration,official?:OfficialHistory): Promise<{ task3Source: FileScheduler; task3Authority: Task3ExecutionAuthority | null }> {
  const authoringRoot = join(configuration.setup.root, "authoring"), executionRoot = join(authoringRoot, "task3-execution");
  const exists = async (name: string) => {
    try { await lstat(join(executionRoot, name)); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
  };
  const [intent, origin] = await Promise.all([exists("shared-scheduler-intent.json"), exists("shared-scheduler-origin.json")]);
  const scheduler = new FileScheduler(registration.schedulerPath);
  if (!intent && !origin) return { task3Source: scheduler, task3Authority: null };
  if (!intent || !origin) throw Error("Task3 shared scheduler binding requires reconciliation");

  const proofRoot = join(authoringRoot, "task3-planner-proofs");
  for (const path of [configuration.setup.root, authoringRoot, proofRoot]) await directory(path);
  const proofs = await HumanReviewProofStore.openExisting(proofRoot);
  const projectConversations = (masterId: string) => new MasterConversationAuthority({
    root: registration.root, turnRoot: registration.turnRoot, masterId, scheduler,
    stageStorage: "indexed", runtimeStorage: "indexed",
  });
  const masterId = "negi-master";
  const conversations = projectConversations(masterId);
  const planner = new Task3PlannerSourceProvenance({
    configuration, proofs, masterId, conversations, projectConversations,
    turnRoot: registration.turnRoot, choice: async () => { throw Error("Task3 history cannot issue planner choices"); },
  });
  const {verifier}=preparationParticipants(configuration,planner,official,true);
  const preparation=await TaskExecutionAssignmentPreparation.open(configuration,verifier,"existing");
  const authority = await Task3ExecutionAuthority.open(configuration, preparation, "existing",
    (read, reuseHelper) => conversations.withStorage(read, reuseHelper));
  new Task3StepScheduler(authority, scheduler);
  return { task3Source: scheduler, task3Authority: authority };
}
async function openPlannerProofs(setupRoot: string) {
  const root = join(setupRoot, "authoring", "task3-planner-proofs");
  await directory(setupRoot); await directory(dirname(root));
  let prior = true;
  try { await lstat(root); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") prior = false; else throw error; }
  if (prior) { await directory(root); return HumanReviewProofStore.openExisting(root); }
  const created = await HumanReviewProofStore.open(root); await directory(root); return created;
}

type StartupOptions = { configuration: LocalProjectConfiguration;
  conversations: MasterConversationAuthority; turnRoot: string; masterId: string;
  legacyPlanner: PlannerProvenanceParticipant; assertWritable: () => void;
  official?:OfficialHistory; plannerReadsShareStorage?: true;
  planning?: { root: string; conversations: (masterId: string) => MasterConversationAuthority;
    createAdapter: (context: Task3PlannerAdapterContext, account?: ManagedSubscriptionTaskAccount) => MasterBrain;
    hostHold?: () => Task3PlanningHostHold | null; subscription?: Pick<CodexSubscriptionConnection, "status" | "withSelectedAccount"> &
      Partial<Pick<CodexSubscriptionConnection, "taskPlanningCatalog">> } };

/** Called only after the normal saved-setup/storage startup admission. No
 * maintenance reader should invoke this writer initialization. */
export async function openTask3AuthoringStartup(options: StartupOptions) {
  options.assertWritable();
  return withTask3StartupStores(options.configuration, () => openStores(options));
}

async function openStores(options: StartupOptions) {
  options.assertWritable();
  let closed = false;
  const sessions = new Set<Task3PlannerSession>();
  const opening = new Set<Promise<Task3PlannerSession>>();
  const creationFailures: unknown[] = [];
  let closing: Promise<void> | null = null;
  const assertWritable = () => { if (closed) throw new PlanningHostClosedError(); options.assertWritable(); };
  const assertPlanningWritable = () => {
    assertWritable();
    if (options.planning?.hostHold?.()) throw new PlanningHostUnavailableError();
  };
  const proofs = await openPlannerProofs(options.configuration.setup.root);
  const makePlanner = (choice: ConstructorParameters<typeof Task3PlannerSourceProvenance>[0]["choice"]) => new Task3PlannerSourceProvenance({
    configuration: options.configuration, conversations: options.conversations, turnRoot: options.turnRoot, masterId: options.masterId,
    proofs, choice, reviewAvailable: true, projectConversations: options.planning?.conversations });
  const planner = makePlanner(async () => { throw Error("Task3 source selection requires its original fixed turn input"); });
  const authoring = await Task3Authoring.open({ configuration: options.configuration, planner, assertWritable, official:options.official,
    ...(options.plannerReadsShareStorage ? { withPlannerRead: (read, reuseHelper) => options.conversations.withStorage(read, reuseHelper) } : {}) });
  const router: PlannerProvenanceParticipant = {
    async record(call, authority, context, accountReference) {
      // The original Master remains a legacy Task2 issuer. New Task3 planning
      // must use its one stable project owner; a second issuer would evade a
      // project owner's unresolved turn. Historical signed readers stay open.
      assertTaskPlannerTurnPaths({ masterId: context.masterId, workId: context.workId,
        requestRef: context.requestRef, providerRef: context.providerRef }, options.turnRoot, options.masterId);
      const request = JSON.parse((await readTaskArtifactRef(options.turnRoot, context.requestRef)).toString("utf8"));
      if (typeof request.text !== "string") throw Error("Planner fixed request text unavailable");
      const first = request.text.split("\n\n", 1)[0]!;
      let header: Record<string, unknown> | null = null;
      try { const parsed = JSON.parse(first); if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) header = parsed; }
      catch { if (first.includes("negi-task3-planner-input/")) throw Error("Task3 fixed planner input malformed"); }
      if (typeof header?.schema === "string" && header.schema.startsWith("negi-task3-planner-input/")) {
        throw Error("Task3 fixed planner input requires the dedicated project planning session");
      }
      // This namespace is reserved for typed Task3 input. A prelude, quoted
      // header or malformed later block must not downgrade it to legacy Task2.
      // Only the leading fixed header above can select its original producer.
      if (request.text.includes("negi-task3-planner-input/")) throw Error("Task3 fixed planner input must be the leading header");
      return options.legacyPlanner.record(call, authority, context, accountReference);
    },
    savedDraftView(reference) {
      return reference.startsWith("task3-planner:") ? planner.savedDraftView(reference) : options.legacyPlanner.savedDraftView(reference);
    },
  };
  const createPlanningSession = (choice: Task3PlannerChoice, onEvent?: (event: MasterEvent) => void, account?: ManagedSubscriptionTaskAccount,
    residentChoice?: Task3PlannerChoice) => {
    const pending = (async () => {
    assertPlanningWritable();
    if (!options.planning) throw Error("Task3 project planning runtime is not registered");
    const session = await Task3PlannerSession.open({ configuration: options.configuration, choice, residentChoice, proofs, root: options.planning.root,
      turnRoot: options.turnRoot, originalMasterId: options.masterId, conversations: options.planning.conversations,
      createAdapter: context => options.planning!.createAdapter(context, account), assertWritable: assertPlanningWritable, onEvent });
    // open() rechecks the closed guard after its asynchronous source capture.
    // Register synchronously after it returns, before any caller can start it.
    assertPlanningWritable(); sessions.add(session); return session;
    })();
    opening.add(pending);
    void pending.then(() => opening.delete(pending), error => {
      if (!(error instanceof PlanningHostClosedError) && !(error instanceof PlanningHostUnavailableError)) creationFailures.push(error);
      opening.delete(pending);
    }); return pending;
  };
  const planningService = options.planning ? await Task3PlanningService.open({ configuration: options.configuration, planner,
    conversations: options.planning.conversations, createSession: (choice, account, residentChoice) => createPlanningSession(choice, undefined, account, residentChoice),
    subscription: options.planning.subscription, releaseSession: session => { sessions.delete(session); },
    hostHold: () => closed ? "host-held" : options.planning?.hostHold?.() ?? null }) : null;
  const close = () => {
    if (closing) return closing;
    closed = true;
    closing = (async () => {
    await planningService?.seal();
    // Capture can itself own a native settings lease before a Session exists.
    // Its closing guard rejects publication; still await the original capture.
    while (opening.size) await Promise.allSettled([...opening]);
    const results = await Promise.allSettled([...sessions].map(session => session.stop()));
    const drained = await Promise.allSettled([planningService?.drain()]);
    const failure = results.find(result => result.status === "rejected"); if (failure?.status === "rejected") throw failure.reason;
    if (drained[0]?.status === "rejected") throw drained[0].reason;
    if (creationFailures.length) throw creationFailures[0];
    })(); return closing;
  };
  return { authoring, planner, router, createPlanningSession, planningService, close };
}
