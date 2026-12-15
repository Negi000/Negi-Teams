import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { LocalArchiveOrigin, checkedArchiveOriginDecision } from "../src/server/orchestration/storageArchiveOrigin.ts";
import type { LocalProjectConfiguration, ProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import type { ReadOnlyArchive, withReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";
import type { readArchivedProjectConfiguration } from "../src/server/orchestration/archivedProjectConfiguration.ts";
import type { readArchiveConversations } from "../src/server/orchestration/storageArchiveHistory.ts";

const qa = "E:/Negi-Teams/.qa-temp";
async function fixture() {
  const root = await mkdtemp(join(qa, "origin-fixture-")), setup = join(root, "fresh"); await mkdir(setup);
  let current: ProjectConfiguration[] = [{ schema: "negi-project-configuration/1", version: 1, previousHash: "0".repeat(64), hash: "a".repeat(64), projects: [] }];
  const original = [{ ...current[0], hash: "b".repeat(64), projects: [{ id: "old-project", preview: { settings: { title: "元の設定", repository: join(root, "original-repo") } } }] }] as ProjectConfiguration[];
  let units = [{ id: "setup", logicalRoot: join(root, "original") }], reads = 0, closed = 0, failClose = false, writes = 0;
  const configuration = { setup: { root: setup }, history: async () => structuredClone(current),
    withStableHistory: async (run: (history: ProjectConfiguration[]) => Promise<unknown>) => { writes++; return run(structuredClone(current)); } } as unknown as LocalProjectConfiguration;
  const readers = {
    openArchive: (async (_path, _sha, run) => {
      reads++; let active = true;
      const snapshot = { units: structuredClone(units), assertActive() { assert.ok(active, "expired"); } } as unknown as ReadOnlyArchive;
      try { const value = await run(snapshot); if (failClose) throw Error("native final verification failed"); return value; }
      finally { active = false; closed++; }
    }) as typeof withReadOnlyArchive,
    readSettings: (async snapshot => { snapshot.assertActive(); return structuredClone(original); }) as typeof readArchivedProjectConfiguration,
    readConversations: (async (_path, _sha, offset, limit, missingOffset) => ({ offset, limit, missingOffset, canExecute: false })) as unknown as typeof readArchiveConversations,
  };
  const registration = { archivePath: join(root, "archive"), archiveSha256: "c".repeat(64) };
  const service = new LocalArchiveOrigin(configuration, registration, readers);
  return { root, setup, configuration, registration, readers, service, original,
    change() { current.push({ ...current[0], version: 2, hash: "d".repeat(64) }); },
    replaceUnits() { units = [{ id: "setup", logicalRoot: join(root, "other-original") }]; },
    closeFailure(v: boolean) { failClose = v; }, counts: () => ({ reads, closed, writes }),
    close: () => rm(root, { recursive: true, force: true }) };
}

test("origin publishes a fresh signed reference, keeps old authority inactive and acknowledges the same decision after settings advance", async () => {
  const f = await fixture(); try {
    assert.equal((await f.service.status()).state, "unlinked");
    await assert.rejects(lstat(join(f.setup, "archive-origin")), { code: "ENOENT" });
    const p = await f.service.preview(); assert.deepEqual(f.counts(), { reads: 1, closed: 1, writes: 0 });
    assert.equal(p.reference.canExecute, false); assert.equal(p.reference.canRollback, false);
    assert.equal(p.reference.configurationHash, "a".repeat(64));
    const applied = await f.service.apply(p.decision); assert.equal(applied.saved, true); assert.equal(applied.executionStarted, false);
    f.change(); const before = f.counts(); assert.deepEqual(await f.service.apply(p.decision), applied);
    assert.equal(f.counts().reads, before.reads, "historical ACK must not reapply or resend");
    assert.equal((await f.service.status()).state, "linked");
    assert.equal((await f.service.settings()).history.at(-1)!.hash, "b".repeat(64));
    assert.deepEqual(await f.service.conversations(3, 6), { offset: 3, limit: 3, missingOffset: 6, canExecute: false });
    for (const name of ["task-state", "scheduler.jsonl", "authoring", "reviews"])
      await assert.rejects(lstat(join(f.setup, name)), { code: "ENOENT" });
    await assert.rejects(f.service.apply({ ...p.decision, requestId: randomUUID() }), /different decision/);
  } finally { await f.close(); }
});

test("changed preview or current configuration is rejected before origin storage exists", async () => {
  for (const change of ["configuration", "source", "proof"] as const) {
    const f = await fixture(); try {
      const p = await f.service.preview();
      if (change === "configuration") f.change(); else if (change === "source") f.replaceUnits(); else p.decision.proofSha256 = "e".repeat(64);
      await assert.rejects(f.service.apply(p.decision), /changed|differs/);
      await assert.rejects(lstat(join(f.setup, "archive-origin")), { code: "ENOENT" });
    } finally { await f.close(); }
  }
});

test("a close failure after commit retains publication and exact retry acknowledges it without another archive mutation", async () => {
  const f = await fixture(); try {
    const p = await f.service.preview(); f.closeFailure(true);
    await assert.rejects(f.service.apply(p.decision), /final verification/);
    assert.equal((await f.service.status()).state, "linked");
    const before = f.counts(); assert.equal((await f.service.apply(p.decision)).saved, true);
    assert.equal(f.counts().reads, before.reads); assert.equal(f.counts().reads, f.counts().closed);
  } finally { await f.close(); }
});

test("copied references, damaged signatures and partial origin files cannot become a linked history", async () => {
  const f = await fixture(); try {
    const p = await f.service.preview(); await f.service.apply(p.decision);
    const other = join(f.root, "other-fresh"); await mkdir(other); await cp(join(f.setup, "archive-origin"), join(other, "archive-origin"), { recursive: true });
    const copied = new LocalArchiveOrigin({ ...f.configuration, setup: { root: other } } as unknown as LocalProjectConfiguration, f.registration, f.readers);
    await assert.rejects(copied.status(), /reference differs/);
    const path = join(f.setup, "archive-origin", p.decision.requestId + ".json"), original = await readFile(path);
    const envelope = JSON.parse(original.toString()); envelope.receipt.data.reference += " "; await writeFile(path, JSON.stringify(envelope) + "\n");
    await assert.rejects(f.service.status(), /signature/); await writeFile(path, original);
    await writeFile(join(f.setup, "archive-origin", "partial.pending"), "partial");
    await assert.rejects(f.service.status(), /reconciliation/);
  } finally { await f.close(); }
});

test("fixed source paths, exact decisions and original-source overlap remain enforced", async () => {
  const f = await fixture(); try {
    for (const raw of [null, [], { requestId: randomUUID(), configurationHash: "a".repeat(64), proofSha256: "b".repeat(64), path: "other" },
      { requestId: "bad", configurationHash: "a".repeat(64), proofSha256: "b".repeat(64) }]) assert.throws(() => checkedArchiveOriginDecision(raw));
    assert.throws(() => new LocalArchiveOrigin(f.configuration, { archivePath: f.setup, archiveSha256: "a".repeat(64) }), /overlaps/);
    assert.throws(() => new LocalArchiveOrigin(f.configuration, { archivePath: "relative", archiveSha256: "a".repeat(64) }), /absolute/);
    f.original[0].projects[0].preview.settings.repository = f.setup;
    await assert.rejects(f.service.preview(), /overlaps/);
    await assert.rejects(f.service.conversations(-1), /offset/);
    assert.equal(f.counts().reads, f.counts().closed);
  } finally { await f.close(); }
});
