// Task3 worktrees are materialized from immutable Git blobs. The continuation
// reader checks the committed baseline of an explicitly configured repository.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as fsConstants, type BigIntStats } from "node:fs";
import { lstat, mkdir, open, opendir, realpath, readdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import { masterStorageChildEnv } from "./masterStorageGuard.ts";
import { task3SnapshotIndexDigest } from "./task3GitIndex.ts";

export interface Task3GitTreeEntry { path: string; mode: "100644" | "100755"; oid: string }
type WorktreeFile = { oid: string; mode: Task3GitTreeEntry["mode"]; size: number; sha256: string | null };
export type Task3WorktreeDelta = { path: string; before: Task3GitTreeEntry | null; after: WorktreeFile | null };
export type Task3CheckoutKind = "linked" | "self-contained-shallow";

const MAX_TREE_ENTRIES = 10_000;
const MAX_TREE_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_TREE_PATH_BYTES = 4_096;
const MAX_TOTAL_PATH_BYTES = 6 * 1024 * 1024;
const MAX_PATH_DEPTH = 64;
const MAX_COMPONENT_LENGTH = 255;
const MAX_BLOB_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BLOB_BYTES = 128 * 1024 * 1024;
const MAX_SCAN_NODES = 30_000;
const SCAN_FILE_BATCH = 4;
const MAX_METADATA_BYTES = 4_096;
const MAX_GIT_OUTPUT_BYTES = 64 * 1024;
const MAX_GIT_ERROR_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 30_000;
const CAT_FILE_TIMEOUT_MS = 120_000;
const OID_PATTERN = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

function check(value: unknown, reason: string): asserts value {
  if (!value) throw new Error("Task3 Git: " + reason);
}

function pathKey(path: string): string {
  const normalized = resolve(path);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function samePath(left: string, right: string): boolean {
  return pathKey(left) === pathKey(right);
}

function isInside(root: string, target: string): boolean {
  const child = relative(root, target);
  return child === "" || (child !== ".." && !child.startsWith(".." + sep) && !isAbsolute(child));
}

function disjoint(left: string, right: string): boolean {
  return !isInside(left, right) && !isInside(right, left);
}

function gitEnvironment(readHostConfig = false): NodeJS.ProcessEnv {
  const env = { ...masterStorageChildEnv() };
  for (const name of Object.keys(env)) if (name.toUpperCase().startsWith("GIT_")) delete env[name];
  if (!readHostConfig) {
    env.GIT_CONFIG_NOSYSTEM = "1";
    env.GIT_CONFIG_GLOBAL = process.platform === "win32" ? "NUL" : "/dev/null";
  }
  env.GIT_OPTIONAL_LOCKS = "0";
  env.GIT_NO_LAZY_FETCH = "1";
  env.GIT_TERMINAL_PROMPT = "0";
  return env;
}

function gitArguments(cwd: string, args: readonly string[], hooksRoot?: string): string[] {
  const result = [
    "--no-replace-objects", "--literal-pathspecs", "--no-optional-locks",
    "-c", "core.fsmonitor=false",
    "-c", "core.sparseCheckout=false",
    "-c", "index.sparse=false",
    "-c", "submodule.recurse=false",
    "-c", "protocol.allow=never",
    "-c", "gc.auto=0",
    "-c", "maintenance.auto=false",
  ];
  if (hooksRoot !== undefined) result.push("-c", "core.hooksPath=" + hooksRoot);
  result.push("-C", cwd, ...args);
  return result;
}

interface GitResult { stdout: Buffer; stderr: Buffer }

async function runGit(cwd: string, args: readonly string[], options: {
  maxStdout?: number; hooksRoot?: string; timeoutMs?: number; readHostConfig?: true; input?: Buffer;
} = {}): Promise<GitResult> {
  check(!options.readHostConfig || args[0] === "config" && args.includes("--get-regexp"), "host Git config is query-only");
  const child = spawn("git", gitArguments(cwd, args, options.hooksRoot), {
    cwd, env: gitEnvironment(options.readHostConfig), windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
  const stdout: Buffer[] = [], stderr: Buffer[] = [];
  let stdoutBytes = 0, stderrBytes = 0, failure: Error | undefined, timedOut = false;
  const fail = (reason: string) => {
    if (!failure) failure = new Error("Task3 Git: " + reason);
    try { child.kill(); } catch { /* wait for close below */ }
  };
  child.stdout.on("data", (chunk: Buffer) => {
    if (failure) return;
    stdoutBytes += chunk.length;
    if (stdoutBytes > (options.maxStdout ?? MAX_GIT_OUTPUT_BYTES)) { fail("Git output exceeds bound"); return; }
    stdout.push(chunk);
  });
  child.stderr.on("data", (chunk: Buffer) => {
    if (failure) return;
    stderrBytes += chunk.length;
    if (stderrBytes > MAX_GIT_ERROR_BYTES) { fail("Git error output exceeds bound"); return; }
    stderr.push(chunk);
  });
  child.on("error", () => { if (!failure) failure = new Error("Task3 Git: could not start Git"); });
  child.stdin.on("error", () => fail("Git input failed"));
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolveClose => {
    child.once("close", (code, signal) => resolveClose({ code, signal }));
  });
  const timer = setTimeout(() => { timedOut = true; fail("Git command timed out"); }, options.timeoutMs ?? GIT_TIMEOUT_MS);
  child.stdin.end(options.input);
  const result = await closed;
  clearTimeout(timer);
  if (failure) throw failure;
  if (timedOut) throw new Error("Task3 Git: Git command timed out");
  if (result.code !== 0 && !(options.readHostConfig && result.code === 1 && stdoutBytes === 0 && stderrBytes === 0)) {
    const detail = Buffer.concat(stderr).toString("utf8").slice(0, 1_000).trim();
    throw new Error("Task3 Git: Git command failed" + (detail ? ": " + detail : ""));
  }
  return { stdout: Buffer.concat(stdout, stdoutBytes), stderr: Buffer.concat(stderr, stderrBytes) };
}

async function continuationLineEndings(repository: string) {
  const { stdout } = await runGit(repository, ["config", "--null", "--get-regexp", "^core\\.(autocrlf|eol|safecrlf)$"], { readHostConfig: true });
  const result = new Map<string, string>();
  for (const entry of stdout.toString("utf8").split("\0").filter(Boolean)) {
    const newline = entry.indexOf("\n"), key = newline < 0 ? entry : entry.slice(0, newline);
    const value = (newline < 0 ? "true" : entry.slice(newline + 1)).trim().toLowerCase();
    const boolean = /^(?:true|false|yes|no|on|off|0|1)$/;
    check(key === "core.autocrlf" ? value === "input" || boolean.test(value) :
      key === "core.safecrlf" ? value === "warn" || boolean.test(value) :
      key === "core.eol" && /^(?:lf|crlf|native)$/.test(value), "continuation Git line-ending configuration invalid");
    result.set(key, value);
  }
  return [...result].flatMap(([key, value]) => ["-c", key + "=" + value]);
}

function decodeUtf8(bytes: Buffer, reason: string): string {
  const text = bytes.toString("utf8");
  check(Buffer.from(text, "utf8").equals(bytes), reason);
  return text;
}

function oneGitLine(bytes: Buffer, reason: string): string {
  return gitLines(bytes, 1, reason)[0]!;
}

function gitLines(bytes: Buffer, count: number, reason: string): string[] {
  const text = decodeUtf8(bytes, reason);
  check(text.endsWith("\n"), reason);
  const lines = text.split(/\r?\n/).slice(0, -1);
  check(lines.length === count && lines.every(line => !/[\r\0]/.test(line)), reason);
  return lines;
}

async function canonicalDirectory(path: string, reason: string): Promise<{ path: string; identity: string }> {
  const target = resolve(path);
  check(!/[\x00-\x1f\x7f]/.test(target), reason);
  const entry = await lstat(target, { bigint: true });
  check(entry.isDirectory() && !entry.isSymbolicLink(), reason);
  const canonical = await realpath(target);
  check(samePath(target, canonical), reason);
  const after = await lstat(target, { bigint: true });
  check(directoryIdentity(entry) === directoryIdentity(after), reason);
  return { path: canonical, identity: directoryIdentity(after) };
}

function directoryIdentity(info: { dev: bigint; ino: bigint; mode: bigint }): string {
  return [info.dev, info.ino, info.mode].map(String).join(":");
}

function directoryObjectIdentity(info: { dev: bigint; ino: bigint }): string {
  return [info.dev, info.ino].map(String).join(":");
}

function fileIdentity(info: { dev: bigint; ino: bigint; mode: bigint; size: bigint; nlink: bigint; mtimeNs: bigint; ctimeNs: bigint }): string {
  return [info.dev, info.ino, info.mode, info.size, info.nlink, info.mtimeNs, info.ctimeNs].map(String).join(":");
}

async function checkGitRootLocation(root: string, baseSha: string, extra?: "common" | "tree") {
  validBaseSha(baseSha);
  const args = ["rev-parse", "--show-toplevel", "--is-inside-work-tree"];
  if (extra === "common") args.push("--path-format=absolute", "--git-common-dir");
  if (extra === "tree") args.push(baseSha + "^{tree}");
  args.push("--verify", "--end-of-options", baseSha + "^{commit}");
  const lines = gitLines((await runGit(root, args)).stdout,
    extra ? 4 : 3, "repository top-level or type is invalid");
  const [topLine, inside] = lines;
  const top = resolve(topLine!);
  const actualTop = await realpath(top);
  check(samePath(root, top) && samePath(top, actualTop), "repository top-level differs");
  check(inside === "true", "repository is not a worktree");
  check(lines.at(-1) === baseSha, "base is not the supplied full commit identifier");
  return extra ? lines[2] : undefined;
}

async function gitRoot(repository: string, baseSha: string): Promise<string> {
  const root = (await canonicalDirectory(repository, "repository must be a canonical directory")).path;
  await checkGitRootLocation(root, baseSha);
  return root;
}

function validBaseSha(baseSha: string): void {
  check(typeof baseSha === "string" && OID_PATTERN.test(baseSha), "base commit identifier is invalid");
}

export async function readTask3ContinuationHead(repository: string, originalBase: string) {
  const root = await gitRoot(repository, originalBase);
  const head = oneGitLine((await runGit(root, ["rev-parse", "--verify", "HEAD"])).stdout, "continuation HEAD is invalid");
  validBaseSha(head);
  await runGit(root, ["merge-base", "--is-ancestor", originalBase, head]);
  const config = (await runGit(root, ["config", "--null", "--name-only", "--list"])).stdout.toString("utf8").split("\0");
  check(!config.some(key => /^filter\..+\.(clean|process)$/is.test(key)), "continuation repository config contains executable filters");
  const index = (await runGit(root, ["ls-files", "--stage", "-v", "-z"], { maxStdout: MAX_TREE_OUTPUT_BYTES })).stdout.toString("utf8").split("\0");
  check(index.every(row => row === "" || /^H (?:100644|100755) /.test(row)), "continuation repository has unsupported index entries");
  await runGit(root, ["diff-index", "--cached", "--quiet", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", head, "--"]);
  const lineEndings = await continuationLineEndings(root);
  check(!(await runGit(root, [...lineEndings, "status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=all"])).stdout.length,
    "continuation repository has local changes");
  return head;
}

function foldedComponent(value: string): string {
  return value.normalize("NFC").toLowerCase();
}

function validateComponent(component: string, allowGitSegment: boolean): void {
  check(component.length > 0 && component.length <= MAX_COMPONENT_LENGTH && component !== "." && component !== "..",
    "path component is invalid");
  check(!component.includes("\uFFFD") && !/[\x00-\x1f\x7f\\/:*?"<>|]/.test(component), "path component contains an unsafe character");
  check(!/[ .]$/.test(component), "path component has a Windows alias");
  check(!/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?$/i.test(component), "path component is reserved on Windows");
  check(allowGitSegment || foldedComponent(component) !== ".git", "Git metadata path is forbidden");
}

function validateRelativePath(path: string, allowGitSegment = false): string[] {
  check(typeof path === "string" && path.length > 0 && path.length <= MAX_TREE_PATH_BYTES && Buffer.byteLength(path, "utf8") <= MAX_TREE_PATH_BYTES,
    "tree path exceeds bound");
  check(!path.startsWith("/") && !path.startsWith("\\") && !/^[A-Za-z]:/.test(path), "tree path is absolute");
  check(!path.includes("\\"), "tree path separator is invalid");
  const components = path.split("/");
  check(components.length <= MAX_PATH_DEPTH, "tree path depth exceeds bound");
  for (const component of components) validateComponent(component, allowGitSegment);
  return components;
}

interface PathRegistry { folded: Map<string, string>; files: Set<string>; directories: Set<string> }
function newPathRegistry(): PathRegistry { return { folded: new Map(), files: new Set(), directories: new Set() }; }

function registerPath(registry: PathRegistry, path: string, directory: boolean, allowGitSegment = false): void {
  const components = validateRelativePath(path, allowGitSegment);
  let prefix = "";
  for (let index = 0; index < components.length; index++) {
    prefix = prefix ? prefix + "/" + components[index] : components[index]!;
    const folded = prefix.split("/").map(foldedComponent).join("/");
    const prior = registry.folded.get(folded);
    check(prior === undefined || prior === prefix, "case or Unicode path alias detected");
    registry.folded.set(folded, prefix);
    const isDirectory = directory || index < components.length - 1;
    if (isDirectory) {
      check(!registry.files.has(prefix), "file and directory paths collide");
      registry.directories.add(prefix);
    } else {
      check(!registry.directories.has(prefix) && !registry.files.has(prefix), "file and directory paths collide");
      registry.files.add(prefix);
    }
  }
}

function validateTreeEntries(entries: readonly Task3GitTreeEntry[], oidLength?: number): Task3GitTreeEntry[] {
  check(Array.isArray(entries) && entries.length <= MAX_TREE_ENTRIES, "tree entry count exceeds bound");
  const result: Task3GitTreeEntry[] = [];
  const registry = newPathRegistry();
  let pathBytes = 0;
  for (const candidate of entries) {
    check(candidate !== null && typeof candidate === "object", "tree entry is invalid");
    const entry = candidate as Task3GitTreeEntry;
    check((entry.mode === "100644" || entry.mode === "100755") && typeof entry.oid === "string" && OID_PATTERN.test(entry.oid),
      "unsupported tree mode or object identifier");
    if (oidLength !== undefined) check(entry.oid.length === oidLength, "tree object format differs from base");
    registerPath(registry, entry.path, false);
    pathBytes += Buffer.byteLength(entry.path, "utf8");
    check(pathBytes <= MAX_TOTAL_PATH_BYTES, "tree paths exceed aggregate bound");
    result.push({ path: entry.path, mode: entry.mode, oid: entry.oid });
  }
  return result;
}

function parseTree(output: Buffer, baseSha: string): Task3GitTreeEntry[] {
  check(output.length <= MAX_TREE_OUTPUT_BYTES, "base tree listing exceeds bound");
  check(output.length === 0 || output[output.length - 1] === 0, "base tree listing is truncated");
  const entries: Task3GitTreeEntry[] = [];
  let start = 0, pathBytes = 0;
  while (start < output.length) {
    const end = output.indexOf(0, start);
    check(end >= 0, "base tree listing is truncated");
    const row = output.subarray(start, end), tab = row.indexOf(9);
    check(tab > 0, "base tree row is invalid");
    const metadata = row.subarray(0, tab).toString("ascii");
    const match = /^(100644|100755) blob ([a-f0-9]{40}|[a-f0-9]{64})$/.exec(metadata);
    check(match !== null && match[2]!.length === baseSha.length, "base tree contains an unsupported mode or object type");
    const path = decodeUtf8(row.subarray(tab + 1), "base tree path is not UTF-8");
    const entry = { mode: match[1] as "100644" | "100755", oid: match[2]!, path };
    validateRelativePath(path);
    pathBytes += Buffer.byteLength(path, "utf8");
    check(pathBytes <= MAX_TOTAL_PATH_BYTES, "base tree paths exceed aggregate bound");
    entries.push(entry);
    check(entries.length <= MAX_TREE_ENTRIES, "base tree entry count exceeds bound");
    start = end + 1;
  }
  return validateTreeEntries(entries, baseSha.length);
}

export async function task3GitBaseTree(repository: string, baseSha: string): Promise<Task3GitTreeEntry[]> {
  const root = await gitRoot(repository, baseSha);
  const listing = await runGit(root, ["ls-tree", "-r", "-z", "--full-tree", baseSha], { maxStdout: MAX_TREE_OUTPUT_BYTES });
  return parseTree(listing.stdout, baseSha);
}

async function directoryIsEmpty(path: string): Promise<boolean> {
  const directory = await opendir(path);
  try { return (await directory.read()) === null; }
  finally { await directory.close().catch(() => undefined); }
}

async function canonicalDestination(path: string): Promise<{ path: string; parent: string; parentIdentity: string }> {
  const target = resolve(path), parent = dirname(target), name = target.slice(parent.length + (parent.endsWith(sep) ? 0 : 1));
  validateComponent(name, false);
  const parentPin = await canonicalDirectory(parent, "checkout parent must be canonical");
  const canonicalTarget = join(parentPin.path, name);
  check(target === canonicalTarget, "checkout path is not canonical");
  try { await lstat(canonicalTarget); throw new Error("Task3 Git: checkout path already exists"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return { path: canonicalTarget, parent: parentPin.path, parentIdentity: parentPin.identity };
}

async function canonicalEmptyHooksRoot(path: string): Promise<{ path: string; identity: string }> {
  const pin = await canonicalDirectory(path, "hooks root must be canonical");
  check(await directoryIsEmpty(pin.path), "hooks root must be empty");
  return pin;
}

function identityFromStats(info: { dev: bigint; ino: bigint; mode: bigint }): string {
  return [info.dev, info.ino, info.mode].map(String).join(":");
}

async function ensureDirectory(root: string, components: readonly string[]): Promise<void> {
  let current = root;
  for (const component of components) {
    current = join(current, component);
    try {
      const before = await lstat(current, { bigint: true });
      check(before.isDirectory() && !before.isSymbolicLink(), "materialization parent is not a real directory");
      check(samePath(current, await realpath(current)), "materialization parent is aliased");
      check(identityFromStats(before) === identityFromStats(await lstat(current, { bigint: true })), "materialization directory changed");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      try { await mkdir(current); }
      catch (createError) {
        if ((createError as NodeJS.ErrnoException).code !== "EEXIST") throw createError;
      }
      const created = await lstat(current, { bigint: true });
      check(created.isDirectory() && !created.isSymbolicLink() && samePath(current, await realpath(current)),
        "materialization directory could not be created safely");
    }
  }
}

type WritableFile = Awaited<ReturnType<typeof open>>;
interface ActiveBlob {
  entry: Task3GitTreeEntry; filename: string; handle: WritableFile; hash: ReturnType<typeof createHash>;
  size: number; written: number;
}

class BatchBlobMaterializer {
  private pending: Buffer = Buffer.alloc(0);
  private nextEntry = 0;
  private current: ActiveBlob | undefined;
  private separator = false;
  private totalBytes = 0;

  constructor(private readonly checkout: string, private readonly entries: readonly Task3GitTreeEntry[]) {}

  async push(chunk: Buffer): Promise<void> {
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    let offset = 0;
    while (offset < this.pending.length) {
      if (this.current === undefined) {
        if (this.separator) {
          check(this.pending[offset] === 10, "cat-file blob separator is invalid");
          offset++;
          this.separator = false;
          continue;
        }
        const end = this.pending.indexOf(10, offset);
        if (end < 0) {
          check(this.pending.length - offset <= 256, "cat-file header exceeds bound");
          break;
        }
        await this.beginBlob(this.pending.subarray(offset, end));
        offset = end + 1;
        continue;
      }
      const blob = this.current;
      const remaining = blob.size - blob.written;
      if (remaining === 0) {
        await this.finishBlob(blob);
        continue;
      }
      const count = Math.min(remaining, this.pending.length - offset);
      const slice = this.pending.subarray(offset, offset + count);
      blob.hash.update(slice);
      await writeAll(blob.handle, slice);
      blob.written += count;
      offset += count;
      if (blob.written === blob.size) {
        await this.finishBlob(blob);
        this.separator = true;
      }
    }
    this.pending = this.pending.subarray(offset);
  }

  private async beginBlob(header: Buffer): Promise<void> {
    check(this.nextEntry < this.entries.length, "cat-file returned an extra object");
    const text = header.toString("ascii"), match = /^([a-f0-9]{40}|[a-f0-9]{64}) blob ([0-9]+)$/.exec(text);
    const entry = this.entries[this.nextEntry]!;
    check(match !== null && match[1] === entry.oid, "cat-file object header differs from the approved tree");
    const size = Number(match[2]);
    check(Number.isSafeInteger(size) && size >= 0 && size <= MAX_BLOB_BYTES, "blob exceeds per-file bound");
    this.totalBytes += size;
    check(this.totalBytes <= MAX_TOTAL_BLOB_BYTES, "base tree blobs exceed aggregate bound");
    const parts = entry.path.split("/");
    await ensureDirectory(this.checkout, parts.slice(0, -1));
    const filename = join(this.checkout, ...parts);
    const noFollow = fsConstants.O_NOFOLLOW ?? 0;
    const handle = await open(filename, fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | noFollow,
      entry.mode === "100755" ? 0o755 : 0o644);
    try {
      const info = await handle.stat({ bigint: true });
      check(info.isFile() && info.nlink === 1n && info.size === 0n, "materialized file was not created exclusively");
      const hash = createHash(entry.oid.length === 64 ? "sha256" : "sha1");
      hash.update(Buffer.from("blob " + String(size) + "\0", "ascii"));
      this.current = { entry, filename, handle, hash, size, written: 0 };
      this.nextEntry++;
      if (size === 0) {
        await this.finishBlob(this.current);
        this.separator = true;
      }
    } catch (error) {
      await handle.close().catch(() => undefined);
      throw error;
    }
  }

  private async finishBlob(blob: ActiveBlob): Promise<void> {
    check(blob.written === blob.size && blob.hash.digest("hex") === blob.entry.oid, "blob bytes do not match the approved object");
    try {
      await blob.handle.chmod(blob.entry.mode === "100755" ? 0o755 : 0o644);
      await blob.handle.sync();
      const opened = await blob.handle.stat({ bigint: true });
      const named = await lstat(blob.filename, { bigint: true });
      check(opened.isFile() && named.isFile() && !named.isSymbolicLink() && opened.nlink === 1n && named.nlink === 1n &&
        fileIdentity(opened) === fileIdentity(named) && samePath(blob.filename, await realpath(blob.filename)),
      "materialized file identity changed");
    } finally {
      await blob.handle.close();
      this.current = undefined;
    }
  }

  end(): void {
    check(this.nextEntry === this.entries.length && this.current === undefined && !this.separator && this.pending.length === 0,
      "cat-file output ended before the approved tree was complete");
  }

  async abort(): Promise<void> {
    if (this.current) {
      await this.current.handle.close().catch(() => undefined);
      this.current = undefined;
    }
  }
}

async function writeAll(handle: WritableFile, bytes: Buffer): Promise<void> {
  let offset = 0;
  while (offset < bytes.length) {
    const result = await handle.write(bytes, offset, bytes.length - offset, null);
    check(result.bytesWritten > 0, "materialized blob write made no progress");
    offset += result.bytesWritten;
  }
}

async function consumeCatFileOutput(stream: Readable, checkout: string,
  entries: readonly Task3GitTreeEntry[]): Promise<void> {
  const materializer = new BatchBlobMaterializer(checkout, entries);
  try {
    for await (const value of stream) await materializer.push(Buffer.from(value as Buffer));
    materializer.end();
  } catch (error) {
    await materializer.abort();
    throw error;
  }
}

async function runCatFile(repository: string, checkout: string, entries: readonly Task3GitTreeEntry[], hooksRoot: string): Promise<void> {
  if (entries.length === 0) return;
  const child = spawn("git", gitArguments(repository, ["cat-file", "--batch"], hooksRoot), {
    cwd: repository, env: gitEnvironment(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
  let failure: Error | undefined, stderrBytes = 0, timedOut = false;
  const stderr: Buffer[] = [];
  let signalFailure: (error: Error) => void = () => undefined;
  const failureSignal = new Promise<Error>(resolveFailure => { signalFailure = resolveFailure; });
  const fail = (error: Error) => {
    if (failure) return;
    failure = error;
    signalFailure(error);
    try { child.kill(); } catch { /* wait for close below */ }
  };
  child.stderr.on("data", (chunk: Buffer) => {
    if (failure) return;
    stderrBytes += chunk.length;
    if (stderrBytes > MAX_GIT_ERROR_BYTES) { fail(new Error("Task3 Git: cat-file error output exceeds bound")); return; }
    stderr.push(chunk);
  });
  child.on("error", () => fail(new Error("Task3 Git: could not start cat-file")));
  child.stdin.on("error", () => fail(new Error("Task3 Git: cat-file input closed unexpectedly")));
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolveClose => {
    child.once("close", (code, signal) => resolveClose({ code, signal }));
  });
  const timer = setTimeout(() => { timedOut = true; fail(new Error("Task3 Git: cat-file timed out")); }, CAT_FILE_TIMEOUT_MS);
  const consuming = consumeCatFileOutput(child.stdout, checkout, entries);
  const consumption = consuming.then(() => ({ ok: true as const }), error => ({ ok: false as const, error }));
  try {
    for (const entry of entries) {
      if (failure) throw failure;
      const accepted = child.stdin.write(entry.oid + "\n", "ascii");
      if (!accepted) {
        const outcome = await Promise.race([
          new Promise<{ kind: "drain" }>((resolveDrain, rejectDrain) => {
            child.stdin.once("drain", () => resolveDrain({ kind: "drain" }));
            child.stdin.once("error", rejectDrain);
          }),
          consumption.then(result => ({ kind: "consume" as const, result })),
          failureSignal.then(error => ({ kind: "failure" as const, error })),
        ]);
        if (outcome.kind === "failure") throw outcome.error;
        if (outcome.kind === "consume") {
          if (!outcome.result.ok) throw outcome.result.error;
          check(false, "cat-file ended before all objects were requested");
        }
      }
    }
    child.stdin.end();
    const result = await consumption;
    if (!result.ok) throw result.error;
    const closedResult = await closed;
    clearTimeout(timer);
    if (failure) throw failure;
    if (timedOut) throw new Error("Task3 Git: cat-file timed out");
    if (closedResult.code !== 0) {
      const detail = Buffer.concat(stderr).toString("utf8").slice(0, 1_000).trim();
      throw new Error("Task3 Git: cat-file failed" + (detail ? ": " + detail : ""));
    }
  } catch (error) {
    try { child.stdin.destroy(); child.kill(); } catch { /* wait for close below */ }
    await closed;
    await consuming.catch(() => undefined);
    clearTimeout(timer);
    throw error;
  }
}

async function verifyDirectoryPin(path: string, expectedIdentity: string): Promise<void> {
  const before = await lstat(path, { bigint: true });
  check(before.isDirectory() && !before.isSymbolicLink() && directoryIdentity(before) === expectedIdentity &&
    path === await realpath(path), "captured directory identity changed");
  const after = await lstat(path, { bigint: true });
  check(directoryIdentity(after) === expectedIdentity, "captured directory changed during inspection");
}

async function directoryPins(paths: readonly string[]): Promise<Array<{ path: string; identity: string }>> {
  const unique = new Map<string, string>();
  for (const supplied of paths) {
    let current = resolve(supplied);
    while (true) {
      const key = pathKey(current);
      if (!unique.has(key)) unique.set(key, current);
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  const rows: Array<{ path: string; identity: string }> = [];
  const identities = new Map<string, string>();
  for (const path of [...unique.values()].sort()) {
    const pin = await canonicalDirectory(path, "worktree ancestry contains a directory alias");
    const objectIdentity = directoryObjectIdentity(await lstat(pin.path, { bigint: true }));
    const prior = identities.get(objectIdentity);
    check(prior === undefined || samePath(prior, pin.path), "worktree ancestry contains a directory identity alias");
    identities.set(objectIdentity, pin.path);
    rows.push({ path: pin.path, identity: pin.identity });
  }
  return rows;
}

async function stableMetadataFile(path: string): Promise<{ path: string; identity: string; sha256: string; text: string }> {
  const before = await lstat(path, { bigint: true });
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size <= BigInt(MAX_METADATA_BYTES),
    "worktree metadata file is unsafe or oversized");
  check(samePath(path, await realpath(path)), "worktree metadata file is aliased");
  const file = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const openedBefore = await file.stat({ bigint: true });
    check(fileIdentity(openedBefore) === fileIdentity(before), "worktree metadata changed before read");
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const read = await file.read(bytes, offset, bytes.length - offset, offset);
      if (read.bytesRead === 0) break;
      offset += read.bytesRead;
    }
    check(offset === Number(before.size), "worktree metadata file size changed");
    const content = bytes.subarray(0, offset), after = await file.stat({ bigint: true });
    const named = await lstat(path, { bigint: true });
    check(fileIdentity(after) === fileIdentity(before) && fileIdentity(named) === fileIdentity(before) &&
      named.isFile() && !named.isSymbolicLink() && named.nlink === 1n && samePath(path, await realpath(path)),
    "worktree metadata changed during read");
    return { path, identity: fileIdentity(after), sha256: createHash("sha256").update(content).digest("hex"),
      text: decodeUtf8(content, "worktree metadata is not UTF-8") };
  } finally { await file.close(); }
}

function metadataLine(text: string, reason: string): string {
  check(text.length <= MAX_METADATA_BYTES && !/[\0\x01-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text), reason);
  const line = text.endsWith("\r\n") ? text.slice(0, -2) : text.endsWith("\n") ? text.slice(0, -1) : text;
  check(line.length > 0 && !/[\r\n]/.test(line), reason);
  return line;
}

function referencedPath(base: string, value: string, reason: string): string {
  check(value.length > 0 && !/[\0\r\n]/.test(value), reason);
  return resolve(base, value);
}

export interface Task3GitWorktreePins {
  directories: readonly { path: string; identity: string }[];
  files: readonly { path: string; identity: string; sha256: string }[];
  commonDirectory: string; gitDirectory: string;
}

async function worktreeSourceLocation(repository: string, baseSha: string) {
  const source = (await canonicalDirectory(repository, "repository must be a canonical directory")).path;
  const commonLine = await checkGitRootLocation(source, baseSha, "common");
  const sourceCommon = (await canonicalDirectory(resolve(commonLine!), "source common directory is invalid")).path;
  return { source, sourceCommon };
}

async function worktreeTargetLocation(checkout: string, baseSha: string, sourceCommon: string) {
  const targetPin = await canonicalDirectory(checkout, "checkout must be a canonical directory");
  const target = targetPin.path;
  check(resolve(checkout) === target, "checkout spelling is not canonical");
  const [topLine, commonLine, gitLine, head, branch] = gitLines((await runGit(target,
    ["rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir", "--absolute-git-dir", "HEAD", "--abbrev-ref", "HEAD"])).stdout,
    5, "checkout Git identity is invalid");
  const top = resolve(topLine!);
  check(samePath(top, target) && samePath(await realpath(top), target), "checkout is not its own Git top-level");
  const commonDirectory = (await canonicalDirectory(resolve(commonLine!), "checkout common directory is invalid")).path;
  check(samePath(commonDirectory, sourceCommon), "checkout is attached to another Git repository");
  const gitDirectory = (await canonicalDirectory(resolve(gitLine!), "checkout Git directory is invalid")).path;
  check(samePath(dirname(gitDirectory), join(commonDirectory, "worktrees")), "checkout Git directory is not directly under common worktrees");
  check(head === baseSha && branch === "HEAD", "checkout is not detached at the approved base");
  return { target, commonDirectory, gitDirectory };
}

async function assertWorktreePins({ directories, files }: Pick<Task3GitWorktreePins, "directories" | "files">) {
  for (const directory of directories) await verifyDirectoryPin(directory.path, directory.identity);
  for (const file of files) {
    const refreshed = await stableMetadataFile(file.path);
    check(refreshed.identity === file.identity && refreshed.sha256 === file.sha256, "worktree metadata pin changed during capture");
  }
}

export async function captureTask3GitWorktree(repository: string, checkout: string, baseSha: string): Promise<Task3GitWorktreePins> {
  const { source, sourceCommon } = await worktreeSourceLocation(repository, baseSha);
  const { target, commonDirectory, gitDirectory } = await worktreeTargetLocation(checkout, baseSha, sourceCommon);

  const gitFile = join(target, ".git"), gitFilePin = await stableMetadataFile(gitFile);
  const gitMarker = metadataLine(gitFilePin.text, "checkout .git pointer is invalid");
  check(gitMarker.startsWith("gitdir: "), "checkout .git pointer is invalid");
  const backlink = (await stableMetadataFile(join(gitDirectory, "gitdir")));
  const commonPointer = await stableMetadataFile(join(gitDirectory, "commondir"));
  const headFile = await stableMetadataFile(join(gitDirectory, "HEAD"));
  const gitPointerPath = referencedPath(target, gitMarker.slice("gitdir: ".length), "checkout .git pointer is invalid");
  const backlinkPath = referencedPath(gitDirectory, metadataLine(backlink.text, "worktree backlink is invalid"), "worktree backlink is invalid");
  const commonPointerPath = referencedPath(gitDirectory, metadataLine(commonPointer.text, "common directory pointer is invalid"),
    "common directory pointer is invalid");
  check(samePath(gitPointerPath, gitDirectory) && samePath(backlinkPath, gitFile) &&
    samePath(commonPointerPath, commonDirectory) && metadataLine(headFile.text, "worktree HEAD file is invalid") === baseSha,
  "worktree Git metadata backlinks differ");

  const directories = await directoryPins([dirname(source), source, dirname(target), target, commonDirectory, join(commonDirectory, "worktrees"), gitDirectory]);
  const files = [gitFilePin, backlink, commonPointer, headFile].map(row => ({
    path: row.path, identity: row.identity, sha256: row.sha256,
  }));
  await assertWorktreePins({ directories, files });
  const [finalHead, finalCommonLine] = gitLines((await runGit(target,
    ["rev-parse", "HEAD", "--path-format=absolute", "--git-common-dir"])).stdout, 2, "checkout Git identity changed during capture");
  const finalCommon = (await canonicalDirectory(resolve(finalCommonLine!), "checkout common directory changed during capture")).path;
  check(finalHead === baseSha && samePath(finalCommon, commonDirectory), "worktree Git identity changed during capture");
  return Object.freeze({ directories: Object.freeze(directories), files: Object.freeze(files), commonDirectory, gitDirectory });
}

/** Close the same observation using its authenticated opening paths. Re-read
 * every identity and metadata file before checking the live Git topology. */
export async function assertTask3GitWorktreePinsUnchanged(repository: string, checkout: string, baseSha: string, pins: Task3GitWorktreePins) {
  const { sourceCommon } = await worktreeSourceLocation(repository, baseSha);
  check(samePath(sourceCommon, pins.commonDirectory), "source common directory changed during worktree scan");
  await assertWorktreePins(pins);
  const { commonDirectory, gitDirectory } = await worktreeTargetLocation(checkout, baseSha, sourceCommon);
  check(commonDirectory === pins.commonDirectory && gitDirectory === pins.gitDirectory, "worktree Git identity changed during scan");
}

async function hashRegularFile(path: string, algorithm: "sha1" | "sha256", captureDigest = false, previewLimit = 0, observed?: BigIntStats) {
  const before = observed ?? await lstat(path, { bigint: true });
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size <= BigInt(MAX_BLOB_BYTES),
    "worktree file is a link, special file, or oversized");
  check(samePath(path, await realpath(path)), "worktree file is aliased");
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const openedBefore = await handle.stat({ bigint: true });
    check(fileIdentity(openedBefore) === fileIdentity(before), "worktree file changed before read");
    const size = Number(before.size), digest = createHash(algorithm);
    const content = captureDigest ? createHash("sha256") : null;
    const preview = previewLimit > 0 && size <= previewLimit ? Buffer.alloc(size) : null;
    digest.update(Buffer.from("blob " + String(size) + "\0", "ascii"));
    const buffer = Buffer.alloc(64 * 1024);
    let offset = 0;
    while (offset < size) {
      const result = await handle.read(buffer, 0, Math.min(buffer.length, size - offset), offset);
      check(result.bytesRead > 0, "worktree file ended during read");
      const part = buffer.subarray(0, result.bytesRead);
      digest.update(part); content?.update(part); preview?.set(part, offset);
      offset += result.bytesRead;
    }
    const openedAfter = await handle.stat({ bigint: true }), namedAfter = await lstat(path, { bigint: true });
    check(fileIdentity(openedAfter) === fileIdentity(before) && fileIdentity(namedAfter) === fileIdentity(before) &&
      namedAfter.isFile() && !namedAfter.isSymbolicLink() && namedAfter.nlink === 1n && samePath(path, await realpath(path)),
    "worktree file changed during read");
    const mode: Task3GitTreeEntry["mode"] = process.platform === "win32" || (Number(before.mode) & 0o111) === 0 ? "100644" : "100755";
    return { file: { oid: digest.digest("hex"), size, mode, sha256: content?.digest("hex") ?? null }, preview };
  } finally { await handle.close(); }
}

async function assertWorktreeGitFile(checkout: string, kind: Task3CheckoutKind): Promise<void> {
  if (kind === "self-contained-shallow") {
    await canonicalDirectory(join(checkout, ".git"), "standalone Git directory is invalid"); return;
  }
  const pin = await stableMetadataFile(join(checkout, ".git"));
  check(metadataLine(pin.text, "checkout .git pointer is invalid").startsWith("gitdir: "), "checkout .git pointer is invalid");
}

async function scanWorktree(checkout: string, entries: readonly Task3GitTreeEntry[], captureDigest: boolean,
  kind: Task3CheckoutKind = "linked"): Promise<Task3WorktreeDelta[]> {
  const expected = validateTreeEntries(entries);
  const rootPin = await canonicalDirectory(checkout, "checkout must be a canonical directory");
  check(resolve(checkout) === rootPin.path, "checkout path is not canonical");
  await assertWorktreeGitFile(rootPin.path, kind);
  const root = rootPin.path, registry = newPathRegistry(), actual = new Map<string, WorktreeFile>();
  const expectedByPath = new Map(expected.map(entry => [entry.path, entry]));
  const rootStats = await lstat(root, { bigint: true });
  const directoryIdentities = new Map<string, string>([[directoryObjectIdentity(rootStats), root]]);
  let nodeCount = 0, totalBytes = 0;
  const scan = async (directoryPath: string, relativeDirectory: string): Promise<void> => {
    const opened = await lstat(directoryPath, { bigint: true });
    check(opened.isDirectory() && !opened.isSymbolicLink() && samePath(directoryPath, await realpath(directoryPath)),
      "worktree contains an aliased directory");
    const dir = await opendir(directoryPath);
    const fileReads: { path: string; fullPath: string; algorithm: "sha1" | "sha256"; observed: BigIntStats }[] = [];
    const flushFiles = async () => {
      const batch = fileReads.splice(0);
      // Drain every open file before leaving this directory, including on failure.
      const reads = await Promise.allSettled(batch.map(async ({ path, fullPath, algorithm, observed }) => ({
        path, file: (await hashRegularFile(fullPath, algorithm, captureDigest, 0, observed)).file,
      })));
      for (const read of reads) {
        if (read.status === "rejected") throw read.reason;
        actual.set(read.value.path, read.value.file);
      }
    };
    try {
      for await (const child of dir) {
        const name = child.name;
        if (relativeDirectory === "" && foldedComponent(name) === ".git") {
          check(name === ".git", "root Git metadata has a case alias");
          continue;
        }
        nodeCount++;
        check(nodeCount <= MAX_SCAN_NODES, "worktree entry count exceeds bound");
        const path = relativeDirectory ? relativeDirectory + "/" + name : name;
        const fullPath = join(directoryPath, name);
        const info = await lstat(fullPath, { bigint: true });
        if (info.isDirectory() && !info.isSymbolicLink()) {
          if (fileReads.length) await flushFiles();
          registerPath(registry, path, true, true);
          check(samePath(fullPath, await realpath(fullPath)), "worktree directory is aliased");
          const identity = directoryObjectIdentity(info), prior = directoryIdentities.get(identity);
          check(prior === undefined || samePath(prior, fullPath), "worktree contains a directory identity alias");
          directoryIdentities.set(identity, fullPath);
          await scan(fullPath, path);
        } else {
          check(info.isFile() && !info.isSymbolicLink(), "worktree contains a symlink or special file");
          registerPath(registry, path, false, true);
          totalBytes += Number(info.size);
          check(totalBytes <= MAX_TOTAL_BLOB_BYTES, "worktree file bytes exceed aggregate bound");
          const expectedFile = expectedByPath.get(path);
          const algorithm = (expectedFile?.oid ?? expected[0]?.oid)?.length === 64 ? "sha256" : "sha1";
          fileReads.push({ path, fullPath, algorithm, observed: info });
          if (fileReads.length === SCAN_FILE_BATCH) await flushFiles();
        }
      }
      if (fileReads.length) await flushFiles();
    } finally { await dir.close().catch(() => undefined); }
    const closed = await lstat(directoryPath, { bigint: true });
    check(directoryIdentity(opened) === directoryIdentity(closed) && samePath(directoryPath, await realpath(directoryPath)),
      "worktree directory changed during scan");
  };
  await scan(root, "");
  const changed: Task3WorktreeDelta[] = [];
  for (const entry of expected) if (!actual.has(entry.path)) changed.push({ path: entry.path, before: entry, after: null });
  for (const [path, current] of actual) {
    const prior = expectedByPath.get(path);
    if (!prior || prior.oid !== current.oid ||
      (process.platform !== "win32" && prior.mode !== current.mode)) changed.push({ path, before: prior ?? null, after: current });
  }
  check(directoryIdentity(await lstat(root, { bigint: true })) === rootPin.identity && samePath(root, await realpath(root)),
    "checkout root changed during scan");
  return changed.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export async function task3WorktreeChanges(checkout: string, entries: readonly Task3GitTreeEntry[], kind: Task3CheckoutKind = "linked"): Promise<string[]> {
  return (await scanWorktree(checkout, entries, false, kind)).map(entry => entry.path);
}

export function task3WorktreeDelta(checkout: string, entries: readonly Task3GitTreeEntry[], kind: Task3CheckoutKind = "linked") {
  return scanWorktree(checkout, entries, true, kind);
}

/** Only reads the bounded, pinned files needed for the human preview. */
export async function task3ReviewText(repository: string, checkout: string, delta: Task3WorktreeDelta, limit: number) {
  const parts = validateRelativePath(delta.path);
  const decode = (bytes: Buffer | null) => {
    if (!bytes || bytes.includes(0)) return null;
    try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return null; }
  };
  let before: string | null = null, after: string | null = null;
  if (delta.before) {
    const { oid } = delta.before;
    check(OID_PATTERN.test(oid), "review baseline blob invalid");
    const size = Number((await runGit(repository, ["cat-file", "-s", oid])).stdout.toString("ascii").trim());
    check(Number.isSafeInteger(size) && size >= 0, "review baseline blob size invalid");
    if (size <= limit) {
      const bytes = (await runGit(repository, ["cat-file", "blob", oid], { maxStdout: limit })).stdout;
      check(bytes.length === size && createHash(oid.length === 64 ? "sha256" : "sha1")
        .update("blob " + size + "\0").update(bytes).digest("hex") === oid, "review baseline blob changed");
      before = decode(bytes);
    }
  }
  if (delta.after) {
    const current = await hashRegularFile(join(checkout, ...parts), delta.after.oid.length === 64 ? "sha256" : "sha1", true, limit);
    check(current.file.sha256 === delta.after.sha256 && current.file.mode === delta.after.mode, "review worktree file changed");
    after = decode(current.preview);
  }
  return { before, after };
}

export async function createTask3GitWorktree(options: {
  repository: string; checkout: string; baseSha: string; entries: readonly Task3GitTreeEntry[]; hooksRoot: string;
}): Promise<void> {
  check(options !== null && typeof options === "object", "creation options are invalid");
  const repository = await gitRoot(options.repository, options.baseSha);
  const entries = validateTreeEntries(options.entries, options.baseSha.length);
  const approved = await task3GitBaseTree(repository, options.baseSha);
  check(entries.length === approved.length && entries.every((entry, index) =>
    entry.path === approved[index]!.path && entry.mode === approved[index]!.mode && entry.oid === approved[index]!.oid),
  "provided tree differs from the immutable base");
  const destination = await canonicalDestination(options.checkout);
  const hooks = await canonicalEmptyHooksRoot(options.hooksRoot);
  check(disjoint(repository, destination.path) && disjoint(destination.path, hooks.path) && disjoint(repository, hooks.path),
    "checkout and hooks root must be outside the source repository and disjoint");

  await runGit(repository, ["worktree", "add", "--detach", "--no-checkout", destination.path, options.baseSha],
    { hooksRoot: hooks.path });
  check(samePath(destination.path, await realpath(destination.path)), "created checkout is not canonical");
  const parent = await lstat(destination.parent, { bigint: true });
  check(parent.isDirectory() && !parent.isSymbolicLink() && directoryIdentity(parent) === destination.parentIdentity,
    "checkout parent changed during creation");
  const checkout = (await canonicalDirectory(destination.path, "created checkout is invalid")).path;
  check(samePath(checkout, destination.path), "created checkout path differs");
  await runGit(checkout, ["read-tree", options.baseSha], { hooksRoot: hooks.path });
  await runCatFile(repository, checkout, entries, hooks.path);
  const createdChanges = await task3WorktreeChanges(checkout, entries);
  check(createdChanges.length === 0, "raw blob materialization differs from the approved tree");
  await captureTask3GitWorktree(repository, checkout, options.baseSha);
  check(await directoryIsEmpty(hooks.path) && directoryIdentity(await lstat(hooks.path, { bigint: true })) === hooks.identity,
    "hooks root changed during worktree creation");
}

// New Native checkouts keep only the approved commit/tree object closure inside
// the existing readonly .git carveout. They do not grant external Git access.
const MAX_SNAPSHOT_PACK_BYTES = MAX_TOTAL_BLOB_BYTES + 16 * 1024 * 1024;
const SNAPSHOT_DIRECTORIES = ["", "hooks", "objects", "objects/info", "objects/pack", "refs", "refs/heads", "refs/tags"];
export interface Task3StandaloneGitPins extends Task3GitWorktreePins { checkoutKind: "self-contained-shallow"; indexSha256: string }

function standaloneConfig(checkout: string, oidLength: number): string {
  check(!/[\0\r\n]/.test(checkout), "standalone checkout path is invalid");
  const hooks = join(checkout, ".git", "hooks");
  return "[core]\n\trepositoryformatversion = " + (oidLength === 64 ? "1" : "0") +
    "\n\tfilemode = " + (process.platform === "win32" ? "false" : "true") +
    "\n\tbare = false\n\tlogallrefupdates = false\n\tautocrlf = false\n\tsafecrlf = false\n\tfsmonitor = false\n\tsparsecheckout = false\n\thooksPath = " +
    JSON.stringify(process.platform === "win32" ? hooks.replaceAll("\\", "/") : hooks) +
    "\n[index]\n\tversion = 2\n\tthreads = 1\n\trecordEndOfIndexEntries = false\n\trecordOffsetTable = false\n[core]\n\tsplitIndex = false\n\tuntrackedCache = false\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n[pack]\n\twriteReverseIndex = false\n[protocol]\n\tallow = never\n[submodule]\n\trecurse = false\n" +
    (oidLength === 64 ? "[extensions]\n\tobjectFormat = sha256\n" : "");
}

// Resolve the root tree alongside the commit in each fresh source check.
async function standaloneSource(repository: string, baseSha: string) {
  const root = (await canonicalDirectory(repository, "repository must be a canonical directory")).path;
  const tree = await checkGitRootLocation(root, baseSha, "tree");
  check(tree && OID_PATTERN.test(tree) && tree.length === baseSha.length, "base tree object format differs");
  return { root, tree };
}

// A recursive listing with -t already includes every blob in Git order.
// Derive the index inputs and object inventory from the same fresh observation.
async function approvedObjectClosure(repository: string, baseSha: string, tree: string) {
  const ids = new Set([baseSha, tree]), trees = new Map([["", tree]]);
  const files: Task3GitTreeEntry[] = [];
  const seen = new Set<string>();
  const data = (await runGit(repository, ["ls-tree", "-r", "-t", "-z", "--full-tree", baseSha], { maxStdout: MAX_TREE_OUTPUT_BYTES })).stdout;
  check(data.length === 0 || data.at(-1) === 0, "base object closure is truncated");
  const records = decodeUtf8(data, "base object closure is not UTF-8").split("\0");
  records.pop(); // Only the final terminator may yield an empty record.
  for (const record of records) {
    const match = /^(040000|100644|100755) (tree|blob) ([a-f0-9]+)\t([\s\S]+)$/.exec(record);
    check(match && OID_PATTERN.test(match[3]!) && match[3]!.length === baseSha.length, "base object closure is unsupported");
    const [, mode, type, oid, path] = match; validateRelativePath(path!);
    check(!seen.has(path!), "base object closure has duplicate paths"); seen.add(path!);
    if (mode === "040000") { check(type === "tree", "base object closure tree differs"); trees.set(path!, oid!); }
    else {
      check(type === "blob" && (mode === "100644" || mode === "100755"), "base object closure file differs");
      files.push({ path: path!, mode, oid: oid! });
      check(files.length <= MAX_TREE_ENTRIES, "base tree entry count exceeds bound");
    }
    ids.add(oid!); check(ids.size <= 2 * MAX_TREE_ENTRIES + 2, "base object closure exceeds bound");
  }
  return { ids: [...ids].sort(), trees, entries: validateTreeEntries(files, baseSha.length) };
}

async function readSnapshotIndex(path: string, pin: { identity: string; sha256: string }) {
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat({ bigint: true });
    check(fileIdentity(before) === pin.identity && before.size <= BigInt(MAX_TREE_OUTPUT_BYTES), "index changed before validation");
    const buffer = Buffer.alloc(Number(before.size) + 1); let length = 0;
    while (length < buffer.length) { const part = await handle.read(buffer, length, buffer.length - length, length); if (!part.bytesRead) break; length += part.bytesRead; }
    check(BigInt(length) === before.size && fileIdentity(await handle.stat({ bigint: true })) === pin.identity &&
      createHash("sha256").update(buffer.subarray(0, length)).digest("hex") === pin.sha256, "index changed during validation");
    return buffer.subarray(0, length);
  } finally { await handle.close(); }
}

async function stableSnapshotFile(path: string, limit: number) {
  const before = await lstat(path, { bigint: true });
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size <= BigInt(limit) &&
    samePath(path, await realpath(path)), "standalone Git metadata is unsafe or oversized");
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    check(fileIdentity(await handle.stat({ bigint: true })) === fileIdentity(before), "standalone Git metadata changed before read");
    const digest = createHash("sha256"), buffer = Buffer.alloc(64 * 1024); let size = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null); if (!bytesRead) break;
      size += bytesRead; check(size <= limit, "standalone Git metadata grew"); digest.update(buffer.subarray(0, bytesRead));
    }
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    check(BigInt(size) === before.size && fileIdentity(after) === fileIdentity(before) && fileIdentity(named) === fileIdentity(before) &&
      named.isFile() && !named.isSymbolicLink() && samePath(path, await realpath(path)), "standalone Git metadata changed during read");
    return { path, identity: fileIdentity(after), sha256: digest.digest("hex") };
  } finally { await handle.close(); }
}

async function replaceCreatedMetadata(path: string, content: string) {
  const before = await stableMetadataFile(path);
  const handle = await open(path, fsConstants.O_RDWR | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    check(fileIdentity(await handle.stat({ bigint: true })) === before.identity, "created Git metadata replaced before write");
    await handle.truncate(0); await handle.writeFile(content, "utf8"); await handle.sync();
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    check(fileIdentity(after) === fileIdentity(named) && named.isFile() && !named.isSymbolicLink() && named.nlink === 1n &&
      samePath(path, await realpath(path)), "created Git metadata changed during write");
  } finally { await handle.close(); }
  check((await stableMetadataFile(path)).text === content, "created Git metadata write unconfirmed");
}

// Only for a newly restored, private standalone copy immediately before rename.
// No Git command may run in the staged tree after the hooks path is rebound.
export async function prepareStandaloneMove(checkout:string, destination:string, baseSha:string) {
  const path=join(checkout,".git","config");
  check((await stableMetadataFile(path)).text===standaloneConfig(checkout,baseSha.length),
    "staged standalone configuration changed");
  await replaceCreatedMetadata(path,standaloneConfig(destination,baseSha.length));
}

async function captureStandaloneMetadata(checkout: string, baseSha: string) {
  const root = join(checkout, ".git"), directories = await directoryPins(SNAPSHOT_DIRECTORIES.map(name => join(root, name)));
  const knownFiles = new Set(["HEAD", "config", "shallow", "index"]), packs: string[] = [];
  for (const directory of SNAPSHOT_DIRECTORIES) {
    const children = await readdir(join(root, directory)); check(children.length <= 16, "standalone Git directory exceeds bound");
    for (const name of children) {
      const relative = directory ? directory + "/" + name : name;
      if (SNAPSHOT_DIRECTORIES.includes(relative)) continue;
      if (directory === "objects/pack" && new RegExp("^pack-[a-f0-9]{" + baseSha.length + "}\\.(pack|idx)$").test(name)) packs.push(relative);
      else check(knownFiles.has(relative), "standalone Git contains unexpected metadata");
    }
  }
  check(packs.length === 2 && packs.some(path => path.endsWith(".pack")) &&
    packs[0]!.replace(/\.(pack|idx)$/, "") === packs[1]!.replace(/\.(pack|idx)$/, ""), "standalone Git pack pair differs");
  const head = await stableMetadataFile(join(root, "HEAD")), config = await stableMetadataFile(join(root, "config")), shallow = await stableMetadataFile(join(root, "shallow"));
  check(head.text === baseSha + "\n" && shallow.text === baseSha + "\n" && config.text === standaloneConfig(checkout, baseSha.length),
    "standalone Git configuration or shallow boundary differs");
  const files = [];
  for (const name of [...knownFiles, ...packs].sort()) files.push(await stableSnapshotFile(join(root, name),
    name.endsWith(".pack") ? MAX_SNAPSHOT_PACK_BYTES : name === "index" ? MAX_TREE_OUTPUT_BYTES : name.endsWith(".idx") ? MAX_TREE_OUTPUT_BYTES : MAX_METADATA_BYTES));
  return { directories, files };
}

export async function captureTask3StandaloneGit(repository: string, checkout: string, baseSha: string): Promise<Task3StandaloneGitPins> {
  const { root: source, tree } = await standaloneSource(repository, baseSha), target = (await canonicalDirectory(checkout, "standalone checkout is invalid")).path;
  check(resolve(checkout) === target && disjoint(source, target), "standalone checkout is aliased or overlaps source");
  // Validate exact local configuration and all metadata before invoking Git.
  const opening = await captureStandaloneMetadata(target, baseSha);
  const [top, common, git, head, branch, shallow] = gitLines((await runGit(target,
    ["rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir", "--absolute-git-dir", "HEAD", "--abbrev-ref", "HEAD", "--is-shallow-repository"])).stdout,
    6, "standalone Git identity is invalid");
  check(samePath(top!, target) && samePath(common!, join(target, ".git")) && samePath(git!, join(target, ".git")) &&
    head === baseSha && branch === "HEAD" && shallow === "true", "standalone Git identity differs");
  // The source inventory and the isolated pack are independent. Drain both
  // Git children before returning an error or closing the metadata checks.
  const [base, pack] = await Promise.allSettled([
    approvedObjectClosure(source, baseSha, tree),
    runGit(target, ["cat-file", "--batch-all-objects", "--batch-check=%(objectname)"],
      { maxStdout: (2 * MAX_TREE_ENTRIES + 2) * 66 }),
  ]);
  if (base.status === "rejected") throw base.reason;
  if (pack.status === "rejected") throw pack.reason;
  const expected = base.value;
  const indexPin = opening.files.find(row => row.path === join(target, ".git", "index")); check(indexPin, "standalone index missing");
  const indexSha256 = task3SnapshotIndexDigest(await readSnapshotIndex(indexPin.path, indexPin), expected.entries, expected.trees, baseSha.length);
  const actual = decodeUtf8(pack.value.stdout, "standalone object inventory is invalid").trim().split(/\r?\n/).sort();
  check(JSON.stringify(actual) === JSON.stringify(expected.ids), "standalone Git contains missing or extra objects");
  const closing = await captureStandaloneMetadata(target, baseSha);
  check(JSON.stringify(opening) === JSON.stringify(closing), "standalone Git metadata changed during capture");
  const parents = await directoryPins([dirname(source), source, dirname(target), target]);
  return Object.freeze({ checkoutKind: "self-contained-shallow", directories: Object.freeze([...parents, ...opening.directories]),
    files: Object.freeze(opening.files.filter(row => row.path !== indexPin.path)), indexSha256,
    commonDirectory: join(target, ".git"), gitDirectory: join(target, ".git") });
}

export async function assertTask3StandaloneGitPinsUnchanged(repository: string, checkout: string, baseSha: string, pins: Task3StandaloneGitPins) {
  const refreshed = await captureTask3StandaloneGit(repository, checkout, baseSha);
  check(JSON.stringify(refreshed) === JSON.stringify(pins), "standalone Git ownership changed");
}

export async function createTask3StandaloneGit(options: {
  repository: string; checkout: string; baseSha: string; entries: readonly Task3GitTreeEntry[]; hooksRoot: string;
}): Promise<void> {
  const { root: repository, tree } = await standaloneSource(options.repository, options.baseSha);
  const entries = validateTreeEntries(options.entries, options.baseSha.length);
  const objects = await approvedObjectClosure(repository, options.baseSha, tree);
  check(JSON.stringify(entries) === JSON.stringify(objects.entries), "standalone tree differs from approved base");
  const destination = await canonicalDestination(options.checkout), hooks = await canonicalEmptyHooksRoot(options.hooksRoot);
  check(disjoint(repository, destination.path) && disjoint(destination.path, hooks.path) && disjoint(repository, hooks.path),
    "standalone checkout and hooks roots overlap");
  const pack = (await runGit(repository, ["pack-objects", "--stdout", "--no-reuse-delta", "--no-reuse-object", "--window=0", "--depth=0"],
    { input: Buffer.from(objects.ids.join("\n") + "\n"), maxStdout: MAX_SNAPSHOT_PACK_BYTES, timeoutMs: CAT_FILE_TIMEOUT_MS, hooksRoot: hooks.path })).stdout;
  await mkdir(destination.path);
  check(directoryIdentity(await lstat(destination.parent, { bigint: true })) === destination.parentIdentity, "standalone checkout parent changed");
  await runGit(destination.path, ["init", "--template=" + hooks.path, "--object-format=" + (options.baseSha.length === 64 ? "sha256" : "sha1")], { hooksRoot: hooks.path });
  const git = join(destination.path, ".git"); await mkdir(join(git, "hooks"));
  await replaceCreatedMetadata(join(git, "config"), standaloneConfig(destination.path, options.baseSha.length));
  await runGit(destination.path, ["index-pack", "--stdin", "--no-rev-index"], { input: pack, timeoutMs: CAT_FILE_TIMEOUT_MS, hooksRoot: hooks.path });
  await writeFile(join(git, "shallow"), options.baseSha + "\n", { flag: "wx" });
  await replaceCreatedMetadata(join(git, "HEAD"), options.baseSha + "\n");
  await runGit(destination.path, ["read-tree", options.baseSha], { hooksRoot: hooks.path });
  await runCatFile(repository, destination.path, entries, hooks.path);
  check((await task3WorktreeChanges(destination.path, entries, "self-contained-shallow")).length === 0, "standalone raw blobs differ from approved base");
  await captureTask3StandaloneGit(repository, destination.path, options.baseSha);
  check(await directoryIsEmpty(hooks.path) && directoryIdentity(await lstat(hooks.path, { bigint: true })) === hooks.identity,
    "empty hooks root changed during standalone creation");
}

// Handoff uses the same portable path and file checks as the T3 scanner.
// A path may replace a base file, never alias it or any parent component.
export function checkHandoffPaths(entries: readonly Task3GitTreeEntry[], paths: string[]) {
  const registry=newPathRegistry(), exact=new Set(entries.map(e=>e.path));
  for(const entry of entries) registerPath(registry,entry.path,false);
  for(const path of paths) if(!exact.has(path)) registerPath(registry,path,false);
}
// Only a locally selected file in a stopped checkout. previewResume checks
// the same bytes against the Git checkpoint before they can reach the UI.
export async function readHandoffText(checkout:string,path:string) {
  validateRelativePath(path);
  const {preview}=await hashRegularFile(join(checkout,path),"sha256",true,65536);
  check(preview && !preview.includes(0),"handoff needs a small text file");
  return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(preview);
}

export async function readHandoffFile(checkout:string,path:string,size:number,sha256:string) {
  validateRelativePath(path);
  const {preview,file}=await hashRegularFile(join(checkout,path),"sha256",true,Math.max(size,1));
  check(preview && file.size===size && file.sha256===sha256,"handoff content changed");
  return preview;
}
