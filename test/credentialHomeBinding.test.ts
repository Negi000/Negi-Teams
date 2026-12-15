import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, symlink, writeFile, link as hardlink } from "node:fs/promises";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";
import { test } from "node:test";
import { assertCredentialHomeBindingUnchanged, assertWindowsCredentialPinExpectation, captureCredentialHomeBinding } from "../src/server/master/credentialHomeBinding.ts";

const windows = { skip: process.platform !== "win32" };
const ORIGINAL_AUTH = "synthetic credential fixture v1\n";
let fixtureRoot: string | undefined;

async function fixture() {
  if (fixtureRoot === undefined) fixtureRoot = await mkdtemp(join(dirname(import.meta.filename), ".credential-home-binding-"));
  const namespace = await mkdtemp(join(fixtureRoot, "namespace-"));
  const home = join(namespace, "home");
  const output = join(namespace, "output");
  await mkdir(home);
  await mkdir(output);
  await writeFile(join(home, "auth.json"), ORIGINAL_AUTH, { flag: "wx" });
  return { namespace, home, output, outputs: [output] as const };
}

async function cleanup(path: string): Promise<void> {
  const base=resolve(dirname(import.meta.filename)),target=resolve(path),rel=relative(base,target);
  assert(rel&&!isAbsolute(rel)&&!rel.startsWith(".."));
  await rm(target, { recursive: true, force: true });
}

test.after(async () => {
  if (fixtureRoot !== undefined) await cleanup(fixtureRoot);
});

test("captures a valid file auth pin without exposing credential bytes", windows, async () => {
  const f = await fixture();
  const binding = await captureCredentialHomeBinding(f.home, f.namespace, f.outputs);
  assert.equal(binding.home.toLowerCase(), f.home.toLowerCase());
  assert.equal(binding.credentialPin.mode, "file-auth-readonly-v1");
  assert.equal(binding.credentialPin.auth.sizeBytes, Buffer.byteLength(ORIGINAL_AUTH));
  assert.match(binding.credentialPin.auth.fileId, /^[a-f0-9]{8}:[a-f0-9]{16}$/);
  assert.match(binding.credentialPin.auth.sha256, /^[a-f0-9]{64}$/);
  assert.equal("bytes" in binding.credentialPin, false);
  assert(Object.isFrozen(binding));
  assert(Object.isFrozen(binding.credentialPin));
  assert(Object.isFrozen(binding.credentialPin.ancestors));
  assert(Object.isFrozen(binding.credentialPin.auth));
  assertWindowsCredentialPinExpectation(binding.credentialPin);
  await assertCredentialHomeBindingUnchanged(binding, f.namespace, f.outputs);
});

test("rejects a structurally valid fake binding while accepting the wire shape", windows, async () => {
  const f = await fixture();
  const binding = await captureCredentialHomeBinding(f.home, f.namespace, f.outputs);
  const clone = structuredClone(binding);
  assertWindowsCredentialPinExpectation(clone.credentialPin);
  await assert.rejects(assertCredentialHomeBindingUnchanged(clone, f.namespace, f.outputs), /original binding/);
});

test("detects auth content changed and restored through private timestamps", windows, async () => {
  const f = await fixture();
  const binding = await captureCredentialHomeBinding(f.home, f.namespace, f.outputs);
  const auth = join(f.home, "auth.json");
  await writeFile(auth, "synthetic credential fixture v2\n", { flag: "w" });
  await writeFile(auth, ORIGINAL_AUTH, { flag: "w" });
  await assert.rejects(assertCredentialHomeBindingUnchanged(binding, f.namespace, f.outputs), /mapping changed|file changed/);
});

test("rejects home and outputs outside the namespace or overlapping", windows, async () => {
  const f = await fixture();
  const outside = await mkdtemp(join(fixtureRoot!, "outside-"));
  const outsideHome = join(outside, "home");
  await mkdir(outsideHome);
  await writeFile(join(outsideHome, "auth.json"), ORIGINAL_AUTH, { flag: "wx" });
  await assert.rejects(captureCredentialHomeBinding(outsideHome, f.namespace, f.outputs), /scope invalid/);
  await assert.rejects(captureCredentialHomeBinding(f.home, f.namespace, [f.home]), /scope invalid/);
  const nestedOutput = join(f.home, "nested-output");
  await mkdir(nestedOutput);
  await assert.rejects(captureCredentialHomeBinding(f.home, f.namespace, [nestedOutput]), /scope invalid/);
});

test("rejects missing directories or auth file", windows, async () => {
  const f = await fixture();
  await rm(join(f.home, "auth.json"));
  await assert.rejects(captureCredentialHomeBinding(f.home, f.namespace, f.outputs));
  const missing = join(f.namespace, "missing");
  await assert.rejects(captureCredentialHomeBinding(missing, f.namespace, f.outputs));
  await assert.rejects(captureCredentialHomeBinding(f.home, join(f.namespace, "missing-namespace"), f.outputs));
});

test("rejects hardlinked and symlinked auth files", windows, async () => {
  const hardlinked = await fixture();
  await writeFile(join(hardlinked.namespace, "other-auth.json"), ORIGINAL_AUTH, { flag: "wx" });
  await rm(join(hardlinked.home, "auth.json"));
  await hardlink(join(hardlinked.namespace, "other-auth.json"), join(hardlinked.home, "auth.json"));
  await assert.rejects(captureCredentialHomeBinding(hardlinked.home, hardlinked.namespace, hardlinked.outputs), /regular single-link/);

  const linked = await fixture();
  await rm(join(linked.home, "auth.json"));
  await symlink(join(linked.namespace, "target-auth.json"), join(linked.home, "auth.json"));
  await writeFile(join(linked.namespace, "target-auth.json"), ORIGINAL_AUTH, { flag: "wx" });
  await assert.rejects(captureCredentialHomeBinding(linked.home, linked.namespace, linked.outputs), /regular single-link/);
});

test("rejects an ancestry retarget after binding", windows, async () => {
  const f = await fixture();
  const binding = await captureCredentialHomeBinding(f.home, f.namespace, f.outputs);
  const preserved = join(f.namespace, "preserved-home");
  await rename(f.home, preserved);
  await mkdir(f.home);
  await writeFile(join(f.home, "auth.json"), ORIGINAL_AUTH, { flag: "wx" });
  await assert.rejects(assertCredentialHomeBindingUnchanged(binding, f.namespace, f.outputs), /mapping changed|alias/);
});

test("rejects malformed and oversized credential pin wire values", windows, async () => {
  const f = await fixture();
  const binding = await captureCredentialHomeBinding(f.home, f.namespace, f.outputs);
  const pin = binding.credentialPin;
  const expectInvalid = (candidate: unknown) => assert.throws(() => assertWindowsCredentialPinExpectation(candidate));
  expectInvalid({ ...pin, extra: true });
  expectInvalid({ ...pin, home: "\\\\server\\share\\home" });
  expectInvalid({ ...pin, home: "\\\\?\\C:\\home" });
  expectInvalid({ ...pin, home: `${pin.home}\\..\\home` });
  expectInvalid({ ...pin, home: `${pin.home}${"x".repeat(4096)}` });
  expectInvalid({ ...pin, ancestors: [...pin.ancestors, ...pin.ancestors] });
  expectInvalid({ ...pin, ancestors: [{ ...pin.ancestors[0]!, path: `${pin.home}\\other` }, ...pin.ancestors.slice(1)] });
  expectInvalid({ ...pin, auth: { ...pin.auth, path: join(pin.home, "other.json") } });
  expectInvalid({ ...pin, auth: { ...pin.auth, fileId: "ABCDEF01:0000000000000001" } });
  expectInvalid({ ...pin, auth: { ...pin.auth, sha256: pin.auth.sha256.toUpperCase() } });
  expectInvalid({ ...pin, auth: { ...pin.auth, sizeBytes: MAX_AUTH_BYTES + 1 } });
});

const MAX_AUTH_BYTES = 1024 * 1024;
