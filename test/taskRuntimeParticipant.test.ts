import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { assertOriginalTaskRuntimeParticipant, assertTaskRuntimeParticipantAdmission, createTaskRuntimeFactory } from "../src/server/master/taskRuntimeFactory.ts";
import { openProtectedAccountReferenceAuthority } from "../src/server/orchestration/protectedAccountReference.ts";
import { openSelectedAccountSource } from "../src/server/orchestration/selectedAccountSource.ts";

test("participant authority cannot be reconstructed from facade fields or callbacks", async () => {
  let invoked = 0;
  const fake = { schema: "negi-task-runtime-participant/1", client: { initialize() { invoked++; } },
    verifyAccount() { invoked++; }, publishAdmission() { invoked++; }, stop() { invoked++; }, pid: 1, treeIdentity: {} };
  for (const value of [fake, Object.freeze({ ...fake }), new Proxy(fake, {}), JSON.parse(JSON.stringify(fake))]) {
    assert.throws(() => assertOriginalTaskRuntimeParticipant(value, {} as never, {} as never), /Original Task runtime participant/);
    await assert.rejects(assertTaskRuntimeParticipantAdmission(value, {} as never, {} as never, {} as never, {} as never), /Original Task runtime participant/);
  }
  assert.equal(invoked, 0);
  assert.throws(() => Reflect.apply(assertOriginalTaskRuntimeParticipant, undefined, [fake]), /three original/);
  await assert.rejects(Reflect.apply(assertTaskRuntimeParticipantAdmission, undefined, [fake]), /five original/);
});

test("participant launch rejects fabricated dispatch before source preparation or IO", async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-task-participant-v30-"));
  try {
    const authorityRoot = join(root, "authority"), sourceRoot = join(root, "source"), home = join(sourceRoot, "home"), runs = join(sourceRoot, "runs");
    await mkdir(authorityRoot); await mkdir(sourceRoot); await mkdir(home); await mkdir(runs);
    await writeFile(join(authorityRoot, "server-signing-key"), Buffer.alloc(32, 0x37), { flag: "wx" });
    const auth = Buffer.from("synthetic offline participant auth v30\n"), authPath = join(home, "auth.json");
    await writeFile(authPath, auth, { flag: "wx" });
    const authority = await openProtectedAccountReferenceAuthority({ root: authorityRoot, secret: "v30-owned-participant-signer-only-secret", excludedRoots: [sourceRoot] });
    const accountRef = await authority.derive("openai", "v30-synthetic-account");
    await writeFile(join(sourceRoot, "selection.json"), JSON.stringify({ schema: "negi-selected-account-source/1", sourceId: "participant-fixture", version: 1,
      accountRef, referenceVersion: authority.referenceVersion, authorityRef: authority.authorityRef }) + "\n", { flag: "wx" });
    const source = await openSelectedAccountSource({ root: sourceRoot, authority, excludedRoots: [authorityRoot] }), factory = createTaskRuntimeFactory(authority, source);
    for (const value of [{}, { schema: "negi-task-runtime-launch-context/1" }, new Proxy({ schema: "negi-task-runtime-launch-context/1" }, {})])
      await assert.rejects(factory.launchParticipant({} as never, value as never), /context invalid/);
    await assert.rejects(Reflect.apply(factory.launchParticipant, factory, [{}]), /requires original worktree and dispatch/);
    await assert.rejects(Reflect.apply(factory.launchParticipant, { ...factory }, [{}, {}]), /Original Task runtime factory/);
    assert.deepEqual(await readdir(runs), []); assert.deepEqual(await readFile(authPath), auth);
    assert.equal(factory.inspect().ownedWorktreeClaims, 0); assert.equal(factory.inspect().activeSessions, 0);
    await source.assertUnchanged(); await authority.assertUnchanged(); await factory.stop();
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.match(basename(root), /^negi-task-participant-v30-/);
    await rm(root, { recursive: true, force: true });
  }
});
