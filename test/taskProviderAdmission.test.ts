import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import {
  assertTaskProviderAdmissionEvidenceContext,
  decodeTaskProviderAdmissionEvidence,
  encodeTaskProviderAdmissionEvidence,
  parseTaskProviderAdmissionEvidence,
  taskProviderAdmissionEvidenceSha256,
  TASK_PROVIDER_ADMISSION_EVIDENCE_SCHEMA,
  TASK_PROVIDER_ADMISSION_REFERENCE_VERSION,
  type TaskProviderAdmissionEvidence,
} from "../src/server/orchestration/taskProviderAdmission.ts";

const invalidError = { message: "Task provider admission evidence invalid" } as const;
const hashA = "a".repeat(64);
const hashB = "b".repeat(64);
const hashC = "c".repeat(64);
const hashD = "d".repeat(64);
const hashE = "e".repeat(64);
const accountRef = `account-${hashA}`;
const sourceRef = `source-${hashB}`;
const authorityRef = `authority-${hashC}`;

// Synthetic RSA keys are reused across fixtures and a valid-key substitution.
const publicKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey
  .export({ format: "der", type: "spki" }).toString("base64");
const otherPublicKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey
  .export({ format: "der", type: "spki" }).toString("base64");

type Mutable<T> = T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
type FixtureEvidence = Mutable<TaskProviderAdmissionEvidence>;

function evidence(): FixtureEvidence {
  return {
    schema: TASK_PROVIDER_ADMISSION_EVIDENCE_SCHEMA,
    task: {
      runId: "repo-token-1",
      configSha256: hashA,
      bindingHash: hashB,
      claimKey: "claim-fixture",
      attemptId: "attempt-fixture",
      intentId: "intent-fixture",
      requestSha256: hashC,
    },
    selection: {
      sourceRef,
      sourceVersion: 7,
      accountRef,
      referenceVersion: TASK_PROVIDER_ADMISSION_REFERENCE_VERSION,
      authorityRef,
    },
    process: {
      tree: {
        schema: "negi-windows-job/2",
        id: "01234567-89ab-cdef-0123-456789abcdef",
        rootPid: 4101,
        supervisorPid: 4102,
        helperSha256: hashD,
        publicKey,
      },
      rootStartToken: "1",
      imageSha256: hashE,
      supervisorSourceSha256: hashA,
      launchProofSha256: hashB,
      envSha256: hashC,
      credentialPinSha256: hashD,
    },
    observedAccountRef: accountRef,
    at: "2026-10-16T00:00:00.000Z",
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function reject(value: unknown): void {
  assert.throws(() => parseTaskProviderAdmissionEvidence(value), invalidError);
}

function rejectContext(value: unknown, expected: unknown): void {
  assert.throws(() => assertTaskProviderAdmissionEvidenceContext(value, expected as never), invalidError);
}

function reverseObjects(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, child: unknown) => {
    if (!child || typeof child !== "object" || Array.isArray(child)) return child;
    return Object.fromEntries(Object.entries(child as Record<string, unknown>).reverse());
  }));
}

test("canonical evidence is deterministic, detached, deeply frozen, and hashable", () => {
  const input = evidence();
  const parsed = parseTaskProviderAdmissionEvidence(input);
  const bytes = encodeTaskProviderAdmissionEvidence(input);

  assert.ok(bytes.length <= 16 * 1024);
  assert.equal(bytes.subarray(-1).toString(), "\n");
  assert.deepEqual(Object.keys(JSON.parse(bytes.toString("utf8"))), ["schema", "task", "selection", "process", "observedAccountRef", "at"]);
  assert.equal(Object.isFrozen(parsed), true);
  assert.equal(Object.isFrozen(parsed.task), true);
  assert.equal(Object.isFrozen(parsed.selection), true);
  assert.equal(Object.isFrozen(parsed.process), true);
  assert.equal(Object.isFrozen(parsed.process.tree), true);

  input.task.claimKey = "mutated-after-capture";
  assert.equal(parsed.task.claimKey, "claim-fixture");
  assert.throws(() => { (parsed as unknown as FixtureEvidence).task.claimKey = "cannot-mutate"; }, TypeError);

  const jsonClone = JSON.parse(bytes.toString("utf8")) as unknown;
  const clonedParsed = parseTaskProviderAdmissionEvidence(jsonClone);
  assert.deepEqual(clonedParsed, parsed);
  assert.equal(encodeTaskProviderAdmissionEvidence(reverseObjects(evidence())).equals(bytes), true);
  assert.equal(decodeTaskProviderAdmissionEvidence(bytes).at, parsed.at);
  assert.equal(taskProviderAdmissionEvidenceSha256(evidence()), createHash("sha256").update(bytes).digest("hex"));
});

test("context validation independently rejects task, selection, and process substitutions", () => {
  const input = evidence();
  const expected = { task: clone(input.task), selection: clone(input.selection), process: clone(input.process) };
  assert.doesNotThrow(() => assertTaskProviderAdmissionEvidenceContext(input, expected));

  const substitutions: Array<[string, (value: FixtureEvidence) => void]> = [
    ["task.runId", value => { value.task.runId = "repo-token-2"; }],
    ["task.configSha256", value => { value.task.configSha256 = hashD; }],
    ["task.bindingHash", value => { value.task.bindingHash = hashD; }],
    ["task.claimKey", value => { value.task.claimKey = "other-claim"; }],
    ["task.attemptId", value => { value.task.attemptId = "other-attempt"; }],
    ["task.intentId", value => { value.task.intentId = "other-intent"; }],
    ["task.requestSha256", value => { value.task.requestSha256 = hashD; }],
    ["selection.sourceVersion", value => { value.selection.sourceVersion = 8; }],
    ["selection.sourceRef", value => { value.selection.sourceRef = `source-${hashD}`; }],
    ["selection.authorityRef", value => { value.selection.authorityRef = `authority-${hashD}`; }],
    ["selection.accountRef", value => {
      value.selection.accountRef = `account-${hashB}`;
      value.observedAccountRef = value.selection.accountRef;
    }],
    ["process.pid", value => { value.process.tree.rootPid = 4103; }],
    ["process.supervisorPid", value => { value.process.tree.supervisorPid = 4104; }],
    ["process.treeId", value => { value.process.tree.id = "fedcba98-7654-3210-fedc-ba9876543210"; }],
    ["process.helper", value => { value.process.tree.helperSha256 = hashE; }],
    ["process.start", value => { value.process.rootStartToken = "2"; }],
    ["process.image", value => { value.process.imageSha256 = hashD; }],
    ["process.supervisorSource", value => { value.process.supervisorSourceSha256 = hashD; }],
    ["process.env", value => { value.process.envSha256 = hashD; }],
    ["process.credential", value => { value.process.credentialPinSha256 = hashE; }],
    ["process.launch-proof", value => { value.process.launchProofSha256 = hashE; }],
    ["process.key", value => { value.process.tree.publicKey = otherPublicKey; }],
  ];
  for (const [label, change] of substitutions) {
    const changed = clone(input);
    change(changed);
    assert.doesNotThrow(()=>parseTaskProviderAdmissionEvidence(changed),label+" must remain structurally valid");
    rejectContext(changed, expected);
    assert.equal(label.length > 0, true);
  }
});

test("schema, reference, token, hash, time, tree, and data-shape limits fail closed", () => {
  const base = evidence();
  const cases: Array<[string, (value: FixtureEvidence) => void]> = [
    ["run id syntax", value => { value.task.runId = "bad token"; }],
    ["run id bound", value => { value.task.runId = `r${"x".repeat(100)}`; }],
    ["control text", value => { value.task.claimKey = "claim\u0001"; }],
    ["text byte bound", value => { value.task.intentId = "x".repeat(4097); }],
    ["uppercase hash", value => { value.task.configSha256 = hashA.toUpperCase(); }],
    ["source ref", value => { value.selection.sourceRef = `source-${"A".repeat(64)}`; }],
    ["version zero", value => { value.selection.sourceVersion = 0; }],
    ["version fraction", value => { value.selection.sourceVersion = 1.5; }],
    ["account observation", value => { value.observedAccountRef = `account-${hashB}`; }],
    ["root start zero", value => { value.process.rootStartToken = "0"; }],
    ["root start overflow", value => { value.process.rootStartToken = "18446744073709551616"; }],
    ["noncanonical time", value => { value.at = "2026-10-16T09:00:00+09:00"; }],
    ["legacy process tree", value => {
      value.process.tree.schema = "negi-windows-job/1" as "negi-windows-job/2";
      delete (value.process.tree as unknown as Record<string, unknown>).publicKey;
    }],
    ["invalid process key", value => { value.process.tree.publicKey = "not-base64-rsa"; }],
  ];
  for (const [, change] of cases) {
    const changed = clone(base);
    change(changed);
    reject(changed);
  }

  const extra = clone(base) as unknown as Record<string, unknown>;
  extra.extra = true;
  reject(extra);
  for (const key of ["__proto__", "constructor", "prototype"]) {
    const namedExtra = clone(base) as unknown as Record<string, unknown>;
    Object.defineProperty(namedExtra, key, { configurable: true, enumerable: true, value: true, writable: true });
    reject(namedExtra);
  }
  const missing = clone(base) as unknown as Record<string, unknown>;
  delete missing.at;
  reject(missing);
  const withSymbol = clone(base) as unknown as Record<PropertyKey, unknown>;
  withSymbol[Symbol("unexpected")] = true;
  reject(withSymbol);
  const nonPlain = clone(base) as unknown as Record<string, unknown>;
  nonPlain.task = new Date();
  reject(nonPlain);

  let getterInvoked = false;
  const accessor = clone(base) as unknown as Record<string, unknown>;
  Object.defineProperty(accessor, "task", {
    configurable: true,
    enumerable: true,
    get: () => { getterInvoked = true; return base.task; },
  });
  reject(accessor);
  assert.equal(getterInvoked, false);
});

test("decoder requires strict UTF-8, unique keys, canonical ordering, and one JSON line", () => {
  const bytes = encodeTaskProviderAdmissionEvidence(evidence());
  assert.deepEqual(decodeTaskProviderAdmissionEvidence(bytes), parseTaskProviderAdmissionEvidence(evidence()));

  const duplicate = bytes.toString("utf8").replace(
    `,"task":`,
    `,"schema":"${TASK_PROVIDER_ADMISSION_EVIDENCE_SCHEMA}","task":`,
  );
  assert.notEqual(duplicate, bytes.toString("utf8"));
  assert.throws(() => decodeTaskProviderAdmissionEvidence(Buffer.from(duplicate, "utf8")), invalidError);
  assert.throws(() => decodeTaskProviderAdmissionEvidence(Buffer.from(` ${bytes.toString("utf8")}`, "utf8")), invalidError);
  assert.throws(() => decodeTaskProviderAdmissionEvidence(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes])), invalidError);
  assert.throws(() => decodeTaskProviderAdmissionEvidence(bytes.subarray(0, -1)), invalidError);
  assert.throws(() => decodeTaskProviderAdmissionEvidence(Buffer.concat([bytes, Buffer.from([0xff])])), invalidError);
  assert.throws(() => decodeTaskProviderAdmissionEvidence(Buffer.alloc(16 * 1024 + 1, 0x20)), invalidError);
  assert.throws(() => decodeTaskProviderAdmissionEvidence(
    Buffer.from(`${JSON.stringify(reverseObjects(evidence()))}\n`, "utf8"),
  ), invalidError);
});

test("canonical size is enforced by parse as well as encode", () => {
  const oversized = evidence();
  // Each field is within its UTF-8 bound; JSON escaping exceeds the total cap.
  oversized.task.claimKey = "\\".repeat(4096);
  oversized.task.attemptId = "\\".repeat(4096);
  oversized.task.intentId = "\\".repeat(4096);
  assert(Buffer.byteLength(JSON.stringify(oversized)+"\n")>16*1024);
  assert.throws(()=>encodeTaskProviderAdmissionEvidence(oversized),invalidError);
  assert.throws(()=>parseTaskProviderAdmissionEvidence(oversized),invalidError);
});

test("context input itself is strict data and cannot add fields or accessors", () => {
  const input = evidence();
  const expected = { task: clone(input.task), selection: clone(input.selection), process: clone(input.process) };
  const extra = { ...expected, extra: true };
  rejectContext(input, extra);
  let getterInvoked = false;
  const accessor = { ...expected } as Record<string, unknown>;
  Object.defineProperty(accessor, "task", {
    configurable: true,
    enumerable: true,
    get: () => { getterInvoked = true; return expected.task; },
  });
  rejectContext(input, accessor);
  assert.equal(getterInvoked, false);
});
