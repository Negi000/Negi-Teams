import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { task3PlannerOwnerFixture } from "./helpers/task3PlannerOwnerFixture.ts";
import { Task3PlannerSession, createCodexTask3PlannerAdapter } from "../src/server/orchestration/task3PlannerSession.ts";
import { registerTask3PlannerOwner, task3PlannerMasterId } from "../src/server/orchestration/task3PlannerOwners.ts";
import { Task3PlannerSourceProvenance } from "../src/server/orchestration/task3PlannerSourceProvenance.ts";
import { task3PlannerTools } from "../src/server/orchestration/task3PlannerTools.ts";
import { MasterConversationInventory } from "../src/server/orchestration/masterConversationInventory.ts";
import type { MasterBrain, MasterEvent } from "../src/server/master/brain.ts";

function idleAdapter() {
  let ended = false, wake: (() => void) | null = null, sends = 0; const queue: MasterEvent[] = [];
  const push = (event: MasterEvent) => { queue.push(event); wake?.(); wake = null; };
  const end = () => { ended = true; wake?.(); wake = null; };
  const brain: MasterBrain = { id: "codex", capabilities: { partialText: false, thinking: false, permissionPrompt: false, askUserQuestion: false,
    interrupt: true, resume: false, cost: false, contextPct: false, images: false },
    async start(options) { push({ kind: "session", sessionId: "synthetic-idle", model: options.model, apiKeySource: null, mcpServers: [], capabilities: [] }); },
    async send() { sends++; return { acked: true }; }, async answer() {}, sessionId: () => "synthetic-idle", pid: null, unsupported: [], async interrupt() {}, async stop() { end(); },
    async *events() { while (!ended || queue.length) { if (queue.length) yield queue.shift()!; else await new Promise<void>(resolve => { wake = resolve; }); } } };
  return { brain, push, end, sends: () => sends };
}

test("registered project planner owners use their saved models and scoped tools, retaining signed offline-readable sources", async () => {
  const f = await task3PlannerOwnerFixture(), sessions: Task3PlannerSession[] = [];
  try {
    const reader = new Task3PlannerSourceProvenance({ configuration: f.configuration, proofs: f.proofs, conversations: f.conversations("master"),
      projectConversations: f.conversations, turnRoot: f.ownerTurnRoot, masterId: "master", choice: async () => { throw Error("historical reader"); } });
    const observed: { project: string; model: string; master: string; thread: string }[] = [], retained: { reference: string; value: string }[] = [];
    for (const projectId of ["docs-project", "other-project"]) {
      let writable = true;
      const events: unknown[] = [], session = await Task3PlannerSession.open({ ...await f.sessionOptions(projectId),
        assertWritable: () => { if (!writable) throw Error("synthetic host hold"); }, onEvent: event => events.push(event) });
      sessions.push(session); await session.start(); assert.equal(session.status().state, "ready");
      assert.equal(session.masterId, task3PlannerMasterId(projectId));
      const requestId = randomUUID(), userText = "文書修正の計画案だけを保存し、準備や実行はまだ行わないでください。";
      const withGuidance = projectId === "docs-project";
      const ack = await session.send(requestId, userText, withGuidance);
      assert.deepEqual(await ack.completion, { state: "completed", executionStarted: false }); assert.equal(session.status().state, "ready");
      const context = f.contexts.at(-1)!, messages = await f.messages(f.wires.length - 1), responses = messages.filter(row => !row.method && typeof row.id === "string" && row.id.startsWith("tool-"));
      assert.equal(responses.length, 3); for (const reply of responses) assert.equal(reply.result.success, true, JSON.stringify(reply));
      const list = JSON.parse(responses[0].result.contentItems[0].text);
      assert.deepEqual(list.projects.map((row: { id: string }) => row.id), [context.pin.project.executionId]);
      const execution = list.projects[0].execution;
      assert.deepEqual(execution.configuredTools, context.pin.policy.tools);
      assert.deepEqual(execution.hostChecks, context.pin.policy.verificationRequirements);
      const ids = execution.steps.map((step: { id: string }) => step.id);
      assert.deepEqual([...ids].sort(), context.pin.workflow.steps.map(step => step.id).sort());
      for (const step of context.pin.workflow.steps) {
        for (const dependency of step.dependsOn) assert.ok(ids.indexOf(dependency) < ids.indexOf(step.id));
      }
      assert.match(execution.guidance, /固定検証は作業結果が返った後にホスト側で実行/);
      const view = JSON.parse(responses[2].result.contentItems[0].text); assert.equal(view.saved, true); assert.equal(view.executionStarted, false);
      const saved = await reader.savedSource(view.plannerEvidenceRef), data = saved.receipt.data;
      const input = JSON.parse(await readFile(data.context.requestRef.split("#sha256=")[0]!, "utf8")).text as string;
      assert.equal(input.endsWith(userText), true);
      assert.equal(input.includes("後で承認された場合に担当が行う作業"), withGuidance);
      retained.push({ reference: view.plannerEvidenceRef, value: JSON.stringify(saved) });
      assert.equal(data.projectId, projectId); assert.equal(data.planner.masterId, session.masterId);
      assert.equal(data.observation.model, context.pin.binding.profile.model); assert.equal(data.observation.cwd, context.pin.project.preview.settings.repository);
      assert.equal(data.observation.threadId, "thread-" + session.masterId); assert.equal(saved.inputSchema, "negi-task3-planner-input/2");
      observed.push({ project: projectId, master: session.masterId, model: data.observation.model, thread: data.observation.threadId });
      const sourceBytes = await readFile(join(f.proofs.root, "task-planner-" + saved.receipt.id + ".json"));
      assert.equal(createHash("sha256").update(sourceBytes).digest("hex"), view.plannerEvidenceRef.split("#sha256=")[1]);
      const tools = task3PlannerTools(context, f.knowledge.root);
      assert.equal((await tools.invoke({ tool: "negi_list_projects", arguments: {} })).success, false, "outside original lease");
      await context.withModelGeneration(async () => {
        assert.equal((await tools.invoke({ tool: "negi_read_project", arguments: { profile_id: "foreign-project" } })).success, false);
        assert.equal((await tools.invoke({ tool: "negi_propose_task", arguments: f.proposal })).success, false);
        writable = false;
        try {
          assert.equal((await tools.invoke({ tool: "negi_list_projects", arguments: {} })).success, false);
          await assert.rejects(context.admission.reserve({} as never), /synthetic host hold/);
        } finally { writable = true; }
      });
      assert.equal((await f.stage.audit()).state, "clean"); assert.equal((await f.runtime.audit()).state, "clean");
      await f.conversations("master").assertStartupSafe(f.repo);
      const turnsBefore = await readdir(f.ownerTurnRoot), wireBefore = await readFile(f.wires.at(-1)!);
      writable = false; await assert.rejects(session.send(randomUUID(), "保留中の送信は禁止"), /synthetic host hold/);
      await assert.rejects(context.withModelGeneration(async () => {}), /synthetic host hold/); writable = true;
      assert.equal(session.status().state, "ready");
      await assert.rejects(session.send(requestId, "再送禁止")); assert.equal(session.status().state, "held");
      assert.deepEqual(await readdir(f.ownerTurnRoot), turnsBefore); assert.deepEqual(await readFile(f.wires.at(-1)!), wireBefore);
      assert.deepEqual(await reader.savedSource(view.plannerEvidenceRef), saved);
      await session.stop();
    }
    assert.notEqual(observed[0]!.master, observed[1]!.master); assert.notEqual(observed[0]!.thread, observed[1]!.thread);
    assert.equal(observed[0]!.model, "fixture-task3-model"); assert.equal(observed[1]!.model, "fixture-task3-model-next");
    assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 });
    const originalContext = f.contexts[0]!; let launches = 0;
    const adapter = createCodexTask3PlannerAdapter(originalContext, { executable: process.execPath, turnTimeoutMs: 1000,
      launch: () => { launches++; throw Error("unexpected production launch"); }, accountReference: async () => f.catalog.accountRef,
      taskTools: task3PlannerTools(originalContext, f.knowledge.root) });
    try { await assert.rejects(adapter.start({ cwd: f.repo, model: originalContext.pin.binding.profile.model, permissionMode: "plan", systemPrompt: null,
      controlMcp: null, mcpConfigPath: null, resumeSessionId: null, extraArgs: [] }), /tool|policy|隔離|制限|登録/i); }
    finally { await adapter.stop(); }
    assert.equal(launches, 0);
    // A new configuration keeps the same project owner. It must hold against
    // that owner's original signed conversation BEFORE launching a provider.
    const current = (await f.configuration.current())!, project = current.projects.find(row => row.id === "docs-project")!;
    const update = await f.configuration.preview({ kind: "upsert", settings: { ...project.preview.settings, title: "Updated project title" } }, current.hash);
    await f.configuration.save(update.change, current.hash, update.configuration.hash, randomUUID());
    const oldWire = await readFile(f.wires[0]!), changed = await Task3PlannerSession.open(await f.sessionOptions("docs-project")); sessions.push(changed);
    assert.equal(changed.masterId, observed[0]!.master);
    await assert.rejects(changed.start(), /保存済みの会話と担当設定が異なります/); assert.equal(changed.status().state, "held");
    assert.deepEqual(await readFile(f.wires[0]!), oldWire);
    for (const original of retained) assert.equal(JSON.stringify(await reader.savedSource(original.reference)), original.value);
    for (const mode of ["exit", "eof", "error"] as const) {
      const idle = idleAdapter(), owner = await Task3PlannerSession.open({ ...await f.sessionOptions("other-project"), createAdapter: () => idle.brain }); sessions.push(owner);
      await owner.start(); assert.equal(owner.status().state, "ready");
      if (mode === "exit") idle.push({ kind: "exit", code: 1, signal: null });
      else if (mode === "error") idle.push({ kind: "notice", level: "error", text: "synthetic lost connection" }); else idle.end();
      await new Promise(resolve => setImmediate(resolve)); assert.equal(owner.status().state, "held");
      await assert.rejects(owner.send(randomUUID(), "ended adapter"), /not ready/); assert.equal(idle.sends(), 0); await owner.stop();
    }
    const sourceAdmission = f.configuration.withSavedExecutionSettings.bind(f.configuration), idle = idleAdapter();
    const failedRelease = await Task3PlannerSession.open({ ...await f.sessionOptions("other-project"), createAdapter: () => idle.brain });
    try {
      f.configuration.withSavedExecutionSettings = async (input, operation) => { await sourceAdmission(input, operation); throw Error("fixture source release unconfirmed"); };
      await assert.rejects(failedRelease.start(), /source lease release unconfirmed/);
      f.configuration.withSavedExecutionSettings = sourceAdmission;
      await assert.rejects(failedRelease.stop(), /source lease release unconfirmed/); assert.equal(failedRelease.status().state, "held");
    } finally { f.configuration.withSavedExecutionSettings = sourceAdmission; await failedRelease.stop().catch(() => {}); }
  } finally { for (const session of sessions) await session.stop(); await f.close(); }
});

test("planner owner registration reuses only indexed owners and never adopts stray directories", async () => {
  const f = await task3PlannerOwnerFixture();
  try {
    const input = { root: f.ownerRoot, originalMasterId: "master", projectId: "docs-project" };
    assert.equal((await registerTask3PlannerOwner(input)).created, true);
    assert.equal((await registerTask3PlannerOwner(input)).created, false);
    const stray = join(f.ownerRoot, "masters", task3PlannerMasterId("other-project")); await mkdir(stray); await writeFile(join(stray, "keep"), "retained");
    const database = await readFile(f.stage.databasePath);
    await assert.rejects(registerTask3PlannerOwner({ ...input, projectId: "other-project" }));
    assert.equal(await readFile(join(stray, "keep"), "utf8"), "retained"); assert.deepEqual(await readFile(f.stage.databasePath), database);
  } finally { await f.close(); }
});

test("stop or host hold during registered-owner startup prevents adapter creation and provider launch", async () => {
  const f = await task3PlannerOwnerFixture(); let release!: () => void;
  const audit = MasterConversationInventory.prototype.audit;
  try {
    for (const mode of ["stop", "host-hold"]) {
    let entered!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }), inside = new Promise<void>(resolve => { entered = resolve; });
    let intercepted = false;
    MasterConversationInventory.prototype.audit = async function () {
      if (!intercepted && this.databasePath === f.stage.databasePath) { intercepted = true; entered(); await gate; }
      return audit.call(this);
    };
    let creates = 0, writable = true; const session = await Task3PlannerSession.open({ ...await f.sessionOptions("docs-project"),
      assertWritable: () => { if (!writable) throw Error("synthetic startup hold"); }, createAdapter: context => { creates++; return f.createAdapter(context); } });
    const started = assert.rejects(session.start(), mode === "stop" ? /interrupted/ : /synthetic startup hold/); await inside; let stopped = false;
    if (mode === "stop") {
      const stopping = session.stop().then(() => { stopped = true; });
      await new Promise(resolve => setImmediate(resolve)); assert.equal(stopped, false);
      release(); await started; await stopping;
    } else { writable = false; release(); await started; await session.stop(); }
    assert.equal(creates, 0); assert.equal(session.status().state, "held");
    await f.configuration.withSavedExecutionSettings(await f.choice("docs-project"), async () => {});
    assert.throws(() => session.start(), /already attempted/);
    }
  } finally { MasterConversationInventory.prototype.audit = audit; release?.(); await f.close(); }
});
