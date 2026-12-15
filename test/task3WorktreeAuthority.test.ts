import assert from "node:assert/strict";
import { test } from "node:test";
import { appendFile, lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import { git } from "./helpers/taskAuthoringFixture.ts";
import { Task3WorktreeAuthority, readPreparedTask3Worktree, claimPreparedTask3Worktree, releasePreparedTask3WorktreeClaim,
  assertPreparedTask3Worktree, readTask3PreparedWorktreeContext, readTask3PreparedWorktreeDelta, type PreparedTask3WorktreeClaim } from "../src/server/orchestration/task3WorktreeAuthority.ts";
import { createTypedExecutionProfile } from "../src/server/orchestration/providerExecutionContract.ts";
import { createExecutionRoleBinding } from "../src/server/orchestration/executionAssignment.ts";
import { createExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
import { configurationPreviewSha256 } from "../src/server/orchestration/savedProjectConfigurationEvidence.ts";
import { Task3Authoring } from "../src/server/orchestration/task3Authoring.ts";

async function missing(path: string) { await assert.rejects(lstat(path), error => (error as NodeJS.ErrnoException).code === "ENOENT"); }
const ref = (row: { id: string; version: number; hash: string }) => ({ id: row.id, version: row.version, hash: row.hash });

test("standalone Task3 ownership uses explicit new markers and remains readable through the default historical reader", { timeout: 300_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("standalone-owner"), creator = new Task3WorktreeAuthority(f.authority, "self-contained-shallow");
  const reader = new Task3WorktreeAuthority(f.authority);
  try {
    const prepared = await creator.prepare(f.id), diagnostic = readPreparedTask3Worktree(prepared);
    const root = join(f.authority.root, "runs", f.id), intentPath = join(root, "worktree-intent.json"), createdPath = join(root, "worktree-created.json");
    const intent = await readFile(intentPath), created = await readFile(createdPath);
    assert.equal(JSON.parse(intent.toString()).schema, "negi-task3-worktree-intent/2");
    assert.equal(JSON.parse(created.toString()).checkoutKind, "self-contained-shallow");
    assert.equal((await lstat(join(diagnostic.checkout, ".git"))).isDirectory(), true);
    assert.equal(git(diagnostic.checkout, ["--no-optional-locks", "status", "--short"]), "");
    assert.equal(git(diagnostic.checkout, ["rev-parse", "HEAD"]), diagnostic.baseSha);
    assert.ok(await reader.inspect(f.id)); assert.ok(await reader.prepare(f.id));
    assert.deepEqual(await readFile(intentPath), intent); assert.deepEqual(await readFile(createdPath), created);
    await writeFile(join(diagnostic.checkout, "docs", "result.txt"), "approved result\n");
    assert.deepEqual((await reader.inspectDelta(f.id))?.delta.map(row => row.path), ["docs/result.txt"]);
    await assertPreparedTask3Worktree(prepared);
    await writeFile(createdPath, JSON.stringify({ ...JSON.parse(created.toString()), checkoutKind: "linked" }));
    await assert.rejects(reader.inspect(f.id), /format chain/);
  } finally { await reader.close(); await creator.close(); await f.close(); }
});

test("new checkout creator preserves existing linked markers and their bytes", { timeout: 300_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("standalone-legacy"), old = new Task3WorktreeAuthority(f.authority), next = new Task3WorktreeAuthority(f.authority, "self-contained-shallow");
  try {
    const prepared = await old.prepare(f.id), root = join(f.authority.root, "runs", f.id);
    const intent = await readFile(join(root, "worktree-intent.json")), created = await readFile(join(root, "worktree-created.json"));
    assert.equal(JSON.parse(intent.toString()).schema, "negi-task3-worktree-intent/1");
    await next.prepare(f.id); await assertPreparedTask3Worktree(prepared);
    assert.deepEqual(await readFile(join(root, "worktree-intent.json")), intent); assert.deepEqual(await readFile(join(root, "worktree-created.json")), created);
  } finally { await next.close(); await old.close(); await f.close(); }
});

test("registered Task3 prepares the approved base despite later settings and dirty original, preserving source and branded ownership", { timeout: 300_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("three-roles"), owner = new Task3WorktreeAuthority(f.authority);
  let claim: PreparedTask3WorktreeClaim | null = null;
  try {
    assert.equal(await owner.read(f.id), null); await missing(join(f.configuration.setup.root, "worktrees3"));
    const newProfile = createTypedExecutionProfile({ id: f.profile.id, version: 2, adapterId: f.profile.adapterId,
      adapterVersion: f.profile.adapterVersion, providerId: f.profile.providerId, accountRef: f.profile.accountRef,
      model: "fixture-task3-model-next", parameters: { effort: "medium" }, requiredInputModalities: ["text"], requiredCapabilities: ["interrupt"] }, f.catalog);
    const oldBinding = f.settings.bindings.find(binding => binding.role.id === "document-author")!;
    const newBinding = createExecutionRoleBinding({ id: oldBinding.id, version: 2, scope: oldBinding.scope, role: oldBinding.role, profile: newProfile });
    const settings = createExecutionSettings({ version: 2, previousSettingsHash: f.settings.hash, roles: f.settings.roles, workflows: f.settings.workflows,
      profiles: [...f.settings.profiles, newProfile], bindings: [...f.settings.bindings, newBinding], policies: f.settings.policies, catalogs: f.settings.catalogs,
      selectedBindings: f.settings.selectedBindings.map(binding => binding.id === oldBinding.id ? ref(newBinding) : binding), selections: f.settings.selections });
    const current = (await f.configuration.current())!, preview = await f.configuration.preview({ kind: "prepare_execution_settings", settings }, current.hash, [], [f.catalog]);
    await f.configuration.save(preview.change, current.hash, preview.configuration.hash, randomUUID(), [], undefined,
      { previewSha256: configurationPreviewSha256(preview), settingsHash: settings.hash, catalogs: [f.catalog] });

    // Move the user's branch forward, then leave different staged/working bytes.
    const original = join(f.repo, "docs", "base.txt"); await writeFile(original, "later committed source\n");
    git(f.repo, ["add", "docs/base.txt"]); git(f.repo, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "later source"]);
    await writeFile(original, "staged user bytes\n"); git(f.repo, ["add", "docs/base.txt"]); await writeFile(original, "working user bytes\n");
    await mkdir(join(f.repo, "cache")); await writeFile(join(f.repo, "cache", "kept.bin"), "ignored user cache");
    await appendFile(join(f.repo, ".git", "info", "exclude"), "\ncache/\n"); await writeFile(join(f.repo, "untracked.txt"), "untracked user bytes\n");
    const beforeHead = git(f.repo, ["rev-parse", "HEAD"]), beforeStatus = git(f.repo, ["status", "--porcelain", "--untracked-files=all"]);
    const beforeIndex = await readFile(join(f.repo, ".git", "index")), beforeWorking = await readFile(original), beforeApproval = await readFile(f.config.approvedPlan.path);

    const registrationPath = join(f.authority.root, "registered", f.id + ".json");
    const beforeRegistration = await readFile(registrationPath);
    try {
      await assert.rejects(f.authority.withRegisteredWorktreeSource(f.id, async source => {
        assert.equal(source.config.configSha256, f.config.configSha256);
        await appendFile(registrationPath, " ");
      }), /registration differs/);
    } finally { await writeFile(registrationPath, beforeRegistration); }
    try {
      await assert.rejects(f.authority.withRegisteredWorktreeSource(f.id, async () => {
        await appendFile(f.config.approvedPlan.path, " ");
      }));
    } finally { await writeFile(f.config.approvedPlan.path, beforeApproval); }

    const plannerPath = f.request.artifacts.plannerEvidenceRef.split("#sha256=")[0]!, plannerBytes = await readFile(plannerPath);
    try {
      await assert.rejects(f.authority.withRegisteredWorktreeSource(f.id, async () => {
        await appendFile(plannerPath, " ");
        return "worktree result must remain held until the outer check";
      }), /Task artifact changed/);
    } finally { await writeFile(plannerPath, plannerBytes); }

    const prepared = await owner.prepare(f.id), diagnostic = readPreparedTask3Worktree(prepared);
    assert.equal(diagnostic.checkout, f.config.checkout); assert.equal(diagnostic.baseSha, f.config.assignment.baseSha);
    assert.equal(diagnostic.executionEnabled, false); assert.equal(diagnostic.diagnosticOnly, true);
    assert.equal(await readFile(join(f.config.checkout, "docs", "base.txt"), "utf8"), "base\n");
    await missing(join(f.config.checkout, "cache")); await missing(join(f.config.checkout, "untracked.txt"));
    assert.equal(git(f.config.checkout, ["rev-parse", "HEAD"]), f.config.assignment.baseSha);
    assert.equal(git(f.config.checkout, ["rev-parse", "--abbrev-ref", "HEAD"]), "HEAD");
    assert.equal(git(f.repo, ["rev-parse", "HEAD"]), beforeHead); assert.notEqual(beforeHead, f.config.assignment.baseSha);
    assert.deepEqual(await readFile(join(f.repo, ".git", "index")), beforeIndex);
    assert.deepEqual(await readFile(original), beforeWorking); assert.equal(git(f.repo, ["status", "--porcelain", "--untracked-files=all"]), beforeStatus);
    assert.equal(await readFile(join(f.repo, "cache", "kept.bin"), "utf8"), "ignored user cache");
    assert.deepEqual(await readFile(f.config.approvedPlan.path), beforeApproval);
    assert.throws(() => readPreparedTask3Worktree(structuredClone(prepared)), /original prepared capability/);
    claim = claimPreparedTask3Worktree(prepared);
    assert.throws(() => releasePreparedTask3WorktreeClaim(structuredClone(claim!)), /original active claim/);
    const context = await readTask3PreparedWorktreeContext(prepared, claim);
    assert.equal(context.config.configSha256, f.config.configSha256);
    assert.equal(context.config.assignment.roles.find(role => role.definition.id === "document-author")!.binding.profile.model, "fixture-task3-model");
    assert.deepEqual(context.verification, f.registration.subject.verification);

    const markerPath = join(f.authority.root, "runs", f.id, "worktree-created.json"), marker = await readFile(markerPath);
    const newBytes = Buffer.from("approved in-scope work\n");
    await writeFile(join(f.config.checkout, "docs", "result.txt"), newBytes);
    const delta = await readTask3PreparedWorktreeDelta(prepared, claim);
    assert.equal(delta.source.config.configSha256, f.config.configSha256);
    assert.deepEqual(delta.delta.map(file => [file.path, file.before, file.after?.sha256]),
      [["docs/result.txt", null, createHash("sha256").update(newBytes).digest("hex")]]);
    await assertPreparedTask3Worktree(prepared, claim);
    const replayed = await owner.prepare(f.id);
    assert.equal(await readFile(join(f.config.checkout, "docs", "result.txt"), "utf8"), "approved in-scope work\n");
    assert.deepEqual(await readFile(markerPath), marker);
    assert.throws(() => claimPreparedTask3Worktree(replayed), /already claimed/);
    const outside = join(f.config.checkout, "outside.txt"); await writeFile(outside, "keep this out-of-scope result\n");
    await assert.rejects(readTask3PreparedWorktreeDelta(prepared, claim), /invalidated/);
    assert.equal(await readFile(outside, "utf8"), "keep this out-of-scope result\n");
    await unlink(outside); assert.throws(() => readPreparedTask3Worktree(prepared), /original prepared capability/);
    releasePreparedTask3WorktreeClaim(claim); claim = null;
    await writeFile(outside, "out-of-scope delta after pin\n");
    await assert.rejects(owner.readClaimedDelta(f.id), /outside approved scope/);
    await unlink(outside);
    const combined = await owner.readClaimedDelta(f.id); assert.ok(combined);
    claim = combined.claim;
    assert.deepEqual(combined.delta, delta.delta);
    assert.equal(combined.source.config.configSha256, context.config.configSha256);
    await assert.rejects(owner.readClaimedDelta(f.id), /already claimed/);
    releasePreparedTask3WorktreeClaim(claim); claim = null;
    const fresh = await owner.read(f.id); assert.ok(fresh);
    const changed = JSON.parse(marker.toString("utf8")); changed.intentSha256 = "0".repeat(64);
    try { await writeFile(markerPath, JSON.stringify(changed)); await assert.rejects(assertPreparedTask3Worktree(fresh), /invalidated/); }
    finally { await writeFile(markerPath, marker); }
    const terminalCap = await owner.read(f.id); assert.ok(terminalCap);
    const gitPointer = join(f.config.checkout, ".git");
    await appendFile(gitPointer, "tampered metadata\n");
    await assert.rejects(assertPreparedTask3Worktree(terminalCap), /invalidated/);
    assert.match(await readFile(gitPointer, "utf8"), /tampered metadata/);
    assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 });
  } finally { if (claim) releasePreparedTask3WorktreeClaim(claim); await owner.close(); await f.close(); }
});

test("indexed worktree inspection shares its planner audit and withholds results when that audit closes unsuccessfully", { timeout: 300_000 }, async () => {
  const f = await registeredTask3WorkflowFixture("archive-indexed");
  let owner: Task3WorktreeAuthority | undefined, failClosing = false, observations = 0;
  try {
    const observe = f.provenance.withPreparationObservation;
    Object.defineProperty(f.provenance, "withPreparationObservation", { value: async (...args: Parameters<typeof observe>) => {
      observations++; const value = await observe(...args);
      if (failClosing) throw Error("indexed planner closing held");
      return value;
    } });
    const authoring = await Task3Authoring.open({ configuration: f.configuration, planner: f.provenance, assertWritable: () => {},
      withPlannerRead: (read, reuseHelper) => f.conversations.withStorage(read, reuseHelper) });
    let guardReads = 0, failGuardClosing = false;
    const plannerRead = authoring.authority.withHistoricalPlannerRead.bind(authoring.authority);
    authoring.authority.withHistoricalPlannerRead = async (read, reuseHelper) => {
      const result = await plannerRead(read, reuseHelper);
      if (reuseHelper) {
        guardReads++;
        if (failGuardClosing) throw Error("indexed storage closing held");
      }
      return result;
    };
    let reads = 0, writes = 0;
    const read = authoring.preparation.withVerifiedExecutionInputRead.bind(authoring.preparation);
    const write = authoring.preparation.withVerifiedExecutionInputs.bind(authoring.preparation);
    authoring.preparation.withVerifiedExecutionInputRead = (...args) => { reads++; return read(...args); };
    authoring.preparation.withVerifiedExecutionInputs = (...args) => { writes++; return write(...args); };
    owner = new Task3WorktreeAuthority(authoring.authority);
    const prepared = await owner.prepare(f.id); assert.ok(prepared);
    assert.equal(reads, 0, "materialization retains the independent pre/post execution-input checks");
    assert.ok(writes > 0);
    const originalWrites = writes, before = observations;
    const guardsBefore = guardReads;
    const inspected = await owner.inspect(f.id); assert.ok(inspected);
    assert.equal(guardReads - guardsBefore, 1, "one original planner guard closes before publishing inspection");
    assert.equal(reads, 1); assert.equal(writes, originalWrites);
    assert.equal(observations - before, 1);
    assert.equal(inspected.source.config.configSha256, f.config.configSha256);
    const context = f.prepared.artifacts.contextRef.split("#sha256=")[0]!, original = await readFile(context);
    failClosing = true;
    await assert.rejects(owner.inspect(f.id), /indexed planner closing held/);
    failClosing = false;
    await writeFile(context, "changed retained compiler context\n");
    try { await assert.rejects(owner.inspect(f.id), /hash|digest|changed|differs/); }
    finally { await writeFile(context, original); }
    assert.deepEqual(await owner.inspect(f.id), inspected);
    failGuardClosing = true;
    await assert.rejects(owner.inspect(f.id), /indexed storage closing held/);
    await assert.rejects(owner.readClaimedDelta(f.id), /indexed storage closing held/);
    failGuardClosing = false;
    const delta = await owner.readClaimedDelta(f.id); assert.ok(delta);
    releasePreparedTask3WorktreeClaim(delta.claim);
    assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 });
  } finally { await owner?.close(); await f.close(); }
});

test("retained Task3 worktree intent fences read and every preparation without repeating Git or creating a pool", { timeout: 180_000 }, async () => {
  const f = await registeredTask3WorkflowFixture(), owner = new Task3WorktreeAuthority(f.authority);
  try {
    const path = join(f.authority.root, "runs", f.id, "worktree-intent.json"), original = Buffer.from(JSON.stringify({
      schema: "negi-task3-worktree-intent/1", id: f.id, configSha256: f.config.configSha256, checkout: f.config.checkout }));
    await writeFile(path, original); const before = git(f.repo, ["worktree", "list", "--porcelain"]);
    await assert.rejects(owner.prepare(f.id), /unfinished worktree intent/);
    await assert.rejects(owner.read(f.id), /unfinished worktree intent/);
    const reopened = new Task3WorktreeAuthority(f.authority);
    await assert.rejects(reopened.prepare(f.id), /unfinished worktree intent/); await reopened.close();
    assert.deepEqual(await readFile(path), original); assert.equal(git(f.repo, ["worktree", "list", "--porcelain"]), before);
    await missing(f.config.checkout); await missing(join(f.configuration.setup.root, "worktrees3"));
    await missing(join(f.authority.root, "worktree-pool-intent.json")); assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 });
  } finally { await owner.close(); await f.close(); }
});

test("changed Task3 source and a foreign preexisting worktree pool are preserved and held", { timeout: 180_000 }, async () => {
  const f = await registeredTask3WorkflowFixture(), owner = new Task3WorktreeAuthority(f.authority);
  try {
    const spec = await readFile(f.spec);
    try { await appendFile(f.spec, "new mandatory source\n"); await assert.rejects(owner.prepare(f.id)); }
    finally { await writeFile(f.spec, spec); }
    await missing(join(f.authority.root, "worktree-pool-intent.json"));
    await mkdir(f.config.checkout, { recursive: true }); const foreign = join(f.config.checkout, "foreign.txt"); await writeFile(foreign, "unowned user data\n");
    await assert.rejects(owner.prepare(f.id), /original worktree pool missing or partial/);
    await assert.rejects(owner.read(f.id), /original worktree pool missing or partial/);
    assert.equal(await readFile(foreign, "utf8"), "unowned user data\n"); await missing(join(f.authority.root, "worktree-pool-origin.json"));
    await missing(join(f.authority.root, "runs", f.id, "worktree-intent.json")); assert.deepEqual(f.taskRuntimeCalls(), { astra: 0, sol: 0 });
  } finally { await owner.close(); await f.close(); }
});
