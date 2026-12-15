import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { WebSocket } from "ws";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { backupSavedStorage, restoreBackupArchive } from "../src/server/orchestration/storageBackupArchive.ts";
import { withReadOnlyArchive, type ReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";
import { readArchivedTaskFixedContract } from "../src/server/orchestration/archivedTaskContract.ts";
import { readArchiveConversations } from "../src/server/orchestration/storageArchiveHistory.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { MasterConversationAuthority } from "../src/server/orchestration/masterConversations.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
async function hashes(root: string) {
  const rows: Record<string, string | null> = {};
  async function scan(path: string, rel: string) { const info = await lstat(path); rows[rel] = info.isFile() ? hash(await readFile(path)) : null;
    if (info.isDirectory()) for (const name of (await readdir(path)).sort()) await scan(join(path, name), rel ? rel + "/" + name : name); }
  await scan(root, ""); return rows;
}

test("native archived V2 planner verifies original indexed proposal and human Task with original roots absent", { timeout: 900_000 }, async t => {
  if (process.platform !== "win32") { t.skip("native archive pins need Windows"); return; }
  const f = await indexedStartupFixture(); let server: Awaited<ReturnType<typeof f.launch>> | null = null, socket: WebSocket | null = null, failed = false;
  try {
    const accountRef = await f.project.accountReference("openai", "private-startup-fixture");
    const catalog = savedSetupCodexCatalog([f.config.astra.model, f.config.sol.model].map(model => ({ model, efforts: ["medium"], inputModalities: ["text"] })), new Date().toISOString(), accountRef);
    for (const [role, model] of [["coordinator", f.config.astra.model], ["implementer", f.config.sol.model]] as const) {
      let current = (await f.manager.current())!;
      const change = { kind: "register_profile", profile: { id: role, version: 1, adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion,
        providerId: "openai", accountRef, model, effort: "medium", requiredInputModalities: ["text"] } };
      const preview = await f.manager.preview(change, current.hash, [catalog]); await f.manager.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
      current = (await f.manager.current())!; assert.equal(current.schema, "negi-project-configuration/2"); if (current.schema !== "negi-project-configuration/2") throw Error("registry missing");
      const profile = current.modelRegistry.profiles.find(p => p.id === role)!;
      const assign = { kind: "set_role_binding", binding: { scope: { kind: "global" }, role, profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash } };
      const selected = await f.manager.preview(assign, current.hash, [catalog]); await f.manager.save(assign, current.hash, selected.configuration.hash, randomUUID(), [catalog]);
    }
    const configuration = (await f.manager.current())!; await f.prepare();
    await writeFile(f.providerState, JSON.stringify({ accountId: "private-startup-fixture", threads: {}, nextThread: 0, nextTurn: 0,
      proposal: { profile_id: configuration.projects[0].executionId, task: f.fields } }));
    server = await f.launch({ mode: "indexed", env: { NEGI_VERSIONED_TASKS: "saved-setup/1" } });
    const startup = await server.until(s => s.executionHeld === false || Boolean(s.startupError)); assert.equal(startup.executionHeld, false, String(startup.startupError));
    const events: any[] = []; socket = new WebSocket(server.base.replace("http", "ws") + "/ws", { headers: server.headers });
    socket.on("message", bytes => events.push(JSON.parse(String(bytes))));
    await new Promise<void>((accept, reject) => { socket!.once("open", accept); socket!.once("error", reject); });
    socket.send(JSON.stringify({ type: "chatSend", id: "negi-master", text: "元の計画出典を保存する文書Task案を1件作ってください。", requestId: randomUUID() }));
    const deadline = Date.now() + 180_000;
    while (!events.some(e => e.type === "chatEvent" && e.event.kind === "turnEnd")) {
      assert.ok(Date.now() < deadline, "synthetic planner turn timeout"); await new Promise(accept => setTimeout(accept, 100));
    }
    const state = JSON.parse(await readFile(f.providerState, "utf8")); assert.equal(state.toolReply.result.success, true, JSON.stringify(state.toolReply));
    const draft = JSON.parse(state.toolReply.result.contentItems[0].text);
    const post = (operation: string, body: unknown) => fetch(server!.base + `/api/task-plans/v2/${draft.draftId}/${operation}`, {
      method: "POST", headers: { ...server!.headers, origin: server!.base, "content-type": "application/json" }, body: JSON.stringify(body) });
    const previewResponse = await post("preview", {}); assert.equal(previewResponse.status, 200); const reviewed = await previewResponse.json();
    const confirmed = await post("confirm", { expectedPreviewSha256: reviewed.previewSha256 }); assert.equal(confirmed.status, 200, await confirmed.text());
    const registered = JSON.parse(await readFile(join(f.project.root, "task-state", "versioned-tasks", draft.runId, "registration.json"), "utf8"));
    const proofs = await HumanReviewProofStore.open(join(f.project.root, "authoring", "approvals")), receipt = await proofs.readTaskPlannerReceipt(draft.plannerEvidenceRef);
    const wire = await server.messages(); assert.equal(wire.filter(q => q.method === "turn/start").length, 1, "no worker turn");
    socket.close(); await new Promise<void>(accept => socket!.once("close", () => accept())); socket = null;
    await server.stop(); server = null;
    const before = await hashes(f.project.root), vaultBefore = await hashes(f.vault), repoBefore = await hashes(f.repo);
    const backup = await backupSavedStorage(f.project.root, join(f.root, "planner-backup"));
    const restored = await restoreBackupArchive(backup.path, backup.sha256, join(f.root, "planner-restored"));
    // Preserve the signed DB intent while removing one materialized stage only
    // in this disposable fixture. The original is restored before relocation.
    const stage = join(f.registration.root, "masters", receipt.data.masterId, receipt.data.conversationRequestId, "04-completed.json"), heldStage = join(f.root, "held-original-stage.json");
    await rename(stage, heldStage); let missing: Awaited<ReturnType<typeof backupSavedStorage>>;
    try { missing = await backupSavedStorage(f.project.root, join(f.root, "planner-missing-backup")); } finally { await rename(heldStage, stage); }
    const archiveBefore = await hashes(restored.path), missingBefore = await hashes(missing!.path), roots = [f.project.root, f.vault, f.repo];
    for (const root of roots) { const rel = relative(resolve(f.root), resolve(root)); assert.ok(rel && !rel.startsWith("..") && !isAbsolute(rel)); }
    let escaped: ReadOnlyArchive | null = null;
    for (const root of roots) await rename(root, root + "-unavailable");
    try {
      await withReadOnlyArchive(restored.path, backup.sha256, async snapshot => {
        escaped = snapshot;
        const selected = await snapshot.readConversation(receipt.data.masterId, receipt.data.conversationRequestId); assert.equal(selected.status, "authenticated_indexed");
        assert.equal(selected.conversation!.identity!.threadId, receipt.data.threadId);
        const result = await readArchivedTaskFixedContract(snapshot, registered.config); assert.equal(result.planner?.status, "authenticated_planner_origin");
        assert.equal(result.missingChecks.includes("planner_origin"), false);
        assert.equal(result.knowledge?.status,"authenticated_historical_selection");
        assert.equal(result.missingChecks.includes("knowledge_selection"),false);
        assert.equal(result.compilerSemantics?.status,"authenticated_compiler_selection");
        assert.equal(result.missingChecks.includes("compiler_semantics"),false);
        assert.ok(result.missingChecks.includes("task_ledger_review")); assert.equal(result.canExecute, false); assert.equal(result.canAccept, false); assert.equal(result.canApply, false); assert.equal(result.canRollback, false);
        assert.ok(result.planner && "receipt" in result.planner); assert.deepEqual(result.planner.receipt, receipt);
        const wrong = await snapshot.readConversation(receipt.data.masterId, randomUUID()); assert.equal(wrong.status, "missing");
      });
      const history = await readArchiveConversations(restored.path, backup.sha256); assert.equal(history.conversations.total, 1); assert.equal(history.operations.items[0].state, "recorded");
      await withReadOnlyArchive(missing!.path, missing!.sha256, async snapshot => {
        const selected = await snapshot.readConversation(receipt.data.masterId, receipt.data.conversationRequestId); assert.equal(selected.status, "held_pending_storage");
        assert.equal(selected.conversation!.stage, "completed", "raw signed original is retained");
        const result = await readArchivedTaskFixedContract(snapshot, registered.config); assert.equal(result.planner?.status, "held_planner_conversation");
        assert.ok(result.missingChecks.includes("planner_origin")); assert.equal(result.canExecute, false);
      });
    } finally { for (const root of roots.reverse()) await rename(root + "-unavailable", root); }
    await assert.rejects(escaped!.readConversation(receipt.data.masterId, receipt.data.conversationRequestId), /expired/);
    assert.deepEqual(await hashes(restored.path), archiveBefore); assert.deepEqual(await hashes(missing!.path), missingBefore);
    assert.deepEqual(await hashes(f.project.root), before); assert.deepEqual(await hashes(f.vault), vaultBefore); assert.deepEqual(await hashes(f.repo), repoBefore);
    assert.deepEqual(f.calls(), { astra: 0, sol: 0 }); t.diagnostic("synthetic protocol coordinator turns=1; actual model/provider=0; worker turns=0");
  } catch (error) {
    failed = true;
    t.diagnostic("failed native fixture retained: " + f.root);
    if (server) t.diagnostic("fixture server output: " + server.output().slice(-12_000));
    throw error;
  } finally { socket?.terminate(); await server?.stop(); await f.close(failed); }
});

test("native selected conversation retains indexed intent with request or provider file missing", { timeout: 300_000 }, async t => {
  if (process.platform !== "win32") { t.skip("native archive pins need Windows"); return; }
  const f = await indexedStartupFixture();
  try {
    await f.prepare();
    const authority = new MasterConversationAuthority({ ...f.registration, scheduler: new FileScheduler(f.registration.schedulerPath), stageStorage: "indexed", runtimeStorage: "indexed" });
    const requestId = randomUUID();
    await authority.start({ requestId, masterId: f.registration.masterId, mode: "start", oldThreadId: null, cwd: f.repo,
      model: f.config.astra.model, effort: f.config.astra.effort, provider: "fixture", settingsSha256: (await f.manager.current())!.hash }, async dispatched => {
      await dispatched(); return { threadId: "missing-turn-thread", requestedModel: f.config.astra.model, resolvedModel: f.config.astra.model, modelProvider: "fixture", rerouted: false };
    });
    const lease = await authority.admitTurn({ requestId: randomUUID(), cwd: f.repo, model: f.config.astra.model, effort: f.config.astra.effort,
      threadId: "missing-turn-thread", text: "元の署名付きturn" }, { resident: true });
    await lease.dispatching(); await lease.bind("missing-turn-id");
    await lease.complete({ turnId: "missing-turn-id", status: "completed", finalText: "元の応答", contextInputTokens: null, contextWindow: null, lastUsage: null });
    const before = await hashes(f.project.root);
    for (const name of ["request.json", "provider.json"]) {
      const source = join(f.registration.turnRoot, lease.workId, name), retained = join(f.root, "retained-" + name);
      await rename(source, retained);
      let backup: Awaited<ReturnType<typeof backupSavedStorage>>;
      try { backup = await backupSavedStorage(f.project.root, join(f.root, name + "-missing")); } finally { await rename(retained, source); }
      const raw = await hashes(backup!.path);
      await withReadOnlyArchive(backup!.path, backup!.sha256, async snapshot => {
        const result = await snapshot.readConversation(f.registration.masterId, requestId);
        assert.equal(result.status, "held_pending_storage"); assert.equal(result.conversation!.stage, "completed");
        assert.equal(result.conversation!.identity!.threadId, "missing-turn-thread");
      });
      assert.deepEqual(await hashes(backup!.path), raw);
    }
    assert.deepEqual(await hashes(f.project.root), before); assert.deepEqual(f.calls(), { astra: 0, sol: 0 });
  } finally { await f.close(); }
});
