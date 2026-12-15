import { createHash } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";

/** The retained bundle's source closure is deliberately fixed by the Python
 * publisher. Keep this order independent of the host filesystem. */
export const ARCHIVED_TASK_COMPILER_NAMES = Object.freeze([
  "negi_context_cache.py",
  "negi_knowledge.py",
  "negi_recover_writer.py",
  "negi_task_authoring_v2.py",
  "negi_task_contract.py",
  "negi_vault.py",
] as const);

const MANIFEST_NAME = "manifest.json";
const MANIFEST_LIMIT = 64_000;
const SOURCE_LIMIT = 1_000_000;
const REF_LIMIT = 4_096;
// Original compile filenames are metadata only. The native publisher bounds
// the complete manifest at 64KB and does not impose a separate 4KB path cap.
const FILENAME_LIMIT = MANIFEST_LIMIT;
const SHA256 = /^[a-f0-9]{64}$/;
const COMPILER_SCHEMA = "negi-task-compiler-bundle/1";

export interface ArchivedTaskCompilerRuntime {
  readonly implementation: string;
  readonly version: string;
  readonly cacheTag: string | null;
  readonly optimize: number;
}

export interface ArchivedTaskCompilerFile {
  readonly name: (typeof ARCHIVED_TASK_COMPILER_NAMES)[number];
  readonly sha256: string;
  /** The original source filename used for Python compilation. It is metadata
   * only; this reader never opens it. */
  readonly compileFilename: string;
}

/** A byte-authenticated historical compiler inventory. The source/runtime
 * semantics are intentionally unverified, and none of the live authority
 * capabilities are exposed by this result. */
export interface ArchivedTaskCompilerInventory {
  readonly schema: "negi-archive-task-compiler-inventory/1";
  readonly mode: "inventory_only";
  readonly status: "held_unverified";
  readonly manifestRef: string;
  readonly manifestSha256: string;
  readonly runtime: ArchivedTaskCompilerRuntime;
  readonly files: ReadonlyArray<ArchivedTaskCompilerFile>;
  readonly canExecute: false;
  readonly canApply: false;
  readonly canRollback: false;
}

function check(value: unknown, reason: string): asserts value {
  if (!value) throw Error("Archived Task compiler: " + reason);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function keys(value: Record<string, unknown>): string {
  return Object.keys(value).sort().join();
}

function digest(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function boundedText(value: unknown, limit: number, reason: string): asserts value is string {
  check(typeof value === "string" && value.length > 0 && value.length <= limit &&
    !/[\0\r\n]/.test(value), reason);
}

function logicalPath(value: unknown, limit: number, reason: string): asserts value is string {
  boundedText(value, limit, reason);
  check(isAbsolute(value) && value === resolve(value), reason);
}

function normalized(path: string): string {
  const value = resolve(path);
  return process.platform === "win32" ? value.toLowerCase() : value;
}

function noTraversal(path: string, reason: string): void {
  check(!path.split(/[\\/]/).some(part => part === ".."), reason);
}

/** Python's json.dumps(..., ensure_ascii=False, sort_keys=True,
 * separators=(",", ":")) for the JSON value shapes used by the manifest.
 * Sorting recursively matters because JSON.stringify preserves insertion
 * order while the retained publisher sorts every object. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (isRecord(value)) {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  const encoded = JSON.stringify(value);
  check(encoded !== undefined, "manifest value is not JSON");
  return encoded;
}

function freezeDeep<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function parseReference(root: string, reference: string): { path: string; sha256: string } {
  boundedText(reference, REF_LIMIT, "manifest reference invalid");
  const match = /^(.+)#sha256=([a-f0-9]{64})$/.exec(reference);
  check(match, "manifest reference invalid");
  const path = match[1]!;
  logicalPath(path, REF_LIMIT, "manifest path invalid");
  noTraversal(path, "manifest path traversal");
  const expected = join(root, "compiler", MANIFEST_NAME);
  check(normalized(path) === normalized(expected), "manifest path differs from original Task scope");
  return { path, sha256: match[2]! };
}

function validateRuntime(value: unknown): ArchivedTaskCompilerRuntime {
  check(isRecord(value) && keys(value) === "cacheTag,implementation,optimize,version", "runtime structure invalid");
  const implementation = value.implementation;
  const version = value.version;
  const cacheTag = value.cacheTag;
  const optimize = value.optimize;
  check(typeof implementation === "string" && implementation.length <= MANIFEST_LIMIT && !/\0/.test(implementation),
    "runtime implementation invalid");
  // Preserve typed original runtime metadata without inventing an interpreter
  // allowlist. The complete manifest is bounded, and semantics remain held.
  check(typeof version === "string" && version.length <= MANIFEST_LIMIT && !/\0/.test(version),
    "runtime version invalid");
  check(cacheTag === null || (typeof cacheTag === "string" && cacheTag.length <= MANIFEST_LIMIT &&
    !/\0/.test(cacheTag)), "runtime cache tag invalid");
  check(Number.isSafeInteger(optimize),
    "runtime optimize flag invalid");
  return { implementation, version, cacheTag, optimize: optimize as number };
}

function validateFilename(value: unknown, expectedName: string): string {
  logicalPath(value, FILENAME_LIMIT, "original compile filename invalid");
  noTraversal(value, "original compile filename traversal");
  check(basename(value) === expectedName, "original compile filename basename differs");
  return value;
}

function parseManifest(bytes: Buffer): {
  runtime: ArchivedTaskCompilerRuntime;
  files: ArchivedTaskCompilerFile[];
} {
  check(Buffer.isBuffer(bytes) && bytes.length <= MANIFEST_LIMIT, "manifest missing or exceeds bound");
  const text = bytes.toString("utf8");
  check(Buffer.from(text, "utf8").equals(bytes), "manifest is not strict UTF-8");
  let value: unknown;
  try { value = JSON.parse(text) as unknown; }
  catch { throw Error("Archived Task compiler: manifest JSON invalid"); }
  check(isRecord(value) && keys(value) === "files,runtime,schema" && value.schema === COMPILER_SCHEMA &&
    Array.isArray(value.files) && value.files.length === ARCHIVED_TASK_COMPILER_NAMES.length,
    "manifest schema invalid");
  const runtime = validateRuntime(value.runtime);
  const files: ArchivedTaskCompilerFile[] = [];
  let sourceRoot: string | undefined;
  for (let index = 0; index < ARCHIVED_TASK_COMPILER_NAMES.length; index++) {
    const expected = ARCHIVED_TASK_COMPILER_NAMES[index]!;
    const row: unknown = value.files[index];
    check(isRecord(row) && keys(row) === "compileFilename,name,sha256" && row.name === expected &&
      typeof row.sha256 === "string" && SHA256.test(row.sha256), "compiler source inventory invalid");
    const compileFilename = validateFilename(row.compileFilename, expected);
    const currentRoot = normalized(dirname(compileFilename));
    if (sourceRoot === undefined) sourceRoot = currentRoot;
    else check(sourceRoot === currentRoot, "original compiler source roots differ");
    files.push({ name: expected, sha256: row.sha256, compileFilename });
  }
  // The publisher's manifest is canonical UTF-8. Checking the bytes after all
  // structural checks also rejects duplicate keys and alternate whitespace.
  const canonical = Buffer.from(canonicalJson(value), "utf8");
  check(canonical.equals(bytes), "manifest is not canonical JSON");
  return { runtime, files };
}

/**
 * Authenticate the retained Task compiler's archive inventory through one
 * active read-only archive session. This function reads only the archive's
 * logical compiler directory. It never opens the original `compileFilename`
 * source root, invokes Python, compiles source, signs, writes, or admits a
 * Task.
 */
export async function readArchivedTaskCompilerInventory(
  snapshot: ReadOnlyArchive,
  root: string,
  reference: string,
): Promise<ArchivedTaskCompilerInventory> {
  snapshot.assertActive();
  logicalPath(root, 2_200, "Task root invalid");
  noTraversal(root, "Task root traversal");
  boundedText(reference, REF_LIMIT, "manifest reference invalid");
  const parsedReference = parseReference(root, reference);
  const compilerRoot = join(root, "compiler");
  const names = await snapshot.names(compilerRoot);
  snapshot.assertActive();
  const expectedNames = [...ARCHIVED_TASK_COMPILER_NAMES, MANIFEST_NAME].sort();
  check(names.length === expectedNames.length && new Set(names).size === names.length &&
    [...names].sort().every((name, index) => name === expectedNames[index]),
    "compiler inventory names differ");

  const manifestBytes = await snapshot.readArtifact(root, reference, MANIFEST_LIMIT);
  snapshot.assertActive();
  check(digest(manifestBytes) === parsedReference.sha256, "manifest reference hash differs");
  const manifest = parseManifest(manifestBytes);
  const files: ArchivedTaskCompilerFile[] = [];
  for (const file of manifest.files) {
    snapshot.assertActive();
    const path = join(compilerRoot, file.name);
    const relativePath = relative(root, path);
    check(relativePath && !relativePath.startsWith("..") && !isAbsolute(relativePath),
      "compiler source path escapes Task root");
    const bytes = await snapshot.readFile(path, SOURCE_LIMIT);
    snapshot.assertActive();
    check(Buffer.isBuffer(bytes) && bytes.length <= SOURCE_LIMIT, "compiler source missing or exceeds bound");
    check(digest(bytes) === file.sha256, "retained compiler source hash differs");
    files.push({ ...file });
  }
  snapshot.assertActive();
  return freezeDeep({
    schema: "negi-archive-task-compiler-inventory/1" as const,
    mode: "inventory_only" as const,
    status: "held_unverified" as const,
    manifestRef: reference,
    manifestSha256: parsedReference.sha256,
    runtime: { ...manifest.runtime },
    files,
    canExecute: false as const,
    canApply: false as const,
    canRollback: false as const,
  });
}
