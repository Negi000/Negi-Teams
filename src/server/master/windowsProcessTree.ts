// Windows 10+ local Job Object supervisor. Unsupported/failed containment never
// falls back to an ordinary spawn. These receipts prove job membership, not an OS sandbox.
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, timingSafeEqual, verify as verifySignature } from "node:crypto";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, open, readFile, realpath, lstat } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { join, isAbsolute, resolve, delimiter, extname, normalize, basename, dirname } from "node:path";
import { promisify } from "node:util";
import { windowsJobSource } from "./windowsJobSource.ts";
import { getWindowsTaskJobSource } from "./windowsTaskJobSource.ts";
import { prepareWindowsTaskSupervisorWorkspace } from "./windowsTaskSupervisor.ts";
import { captureWindowsTaskPathsBinding, assertWindowsTaskPathsBindingUnchanged } from "./windowsTaskPaths.ts";
import { assertWindowsAttestedArguments, assertWindowsRootLaunchExpectation, attestedSupervisorCommand,
  decodeWindowsRootLaunchProof, assertWindowsTaskRootLaunchExpectation, decodeWindowsTaskRootLaunchProof, windowsLaunchPathIdentity,
  type WindowsTaskRootLaunchExpectation, type WindowsRootLaunchExpectation, type WindowsRootLaunchProof } from "./windowsRootAttestation.ts";
import type { Readable, Writable } from "node:stream";
import { isDeepStrictEqual } from "node:util";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";

const exec=promisify(execFile),hash=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");
const uuidPattern=/^[0-9a-f-]{36}$/;
const sha256Pattern=/^[0-9a-f]{64}$/;
const startTokenPattern=/^[1-9][0-9]{0,19}$/;
const evidenceSchema="negi-windows-job-exit/1";
const evidenceLimit=64*1024;

export interface LegacyProcessTreeIdentity { schema:"negi-windows-job/1"; id:string; rootPid:number; supervisorPid:number; helperSha256:string }
export interface SignedProcessTreeIdentity extends Omit<LegacyProcessTreeIdentity,"schema"> { schema:"negi-windows-job/2"; publicKey:string }
export type ProcessTreeIdentity=LegacyProcessTreeIdentity|SignedProcessTreeIdentity;
export type LegacyProcessTreeReceipt=LegacyProcessTreeIdentity & { activeProcesses:0; rootCode:number; at:string };
export type SignedProcessTreeReceipt=SignedProcessTreeIdentity & { activeProcesses:0; rootCode:number; at:string };
export type ProcessTreeReceipt=LegacyProcessTreeReceipt|SignedProcessTreeReceipt;
export interface WindowsProcessIdentity { platform:"windows"; pid:number; startToken:string }
export interface WindowsProcessProbeIdentity { schema:"negi-windows-process-probe/1"|"negi-windows-process-probe/2"; relativePath:string; sha256:string }

export function isWindowsProcessProbeIdentity(value:unknown):value is WindowsProcessProbeIdentity{
  if(!objectKeys(value,3))return false;
  if(typeof value.relativePath!=="string"||!validSha(value.sha256))return false;
  return value.schema==="negi-windows-process-probe/1"?
    /^job-supervisor-[A-Za-z0-9_-]{6,32}\/Supervisor\.exe$/.test(value.relativePath):
    value.schema==="negi-windows-process-probe/2"&&/^job-[A-Za-z0-9]{6}\/Supervisor\.exe$/.test(value.relativePath);
}

function objectKeys(value:unknown,expected:number):value is Record<string,unknown>{return Boolean(value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===expected)}
function validPid(value:unknown):value is number{return typeof value==="number"&&Number.isSafeInteger(value)&&value>0}
function validUuid(value:unknown):value is string{return typeof value==="string"&&uuidPattern.test(value)}
function validSha(value:unknown):value is string{return typeof value==="string"&&sha256Pattern.test(value)}
function validBase64(value:unknown):value is string{
  if(typeof value!=="string"||value.length===0||value.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))return false;
  try{return Buffer.from(value,"base64").toString("base64")===value}catch{return false}
}
function validPublicKey(value:unknown):value is string{
  if(!validBase64(value))return false;
  try{const key=createPublicKey({key:Buffer.from(value,"base64"),format:"der",type:"spki"});const details=key.asymmetricKeyDetails;return key.asymmetricKeyType==="rsa"&&(!details||details.modulusLength===2048)}catch{return false}
}
function validAt(value:unknown):value is string{return typeof value==="string"&&value.length>0&&Number.isFinite(Date.parse(value))}
function validRootCode(value:unknown):value is number{return typeof value==="number"&&Number.isSafeInteger(value)&&value>=0&&value<=0xffffffff}
function validStartToken(value:unknown):value is string{if(typeof value!=="string"||!startTokenPattern.test(value))return false;try{return BigInt(value)<0x1_0000_0000_0000_0000n}catch{return false}}

export function isProcessTreeIdentity(value:unknown):value is ProcessTreeIdentity{
  if(!value||typeof value!=="object"||Array.isArray(value))return false;
  const v=value as Record<string,unknown>;
  if(v.schema==="negi-windows-job/1")return objectKeys(value,5)&&validUuid(v.id)&&validPid(v.rootPid)&&validPid(v.supervisorPid)&&v.rootPid!==v.supervisorPid&&validSha(v.helperSha256);
  if(v.schema==="negi-windows-job/2")return objectKeys(value,6)&&validUuid(v.id)&&validPid(v.rootPid)&&validPid(v.supervisorPid)&&v.rootPid!==v.supervisorPid&&validSha(v.helperSha256)&&validPublicKey(v.publicKey);
  return false;
}

export function matchesProcessTreeReceipt(identity:ProcessTreeIdentity,value:unknown):value is ProcessTreeReceipt{
  if(!isProcessTreeIdentity(identity)||!value||typeof value!=="object"||Array.isArray(value))return false;
  const v=value as Record<string,unknown>;
  const expectedKeys=identity.schema==="negi-windows-job/2"?9:8;
  if(!objectKeys(value,expectedKeys)||v.schema!==identity.schema||v.id!==identity.id||v.rootPid!==identity.rootPid||v.supervisorPid!==identity.supervisorPid||v.helperSha256!==identity.helperSha256||v.activeProcesses!==0||!validRootCode(v.rootCode)||!validAt(v.at))return false;
  return identity.schema!=="negi-windows-job/2"||v.publicKey===identity.publicKey;
}

export interface ContainedProcessOptions {executable:string;args:string[];cwd:string;env:NodeJS.ProcessEnv;trustedRoot:string;rootAttestation?:WindowsRootLaunchExpectation;taskRootAttestation?:WindowsTaskRootLaunchExpectation;signal?:AbortSignal}
export async function resolveWindowsCommand(program:string,cwd:string,env:NodeJS.ProcessEnv):Promise<string>{
  const candidates=isAbsolute(program)||/[\\/]/.test(program)?[resolve(cwd,program)]:(env.PATH??env.Path??"").split(delimiter).filter(Boolean).map(dir=>join(dir,program));
  for(const path of candidates)for(const candidate of extname(path)?[path]:[path+".exe",path]){try{if((await lstat(candidate)).isFile())return await realpath(candidate)}catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e}}
  throw Error("Configured Windows verification executable not found");
}

function samePath(left:string,right:string){const a=normalize(left).replace(/[\\/]$/g,"").toLowerCase(),b=normalize(right).replace(/[\\/]$/g,"").toLowerCase();return a===b}
type FileFingerprint={dev:bigint;ino:bigint;size:bigint;nlink:bigint;mtimeNs:bigint;ctimeNs:bigint};
type RootSnapshot={path:string;fingerprint:FileFingerprint};
function fingerprint(stat:{dev:bigint;ino:bigint;size:bigint;nlink:bigint;mtimeNs:bigint;ctimeNs:bigint}):FileFingerprint{return {dev:stat.dev,ino:stat.ino,size:stat.size,nlink:stat.nlink,mtimeNs:stat.mtimeNs,ctimeNs:stat.ctimeNs}}
function sameFingerprint(a:FileFingerprint,b:FileFingerprint){return a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.nlink===b.nlink&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs}
async function trustedRootSnapshot(directory:string,create=false):Promise<RootSnapshot>{
  if(process.platform!=="win32")throw Error("Windows Job Object containment is unavailable on this platform");
  if(!isAbsolute(directory))throw Error("Process containment requires an absolute trusted root");
  if(create)await mkdir(directory,{recursive:true});
  const before=await lstat(directory,{bigint:true});if(!before.isDirectory()||before.isSymbolicLink())throw Error("Process tree root cannot be a link");
  const root=await realpath(directory);if(!samePath(root,resolve(directory)))throw Error("Process tree root canonical path changed");
  const after=await lstat(directory,{bigint:true});if(!after.isDirectory()||after.isSymbolicLink()||!sameFingerprint(fingerprint(before),fingerprint(after)))throw Error("Process tree root changed");
  return {path:root,fingerprint:fingerprint(after)};
}
async function trustedRoot(directory:string,create=false){return (await trustedRootSnapshot(directory,create)).path}

type CompiledHelper={path:string;sha256:string;root:string};
const compiled=new Map<string,Promise<CompiledHelper>>();
function jobManifestResource(){
  // Preserve csc's default asInvoker policy. Supplying this fixed RT_MANIFEST
  // resource avoids its CSC<32 hex>.TMP beside the output, whose length alone
  // can exceed MAX_PATH in an otherwise valid correction/verification root.
  const manifest=Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0"><trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false" /></requestedPrivileges></security></trustInfo></assembly>');
  const header=(size:number,type:number,name:number)=>{const bytes=Buffer.alloc(32);bytes.writeUInt32LE(size,0);bytes.writeUInt32LE(32,4);bytes.writeUInt16LE(0xffff,8);bytes.writeUInt16LE(type,10);bytes.writeUInt16LE(0xffff,12);bytes.writeUInt16LE(name,14);return bytes};
  return Buffer.concat([header(0,0,0),header(manifest.length,24,1),manifest,Buffer.alloc((4-manifest.length%4)%4)]);
}
async function helper(directory:string):Promise<CompiledHelper>{
  const root=await trustedRoot(directory,true);let pending=compiled.get(root);
  // csc creates intermediate files beside its output. Keep this path compact
  // inside the same trusted root; nested correction owners otherwise exceed
  // the legacy compiler's path bound before any provider can be launched.
  if(!pending){pending=(async()=>{const output=await mkdtemp(join(root,"job-")),source=join(output,"Supervisor.cs"),path=join(output,"Supervisor.exe"),resource=join(output,"Supervisor.res");for(const [target,bytes] of [[source,Buffer.from(windowsJobSource)],[resource,jobManifestResource()]] as const){const f=await open(target,"wx",0o600);try{await f.writeFile(bytes);await f.sync()}finally{await f.close()}};const compiler=join(process.env.WINDIR??"C:/Windows","Microsoft.NET/Framework64/v4.0.30319/csc.exe");try{await exec(compiler,["/nologo","/target:exe","/platform:x64","/reference:System.Web.Extensions.dll","/win32res:"+resource,"/out:"+path,source],{windowsHide:true,timeout:30_000,maxBuffer:1_000_000,env:withoutControlPlaneEnv()})}catch(e){const detail=e as {stderr?:string;stdout?:string};throw Error(`Job supervisor compile failed${detail.stderr?`: ${detail.stderr.trim()}`:""}${detail.stdout?`: ${detail.stdout.trim()}`:""}`)}const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink())throw Error("Job supervisor output invalid");return {path,sha256:hash(await readFile(path)),root}})();compiled.set(root,pending)}
  const value=await pending;const s=await lstat(value.path);if(!s.isFile()||s.isSymbolicLink()||hash(await readFile(value.path))!==value.sha256)throw Error("Compiled Job supervisor changed");return value;
}

async function launchHelper(directory: string, cwd: string): Promise<CompiledHelper> {
  const root = await trustedRoot(directory, true);
  // mkdtemp and the legacy C# compiler still have short path requirements.
  // Keep the signed Job exit in the original evidence root.
  if (root.length <= 220) return helper(root);
  const workspace = await prepareWindowsTaskSupervisorWorkspace([root, cwd]);
  const binary = await helper(workspace.path);
  await workspace.assertUnchanged();
  return { ...binary, root };
}

/** Prepare the fixed helper without launching the command or reserving an exit receipt. */
export async function prepareWindowsProcessTreeSupervisor(directory: string, cwd: string): Promise<void> {
  await launchHelper(directory, cwd);
}

export function processTreeExitEvidenceLeaf(identityOrId:ProcessTreeIdentity|string){const id=typeof identityOrId==="string"?identityOrId:identityOrId.id;if(!validUuid(id))throw Error("Process tree identity invalid");return `job-exit-${id}.json`}
export function processTreeExitEvidencePath(trustedRootPath:string,identity:ProcessTreeIdentity){if(!isProcessTreeIdentity(identity)||identity.schema!=="negi-windows-job/2"||!isAbsolute(trustedRootPath))throw Error("Signed process tree identity required");return join(resolve(trustedRootPath),processTreeExitEvidenceLeaf(identity))}

async function reserveEvidence(root:string,id:string){for(const name of [processTreeExitEvidenceLeaf(id),`${processTreeExitEvidenceLeaf(id)}.pending`]){try{await lstat(join(root,name));throw Error("Exit evidence path already exists")}catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e}}}
function sameFile(a:FileFingerprint,b:FileFingerprint){return sameFingerprint(a,b)}
async function readEvidenceBytes(root:string,path:string):Promise<{bytes:Buffer;sourceSha256:string}|null>{
  const parentBefore=await trustedRootSnapshot(root),before=await lstat(path,{bigint:true});if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>BigInt(evidenceLimit))return null;const file=await open(path,"r");
  try{const opened=await file.stat({bigint:true});if(!opened.isFile()||opened.isSymbolicLink?.()||opened.nlink!==1n||opened.size>BigInt(evidenceLimit)||!sameFile(fingerprint(before),fingerprint(opened)))return null;const bytes=Buffer.alloc(Number(opened.size));const result=await file.read(bytes,0,bytes.length,0);if(result.bytesRead!==bytes.length)return null;const after=await file.stat({bigint:true}),visible=await lstat(path,{bigint:true}),parentAfter=await trustedRootSnapshot(root);if(!after.isFile()||after.nlink!==1n||!sameFile(fingerprint(opened),fingerprint(after))||!sameFile(fingerprint(before),fingerprint(visible))||!samePath(parentBefore.path,parentAfter.path)||!sameFingerprint(parentBefore.fingerprint,parentAfter.fingerprint))return null;const bytesSha256=hash(bytes),fileFingerprint=fingerprint(after),sourceSha256=hash(JSON.stringify({root:parentBefore.path,rootDev:parentBefore.fingerprint.dev.toString(),rootIno:parentBefore.fingerprint.ino.toString(),rootNlink:parentBefore.fingerprint.nlink.toString(),rootSize:parentBefore.fingerprint.size.toString(),rootMtimeNs:parentBefore.fingerprint.mtimeNs.toString(),rootCtimeNs:parentBefore.fingerprint.ctimeNs.toString(),leaf:path.slice(parentBefore.path.length+1),dev:fileFingerprint.dev.toString(),ino:fileFingerprint.ino.toString(),nlink:fileFingerprint.nlink.toString(),size:fileFingerprint.size.toString(),mtimeNs:fileFingerprint.mtimeNs.toString(),ctimeNs:fileFingerprint.ctimeNs.toString(),bytesSha256}));return {bytes,sourceSha256}}catch{return null}finally{await file.close()}
}
function decodeCanonicalBase64(value:string){if(!validBase64(value))return null;return Buffer.from(value,"base64")}

/** Pure signature boundary shared by pinned live and immutable archive readers.
 * This authenticates bytes only; it does not inspect a process or grant a lease. */
export function decodeProcessTreeExitEvidence(bytes:Buffer,identity:ProcessTreeIdentity):{receipt:ProcessTreeReceipt;sha256:string}|null {
  if(!Buffer.isBuffer(bytes)||bytes.length>evidenceLimit||!isProcessTreeIdentity(identity)||identity.schema!=="negi-windows-job/2")return null;
  try {
    const text=bytes.toString("utf8"),envelope=JSON.parse(text) as Record<string,unknown>;
    if(!objectKeys(envelope,3)||envelope.schema!==evidenceSchema||JSON.stringify(envelope)!==text||typeof envelope.receipt!=="string"||typeof envelope.signature!=="string")return null;
    const receiptBytes=decodeCanonicalBase64(envelope.receipt),signature=decodeCanonicalBase64(envelope.signature);
    if(!receiptBytes||!signature||signature.length!==256||receiptBytes.length>16*1024)return null;
    const receiptText=receiptBytes.toString("utf8"),receipt=JSON.parse(receiptText) as unknown;
    if(JSON.stringify(receipt)!==receiptText||!matchesProcessTreeReceipt(identity,receipt))return null;
    const key=createPublicKey({key:Buffer.from(identity.publicKey,"base64"),format:"der",type:"spki"});
    if(!verifySignature("RSA-SHA256",receiptBytes,key,signature))return null;
    return {receipt,sha256:hash(bytes)};
  } catch {return null}
}

/** Reads only a native signed /2 proof. Legacy /1 receipts remain valid for live operation but are not durable recovery evidence. */
export async function readProcessTreeExitEvidence(rootPath:string,identity:ProcessTreeIdentity):Promise<{receipt:ProcessTreeReceipt;sha256:string;sourceSha256:string}|null>{
  const snapshot = await readProcessTreeExitSnapshot(rootPath,identity);
  if (!snapshot) return null;
  const {receipt,sha256,sourceSha256} = snapshot;
  return {receipt,sha256,sourceSha256};
}

// Preserve the exact verified bytes for portable replay without reopening the path.
export async function readProcessTreeExitSnapshot(rootPath:string,identity:ProcessTreeIdentity) {
  if(process.platform!=="win32"||!isProcessTreeIdentity(identity)||identity.schema!=="negi-windows-job/2")return null;
  try{const root=await trustedRoot(rootPath),leaf=processTreeExitEvidenceLeaf(identity);try{await lstat(join(root,`${leaf}.pending`));return null}catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")return null}const evidence=await readEvidenceBytes(root,join(root,leaf));if(!evidence)return null;const decoded=decodeProcessTreeExitEvidence(evidence.bytes,identity);return decoded?{...decoded,bytes:evidence.bytes,sourceSha256:evidence.sourceSha256}:null}
  catch{return null}
}

function parseIdentityResult(stdout:string){try{const value=JSON.parse(stdout.trim()) as Record<string,unknown>;if(value.state==="missing"&&validPid(value.pid))return {state:"missing" as const,pid:value.pid};if((value.state==="dead"||value.state==="ok")&&validPid(value.pid)&&validStartToken(value.startToken))return {state:value.state as "dead"|"ok",pid:value.pid,startToken:value.startToken};if(value.state==="unknown")return {state:"unknown" as const};return {state:"unknown" as const}}catch{return {state:"unknown" as const}}
}
export async function captureWindowsProcessRecoveryIdentity(trustedRootPath:string,pid=process.pid):Promise<{processIdentity:WindowsProcessIdentity;processProbe:WindowsProcessProbeIdentity}>{
  if(process.platform!=="win32")throw Error("Windows process identity is unavailable on this platform");if(!validPid(pid))throw Error("Windows process identity PID invalid");const binary=await helper(trustedRootPath);const result=parseIdentityResult((await exec(binary.path,["--identity",String(pid)],{windowsHide:true,timeout:10_000,maxBuffer:16_000,env:withoutControlPlaneEnv()})).stdout);if(result.state!=="ok"||result.pid!==pid)throw Error(result.state==="dead"?"Windows process is not live":"Windows process identity unavailable");
  return {processIdentity:{platform:"windows",pid,startToken:result.startToken},processProbe:{schema:"negi-windows-process-probe/2",relativePath:`${basename(dirname(binary.path))}/Supervisor.exe`,sha256:binary.sha256}};
}
export async function captureWindowsProcessIdentity(trustedRootPath:string,pid=process.pid):Promise<WindowsProcessIdentity>{return (await captureWindowsProcessRecoveryIdentity(trustedRootPath,pid)).processIdentity}

/** FileShare.Read denies write/delete from the hash read through process exit.
 * The fixed Windows PowerShell launcher needs no Add-Type, temp file or compiler. */
async function executePinnedProcessProbe(path:string,sha256:string,pid:number){
  const encodedSpec=Buffer.from(JSON.stringify({path,sha256,pid}),"utf8").toString("base64");
  const script=`$ErrorActionPreference='Stop'
$negiProbeSpec=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedSpec}'))|ConvertFrom-Json
$negiProbeFile=[IO.File]::Open($negiProbeSpec.path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try {
  if($negiProbeFile.Length -gt 4194304){throw 'Original process probe too large'}
  $negiProbeHasher=[Security.Cryptography.SHA256]::Create()
  try {$negiProbeHash=[BitConverter]::ToString($negiProbeHasher.ComputeHash($negiProbeFile)).Replace('-','').ToLowerInvariant()} finally {$negiProbeHasher.Dispose()}
  if($negiProbeHash -cne $negiProbeSpec.sha256){throw 'Original process probe changed'}
  $negiProbeStart=New-Object Diagnostics.ProcessStartInfo
  $negiProbeStart.FileName=$negiProbeSpec.path
  $negiProbeStart.Arguments='--identity '+[string]$negiProbeSpec.pid
  $negiProbeStart.UseShellExecute=$false
  $negiProbeStart.CreateNoWindow=$true
  $negiProbeStart.RedirectStandardOutput=$true
  $negiProbeStart.RedirectStandardError=$true
  $negiProbeChild=[Diagnostics.Process]::Start($negiProbeStart)
  try {
    if(-not $negiProbeChild.WaitForExit(10000)){$negiProbeChild.Kill();throw 'Original process probe timed out'}
    $negiProbeOutput=$negiProbeChild.StandardOutput.ReadToEnd()
    if($negiProbeChild.ExitCode -ne 0 -or $negiProbeOutput.Length -gt 16000){throw 'Original process probe failed'}
    [Console]::Out.Write($negiProbeOutput)
  } finally {$negiProbeChild.Dispose()}
} finally {$negiProbeFile.Dispose()}`;
  const launcher=join(process.env.SystemRoot??"C:/Windows","System32","WindowsPowerShell","v1.0","powershell.exe");
  return exec(launcher,["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(script,"utf16le").toString("base64")],
    {windowsHide:true,timeout:15_000,maxBuffer:32_000,env:withoutControlPlaneEnv()});
}

/** Inspection never creates/compiles a helper. A restarted host must use the
 * original executable path/hash captured by acquisition, or remain unknown. */
async function inspectWithExistingHelper(rootPath:string,pid:number,probe?:WindowsProcessProbeIdentity){
  const root=await trustedRootSnapshot(rootPath);
  if(!probe){const existing=compiled.get(root.path);if(!existing)throw Error("Original process probe unavailable");const binary=await existing;probe={schema:"negi-windows-process-probe/2",relativePath:`${basename(dirname(binary.path))}/Supervisor.exe`,sha256:binary.sha256}}
  if(!isWindowsProcessProbeIdentity(probe))throw Error("Original process probe invalid");
  const path=join(root.path,...probe.relativePath.split("/")),parent=await trustedRootSnapshot(dirname(path));
  const before=await lstat(path,{bigint:true});
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>4n*1024n*1024n||!samePath(await realpath(path),path))throw Error("Original process probe unsafe");
  const file=await open(path,"r");
  try{
    if(!sameFingerprint(fingerprint(before),fingerprint(await file.stat({bigint:true})))||hash(await file.readFile())!==probe.sha256)throw Error("Original process probe changed");
    const result=await executePinnedProcessProbe(path,probe.sha256,pid);
    if(!sameFingerprint(fingerprint(before),fingerprint(await file.stat({bigint:true})))||!sameFingerprint(fingerprint(before),fingerprint(await lstat(path,{bigint:true})))||
      !sameFingerprint(parent.fingerprint,(await trustedRootSnapshot(parent.path)).fingerprint)||!sameFingerprint(root.fingerprint,(await trustedRootSnapshot(root.path)).fingerprint))throw Error("Original process probe changed during inspection");
    return parseIdentityResult(result.stdout);
  }finally{await file.close()}
}
export async function inspectWindowsProcessIdentity(trustedRootPath:string,identity:WindowsProcessIdentity,probe?:WindowsProcessProbeIdentity):Promise<"live"|"dead"|"reused"|"unknown">{
  if(process.platform!=="win32"||!identity||identity.platform!=="windows"||!validPid(identity.pid)||!validStartToken(identity.startToken))return "unknown";
  try{const result=await inspectWithExistingHelper(trustedRootPath,identity.pid,probe);if(result.state==="unknown"||result.pid!==identity.pid)return "unknown";if(result.state==="missing")return "dead";if(result.startToken!==identity.startToken)return "reused";return result.state==="ok"?"live":"dead"}catch{return "unknown"}
}

type PrivateKeyJwk={kty:"RSA";n:string;e:string;d:string;p:string;q:string;dp:string;dq:string;qi:string};
function generatedKey(){const pair=generateKeyPairSync("rsa",{modulusLength:2048});const key=pair.privateKey.export({format:"jwk"}) as unknown as Record<string,unknown>;const fields=["n","e","d","p","q","dp","dq","qi"] as const;if(key.kty!=="RSA"||fields.some(field=>typeof key[field]!=="string"))throw Error("Windows evidence key generation failed");return {publicKey:(pair.publicKey.export({format:"der",type:"spki"}) as Buffer).toString("base64"),privateKey:key as PrivateKeyJwk}}

type LiveRootLaunch = { child:ChildProcessWithoutNullStreams;control:Socket;active:boolean;proof:WindowsRootLaunchProof;bound:boolean;renew:()=>Promise<WindowsRootLaunchProof|null>;revoke:()=>void };
const rootLaunches = new WeakMap<WindowsProcessTree,LiveRootLaunch>();
export interface WindowsRootConnectionLease { readonly kind:"live-windows-root-connection" }
const rootConnections = new WeakMap<WindowsRootConnectionLease,{state:LiveRootLaunch;owner:object;readable:Readable;writable:Writable}>();
/** Diagnostic only: registry/provider authority is deliberately separate. */
export function observeWindowsRootLaunch(tree:WindowsProcessTree):WindowsRootLaunchProof|null {
  const state=rootLaunches.get(tree);
  if(!state||!state.active||tree.child!==state.child||state.child.killed||state.child.exitCode!==null||state.control.destroyed)return null;
  return structuredClone(state.proof);
}
/** A tree can bind exactly once to its own streams and one local owner. */
export function bindWindowsRootConnection(tree:WindowsProcessTree,owner:object,readable:Readable,writable:Writable):WindowsRootConnectionLease {
  const state=rootLaunches.get(tree);
  if(!state||state.bound||!observeWindowsRootLaunch(tree)||!owner||typeof owner!=="object"||
     readable!==state.child.stdout||writable!==state.child.stdin)throw Error("Root connection cannot bind detached or reused streams");
  state.bound=true;const lease=Object.freeze({kind:"live-windows-root-connection" as const});
  rootConnections.set(lease,{state,owner,readable,writable});return lease;
}
export function observeWindowsRootConnection(lease:WindowsRootConnectionLease,owner:object,readable:Readable,writable:Writable):WindowsRootLaunchProof|null {
  const binding=rootConnections.get(lease);
  if(!binding||binding.owner!==owner||binding.readable!==readable||binding.writable!==writable||
     !binding.state.active||binding.state.control.destroyed||binding.state.child.killed||binding.state.child.exitCode!==null||
     readable.destroyed||writable.destroyed)return null;
  return structuredClone(binding.state.proof);
}

/** A challenge is never cached or coalesced. All lifecycle failures revoke forever. */
export async function verifyWindowsRootConnection(lease:WindowsRootConnectionLease,owner:object,readable:Readable,writable:Writable):Promise<WindowsRootLaunchProof|null> {
  const binding=rootConnections.get(lease);
  if(!binding||!observeWindowsRootConnection(lease,owner,readable,writable))return null;
  const proof=await binding.state.renew();
  return proof&&observeWindowsRootConnection(lease,owner,readable,writable)?proof:null;
}
export function revokeWindowsRootConnection(lease:WindowsRootConnectionLease,owner:object):void {
  const binding=rootConnections.get(lease);if(binding?.owner===owner)binding.state.revoke();
}

/** PowerShell housekeeping must never inherit the metadata source home. */
function attestedSupervisorEnvironment(root:string,token:string):NodeJS.ProcessEnv {
  return {HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,TEMP:root,TMP:root,
    PSModulePath:"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules",
    PSModuleAnalysisCachePath:"NUL",PSDisableModuleAnalysisCacheCleanup:"1",
    PATH:"C:\\Windows\\System32;C:\\Windows",SystemRoot:"C:\\Windows",WINDIR:"C:\\Windows",NEGI_JOB_TOKEN:token};
}

export class WindowsProcessTree {
  private constructor(readonly child:ChildProcessWithoutNullStreams,readonly identity:ProcessTreeIdentity,readonly exited:Promise<{receipt:ProcessTreeReceipt|null;code:number|null;error:string|null}>,private readonly control:Socket){}
  static async launch(options:ContainedProcessOptions):Promise<WindowsProcessTree>{
    const assertAdmission=()=>{if(options.signal?.aborted)throw Error("Contained process admission cancelled");};assertAdmission();
    const taskRequested=Object.hasOwn(options,"taskRootAttestation");
    if(taskRequested){if(options.rootAttestation!==undefined)throw Error("Task and legacy attestation cannot be combined");assertWindowsTaskRootLaunchExpectation(options.taskRootAttestation);}
    // Capture mutable caller inputs before any asynchronous boundary.
    options={...options,args:[...options.args],env:{...options.env},...(options.rootAttestation?{rootAttestation:structuredClone(options.rootAttestation)}:{}),...(taskRequested?{taskRootAttestation:structuredClone(options.taskRootAttestation!)}:{})};
    const expectation=taskRequested?options.taskRootAttestation!:options.rootAttestation;
    if(expectation){if(taskRequested)assertWindowsTaskRootLaunchExpectation(expectation);else assertWindowsRootLaunchExpectation(expectation);assertWindowsAttestedArguments(options.args);}
    if(taskRequested&&(windowsLaunchPathIdentity(options.cwd)!==windowsLaunchPathIdentity(options.taskRootAttestation!.taskPaths.cwd.path)||windowsLaunchPathIdentity(options.trustedRoot)!==windowsLaunchPathIdentity(options.taskRootAttestation!.taskPaths.evidence.path)))throw Error("Task launch roots differ");
    if(!isAbsolute(options.executable)||!isAbsolute(options.cwd)||options.args.some(v=>typeof v!=="string"||v.includes("\0")))throw Error("Contained process options invalid");
    const env=Object.fromEntries(Object.entries(withoutControlPlaneEnv(options.env)).filter(([key,item])=>key.toUpperCase()!=="NEGI_JOB_TOKEN"&&typeof item==="string")) as Record<string,string>;
    if(expectation){const unique=new Set<string>();for(const [key,value] of Object.entries(env)){if(!/^[A-Za-z_][A-Za-z0-9_()]*$/.test(key)||unique.has(key.toUpperCase())||value.includes("\0")||Buffer.from(value).toString()!==value)throw Error("Attested environment invalid");unique.add(key.toUpperCase());}}
    const envSha256=hash(JSON.stringify(Object.keys(env).sort().map(key=>[key,env[key]])));
    if(Buffer.byteLength(JSON.stringify(env))>480_000)throw Error("Contained environment too large");
    if(taskRequested){
      const wanted=["CODEX_HOME","HOME","USERPROFILE","TEMP","TMP","APPDATA","LOCALAPPDATA","PATH","SystemRoot","WINDIR"].sort();
      if(Object.keys(env).sort().join("\n")!==wanted.join("\n")||env.PATH!=="C:\\Windows\\System32;C:\\Windows"||env.SystemRoot!=="C:\\Windows"||env.WINDIR!=="C:\\Windows"||windowsLaunchPathIdentity(env.CODEX_HOME!)!==windowsLaunchPathIdentity(options.taskRootAttestation!.credentialPin.home))throw Error("Credential environment invalid");
      if(["HOME","USERPROFILE","TEMP","TMP","APPDATA","LOCALAPPDATA"].some(key=>windowsLaunchPathIdentity(env[key]!)!==windowsLaunchPathIdentity(options.taskRootAttestation!.taskPaths.output.path)))throw Error("Credential output environment invalid");
    }
    // Resolve actual directories before any compiler workspace can be written.
    // Wire metadata alone must not admit aliases or stale directory identities.
    const taskPaths=options.taskRootAttestation?.taskPaths;
    const taskBinding=taskRequested?await captureWindowsTaskPathsBinding(taskPaths!.cwd.path,taskPaths!.checkout.path,taskPaths!.output.path,taskPaths!.evidence.path,options.taskRootAttestation!.credentialPin):null;
    if(taskBinding&&!isDeepStrictEqual(taskBinding.taskPaths,taskPaths))throw Error("Task directory binding differs");
    assertAdmission();
    const binary=expectation?{root:await trustedRoot(options.trustedRoot,!taskRequested),path:"",sha256:""}:await launchHelper(options.trustedRoot,options.cwd);assertAdmission();const id=randomUUID();await reserveEvidence(binary.root,id);assertAdmission();const attested=expectation?await attestedSupervisorCommand(taskRequested?getWindowsTaskJobSource():windowsJobSource,"negi-job-"+id):null;assertAdmission();
    const taskWorkspace=taskRequested?await prepareWindowsTaskSupervisorWorkspace([options.cwd,binary.root,...[options.taskRootAttestation!.taskPaths.cwd,options.taskRootAttestation!.taskPaths.checkout,options.taskRootAttestation!.taskPaths.output,options.taskRootAttestation!.taskPaths.evidence].map(pin=>pin.path),options.taskRootAttestation!.credentialPin.home]):null;assertAdmission();
    const launchNonce=randomBytes(32).toString("hex");const keys=generatedKey(),token=randomBytes(32).toString("hex"),pipeName="negi-job-"+id,server=createServer(),endpoint="\\\\.\\pipe\\"+pipeName;
    let child:ChildProcessWithoutNullStreams|null=null,socket:Socket|null=null,rootPid:number|null=null,preparedProof:WindowsRootLaunchProof|null=null,launchProof:WindowsRootLaunchProof|null=null,started=false,liveState:LiveRootLaunch|null=null,receipt:ProcessTreeReceipt|null=null,proofPromise:Promise<void>|null=null,startupStderr="";let completed:Promise<{receipt:ProcessTreeReceipt|null;code:number|null;error:string|null}>|null=null,error:string|null=null,readyResolve:(value:Socket)=>void=()=>{},readyReject:(error:Error)=>void=()=>{};const ready=new Promise<Socket>((resolve,reject)=>{readyResolve=resolve;readyReject=reject});void ready.catch(()=>{});const timeout=setTimeout(()=>{readyReject(Error("Job supervisor startup timed out"));socket?.destroy();child?.kill()},15_000);
    let rootEnded=false;
    const pendingLive=new Map<string,{resolve:(proof:WindowsRootLaunchProof|null)=>void;timer:NodeJS.Timeout}>();
    // One probe may already be queued when stop revokes the lease. Retain its
    // nonce only to authenticate and drain that reply, never to restore authority.
    const cancelledLive=new Set<string>();
    const revoke=()=>{rootEnded=true;if(liveState)liveState.active=false;for(const [nonce,pending] of pendingLive){cancelledLive.add(nonce);clearTimeout(pending.timer);pending.resolve(null)}pendingLive.clear()};
    const renew=():Promise<WindowsRootLaunchProof|null>=>{
      if(rootEnded||!liveState?.active||!socket||socket.destroyed)return Promise.resolve(null);
      if(pendingLive.size>0){revoke();socket.destroy();return Promise.resolve(null)}
      const challenge=randomBytes(32).toString("hex");
      return new Promise(resolve=>{const timer=setTimeout(()=>{revoke();socket?.destroy()},3000);pendingLive.set(challenge,{resolve,timer});
        socket!.write("probe:"+challenge+"\n",failure=>{if(failure){revoke();socket?.destroy()}})});
    };
    const currentIdentity=()=>rootPid===null||child?.pid===undefined?null:{schema:"negi-windows-job/2" as const,id,rootPid,supervisorPid:child.pid,helperSha256:attested?.sha256??binary.sha256,publicKey:keys.publicKey};
    const config=JSON.stringify({executable:options.executable,args:options.args,cwd:options.cwd,env,trustedRoot:binary.root,id,publicKey:keys.publicKey,helperSha256:attested?.sha256??binary.sha256,privateKey:keys.privateKey,
      ...(attested?{rootAttestation:expectation,launchNonce,supervisorSourceSha256:attested.sourceSha256,parentPid:process.pid}:{})});
    if(Buffer.byteLength(config)>500_000)throw Error("Contained process configuration too large");
    const acceptProof=(raw:unknown,resumed:boolean,probeNonce:string|null=null)=>{const identity=currentIdentity();if(!identity||!attested||!expectation)throw Error("Root proof identity unavailable");const binding={identity,nonce:launchNonce,supervisorSourceSha256:attested.sourceSha256,parentPid:process.pid,envSha256,executable:options.executable,args:options.args,cwd:options.cwd};const proof=taskRequested?decodeWindowsTaskRootLaunchProof(raw,{...binding,expected:options.taskRootAttestation!,trustedRoot:binary.root},resumed,probeNonce):decodeWindowsRootLaunchProof(raw,{...binding,expected:expectation},resumed,probeNonce);if(!proof)throw Error("Signed root launch proof invalid");return proof;};
    server.on("connection",connection=>{if(socket){connection.destroy();return}socket=connection;server.close();let buffer="",authenticated=false;connection.setEncoding("utf8");connection.on("error",e=>{revoke();if(!started){error=e.message;readyReject(e)}});connection.on("data",chunk=>{buffer+=chunk;if(buffer.length>(attested?(taskRequested?128_000:64_000):16_000)){connection.destroy();if(rootPid===null){error="Job supervisor message too large";readyReject(Error(error))}return}let end:number;while((end=buffer.indexOf("\n"))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);try{const value=JSON.parse(line) as Record<string,unknown>;if(!authenticated){const provided=typeof value.token==="string"?Buffer.from(value.token):Buffer.alloc(0),expected=Buffer.from(token);if(value.kind!=="hello"||provided.length!==expected.length||!timingSafeEqual(provided,expected))throw Error("Job supervisor identity mismatch");authenticated=true;assertAdmission();if(!attested)connection.write(config+"\n");}
          else if(value.kind==="prepared"&&attested&&rootPid===null&&validPid(value.rootPid)){rootPid=value.rootPid;preparedProof=acceptProof(value.launchProof,false);assertAdmission();connection.write("resume:"+launchNonce+"\n");}
          else if(value.kind==="started"&&!started&&validPid(value.rootPid)&&(!attested&&rootPid===null||attested&&rootPid===value.rootPid&&preparedProof)){rootPid=value.rootPid;if(attested){launchProof=acceptProof(value.launchProof,true);if(!isDeepStrictEqual({...preparedProof,resumed:true,at:launchProof.at},launchProof))throw Error("Root launch changed after preparation");}started=true;clearTimeout(timeout);readyResolve(connection)}
          else if(value.kind==="live"&&attested&&started&&value.rootPid===rootPid&&launchProof){
            const encoded=value.launchProof as {proof?:unknown};let challenge:unknown;
            try{challenge=JSON.parse(Buffer.from(typeof encoded?.proof==="string"?encoded.proof:"","base64").toString()).probeNonce}catch{}
            if(typeof challenge!=="string"||(!pendingLive.has(challenge)&&!cancelledLive.has(challenge)))throw Error("Unexpected root liveness challenge");
            const proof=acceptProof(value.launchProof,true,challenge);
            if(cancelledLive.delete(challenge)){
              if(!rootEnded||!isDeepStrictEqual({...launchProof,probeNonce:challenge,at:proof.at},proof))throw Error("Cancelled root identity differs");
              continue;
            }
            if(rootEnded||!isDeepStrictEqual({...launchProof,probeNonce:challenge,at:proof.at},proof))throw Error("Root identity changed during renewal");
            const pending=pendingLive.get(challenge)!;pendingLive.delete(challenge);clearTimeout(pending.timer);pending.resolve(proof);
          }
          else if(value.kind==="empty"&&rootPid!==null&&value.rootPid===rootPid&&value.active===0&&validRootCode(value.rootCode)&&!proofPromise){const identity=currentIdentity();if(!identity)throw Error("Job supervisor identity unavailable");revoke();proofPromise=readProcessTreeExitEvidence(binary.root,identity).then(proof=>{if(!proof||proof.receipt.rootCode!==value.rootCode)throw Error("Signed exit evidence unavailable");receipt=proof.receipt;connection.write("ack\n")});void proofPromise.catch(e=>{error=e instanceof Error?e.message:"Signed exit evidence unavailable";connection.destroy()});}
          else if(value.kind==="error"){revoke();error=typeof value.error==="string"?value.error.slice(0,1000):"Job supervisor failed";if(!started)readyReject(Error(error))}
          else throw Error("Job supervisor event invalid");}catch(e){revoke();error=(e as Error).message;readyReject(e as Error);connection.destroy()}}});connection.on("end",()=>{revoke();if(!started)readyReject(Error("Job supervisor channel closed before containment"))})});
    try{if(taskBinding)await assertWindowsTaskPathsBindingUnchanged(taskBinding);await taskWorkspace?.assertUnchanged();await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(endpoint,resolve)});assertAdmission();const helperEnv=Object.fromEntries(Object.entries(withoutControlPlaneEnv(options.env)).filter(([key])=>key.toUpperCase()!=="NEGI_JOB_TOKEN"));child=spawn(attested?.executable??binary.path,attested?.args??[pipeName],{cwd:taskWorkspace?.path??options.cwd,env:attested?attestedSupervisorEnvironment(taskWorkspace?.path??binary.root,token):{...helperEnv,NEGI_JOB_TOKEN:token},stdio:["pipe","pipe","pipe"],shell:false,windowsHide:true,detached:!attested});const exited=new Promise<{receipt:ProcessTreeReceipt|null;code:number|null;error:string|null}>(resolve=>{if(attested)child!.stderr.on("data",chunk=>{if(!started&&startupStderr.length<4000)startupStderr+=chunk.toString().slice(0,4000-startupStderr.length)});child!.on("error",e=>{revoke();error=e.message;readyReject(e)});child!.on("close",code=>{revoke();void(async()=>{clearTimeout(timeout);server.close();socket?.destroy();if(proofPromise){try{await proofPromise}catch(e){error=error??(e as Error).message}}if(!started)readyReject(Error(error??("Job supervisor exited before containment (code="+code+"): "+startupStderr)));resolve({receipt:error||code!==0?null:receipt,code,error:error??(receipt?null:"Job exit confirmation unavailable")})})()})});completed=exited;if(attested){assertAdmission();const bootstrap=Buffer.from(config).toString("base64")+"\n";if(bootstrap.length>700_000)throw Error("Owned bootstrap too large");const ownedChild=child;ownedChild.stdin.on("error",failure=>{revoke();error="Owned process input failed";readyReject(failure);socket?.destroy();if(!started)ownedChild.kill();});await new Promise<void>((resolveWrite,rejectWrite)=>{const closed=()=>rejectWrite(Error("Owned bootstrap input closed"));ownedChild.stdin.once("close",closed);ownedChild.stdin.write(bootstrap,"utf8",failure=>{ownedChild.stdin.off("close",closed);if(failure)rejectWrite(failure);else resolveWrite();});});}const control=await ready;await taskWorkspace?.assertUnchanged();if(taskBinding)await assertWindowsTaskPathsBindingUnchanged(taskBinding);assertAdmission();const identity=currentIdentity();if(!identity)throw Error("Job supervisor identity unavailable");const tree=new WindowsProcessTree(child,identity,exited,control);if(launchProof&&attested){liveState={child,control,active:!rootEnded&&!control.destroyed&&child.exitCode===null,proof:structuredClone(launchProof),bound:false,renew,revoke};rootLaunches.set(tree,liveState);control.once("close",revoke);child.stdout.once("end",revoke);child.stdout.once("close",revoke);child.stdout.once("error",revoke);child.stdin.once("finish",revoke);child.stdin.once("close",revoke);}return tree;
    }catch(e){clearTimeout(timeout);server.close();(socket as Socket|null)?.destroy();(child as ChildProcessWithoutNullStreams|null)?.kill();if(completed)await completed;if(taskRequested&&!started&&startupStderr)throw Error("Task supervisor startup failed: "+startupStderr);throw e}
  }
  async stop(graceMs=3000){if(!Number.isSafeInteger(graceMs)||graceMs<1||graceMs>120_000)throw Error("Contained stop grace invalid");rootLaunches.get(this)?.revoke();if(!this.control.destroyed)this.control.write("stop\n");const timer=setTimeout(()=>this.child.kill(),graceMs);try{const result=await this.exited;if(!result.receipt)throw Error(result.error??"Contained process termination was not confirmed");return result.receipt}finally{clearTimeout(timer)}}
}
