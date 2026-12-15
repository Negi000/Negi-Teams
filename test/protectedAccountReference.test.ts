import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import { access, link, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import {
  assertProtectedAccountCheckoutDisjoint,
  isProtectedAccountReferenceAuthority,
  openProtectedAccountReferenceAuthority,
  publishProtectedAccountAdmissionReceipt,
  readProtectedAccountAdmissionReceipt,
  type ProtectedAccountReferenceAuthority,
} from "../src/server/orchestration/protectedAccountReference.ts";
import type { TaskProviderAdmissionEvidence, TaskProviderAdmissionEvidenceContext } from "../src/server/orchestration/taskProviderAdmission.ts";
import { createTaskProviderAdmissionReceipt, encodeSignedTaskProviderAdmissionReceipt } from "../src/server/orchestration/taskProviderAdmissionReceipt.ts";

const SECRET = "server-owned-protected-account-secret-v17";
const PROVIDER = "openai";
const OPAQUE_ID = "private-account-v17-fixture";

const admissionHash = (value: string) => createHash("sha256").update(value).digest("hex");
const admissionPublicKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
async function admissionEvidence(authority: ProtectedAccountReferenceAuthority): Promise<TaskProviderAdmissionEvidence> {
  const accountRef = await authority.derive(PROVIDER, OPAQUE_ID);
  return { schema: "negi-task-account-admission-evidence/1", task: { runId: "run-v29", configSha256: admissionHash("config"),
    bindingHash: admissionHash("binding"), claimKey: "claim-v29", attemptId: "attempt-v29", intentId: "intent-v29", requestSha256: admissionHash("request") },
    selection: { sourceRef: "source-" + admissionHash("source"), sourceVersion: 1, accountRef, referenceVersion: authority.referenceVersion, authorityRef: authority.authorityRef },
    process: { tree: { schema: "negi-windows-job/2", id: "01234567-89ab-cdef-0123-456789abcdef", rootPid: 4001, supervisorPid: 4002,
      helperSha256: admissionHash("helper"), publicKey: admissionPublicKey }, rootStartToken: "1", imageSha256: admissionHash("image"),
      supervisorSourceSha256: admissionHash("supervisor"), launchProofSha256: admissionHash("launch"), envSha256: admissionHash("env"), credentialPinSha256: admissionHash("credential") },
    observedAccountRef: accountRef, at: "2026-10-16T00:00:00.000Z" };
}
function admissionContext(evidence: TaskProviderAdmissionEvidence): TaskProviderAdmissionEvidenceContext {
  return structuredClone({ task: evidence.task, selection: evidence.selection, process: evidence.process });
}

test("account authority publishes protected data without changing historical keys or granting live authority", { skip: process.platform !== "win32" }, async () => {
  const f = await fixture();
  try {
    const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    const evidence = await admissionEvidence(authority), expected = admissionContext(evidence), id = randomUUID(), before = structuredClone(evidence);
    const pending = publishProtectedAccountAdmissionReceipt(authority, evidence, expected, id);
    (evidence.task as { attemptId: string }).attemptId = "changed-after-call";
    (expected.selection as { sourceVersion: number }).sourceVersion = 2;
    const first = await pending, path = join(f.root, `task-account-admission-${id}.json`), bytes = await readFile(path);
    assert.deepEqual(first.receipt.evidence, before);
    assert.deepEqual(await publishProtectedAccountAdmissionReceipt(authority, before, admissionContext(before), id), first);
    assert.deepEqual(await readFile(path), bytes);
    const reopened = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    assert.deepEqual(await readProtectedAccountAdmissionReceipt(reopened, first.evidenceRef, admissionContext(before)), first.receipt);
    assert.deepEqual(await readFile(f.keyPath), f.key);
    assert.equal(bytes.includes(Buffer.from(OPAQUE_ID)), false);
    assert.equal(Object.hasOwn(first.receipt, "executionEnabled"), false);
    assert.equal(Object.hasOwn(first.receipt, "originalDispatchAccountVerified"), false);
    await authority.assertUnchanged();
    await assert.rejects(publishProtectedAccountAdmissionReceipt(authority, { ...before, at: "2026-10-16T00:00:01.000Z" }, admissionContext(before), id));
    assert.deepEqual(await readFile(path), bytes);
    await assert.rejects(authority.assertUnchanged(), /authority is invalid/);
  } finally { await remove(f.root); }
});

test("account receipt rejects copied authorities and a foreign issuer before publishing", async () => {
  const f = await fixture(), other = await fixture();
  try {
    const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    const foreign = await openProtectedAccountReferenceAuthority({ root: other.root, secret: SECRET, excludedRoots: [] });
    const evidence = await admissionEvidence(authority), expected = admissionContext(evidence), id = randomUUID();
    for (const fake of [{ ...authority }, new Proxy(authority, {}), JSON.parse(JSON.stringify(authority))]) {
      await assert.rejects(publishProtectedAccountAdmissionReceipt(original(fake), evidence, expected, id), /original authority/);
      await assert.rejects(readProtectedAccountAdmissionReceipt(original(fake), `task-account-admission:${id}#sha256=${admissionHash("absent")}`, expected), /original authority/);
    }
    await assert.rejects(publishProtectedAccountAdmissionReceipt(foreign, evidence, expected, id), /issuer differs/);
    assert.deepEqual(await readdir(f.root), ["server-signing-key"]);
    assert.deepEqual(await readdir(other.root), ["server-signing-key"]);
    await authority.assertUnchanged(); await foreign.assertUnchanged();
  } finally { await remove(f.root); await remove(other.root); }
});

test("account receipt corruption poisons the original authority even after byte restoration", { skip: process.platform !== "win32" }, async () => {
  const f = await fixture();
  try {
    const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    const evidence = await admissionEvidence(authority), expected = admissionContext(evidence);
    const saved = await publishProtectedAccountAdmissionReceipt(authority, evidence, expected, randomUUID());
    const path = join(f.root, `task-account-admission-${saved.receipt.id}.json`), bytes = await readFile(path);
    await writeFile(path, "corrupt owned fixture\n");
    await assert.rejects(readProtectedAccountAdmissionReceipt(authority, saved.evidenceRef, expected), /unavailable/);
    await writeFile(path, bytes);
    await assert.rejects(readProtectedAccountAdmissionReceipt(authority, saved.evidenceRef, expected), /authority is invalid/);
    await assert.rejects(authority.derive(PROVIDER, OPAQUE_ID), /authority is invalid/);
  } finally { await remove(f.root); }
});

test("raw and legacy proof-key forgeries and linked committed records fail closed", async () => {
  for (const mode of ["raw-key", "legacy-proof-key", "hard-link", "oversize"]) {
    const f = await fixture();
    try {
      const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
      const evidence = await admissionEvidence(authority), expected = admissionContext(evidence), id = randomUUID();
      const protectedKey = createHmac("sha256", SECRET).update("negi-policy-proofs/1\0").update(f.key).digest();
      const key = mode === "raw-key" ? f.key : mode === "legacy-proof-key" ? protectedKey :
        createHmac("sha256", protectedKey).update("negi-protected-account-admission/1\0").digest();
      const bytes = mode === "oversize" ? Buffer.alloc(24_001) : encodeSignedTaskProviderAdmissionReceipt(createTaskProviderAdmissionReceipt(evidence, id, evidence.at), key);
      const path = join(f.root, `task-account-admission-${id}.json`);
      await writeFile(path, bytes, { flag: "wx" });
      if (mode === "hard-link") await link(path, path + ".owned-link");
      const reference = `task-account-admission:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
      await assert.rejects(readProtectedAccountAdmissionReceipt(authority, reference, expected), /unavailable/);
      await assert.rejects(authority.assertUnchanged(), /authority is invalid/);
      assert.deepEqual(await readFile(f.keyPath), f.key);
    } finally { await remove(f.root); }
  }
});

type Fixture = { root: string; keyPath: string; key: Buffer };

async function fixture(key = Buffer.alloc(32, 0x2a)): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "negi-protected-account-v17-"));
  const keyPath = join(root, "server-signing-key");
  await writeFile(keyPath, key, { flag: "wx" });
  return { root, keyPath, key: Buffer.from(key) };
}

async function remove(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function original(value: unknown): ProtectedAccountReferenceAuthority {
  return value as ProtectedAccountReferenceAuthority;
}

test("opens an existing key read-only and exactly matches the legacy accountReference derivation", async () => {
  const f = await fixture();
  try {
    const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    const reopened = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    assert.deepEqual(Reflect.ownKeys(authority).sort(), ["assertUnchanged", "authorityRef", "derive", "referenceVersion", "schema"]);
    assert.equal(authority.schema, "negi-protected-account-authority/1");
    assert.equal(authority.referenceVersion, "protected-account-v1");
    assert.match(authority.authorityRef, /^authority-[0-9a-f]{64}$/);
    assert.equal(authority.authorityRef, reopened.authorityRef);
    assert(Object.isFrozen(authority));

    const protectedKey = createHmac("sha256", SECRET).update("negi-policy-proofs/1\0").update(f.key).digest();
    const expected = "account-" + createHmac("sha256", protectedKey).update("negi-provider-account/1\0")
      .update(JSON.stringify([PROVIDER, OPAQUE_ID])).digest("hex");
    assert.equal(await authority.derive(PROVIDER, OPAQUE_ID), expected);
    assert.equal(await authority.derive(PROVIDER, OPAQUE_ID), await reopened.derive(PROVIDER, OPAQUE_ID));

    const legacy = await HumanReviewProofStore.openExisting(f.root, 24_000, { secret: SECRET });
    assert.equal(await authority.derive(PROVIDER, OPAQUE_ID), await legacy.accountReference(PROVIDER, OPAQUE_ID));
    await authority.assertUnchanged();
    assert.deepEqual(await readdir(f.root), ["server-signing-key"]);
    assert.equal((await readFile(f.keyPath)).equals(f.key), true);
    assert.equal(authority.authorityRef.includes(SECRET), false);
    assert.equal(authority.authorityRef.includes(f.root), false);
    assert.equal(authority.authorityRef.includes(f.key.toString("hex")), false);
  } finally {
    await remove(f.root);
  }
});

test("rejects fake, cloned, and detached callers while retaining the original opaque authority", async () => {
  const f = await fixture();
  try {
    const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    const clone = { ...authority };
    const fake = {
      schema: authority.schema,
      authorityRef: authority.authorityRef,
      referenceVersion: authority.referenceVersion,
      derive: authority.derive,
      assertUnchanged: authority.assertUnchanged,
    };
    const proxy = new Proxy(authority, {});
    for (const candidate of [clone, Object.freeze(clone), fake, proxy]) {
      assert.equal(isProtectedAccountReferenceAuthority(candidate), false);
      await assert.rejects(original(candidate).derive(PROVIDER, OPAQUE_ID), /not the original authority/);
      await assert.rejects(original(candidate).assertUnchanged(), /not the original authority/);
    }
    assert.equal(isProtectedAccountReferenceAuthority(authority), true);
    const detached = authority.derive;
    await assert.rejects(detached(PROVIDER, OPAQUE_ID), /not the original authority/);
    assert.equal(await authority.derive(PROVIDER, OPAQUE_ID), await authority.derive(PROVIDER, OPAQUE_ID));
  } finally {
    await remove(f.root);
  }
});

test("validates secret, provider, opaque ID, and exact option shape without creating storage", async () => {
  const f = await fixture();
  const missing = join(f.root, "missing");
  try {
    for (const secret of ["short", "x".repeat(4097), "x".repeat(31) + "\n"]) {
      await assert.rejects(openProtectedAccountReferenceAuthority({ root: f.root, secret, excludedRoots: [] }), /secret invalid/);
    }
    for (const [providerId, opaqueId] of [["", "id"], ["provider/invalid", "id"], [PROVIDER, ""], [PROVIDER, "has space"],
      [PROVIDER, "line\nbreak"], [PROVIDER, "x".repeat(513)]] as const) {
      const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
      await assert.rejects(authority.derive(providerId, opaqueId), /provider account identity invalid/);
    }
    await assert.rejects(openProtectedAccountReferenceAuthority({ root: missing, secret: SECRET, excludedRoots: [] }));
    assert.equal(await exists(missing), false);
    const noKey = await mkdtemp(join(tmpdir(), "negi-protected-account-v17-no-key-"));
    try {
      await assert.rejects(openProtectedAccountReferenceAuthority({ root: noKey, secret: SECRET, excludedRoots: [] }));
      assert.deepEqual(await readdir(noKey), []);
    } finally {
      await remove(noKey);
    }
    await assert.rejects(openProtectedAccountReferenceAuthority({
      root: f.root,
      secret: SECRET,
      excludedRoots: [],
      extra: true,
    } as unknown as { root: string; secret: string; excludedRoots: readonly string[] }), /options invalid/);
  } finally {
    await remove(f.root);
  }
});

test("rejects noncanonical roots and excluded roots that overlap in either direction", async () => {
  const f = await fixture();
  const outside = await mkdtemp(join(tmpdir(), "negi-protected-account-v17-excluded-"));
  const nested = join(outside, "nested");
  try {
    await mkdir(nested);
    await assert.rejects(openProtectedAccountReferenceAuthority({ root: ".", secret: SECRET, excludedRoots: [] }), /root path/);
    const child = join(f.root, "child");
    const parent = dirname(f.root);
    for (const excluded of [f.root, child, parent])
      await assert.rejects(openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [excluded] }), /excluded roots overlap/);
    const redundant = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [outside, outside] });
    await redundant.assertUnchanged();
    const nestedExclusions = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [outside, nested] });
    await nestedExclusions.assertUnchanged();
  } finally {
    await remove(f.root);
    await remove(outside);
  }
});

test("rejects wrong-size, hardlinked, and symlinked signing keys", async t => {
  const wrong = await fixture(Buffer.alloc(33, 1));
  try {
    await assert.rejects(openProtectedAccountReferenceAuthority({ root: wrong.root, secret: SECRET, excludedRoots: [] }), /signing key invalid/);
  } finally {
    await remove(wrong.root);
  }

  const hardlinked = await fixture();
  try {
    await link(hardlinked.keyPath, join(hardlinked.root, "key-alias"));
    await assert.rejects(openProtectedAccountReferenceAuthority({ root: hardlinked.root, secret: SECRET, excludedRoots: [] }), /signing key invalid/);
  } finally {
    await remove(hardlinked.root);
  }

  const linked = await fixture();
  const moved = join(linked.root, "key-target");
  try {
    await rename(linked.keyPath, moved);
    try {
      await symlink(moved, linked.keyPath, process.platform === "win32" ? "file" : undefined);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM" || (error as NodeJS.ErrnoException).code === "EACCES") {
        t.skip("symlink creation is unavailable in this fixture environment");
        return;
      }
      throw error;
    }
    await assert.rejects(openProtectedAccountReferenceAuthority({ root: linked.root, secret: SECRET, excludedRoots: [] }), /signing key invalid/);
  } finally {
    await remove(linked.root);
  }
});

test("rejects a directory symlink as the authority root", async t => {
  const target = await fixture();
  const alias = `${target.root}-alias`;
  try {
    try {
      await symlink(target.root, alias, process.platform === "win32" ? "junction" : undefined);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM" || (error as NodeJS.ErrnoException).code === "EACCES") {
        t.skip("symlink creation is unavailable in this fixture environment");
        return;
      }
      throw error;
    }
    await assert.rejects(openProtectedAccountReferenceAuthority({ root: alias, secret: SECRET, excludedRoots: [] }), /directory identity invalid|alias rejected/);
  } finally {
    await remove(alias);
    await remove(target.root);
  }
});

test("does not depend on directory ctime and permanently invalidates after key change and restore", async () => {
  const f = await fixture();
  try {
    const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    await mkdir(join(f.root, "sibling"));
    await authority.assertUnchanged();
    await writeFile(f.keyPath, Buffer.alloc(32, 9));
    await assert.rejects(authority.assertUnchanged(), /is invalid/);
    await writeFile(f.keyPath, f.key);
    await assert.rejects(authority.assertUnchanged(), /is invalid/);
    await assert.rejects(authority.derive(PROVIDER, OPAQUE_ID), /is invalid/);
  } finally {
    await remove(f.root);
  }
});

test("permanently invalidates after a key read failure even when the key is restored", async () => {
  const f = await fixture();
  const moved = join(f.root, "server-signing-key.moved");
  try {
    const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    await rename(f.keyPath, moved);
    await assert.rejects(authority.assertUnchanged());
    await rename(moved, f.keyPath);
    await assert.rejects(authority.assertUnchanged(), /is invalid/);
  } finally {
    await remove(f.root);
  }
});

test("rejects an ancestry retarget and does not restore the old capability", async () => {
  const f = await fixture();
  const preserved = `${f.root}-preserved`;
  try {
    const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    await rename(f.root, preserved);
    await mkdir(f.root);
    await writeFile(join(f.root, "server-signing-key"), f.key, { flag: "wx" });
    await assert.rejects(authority.assertUnchanged());
    await assert.rejects(authority.derive(PROVIDER, OPAQUE_ID), /is invalid/);
  } finally {
    await remove(f.root);
    await remove(preserved);
  }
});

test("keeps the private capture independent of a mutable excludedRoots input", async () => {
  const f = await fixture();
  const excluded = await mkdtemp(join(tmpdir(), "negi-protected-account-v17-excluded-"));
  try {
    const options = { root: f.root, secret: SECRET, excludedRoots: [excluded] as string[] };
    const authority = await openProtectedAccountReferenceAuthority(options);
    options.excludedRoots[0] = f.root;
    await mkdir(join(excluded, "sibling"));
    await authority.assertUnchanged();
    assert.match(await authority.derive(PROVIDER, OPAQUE_ID), /^account-[0-9a-f]{64}$/);
  } finally {
    await remove(f.root);
    await remove(excluded);
  }
});

test("checks checkout disjointness against the private root while allowing an excluded target", async t => {
  const f = await fixture();
  const excluded = await mkdtemp(join(tmpdir(), "negi-protected-account-v17-checkout-"));
  const alias = `${f.root}-checkout-alias`;
  try {
    const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [excluded] });
    await assertProtectedAccountCheckoutDisjoint(authority, excluded);
    await assert.rejects(assertProtectedAccountCheckoutDisjoint(authority, f.root), /checkout|overlap|protected/);
    await assert.rejects(assertProtectedAccountCheckoutDisjoint(authority, join(f.root, "child")), /checkout|overlap|protected/);
    await assert.rejects(assertProtectedAccountCheckoutDisjoint(authority, dirname(f.root)), /checkout|overlap|protected/);
    await assert.rejects(assertProtectedAccountCheckoutDisjoint(authority, "relative-checkout"), /root path|checkout|canonical/);
    await assert.rejects(Reflect.apply(assertProtectedAccountCheckoutDisjoint, undefined, [authority, excluded, "extra"]), /arguments|checkout/);
    await authority.assertUnchanged();

    for (const candidate of [{ ...authority }, new Proxy(authority, {})]) {
      await assert.rejects(assertProtectedAccountCheckoutDisjoint(candidate as ProtectedAccountReferenceAuthority, excluded), /not the original authority/);
    }

    try {
      await symlink(f.root, alias, process.platform === "win32" ? "junction" : undefined);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM" || (error as NodeJS.ErrnoException).code === "EACCES") {
        t.diagnostic("checkout alias creation unavailable; alias case skipped");
      } else throw error;
    }
    if (await exists(alias))
      await assert.rejects(assertProtectedAccountCheckoutDisjoint(authority, alias), /checkout|invalid|alias/);
    await authority.assertUnchanged();
  } finally {
    await remove(alias);
    await remove(f.root);
    await remove(excluded);
  }
});

test("checkout disjointness fails closed after authority-root drift", async () => {
  const f = await fixture();
  const preserved = `${f.root}-preserved`;
  const checkout = await mkdtemp(join(tmpdir(), "negi-protected-account-v17-drift-checkout-"));
  try {
    const authority = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [checkout] });
    await rename(f.root, preserved);
    await mkdir(f.root);
    await writeFile(join(f.root, "server-signing-key"), f.key, { flag: "wx" });
    await assert.rejects(assertProtectedAccountCheckoutDisjoint(authority, checkout), /is invalid|directory identity/);
    await assert.rejects(authority.assertUnchanged(), /is invalid/);
  } finally {
    await remove(f.root);
    await remove(preserved);
    await remove(checkout);
  }
});

test("authority references change with secret or key and never expose raw key material", async () => {
  const f = await fixture();
  const alternate = await fixture(Buffer.alloc(32, 0x2b));
  try {
    const first = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET, excludedRoots: [] });
    const differentSecret = await openProtectedAccountReferenceAuthority({ root: f.root, secret: SECRET + "-other", excludedRoots: [] });
    const differentKey = await openProtectedAccountReferenceAuthority({ root: alternate.root, secret: SECRET, excludedRoots: [] });
    assert.notEqual(first.authorityRef, differentSecret.authorityRef);
    assert.notEqual(first.authorityRef, differentKey.authorityRef);
    assert.equal(first.authorityRef.includes(f.key.toString("hex")), false);
    assert.equal(first.authorityRef.includes(SECRET), false);
    assert.equal((await first.derive(PROVIDER, OPAQUE_ID)).includes(f.key.toString("hex")), false);
  } finally {
    await remove(f.root);
    await remove(alternate.root);
  }
});

test("authority opening and derivation retain no provisioning or arbitrary file mutation", async () => {
  const source = await readFile(resolve(import.meta.dirname, "../src/server/orchestration/protectedAccountReference.ts"), "utf8");
  assert.equal(source.includes("HumanReviewProofStore"), false);
  const derivation = source.slice(source.indexOf("async function deriveFor("), source.indexOf("async function admissionBytes("));
  const opening = source.slice(source.indexOf("export async function openProtectedAccountReferenceAuthority("));
  assert.equal(/\b(?:mkdir|writeFile|rename|unlink|rm)\b/.test(derivation + opening), false);
  assert.equal(source.includes("server-signing-key"), true);
});
