// Isolated fixture: provider responses are local stubs. Process ownership and
// fixed commands use real Windows Jobs; no paid/model provider is contacted.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { emptyModelRegistry, registerExecutionProfile, savedSetupCodexCatalog, setRoleBinding } from "../../src/server/orchestration/modelRegistry.ts";
import { createFinalizedRunBinding, resolveTaskRolePin } from "../../src/server/orchestration/taskModelBinding.ts";
import { HumanReviewProofStore } from "../../src/server/orchestration/humanReviewProof.ts";
import { FileScheduler } from "../../src/server/orchestration/scheduler.ts";
import { taskExecutionConfigSha256 } from "../../src/server/orchestration/taskExecutionConfig.ts";
import { runVersionedTask, type VersionedTaskRunnerOptions } from "../../src/server/orchestration/versionedTaskRunner.ts";
import type { VersionedContractRef } from "../../src/server/orchestration/versionedTaskLedger.ts";
import { CODE_TASK_PERMISSION_POLICY } from "../../src/server/orchestration/taskExecutionPolicy.ts";
import { WindowsProcessTree } from "../../src/server/master/windowsProcessTree.ts";

const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export async function fixtureOptions(root: string): Promise<VersionedTaskRunnerOptions> {
  const saved = JSON.parse(await readFile(join(root, "fixture.json"), "utf8"));
  return { ...saved, scheduler: new FileScheduler(saved.config.schedulerPath, { versionedTasks: true }),
    proofs: await HumanReviewProofStore.open(join(root, "proofs")), versionedTasks: true,
    // Fixture binding only; production uses VersionedTaskAuthority.
    verifyBinding: async ({ event }) => event.taskBinding.configSha256 === saved.configSha256 && event.taskBinding.bindingHash === saved.config.binding.hash,
    admit: async operation => operation(), admitExecution: async operation => operation(),
    accountReference: async () => saved.config.binding.roles.implementer.profile.accountRef };
}
async function main(root: string, mode: string) {
  const at = new Date().toISOString(), checkout = join(root, "checkout"), vault = join(root, "vault");
  await mkdir(checkout); await mkdir(vault);
  const git = (args: string[]) => execFileSync("git", args, { cwd: checkout, windowsHide: true, encoding: "utf8" }).trim();
  git(["init", "--quiet"]); await writeFile(join(checkout, "base.txt"), "base"); git(["add", "base.txt"]);
  git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "base"]);
  const baseSha = git(["rev-parse", "HEAD"]), proofs = await HumanReviewProofStore.open(join(root, "proofs"));
  const accountRef = await proofs.accountReference("openai", "fixture-account"), model = "future-fixture-model", effort = "future-effort";
  const models = [{ model, efforts: [effort], inputModalities: ["text"] }], catalog = savedSetupCodexCatalog(models, at, accountRef);
  let registry = registerExecutionProfile(emptyModelRegistry(), { id: "fixture", version: 1, adapterId: catalog.adapterId,
    adapterVersion: catalog.adapterVersion, providerId: catalog.providerId, accountRef, model, effort, requiredInputModalities: ["text"] }, [catalog]);
  const profile = registry.profiles[0];
  for (const role of ["coordinator", "implementer"] as const) registry = setRoleBinding(registry, {
    scope: { kind: "global" }, role, profileId: profile.id, profileVersion: 1, profileHash: profile.hash }, ["project"]);
  const roles = { coordinator: resolveTaskRolePin(registry, [catalog], { role: "coordinator", projectId: "project" }),
    implementer: resolveTaskRolePin(registry, [catalog], { role: "implementer", projectId: "project" }) };
  const snapshot = join(root, "snapshot.json"), context = join(root, "context.txt"), planFile = join(root, "plan.md"), planText = "fixture approved plan";
  await writeFile(context, "fixture context"); await writeFile(planFile, planText);
  const binding = createFinalizedRunBinding({ runId: "task-00000000-0000-4000-8000-000000000003", projectId: "project", taskClass: "code", permissionPolicy: CODE_TASK_PERMISSION_POLICY,
    configuration: { version: 1, hash: "c".repeat(64) }, roles, contractSha256: hash("fixture contract"), contextSha256: hash("fixture context"), baseSha,
    planner: { masterId: "fixture-master", threadId: "planner-thread", turnId: "planner-turn", callId: "planner-call",
      workId: "master-00000000-0000-4000-8000-000000000001", settingsSha256: "1".repeat(64), turnRequestSha256: "2".repeat(64), profileHash: profile.hash } });
  const config: VersionedTaskRunnerOptions["config"] = { schema: "negi-task-execution/2", runId: binding.runId, checkout, vault, snapshot,
    outputDir: join(root, "output"), schedulerPath: join(root, "scheduler.jsonl"), binding,
    adapterLaunch: { adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, executable: process.execPath },
    contextPack: { path: context, sha256: binding.contextSha256 },
    verification: [{ requirement: "fixture-fixed", program: process.execPath, args: ["-e", `process.exit(${mode === "failed" ? 7 : 0})`], timeoutMs: 10_000 }],
    resources: ["source"], approvedPlan: { proofDirectory: proofs.root, requestId: "00000000-0000-4000-8000-000000000002" } };
  const contract: VersionedContractRef = { vaultId: "NT-FIXTURE", version: 1, sha256: binding.contractSha256, project: "project", taskClass: "code",
    objective: "fixture bounded edit", acceptance: ["fixed check then review"], baseSha, contextPack: config.contextPack,
    approvedPlan: { approvalRef: "user:http-task-plan:fixture", threadId: "planner-thread", turnId: "planner-turn", callId: "planner-call" },
    scope: { in: ["src"], out: ["other"], allowedPaths: ["src"] }, verification: ["fixture-fixed"], limits: { maxAttempts: 1, timeLimitMinutes: 2 } };
  await writeFile(snapshot, JSON.stringify({ schema: "negi-task-contract/2", contract }) + "\n");
  const fixed = { config, contract, configSha256: taskExecutionConfigSha256(config, hash(await readFile(snapshot))),
    plan: { text: planText, outputRef: `${planFile}#sha256=${hash(planText)}` }, turnTimeoutMs: 100_000 };
  await writeFile(join(root, "fixture.json"), JSON.stringify(fixed));
  const options = await fixtureOptions(root);
  await options.scheduler.append({ key: "configure", at, action: { type: "configure", maxConcurrent: 1, budgetUsd: 0, roleLimits: { workers: 1, planners: 1 } } });
  let launches = 0, turns = 0;
  options.launch = async owner => {
    launches++; await writeFile(join(root, "counters.json"), JSON.stringify({ launches, turns }));
    // Crash precisely after the runner has signed its terminal result, before
    // its normal owner.finish and scheduler.settle path.
    owner.finish = async () => { process.exit(0); };
    const tree = await WindowsProcessTree.launch({ executable: process.execPath, args: ["--version"], cwd: checkout,
      env: process.env, trustedRoot: owner.processTreeRoot });
    const client = { initialize: async () => { if (mode === "no-turn") throw Error("fixture pre-turn failure"); }, discoverModels: async () => models,
      readChatgptAccountReference: async () => accountRef,
      startThread: async () => ({ threadId: "fixture-thread", requestedModel: model, resolvedModel: model, modelProvider: "openai", rerouted: false, observedEffort: effort }),
      startTurn: async () => { turns++; await writeFile(join(root, "counters.json"), JSON.stringify({ launches, turns }));
        await mkdir(join(checkout, "src")); await writeFile(join(checkout, "src", "result.txt"), "fixture edit"); return "fixture-turn"; },
      waitForTurn: async () => ({ turnId: "fixture-turn", status: "completed" as const, finalText: "fixture result",
        contextInputTokens: null, contextWindow: null, lastUsage: null }),
      waitForTurnOperations: async () => ({ turnId: "fixture-turn", status: "completed" as const, finalText: "fixture result",
        contextInputTokens: null, contextWindow: null, lastUsage: null }) };
    return { client, pid: tree.identity.rootPid, treeIdentity: tree.identity,
      stop: async () => { const result = await tree.exited; return { code: result.code, signal: result.signal, treeReceipt: result.receipt }; } };
  };
  if (mode === "unknown") options.verify = async () => ({ outcome: "unknown", evidenceRef: "fixture:unknown" });
  await runVersionedTask(options);
  process.exit(2); // All expected host crashes use the precise finish interception.
}
if (process.argv[2] === "fixture-host") await main(process.argv[3], process.argv[4]);
