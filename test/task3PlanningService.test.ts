import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sameTask3PlannerProject } from "../src/server/orchestration/task3PlannerGeneration.ts";
import { Task3PlannerSession } from "../src/server/orchestration/task3PlannerSession.ts";
import { openTask3AuthoringStartup } from "../src/server/orchestration/task3AuthoringStartup.ts";
import { createTask3PlanningHttp } from "../src/server/orchestration/task3PlanningHttp.ts";
import { createTask3AuthoringHttp } from "../src/server/orchestration/task3AuthoringHttp.ts";
import { Task3PlanningRequests } from "../src/server/orchestration/task3PlanningRequests.ts";
import { Task3PlanningService } from "../src/server/orchestration/task3PlanningService.ts";
import { MasterConversationInventory } from "../src/server/orchestration/masterConversationInventory.ts";
import { task3BridgeImagePath, task3PlanningHoldMessages, type Task3PlanningHostHold, type Task3PlanningRequest, type Task3PlanningStatus } from "../src/shared/task3Planning.ts";
import { task3OverviewPageHtml } from "../src/server/orchestration/task3OverviewPage.ts";
import { task3PlannerOwnerFixture } from "./helpers/task3PlannerOwnerFixture.ts";
import { residentTask3PlanningCatalog } from "../src/server/orchestration/codexExecutionCatalog.ts";
import { createExecutionRoleBinding } from "../src/server/orchestration/executionAssignment.ts";
import { createExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
import { configurationPreviewSha256 } from "../src/server/orchestration/savedProjectConfigurationEvidence.ts";
import type { MasterBrainInput } from "../src/server/master/brain.ts";
import { tinyBridgePng } from "./helpers/fileBridgePng.ts";

async function terminal(service: NonNullable<Awaited<ReturnType<typeof openTask3AuthoringStartup>>["planningService"]>, requestId: string) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const status = await service.status(requestId); assert.ok(status);
    if (!["received", "starting", "running"].includes(status.phase)) return status;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail("owned planning request did not reach an observable retained state");
}
const requestRoot = (f: Awaited<ReturnType<typeof task3PlannerOwnerFixture>>) => join(f.configuration.setup.root, "authoring", "task3-planning-requests");

test("historical planning readers overlap, drain failures, and never resend a completed request", { timeout: 180_000 }, async () => {
  const f = await task3PlannerOwnerFixture();
  const startup = await openTask3AuthoringStartup({ configuration: f.configuration, conversations: f.conversations("master"),
    turnRoot: f.ownerTurnRoot, masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {},
    planning: { root: f.ownerRoot, conversations: f.conversations, createAdapter: f.createAdapter } });
  const sources = startup.planner.sourcesForPlanningRequest.bind(startup.planner);
  let release = () => {}, closed = false, reading: Promise<unknown> | undefined;
  try {
    const project = (await startup.planningService!.catalog()).projects.find(row => row.id === "docs-project")!;
    const request = { requestId: randomUUID(), projectId: project.id, selectionId: project.choices[0]!.id, text: "履歴読取の検証です。" };
    await startup.planningService!.submit(request);
    const done = await terminal(startup.planningService!, request.requestId); assert.equal(done.phase, "completed");
    await startup.close(); closed = true;
    const wireBefore = await Promise.all(f.wires.map(path => readFile(path)));
    let mode: "overlap" | "turn-failure" | "source-failure" = "overlap", turnStarted = false, sourceStarted = false;
    let finishTurn!: () => void, finishSources!: () => void, finishTurnClose!: () => void;
    let turnEntered = new Promise<void>(resolve => { finishTurn = resolve; });
    let sourceEntered = new Promise<void>(resolve => { finishSources = resolve; });
    let turnClosed = new Promise<void>(resolve => { finishTurnClose = resolve; });
    let unblock = Promise.resolve();
    const reset = () => {
      turnStarted = sourceStarted = false;
      turnEntered = new Promise<void>(resolve => { finishTurn = resolve; });
      sourceEntered = new Promise<void>(resolve => { finishSources = resolve; });
      turnClosed = new Promise<void>(resolve => { finishTurnClose = resolve; });
      unblock = new Promise<void>(resolve => { release = resolve; });
    };
    startup.planner.sourcesForPlanningRequest = async (...args) => {
      sourceStarted = true; finishSources(); await unblock;
      const result = await sources(...args);
      if (mode === "source-failure") throw Error("source closing audit failed");
      return result;
    };
    const service = await Task3PlanningService.open({ configuration: f.configuration, planner: startup.planner, hostHold: () => null,
      createSession: async () => { assert.fail("a historical read must not start a session"); },
      conversations: masterId => {
        const authority = f.conversations(masterId), read = authority.recordedTurn.bind(authority);
        authority.recordedTurn = async (...args) => {
          turnStarted = true; finishTurn();
          try {
            const result = await read(...args);
            if (mode === "turn-failure") throw Error("turn closing audit failed");
            return result;
          } finally { finishTurnClose(); }
        };
        return authority;
      } });
    for (mode of ["overlap", "turn-failure", "source-failure"] as const) {
      reset(); let settled = false;
      const pending = service.status(request.requestId).finally(() => { settled = true; });
      reading = pending;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("historical readers failed to overlap and close")), 30_000);
        void Promise.all([turnEntered, sourceEntered, turnClosed]).then(() => { clearTimeout(timer); resolve(); }, reject);
      });
      assert.equal(turnStarted && sourceStarted, true);
      // In the failure case, the other reader is still owned until it closes.
      await new Promise(resolve => setTimeout(resolve, 25)); assert.equal(settled, false);
      release();
      const result = await pending;
      reading = undefined;
      if (mode === "overlap") assert.deepEqual(result, done);
      else { assert.equal(result?.phase, "needs-reconciliation"); assert.equal(result?.text, ""); assert.deepEqual(result?.draftIds, []); }
    }
    startup.planner.sourcesForPlanningRequest = sources;
    assert.deepEqual(await service.status(request.requestId), done);
    assert.equal(f.contexts.length, 1); assert.deepEqual(await Promise.all(f.wires.map(path => readFile(path))), wireBefore);
    await service.seal(); await service.drain();
  } finally {
    release(); await reading?.catch(() => {}); startup.planner.sourcesForPlanningRequest = sources;
    if (!closed) await startup.close(); await f.close();
  }
});

test("subscription planning can use a new worker model after a finished request while keeping the original plan", { timeout: 240_000 }, async () => {
  const f = await task3PlannerOwnerFixture(undefined,undefined,{stableProposal:true});
  let accountReady = false;
  const options = { configuration: f.configuration, conversations: f.conversations("master"),
    turnRoot: f.ownerTurnRoot, masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {}, planning: {
      root: f.ownerRoot, conversations: f.conversations, createAdapter: f.createAdapter, subscription: {
        status: () => ({ phase: "ready", account: "chatgpt", plan: null, models: [], login: null, smoke: null, message: null,
          taskExecutionEnabled: false, selectedAccount: accountReady ? { ready: true, selectionRef: "fixture" } : undefined }),
        withSelectedAccount: operation => Promise.resolve().then(() => operation({ schema: "negi-managed-subscription-task-account/1" }, new AbortController().signal)),
      },
    } } satisfies Parameters<typeof openTask3AuthoringStartup>[0];
  let startup = await openTask3AuthoringStartup(options),service=startup.planningService!;
  const projectId = "docs-project";
  const choice = async () => (await service.catalog()).projects.find(project => project.id === projectId)!.choices[0]!;
  const submit = (selectionId: string, text: string) => ({ requestId: randomUUID(), projectId, selectionId, text });
  const { schema: _schema, state: _state, hash: _hash, ...initial } = f.settings;
  async function switchRole(settings: typeof f.settings, roleId: string) {
    const prior = settings.bindings.find(row => row.scope.kind === "global" && row.role.id === roleId)!;
    const profile = settings.profiles.find(row => row.model === "fixture-task3-model-next")!;
    const binding = createExecutionRoleBinding({ id: prior.id, version: prior.version + 1, scope: prior.scope, role: prior.role, profile });
    const { schema: _schema, state: _state, hash: _hash, ...base } = settings;
    const next = createExecutionSettings({ ...base, version: settings.version + 1, previousSettingsHash: settings.hash,
      bindings: [...settings.bindings, binding], selectedBindings: settings.selectedBindings.map(row => row.id === binding.id ?
        { id: binding.id, version: binding.version, hash: binding.hash } : row) });
    const current = (await f.configuration.current())!;
    const preview = await f.configuration.preview({ kind: "prepare_execution_settings", settings: next }, current.hash, [], initial.catalogs);
    await f.configuration.save(preview.change, current.hash, preview.configuration.hash, randomUUID(), [], undefined,
      { previewSha256: configurationPreviewSha256(preview), settingsHash: next.hash, catalogs: initial.catalogs });
    return next;
  }
  try {
    const first = submit((await choice()).id, "文書を確認してください。");
    assert.equal((await service.catalog()).unavailableReason, "subscription-held");
    await assert.rejects(service.submit(first), { status: 503, message: task3PlanningHoldMessages["subscription-held"], notAccepted: true });
    assert.equal(await service.status(first.requestId), null);
    assert.equal(f.contexts.length, 0);
    accountReady = true;
    await service.submit(first);
    const old = await terminal(service, first.requestId);
    assert.equal(old.phase, "completed");

    const nextSettings = await switchRole(f.settings, "document-author");
    const switched = await choice();
    assert.notEqual(switched.id, first.selectionId);
    assert.equal(switched.handoffRequired, false);
    assert.equal(switched.model, "fixture-task3-model");
    const second = submit(switched.id, "別の文書を確認してください。");
    await service.submit(second);
    const current = await terminal(service, second.requestId);
    assert.equal(current.phase, "completed");
    const records = await Task3PlanningRequests.open(requestRoot(f));
    assert.equal((await records.read(second.requestId))?.previousRequestId, first.requestId);
    assert.equal((await records.read(second.requestId))?.choice.source.settingsHash, nextSettings.hash);
    assert.deepEqual(await service.status(first.requestId), old);
    const models = await Promise.all([old, current].map(async plan => {
      const draft = await startup.authoring.planner.recoverDraft(plan.draftIds[0]!);
      const saved = draft?.original;
      assert.ok(saved);
      const selected = saved.settings.selectedBindings.find(row => row.id === "global-document-author")!;
      return saved.settings.bindings.find(row => row.hash === selected.hash)?.profile.model;
    }));
    assert.deepEqual(models, ["fixture-task3-model", "fixture-task3-model-next"]);

    await startup.close();
    const beforeCli=(await f.configuration.current())!,project=beforeCli.projects.find(row=>row.id===projectId)!;
    const executable=join(f.configuration.setup.root,"..","updated-cli.exe");await writeFile(executable,"fixture executable");
    const cliPreview=await f.configuration.preview({kind:"upsert",settings:{...project.preview.settings,executable}},beforeCli.hash);
    const cliProject=cliPreview.configuration.projects.find(row=>row.id===projectId)!;
    assert.equal(sameTask3PlannerProject(project,cliProject),true);
    for(const change of [{allowedPaths:["other.txt"]},{timeLimitMinutes:project.preview.settings.timeLimitMinutes+1},{sol:{model:"different",effort:"low" as const}}]){
      const changed=structuredClone(cliProject);Object.assign(changed.preview.settings,change);
      assert.equal(sameTask3PlannerProject(project,changed),false,"CLI compatibility must not allow other project changes");
    }
    await f.configuration.save(cliPreview.change,beforeCli.hash,cliPreview.configuration.hash,randomUUID());
    startup=await openTask3AuthoringStartup(options);service=startup.planningService!;
    assert.equal((await choice()).handoffRequired,false,"only the CLI path changed; the original native planner stays pinned");
    const afterCli=submit((await choice()).id,"CLI更新後の同じ計画担当で文書を確認してください。");
    const originalStart=Task3PlannerSession.prototype.start;let startupError:unknown;
    Task3PlannerSession.prototype.start=async function(){try{return await originalStart.call(this)}catch(error){startupError=error;throw error}};
    try{
      await service.submit(afterCli);
      assert.equal((await terminal(service,afterCli.requestId)).phase,"completed","full session startup: "+String(startupError instanceof Error?startupError.stack:startupError));
    }finally{Task3PlannerSession.prototype.start=originalStart}
    assert.deepEqual(await service.status(first.requestId),old);

    await switchRole(nextSettings, "request-planner");
    const held = await choice();
    assert.equal(held.handoffRequired, true);
    const rejected = submit(held.id, "確認を続けてください。");
    await assert.rejects(service.submit(rejected), { status: 409, notAccepted: true });
    assert.equal(await service.status(rejected.requestId), null);
  } finally { await startup.close(); await f.close(); }
});

test("planning pins an approved PNG in signed intent, checks both catalogs, and recovers without resending", { timeout: 180_000 }, async () => {
  const f = await task3PlannerOwnerFixture();
  let observedImage = false, liveImage = false;
  const sent: MasterBrainInput[] = [];
  const options: Parameters<typeof openTask3AuthoringStartup>[0] = { configuration: f.configuration, conversations: f.conversations("master"),
    turnRoot: f.ownerTurnRoot, masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {}, planning: {
      root: f.ownerRoot, conversations: f.conversations, createAdapter: context => {
        const brain = f.createAdapter(context), sendText = brain.send.bind(brain);
        Object.defineProperty(brain, "capabilities", { value: { ...brain.capabilities, images: liveImage } });
        brain.send = input => { sent.push(structuredClone(input)); return sendText({ text: input.text }); };
        return brain;
      }, subscription: {
        status: () => ({ phase: "ready", account: "chatgpt", plan: null, models: [], login: null, smoke: null, message: null,
          taskExecutionEnabled: false, selectedAccount: { ready: true, selectionRef: "fixture" } }),
        withSelectedAccount: operation => Promise.resolve().then(() => operation({ schema: "negi-managed-subscription-task-account/1" }, new AbortController().signal)),
        taskPlanningCatalog: async includeImages => residentTask3PlanningCatalog(f.catalog.models.map(({ model }) => ({ model, efforts: ["medium"],
          inputModalities: observedImage ? ["text", "image"] : ["text"] })), f.catalog.accountRef, new Date().toISOString(), includeImages),
      },
    } };
  let startup = await openTask3AuthoringStartup(options);
  try {
    const service = startup.planningService!, project = () => service.catalog().then(value => value.projects.find(row => row.id === "docs-project")!);
    const choice = (await project()).choices[0]!;
    const data = tinyBridgePng(), pin = { taskId: "fixture-png", manifestSha256: "b".repeat(64), artifactId: "artifact-" + "c".repeat(64),
      path: "fixture.png", sha256: createHash("sha256").update(data).digest("hex"), bytes: data.length };
    const image = { pin, data };
    const input = { requestId: randomUUID(), projectId: "docs-project", selectionId: choice.id, text: "画像を確認してください。" };
    assert.equal(choice.imageSupported, undefined);
    await assert.rejects(service.submit(input, undefined, image), { status: 409, notAccepted: true });
    assert.equal(await service.status(input.requestId), null);
    observedImage = true;
    assert.equal((await project()).choices[0]!.imageSupported, true);
    assert.throws(() => service.submit(input, undefined, { ...image, data: tinyBridgePng({ filter: 1 }) }), /attachment (hash|data)/);
    await service.submit(input, undefined, image);
    assert.equal((await terminal(service, input.requestId)).phase, "not-sent");
    assert.equal(sent.length, 0);
    liveImage = true;
    const next = { ...input, requestId: randomUUID() };
    await service.submit(next, undefined, image);
    const done = await terminal(service, next.requestId);
    assert.equal(done.phase, "completed"); assert.equal(done.draftIds.length, 1); assert.equal(done.executionStarted, false);
    assert.deepEqual(sent[0]?.images, [{ mediaType: "image/png", base64: data.toString("base64") }]);
    assert.ok(sent[0]?.text.endsWith(JSON.stringify({ fileBridgeImage: pin })));
    assert.match(sent[0]!.text, /実行担当には承認されたテキストの契約が渡ります/);
    assert.match(sent[0]!.text, /変更後の画面をどこで何と照合するか/);
    assert.match(sent[0]!.text, /確認できない点は推測と区別/);
    const saved = await Task3PlanningRequests.open(requestRoot(f)), intent = await saved.read(next.requestId);
    assert.equal(intent?.schema, "negi-task3-planning-intent/5"); assert.deepEqual(intent.image, pin);
    assert.ok(!(await readFile(join(requestRoot(f), next.requestId + ".json"), "utf8")).includes(data.toString("base64")));
    await assert.rejects(service.submit(next), /already belongs/);
    assert.deepEqual(await service.submit(next, undefined, image), done);
    await startup.close(); startup = await openTask3AuthoringStartup(options);
    assert.deepEqual(await startup.planningService!.status(next.requestId), done);
    const summary = await startup.planningService!.overview(next.projectId, next.requestId);
    const home=await startup.planningService!.overview(undefined,undefined,true);
    assert.deepEqual(home.tasks?.map(task=>({id:task.id,title:task.title})),[{id:done.draftIds[0],title:f.proposal.task.title}]);
    assert.doesNotMatch(JSON.stringify(home.tasks),/base64|fixture\.png/);
    assert.deepEqual(summary.selected?.receipt?.drafts, [{ id: done.draftIds[0], title: f.proposal.task.title }]);
    assert.deepEqual(summary.selected?.conversation, { request: next.text, response: done.text, image: pin });
    const selection = { projectId: next.projectId, requestId: next.requestId };
    const receiptHtml = task3OverviewPageHtml(selection, summary, null, true);
    assert.ok(receiptHtml.includes(task3BridgeImagePath(pin).replaceAll("&", "&amp;")));
    assert.ok(receiptHtml.includes(pin.sha256));
    assert.doesNotMatch(receiptHtml, /fileBridgeImage|base64/);
    const disabledBridge = task3OverviewPageHtml(selection, summary, null, false);
    assert.ok(disabledBridge.includes(pin.sha256));
    assert.doesNotMatch(disabledBridge, /api\/file-bridge\/input/);
    const listing = await startup.planningService!.overview(next.projectId);
    assert.doesNotMatch(JSON.stringify(listing), /画像を確認してください|fixture\.png/);
    assert.equal(sent.length, 1);
  } finally { await startup.close(); await f.close(); }
});

test("archive follow-up binds the new checkout in a signed planning request and declines a late checkout change", { timeout: 240_000 }, async () => {
  const f = await task3PlannerOwnerFixture(), localEdit = join(f.repo, "docs", "local-fixture.txt");
  let changeDuringStartup = true;
  const options = { configuration: f.configuration, conversations: f.conversations("master"), turnRoot: f.ownerTurnRoot,
    masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {},
    planning: { root: f.ownerRoot, conversations: f.conversations, createAdapter: (context: Parameters<typeof f.createAdapter>[0]) => {
      if (changeDuringStartup) writeFileSync(localEdit, "local edit");
      return f.createAdapter(context);
    } } };
  let startup = await openTask3AuthoringStartup(options);
  try {
    const service = startup.planningService!, current = (await f.configuration.current())!;
    const project = (await service.catalog()).projects.find(row => row.id === "docs-project")!;
    const source = { taskId: randomUUID(), reviewSha256: "a".repeat(64), archiveSha256: "b".repeat(64),
      targetConfigurationSha256: current.hash, targetHead: current.projects.find(row => row.id === project.id)!.preview.baseSha };
    const input = { requestId: randomUUID(), projectId: project.id, selectionId: project.choices[0]!.id, text: "復元した作業の続きです。" };
    await assert.rejects(service.submit(input, { ...source, targetConfigurationSha256: "c".repeat(64) }), { status: 409, notAccepted: true });
    assert.equal(await service.status(input.requestId), null);
    assert.equal((await service.submit(input, source)).phase, "received");
    assert.equal((await terminal(service, input.requestId)).phase, "not-sent");
    assert.equal((await f.messages(0)).filter(row => row.method === "turn/start").length, 0);
    const saved = await Task3PlanningRequests.open(requestRoot(f));
    assert.equal((await saved.read(input.requestId))?.schema, "negi-task3-planning-intent/3");
    assert.deepEqual((await saved.read(input.requestId))?.archiveFollowUp, source);
    await assert.rejects(service.submit(input), /already belongs/);
    changeDuringStartup = false;
    await unlink(localEdit);
    const next = { ...input, requestId: randomUUID() };
    assert.equal((await service.submit(next, source)).phase, "received");
    const done = await terminal(service, next.requestId);
    assert.equal(done.phase, "completed"); assert.equal(done.draftIds.length, 1); assert.equal(done.executionStarted, false);
    const wire = await readFile(f.wires[0]!);
    assert.equal((await f.messages(0)).filter(row => row.method === "turn/start").length, 1);
    await startup.close(); startup = await openTask3AuthoringStartup(options);
    assert.deepEqual(await startup.planningService!.status(next.requestId), done);
    assert.deepEqual(await readFile(f.wires[0]!), wire);
  } finally { await startup.close(); await f.close(); }
});

test("planning account contention refuses before claiming an intent", { timeout: 120_000 }, async () => {
  const f = await task3PlannerOwnerFixture();
  const startup = await openTask3AuthoringStartup({ configuration: f.configuration, conversations: f.conversations("master"),
    turnRoot: f.ownerTurnRoot, masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {}, planning: {
      root: f.ownerRoot, conversations: f.conversations, createAdapter: f.createAdapter, subscription: {
        status: () => ({ phase: "ready", account: "chatgpt", plan: null, models: [], login: null, smoke: null, message: null,
          taskExecutionEnabled: false, selectedAccount: { ready: true, selectionRef: "fixture" } }),
        withSelectedAccount: () => { throw Error("another operation owns the selected account"); },
      },
    } });
  try {
    const service = startup.planningService!, project = (await service.catalog()).projects.find(row => row.id === "docs-project")!;
    const requestId = randomUUID();
    await assert.rejects(service.submit({ requestId, projectId: project.id, selectionId: project.choices[0]!.id, text: "計画の試験" }),
      { status: 503, notAccepted: true });
    assert.equal(await service.status(requestId), null);
    assert.equal(f.contexts.length, 0);
    const authority = await service.authorityId();
    await assert.rejects(service.closeMissing(requestId, "unregistered-project", authority), /project not registered/);
    assert.equal(await service.status(requestId), null);
    assert.deepEqual(await service.closeMissing(requestId, project.id, authority), { requestId, projectId: project.id, outcome: "closed" });
    await assert.rejects(service.submit({ requestId, projectId: project.id, selectionId: project.choices[0]!.id, text: "計画の試験" }),
      { status: 409, notAccepted: true });
    assert.equal((await service.status(requestId))?.phase, "not-sent");
    assert.equal((await service.catalog()).projects.find(row => row.id === project.id)?.latestRequestId, null);
    assert.equal(f.contexts.length, 0);
  } finally { await startup.close(); await f.close(); }
});

test("a subscription planner that fails before sending signs the original request as not sent", { timeout: 180_000 }, async () => {
  const f = await task3PlannerOwnerFixture();
  let attempts = 0;
  const options: Parameters<typeof openTask3AuthoringStartup>[0] = { configuration: f.configuration, conversations: f.conversations("master"),
    turnRoot: f.ownerTurnRoot, masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {}, planning: {
      root: f.ownerRoot, conversations: f.conversations, createAdapter: context => {
        if (++attempts === 1) throw Error("fixture planner failed before sending");
        return f.createAdapter(context);
      }, subscription: {
        status: () => ({ phase: "ready", account: "chatgpt", plan: null, models: [], login: null, smoke: null, message: null,
          taskExecutionEnabled: false, selectedAccount: { ready: true, selectionRef: "fixture" } }),
        withSelectedAccount: operation => Promise.resolve().then(() => operation({ schema: "negi-managed-subscription-task-account/1" }, new AbortController().signal)),
      },
    } };
  let startup = await openTask3AuthoringStartup(options);
  try {
    let service = startup.planningService!;
    const project = (await service.catalog()).projects.find(row => row.id === "docs-project")!;
    const input = { requestId: randomUUID(), projectId: project.id, selectionId: project.choices[0]!.id, text: "次の計画を用意してください。" };
    assert.equal((await service.submit(input)).phase, "received");
    const failed = await terminal(service, input.requestId);
    assert.equal(failed.phase, "not-sent");
    const records = await Task3PlanningRequests.open(requestRoot(f));
    const original = await records.read(input.requestId);
    assert.ok(original && await records.wasNotSent(original));
    assert.equal(f.contexts.length, 0);
    assert.deepEqual(await service.submit(input), failed);
    await startup.close(); startup = await openTask3AuthoringStartup(options);
    service = startup.planningService!;
    assert.deepEqual(await service.status(input.requestId), failed);

    const next = { ...input, requestId: randomUUID() };
    await service.submit(next);
    assert.equal((await terminal(service, next.requestId)).phase, "completed");
    assert.equal(attempts, 2);
    assert.equal(f.contexts.length, 1);
    assert.equal((await records.read(next.requestId))?.previousRequestId, input.requestId);
  } finally { await startup.close(); await f.close(); }
});

test("planning availability is rechecked after capture and awaited owner registration before any adapter exists", { timeout: 180_000 }, async () => {
  const f = await task3PlannerOwnerFixture(); let available = false;
  const startup = await openTask3AuthoringStartup({ configuration: f.configuration, conversations: f.conversations("master"), turnRoot: f.ownerTurnRoot,
    masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {},
    planning: { root: f.ownerRoot, conversations: f.conversations, createAdapter: f.createAdapter, hostHold: () => available ? null : "runtime-held" } });
  const originalSource = f.configuration.withSavedExecutionSettings.bind(f.configuration), originalAudit = MasterConversationInventory.prototype.audit;
  let releaseCapture = () => {}, releaseAudit = () => {};
  try {
    await assert.rejects(startup.createPlanningSession(await f.choice("docs-project")), /temporarily unavailable/);
    assert.equal(f.contexts.length, 0);
    available = true;
    let captured!: () => void; const insideCapture = new Promise<void>(resolve => { captured = resolve; }), captureGate = new Promise<void>(resolve => { releaseCapture = resolve; });
    f.configuration.withSavedExecutionSettings = (choice, operation) => originalSource(choice, async (saved, current) => {
      captured(); await captureGate; return operation(saved, current);
    });
    const creation = assert.rejects(startup.createPlanningSession(await f.choice("docs-project")), /temporarily unavailable/);
    await insideCapture; available = false; releaseCapture(); await creation;
    f.configuration.withSavedExecutionSettings = originalSource; assert.equal(f.contexts.length, 0);
    await originalSource(await f.choice("docs-project"), async () => {});
    available = true;
    const service = startup.planningService!, project = (await service.catalog()).projects.find(row => row.id === "docs-project")!;
    let entered!: () => void, armed = true;
    const insideAudit = new Promise<void>(resolve => { entered = resolve; }), auditGate = new Promise<void>(resolve => { releaseAudit = resolve; });
    MasterConversationInventory.prototype.audit = async function() {
      const result = await originalAudit.call(this);
      if (armed) { armed = false; entered(); await auditGate; } return result;
    };
    const input = { requestId: randomUUID(), projectId: project.id, selectionId: project.choices[0]!.id, text: "起動待機中に利用条件が保留へ変わる依頼" };
    await service.submit(input); await insideAudit; available = false; releaseAudit();
    assert.equal((await terminal(service, input.requestId)).phase, "needs-reconciliation"); assert.equal(armed, false); assert.equal(f.contexts.length, 0);
    MasterConversationInventory.prototype.audit = originalAudit;
    const before = await readdir(requestRoot(f)); available = true;
    await assert.rejects(service.submit({ ...input, requestId: randomUUID() }));
    assert.deepEqual(await readdir(requestRoot(f)), before); assert.equal(f.contexts.length, 0);
    await startup.close();
  } finally {
    releaseCapture(); releaseAudit(); f.configuration.withSavedExecutionSettings = originalSource; MasterConversationInventory.prototype.audit = originalAudit;
    await startup.close(); await f.close();
  }
});

test("normal authenticated planning supports project/model selection, distinct requests, restart status and exact no-resend", { timeout: 300_000 }, async () => {
  const f = await task3PlannerOwnerFixture(); let hostHold: Task3PlanningHostHold | null = null;
  const options = { configuration: f.configuration, conversations: f.conversations("master"), turnRoot: f.ownerTurnRoot,
    masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {},
    planning: { root: f.ownerRoot, conversations: f.conversations, createAdapter: f.createAdapter, hostHold: () => hostHold } };
  let startup = await openTask3AuthoringStartup(options);
  const service = startup.planningService!;
  const auth = { token: "planning-service-fixture" }, handler = createTask3PlanningHttp(service, auth);
  let authoring = createTask3AuthoringHttp(startup.authoring, auth, null, false, false, undefined, service.overview.bind(service));
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://" + req.headers.host);
    if (!await handler(req, res, url) && !await authoring(req, res, url)) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port, headers = { Cookie: "ebi_auth=planning-service-fixture", Origin: base, "Content-Type": "application/json" };
  try {
    const catalog = await service.catalog(), firstProject = catalog.projects.find(row => row.id === "docs-project")!, other = catalog.projects.find(row => row.id === "other-project")!;
    assert.equal(firstProject.latestRequestId, null); assert.equal(catalog.available, true);
    assert.equal(firstProject.choices[0]!.model, "fixture-task3-model"); assert.equal(other.choices[0]!.model, "fixture-task3-model-next");
    const request: Task3PlanningRequest = { requestId: randomUUID(), projectId: firstProject.id, selectionId: firstProject.choices[0]!.id, text: "文書の修正を計画してください。\n<script>例</script>" };
    const before = await readdir(requestRoot(f));
    assert.equal((await fetch(base + "/api/planning/catalog")).status, 401);
    const login = await fetch(base + "/planning", { redirect: "manual" }); assert.equal(login.status, 302);
    assert.equal(login.headers.get("location"), "/login?returnTo=%2Fplanning");
    const page = await fetch(base + "/planning", { headers }); assert.equal(page.status, 200);
    const pageHtml = await page.text();
    for (const reason of ["runtime-held", "storage-held"] as const) {
      hostHold = reason;
      const heldCatalog = await fetch(base + "/api/planning/catalog", { headers });
      assert.equal(heldCatalog.status, 200);
      assert.deepEqual(await heldCatalog.json(), { ...catalog, available: false, unavailableReason: reason });
      assert.ok(pageHtml.includes(task3PlanningHoldMessages[reason]));
      const rejected = await fetch(base + "/api/planning/requests", { method: "POST", headers, body: JSON.stringify(request) });
      assert.equal(rejected.status, 503);
      assert.deepEqual(await rejected.json(), { error: task3PlanningHoldMessages[reason], notAccepted: true, requestId: request.requestId });
    }
    hostHold = null;
    assert.equal((await fetch(base + "/api/planning/requests", { method: "POST", headers: { ...headers, Origin: "https://foreign.example" }, body: JSON.stringify(request) })).status, 403);
    assert.equal((await fetch(base + "/api/planning/requests", { method: "POST", headers, body: "{}" })).status, 400);
    assert.deepEqual(await readdir(requestRoot(f)), before); assert.equal(f.contexts.length, 0);
    const sent = await fetch(base + "/api/planning/requests", { method: "POST", headers, body: JSON.stringify(request) }); assert.equal(sent.status, 202);
    const receiptBytes = await readFile(join(requestRoot(f), request.requestId + ".json"));
    const duplicate = await fetch(base + "/api/planning/requests", { method: "POST", headers, body: JSON.stringify(request) }); assert.equal(duplicate.status, 202);
    assert.equal((await duplicate.json() as Task3PlanningStatus).requestId, request.requestId);
    const different = await fetch(base + "/api/planning/requests", { method: "POST", headers, body: JSON.stringify({ ...request, text: "別の依頼" }) });
    assert.equal(different.status, 409); assert.equal((await different.json() as { notAccepted?: boolean }).notAccepted, undefined);
    assert.deepEqual(await readFile(join(requestRoot(f), request.requestId + ".json")), receiptBytes);
    const done = await terminal(service, request.requestId); assert.equal(done.phase, "completed"); assert.equal(done.text, "planner source saved"); assert.equal(done.draftIds.length, 1);
    assert.equal(done.executionStarted, false); assert.equal(done.noAutomaticRetry, true);
    const second = { ...request, requestId: randomUUID(), text: "続けて別の文書を計画してください。" };
    assert.equal((await service.submit(second)).phase, "received"); const secondDone = await terminal(service, second.requestId);
    assert.equal(secondDone.phase, "completed"); assert.notEqual(secondDone.draftIds[0], done.draftIds[0]); assert.equal(f.contexts.length, 1);
    const otherRequest = { ...request, requestId: randomUUID(), projectId: other.id, selectionId: other.choices[0]!.id };
    await service.submit(otherRequest); assert.equal((await terminal(service, otherRequest.requestId)).phase, "completed");
    assert.equal(f.contexts.length, 2); assert.notEqual(f.contexts[0]!.masterId, f.contexts[1]!.masterId);
    assert.equal((await f.messages(0)).filter(row => row.method === "turn/start").length, 2);
    assert.equal((await f.messages(1)).filter(row => row.method === "turn/start").length, 1);
    await startup.close();
    const wireBefore = await Promise.all(f.wires.map(path => readFile(path)));
    startup = await openTask3AuthoringStartup(options); const reopened = startup.planningService!;
    authoring = createTask3AuthoringHttp(startup.authoring, auth, null, false, false, undefined, reopened.overview.bind(reopened));
    assert.deepEqual(await reopened.status(request.requestId), done); assert.deepEqual(await reopened.status(second.requestId), secondDone);
    const oldOverview = (await reopened.overview(firstProject.id, request.requestId)).selected!;
    assert.deepEqual(oldOverview.receipt, { requestId: request.requestId, phase: "completed",
      drafts: [{ id: done.draftIds[0], title: f.proposal.task.title }] });
    assert.deepEqual(oldOverview.conversation, { request: request.text, response: done.text });
    const receiptUrl = base + "/task-plans/v3?" + new URLSearchParams({ project: request.projectId, request: request.requestId });
    assert.equal((await fetch(receiptUrl, { redirect: "manual" })).status, 302);
    const restoredPage = await fetch(receiptUrl, { headers }), html = await restoredPage.text();
    assert.equal(restoredPage.status, 200);
    assert.equal(restoredPage.headers.get("cache-control"), "no-store");
    assert.match(html, /文書の修正を計画してください。\n&lt;script&gt;例&lt;\/script&gt;/);
    assert.match(html, /planner source saved/);
    assert.ok(html.includes("/planning?project=" + request.projectId + "&amp;fromRequest=" + request.requestId));
    assert.doesNotMatch(html, /<script>|続けて別の文書/);
    const latestPage = await fetch(base + "/task-plans/v3?project=" + request.projectId, { headers });
    const latestHtml = await latestPage.text();
    // The project flow links to the newest completed receipt. Conversation
    // text and reuse of a different receipt require opening that receipt first.
    assert.doesNotMatch(latestHtml, /元の依頼と計画担当の回答|続けて別の文書|文書の修正を計画してください|planner source saved|<form\b/);
    const requestLink = "/planning?project=" + request.projectId + "&amp;fromRequest=" + second.requestId;
    assert.ok(latestHtml.includes('data-flow-step="request" href="' + requestLink + '"'));
    assert.equal(latestHtml.split("fromRequest=").length - 1, 1);
    assert.ok(latestHtml.includes("request=" + request.requestId + "#project-conversation"));
    const detail = await fetch(base + "/api/task-plans/v3/" + done.draftIds[0] + "/status", { headers });
    assert.equal(detail.status, 200);
    assert.deepEqual((await detail.json()).planningReceipt, { projectId: request.projectId, requestId: request.requestId });
    const later = await startup.authoring.status(secondDone.draftIds[0]!);
    assert.deepEqual(later.planningReceipt, { projectId: request.projectId, requestId: second.requestId });
    assert.deepEqual(oldOverview.history.map(row => row.requestId), [second.requestId, request.requestId]);
    assert.equal((await reopened.overview(other.id, request.requestId)).selected, null);
    assert.equal(f.contexts.length, 2); assert.deepEqual(await Promise.all(f.wires.map(path => readFile(path))), wireBefore);
    assert.equal((await reopened.catalog()).projects.find(row => row.id === request.projectId)!.latestRequestId, second.requestId);
    const sourcePath = join(f.proofs.root, "task-planner-" + secondDone.draftIds[0] + ".json"), sourceBytes = await readFile(sourcePath);
    await writeFile(sourcePath, sourceBytes.toString("utf8").replace('"signature":"', '"signature":"0'));
    assert.equal((await reopened.status(second.requestId))!.phase, "needs-reconciliation");
    assert.deepEqual((await reopened.overview(second.projectId, second.requestId)).selected?.conversation,
      { request: second.text, response: null });
    const receiptsBefore = await readdir(requestRoot(f)); await assert.rejects(reopened.submit({ ...request, requestId: randomUUID() }));
    assert.deepEqual(await readdir(requestRoot(f)), receiptsBefore); assert.equal(f.contexts.length, 2);
    await writeFile(sourcePath, sourceBytes); assert.deepEqual(await reopened.status(second.requestId), secondDone);
    hostHold = "storage-held"; assert.equal((await reopened.catalog()).available, false); assert.deepEqual(await reopened.status(request.requestId), done);
    await assert.rejects(reopened.submit({ ...request, requestId: randomUUID() }),
      { status: 503, message: task3PlanningHoldMessages["storage-held"], notAccepted: true });
    hostHold = null;
    const third = { ...request, requestId: randomUUID(), text: "再起動後の新しい依頼です。" }; await reopened.submit(third);
    assert.equal((await terminal(reopened, third.requestId)).phase, "completed"); assert.equal(f.contexts.length, 3);
    assert.equal((await f.messages(2)).filter(row => row.method === "thread/resume").length, 1);
    assert.equal((await f.messages(2)).filter(row => row.method === "turn/start").length, 3);
    assert.equal(f.taskRuntimeCalls.length, 0); assert.equal(f.fallbacks(), 0);
    assert.equal((await f.runtime.audit()).state, "clean");
  } finally { await startup.close(); await new Promise<void>(resolve => server.close(() => resolve())); await f.close(); }
});

test("unconfirmed outer request-store release after real publication is retained and cannot acknowledge clean shutdown", { timeout: 150_000 }, async () => {
  const f = await task3PlannerOwnerFixture();
  const startup = await openTask3AuthoringStartup({ configuration: f.configuration, conversations: f.conversations("master"), turnRoot: f.ownerTurnRoot,
    masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {}, planning: { root: f.ownerRoot, conversations: f.conversations, createAdapter: f.createAdapter } });
  const original = Task3PlanningRequests.prototype.withStorage;
  try {
    const service = startup.planningService!, project = (await service.catalog()).projects[0]!;
    const input = { requestId: randomUUID(), projectId: project.id, selectionId: project.choices[0]!.id, text: "受付保存先の解放結果が不明になる依頼" };
    let depth = 0, armed = true;
    Task3PlanningRequests.prototype.withStorage = async function<T>(operation: () => Promise<T>): Promise<T> {
      if (this.root !== requestRoot(f)) return original.call(this, operation) as Promise<T>;
      depth++;
      try {
        const value = await original.call(this, operation) as T;
        if (depth === 1 && armed && (await readdir(this.root)).includes(input.requestId + ".json")) {
          armed = false; throw Error("synthetic outer request-store release report after real native guard");
        }
        return value;
      } finally { depth--; }
    };
    await assert.rejects(service.submit(input), /outer request-store release/);
    Task3PlanningRequests.prototype.withStorage = original;
    assert.equal(armed, false); const receipt = await readFile(join(requestRoot(f), input.requestId + ".json"));
    assert.equal((await service.status(input.requestId))!.phase, "needs-reconciliation"); assert.equal(f.contexts.length, 0);
    assert.equal((await service.catalog()).available, false);
    await assert.rejects(startup.close(), /request storage lease release unconfirmed/);
    assert.deepEqual(await readFile(join(requestRoot(f), input.requestId + ".json")), receipt);
  } finally { Task3PlanningRequests.prototype.withStorage = original; await startup.close().catch(() => {}); await f.close(); }
});

test("planning shutdown drains pending intake and unconfirmed outer source release never starts a provider", { timeout: 240_000 }, async () => {
  const f = await task3PlannerOwnerFixture(), original = f.configuration.withSavedExecutionSettings.bind(f.configuration);
  try {
    for (const mode of ["closing", "release-report"] as const) {
      const startup = await openTask3AuthoringStartup({ configuration: f.configuration, conversations: f.conversations("master"), turnRoot: f.ownerTurnRoot,
        masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {}, planning: { root: f.ownerRoot, conversations: f.conversations, createAdapter: f.createAdapter } });
      const service = startup.planningService!, project = (await service.catalog()).projects[0]!;
      const input = { requestId: randomUUID(), projectId: project.id, selectionId: project.choices[0]!.id, text: "終了と競合する計画依頼" };
      let entered!: () => void, release!: () => void;
      const inside = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
      f.configuration.withSavedExecutionSettings = async (choice, operation) => {
        const value = await original(choice, async (saved, current) => { entered(); await gate; return operation(saved, current); });
        if (mode === "release-report") throw Error("synthetic unconfirmed outer source release report"); return value;
      };
      try {
        const pending = service.submit(input), rejected = assert.rejects(pending, mode === "closing" ? /新しい依頼を保留/ : /outer source release/);
        await inside;
        if (mode === "closing") {
          let finished = false; const closing = startup.close(); void closing.then(() => { finished = true; });
          await new Promise(resolve => setImmediate(resolve)); assert.equal(finished, false);
          release(); await rejected; await closing;
          assert.equal(await service.status(input.requestId), null);
        } else {
          release(); await rejected; f.configuration.withSavedExecutionSettings = original;
          assert.equal((await service.status(input.requestId))!.phase, "needs-reconciliation");
          await assert.rejects(startup.close(), /source lease release unconfirmed/);
        }
        assert.equal(f.contexts.length, 0);
      } finally { release(); f.configuration.withSavedExecutionSettings = original; await startup.close().catch(() => {}); }
      await original(await f.choice(project.id), async () => {});
    }
  } finally { f.configuration.withSavedExecutionSettings = original; await f.close(); }
});

test("sealing after a subscription receipt is signed records no dispatch before a planner can start", { timeout: 180_000 }, async () => {
  const f = await task3PlannerOwnerFixture();
  const open = () => openTask3AuthoringStartup({ configuration: f.configuration, conversations: f.conversations("master"),
    turnRoot: f.ownerTurnRoot, masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {}, planning: {
      root: f.ownerRoot, conversations: f.conversations, createAdapter: f.createAdapter, subscription: {
        status: () => ({ phase: "ready", account: "chatgpt", plan: null, models: [], login: null, smoke: null, message: null,
          taskExecutionEnabled: false, selectedAccount: { ready: true, selectionRef: "fixture" } }),
        withSelectedAccount: operation => Promise.resolve().then(() => operation({ schema: "negi-managed-subscription-task-account/1" }, new AbortController().signal)),
      },
    } });
  const startup = await open(), original = f.configuration.withSavedExecutionSettings.bind(f.configuration);
  let stored!: () => void, release!: () => void;
  const receiptReady = new Promise<void>(resolve => { stored = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
  let reopened: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const service = startup.planningService!, project = (await service.catalog()).projects.find(row => row.id === "docs-project")!;
    const request = { requestId: randomUUID(), projectId: project.id, selectionId: project.choices[0]!.id, text: "署名付き受付直後に閉じる依頼" };
    const path = join(requestRoot(f), request.requestId + ".json");
    f.configuration.withSavedExecutionSettings = async (choice, operation) => {
      const value = await original(choice, operation);
      stored(); await gate; return value;
    };
    const pending = service.submit(request);
    await Promise.race([receiptReady, pending.then(() => assert.fail("admission finished before the stored receipt was checked"))]);
    const bytes = await readFile(path), closing = startup.close();
    release();
    assert.equal((await pending).phase, "not-sent"); await closing;
    f.configuration.withSavedExecutionSettings = original;
    reopened = await open();
    const recovered = reopened.planningService!, status = await recovered.status(request.requestId);
    assert.equal(status?.phase, "not-sent");
    assert.equal(status?.noAutomaticRetry, true);
    assert.equal((await recovered.submit(request)).phase, "not-sent");
    assert.deepEqual(await readFile(path), bytes);
    assert.equal(f.contexts.length, 0);

    const marker = join(requestRoot(f), request.requestId.slice(0, 14) + "5" + request.requestId.slice(15) + ".json");
    const signed = await readFile(marker, "utf8"), altered = JSON.parse(signed);
    altered.receipt.data.requestId = randomUUID();
    await writeFile(marker, JSON.stringify(altered));
    assert.equal((await recovered.status(request.requestId))?.phase, "needs-reconciliation");
  } finally {
    release(); f.configuration.withSavedExecutionSettings = original;
    await reopened?.close(); await startup.close(); await f.close();
  }
});

test("retained user intent without a turn remains unknown and cannot be bypassed with a second ID", { timeout: 150_000 }, async () => {
  const f = await task3PlannerOwnerFixture();
  const startup = await openTask3AuthoringStartup({ configuration: f.configuration, conversations: f.conversations("master"), turnRoot: f.ownerTurnRoot,
    masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {}, planning: { root: f.ownerRoot, conversations: f.conversations, createAdapter: f.createAdapter } });
  try {
    const service = startup.planningService!, catalog = await service.catalog(), project = catalog.projects[0]!;
    const request = { requestId: randomUUID(), projectId: project.id, selectionId: project.choices[0]!.id, text: "保存直後にサーバーが停止した依頼" };
    const requests = await Task3PlanningRequests.open(requestRoot(f));
    await requests.claim({ schema: "negi-task3-planning-intent/1", requestId: request.requestId, previousRequestId: null, choice: await f.choice(project.id), text: request.text });
    const names = await readdir(requestRoot(f)), bytes = await readFile(join(requestRoot(f), request.requestId + ".json"));
    assert.equal((await service.status(request.requestId))!.phase, "needs-reconciliation");
    assert.equal((await service.submit(request)).phase, "needs-reconciliation");
    const originalProbe = Task3PlanningRequests.prototype.mayHaveRequest, competing = { ...request, requestId: randomUUID() };
    let enter!: () => void, release!: () => void;
    const inside = new Promise<void>(resolve => { enter = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    Task3PlanningRequests.prototype.mayHaveRequest = async function(id) {
      if (this.root === requestRoot(f) && id === competing.requestId) { enter(); await gate; }
      return originalProbe.call(this, id);
    };
    try {
      const admission = assert.rejects(service.submit(competing)); await inside;
      const replayError = await service.submit(request).then(() => null, error => error);
      assert.ok(replayError instanceof Error); assert.equal((replayError as Error & { notAccepted?: boolean }).notAccepted, undefined);
      release(); await admission;
    } finally { release(); Task3PlanningRequests.prototype.mayHaveRequest = originalProbe; }
    await assert.rejects(service.submit({ ...request, requestId: randomUUID() }));
    assert.deepEqual(await readdir(requestRoot(f)), names); assert.deepEqual(await readFile(join(requestRoot(f), request.requestId + ".json")), bytes);
    assert.equal(f.contexts.length, 0); assert.equal((await service.catalog()).projects[0]!.latestRequestId, request.requestId);
  } finally { await startup.close(); await f.close(); }
});
