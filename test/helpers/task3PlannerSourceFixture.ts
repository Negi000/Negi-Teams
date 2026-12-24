import assert from "node:assert/strict";
import { mkdir, readFile, readdir, cp } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { checkHandoffInput, handoffPlan, handoffVerification } from "./task3HandoffEdit.ts";
import { setup } from "./taskAuthoringFixture.ts";
import { LocalProjectSetup } from "../../src/server/orchestration/projectSetup.ts";
import { LocalProjectConfiguration } from "../../src/server/orchestration/projectConfiguration.ts";
import { configurationPreviewSha256 } from "../../src/server/orchestration/savedProjectConfigurationEvidence.ts";
import { HumanReviewProofStore } from "../../src/server/orchestration/humanReviewProof.ts";
import { FileScheduler } from "../../src/server/orchestration/scheduler.ts";
import { MasterConversationAuthority } from "../../src/server/orchestration/masterConversations.ts";
import { LocalStorageConsole } from "../../src/server/orchestration/storageConsole.ts";
import { LocalTaskService } from "../../src/server/orchestration/taskService.ts";
import { registerTask3PlannerOwner, task3PlannerMasterId } from "../../src/server/orchestration/task3PlannerOwners.ts";
import { CodexAppServerBrain, type PlannerProvenanceParticipant } from "../../src/server/master/codexAppServerBrain.ts";
import { Task3PlannerSourceProvenance, type Task3PlannerChoice } from "../../src/server/orchestration/task3PlannerSourceProvenance.ts";
import { codexExecutionCatalog } from "../../src/server/orchestration/codexExecutionCatalog.ts";
import { createParameterSchema, createTypedExecutionProfile, createTypedProviderCatalog, type TypedProviderCatalog } from "../../src/server/orchestration/providerExecutionContract.ts";
import { createRoleDefinition, createWorkflowTemplate, createExecutionPolicy, createExecutionRoleBinding } from "../../src/server/orchestration/executionAssignment.ts";
import { createExecutionSettings } from "../../src/server/orchestration/executionSettings.ts";
import { task3PlannerInput } from "../../src/server/orchestration/task3PlannerSourceEvidence.ts";
import { CODE_TASK_PERMISSION_POLICY } from "../../src/server/orchestration/taskExecutionPolicy.ts";
import type { VerificationCommand } from "../../src/server/orchestration/vaultRunConfig.ts";

const ref = (value: { id: string; version: number; hash: string }) => ({ id: value.id, version: value.version, hash: value.hash });
/** Explicit integration QA only. Catalog values come from the connected CLI;
 * the planner/approval remain synthetic and never count as human acceptance. */
export interface NativeTask3FixtureOptions {
  model: string; efforts: string[]; effort: string; timeLimitMinutes: number; catalog?: TypedProviderCatalog; plannerCatalog?: TypedProviderCatalog;
  repository?: { path: string; verification: VerificationCommand[] };
  liveCommandMarker?: string;
  resultLine?: string;
  reviewAfterEdit?: boolean;
  reviewBeforeEdit?: boolean;
  indexedPlanner?: true;
  tools?: string[];
  /** Bounded real-provider code QA. This remains synthetic planning/approval. */
  codeTask?: { allowedPaths: string[]; objective: string; implementationPlan: string[]; workerInstructions: string };
}
// Synthetic child process speaks the actual App Server protocol. No real Codex
// provider, model, credentials or non-fixture host is used.
const provider = String.raw`
let buffer="",thread,active=false;
const send=value=>process.stdout.write(JSON.stringify(value)+"\n");
const account=()=>active&&process.argv[1]==="changed-account"?"private-b":"private-a";
process.stdin.on("data",chunk=>{buffer+=chunk;let end;while((end=buffer.indexOf("\n"))>=0){
 const message=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);if(message.id===undefined)continue;
 if(!message.method){require("node:fs").writeFileSync(process.argv[2],JSON.stringify(message));
  send({method:"item/completed",params:{threadId:"thread",turnId:"turn",item:{type:"agentMessage",phase:"final_answer",text:"draft saved"}}});
  send({method:"turn/completed",params:{threadId:"thread",turn:{id:"turn",status:"completed"}}});continue;}
 let result={};
 if(message.method==="initialize")result={userAgent:"fixture-task3-planner"};
 if(message.method==="account/read")result={account:{type:"chatgpt",id:account()},requiresOpenaiAuth:true};
 if(message.method==="account/rateLimits/read")result={accountId:account()};
 if(message.method==="model/list")result={data:["fixture-task3-model","fixture-task3-model-next"].map(model=>({model,inputModalities:["text"],supportedReasoningEfforts:[{reasoningEffort:"medium"}]})),nextCursor:null};
 if(message.method==="thread/start"){thread={id:"thread",cwd:message.params.cwd,model:"fixture-task3-model",modelProvider:"openai",reasoningEffort:"medium",ephemeral:false,status:{type:"idle"},turns:[]};
  result={cwd:thread.cwd,model:thread.model,modelProvider:thread.modelProvider,reasoningEffort:"medium",approvalPolicy:"on-request",approvalsReviewer:"user",sandbox:{type:"readOnly",networkAccess:false},thread};}
 if(message.method==="thread/read")result={thread};if(message.method==="thread/turns/list")result={data:[],nextCursor:null};
 if(message.method==="turn/start"){active=true;result={turn:{id:"turn"}};}send({id:message.id,result});
 if(message.method==="turn/start"){send({method:"turn/started",params:{threadId:"thread",turn:{id:"turn",status:"inProgress"}}});
  send({id:"tool-rpc",method:"item/tool/call",params:{threadId:"thread",turnId:"turn",callId:"call",tool:"negi_propose_task",arguments:JSON.parse(process.argv[3])}});}
}});
`;
export async function task3PlannerSourceFixture(mode = "stable", compose?: (context: { configuration: LocalProjectConfiguration;
  conversations: MasterConversationAuthority; turnRoot: string; provenance: Task3PlannerSourceProvenance }) => Promise<PlannerProvenanceParticipant>,
  syntheticAccountReference?: (opaqueId: string) => Promise<string>, nativeOptions?: NativeTask3FixtureOptions) {
  assert.ok(!nativeOptions || mode === "native-startup");
  const handoff = mode === "handoff-edit";
  const marker = nativeOptions?.liveCommandMarker;
  assert.ok(marker === undefined || /^NEGI_LIVE_[A-Z0-9]{8,24}$/.test(marker));
  const resultLine = nativeOptions?.resultLine;
  const reviewAfterEdit = nativeOptions?.reviewAfterEdit === true;
  const reviewBeforeEdit = nativeOptions?.reviewBeforeEdit === true;
  assert.ok(!reviewAfterEdit || !reviewBeforeEdit);
  const mixedReview = reviewAfterEdit || reviewBeforeEdit;
  const codeTask = nativeOptions?.codeTask;
  assert.ok(!codeTask || (nativeOptions.repository && !mixedReview && !marker && !resultLine));
  assert.ok(resultLine === undefined || /^[A-Z0-9_]{1,80}$/.test(resultLine));
  const old = await setup(handoff ? () => handoffVerification(process.execPath) : nativeOptions ? () => nativeOptions.repository?.verification ?? [{ requirement: "runtime available", program: process.execPath,
    args: ["-e", "const fs=require('node:fs');const base=fs.readFileSync('docs/base.txt','utf8');const result=fs.readFileSync('docs/result.txt','utf8');if(base!=='base\\n'||!result.trim()||Buffer.byteLength(result)>4096)process.exit(1)"],
    timeoutMs: 5000 }] : undefined); await old.tasks.close(); let brain: CodexAppServerBrain | undefined;
  try {
    const foreignProject = mode === "foreign-project" || mode === "foreign-checkout" || mode === "two-projects", otherRepo = join(old.root, "other-repo");
    const repository = nativeOptions?.repository?.path ?? old.repo;
    if (foreignProject) await cp(old.repo, otherRepo, { recursive: true, force: false, errorOnExist: true });
    const local = await LocalProjectSetup.open(join(old.root, "settings"), foreignProject ? [repository, otherRepo] : [repository]);
    const preview = await local.preview({ id: "docs-project", title: nativeOptions?.repository ? "Negi-Teams 実リポジトリ検証" : "Task3 source fixture", project: "fixture", repository,
      vault: old.vault, executable: process.execPath, allowedPaths: handoff ? handoffPlan().allowedPaths : codeTask?.allowedPaths ?? ["docs"], astra: old.config.astra, sol: old.config.sol,
      verification: old.config.verification, maxAttempts: 1, timeLimitMinutes: nativeOptions?.timeLimitMinutes ?? 5 });
    await local.save(preview.settings, preview.hash, randomUUID()); const configuration = await LocalProjectConfiguration.open(local);
    if (foreignProject) {
      const initial = (await configuration.current())!, second = await configuration.preview({ kind: "upsert",
        settings: { ...preview.settings, id: "other-project", title: "Other project", repository: otherRepo } }, initial.hash);
      await configuration.save(second.change, initial.hash, second.configuration.hash, randomUUID());
    }
    const current = (await configuration.current())!, projectId = foreignProject && mode !== "two-projects" ? "other-project" : "docs-project",
      executionId = current.projects.find(row => row.id === projectId)!.executionId;
    const proposal = { profile_id: executionId, task: { ...old.fields,
      ...(codeTask ? { title: "限定コード修正の実機試験", objective: codeTask.objective, inScope: [codeTask.objective],
        outOfScope: ["認証・依存・公開・他ファイルの変更"], allowedPaths: codeTask.allowedPaths,
        invariants: ["指定範囲外を保持する"], acceptance: ["独立した固定検証に合格する"] } : {}),
      timeLimitMinutes: nativeOptions?.timeLimitMinutes ?? old.fields.timeLimitMinutes,
      implementationPlan: codeTask?.implementationPlan ?? (nativeOptions ? [
        ...(marker ? [`First call exec_command exactly once with Windows PowerShell command Write-Output '${marker}'; Start-Sleep -Seconds 8 and yield_time_ms 10000. Do not read files or use the shell for edits.`] : []),
        (mixedReview ? "Document author only: " : "") + "Call apply_patch to create only docs/result.txt in the assigned checkout",
        ...(resultLine ? [`Write exactly one line of plain text to docs/result.txt, followed by a newline: ${resultLine}`] : []),
        "Confirm that the edit tool applied the patch before reporting the declared output"] :
        ["Read the source", "Update one document", "Run its fixed check"]),
      ...(handoff ? handoffPlan() : {}) } };
    if (handoff) await checkHandoffInput(repository, proposal.task.allowedPaths);
    const indexed = mode === "archive-indexed" || nativeOptions?.indexedPlanner === true;
    const state = join(old.root, "state"), wire = join(old.root, "wire.json"); await mkdir(state);
    let turnRoot = join(state, "turns"), conversationRoot = join(state, "conversations"), schedulerPath = join(state, "scheduler.jsonl");
    const masterId = indexed ? task3PlannerMasterId(projectId) : (mode === "startup-history" || handoff) ? "negi-master" : "master";
    if (indexed) {
      const registration = await LocalTaskService.inspectStorageRegistration((await configuration.startup(current)).tasks);
      const storage = new LocalStorageConsole({ ...registration, masterId: "negi-master" },
        () => ({ maintenance: true, executionHeld: true, startupError: null, indexedSetupAvailable: true }));
      for (const operation of ["authority-initialize", "stage-adopt", "runtime-adopt"] as const) {
        const preview = await storage.preview(operation); await storage.apply(preview.decision);
      }
      await registerTask3PlannerOwner({ root: registration.root, originalMasterId: "negi-master", projectId });
      ({ turnRoot, root: conversationRoot, schedulerPath } = registration);
    }
    const scheduler = new FileScheduler(schedulerPath);
    const conversations = new MasterConversationAuthority({ root: conversationRoot, turnRoot, masterId, scheduler,
      ...(indexed ? { stageStorage: "indexed", runtimeStorage: "indexed" } as const : {}) });
    const proofs = await HumanReviewProofStore.open(join(local.root, "authoring", "task3-planner-proofs"));
    let choice: Task3PlannerChoice | null = null, catalog: TypedProviderCatalog | null = null, fallbacks = 0;
    let planningRequestId: string | undefined;
    const provenance = new Task3PlannerSourceProvenance({ configuration, proofs, conversations, turnRoot, masterId,
      choice: async () => { assert.ok(choice); return choice; } });
    const failures: string[] = [], calls: Parameters<typeof provenance.record>[] = [], original = provenance.record.bind(provenance);
    provenance.record = async (...args) => { calls.push(args); try { return await original(...args); } catch (error) { failures.push(String(error)); throw error; } };
    const participant = compose ? await compose({ configuration, conversations, turnRoot, provenance }) : provenance;
    brain = new CodexAppServerBrain({ executable: process.execPath, args: ["-e", provider, mode, wire, JSON.stringify(proposal)], effort: "medium", turnTimeoutMs: 30000,
      conversations, masterId, subscriptionOnly: true,
      // Explicit integration-test identity only. The planner remains synthetic;
      // an actual native child must independently verify its backend account.
      accountReference: syntheticAccountReference ?? (id => local.accountReference("openai", id)), plannerProvenance: participant,
      onCatalogObservation: (_old, accountRef, observation) => { catalog = codexExecutionCatalog(observation, accountRef, new Date().toISOString()); },
      admission: { reserve: request => conversations.admitTurn({ ...request, requestId: planningRequestId ?? randomUUID() }, { resident: true }),
        assertStorageCompatible: () => conversations.assertStorageCompatible(), withStorage: operation => conversations.withStorage(operation) },
      taskTools: { definitions: [{ type: "function", name: "negi_propose_task", description: "Propose", inputSchema: {} }],
        invoke: async () => { fallbacks++; return { success: false, text: "unexpected legacy fallback" }; } } });
    await brain.start({ cwd: mode === "foreign-project" ? otherRepo : repository, model: "fixture-task3-model", permissionMode: "plan", systemPrompt: null, mcpConfigPath: null, controlMcp: null, resumeSessionId: null, extraArgs: [] });
    assert.ok(catalog);
    const hostCatalog = nativeOptions?.plannerCatalog ?? catalog as TypedProviderCatalog;
    // Separate explicit synthetic worker installation. The resident planner
    // keeps its original observed legacy codec; no catalog is upgraded in place.
    const nativeCatalog = nativeOptions?.catalog ?? (mode === "native-startup" ? createTypedProviderCatalog({
      adapterId: hostCatalog.adapterId, adapterVersion: "negi-codex-task3.1", providerId: hostCatalog.providerId,
      accountRef: hostCatalog.accountRef, accountIdentity: hostCatalog.accountIdentity, observedAt: hostCatalog.observedAt,
      models: nativeOptions ? [{ ...hostCatalog.models[0]!, model: nativeOptions.model,
        executionCapabilities: [...new Set([...hostCatalog.models[0]!.executionCapabilities,
          ...(mixedReview ? ["read-only-tool-isolation" as const] : [])])],
        parameterSchema: createParameterSchema({ id: "connected-native-effort", version: 1,
          definitions: [{ name: "effort", kind: "enum", required: false, choices: nativeOptions.efforts }] }) }] : hostCatalog.models,
    }) : null);
    if (nativeCatalog) assert.equal(nativeCatalog.accountRef, hostCatalog.accountRef);
    const catalogs = nativeCatalog ? [hostCatalog, nativeCatalog] : [hostCatalog];
    const profile = createTypedExecutionProfile({ id: "chosen-model", version: 1, adapterId: hostCatalog.adapterId, adapterVersion: hostCatalog.adapterVersion,
      providerId: hostCatalog.providerId, accountRef: hostCatalog.accountRef,
      model: nativeOptions?.plannerCatalog ? nativeOptions.model : mode === "wrong-profile" ? "fixture-task3-model-next" : "fixture-task3-model",
      parameters: { effort: "medium" }, requiredInputModalities: ["text"], requiredCapabilities: ["interrupt"] }, hostCatalog);
    const nativeWorker = nativeCatalog ? createTypedExecutionProfile({ id: "native-worker-model", version: 1,
      adapterId: nativeCatalog.adapterId, adapterVersion: nativeCatalog.adapterVersion, providerId: nativeCatalog.providerId,
      accountRef: nativeCatalog.accountRef, model: nativeOptions?.model ?? "fixture-task3-model", parameters: { effort: nativeOptions?.effort ?? "medium" },
      requiredInputModalities: ["text"], requiredCapabilities: ["workspace-write"] }, nativeCatalog) : null;
    const planner = createRoleDefinition({ id: "request-planner", version: 1, title: "計画担当", instructions: "依頼を読み、範囲と検証を含む実行計画を作成する。",
      inputs: ["request"], outputs: ["plan"], requiredInputModalities: ["text"], requiredCapabilities: ["interrupt"], access: "read-only" });
    const worker = createRoleDefinition({ id: "document-author", version: 1, title: codeTask ? "コード担当" : "文書担当", instructions: (codeTask?.workerInstructions ?? "承認された文書だけを編集する。") +
      (reviewAfterEdit ? " After the edit, invent an arbitrary 24-character token containing only ASCII uppercase letters and digits. Put just that token in the diff output. Do not put it in any file." :
        reviewBeforeEdit ? " After editing the document, copy the exact predecessor review output into your diff output, with no other text. Do not put that token in any file." : ""),
      inputs: [reviewBeforeEdit ? "review" : "plan"], outputs: ["diff"], requiredInputModalities: ["text"], requiredCapabilities: ["workspace-write"], access: "workspace-write" });
    const reviewCapability = mixedReview ? "read-only-tool-isolation" : "interrupt";
    const reviewer = createRoleDefinition({ id: "document-reviewer", version: 1, title: "文書確認", instructions: reviewBeforeEdit
      ? "You are the read-only preflight reviewer. The document editing instruction is for the author only. Do not use tools or modify anything. Invent an arbitrary 24-character token containing only ASCII uppercase letters and digits and put just that token in your review output."
      : reviewAfterEdit
      ? "You are the read-only reviewer. The document editing instruction is for the author only. Do not use tools or modify anything. Copy the exact text of the predecessor's diff output into your review output, with no other text."
      : "承認された文書の差分を確認する。",
      inputs: [reviewBeforeEdit ? "request" : "diff"], outputs: ["review"], requiredInputModalities: ["text"], requiredCapabilities: [reviewCapability], access: "read-only" });
    const reviewCatalog = mixedReview ? nativeCatalog! : hostCatalog;
    const reviewProfile = createTypedExecutionProfile({ id: "review-model", version: 1, adapterId: reviewCatalog.adapterId, adapterVersion: reviewCatalog.adapterVersion,
      providerId: reviewCatalog.providerId, accountRef: reviewCatalog.accountRef,
      model: mixedReview ? nativeOptions!.model : nativeOptions?.plannerCatalog ? nativeOptions.model : "fixture-task3-model-next",
      parameters: { effort: mixedReview ? nativeOptions!.effort : "medium" }, requiredInputModalities: ["text"], requiredCapabilities: [reviewCapability] }, reviewCatalog);
    const threeRoles = handoff || ["three-roles", "two-projects", "startup-history", "archive-indexed"].includes(mode);
    const roles = threeRoles || mixedReview ? [planner, worker, reviewer] : [planner, worker];
    const workflow = createWorkflowTemplate({ id: "document-edit", version: 1, title: "文書編集", steps: threeRoles ? [
      { id: "plan-document", role: ref(planner), dependsOn: [], contextFrom: [] },
      { id: "edit-document", role: ref(worker), dependsOn: ["plan-document"], contextFrom: ["plan-document"] },
      { id: "review-document", role: ref(reviewer), dependsOn: ["edit-document"], contextFrom: ["edit-document"] },
    ] : reviewBeforeEdit ? [
      { id: "review-document", role: ref(reviewer), dependsOn: [], contextFrom: [] },
      { id: "edit-document", role: ref(worker), dependsOn: ["review-document"], contextFrom: ["review-document"] },
    ] : [{ id: "edit-document", role: ref(worker), dependsOn: [], contextFrom: [] },
      ...(reviewAfterEdit ? [{ id: "review-document", role: ref(reviewer), dependsOn: ["edit-document"], contextFrom: ["edit-document"] }] : [])] });
    const policy = createExecutionPolicy({ id: CODE_TASK_PERMISSION_POLICY.id, version: 1, filesystem: "workspace-write", network: "denied",
      tools: nativeOptions?.tools ?? (nativeOptions && !mixedReview ? ["apply_patch", ...(marker ? ["exec_command"] : [])] : ["provider-native"]),
      verificationRequirements: ["fixed-check"], humanReview: "required" });
    const bindings = roles.map(role => createExecutionRoleBinding({ id: "global-" + role.id, version: 1, scope: { kind: "global" }, role: ref(role),
      profile: role.id === reviewer.id ? reviewProfile : role.id === worker.id && nativeWorker ? nativeWorker : profile }));
    if (mode === "two-projects") bindings.push(createExecutionRoleBinding({ id: "other-project-planner", version: 1,
      scope: { kind: "project", projectId: "other-project" }, role: ref(planner), profile: reviewProfile }));
    const settings = createExecutionSettings({ version: 1, previousSettingsHash: null, roles, workflows: [workflow],
      profiles: [profile, ...(nativeWorker ? [nativeWorker] : []), ...(threeRoles || mixedReview ? [reviewProfile] : [])], bindings, policies: [policy],
      catalogs, selectedBindings: bindings.map(ref), selections: [{ scope: { kind: "global" }, planner: ref(planner), workflow: ref(workflow), policy: ref(policy) }] });
    const settingsPreview = await configuration.preview({ kind: "prepare_execution_settings", settings }, current.hash, [], catalogs);
    await configuration.save(settingsPreview.change, current.hash, settingsPreview.configuration.hash, randomUUID(), [], undefined,
      { previewSha256: configurationPreviewSha256(settingsPreview), settingsHash: settings.hash, catalogs });
    const saved = (await configuration.executionSettingsHistory())[0]!, revision = (await configuration.current())!;
    choice = { configurationHash: revision.hash, projectId, source: saved.source };
    const instance = brain;
    return { ...old, repo: repository, brain: instance, proofs, provenance, configuration, conversations, turnRoot,
      conversationRoot, schedulerPath, plannerMasterId: masterId, proposal, saved, profile, settings, failures, calls, taskRuntimeCalls: old.calls, wire, catalog: hostCatalog,
      setChoice: (next: Task3PlannerChoice) => { choice = next; }, getChoice: () => structuredClone(choice!), fallbacks: () => fallbacks,
      reopen: () => new Task3PlannerSourceProvenance({ configuration, proofs, conversations, turnRoot, masterId, choice: async () => { throw Error("current choice unavailable"); } }),
      finish: async (text = task3PlannerInput(saved, mode === "foreign-checkout" ? "other-project" : "docs-project", "文書を一件修正してください。"), requestId?: string) => {
        planningRequestId = requestId;
        assert.equal((await instance.send({ text })).acked, true);
        for await (const event of instance.events()) if (event.kind === "turnEnd") { assert.equal(event.ok, true); return JSON.parse(await readFile(wire, "utf8")); }
        assert.fail("turn did not finish");
      },
      proofNames: () => readdir(proofs.root),
      close: async () => { await instance.stop(); await old.close(); } };
  } catch (error) { await brain?.stop(); await old.close(); throw error; }
}
