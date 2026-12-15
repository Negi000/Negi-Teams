import { typedInvocationFixture } from "./providerInvocationFixture.ts";
import { createExecutionSettings } from "../../src/server/orchestration/executionSettings.ts";
import { createSourcedExecutionAssignment, type SourcedAssignmentInput } from "../../src/server/orchestration/sourcedExecutionAssignment.ts";
export const sourcedRef = (value: { id: string; version: number; hash: string }) => ({ id: value.id, version: value.version, hash: value.hash });
export function sourcedAssignmentFixture() {
  const f = typedInvocationFixture(), original = f.assignment;
  const settings = createExecutionSettings({ version: 1, previousSettingsHash: null, roles: original.roles.map(row => row.definition),
    workflows: [original.workflow], profiles: [f.profile], bindings: original.roles.map(row => row.binding), policies: [original.policy],
    catalogs: [f.catalog], selectedBindings: original.roles.map(row => sourcedRef(row.binding)),
    selections: [{ scope: { kind: "global" }, planner: original.planner.role, workflow: sourcedRef(original.workflow), policy: sourcedRef(original.policy) }] });
  const source = { requestId: "11111111-1111-4111-8111-111111111111", configuration: original.configuration,
    previewSha256: "a".repeat(64), settingsHash: settings.hash };
  const saved = { source, settings }, input: SourcedAssignmentInput = { runId: original.runId, projectId: original.projectId, configuration: original.configuration,
    contractSha256: original.contractSha256, contextSha256: original.contextSha256, baseSha: original.baseSha, planner: original.planner };
  return { ...f, settings, source, saved, input, sourced: createSourcedExecutionAssignment(input, saved) };
}
