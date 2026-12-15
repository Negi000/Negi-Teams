import { createHash } from "node:crypto";
import {
  isProcessTreeIdentity,
  type SignedProcessTreeIdentity,
} from "../master/windowsProcessTree.ts";

/**
 * This module handles serialized untrusted evidence only. Parsing and context
 * comparison do not authenticate an original process or issuer, inspect live
 * state, create an authority, execute a Task, or promote any execution flags.
 */

export const TASK_PROVIDER_ADMISSION_EVIDENCE_SCHEMA = "negi-task-account-admission-evidence/1" as const;
export const TASK_PROVIDER_ADMISSION_REFERENCE_VERSION = "protected-account-v1" as const;

const MAX_EVIDENCE_BYTES = 16 * 1024;
const MAX_TEXT_BYTES = 4096;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const SOURCE_REF = /^source-[a-f0-9]{64}$/;
const ACCOUNT_REF = /^account-[a-f0-9]{64}$/;
const AUTHORITY_REF = /^authority-[a-f0-9]{64}$/;
const START_TOKEN = /^[1-9][0-9]{0,19}$/;
const CANONICAL_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

const TOP_FIELDS = ["schema", "task", "selection", "process", "observedAccountRef", "at"] as const;
const TASK_FIELDS = ["runId", "configSha256", "bindingHash", "claimKey", "attemptId", "intentId", "requestSha256"] as const;
const SELECTION_FIELDS = ["sourceRef", "sourceVersion", "accountRef", "referenceVersion", "authorityRef"] as const;
const PROCESS_FIELDS = ["tree", "rootStartToken", "imageSha256", "supervisorSourceSha256", "launchProofSha256", "envSha256", "credentialPinSha256"] as const;
const TREE_FIELDS = ["schema", "id", "rootPid", "supervisorPid", "helperSha256", "publicKey"] as const;
const CONTEXT_FIELDS = ["task", "selection", "process"] as const;

export interface TaskProviderAdmissionTask {
  readonly runId: string;
  readonly configSha256: string;
  readonly bindingHash: string;
  readonly claimKey: string;
  readonly attemptId: string;
  readonly intentId: string;
  readonly requestSha256: string;
}

export interface TaskProviderAdmissionSelection {
  readonly sourceRef: string;
  readonly sourceVersion: number;
  readonly accountRef: string;
  readonly referenceVersion: typeof TASK_PROVIDER_ADMISSION_REFERENCE_VERSION;
  readonly authorityRef: string;
}

export interface TaskProviderAdmissionProcess {
  readonly tree: Readonly<SignedProcessTreeIdentity>;
  readonly rootStartToken: string;
  readonly imageSha256: string;
  readonly supervisorSourceSha256: string;
  readonly launchProofSha256: string;
  readonly envSha256: string;
  readonly credentialPinSha256: string;
}

export interface TaskProviderAdmissionEvidence {
  readonly schema: typeof TASK_PROVIDER_ADMISSION_EVIDENCE_SCHEMA;
  readonly task: Readonly<TaskProviderAdmissionTask>;
  readonly selection: Readonly<TaskProviderAdmissionSelection>;
  readonly process: Readonly<TaskProviderAdmissionProcess>;
  readonly observedAccountRef: string;
  readonly at: string;
}

export interface TaskProviderAdmissionEvidenceContext {
  readonly task: Readonly<TaskProviderAdmissionTask>;
  readonly selection: Readonly<TaskProviderAdmissionSelection>;
  readonly process: Readonly<TaskProviderAdmissionProcess>;
}

function fail(): never {
  throw Error("Task provider admission evidence invalid");
}

function captureRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return fail();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return fail();
  const keys = Reflect.ownKeys(value);
  if (keys.length > 7) return fail();
  const captured = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    if (typeof key !== "string") return fail();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return fail();
    captured[key] = descriptor.value;
  }
  return captured;
}

function exactKeys(row: Record<string, unknown>, expected: readonly string[]): void {
  const actual = Object.keys(row).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) return fail();
}

function freezeDeep<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function utf8Text(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_TEXT_BYTES || Buffer.byteLength(value, "utf8") > MAX_TEXT_BYTES ||
      Buffer.from(value, "utf8").toString("utf8") !== value || CONTROL.test(value)) return fail();
  return value;
}

function token(value: unknown): string {
  if (typeof value !== "string" || !TOKEN.test(value)) return fail();
  return value;
}

function digest(value: unknown): string {
  if (typeof value !== "string" || !DIGEST.test(value)) return fail();
  return value;
}

function positiveVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) return fail();
  return value;
}

function exactTime(value: unknown): string {
  if (typeof value !== "string" || !CANONICAL_UTC.test(value)) return fail();
  try {
    if (new Date(value).toISOString() !== value) return fail();
  } catch {
    return fail();
  }
  return value;
}

function startToken(value: unknown): string {
  if (typeof value !== "string" || !START_TOKEN.test(value)) return fail();
  try {
    if (BigInt(value) >= 2n ** 64n) return fail();
  } catch {
    return fail();
  }
  return value;
}

function normalizeTree(value: unknown): Readonly<SignedProcessTreeIdentity> {
  const row = captureRecord(value);
  exactKeys(row, TREE_FIELDS);
  // Bound work before the shared RSA parser sees an in-memory caller's input.
  if (typeof row.publicKey !== "string" || row.publicKey.length > 1024) return fail();
  const candidate = Object.freeze({ schema: row.schema, id: row.id, rootPid: row.rootPid, supervisorPid: row.supervisorPid,
    helperSha256: row.helperSha256, publicKey: row.publicKey });
  if (!isProcessTreeIdentity(candidate) || candidate.schema !== "negi-windows-job/2") return fail();
  return Object.freeze({ schema: "negi-windows-job/2" as const, id: candidate.id, rootPid: candidate.rootPid,
    supervisorPid: candidate.supervisorPid, helperSha256: candidate.helperSha256, publicKey: candidate.publicKey });
}

function normalizeTask(value: unknown): Readonly<TaskProviderAdmissionTask> {
  const row = captureRecord(value);
  exactKeys(row, TASK_FIELDS);
  return Object.freeze({ runId: token(row.runId), configSha256: digest(row.configSha256), bindingHash: digest(row.bindingHash),
    claimKey: utf8Text(row.claimKey), attemptId: utf8Text(row.attemptId), intentId: utf8Text(row.intentId), requestSha256: digest(row.requestSha256) });
}

function normalizeSelection(value: unknown): Readonly<TaskProviderAdmissionSelection> {
  const row = captureRecord(value);
  exactKeys(row, SELECTION_FIELDS);
  if (typeof row.sourceRef !== "string" || !SOURCE_REF.test(row.sourceRef) || typeof row.accountRef !== "string" ||
      !ACCOUNT_REF.test(row.accountRef) || row.referenceVersion !== TASK_PROVIDER_ADMISSION_REFERENCE_VERSION ||
      typeof row.authorityRef !== "string" || !AUTHORITY_REF.test(row.authorityRef)) return fail();
  return Object.freeze({ sourceRef: row.sourceRef, sourceVersion: positiveVersion(row.sourceVersion), accountRef: row.accountRef,
    referenceVersion: TASK_PROVIDER_ADMISSION_REFERENCE_VERSION, authorityRef: row.authorityRef });
}

function normalizeProcess(value: unknown): Readonly<TaskProviderAdmissionProcess> {
  const row = captureRecord(value);
  exactKeys(row, PROCESS_FIELDS);
  return Object.freeze({ tree: normalizeTree(row.tree), rootStartToken: startToken(row.rootStartToken), imageSha256: digest(row.imageSha256),
    supervisorSourceSha256: digest(row.supervisorSourceSha256), launchProofSha256: digest(row.launchProofSha256),
    envSha256: digest(row.envSha256), credentialPinSha256: digest(row.credentialPinSha256) });
}

function normalizeEvidence(value: unknown): TaskProviderAdmissionEvidence {
  const row = captureRecord(value);
  exactKeys(row, TOP_FIELDS);
  if (row.schema !== TASK_PROVIDER_ADMISSION_EVIDENCE_SCHEMA || typeof row.observedAccountRef !== "string" ||
      !ACCOUNT_REF.test(row.observedAccountRef)) return fail();
  const task = normalizeTask(row.task);
  const selection = normalizeSelection(row.selection);
  const process = normalizeProcess(row.process);
  const observedAccountRef = row.observedAccountRef;
  if (observedAccountRef !== selection.accountRef) return fail();
  return freezeDeep({ schema: TASK_PROVIDER_ADMISSION_EVIDENCE_SCHEMA, task, selection, process, observedAccountRef,
    at: exactTime(row.at) });
}

function canonicalValue(value: TaskProviderAdmissionEvidence): Record<string, unknown> {
  return {
    schema: TASK_PROVIDER_ADMISSION_EVIDENCE_SCHEMA,
    task: {
      runId: value.task.runId, configSha256: value.task.configSha256, bindingHash: value.task.bindingHash,
      claimKey: value.task.claimKey, attemptId: value.task.attemptId, intentId: value.task.intentId, requestSha256: value.task.requestSha256,
    },
    selection: {
      sourceRef: value.selection.sourceRef, sourceVersion: value.selection.sourceVersion, accountRef: value.selection.accountRef,
      referenceVersion: TASK_PROVIDER_ADMISSION_REFERENCE_VERSION, authorityRef: value.selection.authorityRef,
    },
    process: {
      tree: {
        schema: "negi-windows-job/2", id: value.process.tree.id, rootPid: value.process.tree.rootPid,
        supervisorPid: value.process.tree.supervisorPid, helperSha256: value.process.tree.helperSha256, publicKey: value.process.tree.publicKey,
      },
      rootStartToken: value.process.rootStartToken, imageSha256: value.process.imageSha256,
      supervisorSourceSha256: value.process.supervisorSourceSha256, launchProofSha256: value.process.launchProofSha256,
      envSha256: value.process.envSha256, credentialPinSha256: value.process.credentialPinSha256,
    },
    observedAccountRef: value.observedAccountRef,
    at: value.at,
  };
}

function canonicalBytes(value: TaskProviderAdmissionEvidence): Buffer {
  const bytes = Buffer.from(JSON.stringify(canonicalValue(value)) + "\n", "utf8");
  if (bytes.length > MAX_EVIDENCE_BYTES) return fail();
  return bytes;
}

/** Pure in-memory validation. The result is deeply frozen serialized data. */
export function parseTaskProviderAdmissionEvidence(value: unknown): TaskProviderAdmissionEvidence {
  try {
    const normalized = normalizeEvidence(value);
    // Parsing and encoding share this final budget check so an accepted value
    // always has a representable canonical JSON-line form.
    canonicalBytes(normalized);
    return normalized;
  } catch {
    return fail();
  }
}

export function encodeTaskProviderAdmissionEvidence(value: unknown): Buffer {
  const normalized = parseTaskProviderAdmissionEvidence(value);
  return canonicalBytes(normalized);
}

export function decodeTaskProviderAdmissionEvidence(bytes: Buffer): TaskProviderAdmissionEvidence {
  try {
    if (!Buffer.isBuffer(bytes) || bytes.length > MAX_EVIDENCE_BYTES) return fail();
    const text = bytes.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(bytes) || text.startsWith("\uFEFF")) return fail();
    const value = JSON.parse(text) as unknown;
    const normalized = parseTaskProviderAdmissionEvidence(value);
    const canonical = encodeTaskProviderAdmissionEvidence(normalized);
    if (!canonical.equals(bytes)) return fail();
    return normalized;
  } catch {
    return fail();
  }
}

export function taskProviderAdmissionEvidenceSha256(value: unknown): string {
  return createHash("sha256").update(encodeTaskProviderAdmissionEvidence(value)).digest("hex");
}

export function assertTaskProviderAdmissionEvidenceContext(
  value: unknown,
  expected: TaskProviderAdmissionEvidenceContext,
): void {
  try {
    const actual = parseTaskProviderAdmissionEvidence(value);
    const context = parseTaskProviderAdmissionEvidenceContext(expected);
    if (JSON.stringify(actual.task) !== JSON.stringify(context.task) || JSON.stringify(actual.selection) !== JSON.stringify(context.selection) ||
        JSON.stringify(actual.process) !== JSON.stringify(context.process)) return fail();
  } catch {
    return fail();
  }
}

/** Capture a caller's full expected context before asynchronous storage reads. */
export function parseTaskProviderAdmissionEvidenceContext(value: unknown): TaskProviderAdmissionEvidenceContext {
  try {
    const row = captureRecord(value);
    exactKeys(row, CONTEXT_FIELDS);
    return freezeDeep({task: normalizeTask(row.task), selection: normalizeSelection(row.selection), process: normalizeProcess(row.process)});
  } catch { return fail(); }
}
