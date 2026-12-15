import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { FileScheduler, versionedTaskRevisionWork, versionedTaskSchedulerEvent, type VersionedScheduledWork,
  type SchedulerJournal } from "../src/server/orchestration/scheduler.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { MasterConversationAuthority } from "../src/server/orchestration/masterConversations.ts";
import { LocalStorageConsole } from "../src/server/orchestration/storageConsole.ts";
import { withMasterStorageGuard } from "../src/server/orchestration/masterStorageGuard.ts";

const at = "2026-10-10T00:00:00.000Z";
const host = () => ({ maintenance: true, executionHeld: true, startupError: null });
const windows = { skip: process.platform !== "win32" };

test("a host journal preserves constructor participants and path without granting a legacy scheduler V2 authority", async () => {
  const paths: string[] = [];
  const journal: SchedulerJournal = { withStorage: run => run(), audit: async value => { paths.push(value.path); }, appendIntent: async () => {} };
  const path = resolve(tmpdir(), "no-created-scheduler-" + randomUUID());
  const registration = { versionedTasks: true };
  const source = new FileScheduler(path, registration);
  registration.versionedTasks = false;
  (source as { path: string }).path = path + "-changed-public-display";
  const bound = source.usingJournal(journal);
  assert.equal(bound.path, path); assert.equal(bound.versionedTasks, true);
  await bound.read(); assert.deepEqual(paths, [path]);
  assert.equal(new FileScheduler(path).usingJournal(journal).versionedTasks, false);
});

for (const action of ["revalidate", "abandon_revision_candidate"] as const) {
  test(`indexed Master startup and maintenance retain the installed V2 ${action} verifier`, windows, async () => {
    const temporaryRoot = resolve(tmpdir()), dir = await mkdtemp(join(temporaryRoot, "negi-v2-startup-"));
    const registration = { root: join(dir, "authority"), turnRoot: join(dir, "turns"), schedulerPath: join(dir, "scheduler.jsonl"), masterId: "master" };
    const cwd = join(dir, "checkout");
    try {
      await mkdir(join(registration.root, "masters", "master"), { recursive: true }); await mkdir(registration.turnRoot); await mkdir(cwd);
      await writeFile(join(registration.root, "signing-key.json"), JSON.stringify({ schemaVersion: "negi-master-conversation-key/1", key: randomBytes(32).toString("hex") }) + "\n");
      await withMasterStorageGuard(registration.root, async () => {});
      const preparation = new LocalStorageConsole(registration, host);
      await preparation.apply((await preparation.preview("stage-adopt")).decision);
      await preparation.apply((await preparation.preview("runtime-adopt")).decision);
      let allowed = true, revisionReads = 0, abandonmentReads = 0, foreignReads = 0;
      const participants = { versionedTasks: true,
        verifyResultRevision: async () => { revisionReads++; return allowed; },
        verifyRevisionCandidateAbandon: async () => { abandonmentReads++; return allowed; } };
      const inventory = new RuntimeJournalInventory(registration);
      const scheduler = new FileScheduler(registration.schedulerPath, { ...participants, journal: inventory.schedulerJournal() });
      await scheduler.ensureSubscriptionConfiguration();
      const work: VersionedScheduledWork = { schema: "negi-scheduled-task/2", id: "startup-task", parentId: null, dependencies: [], checkout: cwd,
        resources: [], reserveUsd: 0, logicalRole: "implementer", slotClass: "worker",
        permissionPolicy: { id: "fixture-code", sha256: "a".repeat(64), checkoutMode: "write" },
        configSha256: "b".repeat(64), bindingHash: "c".repeat(64), accountRef: "account-" + "d".repeat(64) };
      await scheduler.append(versionedTaskSchedulerEvent(work, "root-submit", at, { type: "submit", work }));
      await scheduler.claim(work.id, "root-claim");
      await scheduler.append(versionedTaskSchedulerEvent(work, "root-result", at,
        { type: "settle", workId: work.id, outcome: "verified", evidenceRef: "fixture:root", actualCostUsd: null }));
      const validation = versionedTaskRevisionWork(work, 1);
      await scheduler.append(versionedTaskSchedulerEvent(validation, "revision-submit", at, { type: "submit", work: validation }));
      await scheduler.claim(validation.id, "revision-claim");
      if (action === "revalidate") {
        await scheduler.append(versionedTaskSchedulerEvent(work, "root-revalidate", at,
          { type: "revalidate", workId: work.id, validationWorkId: validation.id, evidenceRef: "fixture:revision" }));
        await scheduler.append(versionedTaskSchedulerEvent(validation, "validation-result", at,
          { type: "settle", workId: validation.id, outcome: "verified", evidenceRef: "fixture:validation", actualCostUsd: null }));
      } else await scheduler.append(versionedTaskSchedulerEvent(validation, "candidate-abandon", at,
        { type: "abandon_revision_candidate", workId: validation.id, evidenceRef: "fixture:abandon" }));
      const before = await readFile(registration.schedulerPath), head = (await inventory.audit()).head;
      const proofReads = () => action === "revalidate" ? revisionReads : abandonmentReads;
      const constructorOptions = { ...participants, journal: { withStorage: <T>(run: () => Promise<T>) => run(),
        audit: async () => { foreignReads++; throw Error("Foreign journal must be replaced"); }, appendIntent: async () => { assert.fail("No writes"); } } };
      const authority = new MasterConversationAuthority({ ...registration, scheduler: new FileScheduler(registration.schedulerPath, constructorOptions),
        stageStorage: "indexed", runtimeStorage: "indexed" });
      // A later edit to the caller's options must not replace captured authority.
      constructorOptions.verifyResultRevision = constructorOptions.verifyRevisionCandidateAbandon = async () => false;
      const initialReads = proofReads();
      await authority.assertStartupSafe(cwd);
      assert.ok(proofReads() > initialReads); assert.equal(foreignReads, 0);
      await assert.rejects(new LocalStorageConsole(registration, host).assertIndexedExecutionAllowed(cwd));
      const console = new LocalStorageConsole(registration, host, participants);
      const beforeConsole = proofReads(); await console.assertIndexedExecutionAllowed(cwd);
      assert.ok(proofReads() > beforeConsole);
      const pending = await console.conversationStatus(randomUUID()); assert.equal(pending.result, null); assert.equal(pending.ownerPending, false);
      allowed = false;
      await assert.rejects(authority.assertStartupSafe(cwd)); await assert.rejects(console.assertIndexedExecutionAllowed(cwd));
      assert.deepEqual(await readFile(registration.schedulerPath), before); assert.deepEqual((await inventory.audit()).head, head);
      assert.equal(foreignReads, 0);
    } finally {
      const location = relative(temporaryRoot, resolve(dir));
      assert.ok(location && !location.startsWith("..") && !isAbsolute(location) && location.startsWith("negi-v2-startup-"));
      await rm(dir, { recursive: true, force: true });
    }
  });
}
