import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join, relative, isAbsolute } from "node:path";
import { task3PlannerSourceFixture } from "./helpers/task3PlannerSourceFixture.ts";
import { task3PlannerOwnerFixture } from "./helpers/task3PlannerOwnerFixture.ts";
import { openTask3AuthoringStartup } from "../src/server/orchestration/task3AuthoringStartup.ts";
import { createTask3AuthoringHttp } from "../src/server/orchestration/task3AuthoringHttp.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { TaskExecutionAssignmentPreparation } from "../src/server/orchestration/taskExecutionAssignmentPreparation.ts";

test("normal Task3 composition routes its dedicated planner source through explicit authenticated preparation/approval/held registration", { timeout: 300_000 }, async t => {
  let startup!: Awaited<ReturnType<typeof openTask3AuthoringStartup>>, held = false, legacyCalls = 0;
  const f = await task3PlannerOwnerFixture();
  startup = await openTask3AuthoringStartup({ configuration: f.configuration, conversations: f.conversations("master"), turnRoot: f.ownerTurnRoot,
    plannerReadsShareStorage: true, planning: { root: f.ownerRoot, conversations: f.conversations, createAdapter: f.createAdapter }, legacyPlanner: {
      record: async () => { legacyCalls++; throw Error("synthetic legacy routing reached"); },
      savedDraftView: reference => f.provenance.savedDraftView(reference),
    }, masterId: "master",
    assertWritable: () => { if (held) throw Error("synthetic storage maintenance hold"); } });
  const handler = createTask3AuthoringHttp(startup.authoring, { token: "task3-real-composition-fixture" });
  const server = createServer(async (req, res) => { if (!await handler(req, res, new URL(req.url!, "http://" + req.headers.host))) { res.writeHead(404); res.end(); } });
  try {
    const session = await startup.createPlanningSession(await f.choice("docs-project")); await session.start();
    assert.equal((await (await session.send(randomUUID(), "文書を一件修正してください。")).completion).state, "completed");
    const reply = (await f.messages(0)).find(row => row.id === "tool-2" && !row.method); assert.equal(reply.result.success, true);
    const saved = JSON.parse(reply.result.contentItems[0].text); assert.equal(saved.reviewAvailable, true); assert.equal(saved.executionStarted, false);
    assert.equal(saved.url, "/task-plans/v3?id=" + saved.draftId); assert.equal(f.calls.length, 0); assert.equal(f.fallbacks(), 0);
    assert.equal(legacyCalls, 0);
    // Exercise the actual router and retained hashed request reader. These
    // deliberately incomplete authorities cannot enter the typed producer;
    // the legacy sentinel proves routing only, not legacy provenance acceptance.
    const route = async (text: string) => {
      const workId = "master-" + randomUUID(), root = join(f.ownerTurnRoot, workId); await mkdir(root);
      const requestPath = join(root, "request.json"), bytes = Buffer.from(JSON.stringify({ text }));
      await writeFile(requestPath, bytes, { flag: "wx" });
      return startup.router.record({} as never, {} as never, { masterId: "master", workId,
        requestRef: requestPath + "#sha256=" + createHash("sha256").update(bytes).digest("hex"),
        providerRef: join(root, "provider.json") + "#sha256=" + "0".repeat(64) } as never, "synthetic-routing-only");
    };
    await assert.rejects(route("普通の旧形式の計画依頼"), /synthetic legacy routing reached/);
    assert.equal(legacyCalls, 1);
    for (const text of [
      '説明の前置き\n\n{"schema":"negi-task3-planner-input/1","settingsSource":{}}',
      '引用: "negi-task3-planner-input/1"',
      '{"schema":"negi-task3-planner-input/1"',
      '{"schema":"negi-task3-planner-input/99"}',
      '{"schema":"other"}\n\n{"schema":"negi-task3-planner-input/1"}',
      '{"schema":"negi-task3-planner-input/2","projectId":"docs-project"}',
    ]) await assert.rejects(route(text), /Task3 fixed planner input/);
    assert.equal(legacyCalls, 1);
    await HumanReviewProofStore.open(join(f.configuration.setup.root, "knowledge"));
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const address = server.address(); assert.ok(address && typeof address !== "string");
    const base = "http://127.0.0.1:" + address.port, api = base + "/api/task-plans/v3/" + saved.draftId;
    const headers = { cookie: "ebi_auth=task3-real-composition-fixture", origin: base, "content-type": "application/json" };
    const post = (action: string, body: unknown = {}) => fetch(api + "/" + action, { method: "POST", headers, body: JSON.stringify(body) });
    const beforeVault = await readdir(join(f.vault, "80_Tasks")), beforeProofs = await readdir(startup.authoring.preparation.proofs.root);
    const initial = await fetch(api + "/status", { headers }); assert.equal(initial.status, 200); assert.equal((await initial.json()).phase, "draft");
    assert.deepEqual(await readdir(startup.authoring.preparation.proofs.root), beforeProofs);
    held = true; assert.equal((await post("prepare-preview")).status, 409); held = false;
    const previewResponse = await post("prepare-preview"); assert.equal(previewResponse.status, 200); const preview = await previewResponse.json();
    assert.equal(preview.phase, "preparation-preview"); assert.equal(preview.roles.length, 3); assert.equal(preview.workflow.steps.length, 3);
    assert.deepEqual(preview.workflow.steps.map(step => step.id), ["plan-document", "edit-document", "review-document"],
      "the approval view must show prerequisites before their dependent steps, regardless of canonical ID order");
    assert.deepEqual(preview.scope.allowedPaths, ["docs/result.txt"]);
    assert.equal(preview.roles.find((role: { id: string }) => role.id === "document-reviewer").model, "fixture-task3-model-next");
    const projected = JSON.stringify(preview); assert.ok(!projected.includes(f.root)); assert.ok(!projected.includes(f.catalog.accountRef)); assert.doesNotMatch(projected, /#sha256=|proofDirectory|server-signing-key/);
    assert.equal(await startup.authoring.preparation.proofs.read(saved.draftId), null);
    assert.equal((await post("prepare-confirm", { expectedHash: "0".repeat(64) })).status, 409);
    assert.equal((await post("prepare-confirm", { expectedHash: preview.preparationSha256 })).status, 200);
    assert.ok(await startup.authoring.preparation.proofs.read(saved.draftId)); assert.equal(await startup.authoring.authority.approvals.read(saved.draftId), null);
    const approvalResponse = await post("approval-preview"); assert.equal(approvalResponse.status, 200); const approval = await approvalResponse.json();
    assert.equal(approval.phase, "approval-preview"); assert.equal(await startup.authoring.authority.approvals.read(saved.draftId), null);
    const approvedResponse = await post("confirm", { expectedHash: approval.approvalSha256 }); assert.equal(approvedResponse.status, 200); const approved = await approvedResponse.json();
    assert.equal(approved.phase, "approved"); assert.equal(await startup.authoring.authority.registrations.read(saved.draftId), null);
    const registeredResponse = await post("register", { expectedHash: approved.configSha256 }); assert.equal(registeredResponse.status, 200); const registered = await registeredResponse.json();
    assert.equal(registered.phase, "registered"); assert.equal(registered.registered, true); assert.equal(registered.dispatchHeld, true); assert.equal(registered.executionStarted, false);
    const replay = t.mock.method(startup.planner, "recoverDraft", async () => { throw Error("duplicate draft read"); });
    try {
      const status = await fetch(api + "/status", { headers });
      assert.equal(status.status, 200); assert.deepEqual(await status.json(), registered);
      assert.equal(replay.mock.callCount(), 0);
    } finally { replay.mock.restore(); }
    const redundant = t.mock.method(startup.authoring.authority, "readAuthoringStatus", async () => { throw Error("duplicate authoring read"); });
    try {
      const detail = await startup.authoring.detail(saved.draftId, async (id, display) => {
        const result = await startup.authoring.authority.withStatusRegistration(id, async registration => ({
          value: { schema: "negi-task3-execution-view/1" as const, id, configSha256: registration.config.configSha256, phase: "ready" as const, canStart: false },
          recheck: true,
        }), display);
        return result.value;
      });
      assert.deepEqual(detail.contract, registered);
      assert.equal(detail.execution?.configSha256, registered.configSha256);
      assert.equal(redundant.mock.callCount(), 0);
    } finally { redundant.mock.restore(); }
    const authority = startup.authoring.authority, withPlannerRead = authority.withHistoricalPlannerRead.bind(authority);
    let projectedAfterFailure = false, readDepth = 0;
    const failedClosing = t.mock.method(authority, "withHistoricalPlannerRead", async (read, reuseHelper) => {
      const outer = readDepth++ === 0;
      try {
        const value = await withPlannerRead(read, reuseHelper);
        if (outer) throw Error("synthetic planner lease closing failure");
        return value;
      } finally { readDepth--; }
    });
    try {
      await assert.rejects(authority.withStatusRegistration(saved.draftId, async () => ({ value: null, recheck: true }),
        () => { projectedAfterFailure = true; }), /synthetic planner lease closing failure/);
      assert.equal(projectedAfterFailure, false, "a failed closing lease cannot supply display evidence");
    } finally { failedClosing.mock.restore(); }
    const heldDetail = await startup.authoring.detail(saved.draftId, async () => { throw Error("synthetic private execution failure"); });
    assert.deepEqual(heldDetail, { contract: registered, execution: null });
    const mismatchedDetail = await startup.authoring.detail(saved.draftId, async () => ({
      schema: "negi-task3-execution-view/1", id: saved.draftId, configSha256: "0".repeat(64), phase: "ready", canStart: true,
    }));
    assert.deepEqual(mismatchedDetail, { contract: registered, execution: null });
    assert.deepEqual(await readdir(join(f.vault, "80_Tasks")), beforeVault); assert.equal(f.calls.length, 0); assert.equal(f.fallbacks(), 0);
    const retained = await startup.authoring.authority.readRegistration(saved.draftId);
    await assert.rejects(readFile(retained.config.schedulerPath), /ENOENT/); await assert.rejects(readdir(retained.config.checkout), /ENOENT/);
    // Normal re-opening must not replace a missing preparation key/directory.
    const proofRoot = startup.authoring.preparation.proofs.root, displaced = proofRoot + "-held";
    const rel = relative(f.root, displaced); assert.ok(rel && !rel.startsWith("..") && !isAbsolute(rel));
    await rename(proofRoot, displaced);
    await assert.rejects(openTask3AuthoringStartup({ configuration: f.configuration, conversations: f.conversations("master"), turnRoot: f.ownerTurnRoot,
      masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {} }));
    await assert.rejects(readdir(proofRoot), /ENOENT/); await rename(displaced, proofRoot);
    const key = join(proofRoot, "server-signing-key"), keyBytes = await readFile(key); await unlink(key);
    await assert.rejects(TaskExecutionAssignmentPreparation.open(f.configuration, {
      verifyPlanner: startup.planner.verifyPreparation, verifyInputs: startup.authoring.inputs.verifyInputs }));
    await assert.rejects(readFile(key), /ENOENT/); await writeFile(key, keyBytes);
    await startup.close(); assert.equal(session.status().state, "stopped");
    await assert.rejects(startup.createPlanningSession(await f.choice("docs-project")), /host closed/);
  } finally { await startup.close(); await new Promise<void>(resolve => server.close(() => resolve())); await f.close(); }
});

test("normal Master router refuses new typed Task3 issuance through a second owner", async () => {
  let startup!: Awaited<ReturnType<typeof openTask3AuthoringStartup>>;
  const routerErrors: string[] = [];
  const f = await task3PlannerSourceFixture("foreign-project", async context => {
    startup = await openTask3AuthoringStartup({ ...context, masterId: "master", legacyPlanner: context.provenance, assertWritable: () => {} });
    const router = startup.router;
    return { ...router, record: async (...args: Parameters<typeof router.record>) => {
      try { return await router.record(...args); }
      catch (error) { routerErrors.push(String(error)); throw error; }
    } };
  });
  try {
    const before = await f.proofNames(), reply = await f.finish(); assert.equal(reply.result.success, false);
    assert.deepEqual(await f.proofNames(), before); assert.equal(f.calls.length, 0); assert.equal(f.fallbacks(), 0);
    assert.match(routerErrors.join("\n"), /Task3 fixed planner input requires the dedicated project planning session/);
  } finally { await f.close(); }
});

test("planning host close waits for pending source capture and preserves unconfirmed release failure", async () => {
  const f = await task3PlannerSourceFixture(); await f.brain.stop();
  const original = f.configuration.withSavedExecutionSettings.bind(f.configuration);
  try {
    for (const mode of ["clean", "unknown-release", "failed-before-close"]) {
      const startup = await openTask3AuthoringStartup({ configuration: f.configuration, conversations: f.conversations,
        turnRoot: f.turnRoot, masterId: "master", legacyPlanner: f.provenance, assertWritable: () => {},
        planning: { root: join(f.root, "state", "conversations"), conversations: () => f.conversations,
          createAdapter: () => { assert.fail("closed capture must not construct adapter"); } } });
      let enter!: () => void, release!: () => void;
      const inside = new Promise<void>(resolve => { enter = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
      f.configuration.withSavedExecutionSettings = async (input, operation) => {
        const value = await original(input, async (saved, current) => { enter(); await gate; return operation(saved, current); });
        if (mode !== "clean") throw Error("fixture release unconfirmed"); return value;
      };
      try {
        const creation = assert.rejects(startup.createPlanningSession(f.getChoice()), mode === "clean" ? /host closed/ : /fixture release unconfirmed/);
        await inside;
        if (mode === "failed-before-close") {
          release(); await creation; await assert.rejects(startup.close(), /fixture release unconfirmed/);
        } else {
          let closed = false;
          const closing = startup.close(), verifiedClose = mode === "clean" ? closing : assert.rejects(closing, /fixture release unconfirmed/);
          void verifiedClose.then(() => { closed = true; });
          await new Promise(resolve => setImmediate(resolve)); assert.equal(closed, false);
          release(); await creation; await verifiedClose; assert.equal(closed, true);
        }
      } finally { release(); f.configuration.withSavedExecutionSettings = original; await startup.close().catch(() => {}); }
      await original(f.getChoice(), async () => {});
    }
  } finally { f.configuration.withSavedExecutionSettings = original; await f.close(); }
});
