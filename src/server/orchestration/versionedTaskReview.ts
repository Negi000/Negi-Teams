// V2 review evidence is derived from the exact Git result pinned by the runner
// around fixed verification, never from a later unverified checkout capture.
import { createHash } from "node:crypto";
import {recordRecoveryAuthorityRead} from "./taskApplicationAuthorityReads.ts";
import { execFile } from "node:child_process";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import { parseMarkdown } from "../../client/markdown.ts";
import { HumanReviewProofStore } from "./humanReviewProof.ts";
import { readTaskArtifactRef } from "./taskExecutionReceipts.ts";
import type { VersionedTaskExecutionConfig } from "./taskExecutionConfig.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import type { VersionedTaskSnapshot } from "./versionedTaskLedger.ts";
import type { RegisteredReviewCase } from "./reviewService.ts";
import { taskReviewPresentation } from "./reviewPresentation.ts";
import { pathsOutsideScope } from "./vaultTaskContract.ts";

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const normalize = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
function check(value: unknown, message: string): asserts value { if (!value) throw Error("V2 Task review: " + message); }
/** Host Git reads must inspect the registered checkout and real index. Ambient
 * Git overrides are not Task authority and must not redirect these reads. */
export function versionedGitReadEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(withoutControlPlaneEnv(env)).filter(([key]) => !key.toUpperCase().startsWith("GIT_"))),
    GIT_OPTIONAL_LOCKS: "0" };
}
export const VERSIONED_GIT_READ_OPTIONS = ["--no-replace-objects", "--literal-pathspecs", "-c", "core.fsmonitor=false"] as const;
const VERSIONED_GIT_PATCH_LIMIT = 160_000;
const VERSIONED_GIT_BINARY_DIFF_OPTIONS = ["-c", "core.bigFileThreshold=75000", "-c", "diff.default.binary=true"] as const;
const VERSIONED_GIT_HEAD_BLOB_LIMIT = 10_000_000;
const exec = promisify(execFile);
// Keep each capture's before/after reads ordered while Git runs off the server
// event loop. Independent readers can progress without sharing their evidence.
async function git(checkout: string, args: string[], options: readonly string[] = []) {
  return (await exec("git", [...VERSIONED_GIT_READ_OPTIONS, ...options, ...args], { cwd: checkout, env: versionedGitReadEnvironment(), encoding: "utf8", windowsHide: true,
    timeout: 20_000, maxBuffer: VERSIONED_GIT_PATCH_LIMIT })).stdout;
}
async function gitBuffer(checkout: string, args: string[], maxBuffer: number) {
  return (await exec("git", [...VERSIONED_GIT_READ_OPTIONS, ...args], { cwd: checkout, env: versionedGitReadEnvironment(), encoding: "buffer", windowsHide: true,
    timeout: 20_000, maxBuffer })).stdout as Buffer;
}
function outputLimitError(error: unknown) {
  return error && typeof error === "object" && "code" in error &&
    ((error as { code?: unknown }).code === "ENOBUFS" || (error as { code?: unknown }).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
}
async function headRegularBlob(checkout: string, baseSha: string, path: string) {
  const tree = await gitBuffer(checkout, ["ls-tree", "-z", baseSha, "--", path], VERSIONED_GIT_PATCH_LIMIT);
  const entries = tree.toString("utf8").split("\0").filter(Boolean);
  check(entries.length === 1, "HEAD tree entry missing or ambiguous");
  const separator = entries[0]!.indexOf("\t");
  check(separator > 0, "HEAD tree entry malformed");
  const [mode, type, object] = entries[0]!.slice(0, separator).split(" ");
  check((mode === "100644" || mode === "100755") && type === "blob" && /^[0-9a-f]{40}$/.test(object ?? "") &&
    entries[0]!.slice(separator + 1) === path, "HEAD path is not a regular blob");
  const bytes = await gitBuffer(checkout, ["cat-file", "blob", object!], VERSIONED_GIT_HEAD_BLOB_LIMIT);
  check(bytes.length <= VERSIONED_GIT_HEAD_BLOB_LIMIT, "HEAD blob exceeds bound");
  return bytes;
}
function binaryBytes(bytes: Buffer) {
  return bytes.includes(0) || !Buffer.from(bytes.toString("utf8")).equals(bytes);
}
async function assertBinaryVersionedGitFallback(checkout: string, baseSha: string, path: string) {
  const before = await headRegularBlob(checkout, baseSha, path);
  let after: Buffer | null;
  try { after = await readVersionedReviewFile(join(checkout, path), VERSIONED_GIT_HEAD_BLOB_LIMIT); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    after = null;
  }
  check(binaryBytes(before) || after !== null && binaryBytes(after), "Git binary fallback requires binary content");
}
function binaryVersionedGitPatch(checkout: string, args: string[], baseSha: string, path: string) {
  return assertBinaryVersionedGitFallback(checkout, baseSha, path).then(async () => {
    const patch = await git(checkout, args, VERSIONED_GIT_BINARY_DIFF_OPTIONS);
    check(Buffer.byteLength(patch) <= VERSIONED_GIT_PATCH_LIMIT, "Git binary patch exceeds bound");
    return patch;
  });
}
async function boundedVersionedGitPath(checkout: string, args: string[], baseSha: string, path: string) {
  let patch: string;
  try { patch = await git(checkout, args); }
  catch (error) {
    if (!outputLimitError(error)) throw error;
    return binaryVersionedGitPatch(checkout, args, baseSha, path);
  }
  if (Buffer.byteLength(patch) <= VERSIONED_GIT_PATCH_LIMIT) return patch;
  return binaryVersionedGitPatch(checkout, args, baseSha, path);
}
async function boundedVersionedGitPatch(checkout: string, args: string[], baseSha: string, readTrackedPaths: () => Promise<string[]>) {
  let patch: string;
  try { patch = await git(checkout, args); }
  catch (error) {
    if (!outputLimitError(error)) throw error;
    return boundedVersionedGitPatchSections(checkout, args, baseSha, await readTrackedPaths());
  }
  if (Buffer.byteLength(patch) <= VERSIONED_GIT_PATCH_LIMIT) return patch;
  return boundedVersionedGitPatchSections(checkout, args, baseSha, await readTrackedPaths());
}
async function boundedVersionedGitPatchSections(checkout: string, args: string[], baseSha: string, trackedPaths: string[]) {
  const sections: string[] = []; let bytes = 0;
  for (const path of trackedPaths) {
    const section = await boundedVersionedGitPath(checkout, [...args, "--", path], baseSha, path);
    bytes += Buffer.byteLength(section);
    check(bytes <= VERSIONED_GIT_PATCH_LIMIT, "Git patch exceeds bound");
    sections.push(section);
  }
  return sections.join("");
}
function checkedTrackedPaths(raw: string) {
  const paths = raw.split("\0").filter(Boolean);
  check(paths.length <= 100, "result file count exceeds preview bound");
  for (const path of paths) check(safePath(path), "result path invalid");
  return paths;
}
export interface VersionedGitResult {
  baseSha: string;
  patch: string;
  files: Array<{ path: string; sha256: string | null; newText: string | null }>;
}
type ReviewEvidenceState = Pick<VersionedTaskSnapshot, "runId" | "configSha256" | "binding" | "contract" | "verification"> & {
  attempts: Array<{ id: string; dispatch: { intentId: string } }>;
};
export type VersionedReviewProofReader=Pick<HumanReviewProofStore,"root"|"readTaskExecutionReceipt">;
export interface VersionedReviewReadIO {
  assertDirectory(logicalPath:string):Promise<void>;
  readFile(logicalPath:string,limit:number):Promise<Buffer>;
  readArtifact:typeof readTaskArtifactRef;
}
function readIO(io:VersionedReviewReadIO|undefined):VersionedReviewReadIO {
  if(io!==undefined){check(io&&typeof io.assertDirectory==="function"&&typeof io.readFile==="function"&&typeof io.readArtifact==="function","complete readonly IO required");return io;}
  return {assertDirectory:async path=>{check((await lstat(path)).isDirectory(),"directory required");},readFile:readVersionedReviewFile,readArtifact:readTaskArtifactRef};
}
function safePath(path: unknown): path is string {
  return typeof path === "string" && path.length > 0 && path.length <= 4096 && !isAbsolute(path) &&
    !path.includes("\\") && !/[\0\r\n:]/.test(path) && path.split("/").every(part => part && part !== "." && part !== "..");
}
export function parseVersionedGitResult(raw: unknown): VersionedGitResult {
  check(raw && typeof raw === "object" && !Array.isArray(raw), "result object required");
  const value = raw as VersionedGitResult;
  check(Object.keys(value).sort().join() === "baseSha,files,patch" && typeof value.baseSha === "string" && /^[0-9a-f]{40}$/.test(value.baseSha) &&
    typeof value.patch === "string" && Buffer.byteLength(value.patch) <= 160_000 && Array.isArray(value.files) && value.files.length <= 100,
    "result schema invalid");
  for (const file of value.files) check(file && Object.keys(file).sort().join() === "newText,path,sha256" && safePath(file.path) &&
    (file.sha256 === null || typeof file.sha256 === "string" && /^[0-9a-f]{64}$/.test(file.sha256)) &&
    (file.newText === null || typeof file.newText === "string" && Buffer.byteLength(file.newText) <= 75_000 && !file.newText.includes("\0") &&
      hash(file.newText) === file.sha256), "result file invalid");
  const paths = value.files.map(file => file.path);
  check(same(paths, [...new Set(paths)].sort()), "result files duplicate or unordered");
  return structuredClone(value);
}
async function assertProofAuthority(config: VersionedTaskExecutionConfig, proofs: VersionedReviewProofReader,io?:VersionedReviewReadIO) {
  if(io!==undefined){
    const reader=readIO(io);
    check(normalize(proofs.root)===normalize(config.approvedPlan.proofDirectory),"logical proof authority differs");
    await reader.assertDirectory(proofs.root);await reader.assertDirectory(config.outputDir);return;
  }
  check(normalize(await realpath(proofs.root)) === normalize(await realpath(config.approvedPlan.proofDirectory)), "proof authority differs");
  check(normalize(await realpath(config.outputDir)) === normalize(config.outputDir), "output directory alias");
}
async function verificationEvidence(config: VersionedTaskExecutionConfig, configSha256: string, state: ReviewEvidenceState,
  result: VersionedGitResult, verificationRef: string, proofs: VersionedReviewProofReader,io?:VersionedReviewReadIO) {
  const attempt = state.attempts.at(-1), verified = await proofs.readTaskExecutionReceipt(verificationRef);
  check(attempt && verified.action === "verification" && verified.runId === config.runId && verified.configSha256 === configSha256 &&
    verified.bindingHash === config.binding.hash && verified.attemptId === attempt.id && verified.intentId === attempt.dispatch.intentId &&
    verified.data.outcome === "passed" && typeof verified.data.evidenceRef === "string", "verification receipt differs");
  const evidenceRef = verified.data.evidenceRef, evidence = await readIO(io).readArtifact(config.outputDir, evidenceRef);
  assertVersionedVerificationSummary(config, state.contract, result, evidence);
  return { evidenceRef, evidence };
}
export function assertVersionedVerificationSummary(config: VersionedTaskExecutionConfig, contract: VersionedTaskSnapshot["contract"],
  result: VersionedGitResult, evidence: Buffer) {
  const checks = JSON.parse(evidence.toString("utf8"));
  check(result.files.length > 0 && checks.runId === config.runId && checks.baseSha === config.binding.baseSha && checks.baseMatches === true &&
    same(checks.changedPaths, result.files.map(file => file.path)) && same(checks.outsideScope, []) &&
    same(checks.requiredVerification, contract.verification) && checks.mechanicalChecksPassed === true && checks.humanAcceptance === null &&
    checks.stoppedDuringVerification === false && Array.isArray(checks.checks) &&
    same(checks.checks.map((item: { requirement: string; program: string; args: string[]; passed: boolean }) =>
      ({ requirement: item.requirement, program: item.program, args: item.args, passed: item.passed })),
    [...config.verification.map(({ requirement, program, args }) => ({ requirement, program, args, passed: true })),
      { requirement: "git diff --check", program: "git", args: ["diff", "--check"], passed: true }]), "fixed verification summary differs");
  return checks as Record<string, unknown>;
}
export async function readVersionedReviewFile(path: string, limit: number): Promise<Buffer> {
  check(Number.isSafeInteger(limit) && limit > 0 && limit <= 10_000_000, "file read bound invalid");
  const before = await lstat(path, { bigint: true });
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size <= BigInt(limit) &&
    normalize(await realpath(path)) === normalize(path), "file unsafe or oversized");
  const file = await open(path, "r");
  try {
    const first = await file.stat({ bigint: true }); let length = 0;
    check(first.dev === before.dev && first.ino === before.ino && first.size === before.size && first.mtimeNs === before.mtimeNs &&
      first.ctimeNs === before.ctimeNs && first.nlink === 1n, "file replaced");
    const bytes = Buffer.alloc(Number(before.size) + 1);
    while (length < bytes.length) { const part = await file.read(bytes, length, bytes.length - length, length);
      if (!part.bytesRead) break; length += part.bytesRead; }
    const last = await file.stat({ bigint: true }), published = await lstat(path, { bigint: true });
    check(length <= limit && first.size === BigInt(length) && last.size === first.size && first.mtimeNs === last.mtimeNs && first.ctimeNs === last.ctimeNs &&
      last.nlink === 1n && published.nlink === 1n && !published.isSymbolicLink() && published.dev === first.dev &&
      published.ino === first.ino && published.size === last.size && published.mtimeNs === last.mtimeNs && published.ctimeNs === last.ctimeNs, "file changed during capture");
    const result=bytes.subarray(0,length);recordRecoveryAuthorityRead(path,result);return result;
  } finally { await file.close(); }
}
const boundedFile = readVersionedReviewFile;
async function pinned(root: string, name: string, bytes: Buffer) {
  const path = join(root, name); check(bytes.length <= 200_000, "package exceeds bound");
  try { const file = await open(path, "wx", 0o600);
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  check((await boundedFile(path, 200_000)).equals(bytes), "immutable package conflicts");
  return `${path}#sha256=${hash(bytes)}`;
}
export async function captureVersionedGitResult(checkout: string): Promise<VersionedGitResult> {
  check(normalize(await realpath(checkout)) === normalize(checkout) &&
    normalize((await git(checkout, ["rev-parse", "--show-toplevel"])).trim()) === normalize(checkout), "checkout alias");
  const head = (await git(checkout, ["rev-parse", "HEAD"])).trim();
  const patchArgs = ["diff", "--no-ext-diff", "--no-textconv", "--binary", "--no-renames", "HEAD"];
  let trackedRaw: Promise<string> | undefined;
  const readTracked = () => trackedRaw ??= git(checkout, ["diff", "--no-ext-diff", "--no-textconv", "--name-only", "--no-renames", "-z", "HEAD"]);
  const patch = await boundedVersionedGitPatch(checkout, patchArgs, head, async () => checkedTrackedPaths(await readTracked()));
  const tracked = await readTracked();
  const untracked = new Set((await git(checkout, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean));
  const paths = [...new Set([...tracked.split("\0").filter(Boolean), ...untracked])].sort();
  check(paths.length <= 100, "result file count exceeds preview bound");
  const files: VersionedGitResult["files"] = [];
  for (const path of paths) {
    check(safePath(path), "result path invalid");
    const target = join(checkout, path), rel = relative(checkout, target);
    check(rel && !rel.startsWith("..") && !isAbsolute(rel), "result escaped checkout");
    let bytes: Buffer | null;
    try { bytes = await boundedFile(target, 10_000_000); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; bytes = null; }
    check(!untracked.has(path) || bytes && bytes.length <= 75_000 && !bytes.includes(0), "new file exceeds text preview");
    if (untracked.has(path)) check(Buffer.from(bytes!.toString("utf8")).equals(bytes!), "new file is not valid UTF-8");
    files.push({ path, sha256: bytes ? hash(bytes) : null, newText: untracked.has(path) ? bytes!.toString("utf8") : null });
  }
  let rereadTrackedRaw: Promise<string> | undefined;
  const readRereadTracked = () => rereadTrackedRaw ??= git(checkout, ["diff", "--no-ext-diff", "--no-textconv", "--name-only", "--no-renames", "-z", "HEAD"]);
  const rereadPatch = await boundedVersionedGitPatch(checkout, patchArgs, head, async () => checkedTrackedPaths(await readRereadTracked()));
  const rereadTracked = await readRereadTracked();
  check((await git(checkout, ["rev-parse", "HEAD"])).trim() === head && rereadPatch === patch &&
    same([...new Set((rereadTracked + await git(checkout, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean))].sort(), paths), "Git changed during capture");
  for (const file of files) {
    let bytes: Buffer | null;
    try { bytes = await boundedFile(join(checkout, file.path), 10_000_000); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; bytes = null; }
    check((bytes ? hash(bytes) : null) === file.sha256, "result file changed during capture");
  }
  return parseVersionedGitResult({ baseSha: head, patch, files });
}
export async function pinVersionedVerifiedResult(config: VersionedTaskExecutionConfig, configSha256: string, state: VersionedTaskSnapshot,
  result: VersionedGitResult, verificationRef: string, proofs: HumanReviewProofStore) {
  await assertProofAuthority(config, proofs);
  result = parseVersionedGitResult(result);
  const attempt = state.attempts.at(-1);
  check(state.runId === config.runId && state.configSha256 === configSha256 && same(state.binding, config.binding) &&
    state.status === "verifying" && attempt?.state === "completed" && result.baseSha === config.binding.baseSha &&
    !pathsOutsideScope(result.files.map(file => file.path), state.contract.scope!.allowedPaths).length, "verified attempt or result scope differs");
  const { evidence } = await verificationEvidence(config, configSha256, state, result, verificationRef, proofs);
  // Registration titles are bounded to 200 characters. Reserve their maximum
  // before publishing immutable files, so a valid pin always fits this reader.
  reviewContent(config, "界".repeat(200), state, result, evidence);
  const resultRef = await pinned(config.outputDir, "verified-git-result.json", Buffer.from(JSON.stringify({
    schema: "negi-task-git-result/2", runId: config.runId, configSha256, bindingHash: config.binding.hash,
    attemptId: attempt.id, intentId: attempt.dispatch.intentId, result }) + "\n"));
  const receipt = await proofs.createTaskExecutionReceipt({ runId: config.runId, configSha256, bindingHash: config.binding.hash,
    attemptId: attempt.id, intentId: attempt.dispatch.intentId, action: "result", data: { resultRef, verificationRef } });
  await pinned(config.outputDir, "verified-result.json", Buffer.from(JSON.stringify({ schema: "negi-task-verified-result/2",
    evidenceRef: receipt.evidenceRef, resultRef }) + "\n"));
}
export interface VersionedTaskReviewManifest {
  schema: "negi-task-review/2"; runId: string; configSha256: string; bindingHash: string;
  resultRef: string; resultReceiptRef: string; artifactRef: string; review: RegisteredReviewCase;
}
function fence(text: string) {
  let longest = 2; for (const match of text.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return "`".repeat(longest + 1);
}
export function versionedTaskReviewContent(config: VersionedTaskExecutionConfig, title: string, state: Pick<VersionedTaskSnapshot, "contract">,
  result: VersionedGitResult, evidence: Buffer) {
  const settings = ["coordinator", "implementer"].map(role => { const profile = config.binding.roles[role as "coordinator" | "implementer"].profile;
    return `- ${role === "coordinator" ? "統括" : "実装担当"}: ${profile.providerId} / ${profile.model} / ${profile.effort ?? "未指定"} (${profile.id} v${profile.version})`; }).join("\n");
  const content = `# ${title}\n\nTask: ${state.contract.vaultId} v${state.contract.version}\nObjective: ${state.contract.objective}\nBase SHA: ${result.baseSha}\n\n` +
    `## Execution settings\n\n${settings}\n\n## Acceptance criteria\n\n${state.contract.acceptance.map(item => "- " + item).join("\n")}\n\n` +
    `## Mechanical verification\n\n${evidence.toString("utf8")}\n\n## Git diff\n\n${fence(result.patch)}diff\n${result.patch}\n${fence(result.patch)}\n\n` +
    result.files.filter(file => file.newText !== null).map(file => `### New file: ${file.path}\n\n${fence(file.newText!)}\n${file.newText}\n${fence(file.newText!)}`).join("\n\n") + "\n";
  check(Buffer.byteLength(content) <= 100_000, "review preview exceeds bound");
  return content;
}
const reviewContent = versionedTaskReviewContent;
export async function versionedTaskReviewPackage(config: VersionedTaskExecutionConfig, configSha256: string, title: string,
  state: ReviewEvidenceState, proofs: VersionedReviewProofReader,io?:VersionedReviewReadIO) {
  await assertProofAuthority(config, proofs,io);
  const reader=readIO(io);
  check(state.runId === config.runId && state.configSha256 === configSha256 && state.binding.hash === config.binding.hash &&
    state.verification?.outcome === "passed", "passing original Task evidence required");
  const pointer = JSON.parse((await reader.readFile(join(config.outputDir, "verified-result.json"), 16_000)).toString("utf8"));
  check(pointer?.schema === "negi-task-verified-result/2" && Object.keys(pointer).sort().join() === "evidenceRef,resultRef,schema", "result pointer invalid");
  const receipt = await proofs.readTaskExecutionReceipt(pointer.evidenceRef), attempt = state.attempts.at(-1);
  check(attempt && receipt.action === "result" && receipt.runId === config.runId && receipt.configSha256 === configSha256 &&
    receipt.bindingHash === config.binding.hash && receipt.attemptId === attempt.id && receipt.intentId === attempt.dispatch.intentId &&
    same(receipt.data, { resultRef: pointer.resultRef, verificationRef: state.verification.evidenceRef }) &&
    pointer.resultRef.startsWith(join(config.outputDir, "verified-git-result.json") + "#sha256="), "result receipt scope differs");
  const saved = JSON.parse((await reader.readArtifact(config.outputDir, pointer.resultRef, 200_000)).toString("utf8"));
  check(Object.keys(saved).sort().join() === "attemptId,bindingHash,configSha256,intentId,result,runId,schema" &&
    saved.schema === "negi-task-git-result/2" && saved.runId === config.runId && saved.configSha256 === configSha256 &&
    saved.bindingHash === config.binding.hash && saved.attemptId === attempt.id && saved.intentId === attempt.dispatch.intentId, "result identity differs");
  const result = parseVersionedGitResult(saved.result);
  check(result.baseSha === config.binding.baseSha && Array.isArray(result.files) && result.files.length > 0 && result.files.length <= 100 &&
    !pathsOutsideScope(result.files.map(file => file.path), state.contract.scope!.allowedPaths).length, "result scope differs");
  const { evidenceRef, evidence } = await verificationEvidence(config, configSha256, state, result, state.verification.evidenceRef, proofs,io);
  const content = reviewContent(config, title, state, result, evidence);
  const artifactPath = join(config.outputDir, "review-result.md"), evidencePath = evidenceRef.slice(0, evidenceRef.lastIndexOf("#sha256="));
  const review: RegisteredReviewCase = { id: `task-${hash(config.runId).slice(0, 24)}`, title,
    artifactRoot: config.outputDir, ledgerPath: join(config.outputDir, "review.jsonl"), verifiedArtifactSha256: hash(content),
    evidencePath, evidenceSha256: hash(evidence), verificationSummary: "元の契約・固定検証・変更範囲・検証時の差分を確認しました。",
    limits: "内容と受入条件の達成は利用者が確認してください。作業場所はOS sandboxではありません。" };
  const manifest: VersionedTaskReviewManifest = { schema: "negi-task-review/2", runId: config.runId, configSha256,
    bindingHash: config.binding.hash, resultRef: pointer.resultRef, resultReceiptRef: pointer.evidenceRef,
    artifactRef: `${artifactPath}#sha256=${hash(content)}`, review };
  return { manifest, content, result };
}
export async function captureVersionedTaskReview(config: VersionedTaskExecutionConfig, configSha256: string, title: string,
  state: VersionedTaskSnapshot, proofs: HumanReviewProofStore) {
  const value = await versionedTaskReviewPackage(config, configSha256, title, state, proofs);
  check(same(await captureVersionedGitResult(config.checkout), value.result), "verified checkout changed");
  await pinned(config.outputDir, "review-result.md", Buffer.from(value.content));
  await pinned(config.outputDir, "review-manifest.json", Buffer.from(JSON.stringify(value.manifest) + "\n"));
  return value.manifest;
}
export async function verifyVersionedTaskReview(config: VersionedTaskExecutionConfig, configSha256: string, title: string,
  state: ReviewEvidenceState, proofs: VersionedReviewProofReader, current = false,io?:VersionedReviewReadIO) {
  check(!current||io===undefined,"current checkout verification cannot use archive IO");
  const value = await versionedTaskReviewPackage(config, configSha256, title, state, proofs,io),reader=readIO(io);
  check(same(JSON.parse((await reader.readFile(join(config.outputDir, "review-manifest.json"), 16_000)).toString("utf8")), value.manifest), "manifest changed");
  check((await reader.readArtifact(config.outputDir, value.manifest.artifactRef, 100_000)).toString("utf8") === value.content, "preview changed");
  if (current) check(same(await captureVersionedGitResult(config.checkout), value.result), "verified checkout changed");
  return value.manifest;
}
/** Read the original server-pinned result without projecting a later revision
 * onto its model attempt. The enclosing participant authenticates the original
 * contract/binding; the result receipt supplies only its real attempt identity. */
export async function readOriginalVersionedTaskReview(config: VersionedTaskExecutionConfig, configSha256: string, title: string,
  contract: VersionedTaskSnapshot["contract"], proofs: VersionedReviewProofReader,io?:VersionedReviewReadIO) {
  const pointer = JSON.parse((await readIO(io).readFile(join(config.outputDir, "verified-result.json"), 16_000)).toString("utf8"));
  const receipt = await proofs.readTaskExecutionReceipt(pointer.evidenceRef);
  check(receipt.action === "result" && typeof receipt.data.verificationRef === "string", "original result receipt required");
  const state: ReviewEvidenceState = { runId: config.runId, configSha256, binding: config.binding, contract,
    verification: { outcome: "passed", evidenceRef: receipt.data.verificationRef },
    attempts: [{ id: receipt.attemptId, dispatch: { intentId: receipt.intentId } }] };
  const manifest = await verifyVersionedTaskReview(config, configSha256, title, state, proofs,false,io);
  return { manifest, verificationRef: receipt.data.verificationRef, attemptId: receipt.attemptId, intentId: receipt.intentId };
}
export function versionedTaskReviewPresentation(content: string) {
  const presentation = taskReviewPresentation(content); if (!presentation) return null;
  const start = content.indexOf("\n\n## Execution settings\n\n"), end = content.indexOf("\n\n## Acceptance criteria\n\n", start);
  return start < 0 || end < start ? null : { ...presentation,
    blocks: [...parseMarkdown(content.slice(start, end).trim()), ...presentation.blocks] };
}
