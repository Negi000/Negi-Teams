import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, open, opendir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isBridgePng, verifyBridgePng } from "./fileBridgePng.ts";
import type { Task3DotsEvidence } from "./task3DotsReview.ts";
import { task3FileBridgeObjectiveBytes, task3FileBridgeTask } from "../../shared/task3FileBridge.ts";

const maxFile = 2 * 1024 * 1024;
const maxPackage = 8 * 1024 * 1024;
const maxInputs = 10;
const catalogScanLimit = 500;
const catalogPageSize = 20;
export const maxBridgeCatalogPage = 50;
const schema = "negi-file-bridge/1";
const policy = "private-allowlisted";
const classification = "approved_for_external_analysis";
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const key = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const secretName = /(?:^|[._ -])(?:auth|credentials?|secrets?|tokens?|passwords?|id_rsa|id_ed25519|private[_-]?key)(?:[._ -]|$)/i;
const protectedDirectory = /^(?:\.git|\.codex|\.ssh|\.gnupg|\.aws|\.azure|\.kube|codex-connection)$/i;
const secretText = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{16,}|AKIA[A-Z0-9]{16})\b|\bBearer\s+[A-Za-z0-9_.=-]{16,}|\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password)\s*["']?\s*[:=]\s*["']?[^\s"',}]{4,}/i;

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(`File Bridge: ${message}`);
}

function object(value: unknown, fields: string): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).sort().join(" ") === fields.split(" ").sort().join(" "), "invalid contract or manifest fields");
  return value as Record<string, unknown>;
}

export function bridgeId(value: unknown): string {
  check(typeof value === "string" && key.test(value) && !reserved(value), "invalid task or project ID");
  return value;
}

function reserved(segment: string) {
  return /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(segment);
}

function safeSourceSegment(segment: string) {
  return segment.length <= 80 && segment.normalize("NFC") === segment && /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$/u.test(segment) &&
    !/[ .]$/.test(segment) && !reserved(segment) && !secretName.test(segment);
}

const inputExtension = /\.(md|json|txt|png)$/i;
const task3TextExtension = /\.(ts|tsx|js|jsx|mjs|cjs|py|rs|cs|css|html|yaml|yml|toml|sql|go|java|cpp|c|h|hpp|vue|svelte|sh|ps1)$/i;
function sourcePath(value: unknown, task3Text = false): string {
  check(typeof value === "string" && value.length <= 180 && value.normalize("NFC") === value, "invalid input path");
  check(value.split("/").every(safeSourceSegment), "unsafe or sensitive input path");
  check(inputExtension.test(value) || task3Text && task3TextExtension.test(value), task3Text ? "unsupported Task3 text extension" : "only Markdown, JSON, text, and PNG inputs are supported");
  return value;
}

function validatePaths(paths: string[]) {
  const folded = paths.map(path => path.toLowerCase()).sort();
  check(new Set(folded).size === folded.length &&
    !folded.some((path, i) => folded.some((other, j) => i !== j && other.startsWith(path + "/"))), "duplicate or overlapping input paths");
}

function safeText(data: Buffer) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  check(!text.includes("\0") && !secretText.test(text), "input contains suspected credentials or binary data");
  return text;
}

function verifyInput(data: Buffer, path: string) {
  if (isBridgePng(path)) verifyBridgePng(data);
  else safeText(data);
}

function version(value: unknown): string {
  check(typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(value), "invalid source version");
  return value;
}

export interface TaskContract {
  schema_version: typeof schema;
  task_id: string;
  project_id: string;
  objective: string;
  idempotency_key: string;
  source_version: string;
  approved_paths: string[];
  artifact_allowlist: { path: string; classification: typeof classification; sharing_policy: typeof policy }[];
}

export function parseBridgeContract(value: unknown): TaskContract {
  const row = object(value, "schema_version task_id project_id objective idempotency_key source_version approved_paths artifact_allowlist");
  check(row.schema_version === schema && typeof row.objective === "string" && row.objective.trim() &&
    Buffer.byteLength(row.objective) <= 4096, "invalid schema or objective");
  safeText(Buffer.from(row.objective));
  check(Array.isArray(row.approved_paths) && row.approved_paths.length <= maxInputs && Array.isArray(row.artifact_allowlist) &&
    row.artifact_allowlist.length > 0 && row.artifact_allowlist.length <= maxInputs, "input count outside limits");
  const approved = row.approved_paths.map(path => sourcePath(path));
  validatePaths(approved);
  const artifacts = row.artifact_allowlist.map((value): TaskContract["artifact_allowlist"][number] => {
    const item = object(value, "path classification sharing_policy");
    const path = sourcePath(item.path);
    check(approved.includes(path) && item.classification === classification && item.sharing_policy === policy, "input lacks explicit approval");
    return { path, classification, sharing_policy: policy };
  });
  validatePaths(artifacts.map(item => item.path));
  return { schema_version: schema, task_id: bridgeId(row.task_id), project_id: bridgeId(row.project_id), objective: row.objective,
    idempotency_key: bridgeId(row.idempotency_key), source_version: version(row.source_version), approved_paths: approved, artifact_allowlist: artifacts };
}

function samePath(a: string, b: string) {
  return relative(a, b) === "";
}

function inside(parent: string, path: string) {
  const child = relative(parent, path);
  return child === "" || !isAbsolute(child) && child !== ".." && !child.startsWith("../") && !child.startsWith("..\\");
}

export async function verifyBridgeDirectory(path: string) {
  const info = await lstat(path);
  check(info.isDirectory() && !info.isSymbolicLink() && samePath(path, await realpath(path)), "directory alias or unsafe root");
  return info;
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

export async function readBridgeFile(path: string, limit: number) {
  await verifyBridgeDirectory(dirname(path));
  const before = await lstat(path, { bigint: true });
  const same = (current: typeof before) => current.isFile() && current.nlink === 1n && current.dev === before.dev && current.ino === before.ino &&
    current.size === before.size && current.mtimeNs === before.mtimeNs && current.ctimeNs === before.ctimeNs;
  check(same(before) && before.size <= BigInt(limit) && samePath(path, await realpath(path)), "unsafe input file or size limit exceeded");
  const file = await open(path, "r");
  try {
    check(same(await file.stat({ bigint: true })), "file changed before read");
    const data = Buffer.alloc(Number(before.size));
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      check(bytesRead > 0, "file changed during read");
      offset += bytesRead;
    }
    check(same(await file.stat({ bigint: true })) && same(await lstat(path, { bigint: true })) &&
      samePath(path, await realpath(path)), "file changed during read");
    return { data, savedAt: new Date(Number(before.mtimeMs)).toISOString() };
  } finally { await file.close(); }
}

export async function readBridgeContract(path: string) {
  const { data } = await readBridgeFile(resolve(path), 32_768);
  return parseBridgeContract(JSON.parse(safeText(data)));
}

interface Digest { sha256: string; bytes: number }
interface ArtifactEntry extends Digest {
  artifact_id: string;
  source_type: "local_file" | "task3_review";
  source_path: string;
  classification: typeof classification;
  sharing_policy: typeof policy;
}
export interface ArtifactManifest {
  schema_version: typeof schema;
  task_id: string;
  project_id: string;
  idempotency_key: string;
  source_version: string;
  instructions: Digest;
  artifacts: ArtifactEntry[];
}
export const bridgeManifestSha256 = (manifest: ArtifactManifest) => sha(json(manifest));
export interface ArtifactPackage { manifest: ArtifactManifest; instructions: Buffer; inputs: Buffer[] }
interface PublishedPackage { value: ArtifactPackage; savedAt: string }
interface PublishedManifest { manifest: ArtifactManifest; savedAt: string }
export interface ArtifactProvider {
  put(value: ArtifactPackage): Promise<PublishedPackage>;
  read(taskId: string): Promise<PublishedPackage | null>;
  metadata(taskId: string): Promise<PublishedManifest | null>;
  candidates(): Promise<{ entries: { id: string; modified: number }[]; truncated: boolean }>;
}

const digest = (data: Buffer): Digest => ({ sha256: sha(data), bytes: data.length });
const artifactId = (task: string, path: string) => `artifact-${sha(task + "\0" + path)}`;

function parseDigest(row: Record<string, unknown>): Digest {
  check(typeof row.sha256 === "string" && /^[0-9a-f]{64}$/.test(row.sha256) && typeof row.bytes === "number" &&
    Number.isSafeInteger(row.bytes) && row.bytes >= 0 && row.bytes <= maxFile, "invalid manifest digest");
  return { sha256: row.sha256, bytes: row.bytes };
}

function parseManifest(data: Buffer, id: string): ArtifactManifest {
  const row = object(JSON.parse(safeText(data)), "schema_version task_id project_id idempotency_key source_version instructions artifacts");
  check(row.schema_version === schema && row.task_id === id && Array.isArray(row.artifacts) && row.artifacts.length > 0 &&
    row.artifacts.length <= maxInputs, "invalid manifest identity or input count");
  const artifacts = row.artifacts.map((value): ArtifactEntry => {
    const item = object(value, "artifact_id source_type source_path classification sharing_policy sha256 bytes");
    const path = sourcePath(item.source_path);
    check(item.artifact_id === artifactId(id, path) && (item.source_type === "local_file" || item.source_type === "task3_review") &&
      item.classification === classification && item.sharing_policy === policy, "manifest artifact approval or identity differs");
    return { artifact_id: item.artifact_id, source_type: item.source_type, source_path: path, classification, sharing_policy: policy, ...parseDigest(item) };
  });
  validatePaths(artifacts.map(item => item.source_path));
  check(artifacts.reduce((sum, item) => sum + item.bytes, 0) <= maxPackage, "package size limit exceeded");
  const instructions = parseDigest(object(row.instructions, "sha256 bytes"));
  check(instructions.bytes <= 8192, "instructions exceed limit");
  const manifest: ArtifactManifest = { schema_version: schema, task_id: id, project_id: bridgeId(row.project_id), idempotency_key: bridgeId(row.idempotency_key),
    source_version: version(row.source_version), instructions, artifacts };
  check(data.equals(Buffer.from(json(manifest))), "manifest encoding differs");
  return manifest;
}

function verify(data: Buffer, expected: Digest, path = "instructions.md") {
  check(data.length === expected.bytes && sha(data) === expected.sha256, "package SHA-256 or size differs");
  verifyInput(data, path);
  return data;
}

function samePackage(a: PublishedPackage, b: ArtifactPackage) {
  check(json(a.value.manifest) === json(b.manifest), "task already has a different package or idempotency key");
  return a;
}

export class LocalArtifactProvider implements ArtifactProvider {
  constructor(private readonly root: string) {}

  private async packagePath(taskId: string) {
    const id = bridgeId(taskId), path = join(this.root, id);
    try { await verifyBridgeDirectory(this.root); await verifyBridgeDirectory(path); }
    catch (error) { if (missing(error)) return null; throw error; }
    return path;
  }

  async read(taskId: string): Promise<PublishedPackage | null> {
    const path = await this.packagePath(taskId);
    return path ? this.readPackage(path, taskId) : null;
  }

  async metadata(taskId: string): Promise<PublishedManifest | null> {
    const path = await this.packagePath(taskId);
    return path ? this.readManifest(path, taskId) : null;
  }

  async candidates() {
    const entries: { id: string; modified: number }[] = [];
    let before;
    try { before = await verifyBridgeDirectory(this.root); }
    catch (error) { if (missing(error)) return { entries, truncated: false }; throw error; }
    const store = await opendir(this.root);
    let examined = 0, truncated = false;
    for await (const entry of store) {
      if (++examined > catalogScanLimit) { truncated = true; break; }
      if (!key.test(entry.name) || reserved(entry.name)) continue;
      try {
        const info = await lstat(join(this.root, entry.name));
        entries.push({ id: entry.name, modified: info.mtimeMs });
      } catch (error) { if (!missing(error)) throw error; }
    }
    const after = await verifyBridgeDirectory(this.root);
    check(before.dev === after.dev && before.ino === after.ino, "package store changed during catalog read");
    return { entries, truncated };
  }

  private async readManifest(path: string, id: string): Promise<PublishedManifest> {
    const { data, savedAt } = await readBridgeFile(join(path, "manifest.json"), 32768);
    return { manifest: parseManifest(data, id), savedAt };
  }

  async imageInput(taskId: string, artifactId: string, manifestSha256?: string) {
    const path = await this.packagePath(taskId);
    if (!path) return null;
    const { manifest } = await this.readManifest(path, taskId);
    if (manifestSha256 !== undefined && bridgeManifestSha256(manifest) !== manifestSha256) return null;
    const item = manifest.artifacts.find(entry => entry.artifact_id === artifactId && isBridgePng(entry.source_path));
    if (!item) return null;
    const { data } = await readBridgeFile(join(path, "inputs", item.source_path), item.bytes);
    return { path: item.source_path, data: verify(data, item, item.source_path) };
  }

  private async readPackage(path: string, id: string): Promise<PublishedPackage> {
    const { manifest, savedAt } = await this.readManifest(path, id);
    const instructions = verify((await readBridgeFile(join(path, "instructions.md"), 8192)).data, manifest.instructions);
    const inputs: Buffer[] = [];
    for (const item of manifest.artifacts) inputs.push(verify((await readBridgeFile(join(path, "inputs", item.source_path), item.bytes)).data, item, item.source_path));
    return { value: { manifest, instructions, inputs }, savedAt };
  }

  async put(value: ArtifactPackage): Promise<PublishedPackage> {
    const { manifest, instructions, inputs } = value, id = bridgeId(manifest.task_id);
    const encoded = Buffer.from(json(manifest));
    parseManifest(encoded, id);
    verify(instructions, manifest.instructions);
    check(inputs.length === manifest.artifacts.length, "manifest input count differs");
    inputs.forEach((input, index) => {
      const item = manifest.artifacts[index]!;
      verify(input, item, item.source_path);
    });
    await verifyBridgeDirectory(dirname(this.root));
    try { await mkdir(this.root); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    await verifyBridgeDirectory(this.root);
    const prior = await this.read(id);
    if (prior) return samePackage(prior, value);
    const stage = await mkdtemp(join(this.root, ".bridge-stage-"));
    let published = false;
    try {
      for (const leaf of ["inputs", "outputs", "review"]) await mkdir(join(stage, leaf));
      for (const producer of ["muse", "codex"]) await mkdir(join(stage, "outputs", producer));
      for (const [index, item] of manifest.artifacts.entries()) {
        const target = join(stage, "inputs", item.source_path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, inputs[index]!, { flag: "wx", flush: true });
      }
      await writeFile(join(stage, "instructions.md"), instructions, { flag: "wx", flush: true });
      await writeFile(join(stage, "manifest.json"), encoded, { flag: "wx", flush: true });
      samePackage(await this.readPackage(stage, id), value);
      await verifyBridgeDirectory(this.root);
      try { await rename(stage, join(this.root, id)); published = true; }
      catch (error) {
        const winner = await this.read(id);
        if (winner) return samePackage(winner, value);
        throw error;
      }
      const result = await this.read(id);
      check(result, "package publication unavailable");
      return samePackage(result, value);
    } finally {
      if (!published) {
        check(samePath(dirname(stage), this.root), "staging root differs");
        await verifyBridgeDirectory(stage);
        await rm(stage, { recursive: true });
      }
    }
  }
}

/** Filesystem-only simulator. It owns a separate store and makes no network requests. */
export class MockDriveArtifactProvider extends LocalArtifactProvider {}
export type SyncState = "PREPARING_ARTIFACTS" | "INPUTS_READY";
type CatalogEntry = { id: string; state: "needs-check" } |
  { id: string; state: "local-recorded" | "mock-recorded"; project: string; savedAt: string; inputCount: number };

export interface LocalBridgeSelection {
  taskId: string; projectId: string; sourceVersion: string; objective: string; files: string[];
}

export interface Task3BridgeSelection { objective: string; fileIds: string[] }
export class Task3BridgeCapacityError extends Error {
  constructor() { super("出典を含む依頼書が8 KiBを超えています。選ぶ成果や依頼内容を減らしてください。"); }
}
function task3Evidence(evidence: Task3DotsEvidence) {
  check(task3FileBridgeTask(evidence.taskId) && [evidence.configSha256, evidence.reviewSha256, evidence.verificationSha256]
    .every(value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)) && Array.isArray(evidence.files) && evidence.files.length <= 1024,
    "original Task3 review identity is invalid");
  bridgeId(evidence.projectId);
  check(new Set(evidence.files.map(file => file.path)).size === evidence.files.length, "duplicate Task3 result paths");
}
function task3Input(file: Task3DotsEvidence["files"][number]) {
  const path = sourcePath(file.path, true);
  check(typeof file.after === "string" && typeof file.afterSha256 === "string" && /^[a-f0-9]{64}$/.test(file.afterSha256), "complete Task3 result text required");
  const data = Buffer.from(file.after);
  check(data.toString("utf8") === file.after && data.length <= maxFile && sha(data) === file.afterSha256, "Task3 result text differs from its verified SHA-256");
  verifyInput(data, path);
  // A text snapshot keeps code bytes intact while retaining the original path
  // in the hash-bound instructions. No live checkout or Inbox copy is opened.
  return { id: sha(path), path, exportPath: "task3/" + sha(path) + ".txt", data, sha256: file.afterSha256 };
}

function localSelectionContract(selection: LocalBridgeSelection): TaskContract {
  const paths = selection.files;
  return { schema_version: schema, task_id: selection.taskId, project_id: selection.projectId, objective: selection.objective,
    idempotency_key: "local-" + sha(bridgeId(selection.taskId)), source_version: selection.sourceVersion, approved_paths: paths,
    artifact_allowlist: paths.map(path => ({ path, classification, sharing_policy: policy })) };
}

export class TransferService {
  private readonly root: string;
  private readonly local: LocalArtifactProvider;
  private readonly mock: ArtifactProvider;

  constructor(workspace: string) {
    this.root = resolve(workspace);
    this.local = new LocalArtifactProvider(join(this.root, "local"));
    this.mock = new MockDriveArtifactProvider(join(this.root, "mock-drive"));
  }

  async prepare(contract: TaskContract, sourceRoot: string) {
    return this.publish(await this.capture(contract, resolve(sourceRoot)));
  }

  /** List only bounded metadata in the configured source. Preview still checks
   * the exact bytes and permissions of each explicitly selected path. */
  async localCandidates(sourceRoot: string) {
    const source = resolve(sourceRoot);
    check(isAbsolute(sourceRoot) && dirname(source) !== source, "use a dedicated source directory");
    await this.assertLocalSource(source);
    const files: { path: string; bytes: number }[] = [];
    let inspected = 0, truncated = false;
    const visit = async (directory: string, prefix: string, depth: number) => {
      const opening = await verifyBridgeDirectory(directory);
      for await (const entry of await opendir(directory)) {
        if (++inspected > 500 || files.length === 100) { truncated = true; break; }
        const path = prefix + entry.name;
        if (path.length > 180 || !safeSourceSegment(entry.name) || protectedDirectory.test(entry.name) || entry.isSymbolicLink()) continue;
        const local = join(directory, entry.name);
        if (entry.isDirectory()) {
          if (depth === 4) { truncated = true; continue; }
          if (samePath(local, await realpath(local))) await visit(local, path + "/", depth + 1);
          if (inspected > 500 || files.length === 100) { truncated = true; break; }
        } else if (entry.isFile() && inputExtension.test(entry.name)) {
          const info = await lstat(local);
          if (info.isFile() && info.nlink === 1 && info.size <= maxFile && samePath(local, await realpath(local))) files.push({ path, bytes: info.size });
        }
      }
      const closing = await verifyBridgeDirectory(directory);
      check(opening.dev === closing.dev && opening.ino === closing.ino, "source directory changed during listing");
    };
    await visit(source, "", 0);
    return { files: files.sort((a, b) => a.path.localeCompare(b.path, "ja")), truncated };
  }

  async planLocal(selection: LocalBridgeSelection, sourceRoot: string) {
    const source = resolve(sourceRoot), value = await this.capture(localSelectionContract(selection), source);
    const existing = await this.local.read(value.manifest.task_id);
    if (existing) samePackage(existing, value);
    return this.localPlan(source, value);
  }

  async saveLocal(selection: LocalBridgeSelection, sourceRoot: string, approvedScopeSha256: string) {
    check(/^[a-f0-9]{64}$/.test(approvedScopeSha256), "local preparation approval hash is invalid");
    const source = resolve(sourceRoot), value = await this.capture(localSelectionContract(selection), source);
    check(this.localPlan(source, value).scopeSha256 === approvedScopeSha256, "local preparation differs from the approved plan");
    return this.publish(value);
  }

  task3Candidates(evidence: Task3DotsEvidence) {
    task3Evidence(evidence);
    return evidence.files.map(file => {
      try { const input = task3Input(file); return { id: input.id, path: input.path, bytes: input.data.length, sha256: input.sha256, available: true as const }; }
      catch { return { id: sha(file.path), path: file.path, available: false as const }; }
    });
  }

  async planTask3(evidence: Task3DotsEvidence, selection: Task3BridgeSelection) {
    const value = this.captureTask3(evidence, selection), existing = await this.local.read(value.manifest.task_id);
    if (existing) samePackage(existing, value);
    return this.task3Plan(evidence, value);
  }

  async saveTask3(evidence: Task3DotsEvidence, selection: Task3BridgeSelection, scopeSha256: string) {
    check(/^[a-f0-9]{64}$/.test(scopeSha256), "Task3 preparation approval hash is invalid");
    const value = this.captureTask3(evidence, selection);
    check(this.task3Plan(evidence, value).scopeSha256 === scopeSha256, "Task3 preparation differs from the approved plan");
    return this.publish(value);
  }

  private task3Plan(evidence: Task3DotsEvidence, value: ArtifactPackage) {
    const source = { taskId: evidence.taskId, configSha256: evidence.configSha256, reviewSha256: evidence.reviewSha256,
      verificationSha256: evidence.verificationSha256 };
    return { state: "TASK3_PLAN" as const, source, scopeSha256: sha(json({ schema: "negi-file-bridge-task3-plan/1", source,
      workspace: this.root, manifest: value.manifest })), manifest: value.manifest, instructions: value.instructions.toString("utf8") };
  }

  private captureTask3(evidence: Task3DotsEvidence, selection: Task3BridgeSelection): ArtifactPackage {
    task3Evidence(evidence);
    check(typeof selection.objective === "string" && selection.objective.trim().length > 0 && Buffer.byteLength(selection.objective) <= task3FileBridgeObjectiveBytes,
      "Task3 analysis objective is invalid");
    check(Array.isArray(selection.fileIds) && selection.fileIds.length > 0 && selection.fileIds.length <= maxInputs &&
      new Set(selection.fileIds).size === selection.fileIds.length && selection.fileIds.every(id => /^[a-f0-9]{64}$/.test(id)), "select bounded unique Task3 result IDs");
    const chosen = selection.fileIds.map(id => { const file = evidence.files.find(file => sha(file.path) === id); check(file, "Task3 result ID is unavailable"); return task3Input(file); })
      .sort((a, b) => a.path < b.path ? -1 : 1);
    const lineage = { task_id: evidence.taskId, config_sha256: evidence.configSha256, review_sha256: evidence.reviewSha256,
      verification_sha256: evidence.verificationSha256, fixed_verification: evidence.fixedVerification,
      files: chosen.map(file => ({ original_path: file.path, package_path: file.exportPath, sha256: file.sha256, bytes: file.data.length })) };
    const identity = sha(json({ lineage, objective: selection.objective })), paths = chosen.map(file => file.exportPath);
    const contract = parseBridgeContract({ schema_version: schema, task_id: evidence.taskId + "-muse-" + identity.slice(0, 16), project_id: evidence.projectId,
      idempotency_key: "task3-" + identity, source_version: "task3-review-" + evidence.reviewSha256, objective: selection.objective,
      approved_paths: paths, artifact_allowlist: paths.map(path => ({ path, classification, sharing_policy: policy })) });
    const instructions = Buffer.from(`# ${contract.task_id}\n\n${contract.objective}\n\n` +
      "以下は署名済みTask3レビューから選択した成果の固定テキスト資料です。元のファイル名と資料名を照合してください。成果のOwner受入・反映や、Museでの取得を意味しません。\n\n" +
      JSON.stringify(lineage, null, 2) + "\n\n結果にはタスクID、manifest.jsonの入力SHA-256、根拠、未解決項目を含めてください。公開共有は行わないでください。\n");
    if (instructions.length > 8192) throw new Task3BridgeCapacityError();
    check(chosen.reduce((sum, file) => sum + file.data.length, 0) <= maxPackage, "Task3 result package is too large");
    return { manifest: { schema_version: schema, task_id: contract.task_id, project_id: contract.project_id, idempotency_key: contract.idempotency_key,
      source_version: contract.source_version, instructions: digest(instructions), artifacts: chosen.map(file => ({ artifact_id: artifactId(contract.task_id, file.exportPath),
        source_type: "task3_review", source_path: file.exportPath, classification, sharing_policy: policy, ...digest(file.data) })) }, instructions, inputs: chosen.map(file => file.data) };
  }

  private localPlan(source: string, value: ArtifactPackage) {
    const { manifest, instructions } = value;
    const scopeSha256 = sha(json({ schema: "negi-file-bridge-local-plan/1", source, workspace: this.root, manifest }));
    return { state: "LOCAL_PLAN" as const, scopeSha256, manifest, instructions: instructions.toString("utf8") };
  }

  private async assertLocalSource(source: string) {
    check(!source.split(sep).some(segment => protectedDirectory.test(segment)), "protected source directory");
    await verifyBridgeDirectory(this.root); await verifyBridgeDirectory(source);
    check(!inside(source, this.root) && !inside(this.root, source), "source and package stores must be disjoint");
  }

  private async capture(contract: TaskContract, source: string): Promise<ArtifactPackage> {
    const task = parseBridgeContract(contract);
    await this.assertLocalSource(source);
    const inputs: Buffer[] = [], artifacts: ArtifactEntry[] = [];
    let total = 0;
    for (const { path } of [...task.artifact_allowlist].sort((a, b) => a.path < b.path ? -1 : 1)) {
      const { data } = await readBridgeFile(join(source, path), Math.min(maxFile, maxPackage - total));
      verifyInput(data, path);
      total += data.length; inputs.push(data);
      artifacts.push({ artifact_id: artifactId(task.task_id, path), source_type: "local_file", source_path: path,
        classification, sharing_policy: policy, ...digest(data) });
    }
    const instructions = Buffer.from(`# ${task.task_id}\n\n${task.objective}\n\n` +
      "結果にはタスクID、manifest.json にある入力SHA-256、根拠、未解決項目を含めてください。公開共有は行わないでください。\n");
    const manifest: ArtifactManifest = { schema_version: schema, task_id: task.task_id, project_id: task.project_id,
      idempotency_key: task.idempotency_key, source_version: task.source_version, instructions: digest(instructions), artifacts };
    return { manifest, instructions, inputs };
  }

  private async publish(value: ArtifactPackage) {
    const local = await this.local.put(value);
    await this.mock.put(local.value);
    return this.status(value.manifest.task_id);
  }

  async resume(taskId: string, expectedManifestSha256?: string) {
    const local = await this.local.read(taskId);
    check(local, "verified local package is unavailable");
    if (expectedManifestSha256 !== undefined)
      check(bridgeManifestSha256(local.value.manifest) === expectedManifestSha256, "local package differs from the displayed version");
    await this.mock.put(local.value);
    return this.status(taskId);
  }

  async status(taskId: string) {
    await verifyBridgeDirectory(this.root);
    const local = await this.local.read(taskId), mock = await this.mock.read(taskId);
    check(!mock || local, "local origin missing for Mock Drive package");
    if (!local) return null;
    if (mock) samePackage(mock, local.value);
    const state: SyncState = mock ? "INPUTS_READY" : "PREPARING_ARTIFACTS";
    return { state, provider: "mock-drive", manifest: local.value.manifest,
      events: [{ kind: "local-verified", at: local.savedAt }, ...(mock ? [{ kind: "mock-verified", at: mock.savedAt }] : [])] };
  }

  /** Catalog labels only describe saved manifests. Detail reads still verify
   * every input, so a listing never reports an uninspected package as ready. */
  async catalog(page: number) {
    check(Number.isInteger(page) && page >= 1 && page <= maxBridgeCatalogPage, "invalid catalog page");
    await verifyBridgeDirectory(this.root);
    const stores = await Promise.all([this.local.candidates(), this.mock.candidates()]);
    const candidates = new Map<string, number>();
    for (const store of stores) for (const { id, modified } of store.entries) {
      candidates.set(id, Math.max(candidates.get(id) ?? -Infinity, modified));
    }
    const sorted = [...candidates].sort(([a, left], [b, right]) => right - left || a.localeCompare(b, "en"));
    const visible = sorted.slice((page - 1) * catalogPageSize, page * catalogPageSize);
    const entries: CatalogEntry[] = [];
    for (let offset = 0; offset < visible.length; offset += 5) {
      entries.push(...await Promise.all(visible.slice(offset, offset + 5).map(async ([id]): Promise<CatalogEntry> => {
        try {
          const [local, mock] = await Promise.all([this.local.metadata(id), this.mock.metadata(id)]);
          if (!local || (mock && json(mock.manifest) !== json(local.manifest))) return { id, state: "needs-check" };
          return { id, state: mock ? "mock-recorded" : "local-recorded", project: local.manifest.project_id,
            savedAt: mock?.savedAt ?? local.savedAt, inputCount: local.manifest.artifacts.length };
        } catch { return { id, state: "needs-check" }; }
      })));
    }
    return { page, entries, more: sorted.length > page * catalogPageSize, truncated: stores.some(store => store.truncated) };
  }

  async input(taskId: string, artifactId: string, imagePreview = false, manifestSha256?: string) {
    if (imagePreview) return this.local.imageInput(taskId, artifactId, manifestSha256);
    const local = await this.local.read(taskId);
    const index = local?.value.manifest.artifacts.findIndex(item => item.artifact_id === artifactId) ?? -1;
    if (!local || index < 0) return null;
    return { path: local.value.manifest.artifacts[index]!.source_path, data: local.value.inputs[index]! };
  }

  async planningInput(taskId: string, manifestSha256: string, artifactId: string) {
    const local = await this.local.read(taskId);
    if (!local || bridgeManifestSha256(local.value.manifest) !== manifestSha256) return null;
    const index = local.value.manifest.artifacts.findIndex(item => item.artifact_id === artifactId);
    if (index < 0) return null;
    const { source_path: path, sha256, bytes } = local.value.manifest.artifacts[index]!;
    const data = local.value.inputs[index]!, item = { projectId: local.value.manifest.project_id, path, sha256, bytes };
    return isBridgePng(path) ? { ...item, kind: "png" as const, data } : { ...item, kind: "text" as const, text: safeText(data) };
  }
}
