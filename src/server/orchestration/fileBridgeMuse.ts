import { createHash, randomUUID } from "node:crypto";
import { mkdir, opendir, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { bridgeId, LocalArtifactProvider, readBridgeFile, verifyBridgeDirectory, type ArtifactManifest } from "./fileBridge.ts";
import { isMuseReadProbe, museProbeReadback, museProbeReplyInstructions, type MuseProbeReadback } from "./fileBridgeMuseProbe.ts";
import { withMasterStorageGuard } from "./masterStorageGuard.ts";

const resultSchema = "negi-muse-result/1";
export const maxMuseResultBytes = 24_576;
const maxRecords = 20;
const recorder = {
  "manual-paste": "authenticated-file-bridge-user",
  "local-file-import": "local-cli-user",
  "drive-return": "local-drive-reader",
  "simulated-drive-return": "simulated-drive-reader",
} as const;
type MuseResultOrigin = keyof typeof recorder;
const encoded = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";

export class MuseResultInputError extends Error {
  constructor(message: string, readonly status = 422) { super(message); }
}

function input(value: unknown, message: string): asserts value {
  if (!value) throw new MuseResultInputError(message);
}

function check(value: unknown): asserts value {
  if (!value) throw new Error("File Bridge: saved Muse result could not be verified");
}

export const museManifestHash = (manifest: ArtifactManifest) => hash(encoded(manifest));

export function museResultTemplate(manifest: ArtifactManifest) {
  return { schema_version: resultSchema, task_id: manifest.task_id,
    input_artifact_ids: manifest.artifacts.map(item => item.artifact_id), input_sha256: manifest.artifacts.map(item => item.sha256),
    findings: [] as string[], evidence_refs: [] as string[], unresolved_questions: [] as string[] };
}

export function museDriveHandoff(manifest: ArtifactManifest, folderId: string, returnFileId?: string) {
  const folderUrl = `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
  const prompt = [`タスク ${manifest.task_id} の調査資料です。`, folderUrl,
    "権限のあるGoogleアカウントでフォルダを開き、instructions.md と次の入力を確認してください。",
    ...manifest.artifacts.map(item => `- inputs/${item.source_path}`),
    "依頼書に沿って調査し、次の形式でJSON本文のみを返してください。アクセスできない場合は所見にその事実を、未解決項目に理由を記載してください。共有設定は変更しないでください。",
    ...(returnFileId ? [`既存の outputs/muse/report.json の内容を同じファイルIDのまま更新してください。https://drive.google.com/open?id=${encodeURIComponent(returnFileId)}`,
      "更新できない場合はJSON本文を回答に返してください。"] : []),
    ...(isMuseReadProbe(manifest) ? [museProbeReplyInstructions] : []), JSON.stringify(museResultTemplate(manifest), null, 2)].join("\n");
  return { folderUrl, prompt };
}

export function museHandoffFromDriveReceipt(manifest: ArtifactManifest, receipt: {
  folderId: string; mode: "google-drive" | "simulated"; verifiedAt: string; museReturn?: { fileId: string };
}) {
  if (receipt.mode !== "google-drive") return undefined;
  return { state: "MUSE_HANDOFF_READY" as const, task_id: manifest.task_id, manifest_sha256: museManifestHash(manifest),
    drive_verified_at: receipt.verifiedAt, ...museDriveHandoff(manifest, receipt.folderId, receipt.museReturn?.fileId) };
}

function notes(value: unknown, required = false): string[] {
  input(Array.isArray(value) && value.length <= 16 && (!required || value.length > 0) && value.every(note =>
    typeof note === "string" && note.trim() && Buffer.byteLength(note) <= 2048 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(note) &&
    Buffer.from(note).toString("utf8") === note), "所見・根拠・未解決項目を文字列の配列で入力してください。");
  return value;
}

function parseResult(raw: string, manifest: ArtifactManifest) {
  input(typeof raw === "string" && raw.length > 0 && Buffer.byteLength(raw) <= maxMuseResultBytes && Buffer.from(raw).toString("utf8") === raw,
    "Museの回答を24 KiB以内のJSONで入力してください。");
  let value: Record<string, unknown>;
  try { value = JSON.parse(raw.replace(/^\uFEFF/, "")); }
  catch { throw new MuseResultInputError("Museの回答はJSONの本文だけを入力してください。"); }
  const template = museResultTemplate(manifest);
  input(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).sort().join("\0") === Object.keys(template).sort().join("\0") && value.schema_version === resultSchema,
    "指定のJSON形式でMuseの回答を入力してください。");
  input(value.task_id === manifest.task_id, "回答のタスクIDが一致しません。");
  const ids = value.input_artifact_ids, digests = value.input_sha256;
  input(Array.isArray(ids) && Array.isArray(digests) && ids.length === template.input_artifact_ids.length && digests.length === ids.length &&
    new Set(ids).size === ids.length && manifest.artifacts.every(item => digests[ids.indexOf(item.artifact_id)] === item.sha256),
    "回答の入力資料IDまたはSHA-256が一致しません。");
  return { ...template, findings: notes(value.findings, true), evidence_refs: notes(value.evidence_refs), unresolved_questions: notes(value.unresolved_questions) };
}

interface MuseResultRecord {
  schema: "negi-muse-result-record/1";
  id: string;
  origin: MuseResultOrigin;
  recordedBy: (typeof recorder)[MuseResultOrigin];
  recordedAt: string;
  manifestSha256: string;
  response: ReturnType<typeof parseResult>;
  raw: string;
  drive?: MuseDriveObservation;
}

export interface MuseDriveObservation { fileId: string; version: string; sha256: string }
function checkedDriveObservation(origin: MuseResultOrigin, observation: MuseDriveObservation | undefined, raw: string) {
  const fromDrive = origin === "drive-return" || origin === "simulated-drive-return";
  check(fromDrive === Boolean(observation));
  if (!observation) return undefined;
  check(Object.keys(observation).sort().join(",") === "fileId,sha256,version" && typeof observation.fileId === "string" &&
    /^[A-Za-z0-9_-]{1,128}$/.test(observation.fileId) && typeof observation.version === "string" &&
    /^[1-9][0-9]{0,19}$/.test(observation.version) && observation.sha256 === hash(raw));
  return { fileId: observation.fileId, version: observation.version, sha256: observation.sha256 };
}

function resultId(manifestSha256: string, response: ReturnType<typeof parseResult>) {
  return hash(encoded({ manifestSha256, response }));
}

function driveRecordKey(id: string, origin: MuseResultOrigin, drive: MuseDriveObservation) {
  return "drive-" + hash(encoded({ id, origin, drive }));
}

async function readRecord(path: string, manifest: ArtifactManifest, key: string) {
  let data: Buffer;
  try { ({ data } = await readBridgeFile(path, 131_072)); }
  catch (error) { if (missing(error)) return null; throw error; }
  let record: MuseResultRecord, response: ReturnType<typeof parseResult>;
  try {
    record = JSON.parse(data.toString("utf8")) as MuseResultRecord;
    response = parseResult(record.raw, manifest);
  } catch { throw new Error("File Bridge: saved Muse result could not be verified"); }
  const manifestSha256 = museManifestHash(manifest), id = resultId(manifestSha256, response);
  check(typeof record.origin === "string" && Object.hasOwn(recorder, record.origin) && record.id === id &&
    typeof record.recordedAt === "string" && new Date(record.recordedAt).toISOString() === record.recordedAt);
  const drive = checkedDriveObservation(record.origin, record.drive, record.raw);
  check(key.startsWith("drive-") ? drive && key === driveRecordKey(id, record.origin, drive) : key === id);
  const expected: MuseResultRecord = { schema: "negi-muse-result-record/1", id, origin: record.origin, recordedBy: recorder[record.origin],
    recordedAt: record.recordedAt, manifestSha256, response, raw: record.raw, ...(drive ? { drive } : {}) };
  check(data.equals(Buffer.from(encoded(expected))));
  return expected;
}

async function recordNames(root: string) {
  const names: string[] = [], driveNames: string[] = [];
  try { await verifyBridgeDirectory(root); }
  catch (error) { if (missing(error)) return { names, driveNames, limited: false }; throw error; }
  const directory = await opendir(root);
  let examined = 0;
  for await (const entry of directory) {
    if (++examined > 64) return { names, driveNames, limited: true };
    if (/^[a-f0-9]{64}\.json$/.test(entry.name)) names.push(entry.name);
    else if (/^drive-[a-f0-9]{64}\.json$/.test(entry.name)) driveNames.push(entry.name);
  }
  return { names, driveNames, limited: false };
}

type DriveResultRecord = Pick<MuseResultRecord, "origin" | "recordedAt" | "raw"> & { drive: MuseDriveObservation };

export class FileBridgeMuseResults {
  private readonly workspace: string;
  constructor(workspace: string) { this.workspace = resolve(workspace); }

  private root(taskId: string) { return join(this.workspace, ".muse-results", bridgeId(taskId)); }

  async list(manifest: ArtifactManifest) {
    const root = this.root(manifest.task_id), { names, driveNames, limited } = await recordNames(root);
    const entries: (MuseResultRecord & { probe?: MuseProbeReadback; driveObservations?: DriveResultRecord[] })[] = [];
    let needsCheck = limited || names.length > maxRecords || driveNames.length > maxRecords;
    let readback: ReturnType<typeof museProbeReadback> | undefined;
    if (names.length && isMuseReadProbe(manifest)) {
      try {
        const saved = await new LocalArtifactProvider(join(this.workspace, "local")).read(manifest.task_id);
        check(saved && museManifestHash(saved.value.manifest) === museManifestHash(manifest));
        readback = museProbeReadback(saved.value);
      } catch { needsCheck = true; }
    }
    for (const name of names.slice(0, maxRecords)) {
      try {
        const entry = await readRecord(join(root, name), manifest, name.slice(0, -5));
        if (!entry) needsCheck = true;
        else entries.push(readback ? { ...entry, probe: readback(entry.response.evidence_refs) } : entry);
      } catch { needsCheck = true; }
    }
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    for (const name of driveNames.slice(0, maxRecords).sort()) {
      try {
        const observation = await readRecord(join(root, name), manifest, name.slice(0, -5));
        const entry = observation && byId.get(observation.id);
        if (!observation?.drive || !entry) needsCheck = true;
        else (entry.driveObservations ??= []).push({ origin: observation.origin, recordedAt: observation.recordedAt,
          raw: observation.raw, drive: observation.drive });
      } catch { needsCheck = true; }
    }
    return { entries: entries.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)), needsCheck };
  }

  async read(manifest: ArtifactManifest, id: string) {
    check(/^[a-f0-9]{64}$/.test(id));
    return readRecord(join(this.root(manifest.task_id), id + ".json"), manifest, id);
  }

  async importFile(taskId: string, expectedManifestSha256: string, path: string) {
    const { data } = await readBridgeFile(resolve(path), maxMuseResultBytes);
    return this.save(taskId, expectedManifestSha256, decodeResult(data), "local-file-import");
  }

  importDrive(taskId: string, expectedManifestSha256: string, data: Buffer, observation: MuseDriveObservation, simulated: boolean) {
    return this.save(taskId, expectedManifestSha256, decodeResult(data), simulated ? "simulated-drive-return" : "drive-return", observation);
  }

  async save(taskId: string, expectedManifestSha256: string, raw: string, origin: MuseResultOrigin = "manual-paste", observation?: MuseDriveObservation) {
    const drive = checkedDriveObservation(origin, observation, raw);
    const local = new LocalArtifactProvider(join(this.workspace, "local"));
    const current = async () => {
      const saved = await local.read(taskId), manifest = saved?.value.manifest;
      if (!manifest || museManifestHash(manifest) !== expectedManifestSha256) {
        throw new MuseResultInputError("表示中の資料の版が変わりました。入力資料を照合し直してください。", 409);
      }
      return manifest;
    };
    const manifest = await current(), response = parseResult(raw, manifest);
    const id = resultId(expectedManifestSha256, response), root = this.root(taskId);
    for (const directory of [join(this.workspace, ".muse-results"), root]) {
      try { await mkdir(directory); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      await verifyBridgeDirectory(directory);
    }
    return withMasterStorageGuard(root, async () => {
      await current();
      const prior = await readRecord(join(root, id + ".json"), manifest, id);
      const observationKey = drive && driveRecordKey(id, origin, drive);
      if (prior && (!observationKey || (prior.drive && driveRecordKey(id, prior.origin, prior.drive) === observationKey))) return prior;
      // Keep the original response and its approved hash. Store later Drive bytes separately.
      const key = (prior && observationKey) || id, target = join(root, key + ".json");
      if (prior) {
        const observed = await readRecord(target, manifest, key);
        if (observed) return observed;
      }
      const { names, driveNames, limited } = await recordNames(root);
      if (limited || (prior ? driveNames : names).length >= maxRecords) throw new MuseResultInputError("このタスクの保存件数の上限に達しました。", 409);
      const record: MuseResultRecord = { schema: "negi-muse-result-record/1", id, origin, recordedBy: recorder[origin],
        recordedAt: new Date().toISOString(), manifestSha256: expectedManifestSha256, response, raw, ...(drive ? { drive } : {}) };
      const stage = join(root, `.muse-stage-${randomUUID()}.tmp`);
      try {
        await writeFile(stage, encoded(record), { flag: "wx", mode: 0o600, flush: true });
        await rename(stage, target);
      } finally { await unlink(stage).catch(error => { if (!missing(error)) throw error; }); }
      const committed = await readRecord(target, manifest, key);
      check(committed);
      return committed;
    });
  }
}

function decodeResult(data: Buffer) {
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data); }
  catch { throw new MuseResultInputError("Museの回答ファイルはUTF-8で保存してください。"); }
}
