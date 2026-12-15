import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { setup } from "./helpers/taskAuthoringFixture.ts";
import { authorityFixture } from "./helpers/versionedTaskAuthorityFixture.ts";
import type { PreparedTaskWorktree } from "../src/server/orchestration/versionedTaskAuthority.ts";
import {
  createTaskRuntimeFactory,
  inspectTaskRuntimeSession,
  inspectTaskRuntimeAccountResult,
  readOriginalTaskRuntimeAccountEvidence,
  snapshotOriginalTaskRuntimeAccountEvidence,
  publishOriginalTaskRuntimeAccountReceipt,
  readOriginalTaskRuntimeAccountReceipt,
  assertTaskRuntimeAdmissionUnchanged,
  type TaskRuntimeAccountResult,
  type TaskRuntimeAdmission,
} from "../src/server/master/taskRuntimeFactory.ts";
import {
  openProtectedAccountReferenceAuthority,
  type ProtectedAccountReferenceAuthority,
} from "../src/server/orchestration/protectedAccountReference.ts";
import {
  openSelectedAccountSource,
  type SelectedAccountSource,
} from "../src/server/orchestration/selectedAccountSource.ts";

const windows = { skip: process.platform !== "win32" };
const SECRET = "task-runtime-factory-v26-synthetic-secret";
const AUTH_BYTES = Buffer.from("synthetic task runtime factory credential fixture v26\n", "utf8");
const app = dirname(import.meta.dirname);

type Factory = ReturnType<typeof createTaskRuntimeFactory>;
type Authority = ProtectedAccountReferenceAuthority;
type Source = SelectedAccountSource;

type Fixture = {
  base: string;
  authorityRoot: string;
  sourceRoot: string;
  checkout: string;
  runs: string;
  authPath: string;
  selectionPath: string;
  authority: Authority;
  source: Source;
  worktree?: PreparedTaskWorktree;
  issueWorktree?: () => Promise<PreparedTaskWorktree>;
  close(): Promise<void>;
};

async function fixture(prepared = false): Promise<Fixture> {
  const base = await mkdtemp(join(tmpdir(), "negi-task-runtime-factory-v26-"));
  const authorityRoot = join(base, "authority");
  const sourceRoot = join(base, "source");
  const checkout = join(base, "checkout");
  await Promise.all([mkdir(authorityRoot), mkdir(sourceRoot), mkdir(checkout)]);
  await writeFile(join(authorityRoot, "server-signing-key"), Buffer.alloc(32, 0x39), { flag: "wx" });
  const home = join(sourceRoot, "home");
  const runs = join(sourceRoot, "runs");
  await mkdir(home);
  await mkdir(runs);
  const authPath = join(home, "auth.json");
  await writeFile(authPath, AUTH_BYTES, { flag: "wx" });
  const authority = await openProtectedAccountReferenceAuthority({
    root: authorityRoot,
    secret: SECRET,
    excludedRoots: [sourceRoot],
  });
  const accountRef = await authority.derive("openai", "task-runtime-factory-v26");
  const selectionPath = join(sourceRoot, "selection.json");
  await writeFile(selectionPath, JSON.stringify({
    schema: "negi-selected-account-source/1",
    sourceId: "task-runtime-factory-source-v26",
    version: 1,
    referenceVersion: "protected-account-v1",
    authorityRef: authority.authorityRef,
    accountRef,
  }) + "\n", { flag: "wx" });
  const source = await openSelectedAccountSource({
    root: sourceRoot,
    authority,
    excludedRoots: [authorityRoot],
  });
  const old = prepared ? await setup() : null;
  let worktree: PreparedTaskWorktree | undefined;
  let issueWorktree: Fixture["issueWorktree"];
  if (old) {
    await old.tasks.close();
    const task = await authorityFixture(old, false);
    await task.confirm(); await task.createCheckout();
    // Reading an existing prepared approval does not enable the writer gate.
    const reader = task.authority(false);
    issueWorktree = () => reader.prepareRuntimeWorktree(task.config);
    worktree = await issueWorktree();
  }
  return { base, authorityRoot, sourceRoot, checkout, runs, authPath, selectionPath, authority, source, worktree, issueWorktree,
    close: async () => { await old?.close(); await cleanup(base); } };
}

async function cleanup(base: string): Promise<void> {
  const target = resolve(base);
  const parent = resolve(tmpdir());
  const relativeTarget = relative(parent, target);
  assert(relativeTarget && !isAbsolute(relativeTarget) && relativeTarget !== ".." &&
    !relativeTarget.startsWith(`..${sep}`));
  await rm(target, { recursive: true, force: true });
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function original<T>(value: unknown): T {
  return value as T;
}

function createFactory(f: Fixture): Factory {
  return createTaskRuntimeFactory(f.authority, f.source);
}

function assertHeld(factory: Factory, closed: boolean): void {
  const status = factory.inspect();
  assert(Object.isFrozen(status));
  assert.equal(status.closed, closed);
  assert.equal(status.terminationUnconfirmed, false);
  assert.equal(status.activeSessions, 0);
  assert.equal(status.pendingLaunch, false);
  assert.equal(status.ownedWorktreeClaims, 0);
  assert.equal(status.executionEnabled, false);
}

const rejection = /Task runtime|factory|authority|source|original|checkout|canonical|invalid|closed|unavailable|held|launch/i;

test("account evidence requires an original same-child result, never parsed diagnostics or caller input", async () => {
  for (const value of [{}, { schema: "negi-task-runtime-account-result/1" },
    Object.freeze({ schema: "negi-task-runtime-account-result/1" }), new Proxy({ schema: "negi-task-runtime-account-result/1" }, {})]) {
    const result = value as TaskRuntimeAccountResult;
    assert.throws(() => inspectTaskRuntimeAccountResult(result), /Original live Task runtime account result/);
    assert.throws(() => snapshotOriginalTaskRuntimeAccountEvidence(result, {} as never, {} as never, {} as never), /Original live Task runtime account result/);
    await assert.rejects(readOriginalTaskRuntimeAccountEvidence(result, {} as never, {} as never, {} as never), /Original live Task runtime account result/);
    await assert.rejects(publishOriginalTaskRuntimeAccountReceipt(result, {} as never, {} as never, {} as never), /Original live Task runtime account result/);
    await assert.rejects(readOriginalTaskRuntimeAccountReceipt(result, {} as never, {} as never, {} as never, "task-account-admission:fixture"), /Original live Task runtime account result/);
  }
  assert.throws(() => Reflect.apply(snapshotOriginalTaskRuntimeAccountEvidence, undefined, [{}]), /four original/);
  await assert.rejects(Reflect.apply(readOriginalTaskRuntimeAccountEvidence, undefined, [{}]), /four original/);
  await assert.rejects(Reflect.apply(publishOriginalTaskRuntimeAccountReceipt, undefined, [{}]), /four original/);
  await assert.rejects(Reflect.apply(readOriginalTaskRuntimeAccountReceipt, undefined, [{}]), /five original/);
});

test("signed or parsed admission data cannot become a live Task admission capability", async () => {
  for (const value of [{}, { schema: "negi-task-runtime-admission/1" }, { evidenceRef: "task-account-admission:fixture" },
    new Proxy({ schema: "negi-task-runtime-admission/1" }, {})])
    await assert.rejects(assertTaskRuntimeAdmissionUnchanged(value as TaskRuntimeAdmission), /Original Task runtime admission/);
  await assert.rejects(Reflect.apply(assertTaskRuntimeAdmissionUnchanged, undefined, [{}, {}]), /one original/);
});

test("requires original matching authority/source capabilities and reuses the original owner", windows, async () => {
  const first = await fixture();
  const second = await fixture();
  try {
    const reopenedSource = await openSelectedAccountSource({
      root: first.sourceRoot,
      authority: first.authority,
      excludedRoots: [first.authorityRoot],
    });
    const factory = createFactory(first);
    assert.strictEqual(createTaskRuntimeFactory(first.authority, reopenedSource), factory);
    assert.notStrictEqual(createFactory(second), factory);

    await assert.rejects(
      Promise.resolve().then(() => createTaskRuntimeFactory(first.authority, second.source)),
      rejection,
    );
    await assert.rejects(
      Promise.resolve().then(() => createTaskRuntimeFactory(second.authority, first.source)),
      rejection,
    );

    for (const forgedAuthority of [
      { ...first.authority },
      new Proxy(first.authority, {}),
    ]) {
      await assert.rejects(
        Promise.resolve().then(() => createTaskRuntimeFactory(original<Authority>(forgedAuthority), first.source)),
        rejection,
      );
    }
    for (const forgedSource of [
      { ...first.source },
      new Proxy(first.source, {}),
    ]) {
      await assert.rejects(
        Promise.resolve().then(() => createTaskRuntimeFactory(first.authority, original<Source>(forgedSource))),
        rejection,
      );
    }
    assertHeld(factory, false);
  } finally {
    await first.close();
    await second.close();
  }
});

test("factory receivers and session diagnostics remain original-only, with no raw process surface", windows, async () => {
  const f = await fixture();
  try {
    const factory = createFactory(f);
    const clone = Object.freeze(Object.create(
      Object.getPrototypeOf(factory),
      Object.getOwnPropertyDescriptors(factory),
    )) as Factory;
    const proxy = new Proxy(factory, {});
    for (const candidate of [clone, proxy]) {
      assert.throws(() => original<Factory>(candidate).inspect(), rejection);
      const launch = original<Factory>(candidate).launch as unknown as (...args: unknown[]) => Promise<unknown>;
      await assert.rejects(Promise.resolve().then(() => Reflect.apply(launch, candidate, [f.checkout])), rejection);
      const stop = original<Factory>(candidate).stop as unknown as () => Promise<void>;
      await assert.rejects(Promise.resolve().then(() => Reflect.apply(stop, candidate, [])), rejection);
    }

    assert.equal(typeof factory.launch, "function");
    assert.equal(typeof factory.inspect, "function");
    assert.equal(typeof factory.stop, "function");
    const prototype = Object.getPrototypeOf(factory);
    const keys = new Set([
      ...Reflect.ownKeys(factory),
      ...(prototype === null ? [] : Reflect.ownKeys(prototype)),
    ].map(String));
    for (const forbidden of ["child", "client", "process", "stdin", "stdout", "stream", "request"])
      assert.equal(keys.has(forbidden), false, forbidden);
    await assert.rejects(
      Promise.resolve().then(() => inspectTaskRuntimeSession(
        original<Parameters<typeof inspectTaskRuntimeSession>[0]>({}),
      )),
      rejection,
    );
  } finally {
    await f.close();
  }
});

test("rejects raw paths, parsed data, and extra worktree arguments", windows, async () => {
  const f = await fixture();
  try {
    const invalid: unknown[] = [
      "",
      "relative-checkout",
      `${f.checkout}\\.`,
      `${f.checkout}\u0000bad`,
      7,
      { path: f.checkout },
      f.checkout,
      { schema: "negi-prepared-task-worktree/1" },
    ];
    for (const value of invalid) {
      const factory = createFactory(f);
      const launch = factory.launch as unknown as (...args: unknown[]) => Promise<unknown>;
      await assert.rejects(
        Promise.resolve().then(() => Reflect.apply(launch, factory, [value])),
        /worktree|checkout|path|canonical|argument|invalid|options/i,
      );
      assertHeld(factory, false);
    }

    const factory = createFactory(f);
    const launch = factory.launch as unknown as (...args: unknown[]) => Promise<unknown>;
    await assert.rejects(
      Promise.resolve().then(() => Reflect.apply(launch, factory, [f.checkout, "unexpected"])),
      /argument|arity|exact|invalid|extra|options/i,
    );
    assertHeld(factory, false);
  } finally {
    await f.close();
  }
});

test("missing package fails before source preparation, native launch, or credential writes", windows, async () => {
  const f = await fixture(true);
  try {
    const authBefore = await readFile(f.authPath);
    const selectionBefore = await readFile(f.selectionPath);
    const runsBefore = await readdir(f.runs);
    const factory = createFactory(f);
    for (const forged of [{ ...f.worktree! }, new Proxy(f.worktree!, {}), JSON.parse(JSON.stringify(f.worktree))]) {
      await assert.rejects(factory.launch(forged), /original prepared/);
      assertHeld(factory, false);
    }
    await assert.rejects(factory.launch(f.worktree!), /Task runtime|package|unavailable|held/i);
    assertHeld(factory, false);
    await f.source.assertUnchanged();
    assert.deepEqual(await readFile(f.authPath), authBefore);
    assert.deepEqual(await readFile(f.selectionPath), selectionBefore);
    assert.deepEqual(await readdir(f.runs), runsBefore);

    const packageRoot = join(app, "tools", "negi-task-runtime");
    assert.equal(await exists(join(packageRoot, "manifest.json")), false);
    assert.equal(await exists(join(packageRoot, "bin")), false);
    assert.equal(await exists(join(packageRoot, "provenance")), false);
  } finally {
    await f.close();
  }
});

test("concurrent launches fail closed without creating two owned runs", windows, async () => {
  const f = await fixture(true);
  const other = await fixture();
  try {
    const factory = createFactory(f);
    const second = createFactory(other), differentCapability = await f.issueWorktree!();
    const first = factory.launch(f.worktree!);
    assert.equal(factory.inspect().pendingLaunch, true);
    assert.equal(factory.inspect().ownedWorktreeClaims, 1);
    const outcomes = await Promise.allSettled([
      first,
      factory.launch(f.worktree!),
      second.launch(differentCapability),
    ]);
    assert.equal(outcomes.length, 3);
    assert(outcomes.every(outcome => outcome.status === "rejected"));
    assert.match((outcomes[2] as PromiseRejectedResult).reason.message, /already claimed/);
    assertHeld(factory, false);
    assertHeld(second, false);
    assert.deepEqual(await readdir(f.runs), []);
    assert.deepEqual(await readdir(other.runs), []);
    // Known no-launch failure releases its claim, so a later owner reaches the
    // package check rather than inheriting a stale ownership lock.
    await assert.rejects(second.launch(differentCapability), /Task runtime|package|unavailable|held/i);
    await f.source.assertUnchanged();
  } finally {
    await f.close();
    await other.close();
  }
});

test("stop closes pending admission, blocks relaunch, and prepares no run", windows, async () => {
  const f = await fixture(true);
  try {
    const factory = createFactory(f);
    const launch = factory.launch(f.worktree!);
    assert.equal(factory.inspect().pendingLaunch, true);
    const stopping = factory.stop();
    const [launchResult, stopResult] = await Promise.allSettled([launch, stopping]);
    assert.equal(launchResult.status, "rejected");
    assert.equal(stopResult.status, "fulfilled");
    assertHeld(factory, true);
    await assert.rejects(factory.launch(f.worktree!), /closed|stopped|unavailable|held|factory/i);
    await factory.stop();
    assert.deepEqual(await readdir(f.runs), []);
    await f.source.assertUnchanged();
  } finally {
    await f.close();
  }
});
