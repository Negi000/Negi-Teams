import { dirname, isAbsolute, join, resolve } from "node:path";
import { readArchivedRuntimeScheduler } from "./archivedRuntimeScheduler.ts";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { matchesTask3RecordedWork, isTask3ScheduledWork, task3ScheduledWork, task3SharedSchedulerIntent, task3SharedWorkAnchor } from "./task3SchedulerWork.ts";
import { task3WorkflowOrder, workflowCheck as check } from "./task3Workflow.ts";
import type { ArchivedTask3WorkflowTerminal } from "./task3WorkflowJournal.ts";
import type { TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";

type SlotState = "released" | "retained" | "queued" | "not_acquired" | "unconfirmed";
const identity = (value: unknown): value is string =>
  typeof value === "string" && /^(?:0|[1-9][0-9]{0,19})$/.test(value) && BigInt(value) <= 18_446_744_073_709_551_615n;

export async function readArchivedTask3Scheduler(snapshot: ReadOnlyArchive, setup: string, run: string,
  config: TypedTaskExecutionConfig, terminals: readonly ArchivedTask3WorkflowTerminal[],
  workflow: { claimedSteps: readonly string[]; held: boolean }) {
  const schedulerPath = join(setup, "scheduler.jsonl"), root = dirname(dirname(run));
  const runtime = await readArchivedRuntimeScheduler(snapshot, schedulerPath);
  const work = task3WorkflowOrder(config).map(step => task3ScheduledWork(config, step.id));
  const expected = new Map(work.map(row => [row.id, row]));
  const matches = runtime.schedulerState?.entries.filter(({ work: row }) =>
    expected.has(row.id) || isTask3ScheduledWork(row) && (row.requestId === config.approvedPlan.requestId || row.configSha256 === config.configSha256)) ?? [];
  for (const entry of matches) {
    const original = expected.get(entry.work.id);
    check(original && isTask3ScheduledWork(entry.work) && matchesTask3RecordedWork(original, entry.work), "archived Task3 shared work differs");
    expected.set(original.id, entry.work);
    check(entry.claimKey === null || entry.claimKey === "task3-claim-" + entry.work.id, "archived Task3 shared claim differs");
  }
  const entries = new Map(matches.map(entry => [entry.work.id, entry]));
  const completed = new Map(terminals.map(row => [row.stepId, row]));
  const releases = new Set<string>();
  const holds = new Set<string>();
  if (runtime.status !== "authenticated_runtime_scheduler") holds.add(runtime.status);
  if (matches.length) check(runtime.schedulerState?.budgetUsd === 0 && runtime.schedulerState.roleLimits,
    "archived Task3 shared subscription capacity differs");
  for (const event of runtime.events) {
    if (!("schema" in event) || event.schema !== "negi-scheduler-event/3") continue;
    const { action } = event, row = expected.get(action.type === "submit" ? action.work.id : "workId" in action ? action.workId : "");
    if (!row) continue;
    if (action.type === "submit") {
      check(work[releases.size]?.id === row.id, "archived Task3 shared step dispatched out of order");
    } else if (action.type === "settle" || action.type === "reconcile") {
      check(event.key === (action.type === "settle" ? "task3-finish-" : "task3-recover-") + row.id &&
        action.actualCostUsd === null, "archived Task3 shared settlement differs");
      const terminal = completed.get(row.stepId);
      if (!terminal) holds.add("workflow_terminal_unavailable");
      else check(action.evidenceRef === terminal.outputRef && action.outcome === (terminal.status === "completed" ? "verified" : "failed") &&
        (!terminal.historicalStop || action.type === "reconcile") && (action.type !== "reconcile" || terminal.recovered), "archived Task3 shared settlement differs from workflow evidence");
      if (action.outcome === "verified") releases.add(row.id);
    }
  }

  const anchors = new Map([...expected.values()].map(row => ["scheduler3-work-" + row.id.slice("task3-".length) + ".json", row]));
  const names = (await snapshot.names(run)).filter(name => name.startsWith("scheduler3-work-"));
  check(names.every(name => anchors.has(name)), "foreign archived Task3 shared work anchor");
  const intentPath = join(root, "shared-scheduler-intent.json"), originPath = join(root, "shared-scheduler-origin.json");
  const haveIntent = await snapshot.stat(intentPath), haveOrigin = await snapshot.stat(originPath);
  if (!names.length && !matches.length && !workflow.claimedSteps.length && !workflow.held && holds.size === 0)
    return { status: "no_shared_slot_record" as const, steps: [] };
  const anchored = new Set<string>();
  if (!haveIntent || !haveOrigin) holds.add("shared_scheduler_binding_missing");
  if (haveIntent) {
    const bytes = await snapshot.readFile(intentPath, 4096), binding = JSON.parse(bytes.toString("utf8"));
    check(binding && typeof binding.path === "string" && isAbsolute(binding.path) && resolve(binding.path) === binding.path &&
      identity(binding.parentDev) && identity(binding.parentIno) && identity(binding.dev) && identity(binding.ino) &&
      bytes.equals(Buffer.from(json(task3SharedSchedulerIntent(root, binding.path, binding)))), "archived Task3 shared scheduler intent differs");
    if (haveOrigin) check((await snapshot.readFile(originPath, 4096)).equals(Buffer.from(json({
      schema: "negi-task3-shared-scheduler-origin/1", intentSha256: hash(binding),
    }))), "archived Task3 shared scheduler origin differs");
    if (binding.path !== schedulerPath) {
      check(matches.length === 0, "archived Task3 shared scheduler path differs");
      holds.add("original_shared_scheduler_outside_setup");
    } else if (!snapshot.assertOriginalFileIdentity || !snapshot.assertOriginalDirectoryIdentity || !await snapshot.stat(schedulerPath)) {
      holds.add("original_shared_scheduler_identity_unavailable");
    } else {
      await snapshot.assertOriginalDirectoryIdentity(setup, { dev: binding.parentDev, ino: binding.parentIno });
      await snapshot.assertOriginalFileIdentity(schedulerPath, { dev: binding.dev, ino: binding.ino });
    }
    for (const name of names) {
      const row = anchors.get(name)!;
      check((await snapshot.readFile(join(run, name), 64_000)).equals(Buffer.from(json(task3SharedWorkAnchor(binding.path, row)))),
        "archived Task3 shared work anchor differs");
      anchored.add(row.id);
      if (!entries.has(row.id)) holds.add("shared_work_publication_unconfirmed");
    }
  }
  for (const row of work) {
    const entry = entries.get(row.id);
    if (entry && !anchored.has(row.id)) holds.add("shared_work_anchor_missing");
    if (workflow.claimedSteps.includes(row.stepId)) {
      check(entry?.status !== "queued" && entry?.status !== "cancelled", "archived Task3 workflow ran without a shared claim");
      if (!entry) holds.add("shared_work_publication_unconfirmed");
    }
  }
  const steps = work.map(row => {
    const status = entries.get(row.id)?.status;
    const state: SlotState = holds.size ? "unconfirmed" : status === "verified" || status === "failed" ? "released" :
      status === "running" || status === "needs_reconciliation" ? "retained" :
      status === "queued" ? "queued" : "not_acquired";
    return { id: row.stepId, state };
  });
  return { status: holds.size ? "held_shared_slots" as const : "authenticated_shared_slots" as const, steps, reasons: [...holds] };
}
