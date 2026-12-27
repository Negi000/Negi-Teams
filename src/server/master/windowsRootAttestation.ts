// Source-level candidate: a signed launch observation never enables a provider.
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFile } from "node:fs/promises";
import { win32 } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gzipSync } from "node:zlib";
import type { ProcessTreeIdentity } from "./windowsProcessTree.ts";
import { assertWindowsCredentialPinExpectation, type WindowsCredentialPinExpectation } from "./credentialHomeBinding.ts";
import { assertWindowsTaskPathsExpectation, type WindowsTaskPathsExpectation } from "./windowsTaskPaths.ts";

// Current-machine OS trust anchor. An OS update fails closed until revalidated.
// Windows 10.0.26100.9949, Microsoft Windows catalog signature and TrustedInstaller owner verified 2026-12-22.
export const WINDOWS_ATTESTED_SUPERVISOR = Object.freeze({
  executable: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  sha256: "95ce2acbc6cd9d7f4a22759d39a8d40fc2a53ceeecf068ef856849f0d2076961",
});
export interface WindowsRootLaunchExpectation {
  imageSha256: string;
  abi: string;
  descriptor: string;
  credentialPin?: WindowsCredentialPinExpectation;
}
export interface WindowsRootLaunchProof {
  schema: "negi-windows-root-launch/2" | "negi-windows-root-launch/3" | "negi-windows-root-launch/4";
  id: string; rootPid: number; supervisorPid: number;
  helperSha256: string; publicKey: string; supervisorSourceSha256: string;
  parentPid: number; parentStartToken: string; supervisorStartToken: string; supervisorImageFileId: string;
  nonce: string; probeNonce: string | null; startToken: string; imagePath: string; imageFileId: string;
  imageSha256: string; imageSizeBytes: number; args: string[]; cwd: string; abi: string; descriptor: string;
  envPolicy: "direct-sanitized-v1" | "credential-direct-sanitized-v1" | "credential-task-direct-sanitized-v1"; envSha256: string;
  credentialPin?: WindowsCredentialPinExpectation;
  taskPaths?: WindowsTaskPathsExpectation;
  jobAssigned: true; resumed: boolean; at: string;
}
export interface WindowsTaskRootLaunchExpectation extends WindowsRootLaunchExpectation {
  credentialPin: WindowsCredentialPinExpectation;
  taskPaths: WindowsTaskPathsExpectation;
}
export interface WindowsTaskRootLaunchProof extends WindowsRootLaunchProof {
  schema: "negi-windows-root-launch/4";
  envPolicy: "credential-task-direct-sanitized-v1";
  credentialPin: WindowsCredentialPinExpectation;
  taskPaths: WindowsTaskPathsExpectation;
}
export interface WindowsRootLaunchBinding {
  identity: ProcessTreeIdentity;
  nonce: string; supervisorSourceSha256: string;
  parentPid: number; envSha256: string;
  executable: string; args: string[]; cwd: string;
  expected: WindowsRootLaunchExpectation;
}
export interface WindowsTaskRootLaunchBinding extends Omit<WindowsRootLaunchBinding,"expected"> {
  expected: WindowsTaskRootLaunchExpectation;
  trustedRoot: string;
}
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const text = (value: unknown, limit: number): value is string => typeof value === "string" &&
  value.length > 0 && value.length <= limit && !value.includes("\0") && Buffer.from(value).toString() === value;
const base64 = (value: unknown): value is string => typeof value === "string" && value.length > 0 &&
  value.length % 4 === 0 && Buffer.from(value, "base64").toString("base64") === value;
const keys = (value: unknown, expected: string[]): value is Record<string, unknown> => value !== null &&
  typeof value === "object" && !Array.isArray(value) && isDeepStrictEqual(Object.keys(value).sort(), [...expected].sort());
export function windowsLaunchPathIdentity(value: string): string {
  let path = value.replace(/\\/g, "/");
  if (path.toLowerCase().startsWith("//?/unc/")) path = "//" + path.slice(8);
  else if (path.startsWith("//?/")) path = path.slice(4);
  return path.replace(/\/$/, "").toLowerCase();
}
export function assertWindowsRootLaunchExpectation(value: unknown): asserts value is WindowsRootLaunchExpectation {
  const withCredential = keys(value, ["imageSha256", "abi", "descriptor", "credentialPin"]);
  if ((!withCredential && !keys(value, ["imageSha256", "abi", "descriptor"])) || !sha(value.imageSha256) ||
      !text(value.abi, 200) || !text(value.descriptor, value.abi === "negi-resident-master-app-server/3" ? 512 : 400))
    throw Error("Root launch expectation invalid");
  if (withCredential) {
    assertWindowsCredentialPinExpectation(value.credentialPin);
    if (Buffer.byteLength(JSON.stringify(value.credentialPin)) > 16_000) throw Error("Credential launch expectation too large");
  }
}
/** Separate exact shape. Legacy expectation validation deliberately rejects it. */
export function assertWindowsTaskRootLaunchExpectation(value: unknown): asserts value is WindowsTaskRootLaunchExpectation {
  if (!keys(value,["imageSha256","abi","descriptor","credentialPin","taskPaths"])) throw Error("Task root launch expectation invalid");
  assertWindowsRootLaunchExpectation({imageSha256:value.imageSha256,abi:value.abi,descriptor:value.descriptor,credentialPin:value.credentialPin});
  assertWindowsTaskPathsExpectation(value.taskPaths,value.credentialPin as WindowsCredentialPinExpectation);
}
export function assertWindowsAttestedArguments(args: unknown): asserts args is string[] {
  if (!Array.isArray(args) || args.length > 64 || !args.every(value => typeof value === "string" &&
      value.length <= 4096 && !value.includes("\0") && Buffer.from(value).toString() === value) ||
      Buffer.byteLength(JSON.stringify(args)) > 4096) throw Error("Attested launch arguments invalid");
}

/** Preflight is diagnostic only. The launch must always recheck the image. */
export async function verifyWindowsSupervisorImage() {
  const image = await readFile(WINDOWS_ATTESTED_SUPERVISOR.executable);
  if (createHash("sha256").update(image).digest("hex") !== WINDOWS_ATTESTED_SUPERVISOR.sha256)
    throw Error("Fixed Windows supervisor image changed; revalidation required");
}

/** The fixed OS host executes only this module's compressed in-memory source.
 * Configuration/private key goes exclusively to its owned anonymous stdin. */
export async function attestedSupervisorCommand(source: string, pipeName: string) {
  if (!/^negi-job-[a-f0-9-]{36}$/.test(pipeName)) throw Error("Supervisor pipe name invalid");
  await verifyWindowsSupervisorImage();
  const compressed = gzipSync(Buffer.from(source), { level: 9 }).toString("base64");
  const script = `$ErrorActionPreference='Stop'
try {
  $negiBytes=[Convert]::FromBase64String('${compressed}')
  $negiMemory=[IO.MemoryStream]::new($negiBytes,$false)
  $negiGzip=[IO.Compression.GZipStream]::new($negiMemory,[IO.Compression.CompressionMode]::Decompress)
  $negiReader=[IO.StreamReader]::new($negiGzip,[Text.Encoding]::UTF8)
  try {$negiSource=$negiReader.ReadToEnd()} finally {$negiReader.Dispose();$negiMemory.Dispose()}
  Add-Type -TypeDefinition $negiSource -Language CSharp -ReferencedAssemblies System.dll,System.Core.dll,System.Web.Extensions.dll
  exit ([NegiJob]::Run([string[]]@('${pipeName}','--stdin-config')))
} catch {[Console]::Error.WriteLine('Fixed supervisor initialization failed: '+$_.Exception.Message);exit 1}`;
  // shell:false passes this fixed source as one literal argv entry. Encoding a
  // second base64 layer wastes the native 32K command-line bound.
  if (script.length > 30_000) throw Error("Fixed supervisor command too large");
  return { executable: WINDOWS_ATTESTED_SUPERVISOR.executable,
    args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    sha256: WINDOWS_ATTESTED_SUPERVISOR.sha256,
    sourceSha256: createHash("sha256").update(source).digest("hex") };
}

/** Pure byte/signature validation. A decoded proof cannot mint a live lease. */
function decodeRootProof(raw: unknown, binding: WindowsRootLaunchBinding | WindowsTaskRootLaunchBinding, resumed: boolean, probeNonce: string | null, task: boolean): WindowsRootLaunchProof | null {
  try {
    if(task) assertWindowsTaskRootLaunchExpectation(binding.expected);
    else assertWindowsRootLaunchExpectation(binding.expected);
    const withCredential = Object.hasOwn(binding.expected, "credentialPin");
    const taskPaths = task ? (binding.expected as WindowsTaskRootLaunchExpectation).taskPaths : undefined;
    if(task && (windowsLaunchPathIdentity(taskPaths!.cwd.path)!==windowsLaunchPathIdentity(binding.cwd) ||
        windowsLaunchPathIdentity(taskPaths!.evidence.path)!==windowsLaunchPathIdentity((binding as WindowsTaskRootLaunchBinding).trustedRoot))) return null;
    const schema = task ? "negi-windows-root-launch/4" : withCredential ? "negi-windows-root-launch/3" : "negi-windows-root-launch/2";
    if (binding.identity.schema !== "negi-windows-job/2" || !keys(raw, ["schema", "proof", "signature"]) ||
        raw.schema !== schema || !base64(raw.proof) || !base64(raw.signature)) return null;
    const bytes = Buffer.from(raw.proof, "base64"), signature = Buffer.from(raw.signature, "base64");
    if (bytes.length > (task ? 65_536 : 32_768) || signature.length !== 256) return null;
    const encoded = bytes.toString("utf8"), value: unknown = JSON.parse(encoded);
    if (Buffer.from(encoded).compare(bytes) !== 0 || JSON.stringify(value) !== encoded || !keys(value, [
      "schema", "id", "rootPid", "supervisorPid", "helperSha256", "publicKey", "supervisorSourceSha256",
      "nonce", "probeNonce", "startToken", "imagePath", "imageFileId", "imageSha256", "imageSizeBytes", "args", "cwd", "abi", "descriptor",
      "jobAssigned", "resumed", "at", "parentPid", "parentStartToken", "supervisorStartToken", "supervisorImageFileId", "envPolicy", "envSha256",
      ...(withCredential ? ["credentialPin"] : []),
      ...(task ? ["taskPaths"] : []),
    ])) return null;
    const expected = binding.identity;
    if (value.schema !== schema || value.id !== expected.id || value.rootPid !== expected.rootPid ||
        value.supervisorPid !== expected.supervisorPid || value.helperSha256 !== expected.helperSha256 ||
        value.publicKey !== expected.publicKey || value.supervisorSourceSha256 !== binding.supervisorSourceSha256 ||
        value.probeNonce !== probeNonce || (probeNonce !== null && !sha(probeNonce)) || value.nonce !== binding.nonce || !sha(value.nonce) || !sha(value.imageSha256) ||
        (!Number.isSafeInteger(value.imageSizeBytes) || Number(value.imageSizeBytes)<1 || Number(value.imageSizeBytes)>512*1024*1024) || value.imageSha256 !== binding.expected.imageSha256 || value.abi !== binding.expected.abi ||
        value.descriptor !== binding.expected.descriptor || value.jobAssigned !== true || value.resumed !== resumed ||
        value.parentPid !== binding.parentPid ||
        value.envPolicy !== (task ? "credential-task-direct-sanitized-v1" : withCredential ? "credential-direct-sanitized-v1" : "direct-sanitized-v1") ||
        value.envSha256 !== binding.envSha256 ||
        (withCredential && !isDeepStrictEqual(value.credentialPin, binding.expected.credentialPin)) ||
        (task && !isDeepStrictEqual(value.taskPaths,taskPaths)) ||
        !text(value.parentStartToken, 20) || !/^[1-9][0-9]{0,19}$/.test(value.parentStartToken) || BigInt(value.parentStartToken) >= 2n ** 64n ||
        !text(value.supervisorStartToken, 20) || !/^[1-9][0-9]{0,19}$/.test(value.supervisorStartToken) || BigInt(value.supervisorStartToken) >= 2n ** 64n ||
        !text(value.supervisorImageFileId, 25) || !/^[a-f0-9]{8}:[a-f0-9]{16}$/.test(value.supervisorImageFileId) ||
        !text(value.startToken, 20) || !/^[1-9][0-9]{0,19}$/.test(value.startToken) || BigInt(value.startToken) >= 2n ** 64n ||
        !text(value.imageFileId, 25) || !/^[a-f0-9]{8}:[a-f0-9]{16}$/.test(value.imageFileId) ||
        !text(value.imagePath, 4096) || !win32.isAbsolute(value.imagePath) ||
        windowsLaunchPathIdentity(value.imagePath) !== windowsLaunchPathIdentity(binding.executable) ||
        !text(value.cwd, 4096) || !win32.isAbsolute(value.cwd) ||
        windowsLaunchPathIdentity(value.cwd) !== windowsLaunchPathIdentity(binding.cwd) ||
        !isDeepStrictEqual(value.args, binding.args) || !text(value.at, 100) || !Number.isFinite(Date.parse(value.at))) return null;
    assertWindowsAttestedArguments(value.args);
    const key = createPublicKey({ key: Buffer.from(expected.publicKey, "base64"), format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048 ||
        !verify("RSA-SHA256", bytes, key, signature)) return null;
    return structuredClone(value) as unknown as WindowsRootLaunchProof;
  } catch { return null; }
}

/** Existing /2 and /3 wire only; no silent Task-proof fallback. */
export function decodeWindowsRootLaunchProof(raw: unknown,binding: WindowsRootLaunchBinding,resumed=true,probeNonce:string|null=null):WindowsRootLaunchProof|null {
  return decodeRootProof(raw,binding,resumed,probeNonce,false);
}
/** Signature/data validation only. Does not mint a live connection lease. */
export function decodeWindowsTaskRootLaunchProof(raw:unknown,binding:WindowsTaskRootLaunchBinding,resumed=true,probeNonce:string|null=null):WindowsTaskRootLaunchProof|null {
  return decodeRootProof(raw,binding,resumed,probeNonce,true) as WindowsTaskRootLaunchProof|null;
}
