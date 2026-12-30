// Capture only. The future native writer must revalidate this exact manifest
// under its target guard before saving an intent or modifying any file.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstat, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { captureVersionedGitResult, parseVersionedGitResult, readVersionedReviewFile, versionedGitReadEnvironment, VERSIONED_GIT_READ_OPTIONS, type VersionedGitResult } from "./versionedTaskReview.ts";
import type { TaskApplicationFile, TaskApplicationManifest, TaskApplicationTarget } from "../../shared/taskApplication.ts";
import { readTask3PreparedWorktreeDelta, type PreparedTask3Worktree, type PreparedTask3WorktreeClaim } from "./task3WorktreeAuthority.ts";

const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
export class TaskApplicationConflict extends Error {
  constructor(message: string) { super(message); this.name = "TaskApplicationConflict"; }
}
function check(value: unknown, reason: string): asserts value {
  if (!value) throw new TaskApplicationConflict(reason);
}
function git(root: string, args: string[]): string {
  return execFileSync("git", [...VERSIONED_GIT_READ_OPTIONS, ...args], {
    cwd: root, env: versionedGitReadEnvironment(), encoding: "utf8", windowsHide: true,
    timeout: 20_000, maxBuffer: 1_000_000,
  });
}
async function directory(path: string) {
  const entry = await lstat(path, { bigint: true });
  check(entry.isDirectory() && !entry.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "反映先のフォルダーを安全に確認できません。");
  return { path: resolve(path), dev: String(entry.dev), ino: String(entry.ino) };
}
function inside(root: string, path: string) {
  const rel = relative(normalized(root), normalized(path));
  return rel === "" || rel !== ".." && !rel.startsWith(".." + (process.platform === "win32" ? "\\" : "/")) && !isAbsolute(rel);
}
function pathKey(path: string) { return path.normalize("NFC").toLowerCase(); }
export function applicationPathSafe(path: string): boolean {
  return path.length > 0 && path.length <= 4096 && !isAbsolute(path) && !/[\\:\x00-\x1f\x7f<>?*|"]/u.test(path) &&
    path.split("/").every(part => part.length > 0 && part.length <= 255 && ![".", "..", ".git"].includes(part.toLowerCase()) &&
      !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part));
}
/** Reject work before reserving a writer when its recovery evidence could exceed
 * the narrowest native/reader bound. These are conservative capacity limits. */
export function assertTaskApplicationCapacity(target: Pick<TaskApplicationTarget, "ref">, paths: string[]) {
  const parents = new Set<string>([""]);
  // Native json.dumps(ensure_ascii=True) serializes each UTF-16 code unit as
  // an ASCII escape, including both halves of an astral character.
  const nativeJson = (value: unknown) => JSON.stringify(value).replace(/[\u007f-\uffff]/g,
    char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));
  let journalBytes = 50_000; // Acquisition/outcomes, escaped native error and framing.
  check(paths.length > 0 && paths.length <= 100, "反映対象の件数が上限を超えています。Taskを分割してください。");
  for (const path of paths) {
    check(applicationPathSafe(path), "反映できないファイル名が含まれています。");
    const parts = path.split("/");
    check(parts.length <= 128, "反映対象の階層が深すぎます。Taskを分割してください。");
    for (let i = 1; i < parts.length; i++) parents.add(pathKey(parts.slice(0, i).join("/")));
    for (const prefix of ["apply", "rollback"]) {
      journalBytes += Buffer.byteLength(nativeJson({ schema: "negi-task-application-native-journal/1", phase: prefix + "-start", step: 200,
        path, operation: "modify", beforeSha256: "a".repeat(64), afterSha256: "b".repeat(64) }) + "\n");
      journalBytes += Buffer.byteLength(nativeJson({ schema: "negi-task-application-native-journal/1", phase: prefix + "-done", step: 200,
        path, operation: "modify", identity: { dev: "9".repeat(21), ino: "9".repeat(21) }, sha256: "a".repeat(64) }) + "\n");
    }
  }
  // A restore can create a second physical file pin. Native retains cleared
  // lease records, so count both, plus Git/ref and publication pins.
  check(64 + (target.ref?.split("/").length ?? 0) + parents.size + paths.length * 2 <= 400 && journalBytes <= 1_000_000,
    "反映と復元の記録が上限を超えています。Taskを分割してください。");
}

export function assertTaskApplicationManifestCapacity(manifest: TaskApplicationManifest, additionalSnapshotBytes = 0) {
  check(Number.isSafeInteger(additionalSnapshotBytes) && additionalSnapshotBytes >= 0 && additionalSnapshotBytes <= 100_000,
    "反映後の追加情報の上限を確認できません。");
  assertTaskApplicationCapacity(manifest.target, manifest.files.map(file => file.path));
  check(Buffer.byteLength(JSON.stringify(manifest) + "\n") <= 200_000, "反映の固定情報が上限を超えています。Taskを分割してください。");
  const files = manifest.files.map(file => {
    const parts = file.path.split("/").slice(0, -1), parents = [];
    for (let i = parts.length; i >= 0; i--) parents.push({ path: join(manifest.target.repository, ...parts.slice(0, i)),
      dev: "9".repeat(21), ino: "9".repeat(21) });
    return { path: file.path, info: { dev: "9".repeat(21), ino: "9".repeat(21), sha256: "a".repeat(64), bytes: 10_000_000 }, parents };
  });
  const snapshot = { schema: "negi-task-application-postimage/1", operationId: "a".repeat(36), side: "before", target: manifest.target, files };
  check(Buffer.byteLength(JSON.stringify(snapshot) + "\n") + additionalSnapshotBytes <= 10_000_000,
    "反映後の復元情報が上限を超えています。Taskを分割してください。");
}
async function optionalFile(path: string, limit = 10_000_000): Promise<Buffer | null> {
  try { return await readVersionedReviewFile(path, limit); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
async function safeParents(root: string, path: string) {
  let parent = root;
  const identities = [await directory(root)];
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    let names: string[];
    try { names = await readdir(parent); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") break; throw error; }
    const aliases = names.filter(name => pathKey(name) === pathKey(part));
    check(aliases.length <= 1 && (!aliases.length || aliases[0] === part), "反映先に大文字・小文字または文字表現が競合する名前があります。");
    const next = join(parent, part);
    if (index === parts.length - 1) break;
    if (!aliases.length) break;
    identities.push(await directory(next));
    parent = next;
  }
  return identities;
}
async function fileIdentity(path: string) {
  try {
    const value = await lstat(path, { bigint: true });
    check(value.isFile() && !value.isSymbolicLink() && value.nlink === 1n, "対象ファイルの種類を確認できません。");
    return { dev: String(value.dev), ino: String(value.ino), size: String(value.size), mode: String(value.mode),
      mtimeNs: String(value.mtimeNs), ctimeNs: String(value.ctimeNs) };
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
function assertTargetAttributes(repository: string, path: string) {
  const attributes = git(repository, ["check-attr", "--cached", "-z", "filter", "working-tree-encoding", "--", path]).split("\0");
  for (let i = 2; i < attributes.length - 1; i += 3) check(["unspecified", "unset"].includes(attributes[i]), "独自の変換を使うファイルは反映前に個別の確認が必要です。");
}
function assertPreimage(repository: string, path: string, base: { mode: string; blob: string }, before: Buffer) {
  const flags = git(repository, ["ls-files", "-v", "-z", "--", path]).split("\0").filter(Boolean);
  check(flags.length === 1 && flags[0] === "H " + path, "反映先のファイルに省略・保留のGit設定があります。");
  const blob = execFileSync("git", [...VERSIONED_GIT_READ_OPTIONS, "cat-file", "blob", base.blob], { cwd: repository, env: versionedGitReadEnvironment(),
    windowsHide: true, timeout: 20_000, maxBuffer: 10_000_000 });
  // Standard checkout CRLF conversion may differ between the two worktrees.
  // No clean filter or working-tree encoding is executed for this comparison.
  const standardText = !blob.includes(0) && !before.includes(0) &&
    Buffer.from(blob.toString("utf8")).equals(blob) && Buffer.from(before.toString("utf8")).equals(before);
  check(before.equals(blob) || standardText && before.toString("utf8").replace(/\r\n/g, "\n") === blob.toString("utf8").replace(/\r\n/g, "\n"),
    "反映先のファイル内容がGitの基準から変わっています。");
}
function treeFile(root: string, head: string, path: string): { mode: string; blob: string } | null {
  const rows = git(root, ["ls-tree", "-z", head, "--", path]).split("\0").filter(Boolean);
  check(rows.length <= 1, "Gitの対象ファイルを一意に確認できません。");
  if (!rows.length) return null;
  const match = /^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/u.exec(rows[0]);
  check(match && match[3] === path, "この種類のGitオブジェクトは反映前に個別の確認が必要です。");
  return { mode: match[1], blob: match[2] };
}
async function targetState(repository: string, correction = false) {
  check(isAbsolute(repository) && normalized(await realpath(repository)) === normalized(repository), "反映先の別名パスは利用できません。");
  const top = git(repository, ["rev-parse", "--show-toplevel"]).trim();
  check(normalized(top) === normalized(repository), "反映先は登録済みリポジトリのルートである必要があります。");
  const gitDirectory = resolve(git(repository, ["rev-parse", "--path-format=absolute", "--git-dir"]).trim());
  const commonDirectory = resolve(git(repository, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim());
  const identities = await Promise.all([directory(repository), directory(gitDirectory), directory(commonDirectory)]);
  const head = git(repository, ["rev-parse", "HEAD"]).trim();
  check(/^[a-f0-9]{40}$/.test(head), "現在のHEADを確認できません。");
  let ref: string | null;
  try { ref = git(repository, ["symbolic-ref", "-q", "HEAD"]).trim(); }
  catch (error) {
    const failed = error as { status?: number; signal?: string; stderr?: Buffer | string };
    // Git's documented detached-HEAD code is distinct from unknown/timeout.
    if (failed.status !== 1 || failed.signal || String(failed.stderr ?? "").trim()) throw error;
    ref = null;
  }
  check(ref === null || ref.startsWith("refs/") && applicationPathSafe(ref), "現在のブランチを確認できません。");
  const status = git(repository, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  check(correction || status === "", "反映先に未保存の変更があります。変更を保持してから反映先を確認してください。");
  const tracked = git(repository, ["ls-files", "-v", "-z"]);
  check(tracked.split("\0").filter(Boolean).every(file => file.startsWith("H ")), "反映先にGitが変更の確認を省略するファイルがあります。元の編集を確認してください。");
  const paths = [join(gitDirectory, "HEAD"), join(gitDirectory, "index"), join(commonDirectory, "packed-refs"), join(commonDirectory, "config"), join(commonDirectory, "info/attributes"),
    ...(ref ? [join(commonDirectory, ref)] : [])];
  const metadata: Array<{ path: string; sha256: string | null; bytes: number | null }> = [];
  for (const path of paths) {
    check(inside(gitDirectory, path) || inside(commonDirectory, path), "Gitの参照が登録先の外を指しています。");
    const bytes = await optionalFile(path, 10_000_000);
    metadata.push({ path, sha256: bytes ? hash(bytes) : null, bytes: bytes?.length ?? null });
  }
  const marker = await lstat(join(repository, ".git"));
  check(!marker.isSymbolicLink() && (marker.isFile() || marker.isDirectory()), "Gitの登録先を確認できません。");
  const markerBytes = marker.isFile() ? await readVersionedReviewFile(join(repository, ".git"), 4096) : null;
  const target: TaskApplicationTarget = { repository: resolve(repository), gitDirectory, commonDirectory, head, ref,
    originalRefKnown: false, identitySha256: canonicalTaskBindingHash({ identities, marker: markerBytes ? hash(markerBytes) : null }),
    gitStateSha256: canonicalTaskBindingHash({ head, ref, status, tracked: hash(tracked), metadata, configuration: hash(git(repository, ["config", "--list"])) }) };
  return target;
}
export async function inspectTransferTarget(repository:string,baseSha:string){
  try{
    const {head,ref}=await targetState(repository);
    return {head,ref,ready:head===baseSha && !!ref?.startsWith("refs/heads/")};
  }catch{return {ready:false,head:null,ref:null};}
}

/** A correction works inside its already authenticated dirty Task checkout.
 * Keep accepted-result application callers on targetState's clean default. */
export async function captureTaskCorrectionTarget(repository: string, result: VersionedGitResult) {
  const expected = parseVersionedGitResult(result);
  check(same(await captureVersionedGitResult(repository), expected), "修正対象の内容が変わっています。");
  const value = await targetState(repository, true);
  check(same(await captureVersionedGitResult(repository), expected), "修正対象の確認中に内容が変わりました。");
  return value;
}
/** Read-only physical/Git metadata observation. This is not a result snapshot
 * for application or restoration. Dispatch must capture and authenticate its
 * actual scoped Git result afterward and compare the original raw Git pins. */
export async function captureTaskCorrectionDispatchTarget(repository: string) {
  return targetState(repository, true);
}
/** A known restore must leave the tracked/untracked repository at its pinned
 * clean baseline. Foreign edits are preserved and keep the transaction held. */
export async function assertTaskApplicationRestored(target: TaskApplicationTarget) {
  check(same(await targetState(target.repository), target), "復元後に反映対象以外の変更またはGit状態の違いがあります。内容を保持して確認してください。");
}
export interface TaskApplicationCaptureInput {
  repository: string;
  checkout: string;
  result: VersionedGitResult;
  identity: Pick<TaskApplicationManifest, "runId" | "configSha256" | "bindingHash" | "resultRevision" | "resultRef" | "reviewId" | "artifactSha256" | "acceptanceRef">;
}
/** Private native pin input. Browser manifests never supply these paths/bytes. */
export async function taskApplicationGitPins(target: TaskApplicationTarget) {
  const paths = [join(target.gitDirectory, "HEAD"), join(target.gitDirectory, "index"), join(target.commonDirectory, "packed-refs"),
    join(target.commonDirectory, "config"), join(target.commonDirectory, "info/attributes"),
    ...(target.ref ? [join(target.commonDirectory, target.ref)] : [])];
  const marker = await lstat(join(target.repository, ".git"));
  if (marker.isFile()) paths.push(join(target.repository, ".git"));
  const pins = [];
  for (const path of [...new Set(paths)]) {
    check(inside(target.gitDirectory, path) || inside(target.commonDirectory, path) || path === join(target.repository, ".git"), "Git pin outside target");
    const bytes = await optionalFile(path); pins.push({ path, bytes: bytes?.toString("base64") ?? null });
  }
  return pins;
}
/** Exact source and preimage bytes stay private to the host. The public preview
 * exposes hashes/lengths only. It cannot be sent back as a trusted writer input. */
export async function captureTaskApplication(raw: TaskApplicationCaptureInput) {
  return captureApplication(raw);
}

/** Only an original registered checkout capability can bridge independent Git
 * storage. A request body or a matching commit alone cannot grant this path. */
export async function captureTask3Application(raw: TaskApplicationCaptureInput, prepared: PreparedTask3Worktree,
  claim: PreparedTask3WorktreeClaim, deltaSha256: string) {
  return captureApplication(raw, async input => {
    const { source, delta } = await readTask3PreparedWorktreeDelta(prepared, claim), config = source.config;
    check(canonicalTaskBindingHash(delta) === deltaSha256 &&
      normalized(input.repository) === normalized(source.repository) && normalized(input.checkout) === normalized(config.checkout) &&
      input.identity.runId === config.runId && input.identity.configSha256 === config.configSha256 &&
      input.identity.bindingHash === config.assignment.hash && input.result.baseSha === config.assignment.baseSha &&
      same(input.result.files.map(file => ({ path: file.path, sha256: file.sha256 })),
        delta.map(file => ({ path: file.path, sha256: file.after?.sha256 ?? null }))),
      "成果と反映先の元のTask3登録・差分が一致しません。");
  });
}

// Independent Git stores require both the authenticated transfer scope
// and the exact result checkpoint. Neither is supplied by the browser.
export async function captureTransferApplication(input:TaskApplicationCaptureInput,
    scope:import("./task3GitHandoff.ts").HandoffScope,checkpoint:string){
  const {inspectCollectedSource}=await import("./task3GitHandoff.ts");
  const validate=async()=>{
    const tree=await inspectCollectedSource(scope,input);
    check(tree.checkpoint===checkpoint && scope.pin.config===input.identity.configSha256 &&
      scope.baseSha===input.result.baseSha && same(tree.summary.files.map(f=>[f.path,f.after]),
      input.result.files.map(f=>[f.path,f.sha256])),"回収した成果と承認済みの作業状態が一致しません。");
  };
  await validate();
  return captureApplication(input,validate);
}

async function captureApplication(raw: TaskApplicationCaptureInput, assertRegisteredSource?: (input: TaskApplicationCaptureInput) => Promise<void>) {
  const input = { ...raw, identity: structuredClone(raw.identity), result: parseVersionedGitResult(structuredClone(raw.result)) };
  check(input.result.files.length > 0, "反映する変更がありません。");
  check([input.identity.configSha256, input.identity.bindingHash, input.identity.artifactSha256].every(value => /^[a-f0-9]{64}$/.test(value)) &&
    /^[a-zA-Z0-9._-]{1,100}$/.test(input.identity.runId) && Number.isSafeInteger(input.identity.resultRevision) && input.identity.resultRevision >= 0 && input.identity.resultRevision <= 99 &&
    typeof input.identity.acceptanceRef === "string" && /^user:http-review:[a-f0-9-]{36}$/.test(input.identity.acceptanceRef), "受入成果の固定情報を確認できません。");
  check(!inside(input.repository, input.checkout) && !inside(input.checkout, input.repository), "成果と反映先の作業フォルダーは分ける必要があります。");
  const target = await targetState(input.repository);
  assertTaskApplicationCapacity(target, input.result.files.map(file => file.path));
  check(target.head === input.result.baseSha, "反映先のHEADが成果の基準から変わっています。現在の内容に対するレビューが必要です。");
  check(normalized(await realpath(input.checkout)) === normalized(input.checkout), "成果の作業先が別の場所を指しています。");
  const sharedGit = normalized(resolve(git(input.checkout, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim())) === normalized(target.commonDirectory);
  check(sharedGit || assertRegisteredSource, "成果と反映先が同じ登録済みリポジトリに属していません。");
  if (!sharedGit) await assertRegisteredSource!(input);
  check(same(await captureVersionedGitResult(input.checkout), input.result), "レビューした成果の内容が変わっています。");
  check(!/^(?:old mode|new mode|new file mode 100755|rename from|rename to|similarity index) /m.test(input.result.patch), "ファイル属性の変更は反映前に個別の確認が必要です。");
  const files: TaskApplicationFile[] = [], captured: Array<{ path: string; before: Buffer | null; after: Buffer | null }> = [];
  const parentPins: Array<{ path: string; dev: string; ino: string }> = [];
  const filePins: Array<{ path: string; target: Awaited<ReturnType<typeof fileIdentity>>; source: Awaited<ReturnType<typeof fileIdentity>> }> = [];
  const keys: string[] = [];
  let totalBytes = 0;
  for (const file of [...input.result.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    check(applicationPathSafe(file.path), "反映できないファイル名が含まれています。");
    const key = pathKey(file.path);
    check(!keys.some(other => key === other || key.startsWith(other + "/") || other.startsWith(key + "/")), "反映するファイル名や親子関係が競合しています。");
    keys.push(key);
    parentPins.push(...await safeParents(input.repository, file.path), ...await safeParents(input.checkout, file.path));
    const base = treeFile(input.checkout, input.result.baseSha, file.path);
    assertTargetAttributes(input.repository, file.path);
    const before = await optionalFile(join(input.repository, file.path)), after = await optionalFile(join(input.checkout, file.path));
    if (base && before) assertPreimage(input.repository, file.path, base, before);
    check((after ? hash(after) : null) === file.sha256 && (file.newText === null || after?.equals(Buffer.from(file.newText))), "成果のファイル内容がレビューと一致しません。");
    check(base ? before !== null : before === null, "反映先に既存ファイルまたは削除の競合があります。");
    check(base || after !== null, "追加・削除の対象を確認できません。");
    totalBytes += (before?.length ?? 0) + (after?.length ?? 0);
    check(totalBytes <= 20_000_000, "反映する内容が上限を超えています。Taskを分割して確認してください。");
    files.push({ path: file.path, operation: !base ? "add" : after === null ? "delete" : "modify",
      before: before && base ? { sha256: hash(before), bytes: before.length, ...base } : null,
      after: after ? { sha256: hash(after), bytes: after.length, mode: base?.mode ?? "100644" } : null });
    captured.push({ path: file.path, before, after });
    filePins.push({ path: file.path, target: await fileIdentity(join(input.repository, file.path)), source: await fileIdentity(join(input.checkout, file.path)) });
  }
  for (const pin of parentPins) check(same(await directory(pin.path), pin), "確認中に作業フォルダーが変わりました。");
  for (const file of captured) {
    const before = await optionalFile(join(input.repository, file.path)), after = await optionalFile(join(input.checkout, file.path));
    check((before ? hash(before) : null) === (file.before ? hash(file.before) : null) &&
      (after ? hash(after) : null) === (file.after ? hash(file.after) : null), "確認中にファイルの内容が変わりました。");
  }
  for (const pin of filePins) check(same(await fileIdentity(join(input.repository, pin.path)), pin.target) &&
    same(await fileIdentity(join(input.checkout, pin.path)), pin.source), "確認中にファイルの種類・属性・識別情報が変わりました。");
  check(same(await targetState(input.repository), target) && same(await captureVersionedGitResult(input.checkout), input.result), "確認中にGitまたは成果の版が変わりました。");
  if (assertRegisteredSource) await assertRegisteredSource(input);
  const manifest: TaskApplicationManifest = { schema: "negi-task-application-capture/1", ...input.identity,
    pathIdentitySha256: canonicalTaskBindingHash({ parents: parentPins, files: filePins }), target, files };
  assertTaskApplicationManifestCapacity(manifest);
  return { manifest, previewSha256: canonicalTaskBindingHash(manifest), captured };
}
