import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { WebSocket } from "ws";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";

test("indexed startup connects its exact V2 Review participant once and retains provider admission hold", { timeout: 300_000 }, async t => {
  if (process.platform !== "win32") { t.skip("native indexed startup needs Windows"); return; }
  const f = await indexedStartupFixture(); let server: Awaited<ReturnType<typeof f.launch>> | null = null, success = false;
  try {
    const accountRef = await f.project.accountReference("openai", "private-startup-fixture");
    const catalog = savedSetupCodexCatalog([f.config.astra.model, f.config.sol.model].map(model =>
      ({ model, efforts: ["medium"], inputModalities: ["text"] })), new Date().toISOString(), accountRef);
    const apply = async (change: unknown) => {
      const current = (await f.manager.current())!, preview = await f.manager.preview(change, current.hash, [catalog]);
      await f.manager.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
    };
    for (const [role, model] of [["coordinator", f.config.astra.model], ["implementer", f.config.sol.model]] as const) {
      await apply({ kind: "register_profile", profile: { id: role, version: 1, adapterId: catalog.adapterId,
        adapterVersion: catalog.adapterVersion, providerId: "openai", accountRef, model, effort: "medium", requiredInputModalities: ["text"] } });
      const current = (await f.manager.current())!;
      if (current.schema !== "negi-project-configuration/2") throw Error("registry missing");
      const profile = current.modelRegistry.profiles.find(p => p.id === role)!;
      await apply({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role,
        profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash } });
    }
    await f.prepare();
    // Maintenance may inspect the saved setup, but cannot bootstrap Knowledge.
    await assert.rejects(lstat(f.bundle.knowledge.storageRoot), { code: "ENOENT" });
    server = await f.launch({ mode: "indexed", maintenance: true, env: { NEGI_VERSIONED_TASKS: "saved-setup/1" } });
    assert.equal((await fetch(server.base + "/api/knowledge", { headers: server.headers })).status, 503);
    await assert.rejects(lstat(f.bundle.knowledge.storageRoot), { code: "ENOENT" });
    assert.equal((await server.messages()).length, 0);
    await server.stop(); server = null;
    const built = process.env.NEGI_MODEL_STARTUP_BUILT === "1", calls = join(f.root, "review-connect-calls.jsonl");
    await writeFile(calls, "");
    const serviceModule = pathToFileURL(resolve(built ? "dist/server/server/orchestration/taskService.js" : "src/server/orchestration/taskService.ts")).href;
    server = await f.launch({ mode: "indexed", built, env: { NEGI_VERSIONED_TASKS: "saved-setup/1" }, preload:
      `import { LocalTaskService } from ${JSON.stringify(serviceModule)};\nimport { appendFileSync } from 'node:fs';\n` +
      `const connect=LocalTaskService.prototype.connectReviews;LocalTaskService.prototype.connectReviews=function(...args){appendFileSync(${JSON.stringify(calls)},'connected\\n');return connect.apply(this,args)};\n` });
    await server.until(s => Boolean(s.startupError));
    assert.equal((await server.status()).executionHeld, true);
    assert.equal((await readFile(calls, "utf8")).trim().split("\n").length, 1, "required initial connection occurs exactly once");
    assert.equal((await server.messages()).some(q => ["thread/start", "thread/resume", "turn/start"].includes(q.method)), false);
    assert.equal((await fetch(server.base + "/api/knowledge")).status, 401);
    const knowledge = await fetch(server.base + "/api/knowledge", { headers: server.headers });
    assert.equal(knowledge.status, 200); assert.deepEqual(await knowledge.json(), []);
    const page = await fetch(server.base + "/knowledge", { headers: server.headers });
    assert.equal(page.status, 200); assert.doesNotMatch(await page.text(), /新しい作業への自動参照は準備中/);
    const key = await lstat(join(f.bundle.knowledge.storageRoot, "server-signing-key"));
    assert.equal(key.isFile(), true); assert.equal(key.size, 32);
    success = true;
  } finally { await server?.stop(); if (!success) t.diagnostic("Retained Review startup fixture: " + f.root); await f.close(!success); }
});

// Normal compiled/source index, authenticated HTTP and real Windows Job worker.
// The provider is a synthetic process; this is not real-model acceptance.
test("indexed Task model selection reaches two contained workers and preserves observations on restart", { timeout: 1_800_000 }, async t => {
  if (process.platform !== "win32") { t.skip("native indexed workers need Windows"); return; }
  const f = await indexedStartupFixture();
  let server: Awaited<ReturnType<typeof f.launch>> | null = null, socket: WebSocket | null = null, success = false;
  const progressFile = process.env.NEGI_MODEL_STARTUP_EVIDENCE;
  const evidence: Record<string, unknown> = { fixture: f.root, syntheticProvider: true, steps: [] };
  const steps = evidence.steps as unknown[];
  const record = async (step: string, detail: unknown = null) => {
    steps.push({ step, detail, at: new Date().toISOString() });
    t.diagnostic(step);
    if (progressFile) await writeFile(progressFile, JSON.stringify(evidence, null, 2));
  };
  const launch = () => f.launch({ mode: "indexed", built: process.env.NEGI_MODEL_STARTUP_BUILT === "1", env: { NEGI_VERSIONED_TASKS: "saved-setup/1" } });
  const post = async (path: string, body: unknown) => {
    const response = await fetch(server!.base + path, { method: "POST", headers: { ...server!.headers, origin: server!.base,
      "content-type": "application/json" }, body: JSON.stringify(body) });
    const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value;
  };
  const get = async (path: string) => {
    const response = await fetch(server!.base + path, { headers: server!.headers });
    const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value;
  };
  try {
    const accountRef = await f.project.accountReference("openai", "private-startup-fixture");
    const models = [f.config.astra.model, f.config.sol.model].map(model => ({ model, efforts: ["medium"], inputModalities: ["text"] }));
    models.push({ model: "future-task-worker", efforts: ["future-strength"], inputModalities: ["text"] });
    const catalog = savedSetupCodexCatalog(models, new Date().toISOString(), accountRef);
    const apply = async (change: unknown) => {
      const current = (await f.manager.current())!, preview = await f.manager.preview(change, current.hash, [catalog]);
      await f.manager.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
    };
    for (const [id, model, effort] of [["coordinator", f.config.astra.model, "medium"],
      ["implementer", f.config.sol.model, "medium"], ["future-implementer", "future-task-worker", "future-strength"]]) {
      await apply({ kind: "register_profile", profile: { id, version: 1, adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion,
        providerId: "openai", accountRef, model, effort, requiredInputModalities: ["text"] } });
      if (id === "future-implementer") continue;
      const current = (await f.manager.current())!; assert.equal(current.schema, "negi-project-configuration/2");
      if (current.schema !== "negi-project-configuration/2") throw Error("registry missing");
      const profile = current.modelRegistry.profiles.find(p => p.id === id)!;
      await apply({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role: id,
        profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash } });
    }
    const configuration = (await f.manager.current())!;
    await f.prepare();
    await writeFile(f.providerState, JSON.stringify({ accountId: "private-startup-fixture", models, workerFixture: true,
      threads: {}, nextThread: 0, nextTurn: 0, proposal: { profile_id: configuration.projects[0].executionId, task: f.fields } }));
    server = await launch(); await server.until(s => s.executionHeld === false);
    await record("normal indexed startup ready", { pid: server.child.pid, base: server.base });
    const registrations: { runId: string; configSha256: string; saved: Buffer; journal: Buffer; outputDir: string; settings: unknown }[] = [];
    for (const override of [false, true]) {
      const events: { type: string; event?: { kind: string }; requestId?: string; accepted?: boolean; reason?: string; text?: string }[] = [];
      socket = new WebSocket(server.base.replace("http:", "ws:") + "/ws", { headers: server.headers });
      socket.on("message", raw => events.push(JSON.parse(String(raw))));
      await new Promise<void>((accept, reject) => { socket!.once("open", accept); socket!.once("error", reject); });
      const plannerRequestId = randomUUID();
      socket.send(JSON.stringify({ type: "chatSend", id: "negi-master", text: override ? "今回だけ別の実装担当を選べる契約案を作ってください。" : "新しい文書の契約案を作ってください。", requestId: plannerRequestId }));
      const plannerDeadline = Date.now() + 180_000;
      while (!events.some(e => e.type === "chatEvent" && e.event?.kind === "turnEnd")) {
        const rejected = events.find(e => e.type === "chatSendResult" && e.requestId === plannerRequestId && e.accepted === false);
        if (rejected) { await record("planner input not sent", { override, reason: rejected.reason }); assert.fail(rejected.reason ?? "planner input rejected"); }
        assert.ok(Date.now() < plannerDeadline, "planner turn timeout"); await new Promise(r => setTimeout(r, 250));
      }
      const state = JSON.parse(await readFile(f.providerState, "utf8"));
      assert.equal(state.toolReply.result.success, true, JSON.stringify(state.toolReply));
      const draft = JSON.parse(state.toolReply.result.contentItems[0].text);
      assert.equal(draft.executionStarted, false);
      socket.close(); socket = null;
      const selection = await get(`/api/task-plans/v2/${draft.draftId}/models`);
      const choice = selection.choices.find((p: { profileId: string }) => p.profileId === "future-implementer"); assert.ok(choice);
      const reviewed = await post(`/api/task-plans/v2/${draft.draftId}/preview`, override ? { implementerOverride: {
        profileId: choice.profileId, profileVersion: choice.profileVersion, profileHash: choice.profileHash } } : {});
      const confirmed = await post(`/api/task-plans/v2/${draft.draftId}/confirm`, { expectedPreviewSha256: reviewed.previewSha256 });
      assert.equal(confirmed.executionStarted, false); assert.equal(confirmed.registered, true);
      const registrationPath = join(f.project.root, "task-state", "versioned-tasks", draft.runId, "registration.json");
      const saved = await readFile(registrationPath), run = JSON.parse(saved.toString("utf8"));
      const expected = { providerId: "openai", model: override ? "future-task-worker" : f.config.sol.model, effort: override ? "future-strength" : "medium" };
      assert.equal(run.config.binding.roles.implementer.profile.model, expected.model);
      assert.equal(run.config.binding.roles.implementer.selectionSource, override ? "task" : "global");
      const before = await get(`/api/tasks/${draft.runId}`);
      assert.deepEqual(before.implementerSettings, { requested: expected, observed: null, status: "not_observed" });
      await record("registered without worker", { runId: draft.runId, expected });
      await post(`/api/tasks/${draft.runId}/start`, { configSha256: before.configSha256, requestId: randomUUID() });
      let terminal;
      // Observation includes terminal publication after the fixed five-minute
      // execution contract. It never changes the Task limit or redispatches.
      const workerDeadline = Date.now() + 600_000;
      for (;;) {
        const response = await fetch(server.base + `/api/tasks/${draft.runId}`, { headers: server.headers }), view = await response.json();
        evidence.latestWorkerView = { runId: draft.runId, statusCode: response.status, status: view.status, live: view.live,
          completionPending: view.completionPending, error: view.error, implementerSettings: view.implementerSettings, at: new Date().toISOString() };
        if (progressFile) await writeFile(progressFile, JSON.stringify(evidence, null, 2));
        if (response.status === 409) {
          assert.ok(Date.now() < workerDeadline, "worker observation timeout during authenticated read");
          await new Promise(r => setTimeout(r, 1500)); continue;
        }
        assert.equal(response.status, 200, JSON.stringify(view));
        if (!view.live && !view.completionPending && !["queued", "ready_for_worker"].includes(view.status)) { terminal = view; break; }
        assert.ok(Date.now() < workerDeadline, "worker terminal timeout"); await new Promise(r => setTimeout(r, 1500));
      }
      assert.equal(terminal.status, "ready_for_review", JSON.stringify(terminal));
      assert.equal(terminal.verificationOutcome, "passed"); assert.ok(terminal.reviewId); assert.equal(terminal.acceptedBy, null);
      assert.deepEqual(terminal.implementerSettings, { requested: expected, observed: expected, status: "observed" });
      assert.equal(await readFile(join(run.config.checkout, "docs/result.txt"), "utf8"), "indexed fixture " + expected.model + "\n");
      const wire = await server.messages(), workers = wire.filter(q => q.method === "thread/start" && q.params.sandbox === "workspace-write");
      const worker = workers.at(-1); assert.equal(worker.params.model, expected.model); assert.equal(worker.params.config.model_reasoning_effort, expected.effort);
      assert.equal(worker.params.cwd, run.config.checkout);
      assert.equal(workers.length, registrations.length + 1, "each explicit Task starts exactly one worker");
      registrations.push({ runId: draft.runId, configSha256: before.configSha256, saved,
        journal: await readFile(join(run.config.outputDir, "run.jsonl")), outputDir: run.config.outputDir, settings: terminal.implementerSettings });
      await record("contained worker verified with authenticated observation", { runId: draft.runId, settings: terminal.implementerSettings, reviewId: terminal.reviewId });
    }
    const wireBeforeRestart = await server.messages();
    assert.equal(wireBeforeRestart.filter(q => q.method === "turn/start").length, 4, "two planners and two workers only");
    await server.stop(); server = null;
    server = await launch(); await server.until(s => s.executionHeld === false);
    for (const original of registrations) {
      const reopened = await get(`/api/tasks/${original.runId}`);
      assert.equal(reopened.status, "ready_for_review"); assert.equal(reopened.verificationOutcome, "passed"); assert.ok(reopened.reviewId);
      assert.deepEqual(reopened.implementerSettings, original.settings); assert.equal(reopened.canStart, false);
      assert.deepEqual(await readFile(join(f.project.root, "task-state", "versioned-tasks", original.runId, "registration.json")), original.saved);
      assert.deepEqual(await readFile(join(original.outputDir, "run.jsonl")), original.journal);
    }
    assert.equal((await server.messages()).filter(q => q.method === "turn/start").length, 0, "restart observes without redispatch");
    evidence.registrations = registrations.map(({ runId, saved, journal, settings }) => ({ runId, settings,
      registrationSha256: createHash("sha256").update(saved).digest("hex"), journalSha256: createHash("sha256").update(journal).digest("hex") }));
    await record("restart preserves both fixed profiles and signed records without any model turn");
    success = true;
  } finally {
    socket?.close(); await server?.stop();
    if (!success && progressFile && server) await writeFile(progressFile + ".server.log", server.output());
    if (!success) await record("failed fixture retained", { fixture: f.root });
    await f.close(!success);
  }
});
