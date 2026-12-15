import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { scheduledMasterTurns } from "../src/server/orchestration/masterTurnAdmission.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler } from "../src/server/orchestration/scheduler.ts";
import { LocalStorageConsole } from "../src/server/orchestration/storageConsole.ts";
import { masterStorageTicket, withMasterStorageGuard } from "../src/server/orchestration/masterStorageGuard.ts";

test("signed indexed inspection performs provider I/O outside storage and preserves journal, DB and claim", {
  skip: process.platform !== "win32", timeout: 120_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), "negi-master-inspect-indexed-"));
  try {
    const root = join(dir, "authority"), turnRoot = join(dir, "turns"), cwd = join(dir, "checkout"), schedulerPath = join(dir, "scheduler.jsonl");
    await mkdir(join(root, "masters", "master"), { recursive: true }); await mkdir(turnRoot); await mkdir(cwd);
    await writeFile(join(root, "signing-key.json"), JSON.stringify({ schemaVersion: "negi-master-conversation-key/1", key: randomBytes(32).toString("hex") }) + "\n");
    await withMasterStorageGuard(root, async () => {});
    const registration = { root, turnRoot, schedulerPath, masterId: "master" }, inventory = new RuntimeJournalInventory(registration);
    const preview = await inventory.previewBaseline();
    await inventory.adoptBaseline({ decisionId: randomUUID(), expectedProofSha256: preview.proofSha256 });
    const scheduler = new FileScheduler(schedulerPath, { journal: inventory.schedulerJournal() });
    const lease = await scheduledMasterTurns({ root: turnRoot, masterId: "master", scheduler, journal: inventory.turnJournal() }).reserve({
      cwd, model: "saved-model", effort: "medium", threadId: "thread-a", text: "Native indexed retained request" });
    await lease.dispatching(); await lease.bind("turn-a"); await lease.unknown("interrupted metadata fixture");
    const before = await inventory.audit(), bytes = await readFile(inventory.databasePath), schedule = await readFile(schedulerPath);
    let calls = 0;
    const console = new LocalStorageConsole(registration, () => ({ maintenance: true, executionHeld: true, startupError: null }));
    console.registerMasterTurnInspection({ cwd, assertCurrent: async () => {}, configuredAccount: async () => "account-" + "1".repeat(64),
      inspectProvider: async input => { calls++; assert.equal(masterStorageTicket(root), undefined);
        return { ...input, providerId: "openai", found: true, completeSearch: true, status: "interrupted",
          processSafety: { complete: true, itemCount: 1, itemTypes: ["mcpToolCall"], noExecutableItems: false, sha256: "2".repeat(64) } }; } });
    const pending = await console.pendingMasterTurns();
    assert.deepEqual(pending.turns, [{ workId: lease.workId, model: "saved-model", effort: "medium" }]); assert.equal(calls, 0);
    const result = await console.inspectMasterTurn(lease.workId);
    assert.equal(calls, 1); assert.equal(result.providerStatus, "interrupted"); assert.equal(result.canClose, false);
    assert.deepEqual(await inventory.audit(), before);
    assert.equal(createHash("sha256").update(await readFile(inventory.databasePath)).digest("hex"), createHash("sha256").update(bytes).digest("hex"));
    assert.deepEqual(await readFile(schedulerPath), schedule);
    assert.equal((await scheduler.read()).state!.entries[0]!.status, "needs_reconciliation");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
