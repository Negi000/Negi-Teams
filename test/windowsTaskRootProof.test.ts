import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {test} from "node:test";
import {assertWindowsRootLaunchExpectation,assertWindowsTaskRootLaunchExpectation,decodeWindowsRootLaunchProof,decodeWindowsTaskRootLaunchProof,type WindowsTaskRootLaunchBinding} from "../src/server/master/windowsRootAttestation.ts";
import {WindowsProcessTree} from "../src/server/master/windowsProcessTree.ts";
const hash=(s:string)=>s.repeat(64),pair=generateKeyPairSync("rsa",{modulusLength:2048});
const publicKey=pair.publicKey.export({format:"der",type:"spki"}).toString("base64");
function fixture(){
  const credentialPin={mode:"file-auth-readonly-v1" as const,home:"C:\\source\\home",ancestors:[{path:"C:\\source\\home",fileId:"00000001:0000000000000010"},{path:"C:\\source",fileId:"00000001:0000000000000011"},{path:"C:\\",fileId:"00000001:0000000000000012"}],auth:{path:"C:\\source\\home\\auth.json",fileId:"00000001:0000000000000013",sha256:hash("a"),sizeBytes:32}};
  const taskPaths={mode:"split-task-paths-v1" as const,cwd:{path:"C:\\checkout",fileId:"00000001:0000000000000020"},checkout:{path:"C:\\project",fileId:"00000001:0000000000000023"},output:{path:"C:\\source\\runs\\run-fixture\\out",fileId:"00000001:0000000000000021"},evidence:{path:"C:\\owner\\processes",fileId:"00000001:0000000000000022"}};
  const identity={schema:"negi-windows-job/2" as const,id:"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",rootPid:1001,supervisorPid:1002,helperSha256:hash("b"),publicKey};
  const expected={imageSha256:hash("c"),abi:"synthetic-task-1",descriptor:"synthetic-task-only",credentialPin,taskPaths};
  const binding:WindowsTaskRootLaunchBinding={identity,nonce:hash("d"),supervisorSourceSha256:hash("e"),parentPid:1000,envSha256:hash("f"),executable:"C:\\provider\\worker.exe",args:["--fixture"],cwd:taskPaths.cwd.path,trustedRoot:taskPaths.evidence.path,expected};
  const proof={...identity,schema:"negi-windows-root-launch/4",supervisorSourceSha256:binding.supervisorSourceSha256,parentPid:1000,parentStartToken:"1004",supervisorStartToken:"1005",supervisorImageFileId:"00000001:0000000000000006",nonce:binding.nonce,probeNonce:null,startToken:"1003",imagePath:binding.executable,imageFileId:"00000001:0000000000000007",imageSha256:expected.imageSha256,imageSizeBytes:4096,args:binding.args,cwd:binding.cwd,abi:expected.abi,descriptor:expected.descriptor,envPolicy:"credential-task-direct-sanitized-v1",envSha256:binding.envSha256,credentialPin,taskPaths,jobAssigned:true,resumed:true,at:"2026-10-16T00:00:00.000Z"};
  return {binding,proof};
}
function envelope(value:object){const bytes=Buffer.from(JSON.stringify(value));return {schema:(value as {schema:string}).schema,proof:bytes.toString("base64"),signature:sign("RSA-SHA256",bytes,pair.privateKey).toString("base64")};}
test("Task /4 has a separate exact expectation and signed split-root proof",()=>{
  const f=fixture();assertWindowsTaskRootLaunchExpectation(f.binding.expected);assert.throws(()=>assertWindowsRootLaunchExpectation(f.binding.expected));
  const decoded=decodeWindowsTaskRootLaunchProof(envelope(f.proof),f.binding);assert.deepEqual(decoded,f.proof);
  assert.equal(decodeWindowsRootLaunchProof(envelope(f.proof),f.binding),null);
  const copied=structuredClone(decoded);assert.equal(typeof (copied as unknown as {renew?:unknown}).renew,"undefined");
});
test("re-signed root, identity and policy substitutions cannot cross the Task binding",()=>{
  const f=fixture();
  for(const field of ["cwd","checkout","output","evidence"] as const)for(const key of ["path","fileId"] as const){const p=structuredClone(f.proof);p.taskPaths[field][key]=key==="path"?"C:\\other-root":"00000001:0000000000000099";assert.equal(decodeWindowsTaskRootLaunchProof(envelope(p),f.binding),null,field+"."+key);}
  for(const mutate of [(p:typeof f.proof)=>{p.envPolicy="credential-direct-sanitized-v1";},(p:typeof f.proof)=>{p.schema="negi-windows-root-launch/3";},(p:typeof f.proof)=>{p.credentialPin.auth.sha256=hash("9");},(p:typeof f.proof)=>{p.nonce=hash("9");}]){const p=structuredClone(f.proof);mutate(p);assert.equal(decodeWindowsTaskRootLaunchProof(envelope(p),f.binding),null);}
  assert.equal(decodeWindowsTaskRootLaunchProof(envelope(f.proof),{...f.binding,cwd:"C:\\other-checkout"}),null);
  assert.equal(decodeWindowsTaskRootLaunchProof(envelope(f.proof),{...f.binding,trustedRoot:"C:\\other-owner"}),null);
});
test("Task proof rejects old wire, extra fields and invalid signatures",()=>{
  const f=fixture(),p=structuredClone(f.proof) as unknown as Record<string,unknown>;
  p.schema="negi-windows-root-launch/3";p.envPolicy="credential-direct-sanitized-v1";delete p.taskPaths;
  const {taskPaths:_,...legacyExpected}=f.binding.expected;
  assert(decodeWindowsRootLaunchProof(envelope(p),{...f.binding,expected:legacyExpected}));
  assert.equal(decodeWindowsTaskRootLaunchProof(envelope(p),f.binding),null);
  assert.equal(decodeWindowsTaskRootLaunchProof(envelope({...f.proof,executionEnabled:true}),f.binding),null);
  const raw=envelope(f.proof),signature=Buffer.from(raw.signature,"base64");signature[0]=signature[0]!^1;
  assert.equal(decodeWindowsTaskRootLaunchProof({...raw,signature:signature.toString("base64")},f.binding),null);
});
test("explicit Task mode rejects missing or mixed expectations before launch",async()=>{
  const f=fixture(),options={executable:f.binding.executable,args:[],cwd:f.binding.cwd,env:{},trustedRoot:f.binding.trustedRoot};
  await assert.rejects(WindowsProcessTree.launch({...options,taskRootAttestation:undefined}),/Task root launch expectation invalid/);
  await assert.rejects(WindowsProcessTree.launch({...options,rootAttestation:f.binding.expected,taskRootAttestation:f.binding.expected}),/cannot be combined/);
});
test("short bootstrap and long checkout have independent path contracts",()=>{
  const f=fixture();(f.binding.expected.taskPaths.cwd as {path:string}).path="C:\\"+"p".repeat(120)+"\\"+"q".repeat(135);
  (f.binding.expected.taskPaths.checkout as {path:string}).path="C:\\project\\"+("r".repeat(120)+"\\").repeat(3)+"repo";
  assert.equal(f.binding.expected.taskPaths.cwd.path.length,259);assert(f.binding.expected.taskPaths.checkout.path.length>260);
  assertWindowsTaskRootLaunchExpectation(f.binding.expected);
  (f.binding.expected.taskPaths.cwd as {path:string}).path+="q";
  assert.throws(()=>assertWindowsTaskRootLaunchExpectation(f.binding.expected));
});
test("Task checkout uses the existing provider invocation 2048 character limit",()=>{
  const f=fixture();
  const prefix="C:\\project\\"+("r".repeat(120)+"\\").repeat(16);
  (f.binding.expected.taskPaths.checkout as {path:string}).path=prefix+"s".repeat(2048-prefix.length);
  assert.equal(f.binding.expected.taskPaths.checkout.path.length,2048);
  assertWindowsTaskRootLaunchExpectation(f.binding.expected);
  assert(decodeWindowsTaskRootLaunchProof(envelope(f.proof),f.binding));
  (f.binding.expected.taskPaths.checkout as {path:string}).path+="s";
  assert.throws(()=>assertWindowsTaskRootLaunchExpectation(f.binding.expected));
  assert.equal(decodeWindowsTaskRootLaunchProof(envelope(f.proof),f.binding),null);
});
