import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import { task3PlannerToolDefinitions, type RegisteredTaskTools } from "./taskDispatchTools.ts";
import { taskKnowledgeProofRef } from "./taskContractStaging.ts";
import type { Task3PlannerAdapterContext } from "./task3PlannerSession.ts";
import type { WorkflowTemplateVersion, RoleDefinitionVersion } from "./executionAssignment.ts";
import { projectTask3NativeTools } from "./task3NativePolicy.ts";
import { orderedWorkflowSteps } from "./task3Workflow.ts";
import { resolveExecutionSettings } from "./executionSettings.ts";
const exec = promisify(execFile);
/** Keep the signed workflow order and dependencies visible on both read tools. */
export function plannerStepSummary(workflow: WorkflowTemplateVersion, roles: readonly RoleDefinitionVersion[]) {
  return orderedWorkflowSteps(workflow).map((step, index) => {
    const role = roles.find(r => r.id === step.role.id && r.version === step.role.version && r.hash === step.role.hash);
    if (!role) throw Error("Registered workflow role missing");
    return { position: index + 1, id: step.id, roleId: role.id, filesystem: role.access,
      dependsOn: step.dependsOn, contextFrom: step.contextFrom, inputs: role.inputs, outputs: role.outputs };
  });
}

export function plannerExecutionSteps(assignment: Parameters<typeof projectTask3NativeTools>[0]) {
  const { workflow, roles } = assignment;
  return plannerStepSummary(workflow, roles.map(role => role.definition)).map(step => {
    const role = roles.find(r => r.definition.id === step.roleId)!;
    const effectiveTools = projectTask3NativeTools(assignment, role);
    return { ...step, effectiveTools };
  });
}

export function registeredPlannerSteps(settings: Parameters<typeof resolveExecutionSettings>[0], projectId: string) {
  const { settingsHash, workflow, policy, roleDefinitions, sources } = resolveExecutionSettings(settings, projectId);
  const bindings = [...sources.project, ...sources.global];
  const roles = roleDefinitions.map(definition => {
    const binding = bindings.find(b => b.role.id === definition.id);
    if (!binding) throw Error("Registered role binding missing");
    return { definition, binding };
  });
  return { settingsHash, workflow, policy, steps: plannerExecutionSteps({ workflow, policy, roles }) };
}

// Both planners resolve required, requested and transitive references with
// the same vault compiler and registered Knowledge authority.
export async function inspectPlannerReferences(settings: {vault:string; project:string},
  knowledgeDirectory: string, references: unknown) {
  if (!Array.isArray(references) || references.length > 50 || references.some(id => typeof id !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(id))) throw Error("Planner references invalid");
  const script = ["../../../scripts/negi_task_authoring.py", "../../../../scripts/negi_task_authoring.py"]
    .map(path => fileURLToPath(new URL(path, import.meta.url))).find(existsSync);
  if (!script) throw Error("Registered compiler unavailable");
  const info = await lstat(script); if (!info.isFile() || info.isSymbolicLink()) throw Error("Registered compiler invalid");
  const proofRef = await taskKnowledgeProofRef(knowledgeDirectory);
  const result = await exec("python", ["-B", script, "--vault", settings.vault, "inspect", "--project", settings.project,
    "--task-class", "code", "--knowledge-proof-ref", proofRef, ...references.flatMap(id => ["--reference", id])],
    { windowsHide: true, timeout: 20_000, maxBuffer: 300_000, env: { ...withoutControlPlaneEnv(), PYTHONIOENCODING: "utf-8" } });
  const inspected = JSON.parse(result.stdout);
  if (!Array.isArray(inspected?.sources) || typeof inspected.context !== "string")
    throw Error("Planner references unavailable");
  return inspected as {sources: Array<{id:string;version:number;sha256:string;kind:string;path:string}>;context:string};
}

/** Project-scoped read tools under the selected source lease. No result
 * injection, legacy draft writer, Task dispatcher or browser paths are accepted. */
export function task3PlannerTools(context: Task3PlannerAdapterContext, knowledgeDirectory: string): RegisteredTaskTools {
  const project = context.pin.project, settings = project.preview.settings;
  const publicProject = { id: project.executionId, title: settings.title, project: settings.project,
    allowedPaths: settings.allowedPaths, maxAttempts: settings.maxAttempts, timeLimitMinutes: settings.timeLimitMinutes };
  const { steps, policy } = registeredPlannerSteps(context.pin.saved.settings, context.pin.choice.projectId);
  const execution = {
    steps,
    configuredTools: policy.tools,
    network: policy.network,
    hostChecks: policy.verificationRequirements,
    guidance: "実行計画は依存関係（dependsOn）を満たす順序（position）で示し、各工程の先頭に工程IDを明記してください。" +
      "effectiveTools は工程ごとの許可上限です。ツール不使用の指示と設定による禁止を区別してください。" +
      "編集より前の確認担当は編集結果を確認できません。未登録の事後レビューや追加工程を割り当てないでください。" +
      "後で実行する各担当には、登録済みの工程、ファイル権限、ツールで行える作業だけを割り当ててください。" +
      "固定検証は作業結果が返った後にホスト側で実行するため、担当の手順や中断条件に、担当自身が固定検証を実行することを含めないでください。" +
      "apply_patch だけの担当には、別のファイル読取やハッシュ取得、シェルの実行を割り当てないでください。" +
      "利用者が必要とする前提確認をこの構成で行えない場合は、実行可能な案として保存する前に確認してください。",
  };
  return { definitions: task3PlannerToolDefinitions(), limits: {
    negi_list_projects: { argumentBytes: 1000, resultBytes: 24_000 }, negi_read_project: { argumentBytes: 8000, resultBytes: 64_000 },
    negi_propose_task: { argumentBytes: 20_000, resultBytes: 24_000 } },
    async invoke(call) {
      try {
        return await context.withSource(async () => {
          const args = call.arguments as Record<string, unknown>;
          if (!args || typeof args !== "object" || Array.isArray(args)) throw Error("Planner arguments invalid");
          let value: unknown;
          if (call.tool === "negi_list_projects" && Object.keys(args).length === 0) value = { projects: [{ ...publicProject, execution }] };
          else if (call.tool === "negi_read_project" && Object.keys(args).every(key => ["profile_id", "reference_ids"].includes(key)) && args.profile_id === project.executionId) {
            const references = args.reference_ids ?? [];
            const inspected = await inspectPlannerReferences(settings,knowledgeDirectory,references);
            value = { ...publicProject, ...inspected, execution };
          } else throw Error("Planner tool scope unavailable");
          const text = JSON.stringify(value); if (Buffer.byteLength(text) > 64_000) throw Error("Planner result exceeds bound");
          return { success: true, text };
        });
      } catch { return { success: false, text: "選択した計画担当の仕様と保存版を照合できません。実行は開始していません。" }; }
    } };
}
