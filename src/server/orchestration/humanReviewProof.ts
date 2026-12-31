// Browser review receipts are signed by the local server, outside model outputs.
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {recordRecoveryAuthorityRead} from "./taskApplicationAuthorityReads.ts";
import { link, lstat, mkdir, open, readFile, readdir, realpath, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { invokeMasterStorage, masterStorageTicket, withMasterStorageGuard } from "./masterStorageGuard.ts";
import { isDeepStrictEqual } from "node:util";
import { parseTaskPlannerDraft, plannerDraftId } from "./taskPlannerDraft.ts";
import { parseTask3PlannerSourceData, parseTask3PlannerSourceReceipt, TASK3_PLANNER_SOURCE_MAX_BYTES,
  type Task3PlannerSourceData, type Task3PlannerSourceReceipt } from "./task3PlannerSourceEvidence.ts";
import { validCorrectionRestoreReceipt, type TaskCorrectionRestoreReceipt } from "./taskCorrectionRestoreReceipt.ts";
import { publishProtectedTaskProof } from "./proofPublicationNative.ts";
import {parseTaskProviderAdmissionEvidence,parseTaskProviderAdmissionEvidenceContext,assertTaskProviderAdmissionEvidenceContext,
  type TaskProviderAdmissionEvidenceContext} from "./taskProviderAdmission.ts";
import {createTaskProviderAdmissionReceipt,encodeSignedTaskProviderAdmissionReceipt,decodeSignedTaskProviderAdmissionReceipt,
  parseTaskProviderAdmissionReceiptReference,taskProviderAdmissionReceiptReference,isTaskProviderAdmissionPublicationId,
  TASK_PROVIDER_ADMISSION_RECEIPT_LIMIT,type TaskProviderAdmissionReceipt} from "./taskProviderAdmissionReceipt.ts";

export interface HumanReviewReceipt {
  schema: "negi-human-review/1";
  id: string;
  at: string;
  source: "authenticated-browser";
  action: "accept" | "feedback" | "revoke" | "operation" | "task-inspect" | "task-close" | "revision-adopt" | "revision-abandon" | "task-apply" | "task-rollback";
  caseId: string;
  runId: string;
  artifactSha256: string;
  verificationRef: string | null;
  data: Record<string, string>;
}
/** Server observations use the existing authority, with a separate HMAC domain
 * and schema. They can never be read as authenticated human decisions. */
export interface TaskExecutionReceipt {
  schema: "negi-task-execution-receipt/1";
  id: string;
  at: string;
  source: "server-task-execution";
  runId: string;
  configSha256: string;
  bindingHash: string;
  attemptId: string;
  intentId: string;
  action: "request" | "thread" | "settings" | "turn" | "completion" | "failure" | "verification" | "result" | "owner-finish" | "task3-native-progress" | "task3-native-recovery";
  data: Record<string, string | number | boolean | null>;
}
/** A local revision has no provider attempt. Adoption and fixed verification
 * therefore use their own authority, never a fabricated model intent. */
export interface TaskResultRevisionReceipt {
  schema: "negi-task-revision-receipt/1";
  id: string; at: string; source: "server-task-revision";
  runId: string; configSha256: string; bindingHash: string; revision: number;
  action: "adoption" | "verification" | "validation-request" | "validation-start" | "validation-result" | "prepared" | "commit" | "abandon" | "publication-repair";
  data: Record<string, string>;
}
/** Application evidence is neither a model attempt nor a result adoption. */
export interface TaskApplicationReceipt {
  schema: "negi-task-application-receipt/1";
  id: string; at: string; source: "server-task-application";
  runId: string; configSha256: string; bindingHash: string; operationId: string;
  action: "intent" | "result" | "native-ready" | "native-finish" | "native-recovery-intent" | "native-recovery-finish" | "native-recovery-authorization" | "released" | "rollback-request" | "rollback-result";
  data: Record<string, string>;
}
/** A successful application undo has its own publication domain and release.
 * It cannot replace the original application result or a human decision. */
export interface TaskApplicationUndoReceipt {
  schema: "negi-task-application-undo-receipt/1";
  id: string; at: string; source: "server-task-application-undo";
  runId: string; configSha256: string; bindingHash: string; operationId: string;
  action: "intent" | "result" | "native-ready" | "native-finish" | "native-recovery-intent" | "native-recovery-finish" | "native-recovery-authorization" | "released";
  data: Record<string, string>;
}
function validApplicationUndoReceipt(value: TaskApplicationUndoReceipt): boolean {
  const fields = { intent: ["planRef", "confirmationRef", "previewSha256"], "native-ready": ["checkpointRef"],
    result: ["intentRef", "journalRef", "objectStateRef", "postimageRef", "quarantineRef", "outcome"],
    "native-finish": ["resultRef", "completionRef"], "native-recovery-intent":["resultRef","nativeReadyRef","planRef","readyRef"],
    "native-recovery-finish":["resultRef","recoveryIntentRef","completionRef"], "native-recovery-authorization":["resultRef","readyRef","authorityRef","mode"], released: ["resultRef"] };
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).sort().join() === "action,at,bindingHash,configSha256,data,id,operationId,runId,schema,source" &&
    value.schema === "negi-task-application-undo-receipt/1" && value.source === "server-task-application-undo" &&
    isReviewRequestId(value.id) && isReviewRequestId(value.operationId) && typeof value.at === "string" && Number.isFinite(Date.parse(value.at)) &&
    typeof value.runId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(value.runId) &&
    [value.configSha256, value.bindingHash].every(hash => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash)) &&
    Object.hasOwn(fields, value.action) && Boolean(value.data) && typeof value.data === "object" && !Array.isArray(value.data) &&
    Object.keys(value.data).sort().join() === [...fields[value.action],
      ...(value.action === "intent" && Object.hasOwn(value.data, "nativeReadyRef") ? ["nativeReadyRef"] : []),
      ...(value.action === "released" && Object.hasOwn(value.data, "nativeFinishRef") ? ["nativeFinishRef"] : []),
      ...(value.action === "released" && Object.hasOwn(value.data, "nativeRecoveryFinishRef") ? ["nativeRecoveryFinishRef","recoveryReleaseRef"] : [])].sort().join() &&
    !(value.action === "released" && Object.hasOwn(value.data,"nativeFinishRef") && Object.hasOwn(value.data,"nativeRecoveryFinishRef")) &&
    Object.values(value.data).every(text => typeof text === "string" && text.length > 0 && text.length <= 4096 && !/[\0\r\n]/.test(text)) &&
    (!value.data.previewSha256 || /^[a-f0-9]{64}$/.test(value.data.previewSha256)) &&
    (value.action !== "result" || value.data.outcome === "rolled_back");
}
function validApplicationReceipt(value: TaskApplicationReceipt): boolean {
  const fields: Record<TaskApplicationReceipt["action"], string[]> = {
    intent: ["manifestRef", "bundleRef", "confirmationRef", "previewSha256"],
    "native-ready": ["checkpointRef"],
    result: ["intentRef", "journalRef", "verificationRef", "postimageRef", "outcome"],
    "native-finish": ["resultRef", "completionRef"],
    "native-recovery-intent": ["resultRef","nativeReadyRef","planRef","readyRef"],
    "native-recovery-finish": ["resultRef","recoveryIntentRef","completionRef"],
    "native-recovery-authorization": ["resultRef","readyRef","authorityRef","mode"],
    released: ["resultRef"],
    "rollback-request": ["intentRef", "confirmationRef", "previewSha256"],
    "rollback-result": ["requestRef", "journalRef", "outcome"],
  };
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join() === "action,at,bindingHash,configSha256,data,id,operationId,runId,schema,source" &&
    value.schema === "negi-task-application-receipt/1" && value.source === "server-task-application" && isReviewRequestId(value.id) &&
    isReviewRequestId(value.operationId) && typeof value.at === "string" && Number.isFinite(Date.parse(value.at)) &&
    typeof value.runId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(value.runId) &&
    [value.configSha256, value.bindingHash].every(hash => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash)) && Object.hasOwn(fields, value.action) &&
    Boolean(value.data) && typeof value.data === "object" && !Array.isArray(value.data) &&
    Object.keys(value.data).sort().join() === [...fields[value.action],
      ...(value.action === "intent" && Object.hasOwn(value.data, "nativeReadyRef") ? ["nativeReadyRef"] : []),
      ...(value.action === "released" && Object.hasOwn(value.data, "nativeFinishRef") ? ["nativeFinishRef"] : []),
      ...(value.action === "released" && Object.hasOwn(value.data, "nativeRecoveryFinishRef") ? ["nativeRecoveryFinishRef","recoveryReleaseRef"] : [])].sort().join() &&
    !(value.action === "released" && Object.hasOwn(value.data,"nativeFinishRef") && Object.hasOwn(value.data,"nativeRecoveryFinishRef")) &&
    Object.values(value.data).every(text => typeof text === "string" && text.length > 0 && text.length <= 4096 && !/[\0\r\n]/.test(text)) &&
    (!value.data.previewSha256 || /^[a-f0-9]{64}$/.test(value.data.previewSha256)) &&
    (!value.data.outcome || ["applied", "rolled_back", "held"].includes(value.data.outcome));
}
function validRevisionReceipt(value: TaskResultRevisionReceipt): boolean {
  const wanted = value?.action === "adoption" ? ["payloadRef", "authorityRef"] : value?.action === "verification" ?
    ["journalRef", "evidenceRef", "validationWorkId", "validationClaimKey"] : value?.action === "validation-request" ? ["requestRef"] :
    value?.action === "validation-start" ? ["requestRef", "validationWorkId", "validationClaimKey"] :
    value?.action === "validation-result" ? ["requestRef", "startRef", "candidateRef", "validationWorkId", "validationClaimKey", "ownerSha256", "outcome"] :
    value?.action === "prepared" ? ["preparedRef"] : value?.action === "commit" ? ["journalRef", "verificationRef"] :
    value?.action === "abandon" ? ["validationResultRef", "validationWorkId", "validationClaimKey", "authorityRef"] :
    value?.action === "publication-repair" ? ["planRef", "commitRef", "targetKind"] : null;
  return Boolean(value && wanted && Object.keys(value).sort().join() === "action,at,bindingHash,configSha256,data,id,revision,runId,schema,source" &&
    value.schema === "negi-task-revision-receipt/1" && value.source === "server-task-revision" && isReviewRequestId(value.id) &&
    typeof value.at === "string" && Number.isFinite(Date.parse(value.at)) && typeof value.runId === "string" &&
    /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(value.runId) &&
    [value.configSha256, value.bindingHash].every(digest => typeof digest === "string" && /^[0-9a-f]{64}$/.test(digest)) &&
    Number.isSafeInteger(value.revision) && value.revision >= 1 && value.revision <= 99 &&
    value.data && typeof value.data === "object" && !Array.isArray(value.data) && Object.keys(value.data).sort().join() === wanted.sort().join() &&
    (value.action !== "publication-repair" || ["review", "task"].includes(value.data.targetKind)) &&
    Object.values(value.data).every(text => typeof text === "string" && text.length > 0 && text.length <= 4096 && !/[\0\r\n]/.test(text)));
}
export interface TaskPlannerReceipt {
  schema: "negi-task-planner-receipt/1" | "negi-task-planner-receipt/2";
  id: string; at: string; source: "server-task-planner";
  data: Record<string, string>;
}
const plannerDraftReceiptLimit = 96_000;
const plannerFields = ["masterId", "threadId", "turnId", "callId", "workId", "settingsSha256", "turnRequestSha256",
  "profileHash", "conversationRequestId", "conversationSha256", "requestRef", "providerRef", "projectExecutionId",
  "planSha256", "argumentsSha256", "argumentsJson", "model", "providerId", "effort", "accountRef", "cwd", "tool"];
function validPlannerReceipt(value: TaskPlannerReceipt): boolean {
  const draft = value?.schema === "negi-task-planner-receipt/2";
  return Boolean(value) && Object.keys(value).sort().join() === "at,data,id,schema,source" &&
    (value.schema === "negi-task-planner-receipt/1" || draft) && value.source === "server-task-planner" &&
    isReviewRequestId(value.id) && Number.isFinite(Date.parse(value.at)) && Boolean(value.data) &&
    typeof value.data === "object" && !Array.isArray(value.data) &&
    Object.keys(value.data).sort().join() === [...plannerFields, ...(draft ? ["draftJson"] : [])].sort().join() &&
    Object.entries(value.data).every(([field, text]) => typeof text === "string" && text.length > 0 && text.length <= (["argumentsJson", "draftJson"].includes(field) ? 12_000 : 4096) && !/[\0\r\n]/.test(text)) &&
    ["settingsSha256", "turnRequestSha256", "profileHash", "conversationSha256", "planSha256", "argumentsSha256"].every(field => /^[0-9a-f]{64}$/.test(value.data[field])) &&
    /^account-[0-9a-f]{64}$/.test(value.data.accountRef) && value.data.tool === "negi_propose_task" &&
    createHash("sha256").update(value.data.argumentsJson).digest("hex") === value.data.argumentsSha256 && (!draft || validPlannerDraftReceipt(value));
}
function validPlannerDraftReceipt(receipt: TaskPlannerReceipt): boolean {
  try {
    const draft = parseTaskPlannerDraft(JSON.parse(receipt.data.draftJson));
    return JSON.stringify(draft) === receipt.data.draftJson && receipt.id === plannerDraftId(receipt.data as unknown as Parameters<typeof plannerDraftId>[0]) &&
      draft.runId === `task-${receipt.id}` && draft.projectExecutionId === receipt.data.projectExecutionId;
  } catch { return false; }
}
function validTaskReceipt(value: TaskExecutionReceipt): boolean {
  const dataFields: Record<TaskExecutionReceipt["action"], string[]> = {
    request: ["requestSha256", "permissionPolicySha256"], thread: ["threadId"],
    settings: ["providerId", "model", "effort", "accountRef"], turn: ["threadId", "turnId"],
    completion: ["threadId", "turnId", "outputRef", "status", "usageSha256"],
    failure: ["knownNoTurn", "reasonCode"], verification: ["outcome", "evidenceRef"],
    result: ["resultRef", "verificationRef"],
    "owner-finish": ["planRef", "ownerSourceSha256", "terminalSha256"],
    "task3-native-progress": ["phase", "requestSha256", "detail"],
    "task3-native-recovery": ["requestSha256", "outputRef", "exitEvidenceSha256"],
  };
  return Boolean(value) && Object.keys(value).sort().join() ===
    ["schema", "id", "at", "source", "runId", "configSha256", "bindingHash", "attemptId", "intentId", "action", "data"].sort().join() &&
    value.schema === "negi-task-execution-receipt/1" && value.source === "server-task-execution" && isReviewRequestId(value.id) &&
    Number.isFinite(Date.parse(value.at)) && [value.runId, value.attemptId, value.intentId].every(text =>
      typeof text === "string" && text.length > 0 && text.length <= 4096 && !/[\0\r\n]/.test(text)) &&
    [value.configSha256, value.bindingHash].every(hash => typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash)) &&
    typeof value.action === "string" && Object.hasOwn(dataFields, value.action) &&
    Boolean(value.data) && typeof value.data === "object" && !Array.isArray(value.data) &&
    Object.keys(value.data).sort().join() === [...dataFields[value.action]].sort().join() &&
    (value.action !== "owner-finish" || typeof value.data.planRef === "string" && value.data.planRef.length > 0 &&
      [value.data.ownerSourceSha256, value.data.terminalSha256].every(digest => typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest))) &&
    (value.action !== "task3-native-progress" || typeof value.data.phase === "string" && typeof value.data.detail === "string" &&
      typeof value.data.requestSha256 === "string" && /^[a-f0-9]{64}$/.test(value.data.requestSha256)) &&
    (value.action !== "task3-native-recovery" || typeof value.data.outputRef === "string" && value.data.outputRef.length > 0 &&
      [value.data.requestSha256, value.data.exitEvidenceSha256].every(digest => typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest))) &&
    Object.entries(value.data).every(([key, item]) => /^[a-zA-Z][a-zA-Z0-9]{0,99}$/.test(key) &&
      (item === null || typeof item === "boolean" || typeof item === "number" && Number.isFinite(item) ||
        typeof item === "string" && item.length <= 4096 && !/[\0\r\n]/.test(item)));
}
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isReviewRequestId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

export interface SignedTaskReceiptTypes {
  execution:TaskExecutionReceipt;revision:TaskResultRevisionReceipt;planner:TaskPlannerReceipt;
  application:TaskApplicationReceipt;"application-undo":TaskApplicationUndoReceipt;
  "correction-restore":TaskCorrectionRestoreReceipt;
}
export type SignedTaskReceiptKind = keyof SignedTaskReceiptTypes;
export function taskReceiptReference(kind:SignedTaskReceiptKind,reference:string) {
  if(!["execution","revision","planner","application","application-undo","correction-restore"].includes(kind)||typeof reference!=="string")
    throw Error("Task receipt reference invalid");
  const match=new RegExp(`^task-${kind}:([0-9a-f-]{36})#sha256=([0-9a-f]{64})$`).exec(reference);
  if(!match||!isReviewRequestId(match[1]))throw Error("Task receipt reference invalid");
  return {id:match[1],sha256:match[2]};
}
function receiptJson(bytes:Buffer,key:Buffer,limit:number) {
  if(!Buffer.isBuffer(bytes)||!Buffer.isBuffer(key)||key.length!==32||bytes.length>limit||
    !Buffer.from(bytes.toString("utf8"),"utf8").equals(bytes))throw Error("Receipt bytes or key invalid");
  const envelope=JSON.parse(bytes.toString("utf8"));
  if(!envelope||typeof envelope!=="object"||Array.isArray(envelope))throw Error("Receipt envelope invalid");
  return envelope;
}
/** Same historical schema and HMAC rules for live and relocated readers.
 * A verified receipt is evidence only; its enclosing authority checks scope. */
export function decodeSignedTaskReceipt<K extends SignedTaskReceiptKind>(kind:K,reference:string,bytes:Buffer,key:Buffer,maxReceiptBytes=24_000):SignedTaskReceiptTypes[K] {
  if(!Number.isSafeInteger(maxReceiptBytes)||maxReceiptBytes<24_000||maxReceiptBytes>2_000_000)throw Error("Review receipt bound invalid");
  const expectedRef=taskReceiptReference(kind,reference),envelope=receiptJson(bytes,key,kind==="planner"?plannerDraftReceiptLimit:24_000);
  if(createHash("sha256").update(bytes).digest("hex")!==expectedRef.sha256)throw Error("Task receipt bytes changed");
  const receipt=envelope.receipt;
  const valid=kind==="execution"?validTaskReceipt(receipt):kind==="revision"?validRevisionReceipt(receipt):
    kind==="planner"?validPlannerReceipt(receipt):kind==="application"?validApplicationReceipt(receipt):
    kind==="application-undo"?validApplicationUndoReceipt(receipt):validCorrectionRestoreReceipt(receipt);
  if(Object.keys(envelope).sort().join()!=="receipt,signature"||!valid||receipt.id!==expectedRef.id||
    typeof envelope.signature!=="string"||! /^[0-9a-f]{64}$/.test(envelope.signature))throw Error("Task receipt metadata invalid");
  if(kind==="planner"&&receipt.schema!=="negi-task-planner-receipt/2"&&bytes.length>Math.min(maxReceiptBytes,24_000))
    throw Error("Legacy Task planner receipt exceeds bound");
  const expected=createHmac("sha256",key).update(receipt.schema+"\0").update(JSON.stringify(receipt)).digest();
  if(!timingSafeEqual(expected,Buffer.from(envelope.signature,"hex")))throw Error("Task receipt signature invalid");
  return structuredClone(receipt) as SignedTaskReceiptTypes[K];
}
export function decodeHumanReviewReceipt(id:string,bytes:Buffer,key:Buffer,maxReceiptBytes=24_000):HumanReviewReceipt {
  if(!isReviewRequestId(id)||!Number.isSafeInteger(maxReceiptBytes)||maxReceiptBytes<24_000||maxReceiptBytes>2_000_000)
    throw Error("Review receipt identity or bound invalid");
  const envelope=receiptJson(bytes,key,maxReceiptBytes),receipt=envelope.receipt;
  if(!receipt||receipt.schema!=="negi-human-review/1"||receipt.id!==id.toLowerCase()||receipt.source!=="authenticated-browser"||
    !Number.isFinite(Date.parse(receipt.at))||typeof envelope.signature!=="string"||! /^[0-9a-f]{64}$/.test(envelope.signature))
    throw Error("Review receipt metadata is invalid");
  const expected=createHmac("sha256",key).update(JSON.stringify(receipt)).digest();
  if(!timingSafeEqual(expected,Buffer.from(envelope.signature,"hex")))throw Error("Review receipt signature is invalid");
  return structuredClone(receipt);
}

export function task3PlannerSourceReference(reference: string) {
  const match = /^task3-planner:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})#sha256=([0-9a-f]{64})$/.exec(reference);
  if (!match) throw Error("Task3 planner reference invalid");
  return { id: match[1]!, sha256: match[2]! };
}

export function decodeTask3PlannerSourceReceipt(reference: string, bytes: Buffer, key: Buffer): Task3PlannerSourceReceipt {
  const expectedRef = task3PlannerSourceReference(reference);
  if (createHash("sha256").update(bytes).digest("hex") !== expectedRef.sha256) throw Error("Task3 planner receipt bytes changed");
  const envelope = receiptJson(bytes, key, TASK3_PLANNER_SOURCE_MAX_BYTES);
  if (Object.keys(envelope).sort().join() !== "receipt,signature" || typeof envelope.signature !== "string" || !/^[0-9a-f]{64}$/.test(envelope.signature))
    throw Error("Task3 planner envelope invalid");
  const receipt = parseTask3PlannerSourceReceipt(envelope.receipt);
  const expected = createHmac("sha256", key).update(receipt.schema + "\0").update(JSON.stringify(receipt)).digest();
  if (receipt.id !== expectedRef.id || !timingSafeEqual(expected, Buffer.from(envelope.signature, "hex"))) throw Error("Task3 planner signature invalid");
  return receipt;
}

async function writeNew(path: string, bytes: Buffer): Promise<void> {
  const handle = await open(path, "wx", 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
}

/** Publish only after the complete signed bytes have been flushed. Protected
 * Policy receipts use native no-replace rename; legacy callers use link().
 * A crash before publication leaves an ignored staging file, never partial JSON
 * at a replayable UUID name. Directory-entry durability on power loss is not
 * claimed here. */
async function writeCommitted(path: string, bytes: Buffer, protectedRoot?: string): Promise<void> {
  const ticket = protectedRoot ? masterStorageTicket(protectedRoot) : undefined;
  if (protectedRoot && !ticket) throw Error("Protected proof publication requires its native operation guard");
  const pending = `${path}.pending-${randomUUID()}`;
  await writeNew(pending, bytes);
  if (protectedRoot) {
    const finalLeaf = path.slice(protectedRoot.length + 1), pendingLeaf = pending.slice(protectedRoot.length + 1);
    if (/^task-(?:application(?:-undo)?|correction-restore|account-admission)-/.test(finalLeaf)) {
      await publishProtectedTaskProof(protectedRoot, pendingLeaf, finalLeaf, bytes);
    } else {
      const result = await invokeMasterStorage({ action: "publish-proof", root: protectedRoot,
        pending: pendingLeaf, final: finalLeaf, storageTicket: ticket });
      if (result.published !== true) throw Error("Protected proof publication incomplete");
    }
  } else {
    try { await link(pending, path); }
    finally { await unlink(pending); }
  }
}

interface ProofProtection { secret: string }
type FileIdentity = { dev: number; ino: number };
async function protectedRead(path: string, limit: number, identity?: FileIdentity) {
  const before = await lstat(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > limit ||
      identity && (before.dev !== identity.dev || before.ino !== identity.ino)) throw Error("Protected proof file identity invalid");
  const file = await open(path, "r");
  try {
    const first = await file.stat();
    if (first.dev !== before.dev || first.ino !== before.ino || first.nlink !== 1 || first.size > limit) throw Error("Protected proof file changed");
    const bytes = await file.readFile(), last = await file.stat(), published = await lstat(path);
    if (bytes.length > limit || first.dev !== last.dev || first.ino !== last.ino || last.nlink !== 1 ||
        first.size !== last.size || first.mtimeMs !== last.mtimeMs || published.dev !== first.dev || published.ino !== first.ino ||
        published.nlink !== 1 || published.isSymbolicLink()) throw Error("Protected proof file changed while reading");
    recordRecoveryAuthorityRead(path,bytes);
    return { bytes, identity: { dev: first.dev, ino: first.ino } };
  } finally { await file.close(); }
}

/** Keep one file handle for validation and the optional byte-for-byte closing read. */
async function taskAuthorityEnvelopeRead<T>(path: string, limit: number, validate: (bytes: Buffer) => T, confirmBytes = false) {
  const before = await lstat(path, { bigint: true }).catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  });
  if (!before) return null;
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(limit))
    throw Error("Task authority receipt file identity invalid");
  const file = await open(path, "r");
  try {
    const first = await file.stat({ bigint: true });
    const same = (a: typeof first, b: typeof first) => a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
      a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.nlink === 1n && b.nlink === 1n;
    if (!same(before, first)) throw Error("Task authority receipt file changed");
    const read = async () => {
      // The extra byte detects growth without allocating up to the store limit.
      const buffer = Buffer.alloc(Number(first.size) + 1);
      let length = 0;
      while (length < buffer.length) {
        const part = await file.read(buffer, length, buffer.length - length, length);
        if (!part.bytesRead) break;
        length += part.bytesRead;
      }
      const last = await file.stat({ bigint: true }), current = await lstat(path, { bigint: true });
      if (BigInt(length) !== first.size || !same(first, last) || !same(first, current) ||
        !current.isFile() || current.isSymbolicLink()) throw Error("Task authority receipt file changed while reading");
      const bytes = buffer.subarray(0, length);
      recordRecoveryAuthorityRead(path, bytes);
      return bytes;
    };
    const bytes = await read(), value = validate(bytes);
    if (confirmBytes && !(await read()).equals(bytes)) throw Error("Task authority receipt changed");
    return { bytes, value };
  } finally { await file.close(); }
}

export class HumanReviewProofStore {
  private constructor(readonly root: string, private readonly key: Buffer,private readonly maxReceiptBytes:number,
    private readonly protectedKey?: { identity: FileIdentity; sha256: string }) {}

  static async open(directory: string,maxReceiptBytes=24_000,protection?:ProofProtection): Promise<HumanReviewProofStore> {
    if(!Number.isSafeInteger(maxReceiptBytes)||maxReceiptBytes<24_000||maxReceiptBytes>2_000_000)
      throw Error("Review receipt bound invalid");
    const target = resolve(directory);
    await mkdir(target, { recursive: true });
    if ((await lstat(target)).isSymbolicLink()) throw new Error("Review storage cannot be a symlink");
    const root = await realpath(target);
    const path = join(root, "server-signing-key");
    try { await writeNew(path, randomBytes(32)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    return this.openExisting(root, maxReceiptBytes, protection);
  }

  /** Read an existing authority without creating a directory or signing key. */
  static async openExisting(directory: string,maxReceiptBytes=24_000,protection?:ProofProtection): Promise<HumanReviewProofStore> {
    if(!Number.isSafeInteger(maxReceiptBytes)||maxReceiptBytes<24_000||maxReceiptBytes>2_000_000)
      throw Error("Review receipt bound invalid");
    const target = resolve(directory), folder = await lstat(target);
    if (!folder.isDirectory() || folder.isSymbolicLink()) throw new Error("Review storage cannot be linked or missing");
    const root = await realpath(target), path = join(root, "server-signing-key");
    const entry = await lstat(path);
    if (!entry.isFile() || entry.isSymbolicLink() || entry.size !== 32)
      throw new Error("Review signing key is invalid");
    if (protection) {
      if (typeof protection.secret !== "string" || protection.secret.length < 16 || protection.secret.length > 4096)
        throw Error("External proof protection secret invalid");
      const raw = await protectedRead(path, 32);
      if (raw.bytes.length !== 32) throw Error("Protected proof key invalid");
      // Knowledge of the disk key alone cannot forge a policy decision. This
      // secret is supplied by the server and never written to proof storage.
      const key = createHmac("sha256", protection.secret).update("negi-policy-proofs/1\0").update(raw.bytes).digest();
      return new HumanReviewProofStore(root, key, maxReceiptBytes,
        { identity: raw.identity, sha256: createHash("sha256").update(raw.bytes).digest("hex") });
    }
    return new HumanReviewProofStore(root, await readFile(path),maxReceiptBytes);
  }

  private async assertKey(): Promise<void> {
    if (!this.protectedKey) return;
    const raw = await protectedRead(join(this.root, "server-signing-key"), 32, this.protectedKey.identity);
    if (createHash("sha256").update(raw.bytes).digest("hex") !== this.protectedKey.sha256) throw Error("Protected proof key changed");
  }

  private signature(receipt: HumanReviewReceipt): Buffer {
    return createHmac("sha256", this.key).update(JSON.stringify(receipt)).digest();
  }

  private async taskReceiptKey(expected?: FileIdentity) {
    const raw = await protectedRead(join(this.root, "server-signing-key"), 32, expected ?? this.protectedKey?.identity);
    if (this.protectedKey ? createHash("sha256").update(raw.bytes).digest("hex") !== this.protectedKey.sha256 :
        raw.bytes.length !== this.key.length || !timingSafeEqual(raw.bytes, this.key)) throw Error("Task execution receipt key changed");
    return raw.identity;
  }

  /** New Task authorities pin the existing signing key across their operation.
   * This does not change the bytes or verification rules of legacy receipts. */
  async withTaskAuthority<T>(operation: () => Promise<T>): Promise<T> {
    const before = await this.taskReceiptKey();
    try { return await operation(); }
    finally { await this.taskReceiptKey(before); }
  }

  startupCheckpointTag(body: string): Promise<string> {
    return this.withTaskAuthority(async () => createHmac("sha256", this.key)
      .update("negi-startup-checkpoint/3\0").update(body).digest("hex"));
  }

  taskPlanningAuthorityId(): Promise<string> {
    return this.withTaskAuthority(async () => createHmac("sha256", this.key).update("negi-task3-planning-authority/1\0").digest("hex"));
  }

  /** Return the exact envelope bytes authenticated in this invocation. New
   * consumers must bind file references to these bytes, not a separate read. */
  async readTaskAuthorityReceipt(id: string): Promise<{ receipt: HumanReviewReceipt; bytes: Buffer } | null> {
    if (!isReviewRequestId(id)) throw Error("Task authority receipt ID invalid");
    return this.withTaskAuthority(() => this.readTaskAuthorityEnvelope(id));
  }

  /** Pin the signing key for the entire inventory. Publish rows in order
   * after each bounded batch has finished reading and authenticating. */
  async forEachTaskAuthorityReceipt(ids: readonly string[], visit: (id: string, receipt: HumanReviewReceipt | null, bytes: Buffer | null) => void): Promise<void> {
    await this.readTaskAuthorityBatch(ids, id => this.readTaskAuthorityEnvelope(id),
      (id, saved) => visit(id, saved?.receipt ?? null, saved?.bytes ?? null));
  }

  /** Confirm the exact envelope bytes from the authenticated scan. The
   * caller also checks that the inventory still contains exactly those IDs. */
  async verifyTaskAuthorityReceiptDigests(digests: ReadonlyMap<string, string>): Promise<void> {
    const expected = new Map(digests);
    await this.readTaskAuthorityBatch([...expected.keys()], async id => {
      const raw = await taskAuthorityEnvelopeRead(join(this.root, id.toLowerCase() + ".json"), this.maxReceiptBytes,
        bytes => createHash("sha256").update(bytes).digest("hex"));
      if (!raw || raw.value !== expected.get(id)) throw Error("Task authority receipt changed after inventory read");
    }, () => {});
  }

  private async readTaskAuthorityBatch<T>(ids: readonly string[], read: (id: string) => Promise<T>, visit: (id: string, result: T) => void): Promise<void> {
    const selected = [...ids];
    if (!selected.every(isReviewRequestId) || new Set(selected.map(id => id.toLowerCase())).size !== selected.length)
      throw Error("Task authority receipt inventory invalid");
    if (!selected.length) return;
    await this.withTaskAuthority(async () => {
      const batchSize = 8;
      for (let offset = 0; offset < selected.length; offset += batchSize) {
        const batch = selected.slice(offset, offset + batchSize);
        const results = await Promise.allSettled(batch.map(read));
        for (const result of results) if (result.status === "rejected") throw result.reason;
        for (const [index, result] of results.entries())
          if (result.status === "fulfilled") visit(batch[index]!, result.value);
      }
    });
  }

  private async readTaskAuthorityEnvelope(id: string): Promise<{ receipt: HumanReviewReceipt; bytes: Buffer } | null> {
    const path = join(this.root, id.toLowerCase() + ".json");
    const raw = await taskAuthorityEnvelopeRead(path, this.maxReceiptBytes,
      bytes => decodeHumanReviewReceipt(id, bytes, this.key, this.maxReceiptBytes), true);
    return raw && { receipt: raw.value, bytes: raw.bytes };
  }

  /** A new owner publication owns the protected store's native writer. Legacy
   * stores keep their existing publication protocol and key bytes unchanged. */
  async withTaskExecutionPublication<T>(operation: () => Promise<T>): Promise<T> {
    return this.protectedKey ? withMasterStorageGuard(this.root, operation) : operation();
  }

  /** Host-only issuer record. Publication does not attest that its caller read
   * the backend or grant a live Task admission. A future private producer owns
   * that check; browser/model operations never call this writer. */
  async createTaskProviderAdmissionReceipt(input:unknown,expected:TaskProviderAdmissionEvidenceContext,publicationId:string):
      Promise<{receipt:TaskProviderAdmissionReceipt;evidenceRef:string}> {
    if(!this.protectedKey)throw Error("Task account admission requires protected proof authority");
    const evidence=parseTaskProviderAdmissionEvidence(input),context=parseTaskProviderAdmissionEvidenceContext(expected);
    if(!isTaskProviderAdmissionPublicationId(publicationId))throw Error("Task account admission publication ID invalid");
    assertTaskProviderAdmissionEvidenceContext(evidence,context);
    return this.withTaskExecutionPublication(async()=>{
      const identity=await this.taskReceiptKey();
      const prior=async()=>{
        const saved=await this.readTaskProviderAdmissionReceiptById(publicationId,context);
        if(saved&&!isDeepStrictEqual(saved.receipt.evidence,evidence))throw Error("Task account admission publication ID owns different evidence");
        return saved;
      };
      const existing=await prior();if(existing){await this.taskReceiptKey(identity);return existing;}
      const receipt=createTaskProviderAdmissionReceipt(evidence,publicationId,new Date().toISOString());
      const bytes=encodeSignedTaskProviderAdmissionReceipt(receipt,this.key);
      try{await writeCommitted(join(this.root,`task-account-admission-${publicationId}.json`),bytes,this.root);}
      catch(error){const saved=await prior();if(!saved)throw error;await this.taskReceiptKey(identity);return saved;}
      await this.taskReceiptKey(identity);
      // Read back the committed namespace and signature before reporting success.
      const saved=await prior();if(!saved)throw Error("Task account admission publication unavailable");
      await this.taskReceiptKey(identity);return saved;
    });
  }

  async readTaskProviderAdmissionReceiptById(id:string,expected:TaskProviderAdmissionEvidenceContext):
      Promise<{receipt:TaskProviderAdmissionReceipt;evidenceRef:string}|null> {
    if(!this.protectedKey)throw Error("Task account admission requires protected proof authority");
    const context=parseTaskProviderAdmissionEvidenceContext(expected);
    if(!isTaskProviderAdmissionPublicationId(id))throw Error("Task account admission publication ID invalid");
    const identity=await this.taskReceiptKey();let bytes:Buffer;
    try{bytes=(await protectedRead(join(this.root,`task-account-admission-${id}.json`),TASK_PROVIDER_ADMISSION_RECEIPT_LIMIT)).bytes;}
    catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;await this.taskReceiptKey(identity);return null;}
    const evidenceRef=taskProviderAdmissionReceiptReference(id,bytes);
    const receipt=decodeSignedTaskProviderAdmissionReceipt(bytes,this.key,evidenceRef,context);
    await this.taskReceiptKey(identity);return {receipt,evidenceRef};
  }

  async readTaskProviderAdmissionReceipt(evidenceRef:string,expected:TaskProviderAdmissionEvidenceContext):Promise<TaskProviderAdmissionReceipt> {
    if(!this.protectedKey)throw Error("Task account admission requires protected proof authority");
    const context=parseTaskProviderAdmissionEvidenceContext(expected),ref=parseTaskProviderAdmissionReceiptReference(evidenceRef);
    const identity=await this.taskReceiptKey();
    const bytes=(await protectedRead(join(this.root,`task-account-admission-${ref.id}.json`),TASK_PROVIDER_ADMISSION_RECEIPT_LIMIT)).bytes;
    const receipt=decodeSignedTaskProviderAdmissionReceipt(bytes,this.key,evidenceRef,context);
    await this.taskReceiptKey(identity);return receipt;
  }

  /** Trusted host transport only. Nested application envelopes are physically
   * isolated from the ordinary accepted-application catalog and keyed by the
   * original authority plus canonical operation scope. The child disk key
   * alone is not a signing authority. Existing-store reads create nothing. */
  async correctionRestoreTransport(runId: string, operationId: string, create = false): Promise<HumanReviewProofStore> {
    if (typeof runId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(runId) ||
        !isReviewRequestId(operationId) || operationId !== operationId.toLowerCase() || typeof create !== "boolean")
      throw Error("Correction restore transport scope invalid");
    return this.withTaskAuthority(async () => {
      const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
      let target = this.root;
      for (const part of ["correction-restore-transports", runId, operationId]) {
        const parent = await lstat(target);
        if (!parent.isDirectory() || parent.isSymbolicLink() || normalized(await realpath(target)) !== normalized(target))
          throw Error("Correction restore transport parent changed");
        target = join(target, part);
        if (create) try { await mkdir(target); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
        const entry = await lstat(target);
        if (!entry.isDirectory() || entry.isSymbolicLink() || normalized(await realpath(target)) !== normalized(target))
          throw Error("Correction restore transport directory alias");
      }
      const secret = createHmac("sha256", this.key).update("negi-correction-restore-transport/1\0")
        .update(normalized(this.root)).update("\0").update(normalized(target)).update("\0").update(runId).update("\0").update(operationId).digest("hex");
      const store = create ? await HumanReviewProofStore.open(target, this.maxReceiptBytes, { secret }) :
        await HumanReviewProofStore.openExisting(target, this.maxReceiptBytes, { secret });
      if (normalized(store.root) !== normalized(target)) throw Error("Correction restore transport root changed");
      return store;
    });
  }

  async createTaskCorrectionRestoreReceipt(input: Omit<TaskCorrectionRestoreReceipt, "schema" | "id" | "at" | "source">, publicationId: string):
      Promise<{ receipt: TaskCorrectionRestoreReceipt; evidenceRef: string }> {
    const pinned = structuredClone(input);
    if (!isReviewRequestId(publicationId) || publicationId !== publicationId.toLowerCase()) throw Error("Correction restore publication identity invalid");
    const identity = await this.taskReceiptKey();
    const prior = async () => {
      const saved = await this.readTaskCorrectionRestoreReceiptById(publicationId);
      if (!saved) return null;
      const { schema: _schema, id: _id, at: _at, source: _source, ...scope } = saved.receipt;
      if (!isDeepStrictEqual(scope, pinned)) throw Error("Correction restore phase already owns different evidence");
      return saved;
    };
    const old = await prior(); if (old) { await this.taskReceiptKey(identity); return old; }
    const receipt: TaskCorrectionRestoreReceipt = { ...pinned, schema: "negi-task-correction-restore-receipt/1", id: publicationId,
      at: new Date().toISOString(), source: "server-task-correction-restore" };
    if (!validCorrectionRestoreReceipt(receipt)) throw Error("Correction restore receipt invalid");
    const signature = createHmac("sha256", this.key).update(receipt.schema + "\0").update(JSON.stringify(receipt)).digest("hex");
    const bytes = Buffer.from(JSON.stringify({ receipt, signature }) + "\n");
    if (bytes.length > 24_000) throw Error("Correction restore receipt exceeds bound");
    try { await writeCommitted(join(this.root, `task-correction-restore-${receipt.id}.json`), bytes, this.protectedKey ? this.root : undefined); }
    catch (error) { const found = await prior(); if (!found) throw error; await this.taskReceiptKey(identity); return found; }
    await this.taskReceiptKey(identity);
    return { receipt, evidenceRef: `task-correction-restore:${receipt.id}#sha256=${createHash("sha256").update(bytes).digest("hex")}` };
  }

  async readTaskCorrectionRestoreReceiptById(id: string): Promise<{ receipt: TaskCorrectionRestoreReceipt; evidenceRef: string } | null> {
    if (!isReviewRequestId(id) || id !== id.toLowerCase()) throw Error("Correction restore identity invalid");
    const identity = await this.taskReceiptKey();
    let bytes: Buffer;
    try { bytes = (await protectedRead(join(this.root, `task-correction-restore-${id}.json`), 24_000)).bytes; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
    const evidenceRef = `task-correction-restore:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
    const receipt = decodeSignedTaskReceipt("correction-restore", evidenceRef, bytes, this.key, this.maxReceiptBytes);
    await this.taskReceiptKey(identity);
    return { receipt, evidenceRef };
  }

  async readTaskCorrectionRestoreReceipt(reference: string): Promise<TaskCorrectionRestoreReceipt> {
    const { id } = taskReceiptReference("correction-restore", reference), saved = await this.readTaskCorrectionRestoreReceiptById(id);
    if (!saved || saved.evidenceRef !== reference) throw Error("Correction restore reference changed or missing");
    return saved.receipt;
  }

  /** Same key and committed publication as human proofs, distinct authority. */
  async createTaskExecutionReceipt(input: Omit<TaskExecutionReceipt, "schema" | "id" | "at" | "source">, publicationId?: string):
      Promise<{ receipt: TaskExecutionReceipt; evidenceRef: string }> {
    const pinnedInput = structuredClone(input);
    if (publicationId !== undefined && (!isReviewRequestId(publicationId) || publicationId !== publicationId.toLowerCase()))
      throw Error("Task execution publication ID invalid");
    const receipt: TaskExecutionReceipt = { ...pinnedInput, schema: "negi-task-execution-receipt/1",
      id: publicationId ?? randomUUID(), at: new Date().toISOString(), source: "server-task-execution" };
    if (!validTaskReceipt(receipt)) throw Error("Task execution receipt invalid");
    const keyIdentity = await this.taskReceiptKey();
    const prior = async () => {
      const saved = await this.readTaskExecutionReceiptById(receipt.id);
      if (!saved) return null;
      const { schema: _schema, id: _id, at: _at, source: _source, ...scope } = saved.receipt;
      if (!isDeepStrictEqual(scope, pinnedInput)) throw Error("Task execution publication ID already owns different evidence");
      return saved;
    };
    if (publicationId) { const saved = await prior(); if (saved) { await this.taskReceiptKey(keyIdentity); return saved; } }
    const signature = createHmac("sha256", this.key).update("negi-task-execution-receipt/1\0").update(JSON.stringify(receipt)).digest("hex");
    const bytes = Buffer.from(JSON.stringify({ receipt, signature }) + "\n");
    if (bytes.length > Math.min(this.maxReceiptBytes, 24_000)) throw Error("Task execution receipt exceeds bound");
    try { await writeCommitted(join(this.root, `task-execution-${receipt.id}.json`), bytes, this.protectedKey ? this.root : undefined); }
    catch (error) {
      if (!publicationId) throw error;
      const saved = await prior(); if (!saved) throw error;
      await this.taskReceiptKey(keyIdentity); return saved;
    }
    await this.taskReceiptKey(keyIdentity);
    return { receipt, evidenceRef: `task-execution:${receipt.id}#sha256=${createHash("sha256").update(bytes).digest("hex")}` };
  }

  /** Discover only a committed, authenticated phase. Pending or damaged bytes
   * never authorize owner mutation or release a scheduler slot. */
  async readTaskExecutionReceiptById(id: string): Promise<{ receipt: TaskExecutionReceipt; evidenceRef: string } | null> {
    if (!isReviewRequestId(id) || id !== id.toLowerCase()) throw Error("Task execution publication ID invalid");
    const keyIdentity = await this.taskReceiptKey();
    let bytes: Buffer;
    try { bytes = (await protectedRead(join(this.root, `task-execution-${id}.json`), Math.min(this.maxReceiptBytes, 24_000))).bytes; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await this.taskReceiptKey(keyIdentity); return null; }
    const evidenceRef = `task-execution:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
    const receipt = await this.readTaskExecutionReceipt(evidenceRef);
    await this.taskReceiptKey(keyIdentity); return { receipt, evidenceRef };
  }

  async readTaskExecutionReceipt(evidenceRef: string): Promise<TaskExecutionReceipt> {
    const match = /^task-execution:([0-9a-f-]{36})#sha256=([0-9a-f]{64})$/.exec(evidenceRef);
    if (!match || !isReviewRequestId(match[1])) throw Error("Task execution receipt reference invalid");
    const keyIdentity = await this.taskReceiptKey();
    const bytes = (await protectedRead(join(this.root, `task-execution-${match[1]}.json`), Math.min(this.maxReceiptBytes, 24_000))).bytes;
    const receipt=decodeSignedTaskReceipt("execution",evidenceRef,bytes,this.key,this.maxReceiptBytes);
    await this.taskReceiptKey(keyIdentity);
    return receipt;
  }

  /** Trusted host publication only. No HTTP/model revision writer calls this. */
  async createTaskResultRevisionReceipt(input: Omit<TaskResultRevisionReceipt, "schema" | "id" | "at" | "source">, publicationId?: string):
    Promise<{ receipt: TaskResultRevisionReceipt; evidenceRef: string }> {
    const pinnedInput = structuredClone(input);
    if (Object.keys(pinnedInput).sort().join() !== "action,bindingHash,configSha256,data,revision,runId" ||
        publicationId !== undefined && (!isReviewRequestId(publicationId) || publicationId !== publicationId.toLowerCase()))
      throw Error("Task revision receipt invalid");
    const receipt: TaskResultRevisionReceipt = { ...pinnedInput, schema: "negi-task-revision-receipt/1",
      id: publicationId ?? randomUUID(), at: new Date().toISOString(), source: "server-task-revision" };
    if (!validRevisionReceipt(receipt)) throw Error("Task revision receipt invalid");
    const keyIdentity = await this.taskReceiptKey();
    // A trusted host may reserve a phase ID before IO. Exact retries discover
    // the original committed receipt, including its time; they cannot replace it.
    const prior = async () => {
      const saved = await this.readTaskResultRevisionReceiptById(receipt.id);
      if (!saved) return null;
      const { schema: _schema, id: _id, at: _at, source: _source, ...scope } = saved.receipt;
      if (!isDeepStrictEqual(scope, pinnedInput)) throw Error("Task revision publication ID already owns different evidence");
      return saved;
    };
    if (publicationId) { const saved = await prior(); if (saved) { await this.taskReceiptKey(keyIdentity); return saved; } }
    const signature = createHmac("sha256", this.key).update("negi-task-revision-receipt/1\0").update(JSON.stringify(receipt)).digest("hex");
    const bytes = Buffer.from(JSON.stringify({ receipt, signature }) + "\n");
    if (bytes.length > Math.min(this.maxReceiptBytes, 24_000)) throw Error("Task revision receipt exceeds bound");
    try { await writeCommitted(join(this.root, `task-revision-${receipt.id}.json`), bytes, this.protectedKey ? this.root : undefined); }
    catch (error) {
      // A native publication ACK may be lost after commit. Discover and verify
      // the exact reserved phase before deciding whether publication failed.
      if (!publicationId) throw error;
      const saved = await prior(); if (!saved) throw error;
      await this.taskReceiptKey(keyIdentity); return saved;
    }
    await this.taskReceiptKey(keyIdentity);
    return { receipt, evidenceRef: `task-revision:${receipt.id}#sha256=${createHash("sha256").update(bytes).digest("hex")}` };
  }

  /** Discovery is signature checked; only an absent committed name returns null.
   * Staging files and damaged envelopes never become a successful observation. */
  async readTaskResultRevisionReceiptById(id: string): Promise<{ receipt: TaskResultRevisionReceipt; evidenceRef: string } | null> {
    if (!isReviewRequestId(id) || id !== id.toLowerCase()) throw Error("Task revision publication ID invalid");
    const keyIdentity = await this.taskReceiptKey();
    let bytes: Buffer;
    try { bytes = (await protectedRead(join(this.root, `task-revision-${id}.json`), Math.min(this.maxReceiptBytes, 24_000))).bytes; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await this.taskReceiptKey(keyIdentity); return null; }
    const evidenceRef = `task-revision:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
    const receipt = await this.readTaskResultRevisionReceipt(evidenceRef);
    await this.taskReceiptKey(keyIdentity); return { receipt, evidenceRef };
  }

  async readTaskResultRevisionReceipt(evidenceRef: string): Promise<TaskResultRevisionReceipt> {
    const match = /^task-revision:([0-9a-f-]{36})#sha256=([0-9a-f]{64})$/.exec(evidenceRef);
    if (!match || !isReviewRequestId(match[1])) throw Error("Task revision receipt reference invalid");
    const keyIdentity = await this.taskReceiptKey();
    const bytes = (await protectedRead(join(this.root, `task-revision-${match[1]}.json`), Math.min(this.maxReceiptBytes, 24_000))).bytes;
    const receipt=decodeSignedTaskReceipt("revision",evidenceRef,bytes,this.key,this.maxReceiptBytes);
    await this.taskReceiptKey(keyIdentity);
    return receipt;
  }

  async createTaskPlannerReceipt(data: Record<string, string>): Promise<string> {
    const receipt: TaskPlannerReceipt = { schema: "negi-task-planner-receipt/1", id: randomUUID(),
      at: new Date().toISOString(), source: "server-task-planner", data: structuredClone(data) };
    if (!validPlannerReceipt(receipt)) throw Error("Task planner receipt invalid");
    const keyIdentity = await this.taskReceiptKey();
    const signature = createHmac("sha256", this.key).update("negi-task-planner-receipt/1\0").update(JSON.stringify(receipt)).digest("hex");
    const bytes = Buffer.from(JSON.stringify({ receipt, signature }) + "\n");
    if (bytes.length > Math.min(this.maxReceiptBytes, 24_000)) throw Error("Task planner receipt exceeds bound");
    await writeCommitted(join(this.root, `task-planner-${receipt.id}.json`), bytes, this.protectedKey ? this.root : undefined);
    await this.taskReceiptKey(keyIdentity);
    return `task-planner:${receipt.id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
  }

  /** Separate schema/domain. A dedicated Task3 participant authenticates live
   * capability and source before calling; this is never a human approval. */
  async createTask3PlannerSourceReceipt(raw: Task3PlannerSourceData): Promise<string> {
    const data = parseTask3PlannerSourceData(raw), id = data.runId.slice(5), keyIdentity = await this.taskReceiptKey();
    const prior = await this.findTask3PlannerSource(id);
    if (prior) {
      if (!isDeepStrictEqual(prior.receipt.data, data)) throw Error("Task3 planner call already owns a different source");
      await this.taskReceiptKey(keyIdentity); return prior.evidenceRef;
    }
    await this.forEachTask3PlannerSource(saved => {
      const origin = saved.receipt.data.planner;
      if (origin.workId === data.planner.workId || origin.masterId === data.planner.masterId && origin.threadId === data.planner.threadId && origin.turnId === data.planner.turnId)
        throw Error("Task3 planner turn already owns a source; inspect it");
    });
    const receipt = parseTask3PlannerSourceReceipt({ schema: "negi-task3-planner-source/1", source: "server-task3-planner", id,
      at: new Date().toISOString(), data });
    const signature = createHmac("sha256", this.key).update(receipt.schema + "\0").update(JSON.stringify(receipt)).digest("hex");
    const bytes = Buffer.from(JSON.stringify({ receipt, signature }) + "\n");
    if (bytes.length > TASK3_PLANNER_SOURCE_MAX_BYTES) throw Error("Task3 planner receipt exceeds bound");
    try { await writeCommitted(join(this.root, `task-planner-${id}.json`), bytes, this.protectedKey ? this.root : undefined); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const raced = await this.findTask3PlannerSource(id);
      if (!raced || !isDeepStrictEqual(raced.receipt.data, data)) throw Error("Task3 planner source publication differs", { cause: error });
      await this.taskReceiptKey(keyIdentity); return raced.evidenceRef;
    }
    await this.taskReceiptKey(keyIdentity);
    return `task3-planner:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
  }
  async readTask3PlannerSourceReceipt(reference: string): Promise<Task3PlannerSourceReceipt> {
    const { id } = task3PlannerSourceReference(reference);
    const keyIdentity = await this.taskReceiptKey(), bytes = (await protectedRead(join(this.root, `task-planner-${id}.json`), TASK3_PLANNER_SOURCE_MAX_BYTES)).bytes;
    const receipt = decodeTask3PlannerSourceReceipt(reference, bytes, this.key);
    await this.taskReceiptKey(keyIdentity); return receipt;
  }
  /** Authenticate the dedicated Task3 source catalog with a bounded number of
   * open files. The returned names let callers fence longer provenance reads. */
  async forEachTask3PlannerSource(visit: (source: { receipt: Task3PlannerSourceReceipt; evidenceRef: string }) => void): Promise<string[]> {
    const names = (await readdir(this.root)).sort();
    const entries = names.filter(name => name !== "server-signing-key");
    if (entries.some(name => !/^task-planner-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/.test(name)))
      throw Error("Task3 planner catalog partial publication requires reconciliation");
    await this.readTaskAuthorityBatch(entries.map(name => name.slice("task-planner-".length, -5)), async id =>
      taskAuthorityEnvelopeRead(join(this.root, `task-planner-${id}.json`), TASK3_PLANNER_SOURCE_MAX_BYTES, bytes => {
        const evidenceRef = `task3-planner:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
        return { receipt: decodeTask3PlannerSourceReceipt(evidenceRef, bytes, this.key), evidenceRef };
      }, true), (_id, source) => {
      if (!source) throw Error("Task3 planner catalog changed");
      visit(source.value);
    });
    if (!isDeepStrictEqual(names, (await readdir(this.root)).sort())) throw Error("Task3 planner catalog changed");
    return names;
  }
  /** Read-only lookup after reply loss. No signing, writer or model retry. */
  async findTask3PlannerSource(id: string): Promise<{ receipt: Task3PlannerSourceReceipt; evidenceRef: string } | null> {
    if (!isReviewRequestId(id) || id !== id.toLowerCase()) throw Error("Task3 planner identity invalid");
    const keyIdentity = await this.taskReceiptKey(); let bytes: Buffer;
    try { bytes = (await protectedRead(join(this.root, `task-planner-${id}.json`), TASK3_PLANNER_SOURCE_MAX_BYTES)).bytes; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") { await this.taskReceiptKey(keyIdentity); return null; } throw error; }
    const evidenceRef = `task3-planner:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
    const receipt = await this.readTask3PlannerSourceReceipt(evidenceRef); await this.taskReceiptKey(keyIdentity); return { receipt, evidenceRef };
  }

  /** Called under the same configuration admission as draft artifact writes. */
  async assertTaskPlannerTurnAvailable(data: Record<string, string>): Promise<void> {
    const entries = (await readdir(this.root)).filter(name => name.startsWith("task-planner-"));
    if (entries.length > 100 || entries.some(name => !/^task-planner-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/.test(name)))
      throw Error("Task planner draft publication requires reconciliation");
    for (const entry of entries) {
      const bytes = (await protectedRead(join(this.root, entry), plannerDraftReceiptLimit)).bytes;
      const id = entry.slice("task-planner-".length, -".json".length);
      const saved = await this.readTaskPlannerReceipt(`task-planner:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`);
      if (saved.schema === "negi-task-planner-receipt/2" && (saved.data.workId === data.workId ||
          saved.data.masterId === data.masterId && saved.data.threadId === data.threadId && saved.data.turnId === data.turnId) &&
          !["masterId", "threadId", "turnId", "workId", "callId"].every(field => saved.data[field] === data[field]))
        throw Error("Planner turn already owns a saved draft; inspect it");
    }
  }

  /** Single durable call -> draft/run. Exact retries return the original proof;
   * a different baseline/settings/proposal for that call is held, never replaced. */
  async createTaskPlannerDraftReceipt(data: Record<string, string>): Promise<string> {
    const receipt: TaskPlannerReceipt = { schema: "negi-task-planner-receipt/2", id: plannerDraftId(data as unknown as Parameters<typeof plannerDraftId>[0]),
      at: new Date().toISOString(), source: "server-task-planner", data: structuredClone(data) };
    if (!validPlannerReceipt(receipt)) throw Error("Task planner draft receipt invalid");
    const keyIdentity = await this.taskReceiptKey(), path = join(this.root, `task-planner-${receipt.id}.json`);
    const prior = async () => {
      let bytes: Buffer;
      try { bytes = (await protectedRead(path, plannerDraftReceiptLimit)).bytes; }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
      const reference = `task-planner:${receipt.id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
      const saved = await this.readTaskPlannerReceipt(reference);
      if (saved.schema !== receipt.schema || !isDeepStrictEqual(saved.data, receipt.data)) throw Error("Planner call already owns a different saved draft; inspect it");
      return reference;
    };
    const existing = await prior();
    if (existing) { await this.taskReceiptKey(keyIdentity); return existing; }
    const entries = (await readdir(this.root)).filter(name => name.startsWith("task-planner-"));
    if (entries.some(name => !/^task-planner-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/.test(name)))
      throw Error("Task planner draft publication requires reconciliation");
    if (entries.length >= 100) throw Error("Task planner draft catalog limit reached");
    await this.assertTaskPlannerTurnAvailable(data);
    const signature = createHmac("sha256", this.key).update(receipt.schema + "\0").update(JSON.stringify(receipt)).digest("hex");
    const bytes = Buffer.from(JSON.stringify({ receipt, signature }) + "\n");
    if (bytes.length > plannerDraftReceiptLimit) throw Error("Task planner draft receipt exceeds bound");
    try { await writeCommitted(path, bytes, this.protectedKey ? this.root : undefined); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const raced = await prior(); if (!raced) throw error;
      await this.taskReceiptKey(keyIdentity); return raced;
    }
    await this.taskReceiptKey(keyIdentity);
    return `task-planner:${receipt.id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
  }

  async createTaskApplicationUndoReceipt(input: Omit<TaskApplicationUndoReceipt, "schema" | "id" | "at" | "source">, publicationId: string):
      Promise<{ receipt: TaskApplicationUndoReceipt; evidenceRef: string }> {
    const pinned = structuredClone(input);
    if (pinned.action === "released" && !pinned.data?.nativeFinishRef && !pinned.data?.nativeRecoveryFinishRef) throw Error("New undo release requires native finish reference");
    if (!isReviewRequestId(publicationId) || publicationId !== publicationId.toLowerCase()) throw Error("Undo publication identity invalid");
    const identity = await this.taskReceiptKey();
    const prior = async () => {
      const saved = await this.readTaskApplicationUndoReceiptById(publicationId);
      if (!saved) return null;
      const { schema: _schema, id: _id, at: _at, source: _source, ...scope } = saved.receipt;
      if (!isDeepStrictEqual(scope, pinned)) throw Error("Undo phase already owns different evidence");
      return saved;
    };
    const old = await prior(); if (old) { await this.taskReceiptKey(identity); return old; }
    const receipt: TaskApplicationUndoReceipt = { ...pinned, schema: "negi-task-application-undo-receipt/1", id: publicationId,
      at: new Date().toISOString(), source: "server-task-application-undo" };
    if (!validApplicationUndoReceipt(receipt)) throw Error("Undo receipt invalid");
    const signature = createHmac("sha256", this.key).update(receipt.schema + "\0").update(JSON.stringify(receipt)).digest("hex");
    const bytes = Buffer.from(JSON.stringify({ receipt, signature }) + "\n");
    if (bytes.length > 24_000) throw Error("Undo receipt exceeds bound");
    try { await writeCommitted(join(this.root, `task-application-undo-${receipt.id}.json`), bytes, this.protectedKey ? this.root : undefined); }
    catch (error) { const found = await prior(); if (!found) throw error; await this.taskReceiptKey(identity); return found; }
    await this.taskReceiptKey(identity);
    return { receipt, evidenceRef: `task-application-undo:${receipt.id}#sha256=${createHash("sha256").update(bytes).digest("hex")}` };
  }

  async readTaskApplicationUndoReceiptById(id: string): Promise<{ receipt: TaskApplicationUndoReceipt; evidenceRef: string } | null> {
    if (!isReviewRequestId(id) || id !== id.toLowerCase()) throw Error("Undo identity invalid");
    const identity = await this.taskReceiptKey();
    let bytes: Buffer;
    try { bytes = (await protectedRead(join(this.root, `task-application-undo-${id}.json`), 24_000)).bytes; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
    const evidenceRef=`task-application-undo:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
    const receipt=decodeSignedTaskReceipt("application-undo",evidenceRef,bytes,this.key,this.maxReceiptBytes);
    await this.taskReceiptKey(identity);
    return {receipt,evidenceRef};
  }

  async createTaskApplicationReceipt(input: Omit<TaskApplicationReceipt, "schema" | "id" | "at" | "source">, publicationId: string):
      Promise<{ receipt: TaskApplicationReceipt; evidenceRef: string }> {
    const pinned = structuredClone(input);
    if (pinned.action === "released" && !pinned.data?.nativeFinishRef && !pinned.data?.nativeRecoveryFinishRef) throw Error("New application release requires native finish reference");
    if (!isReviewRequestId(publicationId) || publicationId !== publicationId.toLowerCase()) throw Error("Application publication identity invalid");
    const identity = await this.taskReceiptKey();
    const prior = async () => {
      const saved = await this.readTaskApplicationReceiptById(publicationId);
      if (!saved) return null;
      const { schema: _schema, id: _id, at: _at, source: _source, ...scope } = saved.receipt;
      if (!isDeepStrictEqual(scope, pinned)) throw Error("Application phase already owns different evidence");
      return saved;
    };
    const old = await prior(); if (old) { await this.taskReceiptKey(identity); return old; }
    const receipt: TaskApplicationReceipt = { ...pinned, schema: "negi-task-application-receipt/1", id: publicationId,
      at: new Date().toISOString(), source: "server-task-application" };
    if (!validApplicationReceipt(receipt)) throw Error("Application receipt invalid");
    const signature = createHmac("sha256", this.key).update("negi-task-application-receipt/1\0").update(JSON.stringify(receipt)).digest("hex");
    const bytes = Buffer.from(JSON.stringify({ receipt, signature }) + "\n");
    if (bytes.length > 24_000) throw Error("Application receipt exceeds bound");
    try { await writeCommitted(join(this.root, `task-application-${receipt.id}.json`), bytes, this.protectedKey ? this.root : undefined); }
    catch (error) { const found = await prior(); if (!found) throw error; await this.taskReceiptKey(identity); return found; }
    await this.taskReceiptKey(identity);
    return { receipt, evidenceRef: `task-application:${receipt.id}#sha256=${createHash("sha256").update(bytes).digest("hex")}` };
  }

  async readTaskApplicationReceiptById(id: string): Promise<{ receipt: TaskApplicationReceipt; evidenceRef: string } | null> {
    if (!isReviewRequestId(id) || id !== id.toLowerCase()) throw Error("Application identity invalid");
    const identity = await this.taskReceiptKey();
    let bytes: Buffer;
    try { bytes = (await protectedRead(join(this.root, `task-application-${id}.json`), 24_000)).bytes; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
    const evidenceRef=`task-application:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
    const receipt=decodeSignedTaskReceipt("application",evidenceRef,bytes,this.key,this.maxReceiptBytes);
    await this.taskReceiptKey(identity);
    return {receipt,evidenceRef};
  }

  async readTaskApplicationReceipt(reference: string): Promise<TaskApplicationReceipt> {
    const match = /^task-application:([a-f0-9-]{36})#sha256=[a-f0-9]{64}$/.exec(reference);
    if (!match) throw Error("Application reference invalid");
    const saved = await this.readTaskApplicationReceiptById(match[1]);
    if (!saved || saved.evidenceRef !== reference) throw Error("Application reference changed or missing");
    return saved.receipt;
  }

  async readTaskPlannerReceipt(reference: string): Promise<TaskPlannerReceipt> {
    const match = /^task-planner:([0-9a-f-]{36})#sha256=([0-9a-f]{64})$/.exec(reference);
    if (!match || !isReviewRequestId(match[1])) throw Error("Task planner reference invalid");
    const keyIdentity = await this.taskReceiptKey();
    const bytes = (await protectedRead(join(this.root, `task-planner-${match[1]}.json`), plannerDraftReceiptLimit)).bytes;
    const receipt=decodeSignedTaskReceipt("planner",reference,bytes,this.key,this.maxReceiptBytes);
    await this.taskReceiptKey(keyIdentity);
    return receipt;
  }
  /** Read-only recovery after a lost publication acknowledgement. Never creates
   * a proof, takes a writer, resends a model call or replaces an existing file. */
  async findTaskPlannerDraft(id: string): Promise<{ receipt: TaskPlannerReceipt; evidenceRef: string } | null> {
    if (!isReviewRequestId(id)) throw Error("Task planner draft identity invalid");
    const keyIdentity = await this.taskReceiptKey();
    let bytes: Buffer;
    try { bytes = (await protectedRead(join(this.root, `task-planner-${id}.json`), plannerDraftReceiptLimit)).bytes; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
    const evidenceRef = `task-planner:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
    const receipt = await this.readTaskPlannerReceipt(evidenceRef);
    if (receipt.schema !== "negi-task-planner-receipt/2") throw Error("Saved versioned planner draft required");
    await this.taskReceiptKey(keyIdentity);
    return { receipt, evidenceRef };
  }

  /** Local, domain-separated pseudonym. Never persist the provider's raw ID or
   * use an unkeyed digest of personal identity. This is not an approval receipt. */
  async accountReference(providerId: string, opaqueAccountId: string): Promise<string> {
    if (typeof providerId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(providerId) ||
        typeof opaqueAccountId !== "string" || !opaqueAccountId.length || opaqueAccountId.length > 512 ||
        /[\s\x00-\x1f\x7f]/.test(opaqueAccountId)) throw Error("Provider account identity invalid");
    // Detect replacement even for legacy, unprotected setup keys. Do not
    // silently produce a new identity under a replaced key during this process.
    const raw = await protectedRead(join(this.root, "server-signing-key"), 32, this.protectedKey?.identity);
    if (this.protectedKey ? createHash("sha256").update(raw.bytes).digest("hex") !== this.protectedKey.sha256 :
        raw.bytes.length !== this.key.length || !timingSafeEqual(raw.bytes, this.key))
      throw Error("Account reference key changed");
    const reference = "account-" + createHmac("sha256", this.key).update("negi-provider-account/1\0")
      .update(JSON.stringify([providerId, opaqueAccountId])).digest("hex");
    const current = await protectedRead(join(this.root, "server-signing-key"), 32, raw.identity);
    if (current.bytes.length !== raw.bytes.length || !timingSafeEqual(current.bytes, raw.bytes))
      throw Error("Account reference key changed during derivation");
    return reference;
  }

  async read(id: string): Promise<HumanReviewReceipt | null> {
    if (!isReviewRequestId(id)) return null;
    await this.assertKey();
    const path = join(this.root, `${id.toLowerCase()}.json`);
    let entry: Awaited<ReturnType<typeof lstat>>;
    try { entry = await lstat(path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    if (!entry.isFile() || entry.isSymbolicLink() || entry.size > this.maxReceiptBytes)
      throw new Error("Review receipt file is invalid");
    const bytes=this.protectedKey ? (await protectedRead(path,this.maxReceiptBytes)).bytes : await readFile(path);
    recordRecoveryAuthorityRead(path,bytes);
    if(bytes.length>this.maxReceiptBytes)throw Error("Review receipt grew");
    const receipt=decodeHumanReviewReceipt(id,bytes,this.key,this.maxReceiptBytes);
    await this.assertKey();
    return receipt;
  }

  async create(input: Omit<HumanReviewReceipt, "schema" | "at" | "source">): Promise<HumanReviewReceipt> {
    return this.createUsing(input, false);
  }
  async createCommitted(input: Omit<HumanReviewReceipt, "schema" | "at" | "source">): Promise<HumanReviewReceipt> {
    return this.createUsing(input, true);
  }
  private async createUsing(input: Omit<HumanReviewReceipt, "schema" | "at" | "source">, committed: boolean): Promise<HumanReviewReceipt> {
    await this.assertKey();
    if (!isReviewRequestId(input.id)) throw new Error("Review request ID must be a UUID");
    const id = input.id.toLowerCase();
    const existing = await this.read(id);
    if (existing) {
      const { schema: _schema, at: _at, source: _source, ...previous } = existing;
      if (JSON.stringify(previous) !== JSON.stringify({ ...input, id }))
        throw new Error("Review request ID was reused for a different operation");
      return existing;
    }
    const receipt: HumanReviewReceipt = { ...structuredClone(input), id,
      schema: "negi-human-review/1", at: new Date().toISOString(), source: "authenticated-browser" };
    const bytes = Buffer.from(JSON.stringify({ receipt,
      signature: this.signature(receipt).toString("hex") }) + "\n");
    if (bytes.length > this.maxReceiptBytes) throw new Error("Review receipt exceeds storage limit");
    try {
      if (committed) await writeCommitted(join(this.root, `${id}.json`), bytes, this.protectedKey ? this.root : undefined);
      else await writeNew(join(this.root, `${id}.json`), bytes);
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      // Concurrent requests share the same identity only when the payload agrees.
      return this.createUsing(input, committed);
    }
    return receipt;
  }
}
