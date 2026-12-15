import {liveTaskApplicationReadIO,type TaskApplicationReadIO,type TaskApplicationReadProofs} from "./taskApplicationReadIO.ts";
// Signed pre-mutation checkpoint. No process is inferred dead and no native
// protection is removed here; the future recovery helper needs this authority.
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import { readVersionedReviewFile } from "./versionedTaskReview.ts";
import { TASK_APPLICATION_NATIVE_CHECKPOINT_SCHEMA, TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA,
  TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256, TASK_APPLICATION_NATIVE_HELPER_SHA256, TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256,
  type TaskApplicationNativeCheckpoint, type TaskApplicationNativeCompletion, type TaskApplicationNativeInput, type TaskApplicationNativeUndoData } from "./taskApplicationNative.ts";

export interface NativeReadyScope { kind: "application" | "undo"; root: string; runId: string; operationId: string; configSha256: string; bindingHash: string; }
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const fields = (v: any, names: string[]) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).sort().join() === names.sort().join();
const sha = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const decimal = (v: unknown) => typeof v === "string" && /^(?:0|[1-9][0-9]{0,20})$/.test(v);
const token = (v: unknown) => typeof v === "string" && /^[1-9][0-9]{0,29}$/.test(v);
const asciiJson = (v: unknown) => JSON.stringify(v).replace(/[^\x00-\x7f]/g, c => "\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"));
function check(v: unknown, why: string): asserts v { if (!v) throw Error("Native ready checkpoint: "+why); }

export function validateNativeReadyCheckpoint(value: unknown, input: TaskApplicationNativeInput, objectStateRef: string,
  undo?: TaskApplicationNativeUndoData): TaskApplicationNativeCheckpoint {
  const cp = value as TaskApplicationNativeCheckpoint, nativeSchema = undo ? TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA : TASK_APPLICATION_NATIVE_CHECKPOINT_SCHEMA;
  check(fields(cp, ["schema","operationId","nativeSchema","packetSha256","sources","readyFrame"]) &&
    cp.schema === "negi-task-application-native-checkpoint/1" && cp.operationId === input.operationId && cp.nativeSchema === nativeSchema &&
    cp.packetSha256 === hash(JSON.stringify({schema:nativeSchema,...input,...(undo??{})})), "packet identity differs");
  check(fields(cp.sources,["ownerSha256","applicationSha256","undoSha256"]) && sha(cp.sources.ownerSha256) && sha(cp.sources.applicationSha256) &&
    (undo ? sha(cp.sources.undoSha256) : cp.sources.undoSha256 === null), "source tuple differs");
  check(typeof cp.readyFrame === "string" && Buffer.byteLength(cp.readyFrame) <= 1_000_000 && cp.readyFrame.endsWith("\n") &&
    cp.readyFrame.indexOf("\n") === cp.readyFrame.length-1, "ready frame encoding differs");
  const ready = JSON.parse(cp.readyFrame);
  check(objectStateRef.startsWith(join(input.stateRoot,"object-before.json")+"#sha256=") && sha(objectStateRef.slice(objectStateRef.lastIndexOf("#sha256=")+8)),"before object reference differs");
  check(fields(ready,["schema","phase","operationId","journalRef","lease","objectStateRef","helper"]) && ready.schema === nativeSchema &&
    ready.phase === "ready" && ready.operationId === input.operationId && ready.objectStateRef === objectStateRef, "ready identity differs");
  check(fields(ready.helper,["pid","startToken"]) && Number.isSafeInteger(ready.helper.pid) && ready.helper.pid > 0 && token(ready.helper.startToken), "helper identity differs");
  const lease = ready.lease;
  check(fields(lease,["schema","pid","startToken","operationId","pins"]) && lease.schema === "negi-task-application-native-lease/1" &&
    Number.isSafeInteger(lease.pid) && lease.pid > 0 && lease.pid !== ready.helper.pid && token(lease.startToken) && lease.operationId === input.operationId &&
    Array.isArray(lease.pins) && lease.pins.length > 0 && lease.pins.length <= 400, "parent lease differs");
  const handles = new Set<string>();
  for (const pin of lease.pins) {
    check(fields(pin,["path","kind","handle","identity","sha256"]) && typeof pin.path === "string" && isAbsolute(pin.path) && resolve(pin.path) === pin.path &&
      typeof pin.kind === "string" && pin.kind.length > 0 && pin.kind.length <= 32 && fields(pin.identity,["dev","ino"]) &&
      decimal(pin.identity.dev) && decimal(pin.identity.ino) && (pin.sha256 === null || sha(pin.sha256)) &&
      (pin.handle === null || typeof pin.handle === "string" && /^[1-9][0-9]{0,19}$/.test(pin.handle)), "lease pin differs");
    if (pin.handle !== null) { check(!handles.has(pin.handle),"duplicate transferred handle"); handles.add(pin.handle); }
  }
  const guard = asciiJson({schema:"negi-task-application-native-guard/1",operationId:input.operationId,repository:input.repository,bundleSha256:cp.packetSha256,state:"held"})+"\n";
  const lock = asciiJson({schema:nativeSchema,operationId:input.operationId,packetSha256:cp.packetSha256})+"\n";
  const journal = asciiJson({schema:"negi-task-application-native-journal/1",phase:"acquired",operationId:input.operationId,files:input.files.length})+"\n"+
    (undo ? asciiJson({schema:"negi-task-application-native-journal/1",phase:"undo-bound",operationId:input.operationId,packetSha256:cp.packetSha256})+"\n" : "");
  for (const [kind,path,bytes] of [["guard",join(input.stateRoot,"application.guard.json"),guard],
    ["lock",join(input.commonDirectory,"negi-task-application.lock"),lock],["journal",join(input.stateRoot,"application.journal.jsonl"),journal]]) {
    const pins = lease.pins.filter((p: any) => p.kind === kind);
    check(pins.length === 1 && pins[0].path === path && pins[0].handle !== null && pins[0].sha256 === hash(bytes), "exact "+kind+" checkpoint differs");
  }
  check(ready.journalRef === join(input.stateRoot,"application.journal.jsonl")+"#sha256="+hash(journal), "ready journal prefix differs");
  return structuredClone(cp);
}

export async function saveNativeReadyCheckpoint(proofs: HumanReviewProofStore, scope: NativeReadyScope, checkpoint: TaskApplicationNativeCheckpoint,
  publicationId: string, input: TaskApplicationNativeInput, objectStateRef: string, undo?: TaskApplicationNativeUndoData) {
  const cp = validateNativeReadyCheckpoint(checkpoint,input,objectStateRef,undo);
  check(scope.root === input.stateRoot && scope.operationId === input.operationId && scope.kind === (undo ? "undo" : "application"),"save scope differs");
  check(same(cp.sources,{ownerSha256:TASK_APPLICATION_NATIVE_OWNER_HELPER_SHA256,applicationSha256:TASK_APPLICATION_NATIVE_HELPER_SHA256,
    undoSha256:undo ? TASK_APPLICATION_NATIVE_UNDO_HELPER_SHA256 : null}),"live helper tuple differs");
  const ready = JSON.parse(cp.readyFrame);
  check(ready.lease.pid === process.pid,"live parent differs");
  for (const kind of ["guard","lock","journal"]) {
    const pin = ready.lease.pins.find((p: any) => p.kind === kind);
    const bytes = await readVersionedReviewFile(pin.path,1_000_000);
    check(hash(bytes) === pin.sha256,"live checkpoint bytes differ");
  }
  const path = join(scope.root,"native-ready.json"), bytes = Buffer.from(JSON.stringify(cp)+"\n"), handle = await open(path,"wx",0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  check((await readVersionedReviewFile(path,2_000_000)).equals(bytes),"checkpoint readback differs");
  const inputReceipt = {runId:scope.runId,operationId:scope.operationId,configSha256:scope.configSha256,bindingHash:scope.bindingHash,
    action:"native-ready" as const,data:{checkpointRef:path+"#sha256="+hash(bytes)}};
  const signed = scope.kind === "application" ? await proofs.createTaskApplicationReceipt(inputReceipt,publicationId) :
    await proofs.createTaskApplicationUndoReceipt(inputReceipt,publicationId);
  await readNativeReadyCheckpoint(proofs,scope,signed.evidenceRef,publicationId,input,objectStateRef,undo);
  return signed;
}
export async function readNativeReadyCheckpoint(proofs: TaskApplicationReadProofs, scope: NativeReadyScope, evidenceRef: string,
  publicationId: string, input: TaskApplicationNativeInput, objectStateRef: string, undo?: TaskApplicationNativeUndoData,io:TaskApplicationReadIO=liveTaskApplicationReadIO) {
  const signed = scope.kind === "application" ? await proofs.readTaskApplicationReceiptById(publicationId) : await proofs.readTaskApplicationUndoReceiptById(publicationId);
  check(signed && signed.evidenceRef === evidenceRef && signed.receipt.action === "native-ready" && signed.receipt.runId === scope.runId &&
    signed.receipt.operationId === scope.operationId && signed.receipt.configSha256 === scope.configSha256 && signed.receipt.bindingHash === scope.bindingHash,"signed ready scope differs");
  const path = join(scope.root,"native-ready.json"), bytes = await io.readFile(path,2_000_000);
  check(signed.receipt.data.checkpointRef === path+"#sha256="+hash(bytes),"signed checkpoint artifact differs");
  return validateNativeReadyCheckpoint(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)),input,objectStateRef,undo);
}
export function validateNativeIntentBinding(journal: Buffer, cp: TaskApplicationNativeCheckpoint, nativeReadyRef: string, intentRef: string) {
  const ready = JSON.parse(cp.readyFrame), text = new TextDecoder("utf-8",{fatal:true}).decode(journal), rows = text.trimEnd().split("\n");
  const index = cp.nativeSchema === TASK_APPLICATION_NATIVE_UNDO_CHECKPOINT_SCHEMA ? 2 : 1;
  check(rows.length > index && ready.journalRef.endsWith("#sha256="+hash(rows.slice(0,index).join("\n")+"\n")),"signed ready journal prefix changed");
  const bound = JSON.parse(rows[index]);
  check(fields(bound,["schema","phase","operationId","nativeReadyRef","intentRef","readyFrameSha256"]) && bound.schema === "negi-task-application-native-journal/1" &&
    bound.phase === "intent-bound" && bound.operationId === cp.operationId && bound.nativeReadyRef === nativeReadyRef && bound.intentRef === intentRef &&
    bound.readyFrameSha256 === hash(cp.readyFrame),"signed intent journal binding differs");
  return Buffer.from(rows.filter((_,i)=>i!==index).join("\n")+"\n");
}
export function assertCompletionReadyLink(cp: TaskApplicationNativeCheckpoint, completion: TaskApplicationNativeCompletion) {
  const ready=JSON.parse(cp.readyFrame);
  check(completion.nativeSchema===cp.nativeSchema && completion.packetSha256===cp.packetSha256 && same(completion.sources,cp.sources) &&
    completion.parent.pid===ready.lease.pid && completion.parent.startToken===ready.lease.startToken && completion.childPid===ready.helper.pid,
    "completion process/source differs from ready");
}
