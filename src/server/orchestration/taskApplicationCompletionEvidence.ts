import {liveTaskApplicationReadIO,type TaskApplicationReadIO,type TaskApplicationReadProofs} from "./taskApplicationReadIO.ts";
// Read-only completion contract shared by normal readers and reconciliation.
// Only the direct live native bridge produces this observation. An unsigned
// artifact, PID disappearance or absent guard never establishes completion.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA, TASK_APPLICATION_NATIVE_UNDO_SCHEMA, TASK_APPLICATION_NATIVE_CHECKPOINT_SCHEMA, TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA,
  TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256, TASK_APPLICATION_NATIVE_HELPER_SHA256, TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256,
  type TaskApplicationNativeCompletion, type TaskApplicationNativeInput, type TaskApplicationNativeUndoData,
  type TaskApplicationNativeEvidenceResult, type TaskApplicationNativeUndoResult } from "./taskApplicationNative.ts";

export interface ApplicationNativeCompletionScope { kind: "application" | "undo"; root: string; runId: string; operationId: string;
  configSha256: string; bindingHash: string; resultRef: string; }
export interface NativeCompletionExpectation {
  operationId: string; nativeSchema: TaskApplicationNativeCompletion["nativeSchema"]; packetSha256: string;
  sources: TaskApplicationNativeCompletion["sources"]; outcome: "applied" | "rolled_back";
  journalRef: string; objectStateRef: string | null; quarantineRef: string | null;
}
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const fields = (value: any, wanted: string[]) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).sort().join() === [...wanted].sort().join();
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Application release recovery: " + reason); }

export function applicationNativeCompletionExpectation(input: TaskApplicationNativeInput,
  result: TaskApplicationNativeEvidenceResult | TaskApplicationNativeUndoResult, undo?: TaskApplicationNativeUndoData,
  sources?: TaskApplicationNativeCompletion["sources"], schema?: TaskApplicationNativeCompletion["nativeSchema"]): NativeCompletionExpectation {
  check(result.outcome === "applied" || result.outcome === "rolled_back", "terminal outcome unavailable");
  const nativeSchema = schema ?? (undo ? TASK_APPLICATION_NATIVE_UNDO_SCHEMA : TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA);
  check(undo ? [TASK_APPLICATION_NATIVE_UNDO_SCHEMA,TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA].includes(nativeSchema as any) :
    [TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA,TASK_APPLICATION_NATIVE_CHECKPOINT_SCHEMA].includes(nativeSchema as any), "native completion protocol domain differs");
  return { operationId: input.operationId, nativeSchema,
    packetSha256: hash(JSON.stringify({ schema: nativeSchema, ...input, ...(undo ?? {}) })),
    sources: sources ?? { ownerSha256: TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256, applicationSha256: TASK_APPLICATION_NATIVE_HELPER_SHA256,
      undoSha256: undo ? TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256 : null }, outcome: result.outcome,
    journalRef: result.journalRef, objectStateRef: result.objectStateRef,
    quarantineRef: "quarantineRef" in result ? result.quarantineRef : null };
}
export function validateApplicationNativeCompletion(value: unknown, expected: NativeCompletionExpectation): asserts value is TaskApplicationNativeCompletion {
  const completion = value as TaskApplicationNativeCompletion;
  check(fields(value, ["schema", "operationId", "nativeSchema", "packetSha256", "sources", "outcome", "journalRef", "objectStateRef",
    "quarantineRef", "finishedFrameSha256", "stdoutSha256", "stdoutBytes", "parent", "childPid", "exitCode"]) &&
    completion.schema === "negi-task-application-native-completion/1" && completion.exitCode === 0, "native completion schema/exit differs");
  check(fields(completion.sources, ["ownerSha256", "applicationSha256", "undoSha256"]) &&
    [completion.sources.ownerSha256, completion.sources.applicationSha256].every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) &&
    ([TASK_APPLICATION_NATIVE_UNDO_SCHEMA,TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA].includes(completion.nativeSchema as any) ? typeof completion.sources.undoSha256 === "string" && /^[a-f0-9]{64}$/.test(completion.sources.undoSha256) :
      completion.sources.undoSha256 === null), "native completion source fields/domain differs");
  const { schema: _schema, finishedFrameSha256, stdoutSha256, stdoutBytes, parent, childPid, exitCode: _exitCode, ...observed } = completion;
  check(same(observed, expected), "native completion packet, source or terminal result differs");
  check(fields(parent, ["pid", "startToken"]) && Number.isSafeInteger(parent.pid) && parent.pid > 0 &&
    typeof parent.startToken === "string" && /^[1-9][0-9]{0,29}$/.test(parent.startToken) &&
    Number.isSafeInteger(childPid) && childPid > 0 && childPid !== parent.pid &&
    Number.isSafeInteger(stdoutBytes) && stdoutBytes > 0 && stdoutBytes <= 2_000_000 && /^[a-f0-9]{64}$/.test(stdoutSha256),
    "native completion process/output provenance differs");
  check(finishedFrameSha256 === hash(JSON.stringify({ schema: expected.nativeSchema, phase: "finished",
    operationId: expected.operationId, journalRef: expected.journalRef })), "native completion finish frame differs");
}
export async function requireApplicationNativeCompletion(proofs: TaskApplicationReadProofs, scope: ApplicationNativeCompletionScope,
  expected: NativeCompletionExpectation, publicationId: string, evidenceRef?: string,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
  const finished = scope.kind === "application" ? await proofs.readTaskApplicationReceiptById(publicationId) :
    await proofs.readTaskApplicationUndoReceiptById(publicationId);
  check(finished && (evidenceRef === undefined || finished.evidenceRef === evidenceRef) && finished.receipt.action === "native-finish" &&
    finished.receipt.runId === scope.runId && finished.receipt.operationId === scope.operationId && finished.receipt.configSha256 === scope.configSha256 &&
    finished.receipt.bindingHash === scope.bindingHash && finished.receipt.data.resultRef === scope.resultRef,
    "signed native completion unavailable or different");
  const path = join(scope.root, "native-completion.json"), bytes = await io.readFile(path, 24_000);
  check(finished.receipt.data.completionRef === path + "#sha256=" + hash(bytes), "native completion artifact changed or different");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  check(Buffer.from(text).equals(bytes), "native completion encoding differs");
  const completion = JSON.parse(text);
  // This signed artifact is the historical source authority for application.
  // The live publisher checked the current fixed tuple before signing it.
  // Undo additionally has a source tuple pinned in its earlier signed plan.
  validateApplicationNativeCompletion(completion, scope.kind === "application" && expected.nativeSchema === TASK_APPLICATION_NATIVE_EVIDENCE_SCHEMA ? { ...expected, sources: completion.sources } : expected);
  return { ...finished, completion: completion as TaskApplicationNativeCompletion };
}
