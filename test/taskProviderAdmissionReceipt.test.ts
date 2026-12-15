import test from "node:test";
import assert from "node:assert/strict";
import {createHash,createHmac,generateKeyPairSync,randomBytes,randomUUID} from "node:crypto";
import {mkdtemp,readFile,writeFile,readdir,rename} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {HumanReviewProofStore,decodeSignedTaskReceipt} from "../src/server/orchestration/humanReviewProof.ts";
import {type TaskProviderAdmissionEvidence,type TaskProviderAdmissionEvidenceContext} from "../src/server/orchestration/taskProviderAdmission.ts";
import {createTaskProviderAdmissionReceipt,encodeSignedTaskProviderAdmissionReceipt,decodeSignedTaskProviderAdmissionReceipt,
  taskProviderAdmissionReceiptReference,parseTaskProviderAdmissionReceipt,TASK_PROVIDER_ADMISSION_RECEIPT_SCHEMA} from "../src/server/orchestration/taskProviderAdmissionReceipt.ts";

const hash=(s:string|Buffer)=>createHash("sha256").update(s).digest("hex"),secret="synthetic-task-account-proof-host-secret-v21";
const publicKey=generateKeyPairSync("rsa",{modulusLength:2048}).publicKey.export({type:"spki",format:"der"}).toString("base64");
function fixture():TaskProviderAdmissionEvidence {
  return {schema:"negi-task-account-admission-evidence/1",task:{runId:"run-fixture",configSha256:hash("config"),bindingHash:hash("binding"),
    claimKey:"claim-fixture",attemptId:"attempt-fixture",intentId:"intent-fixture",requestSha256:hash("request")},
    selection:{sourceRef:"source-"+hash("source"),sourceVersion:1,accountRef:"account-"+hash("account"),referenceVersion:"protected-account-v1",authorityRef:"authority-"+hash("authority")},
    process:{tree:{schema:"negi-windows-job/2",id:"01234567-89ab-cdef-0123-456789abcdef",rootPid:4001,supervisorPid:4002,helperSha256:hash("helper"),publicKey},
      rootStartToken:"1",imageSha256:hash("image"),supervisorSourceSha256:hash("supervisor"),launchProofSha256:hash("launch"),envSha256:hash("env"),credentialPinSha256:hash("credential")},
    observedAccountRef:"account-"+hash("account"),at:"2026-10-16T00:00:00.000Z"};
}
function context(e:TaskProviderAdmissionEvidence):TaskProviderAdmissionEvidenceContext {return structuredClone({task:e.task,selection:e.selection,process:e.process});}
async function store(protectedMode=true){const root=await mkdtemp(join(tmpdir(),"negi-task-account-proof-"));return {root,proofs:await HumanReviewProofStore.open(root,24_000,protectedMode?{secret}:undefined)};}
const win={skip:process.platform!=="win32"};

test("new account receipt has its own authenticated canonical domain and full context",()=>{
  const e=fixture(),key=randomBytes(32),receipt=createTaskProviderAdmissionReceipt(e,randomUUID(),e.at),bytes=encodeSignedTaskProviderAdmissionReceipt(receipt,key);
  const ref=taskProviderAdmissionReceiptReference(receipt.id,bytes);
  assert.deepEqual(decodeSignedTaskProviderAdmissionReceipt(bytes,key,ref,context(e)),receipt);
  assert(Object.isFrozen(receipt)&&Object.isFrozen(receipt.evidence.process.tree));
  assert.equal(Object.hasOwn(receipt,"originalDispatchAccountVerified"),false);
  for(const section of ["task","selection","process"] as const)for(const name of Object.keys(e[section])){
    if(name==="referenceVersion"||name==="tree")continue;
    const other=context(e),row=other[section] as unknown as Record<string,unknown>,value=row[name];
    row[name]=typeof value==="number"?2:name==="rootStartToken"?"2":String(value).endsWith("-fixture")?"other-fixture":typeof value==="string"&&value.length===64?hash("other"):String(value).replace(/([a-f0-9])$/,"0");
    // The alternate context must differ even if the original last digit was 0.
    if(row[name]===value)row[name]=String(value).slice(0,-1)+"1";
    assert.throws(()=>decodeSignedTaskProviderAdmissionReceipt(bytes,key,ref,other),/invalid/,section+"."+name);
  }
  const tree=context(e);(tree.process.tree as {rootPid:number}).rootPid=5001;
  assert.throws(()=>decodeSignedTaskProviderAdmissionReceipt(bytes,key,ref,tree));
  const signed=JSON.parse(bytes.toString());signed.signature=createHmac("sha256",key).update("negi-task-execution-receipt/1\0").update(JSON.stringify(receipt)).digest("hex");
  const foreign=Buffer.from(JSON.stringify(signed)+"\n");
  assert.throws(()=>decodeSignedTaskProviderAdmissionReceipt(foreign,key,taskProviderAdmissionReceiptReference(receipt.id,foreign),context(e)));
  assert.throws(()=>decodeSignedTaskReceipt("execution",`task-execution:${receipt.id}#sha256=${hash(bytes)}`,bytes,key),/metadata invalid/);
});
test("signed account decoder rejects ambiguous encodings, copied IDs and malformed data without getter execution",()=>{
  const e=fixture(),key=randomBytes(32),receipt=createTaskProviderAdmissionReceipt(e,randomUUID(),e.at),bytes=encodeSignedTaskProviderAdmissionReceipt(receipt,key);
  const values=[Buffer.from(" "+bytes.toString()),Buffer.from(bytes.toString().trim()),Buffer.concat([Buffer.from([239,187,191]),bytes]),
    Buffer.from(bytes.toString().replace('"receipt":','"receipt":{},"receipt":')),Buffer.from(bytes.toString().replace('"schema":','"extra":true,"schema":')),
    Buffer.concat([bytes,Buffer.from([255])]),Buffer.alloc(24001)];
  for(const b of values)assert.throws(()=>decodeSignedTaskProviderAdmissionReceipt(b,key,`task-account-admission:${receipt.id}#sha256=${hash(b)}`,context(e)));
  assert.throws(()=>decodeSignedTaskProviderAdmissionReceipt(bytes,randomBytes(32),taskProviderAdmissionReceiptReference(receipt.id,bytes),context(e)));
  assert.throws(()=>decodeSignedTaskProviderAdmissionReceipt(bytes,key,taskProviderAdmissionReceiptReference(randomUUID(),bytes),context(e)));
  assert.throws(()=>parseTaskProviderAdmissionReceipt({...receipt,at:"2026-02-30T00:00:00.000Z"}));
  assert.throws(()=>encodeSignedTaskProviderAdmissionReceipt(receipt,Buffer.alloc(31)));
  let getters=0;const raw={...receipt};Object.defineProperty(raw,"evidence",{enumerable:true,get(){getters++;return e;}});
  assert.throws(()=>parseTaskProviderAdmissionReceipt(raw));assert.equal(getters,0);
  const c={...context(e)};Object.defineProperty(c,"task",{enumerable:true,get(){getters++;return e.task;}});
  assert.throws(()=>decodeSignedTaskProviderAdmissionReceipt(bytes,key,taskProviderAdmissionReceiptReference(receipt.id,bytes),c));assert.equal(getters,0);
});
test("account proof storage requires the protected host authority",async()=>{
  const {proofs,root}=await store(false),e=fixture(),before=await readdir(root),id=randomUUID();
  await assert.rejects(proofs.createTaskProviderAdmissionReceipt(e,context(e),id),/requires protected/);
  await assert.rejects(proofs.readTaskProviderAdmissionReceiptById(id,context(e)),/requires protected/);
  await assert.rejects(proofs.readTaskProviderAdmissionReceipt(`task-account-admission:${id}#sha256=${hash("x")}`,context(e)),/requires protected/);
  assert.deepEqual(await readdir(root),before);
});
test("protected native publication reads back, reopens and preserves exact retry bytes",win,async()=>{
  const {proofs,root}=await store(),e=fixture(),id=randomUUID(),c=context(e);
  const first=await proofs.createTaskProviderAdmissionReceipt(e,c,id),path=join(root,`task-account-admission-${id}.json`),bytes=await readFile(path);
  const restart=await HumanReviewProofStore.openExisting(root,24_000,{secret});
  assert.deepEqual(await restart.readTaskProviderAdmissionReceipt(first.evidenceRef,c),first.receipt);
  assert.deepEqual(await restart.readTaskProviderAdmissionReceiptById(id,c),first);
  const retry=await proofs.createTaskProviderAdmissionReceipt(e,c,id);assert.deepEqual(retry,first);assert.deepEqual(await readFile(path),bytes);
  const changed={...e,at:"2026-10-16T00:00:01.000Z"};await assert.rejects(restart.createTaskProviderAdmissionReceipt(changed,c,id),/different evidence/);
  assert.deepEqual(await readFile(path),bytes);assert.equal(await proofs.readTaskExecutionReceiptById(id),null);
  const wrong=await HumanReviewProofStore.openExisting(root,24_000,{secret:secret+"-foreign"});
  await assert.rejects(wrong.readTaskProviderAdmissionReceipt(first.evidenceRef,c),/invalid/);
});
test("concurrent reserved publications resolve to one committed receipt",win,async()=>{
  const {proofs,root}=await store(),other=await HumanReviewProofStore.openExisting(root,24_000,{secret}),e=fixture(),id=randomUUID();
  const [a,b]=await Promise.all([proofs.createTaskProviderAdmissionReceipt(e,context(e),id),other.createTaskProviderAdmissionReceipt(e,context(e),id)]);
  assert.deepEqual(a,b);assert.equal((await readdir(root)).filter(name=>name===`task-account-admission-${id}.json`).length,1);
});
test("publication captures all evidence and expected context before asynchronous guard acquisition",win,async()=>{
  const {proofs}=await store(),e=fixture(),c=context(e),id=randomUUID(),original=structuredClone(e);
  const pending=proofs.createTaskProviderAdmissionReceipt(e,c,id);
  (e.task as {attemptId:string}).attemptId="mutated-attempt";(c.selection as {sourceVersion:number}).sourceVersion=2;
  const saved=await pending;assert.deepEqual(saved.receipt.evidence,original);
  const readContext=context(original),read=proofs.readTaskProviderAdmissionReceipt(saved.evidenceRef,readContext);
  (readContext.task as {claimKey:string}).claimKey="mutated-claim";assert.deepEqual(await read,saved.receipt);
});
test("pending bytes and raw disk-key forgeries never become authenticated committed records",win,async()=>{
  const {proofs,root}=await store(),e=fixture(),id=randomUUID(),key=await readFile(join(root,"server-signing-key"));
  const receipt=createTaskProviderAdmissionReceipt(e,id,e.at),forged=encodeSignedTaskProviderAdmissionReceipt(receipt,key);
  const committed=join(root,`task-account-admission-${id}.json`),pending=committed+".pending-"+randomUUID();await writeFile(pending,forged,{flag:"wx"});
  assert.equal(await proofs.readTaskProviderAdmissionReceiptById(id,context(e)),null);
  await writeFile(committed,forged,{flag:"wx"});await assert.rejects(proofs.readTaskProviderAdmissionReceiptById(id,context(e)),/invalid/);
  await assert.rejects(proofs.createTaskProviderAdmissionReceipt(e,context(e),id),/invalid/);
  assert.deepEqual(await readFile(committed),forged);assert.deepEqual(await readFile(pending),forged);
});
test("receipt/reference/context corruption and signing-key replacement fail closed",win,async()=>{
  const {proofs,root}=await store(),e=fixture(),saved=await proofs.createTaskProviderAdmissionReceipt(e,context(e),randomUUID());
  const other=context(e);(other.task as {requestSha256:string}).requestSha256=hash("other-request");
  await assert.rejects(proofs.readTaskProviderAdmissionReceipt(saved.evidenceRef,other));
  await assert.rejects(proofs.readTaskProviderAdmissionReceipt(saved.evidenceRef.replace(/.$/,"z"),context(e)));
  const path=join(root,`task-account-admission-${saved.receipt.id}.json`),bytes=await readFile(path),damaged=JSON.parse(bytes.toString());damaged.receipt.evidence.process.imageSha256=hash("other-image");
  await writeFile(path,JSON.stringify(damaged)+"\n");await assert.rejects(proofs.readTaskProviderAdmissionReceiptById(saved.receipt.id,context(e)));
  const keyPath=join(root,"server-signing-key"),originalKey=await readFile(keyPath);await rename(keyPath,keyPath+"-original");await writeFile(keyPath,originalKey,{flag:"wx"});
  await assert.rejects(proofs.readTaskProviderAdmissionReceiptById(randomUUID(),context(e)),/identity invalid|key changed/);
});
