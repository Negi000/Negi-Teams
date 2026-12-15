import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { WebSocket } from "ws";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { backupSavedStorage, restoreBackupArchive } from "../src/server/orchestration/storageBackupArchive.ts";
import { withReadOnlyArchive, type ReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";
import { readArchivedTaskLedgerReview } from "../src/server/orchestration/archivedTaskLedgerReview.ts";

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
async function hashes(root: string) {
  const rows: Record<string, string | null> = {};
  async function scan(path: string, rel: string) { const info = await lstat(path); rows[rel] = info.isFile() ? hash(await readFile(path)) : null;
    if (info.isDirectory()) for (const name of (await readdir(path)).sort()) await scan(join(path, name), rel ? rel + "/" + name : name); }
  await scan(root, ""); return rows;
}

test("native archive verifies original executed Task and human Review history with original roots absent", { timeout: 900_000 }, async t => {
  if (process.platform !== "win32") { t.skip("native archive pins need Windows"); return; }
  const f = await indexedStartupFixture(); let server: Awaited<ReturnType<typeof f.launch>> | null = null, socket: WebSocket | null = null, failed = false;
  t.signal.addEventListener("abort", () => { failed = true; socket?.terminate(); }, { once: true });
  const request = async (url: string, options: RequestInit) => {
    const started = Date.now();
    try { return await fetch(url, { ...options, signal: AbortSignal.any([t.signal, AbortSignal.timeout(180_000)]) }); }
    finally { t.diagnostic(`${options.method ?? "GET"} ${new URL(url).pathname}: ${Date.now() - started}ms`); }
  };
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
    await writeFile(f.providerState, JSON.stringify({ accountId: "private-startup-fixture", workerFixture: true, models: [f.config.astra.model, f.config.sol.model].map(model => ({ model, efforts: ["medium"], inputModalities: ["text"] })), threads: {}, nextThread: 0, nextTurn: 0,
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
    const post = (operation: string, body: unknown) => request(server!.base + `/api/task-plans/v2/${draft.draftId}/${operation}`, {
      method: "POST", headers: { ...server!.headers, origin: server!.base, "content-type": "application/json" }, body: JSON.stringify(body) });
    const previewResponse = await post("preview", {}); assert.equal(previewResponse.status, 200); const reviewed = await previewResponse.json();
    const confirmed = await post("confirm", { expectedPreviewSha256: reviewed.previewSha256 }); assert.equal(confirmed.status, 200, await confirmed.text());
    const registered = JSON.parse(await readFile(join(f.project.root, "task-state", "versioned-tasks", draft.runId, "registration.json"), "utf8"));

    const get = async (path: string) => {
      const response = await request(server!.base + path, { headers: server!.headers });
      const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value;
    };
    const operate = async (path: string, body: unknown) => {
      const response = await request(server!.base + path, { method: "POST", headers: { ...server!.headers, origin: server!.base,
        "content-type": "application/json" }, body: JSON.stringify(body) });
      const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value;
    };
    await operate(`/api/tasks/${draft.runId}/start`, { configSha256: registered.configSha256, requestId: randomUUID() });
    t.diagnostic("synthetic contained worker requested once");
    const workerDeadline = Date.now() + 600_000; let terminal;
    for (;;) {
      const response = await request(server.base + `/api/tasks/${draft.runId}`, { headers: server.headers }), view = await response.json();
      if (response.status === 409) { assert.ok(Date.now() < workerDeadline, "authenticated worker observation timeout");
        await new Promise(accept => setTimeout(accept, 1500)); continue; }
      assert.equal(response.status, 200, JSON.stringify(view));
      if (!view.live && !view.completionPending && !["queued", "ready_for_worker"].includes(view.status)) { terminal = view; break; }
      assert.ok(Date.now() < workerDeadline, "worker terminal timeout"); await new Promise(accept => setTimeout(accept, 1500));
    }
    assert.equal(terminal.status, "ready_for_review", JSON.stringify(terminal)); assert.equal(terminal.verificationOutcome, "passed");
    const review = await get(`/api/reviews/${terminal.reviewId}`);
    assert.equal(review.canAccept, true); const acceptanceId = randomUUID(), feedbackId = randomUUID(), revokeId = randomUUID();
    await operate(`/api/reviews/${review.id}/accept`, { artifactSha256: review.artifactSha256, requestId: acceptanceId });
    assert.equal((await get(`/api/tasks/${draft.runId}`)).status, "accepted");
    await operate(`/api/reviews/${review.id}/feedback`, { artifactSha256: review.artifactSha256, requestId: feedbackId,
      text: "受入後の説明を次回短くしてください。", kind: "correction", scope: "future_preference" });
    await operate(`/api/reviews/${review.id}/revoke`, { artifactSha256: review.artifactSha256, requestId: revokeId, reason: "元の受入と取消の履歴を保持する" });
    assert.equal((await get(`/api/tasks/${draft.runId}`)).acceptedBy, null);
    const wire = await server.messages(); assert.equal(wire.filter(q => q.method === "turn/start").length, 2, "one synthetic planner and one worker only");
    socket.close(); await new Promise<void>(accept => socket!.once("close", () => accept())); socket = null;
    await server.stop(); server = null;
    t.diagnostic("normal indexed Task execution, Review acceptance/feedback/revocation saved");
    const before = await hashes(f.project.root), vaultBefore = await hashes(f.vault), repoBefore = await hashes(f.repo);
    const backup = await backupSavedStorage(f.project.root, join(f.root, "task-ledger-backup"));
    const restored = await restoreBackupArchive(backup.path, backup.sha256, join(f.root, "task-ledger-restored"));
    const archiveBefore = await hashes(restored.path), roots = [f.project.root, f.vault, f.repo];
    for (const root of roots) { const rel = relative(resolve(f.root), resolve(root)); assert.ok(rel && !rel.startsWith("..") && !isAbsolute(rel)); }
    let escaped: ReadOnlyArchive | null = null;
    for (const root of roots) await rename(root, root + "-unavailable");
    try {
      await withReadOnlyArchive(restored.path, backup.sha256, async snapshot => {
        escaped = snapshot;
        const result = await readArchivedTaskLedgerReview(snapshot, registered.config), history = result.ledgerReview;
        assert.ok(history); assert.equal(history.status, "authenticated_ledger_review_inputs", JSON.stringify(history.missingChecks));
        assert.equal(history.authentication, "ledger_review_inputs_only"); assert.equal(history.ledgerState!.status, "ready_for_review");
        assert.equal(history.ledgerState!.acceptedBy, null); assert.equal(history.operationalState, null);
        assert.equal(history.reviewState!.acceptance!.approvalRef, `user:http-review:${acceptanceId}`);
        assert.equal(history.reviewState!.revoked!.reasonRef, `user:http-review:${revokeId}`);
        assert.equal(history.feedback.length, 1); assert.equal(history.feedback[0].authenticated, true);
        assert.equal(history.feedback[0].text, "受入後の説明を次回短くしてください。");
        assert.equal(history.manifest!.configSha256, registered.configSha256);
        assert.ok(history.ledgerBytes!.length > 0); assert.ok(history.reviewBytes!.length > 0);
        assert.equal(result.planner?.status, "authenticated_planner_origin"); assert.equal(result.compilerSemantics?.status, "authenticated_compiler_selection");
        assert.ok(result.missingChecks.includes("task_ledger_review")); assert.ok(result.missingChecks.includes("original_runtime_scheduler_owner"));
        for (const capability of ["canExecute", "canAccept", "canApply", "canRollback"] as const) {
          assert.equal(result[capability], false); assert.equal(history[capability], false);
        }
        assert.equal("append" in history, false); assert.equal("create" in history, false);
      }, 300_000);
    } finally { for (const root of roots.reverse()) await rename(root + "-unavailable", root); }
    await assert.rejects(readArchivedTaskLedgerReview(escaped!, registered.config), /expired/);
    assert.deepEqual(await hashes(restored.path), archiveBefore); assert.deepEqual(await hashes(f.project.root), before);
    assert.deepEqual(await hashes(f.vault), vaultBefore); assert.deepEqual(await hashes(f.repo), repoBefore);
    assert.deepEqual(f.calls(), { astra: 0, sol: 0 }); t.diagnostic("synthetic protocol turns=2; actual model/provider=0; all archived/original bytes unchanged");
  } catch (error) {
    failed = true; t.diagnostic("failed native fixture retained: " + f.root);
    if (server) t.diagnostic("fixture server output: " + server.output().slice(-12_000)); throw error;
  } finally {
    socket?.terminate(); await server?.stop();
    const rel = relative(resolve(tmpdir()), resolve(f.root));
    assert.ok(rel && !rel.startsWith("..") && !isAbsolute(rel) && basename(f.root).startsWith("negi-authoring-"), "fixture cleanup outside temporary root");
    await f.close(failed);
  }
});
