// Offline migration check only. Reading a signed intent is never authority to
// repeat a turn, sign a proposal or start an execution.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { LocalProjectConfiguration } from "./projectConfiguration.ts";
import { planningRequestId, type Task3PlanningRequests } from "./task3PlanningRequests.ts";
import { task3PlannerInput } from "./task3PlannerSourceEvidence.ts";
import { resolveExecutionSettings } from "./executionSettings.ts";
import { officialPlanWorkflow } from "./officialTask3Plan.ts";

function check(value: unknown, reason: string): asserts value {
  if (!value) throw Error("Official planning inspection: " + reason);
}
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

export async function inspectOfficialPlanningRequest(
  configuration: Pick<LocalProjectConfiguration,"withSavedExecutionSettings">,
  requests: Pick<Task3PlanningRequests,"read"|"observeIntentForRead"|"withStorage">,
  projectId: string, requestId: string,
) {
  check(planningRequestId.test(requestId), "invalid request");
  const intent = await requests.read(requestId);
  check(intent && intent.requestId === requestId && intent.choice.projectId === projectId, "request mismatch");
  check(!intent.image && !intent.archiveFollowUp, "unsupported attachment or archive");
  // Same lease order as admission. The first read locates the configuration,
  // the second verifies the original signed request inside both guards.
  return configuration.withSavedExecutionSettings(intent.choice,async (saved,current) =>
    requests.withStorage(async () => {
      const observed = await requests.observeIntentForRead(requestId);
      check(observed && isDeepStrictEqual(observed.intent,intent), "request changed");
      check(current.hash === intent.choice.configurationHash && isDeepStrictEqual(saved.source,intent.choice.source),
        "configuration changed");
      const project = current.projects.find(p => p.id === projectId);
      check(project, "project missing");
      const resolved = resolveExecutionSettings(saved.settings,projectId);
      const planner = [...resolved.sources.project,...resolved.sources.global].find(b => b.role.id === resolved.planner.id);
      const profile = planner?.profile;
      check(profile && profile.adapterId === "codex-app-server" && profile.adapterVersion === "negi-codex-adapter.1" &&
        profile.providerId === "openai" && Object.keys(profile.parameters).join() === "effort" &&
        typeof profile.parameters.effort === "string", "planner codec unavailable");
      const original = task3PlannerInput(saved,projectId,intent.text,intent.schema !== "negi-task3-planning-intent/1");
      const { execution } = officialPlanWorkflow({workflow:{projectId,settings:saved.settings}});
      check(execution, "registered workflow required");
      const { allowedPaths, maxAttempts, timeLimitMinutes } = project.preview.settings;
      const scope = { profile_id:project.executionId, allowedPaths, maxAttempts, timeLimitMinutes };
      const binding = { schema:"negi-official-planning-inspection/1", requestId, projectId,
        receiptSha256:observed.receiptSha256, configurationHash:current.hash, settingsHash:execution.settingsHash,
        profileHash:profile.hash, model:profile.model, effort:profile.parameters.effort, inputSha256:sha(original),
        scopeSha256:sha(JSON.stringify(scope)), executionSha256:sha(JSON.stringify(execution)) };
      return { ...binding, digest:sha(JSON.stringify(binding)), steps:execution.steps.map(s=>s.id),
        inspectionOnly:true as const };
    }));
}
