import assert from "node:assert/strict";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import {
  assertWindowsRootLaunchExpectation,
  decodeWindowsRootLaunchProof,
  type WindowsRootLaunchBinding,
  type WindowsRootLaunchExpectation,
} from "../src/server/master/windowsRootAttestation.ts";
import type { WindowsCredentialPinExpectation } from "../src/server/master/credentialHomeBinding.ts";
import { RESIDENT_DIAGNOSTIC_PROFILE } from "../src/server/master/residentDiagnosticRuntimePackage.ts";
import {
  observeWindowsRootConnection,
  type WindowsRootConnectionLease,
} from "../src/server/master/windowsProcessTree.ts";

const sha = (character: string) => character.repeat(64);
const ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const EXECUTABLE = "C:\\trusted\\worker.exe";
const CWD = "C:\\negi\\run";
const ARGS = ["--synthetic", "C:\\negi\\run"];

test("resident execution accommodates its fixed extended descriptor without changing earlier bounds", () => {
  const abi = "negi-resident-master-app-server/3";
  const tools = RESIDENT_DIAGNOSTIC_PROFILE.descriptor.split(";")[1];
  const descriptor = `${abi};${tools};credentials=pinned-readonly-file;account=backend-single-get-v1;turn=opaque-generation-v1;callback=owner-turn-v1`;
  assert.equal(descriptor.length, 416);
  assert.doesNotThrow(() => assertWindowsRootLaunchExpectation({ imageSha256: sha("a"), abi, descriptor }));
  assert.throws(() => assertWindowsRootLaunchExpectation({ imageSha256: sha("a"), abi: "negi-resident-master-app-server/2", descriptor }));
  assert.throws(() => assertWindowsRootLaunchExpectation({ imageSha256: sha("a"), abi, descriptor: "x".repeat(513) }));
});

type RawLaunchProof = Readonly<{
  schema: string;
  proof: string;
  signature: string;
}>;

type SyntheticFixture = {
  binding: WindowsRootLaunchBinding;
  proof: Record<string, unknown>;
  privateKey: KeyObject;
};

function credentialPin(): WindowsCredentialPinExpectation {
  return {
    mode: "file-auth-readonly-v1",
    home: "C:\\negi\\home",
    ancestors: [
      { path: "C:\\negi\\home", fileId: "00000001:0000000000000001" },
      { path: "C:\\negi", fileId: "00000001:0000000000000002" },
      { path: "C:\\", fileId: "00000001:0000000000000003" },
    ],
    auth: {
      path: "C:\\negi\\home\\auth.json",
      fileId: "00000001:0000000000000010",
      sha256: sha("a"),
      sizeBytes: 32,
    },
  };
}

function makeFixture(withCredential: boolean): SyntheticFixture {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const publicKey = (pair.publicKey.export({ format: "der", type: "spki" }) as Buffer).toString("base64");
  const identity: WindowsRootLaunchBinding["identity"] = {
    schema: "negi-windows-job/2",
    id: ID,
    rootPid: 1001,
    supervisorPid: 1002,
    helperSha256: sha("b"),
    publicKey,
  };
  const pin = credentialPin();
  const expected: WindowsRootLaunchExpectation = {
    imageSha256: sha("c"),
    abi: "negi-synthetic-abi-2",
    descriptor: "synthetic-root-proof",
    ...(withCredential ? { credentialPin: pin } : {}),
  };
  const binding: WindowsRootLaunchBinding = {
    identity,
    nonce: sha("d"),
    supervisorSourceSha256: sha("e"),
    parentPid: 1000,
    envSha256: sha("f"),
    executable: EXECUTABLE,
    args: [...ARGS],
    cwd: CWD,
    expected,
  };
  const proof: Record<string, unknown> = {
    schema: withCredential ? "negi-windows-root-launch/3" : "negi-windows-root-launch/2",
    id: ID,
    rootPid: 1001,
    supervisorPid: 1002,
    helperSha256: sha("b"),
    publicKey,
    supervisorSourceSha256: sha("e"),
    parentPid: 1000,
    parentStartToken: "1004",
    supervisorStartToken: "1005",
    supervisorImageFileId: "00000001:0000000000000006",
    nonce: sha("d"),
    probeNonce: null,
    startToken: "1003",
    imagePath: EXECUTABLE,
    imageFileId: "00000001:0000000000000007",
    imageSha256: sha("c"),
    imageSizeBytes: 4096,
    args: [...ARGS],
    cwd: CWD,
    abi: "negi-synthetic-abi-2",
    descriptor: "synthetic-root-proof",
    envPolicy: withCredential ? "credential-direct-sanitized-v1" : "direct-sanitized-v1",
    envSha256: sha("f"),
    ...(withCredential ? { credentialPin: pin } : {}),
    jobAssigned: true,
    resumed: true,
    at: "2026-10-15T00:00:00.000Z",
  };
  return { binding, proof, privateKey: pair.privateKey };
}

function signProof(proof: Record<string, unknown>, privateKey: KeyObject): RawLaunchProof {
  const bytes = Buffer.from(JSON.stringify(proof), "utf8");
  const signature = sign("RSA-SHA256", bytes, privateKey);
  return {
    schema: String(proof.schema),
    proof: bytes.toString("base64"),
    signature: signature.toString("base64"),
  };
}

function mutatedProof(fixture: SyntheticFixture, mutate: (proof: Record<string, unknown>) => void): RawLaunchProof {
  const proof = structuredClone(fixture.proof);
  mutate(proof);
  return signProof(proof, fixture.privateKey);
}

function decodeValid(fixture: SyntheticFixture): ReturnType<typeof decodeWindowsRootLaunchProof> {
  return decodeWindowsRootLaunchProof(signProof(fixture.proof, fixture.privateKey), fixture.binding);
}

test("accepts an RSA-2048 synthetic ABI2 proof and preserves the legacy wire", () => {
  const fixture = makeFixture(false);
  assertWindowsRootLaunchExpectation(fixture.binding.expected);
  const decoded = decodeValid(fixture);
  assert(decoded);
  assert.equal(decoded.schema, "negi-windows-root-launch/2");
  assert.equal(Object.hasOwn(decoded, "credentialPin"), false);
  assert.deepEqual(decoded, fixture.proof);
});

test("accepts an RSA-2048 synthetic /3 proof with the credential pin", () => {
  const fixture = makeFixture(true);
  assertWindowsRootLaunchExpectation(fixture.binding.expected);
  const decoded = decodeValid(fixture);
  assert(decoded);
  assert.equal(decoded.schema, "negi-windows-root-launch/3");
  assert.deepEqual(decoded.credentialPin, fixture.binding.expected.credentialPin);
  assert.deepEqual(decoded, fixture.proof);
});

test("rejects schema and environment-policy downgrades", () => {
  const fixture = makeFixture(true);
  const schemaDowngrade = mutatedProof(fixture, proof => { proof.schema = "negi-windows-root-launch/2"; });
  assert.equal(decodeWindowsRootLaunchProof(schemaDowngrade, fixture.binding), null);
  const envelopeDowngrade = { ...signProof(fixture.proof, fixture.privateKey), schema: "negi-windows-root-launch/2" };
  assert.equal(decodeWindowsRootLaunchProof(envelopeDowngrade, fixture.binding), null);
  const policyDowngrade = mutatedProof(fixture, proof => { proof.envPolicy = "direct-sanitized-v1"; });
  assert.equal(decodeWindowsRootLaunchProof(policyDowngrade, fixture.binding), null);
});

test("rejects credential pin extra fields, wrong file identity, and wrong hash", () => {
  const fixture = makeFixture(true);
  const extra = mutatedProof(fixture, proof => {
    const pin = proof.credentialPin as Record<string, unknown>;
    proof.credentialPin = { ...pin, extra: true };
  });
  assert.equal(decodeWindowsRootLaunchProof(extra, fixture.binding), null);
  const wrongFileId = mutatedProof(fixture, proof => {
    const pin = proof.credentialPin as WindowsCredentialPinExpectation;
    proof.credentialPin = { ...pin, auth: { ...pin.auth, fileId: "00000001:0000000000000011" } };
  });
  assert.equal(decodeWindowsRootLaunchProof(wrongFileId, fixture.binding), null);
  const wrongHash = mutatedProof(fixture, proof => {
    const pin = proof.credentialPin as WindowsCredentialPinExpectation;
    proof.credentialPin = { ...pin, auth: { ...pin.auth, sha256: sha("9") } };
  });
  assert.equal(decodeWindowsRootLaunchProof(wrongHash, fixture.binding), null);
});

test("rejects nonce and signature tampering even when the mutated proof is re-signed or envelope-shaped", () => {
  const fixture = makeFixture(true);
  const wrongNonce = mutatedProof(fixture, proof => { proof.nonce = sha("8"); });
  assert.equal(decodeWindowsRootLaunchProof(wrongNonce, fixture.binding), null);
  const tampered = signProof(fixture.proof, fixture.privateKey);
  const signature = Buffer.from(tampered.signature, "base64");
  signature[0] = signature[0]! ^ 1;
  assert.equal(decodeWindowsRootLaunchProof({ ...tampered, signature: signature.toString("base64") }, fixture.binding), null);
});

test("rejects expectation mismatch and cross-version credential presence", () => {
  const fixture = makeFixture(true);
  const mismatched: WindowsRootLaunchBinding = {
    ...fixture.binding,
    expected: { ...fixture.binding.expected, imageSha256: sha("7") },
  };
  assert.equal(decodeValid({ ...fixture, binding: mismatched }), null);

  const abi2 = makeFixture(false);
  assert.equal(decodeWindowsRootLaunchProof(signProof(fixture.proof, fixture.privateKey), abi2.binding), null);
  const abi3 = makeFixture(true);
  assert.equal(decodeWindowsRootLaunchProof(signProof(abi2.proof, abi2.privateKey), abi3.binding), null);
});

test("a decoded plain proof is observation data and cannot be used as a live lease", () => {
  const fixture = makeFixture(true);
  const decoded = decodeValid(fixture);
  assert(decoded);
  assert.equal(typeof (decoded as unknown as { renew?: unknown }).renew, "undefined");
  assert.equal("kind" in decoded, false);
  const io = new PassThrough();
  try {
    assert.equal(observeWindowsRootConnection(
      decoded as unknown as WindowsRootConnectionLease,
      {}, io, io,
    ), null);
  } finally {
    io.destroy();
  }
});

test("rejects an invalid credential expectation before accepting any signed /3 proof", () => {
  const fixture = makeFixture(true);
  const malformed: WindowsRootLaunchBinding = {
    ...fixture.binding,
    expected: {
      ...fixture.binding.expected,
      credentialPin: {
        ...fixture.binding.expected.credentialPin!,
        auth: { ...fixture.binding.expected.credentialPin!.auth, fileId: "not-a-file-id" },
      },
    },
  };
  assert.equal(decodeValid({ ...fixture, binding: malformed }), null);
  const valid = decodeValid(fixture);
  assert(valid);
});
