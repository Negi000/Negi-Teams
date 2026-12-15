// Exact pre-model file bytes. A Git patch cannot reconstruct arbitrary CRLF,
// binary, or working-tree conversions; never invent a missing original byte.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { isReviewRequestId } from "./humanReviewProof.ts";
import { canonicalTaskBindingJson, canonicalTaskBindingHash } from "./taskModelBinding.ts";
import { applicationPathSafe, captureTaskCorrectionTarget, captureTaskCorrectionDispatchTarget, taskApplicationGitPins } from "./versionedTaskApplication.ts";
import type { TaskApplicationTarget } from "../../shared/taskApplication.ts";
import {
  captureVersionedGitResult,
  parseVersionedGitResult,
  readVersionedReviewFile,
  versionedGitReadEnvironment,
  VERSIONED_GIT_READ_OPTIONS,
  type VersionedGitResult,
} from "./versionedTaskReview.ts";
import { pathsOutsideScope } from "./vaultTaskContract.ts";
import type { VersionedTaskRevisionContext } from "./versionedTaskRevision.ts";
import { captureVersionedTaskRevisionSource, captureVersionedTaskRevisionInProgressSource,
  type VersionedTaskRevisionSourceOptions } from "./versionedTaskRevisionSource.ts";

const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const normalized = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
const MAX_FILE = 10_000_000;
const MAX_MANIFEST = 2_000_000;
const MAX_TOTAL = 150_000_000;
const MAX_FILES = 10_000;
const MAX_GIT_PINS = 12;
const MAX_GIT_PIN_BASE64 = 14_000_000;

function check(value: unknown, reason: string): asserts value {
  if (!value) throw Error("Correction snapshot: " + reason);
}

function fields(value: unknown, keys: string[]) {
  check(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).sort().join() === keys.slice().sort().join(), "record fields invalid");
}

export interface CorrectionBeforeSnapshot {
  schema: "negi-model-correction-before/1";
  requestId: string;
  runId: string;
  configSha256: string;
  bindingHash: string;
  result: VersionedGitResult;
  target: TaskApplicationTarget;
  gitPins: Array<{ path: string; bytes: string | null }>;
  files: Array<{ path: string; blobRef: string | null; bytes: number | null }>;
}

export interface ReadCorrectionBeforeOptions {
  /** Status reads authenticate the manifest without loading every raw blob. */
  verifyBlobs?: boolean;
}

function root(ctx: VersionedTaskRevisionContext, id: string) {
  check(isReviewRequestId(id) && id === id.toLowerCase(), "request identity invalid");
  return join(ctx.config.outputDir, "model-corrections", id, "before-files");
}

async function directory(path: string) {
  const entry = await lstat(path);
  check(entry.isDirectory() && !entry.isSymbolicLink() && normalized(await realpath(path)) === normalized(path), "directory alias");
}

async function originalFile(checkout: string, path: string): Promise<Buffer | null> {
  check(applicationPathSafe(path), "file path invalid");
  // Check every existing parent, including deleted files with a missing parent.
  const parts = path.split("/");
  let parent = checkout;
  for (const part of parts.slice(0, -1)) {
    parent = join(parent, part);
    try {
      await directory(parent);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  try {
    return await readVersionedReviewFile(join(checkout, path), MAX_FILE);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function pin(directoryPath: string, name: string, bytes: Buffer) {
  check(bytes.length <= MAX_FILE, "snapshot artifact exceeds bound");
  const path = join(directoryPath, name);
  try {
    const file = await open(path, "wx", 0o600);
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const saved = await readVersionedReviewFile(path, MAX_FILE);
  check(saved.length === bytes.length && hash(saved) === hash(bytes), "immutable snapshot conflicts");
  return `${path}#sha256=${hash(bytes)}`;
}

function git(checkout: string, args: string[]) {
  return execFileSync("git", [...VERSIONED_GIT_READ_OPTIONS, ...args], {
    cwd: checkout,
    env: versionedGitReadEnvironment(),
    encoding: "utf8",
    windowsHide: true,
    timeout: 20_000,
    maxBuffer: 2_000_000,
  });
}

function currentGitRef(checkout: string): string | null {
  try {
    return git(checkout, ["symbolic-ref", "-q", "HEAD"]).trim();
  } catch (error) {
    const failed = error as { status?: number; signal?: string; stderr?: Buffer | string };
    // Git's documented detached-HEAD code is distinct from unknown/timeout.
    if (failed.status === 1 && !failed.signal && !String(failed.stderr ?? "").trim()) return null;
    throw error;
  }
}

function gitDirectories(checkout: string) {
  // Revalidate every read. One rev-parse reports all three values without
  // the repeated synchronous process startup cost of separate commands.
  const values = git(checkout, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "HEAD"])
    .trim().split(/\r?\n/u);
  check(values.length === 3 && values.every(value => value.length > 0), "Git directory metadata invalid");
  return {
    gitDirectory: resolve(values[0]),
    commonDirectory: resolve(values[1]),
    head: values[2],
    ref: currentGitRef(checkout),
  };
}

function canonicalAbsolutePath(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 4096 && isAbsolute(value) &&
    !/[\0\r\n]/u.test(value) && resolve(value) === value;
}

function contained(rootPath: string, childPath: string) {
  const rel = relative(normalized(rootPath), normalized(childPath));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function targetGitPinPaths(target: TaskApplicationTarget, markerIsFile: boolean) {
  const paths = [
    join(target.gitDirectory, "HEAD"),
    join(target.gitDirectory, "index"),
    join(target.commonDirectory, "packed-refs"),
    join(target.commonDirectory, "config"),
    join(target.commonDirectory, "info/attributes"),
    ...(target.ref ? [join(target.commonDirectory, target.ref)] : []),
  ];
  if (markerIsFile) paths.push(join(target.repository, ".git"));
  return [...new Set(paths)];
}

async function validateTarget(ctx: VersionedTaskRevisionContext, target: TaskApplicationTarget) {
  fields(target, ["repository", "gitDirectory", "commonDirectory", "head", "ref", "originalRefKnown", "identitySha256", "gitStateSha256"]);
  check(canonicalAbsolutePath(target.repository) && normalized(target.repository) === normalized(ctx.config.checkout), "snapshot target repository invalid");
  check(canonicalAbsolutePath(target.gitDirectory) && canonicalAbsolutePath(target.commonDirectory), "snapshot target Git directory invalid");
  check(/^[a-f0-9]{40}$/.test(target.head) && target.head === ctx.config.binding.baseSha && target.originalRefKnown === false,
    "snapshot target head invalid");
  check(target.ref === null || typeof target.ref === "string" && target.ref.startsWith("refs/") && applicationPathSafe(target.ref),
    "snapshot target ref invalid");
  check(/^[a-f0-9]{64}$/.test(target.identitySha256) && /^[a-f0-9]{64}$/.test(target.gitStateSha256), "snapshot target hash invalid");

  // The manifest carries authenticated target metadata, but its path fields
  // are still untrusted input. Resolve the registered checkout's Git paths so
  // a forged manifest cannot make the reader open arbitrary disk locations.
  const actual = gitDirectories(ctx.config.checkout);
  check(/^[a-f0-9]{40}$/.test(actual.head) && normalized(actual.gitDirectory) === normalized(target.gitDirectory) &&
    normalized(actual.commonDirectory) === normalized(target.commonDirectory) && actual.head === target.head && actual.ref === target.ref,
    "snapshot target Git identity differs");
  const marker = await lstat(join(ctx.config.checkout, ".git"));
  check(!marker.isSymbolicLink() && (marker.isFile() || marker.isDirectory()), "snapshot Git marker invalid");
  check(normalized(join(ctx.config.checkout, ".git")) === normalized(join(target.repository, ".git")), "snapshot Git marker path invalid");

  const pins = targetGitPinPaths(target, marker.isFile());
  check(pins.length <= MAX_GIT_PINS && pins.every(path => canonicalAbsolutePath(path) &&
    (contained(target.gitDirectory, path) || contained(target.commonDirectory, path) ||
      normalized(path) === normalized(join(target.repository, ".git")))), "snapshot Git pin path invalid");
  return pins;
}

function paths(ctx: VersionedTaskRevisionContext) {
  const runGit = (args: string[]) => git(ctx.config.checkout, args);
  check(!runGit(["ls-files", "--others", "--ignored", "--exclude-standard", "-z"]).length,
    "ignored files require a preservation policy");
  const all = [...new Set((runGit(["ls-files", "--cached", "-z"]) + runGit(["ls-files", "--others", "--exclude-standard", "-z"]))
    .split("\0").filter(Boolean))].sort();
  const selected = all.filter(path => !pathsOutsideScope([path], ctx.contract.scope!.allowedPaths).length);
  check(selected.length <= MAX_FILES && selected.every(applicationPathSafe) &&
    new Set(selected.map(path => path.normalize("NFC").toLowerCase())).size === selected.length,
  "file catalog bound or aliases");
  return selected;
}

function splitArtifactReference(reference: unknown) {
  check(typeof reference === "string", "snapshot reference invalid");
  const at = reference.lastIndexOf("#sha256=");
  check(at > 0 && /^[a-f0-9]{64}$/.test(reference.slice(at + 8)), "snapshot reference invalid");
  return { path: reference.slice(0, at), digest: reference.slice(at + 8) };
}

/** Read a pinned artifact with the larger snapshot file bound. The shared
 * receipt reader intentionally caps generic artifacts at 2 MB; correction
 * blobs retain the 10 MB per-file bound needed for binary preimages. */
async function readPinnedArtifact(rootPath: string, reference: string, limit: number) {
  const parsed = splitArtifactReference(reference);
  const actualRoot = await realpath(rootPath);
  const actual = await realpath(parsed.path);
  const rel = relative(normalized(actualRoot), normalized(actual));
  check(rel && !rel.startsWith("..") && !isAbsolute(rel) && normalized(resolve(parsed.path)) === normalized(actual),
    "snapshot artifact outside storage");
  const bytes = await readVersionedReviewFile(parsed.path, limit);
  check(hash(bytes) === parsed.digest, "snapshot artifact changed");
  return bytes;
}

/** Read one original snapshot row for restore. The row is still untrusted
 * input even after its manifest was authenticated, so bind its artifact to
 * this request's blob directory before reading the 10 MB raw file. */
export async function readCorrectionBeforeBlob(
  ctx: VersionedTaskRevisionContext,
  requestId: string,
  row: CorrectionBeforeSnapshot["files"][number],
): Promise<Buffer | null> {
  const targetRoot = root(ctx, requestId);
  fields(row, ["path", "blobRef", "bytes"]);
  check(applicationPathSafe(row.path), "snapshot blob row path invalid");
  if (row.blobRef === null) {
    check(row.bytes === null, "snapshot deletion metadata invalid");
    return null;
  }
  const byteLength = row.bytes;
  check(typeof row.blobRef === "string" && typeof byteLength === "number" && Number.isSafeInteger(byteLength) &&
    byteLength >= 0 && byteLength <= MAX_FILE, "snapshot blob metadata invalid");
  const blob = splitArtifactReference(row.blobRef);
  check(blob.path === join(targetRoot, "blobs", blob.digest), "snapshot blob identity invalid");
  const bytes = await readPinnedArtifact(ctx.config.outputDir, row.blobRef, MAX_FILE);
  check(bytes.length === byteLength, "snapshot blob length differs");
  return bytes;
}

/** Caller owns the original source/configuration gate; no provider is started. */
export async function captureCorrectionBefore(ctx: VersionedTaskRevisionContext, requestId: string, raw: VersionedGitResult) {
  const result = parseVersionedGitResult(raw);
  const checkout = ctx.config.checkout;
  const target = await captureTaskCorrectionTarget(checkout, result);
  check(result.baseSha === ctx.config.binding.baseSha && !pathsOutsideScope(result.files.map(row => row.path), ctx.contract.scope!.allowedPaths).length,
    "original result scope differs");
  const selected = paths(ctx);
  const gitPins = await taskApplicationGitPins(target);
  const captured: Array<{ path: string; bytes: Buffer | null }> = [];
  let total = 0;
  for (const path of selected) {
    const bytes = await originalFile(checkout, path);
    total += bytes?.length ?? 0;
    check(total <= MAX_TOTAL, "original file bundle exceeds bound");
    captured.push({ path, bytes });
  }
  check(same(paths(ctx), selected) && same(await captureVersionedGitResult(checkout), result) &&
    same(await taskApplicationGitPins(target), gitPins), "source changed during snapshot");
  for (const row of captured) {
    const current = await originalFile(checkout, row.path);
    check(same(current?.toString("base64") ?? null, row.bytes?.toString("base64") ?? null), "original bytes changed during snapshot");
  }

  const targetRoot = root(ctx, requestId);
  await mkdir(targetRoot);
  await directory(targetRoot);
  await mkdir(join(targetRoot, "blobs"));
  await directory(join(targetRoot, "blobs"));
  const files: CorrectionBeforeSnapshot["files"] = [];
  for (const row of captured) {
    files.push({
      path: row.path,
      bytes: row.bytes?.length ?? null,
      blobRef: row.bytes === null ? null : await pin(join(targetRoot, "blobs"), hash(row.bytes), row.bytes),
    });
  }
  const value: CorrectionBeforeSnapshot = {
    schema: "negi-model-correction-before/1",
    requestId,
    runId: ctx.config.runId,
    configSha256: ctx.configSha256,
    bindingHash: ctx.config.binding.hash,
    result,
    target,
    gitPins,
    files,
  };
  const bytes = Buffer.from(JSON.stringify(value) + "\n");
  check(bytes.length <= MAX_MANIFEST, "snapshot manifest exceeds bound");
  const reference = await pin(targetRoot, "manifest.json", bytes);
  check(same(paths(ctx), selected) && same(await captureVersionedGitResult(checkout), result) &&
    same(await taskApplicationGitPins(target), gitPins), "source changed before snapshot publication");
  return reference;
}

/** The enclosing signed request must bind this exact manifest reference. */
export async function readCorrectionBefore(
  ctx: VersionedTaskRevisionContext,
  requestId: string,
  reference: string,
  previousResultSha256: string,
  options: ReadCorrectionBeforeOptions = {},
) {
  const targetRoot = root(ctx, requestId);
  const manifestRef = splitArtifactReference(reference);
  check(manifestRef.path === join(targetRoot, "manifest.json"), "snapshot reference differs");
  check(/^[a-f0-9]{64}$/.test(previousResultSha256), "previous result hash invalid");
  const raw = JSON.parse((await readPinnedArtifact(ctx.config.outputDir, reference, MAX_MANIFEST)).toString("utf8"));
  fields(raw, ["schema", "requestId", "runId", "configSha256", "bindingHash", "result", "target", "gitPins", "files"]);
  const value = raw as CorrectionBeforeSnapshot;
  check(value.schema === "negi-model-correction-before/1" && value.requestId === requestId && value.runId === ctx.config.runId &&
    value.configSha256 === ctx.configSha256 && value.bindingHash === ctx.config.binding.hash &&
    canonicalTaskBindingHash(parseVersionedGitResult(value.result)) === previousResultSha256 &&
    value.result.baseSha === ctx.config.binding.baseSha && Array.isArray(value.files) && value.files.length <= MAX_FILES &&
    Array.isArray(value.gitPins), "snapshot scope invalid");

  const expectedPinPaths = await validateTarget(ctx, value.target);
  check(value.gitPins.length === expectedPinPaths.length && value.gitPins.every((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row) || Object.keys(row).sort().join() !== "bytes,path") return false;
    return row.path === expectedPinPaths[index];
  }), "snapshot Git pin catalog invalid");
  let gitBytes = 0;
  for (const row of value.gitPins) {
    check(row.bytes === null || typeof row.bytes === "string" && row.bytes.length <= MAX_GIT_PIN_BASE64 &&
      row.bytes.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(row.bytes) &&
      Buffer.from(row.bytes, "base64").toString("base64") === row.bytes &&
      Buffer.byteLength(Buffer.from(row.bytes, "base64")) <= MAX_FILE, "snapshot Git pin bytes invalid");
    gitBytes += row.bytes === null ? 0 : Buffer.byteLength(Buffer.from(row.bytes, "base64"));
    check(gitBytes <= MAX_TOTAL, "snapshot Git pin bundle exceeds bound");
  }

  const filePaths = value.files.map(row => row.path);
  check(same(filePaths, [...new Set(filePaths)].sort()) &&
    new Set(filePaths.map(path => path.normalize("NFC").toLowerCase())).size === filePaths.length &&
    filePaths.every(applicationPathSafe) && !pathsOutsideScope(filePaths, ctx.contract.scope!.allowedPaths).length,
  "snapshot file catalog invalid");
  let total = 0;
  for (const row of value.files) {
    fields(row, ["path", "blobRef", "bytes"]);
    if (row.blobRef === null) {
      check(row.bytes === null, "snapshot deletion metadata invalid");
      continue;
    }
    const byteLength = row.bytes;
    check(typeof row.blobRef === "string" && typeof byteLength === "number" && Number.isSafeInteger(byteLength) && byteLength >= 0 && byteLength <= MAX_FILE,
      "snapshot blob metadata invalid");
    const blob = splitArtifactReference(row.blobRef);
    const expectedPath = join(targetRoot, "blobs", blob.digest);
    check(blob.path === expectedPath, "snapshot blob identity invalid");
    total += byteLength;
    check(total <= MAX_TOTAL, "snapshot file bundle exceeds bound");
    if (options.verifyBlobs !== false) {
      await readCorrectionBeforeBlob(ctx, requestId, row);
    }
  }
  check(total <= MAX_TOTAL, "snapshot file bundle exceeds bound");

  // Every result file is replayable from the complete catalog. Deletions are
  // represented by a null row and therefore do not require a raw blob.
  for (const row of value.result.files) {
    const original = value.files.find(file => file.path === row.path);
    check(original && (original.blobRef ? original.blobRef.slice(-64) : null) === row.sha256,
      "original result bytes differ from snapshot");
  }
  return value;
}

/** Only a live host dispatch uses this comparison. Reading a signed snapshot
 * alone never proves that its Git metadata or physical target is still live.
 * The caller separately authenticates result scope and the correction source. */
export async function assertCorrectionDispatchGitUnchanged(ctx: VersionedTaskRevisionContext, requestId: string,
  reference: string, previousResultSha256: string, liveResult: VersionedGitResult, turnMayHaveStarted: boolean) {
  const snapshot = await readCorrectionBefore(ctx, requestId, reference, previousResultSha256, { verifyBlobs: false });
  if (!turnMayHaveStarted) check(same(liveResult, snapshot.result), "live correction result changed before turn");
  const target = await captureTaskCorrectionTarget(ctx.config.checkout, liveResult);
  await assertDispatchGitTarget(snapshot, target, liveResult, turnMayHaveStarted);
}
async function assertDispatchGitTarget(snapshot: CorrectionBeforeSnapshot, target: TaskApplicationTarget,
  liveResult: VersionedGitResult, turnMayHaveStarted: boolean) {
  if (!turnMayHaveStarted) check(same(liveResult, snapshot.result), "live correction result changed before turn");
  check(target.identitySha256 === snapshot.target.identitySha256 && target.head === snapshot.target.head &&
    target.ref === snapshot.target.ref && normalized(target.gitDirectory) === normalized(snapshot.target.gitDirectory) &&
    normalized(target.commonDirectory) === normalized(snapshot.target.commonDirectory), "live correction Git target changed");
  check(same(await taskApplicationGitPins(target), snapshot.gitPins), "live correction Git metadata changed");
  if (!turnMayHaveStarted) check(same(target, snapshot.target), "live correction Git state changed before turn");
  check(same(await taskApplicationGitPins(target), snapshot.gitPins), "live correction Git metadata changed during verification");
}

/** Authenticate the complete Task/Review/feedback/owner/scheduler source and
 * its scoped result, then bracket real metadata with a second actual Git
 * result capture. Only the redundant third capture is omitted. A temporary
 * foreign checkout/result cannot be mixed with the original target's pins.
 * No caller callback, cached proof or supplied result replaces a live read. */
export async function captureCorrectionDispatchSource(options: VersionedTaskRevisionSourceOptions, requestId: string,
  reference: string, previousResultSha256: string, turnMayHaveStarted: boolean) {
  const ctx = { config: options.runner.config, configSha256: options.runner.configSha256,
    title: options.title, contract: options.runner.contract };
  const snapshot = await readCorrectionBefore(ctx, requestId, reference, previousResultSha256, { verifyBlobs: false });
  const current = turnMayHaveStarted ? await captureVersionedTaskRevisionInProgressSource(options) :
    await captureVersionedTaskRevisionSource(options, false);
  const target = await captureTaskCorrectionDispatchTarget(ctx.config.checkout);
  check(same(await captureVersionedGitResult(ctx.config.checkout), current.result), "live correction result changed during target verification");
  await assertDispatchGitTarget(snapshot, target, current.result, turnMayHaveStarted);
  return current;
}
