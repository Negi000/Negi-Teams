// Structural codec fixture only. No signed approval, original worktree,
// account, runtime package, provider process or launch authority is fabricated.
import { join } from "node:path";
import { tmpdir } from "node:os";
import { typedInvocationFixture } from "./providerInvocationFixture.ts";
import { canonicalTaskBindingHash as hash } from "../../src/server/orchestration/taskModelBinding.ts";
import { parseSourcedExecutionAssignment } from "../../src/server/orchestration/sourcedExecutionAssignment.ts";
import { createTypedExecutionCatalog, createTypedTaskExecutionConfig } from "../../src/server/orchestration/typedTaskExecutionConfig.ts";
import { task3StepRequest } from "../../src/server/orchestration/task3Workflow.ts";

export const nativePolicyNow = 1_792_714_000_000;
export const nativePolicyPrompt = "承認された文書だけを調べて結果を返してください。\nSynthetic native codec input.";
export function task3NativePolicyFixture(options: Parameters<typeof typedInvocationFixture>[0] = {}) {
  const fixture = typedInvocationFixture({ adapterVersion: "negi-codex-task3.1", ...options });
  const { schema: ignoredSchema, hash: ignoredHash, ...body } = fixture.assignment;
  const core = { schema: "negi-execution-assignment/2" as const, ...body,
    settingsSource: { requestId: "11111111-1111-4111-8111-111111111111", configuration: fixture.assignment.configuration,
      previewSha256: "6".repeat(64), settingsHash: fixture.assignment.planner.settingsSha256 }, taskOverrides: [] };
  const assignment = parseSourcedExecutionAssignment({ ...core, hash: hash(core) }), root = join(tmpdir(), "negi-native-policy-data");
  const config = createTypedTaskExecutionConfig({ runId: assignment.runId, projectId: assignment.projectId,
    checkout: join(root, "checkout"), vault: join(root, "vault"), snapshot: join(root, "contract.json"), outputDir: join(root, "output"),
    schedulerPath: join(root, "scheduler.jsonl"), assignment, catalog: createTypedExecutionCatalog({ path: join(root, "catalog.json"), catalogs: [fixture.catalog] }),
    contract: { path: join(root, "contract.md"), sha256: assignment.contractSha256 }, context: { path: join(root, "context.txt"), sha256: assignment.contextSha256 },
    approvedPlan: { proofDirectory: join(root, "proofs"), path: join(root, "proofs", "plan.json"),
      requestId: "22222222-2222-4222-8222-222222222222", sha256: "7".repeat(64) } });
  const request = task3StepRequest(config, assignment.workflow.steps[0]!.id, new Map());
  return { ...fixture, config, request };
}
