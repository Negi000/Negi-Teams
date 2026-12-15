import {createHash,createHmac,timingSafeEqual} from "node:crypto";
import {assertTaskProviderAdmissionEvidenceContext,parseTaskProviderAdmissionEvidence,
  parseTaskProviderAdmissionEvidenceContext,type TaskProviderAdmissionEvidence,
  type TaskProviderAdmissionEvidenceContext} from "./taskProviderAdmission.ts";

/** Authenticated issuer records only. Neither decoding nor possession of a
 * receipt creates a live process/source capability or authorizes dispatch. */
export const TASK_PROVIDER_ADMISSION_RECEIPT_SCHEMA="negi-task-account-admission-receipt/1" as const;
export const TASK_PROVIDER_ADMISSION_RECEIPT_LIMIT=24_000;
const domain=TASK_PROVIDER_ADMISSION_RECEIPT_SCHEMA+"\0";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export interface TaskProviderAdmissionReceipt {
  readonly schema:typeof TASK_PROVIDER_ADMISSION_RECEIPT_SCHEMA;
  readonly id:string;readonly at:string;readonly source:"server-task-account-admission";
  readonly evidence:TaskProviderAdmissionEvidence;
}
function fail():never {throw Error("Task account admission receipt invalid");}
function record(value:unknown,fields:readonly string[]):Record<string,unknown> {
  if(value===null||typeof value!=="object"||Array.isArray(value))return fail();
  const proto=Object.getPrototypeOf(value),keys=Reflect.ownKeys(value);
  if((proto!==Object.prototype&&proto!==null)||keys.length!==fields.length||keys.some(k=>typeof k!=="string"||!fields.includes(k)))return fail();
  const result=Object.create(null) as Record<string,unknown>;
  for(const key of keys){if(typeof key!=="string")return fail();const d=Object.getOwnPropertyDescriptor(value,key);if(!d||!d.enumerable||!("value" in d))return fail();result[key]=d.value;}
  return result;
}
export function isTaskProviderAdmissionPublicationId(value:unknown):value is string {return typeof value==="string"&&uuid.test(value);}
function time(value:unknown):string {
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)||new Date(value).toISOString()!==value)return fail();
  return value;
}
export function parseTaskProviderAdmissionReceipt(value:unknown):TaskProviderAdmissionReceipt {
  try {
    const row=record(value,["schema","id","at","source","evidence"]);
    if(row.schema!==TASK_PROVIDER_ADMISSION_RECEIPT_SCHEMA||row.source!=="server-task-account-admission"||!isTaskProviderAdmissionPublicationId(row.id))return fail();
    return Object.freeze({schema:TASK_PROVIDER_ADMISSION_RECEIPT_SCHEMA,id:row.id,at:time(row.at),source:"server-task-account-admission" as const,
      evidence:parseTaskProviderAdmissionEvidence(row.evidence)});
  }catch{return fail();}
}
export function createTaskProviderAdmissionReceipt(evidence:unknown,id:string,at:string):TaskProviderAdmissionReceipt {
  return parseTaskProviderAdmissionReceipt({schema:TASK_PROVIDER_ADMISSION_RECEIPT_SCHEMA,id,at,source:"server-task-account-admission",evidence});
}
function key(value:Buffer):void {if(!Buffer.isBuffer(value)||value.length!==32)fail();}
function signature(receipt:TaskProviderAdmissionReceipt,secret:Buffer):Buffer {
  return createHmac("sha256",secret).update(domain).update(JSON.stringify(receipt)).digest();
}
export function encodeSignedTaskProviderAdmissionReceipt(value:unknown,secret:Buffer):Buffer {
  key(secret);const receipt=parseTaskProviderAdmissionReceipt(value);
  const bytes=Buffer.from(JSON.stringify({receipt,signature:signature(receipt,secret).toString("hex")})+"\n");
  if(bytes.length>TASK_PROVIDER_ADMISSION_RECEIPT_LIMIT)return fail();return bytes;
}
export function taskProviderAdmissionReceiptReference(id:string,bytes:Buffer):string {
  if(!isTaskProviderAdmissionPublicationId(id)||!Buffer.isBuffer(bytes)||bytes.length>TASK_PROVIDER_ADMISSION_RECEIPT_LIMIT)return fail();
  return `task-account-admission:${id}#sha256=${createHash("sha256").update(bytes).digest("hex")}`;
}
export function parseTaskProviderAdmissionReceiptReference(value:unknown):Readonly<{id:string;sha256:string}> {
  if(typeof value!=="string"||value.length>160)return fail();
  const match=/^task-account-admission:([a-f0-9-]{36})#sha256=([a-f0-9]{64})$/.exec(value);
  if(!match||!isTaskProviderAdmissionPublicationId(match[1]))return fail();return Object.freeze({id:match[1],sha256:match[2]!});
}
export function decodeSignedTaskProviderAdmissionReceipt(bytes:Buffer,secret:Buffer,reference:string,expected:TaskProviderAdmissionEvidenceContext):TaskProviderAdmissionReceipt {
  try {
    const context=parseTaskProviderAdmissionEvidenceContext(expected),ref=parseTaskProviderAdmissionReceiptReference(reference);key(secret);
    if(!Buffer.isBuffer(bytes)||bytes.length>TASK_PROVIDER_ADMISSION_RECEIPT_LIMIT||createHash("sha256").update(bytes).digest("hex")!==ref.sha256)return fail();
    const text=bytes.toString("utf8");if(!Buffer.from(text,"utf8").equals(bytes))return fail();
    const envelope=record(JSON.parse(text),["receipt","signature"]),receipt=parseTaskProviderAdmissionReceipt(envelope.receipt);
    if(receipt.id!==ref.id||typeof envelope.signature!=="string"||!/^[a-f0-9]{64}$/.test(envelope.signature)||
      !timingSafeEqual(signature(receipt,secret),Buffer.from(envelope.signature,"hex"))||!encodeSignedTaskProviderAdmissionReceipt(receipt,secret).equals(bytes))return fail();
    assertTaskProviderAdmissionEvidenceContext(receipt.evidence,context);return receipt;
  }catch{return fail();}
}
