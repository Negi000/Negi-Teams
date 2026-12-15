import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import {
  assertWindowsTaskPathsBindingUnchanged,
  assertWindowsTaskPathsExpectation,
  captureWindowsTaskPathsBinding,
  type WindowsTaskPathsExpectation,
} from "../src/server/master/windowsTaskPaths.ts";
import {
  captureCredentialHomeBinding,
  type WindowsCredentialPinExpectation,
} from "../src/server/master/credentialHomeBinding.ts";

const windows = { skip: process.platform !== "win32" };
const MARKER = "synthetic auth marker; never read by task-path capture\n";
const HASH = "a".repeat(64);
const mutable = <T>(value: T) => value as unknown as { -readonly [K in keyof T]: T[K] };

type MutablePin = {
  -readonly [K in keyof WindowsCredentialPinExpectation]: WindowsCredentialPinExpectation[K] extends object
    ? MutableDeep<WindowsCredentialPinExpectation[K]> : WindowsCredentialPinExpectation[K]
};
type MutableDeep<T> = T extends object ? { -readonly [K in keyof T]: MutableDeep<T[K]> } : T;
type MutableTaskPaths = MutableDeep<WindowsTaskPathsExpectation>;

function fileId(number: number): string {
  return `${number.toString(16).padStart(8, "0")}:${number.toString(16).padStart(16, "0")}`;
}

function syntheticPin(): MutablePin {
  const home = "C:\\fixture\\namespace\\home";
  return {
    mode: "file-auth-readonly-v1",
    home,
    ancestors: [
      { path: home, fileId: fileId(1) },
      { path: "C:\\fixture\\namespace", fileId: fileId(2) },
      { path: "C:\\fixture", fileId: fileId(3) },
      { path: "C:\\", fileId: fileId(4) },
    ],
    auth: { path: `${home}\\auth.json`, fileId: fileId(5), sha256: HASH, sizeBytes: MARKER.length },
  };
}

function syntheticTaskPaths(): MutableTaskPaths {
  return {
    mode: "split-task-paths-v1",
    cwd: { path: "C:\\fixture\\namespace\\cwd", fileId: fileId(11) },
    checkout: { path: "C:\\fixture\\namespace\\checkout", fileId: fileId(14) },
    output: { path: "C:\\fixture\\namespace\\output", fileId: fileId(12) },
    evidence: { path: "C:\\fixture\\namespace\\evidence", fileId: fileId(13) },
  };
}

function expectInvalid(value: unknown, pin: unknown = syntheticPin()): void {
  assert.throws(() => assertWindowsTaskPathsExpectation(value, pin as WindowsCredentialPinExpectation), /invalid/);
}

test("valid split paths enforce exact shape, canonical pins, and conservative disjointness", () => {
  const pin = syntheticPin();
  const value = syntheticTaskPaths();
  assert.doesNotThrow(() => assertWindowsTaskPathsExpectation(value, pin));

  const root = syntheticTaskPaths();
  mutable(root.cwd).path = "C:\\";
  expectInvalid(root, pin);

  const homeOverlap = syntheticTaskPaths();
  mutable(homeOverlap.cwd).path = "C:\\fixture\\namespace\\home\\task";
  expectInvalid(homeOverlap, pin);

  const caseOverlap = syntheticTaskPaths();
  mutable(caseOverlap.output).path = "C:\\FIXTURE\\NAMESPACE\\CWD";
  expectInvalid(caseOverlap, pin);

  const badId = syntheticTaskPaths();
  mutable(badId.evidence).fileId = "ABCDEF01:0000000000000001";
  expectInvalid(badId, pin);
});

test("shape validation rejects accessors, symbols, nonplain values, and credential-pin accessors", () => {
  const pin = syntheticPin();
  const base = syntheticTaskPaths();
  let getterInvoked = false;
  const accessor = { ...base } as unknown as Record<string, unknown>;
  Object.defineProperty(accessor, "cwd", {
    configurable: true,
    enumerable: true,
    get: () => { getterInvoked = true; return base.cwd; },
  });
  expectInvalid(accessor, pin);
  assert.equal(getterInvoked, false);

  const symbol = syntheticTaskPaths() as unknown as Record<PropertyKey, unknown>;
  symbol[Symbol("extra")] = true;
  expectInvalid(symbol, pin);

  const extra = syntheticTaskPaths() as unknown as Record<string, unknown>;
  Object.defineProperty(extra, "__proto__", { configurable: true, enumerable: true, value: true, writable: true });
  expectInvalid(extra, pin);
  expectInvalid(new Date(), pin);

  let pinGetterInvoked = false;
  const pinAccessor = syntheticPin() as unknown as Record<string, unknown>;
  Object.defineProperty(pinAccessor, "home", {
    configurable: true,
    enumerable: true,
    get: () => { pinGetterInvoked = true; return syntheticPin().home; },
  });
  expectInvalid(base, pinAccessor);
  assert.equal(pinGetterInvoked, false);
});

test("canonical task-path JSON budget and Unicode/long-path boundaries are enforced", () => {
  const pin = syntheticPin();
  const unicode = syntheticTaskPaths();
  mutable(unicode.cwd).path = "C:\\fixture\\namespace\\café";
  assert.doesNotThrow(() => assertWindowsTaskPathsExpectation(unicode, pin));

  const oversized = syntheticTaskPaths();
  mutable(oversized.checkout).path = `C:\\${"a".repeat(3000)}`;
  mutable(oversized.output).path = `C:\\${"b".repeat(3000)}`;
  mutable(oversized.evidence).path = `C:\\${"c".repeat(3000)}`;
  assert.ok(Buffer.byteLength(JSON.stringify(oversized), "utf8") > 8192);
  expectInvalid(oversized, pin);
});

let fixtureRoot: string | undefined;
let fixtureNumber = 0;

async function removeOwned(target: string, ownedRoot: string): Promise<void> {
  const root = resolve(ownedRoot);
  const resolvedTarget = resolve(target);
  const rel = relative(root, resolvedTarget);
  assert(resolvedTarget === root || (rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`)));
  await rm(resolvedTarget, { recursive: true, force: true });
}

async function hashFile(path: string): Promise<string> {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

async function filesystemFixture() {
  if (fixtureRoot === undefined) fixtureRoot = await mkdtemp(join(dirname(import.meta.filename), ".windows-task-paths-"));
  const namespace = await mkdtemp(join(fixtureRoot, `namespace-${fixtureNumber++}-`));
  const home = join(namespace, "home");
  const cwd = join(namespace, "cwd");
  const checkout = join(namespace, "checkout");
  const output = join(namespace, "output");
  const evidence = join(namespace, "evidence");
  await Promise.all([mkdir(home), mkdir(cwd), mkdir(checkout), mkdir(output), mkdir(evidence)]);
  const auth = join(home, "auth.json");
  await writeFile(auth, MARKER, { flag: "wx" });
  const credential = await captureCredentialHomeBinding(home, namespace, [cwd, output, evidence]);
  return { namespace, home, cwd, checkout, output, evidence, auth, credentialPin: credential.credentialPin };
}

test.after(async () => {
  if (fixtureRoot !== undefined) await removeOwned(fixtureRoot, fixtureRoot);
});

test("captures existing directories without creating or reading the auth leaf", windows, async () => {
  const fixture = await filesystemFixture();
  const beforeEntries = (await readdir(fixture.namespace)).sort();
  const beforeAuthHash = await hashFile(fixture.auth);
  const binding = await captureWindowsTaskPathsBinding(fixture.cwd, fixture.checkout, fixture.output, fixture.evidence, fixture.credentialPin);
  const afterEntries = (await readdir(fixture.namespace)).sort();
  const afterAuthHash = await hashFile(fixture.auth);

  assert.deepEqual(afterEntries, beforeEntries);
  assert.equal(afterAuthHash, beforeAuthHash);
  assert.equal(binding.kind, "windows-task-paths-binding");
  assert.match(binding.taskPaths.cwd.fileId, /^[a-f0-9]{8}:[a-f0-9]{16}$/);
  assert.match(binding.taskPaths.output.fileId, /^[a-f0-9]{8}:[a-f0-9]{16}$/);
  assert.match(binding.taskPaths.evidence.fileId, /^[a-f0-9]{8}:[a-f0-9]{16}$/);
  assert(Object.isFrozen(binding));
  assert(Object.isFrozen(binding.taskPaths));
  assert(Object.isFrozen(binding.taskPaths.cwd));
  await assertWindowsTaskPathsBindingUnchanged(binding);
});

test("missing directories fail without mkdir or fixture mutation", windows, async () => {
  const fixture = await filesystemFixture();
  const missing = join(fixture.namespace, "missing");
  const beforeEntries = (await readdir(fixture.namespace)).sort();
  await assert.rejects(captureWindowsTaskPathsBinding(fixture.cwd, fixture.checkout, missing, fixture.evidence, fixture.credentialPin), /invalid/);
  assert.equal(await (async () => { try { await readdir(missing); return true; } catch { return false; } })(), false);
  assert.deepEqual((await readdir(fixture.namespace)).sort(), beforeEntries);
});

test("normal output child writes do not change the directory binding", windows, async () => {
  const fixture = await filesystemFixture();
  const binding = await captureWindowsTaskPathsBinding(fixture.cwd, fixture.checkout, fixture.output, fixture.evidence, fixture.credentialPin);
  await writeFile(join(fixture.output, "ordinary-result.txt"), "synthetic output\n", { flag: "wx" });
  await assertWindowsTaskPathsBindingUnchanged(binding);
});

test("directory replacement permanently invalidates the original binding after restore", windows, async () => {
  const fixture = await filesystemFixture();
  const binding = await captureWindowsTaskPathsBinding(fixture.cwd, fixture.checkout, fixture.output, fixture.evidence, fixture.credentialPin);
  const preserved = join(fixture.namespace, "preserved-cwd");
  await rename(fixture.cwd, preserved);
  await mkdir(fixture.cwd);
  try {
    await assert.rejects(assertWindowsTaskPathsBindingUnchanged(binding), /invalid/);
  } finally {
    await removeOwned(fixture.cwd, fixture.namespace);
    await rename(preserved, fixture.cwd);
  }
  await assert.rejects(assertWindowsTaskPathsBindingUnchanged(binding), /invalid/);
});

test("credential home ancestor mismatch and post-call input mutation are rejected or detached", windows, async () => {
  const fixture = await filesystemFixture();
  const mismatch = structuredClone(fixture.credentialPin) as unknown as MutablePin;
  mutable(mismatch.ancestors[0]).fileId = fileId(99);
  await assert.rejects(captureWindowsTaskPathsBinding(fixture.cwd, fixture.checkout, fixture.output, fixture.evidence, mismatch), /invalid/);

  const mutablePin = structuredClone(fixture.credentialPin) as unknown as MutablePin;
  const operation = captureWindowsTaskPathsBinding(fixture.cwd, fixture.checkout, fixture.output, fixture.evidence, mutablePin);
  mutable(mutablePin.ancestors[0]).fileId = fileId(99);
  const binding = await operation;
  assert.equal(binding.taskPaths.cwd.path, fixture.cwd);
  await assertWindowsTaskPathsBindingUnchanged(binding);
});

test("detached, fake, and proxied bindings cannot renew the original observation", windows, async () => {
  const fixture = await filesystemFixture();
  const binding = await captureWindowsTaskPathsBinding(fixture.cwd, fixture.checkout, fixture.output, fixture.evidence, fixture.credentialPin);
  await assert.rejects(assertWindowsTaskPathsBindingUnchanged(structuredClone(binding)), /invalid/);
  await assert.rejects(assertWindowsTaskPathsBindingUnchanged(new Proxy(binding, {})), /invalid/);
  const fake = Object.freeze({ kind: binding.kind, taskPaths: binding.taskPaths });
  await assert.rejects(assertWindowsTaskPathsBindingUnchanged(fake), /invalid/);
});
