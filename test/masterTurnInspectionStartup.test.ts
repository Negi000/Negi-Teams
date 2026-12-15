import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler, versionedTaskRevisionWork, versionedTaskSchedulerEvent, type VersionedScheduledWork } from "../src/server/orchestration/scheduler.ts";
import { scheduledMasterTurns } from "../src/server/orchestration/masterTurnAdmission.ts";

test("actual indexed maintenance host retains V2 history readers for the Master list and inspection", {
  skip: process.platform !== "win32", timeout: 300_000,
}, async () => {
  const f = await indexedStartupFixture(); let server: Awaited<ReturnType<typeof f.launch>> | null = null;
  try {
    const accountRef = await f.project.accountReference("openai", "inspection-maintenance-fixture"), catalog = savedSetupCodexCatalog([
      { model: f.config.astra.model, efforts: ["medium"], inputModalities: ["text"] }], new Date().toISOString(), accountRef);
    for (const change of [{ kind: "register_profile", profile: { id: "inspection-coordinator", version: 1,
      adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, providerId: "openai", accountRef,
      model: f.config.astra.model, effort: "medium", requiredInputModalities: ["text"] } }]) {
      const current = (await f.manager.current())!, preview = await f.manager.preview(change, current.hash, [catalog]);
      await f.manager.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
    }
    const saved = (await f.manager.current())!; if (saved.schema !== "negi-project-configuration/2") throw Error("registry missing");
    const profile = saved.modelRegistry.profiles[0]!, change = { kind: "set_role_binding", binding: { scope: { kind: "global" }, role: "coordinator",
      profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash } };
    const preview = await f.manager.preview(change, saved.hash, [catalog]);
    await f.manager.save(change, saved.hash, preview.configuration.hash, randomUUID(), [catalog]);
    await f.prepare();
    const inventory = new RuntimeJournalInventory(f.registration), scheduler = new FileScheduler(f.registration.schedulerPath, {
      journal: inventory.schedulerJournal(), versionedTasks: true, verifyResultRevision: async () => true });
    await scheduler.ensureSubscriptionConfiguration();
    const work: VersionedScheduledWork = { schema: "negi-scheduled-task/2", id: "history-task", parentId: null, dependencies: [], checkout: f.repo,
      resources: [], reserveUsd: 0, logicalRole: "implementer", slotClass: "worker",
      permissionPolicy: { id: "fixture-code", sha256: "a".repeat(64), checkoutMode: "write" },
      configSha256: "b".repeat(64), bindingHash: "c".repeat(64), accountRef };
    const at = new Date().toISOString();
    await scheduler.append(versionedTaskSchedulerEvent(work, "history-submit", at, { type: "submit", work }));
    await scheduler.claim(work.id, "history-claim");
    await scheduler.append(versionedTaskSchedulerEvent(work, "history-result", at,
      { type: "settle", workId: work.id, outcome: "verified", evidenceRef: "fixture:root", actualCostUsd: null }));
    const validation = versionedTaskRevisionWork(work, 1);
    await scheduler.append(versionedTaskSchedulerEvent(validation, "revision-submit", at, { type: "submit", work: validation }));
    await scheduler.claim(validation.id, "revision-claim");
    await scheduler.append(versionedTaskSchedulerEvent(work, "history-revalidate", at,
      { type: "revalidate", workId: work.id, validationWorkId: validation.id, evidenceRef: "fixture:revision" }));
    await scheduler.append(versionedTaskSchedulerEvent(validation, "validation-result", at,
      { type: "settle", workId: validation.id, outcome: "verified", evidenceRef: "fixture:validation", actualCostUsd: null }));
    const lease = await scheduledMasterTurns({ root: f.registration.turnRoot, masterId: "negi-master", scheduler, journal: inventory.turnJournal() }).reserve({
      cwd: f.repo, model: f.config.astra.model, effort: "medium", threadId: "retained-thread", text: "Do not resend this retained request" });
    await lease.dispatching(); await lease.bind("retained-turn"); await lease.unknown("fixture unknown");
    const before = await readFile(f.registration.schedulerPath), head = (await inventory.audit()).head, observed = join(f.root, "readonly-participant-observation.jsonl");
    // Controlled semantic evidence isolates host participant wiring. The gate
    // still rejects the old missing-verifier path; this is not signed V2 proof QA.
    const preload = `import { FileScheduler } from ${JSON.stringify(new URL("../src/server/orchestration/scheduler.ts", import.meta.url).href)};
import { appendFileSync } from 'node:fs';
const revisionGate=FileScheduler.prototype.checkRevision;
FileScheduler.prototype.checkRevision=async function(event,state){if(event.action.type==='revalidate'){
 if(typeof this.verifyResultRevision!=='function')return revisionGate.call(this,event,state);
 appendFileSync(${JSON.stringify(observed)},JSON.stringify({registeredReader:true,event:event.key})+'\\n');return;
}return revisionGate.call(this,event,state);};`;
    server = await f.launch({ mode: "indexed", maintenance: true, preload, env: { NEGI_VERSIONED_TASKS: "saved-setup/1" } });
    const response = await fetch(server.base + "/api/storage/master-turns", { headers: server.headers });
    assert.equal(response.status, 200); const pending = await response.json();
    assert.deepEqual(pending.turns, [{ workId: lease.workId, model: f.config.astra.model, effort: "medium" }]);
    const inspection = await fetch(server.base + "/api/storage/master-turn-inspect", { method: "POST",
      headers: { ...server.headers, origin: server.base, "content-type": "application/json" }, body: JSON.stringify({ workId: lease.workId }) });
    assert.equal(inspection.status, 200); const view = await inspection.json();
    assert.equal(view.canClose, false); assert.equal(view.executionStarted, false); assert.equal(view.providerStatus, null);
    assert.equal(view.heldReasons.includes("provider-inspection-unavailable"), true);
    assert.ok((await readFile(observed, "utf8")).includes('"registeredReader":true'));
    assert.deepEqual(await readFile(f.registration.schedulerPath), before); assert.deepEqual((await inventory.audit()).head, head);
    assert.equal((await server.messages()).length, 0, "maintenance inspection must not launch the installed provider");
  } finally { await server?.stop(); await f.close(); }
});
