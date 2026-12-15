import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, opendir, rename, unlink, writeFile } from "node:fs/promises";
import { join, posix, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { bridgeId, bridgeManifestSha256, LocalArtifactProvider, readBridgeFile, verifyBridgeDirectory, type ArtifactManifest } from "./fileBridge.ts";
import { withMasterStorageGuard } from "./masterStorageGuard.ts";
import { FileBridgeMuseResults, maxMuseResultBytes, museHandoffFromDriveReceipt } from "./fileBridgeMuse.ts";
import { isBridgePng } from "./fileBridgePng.ts";

const origin = "https://www.googleapis.com";
const files = "/drive/v3/files";
const upload = "/upload/drive/v3/files";
const folderMime = "application/vnd.google-apps.folder";
const fields = "id,name,mimeType,parents,trashed,driveId,ownedByMe,appProperties,size,sha256Checksum,version,capabilities(canAddChildren)";
const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const encoded = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const safeId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) && value !== "root";

function check(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(`File Bridge: ${reason}`);
}

export interface DriveDestination { folderId: string; permissionIds: readonly string[] }
interface DriveScope extends DriveDestination { schema: "negi-drive-transfer/1"; taskId: string; manifestSha256: string }
const museReturnPath = "outputs/muse/report.json";
const museReturnPlaceholder = (scope: DriveScope) =>
  Buffer.from(encoded({ schema_version: "negi-muse-return-slot/1", task_id: scope.taskId, manifest_sha256: scope.manifestSha256 }));
interface PreparedEntry { path: string; bytes: Buffer | null; mime: string }
interface RemoteEntry extends PreparedEntry { id: string; parent: string; name: string; marker: string }
interface RemoteFile {
  id?: string; name?: string; mimeType?: string; parents?: string[]; trashed?: boolean; driveId?: string; ownedByMe?: boolean;
  appProperties?: { negiBridge?: string }; size?: string; sha256Checksum?: string; version?: string; capabilities?: { canAddChildren?: boolean };
}

function driveScope(manifest: ArtifactManifest, destination: DriveDestination): DriveScope {
  const folderId = destination.folderId, permissionIds = [...destination.permissionIds].sort();
  check(safeId(folderId) && permissionIds.length > 0 && permissionIds.length <= 20 &&
    permissionIds.every(safeId) && new Set(permissionIds).size === permissionIds.length, "invalid Drive folder or approved permission IDs");
  return { schema: "negi-drive-transfer/1", taskId: bridgeId(manifest.task_id), folderId, permissionIds, manifestSha256: bridgeManifestSha256(manifest) };
}

function driveLayout(manifest: ArtifactManifest, checkPathLimit = true) {
  const dirs = new Set(["", "inputs", "outputs", "outputs/muse", "outputs/codex", "review"]);
  const media = manifest.artifacts.map(item => {
    const path = `inputs/${item.source_path}`;
    for (let parent = posix.dirname(path); parent !== "."; parent = posix.dirname(parent)) dirs.add(parent);
    return { path, bytes: item.bytes, sha256: item.sha256 };
  });
  const files = [...media, { path: "instructions.md", ...manifest.instructions },
    { path: "manifest.json", bytes: Buffer.byteLength(encoded(manifest)), sha256: bridgeManifestSha256(manifest) }];
  if (checkPathLimit) check(dirs.size + files.length <= 100, "Drive package contains too many paths");
  return { dirs: [...dirs].sort(), files };
}

/** Display the layout of the already-verified local manifest without selecting a destination. */
export function driveTransferContents(manifest: ArtifactManifest) {
  const { dirs, files } = driveLayout(manifest, false);
  return { files, fitsDriveLayout: dirs.length + files.length <= 100 };
}

async function prepared(workspace: string, taskId: string, destination: DriveDestination) {
  const saved = await new LocalArtifactProvider(join(resolve(workspace), "local")).read(bridgeId(taskId));
  check(saved, "verified local package is unavailable");
  const { manifest, instructions, inputs } = saved.value, layout = driveLayout(manifest);
  const contents = [...inputs, instructions, Buffer.from(encoded(manifest))];
  const entries: PreparedEntry[] = [...layout.dirs.map(path => ({ path, bytes: null, mime: folderMime })),
    ...layout.files.map(({ path }, index) => ({ path, bytes: contents[index]!,
      mime: isBridgePng(path) ? "image/png" : path.toLowerCase().endsWith(".json") ? "application/json" : "text/plain" }))];
  const scope = driveScope(manifest, destination);
  return { manifest, entries, scope, scopeSha256: digest(encoded(scope)) };
}

type PreparedTransfer = Awaited<ReturnType<typeof prepared>>;
function transferPreview({ entries, scope, scopeSha256 }: PreparedTransfer) {
  return { ...scope, scopeSha256, files: entries.flatMap(entry => entry.bytes === null ? [] :
    [{ path: entry.path, bytes: entry.bytes.length, sha256: digest(entry.bytes) }]) };
}

type TransferOnlyPlan = ReturnType<typeof transferPreview>;
function transferWithMuseReturn(plan: PreparedTransfer) {
  const { scopeSha256: transferScopeSha256, ...outbound } = transferPreview(plan), bytes = museReturnPlaceholder(plan.scope);
  const operation = { ...outbound, schema: "negi-drive-transfer-with-muse-return/1" as const, transferScopeSha256,
    museReturn: { path: museReturnPath, bytes: bytes.length, sha256: digest(bytes), maxBytes: maxMuseResultBytes } };
  return { ...operation, scopeSha256: digest(encoded(operation)) };
}

export type DriveTransferPlan = TransferOnlyPlan | ReturnType<typeof transferWithMuseReturn>;
export async function previewDriveTransfer(workspace: string, taskId: string, destination: DriveDestination, includeMuseReturn = false): Promise<DriveTransferPlan> {
  const plan = await prepared(workspace, taskId, destination);
  return includeMuseReturn ? transferWithMuseReturn(plan) : transferPreview(plan);
}

interface DriveSession { getAccessToken: () => Promise<string>; request?: typeof fetch }
function api(path: string, params: Record<string, string> = {}) {
  const url = new URL(path, origin);
  url.search = new URLSearchParams(params).toString();
  return url;
}

async function consume(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return Buffer.concat(chunks, size);
      size += next.value.length;
      check(size <= limit, "Drive response exceeded the allowed size");
      chunks.push(next.value);
    }
  } catch {
    await reader.cancel().catch(() => {});
    throw new Error("File Bridge: Drive response could not be verified");
  } finally { reader.releaseLock(); }
}

async function body<T>(response: Response, statuses: number[] = [200]): Promise<T> {
  if (!statuses.includes(response.status)) await discard(response);
  check(statuses.includes(response.status), `Drive request did not succeed (${response.status})`);
  const bytes = await consume(response, 65_536);
  try {
    const value = JSON.parse(bytes.toString("utf8"));
    check(value && typeof value === "object" && !Array.isArray(value), "invalid Drive response object");
    return value as T;
  } catch { throw new Error("File Bridge: invalid Drive response object"); }
}

async function discard(response: Response) {
  await response.body?.cancel().catch(() => {});
}

class DriveClient {
  constructor(private readonly session: DriveSession, private readonly approved: readonly string[]) {}

  private async request(url: URL, method = "GET", headers: Record<string, string> = {}, bytes?: Buffer) {
    check(url.origin === origin && !url.username && !url.password && !url.hash, "unapproved Drive request origin");
    let token: string;
    try { token = await this.session.getAccessToken(); }
    catch { throw new Error("File Bridge: Drive authorization unavailable"); }
    check(typeof token === "string" && token.length > 0 && token.length <= 8192 && /^[A-Za-z0-9._~+/-]+=*$/.test(token), "invalid Drive access token");
    try {
      return await (this.session.request ?? fetch)(url, { method, redirect: "manual", signal: AbortSignal.timeout(20_000),
        headers: { ...headers, Authorization: `Bearer ${token}` }, ...(bytes ? { body: Uint8Array.from(bytes) } : {}) });
    } catch { throw new Error("File Bridge: Drive transport interrupted"); }
  }

  async get(id: string) {
    const response = await this.request(api(`${files}/${id}`, { fields }));
    if (response.status === 404) { await discard(response); return null; }
    return body<RemoteFile>(response);
  }

  async allocate(count: number) {
    const result = await body<{ ids?: unknown[] }>(await this.request(api(`${files}/generateIds`, { count: String(count), space: "drive", type: "files" })));
    check(Array.isArray(result.ids) && result.ids.length === count && result.ids.every(safeId) && new Set(result.ids).size === count,
      "Drive generated IDs were missing or duplicated");
    return result.ids;
  }

  async accountPermissionId() {
    const { user } = await body<{ user?: { permissionId?: string } }>(await this.request(api("/drive/v3/about", { fields: "user(permissionId)" })));
    check(safeId(user?.permissionId), "Drive account identity is unavailable");
    return user.permissionId;
  }

  async dedicatedFolder(id: string, name: string, marker: string) {
    let folder = await this.get(id);
    if (!folder) {
      // An omitted parent creates the folder in My Drive. The API call
      // supplies no sharing change and no destination from remote text.
      const metadata = Buffer.from(encoded({ id, name, mimeType: folderMime, appProperties: { negiBridge: marker } }));
      const response = await this.request(api(files, { fields }), "POST", { "Content-Type": "application/json" }, metadata);
      if (response.status === 409) { await discard(response); folder = await this.get(id); }
      else folder = await body<RemoteFile>(response, [200, 201]);
    }
    check(folder?.id === id && folder.name === name && folder.mimeType === folderMime && folder.trashed === false && folder.driveId == null &&
      folder.ownedByMe === true && folder.capabilities?.canAddChildren === true && folder.appProperties?.negiBridge === marker,
      "Drive exchange folder does not match the saved owner reservation");
    await this.assertPrivate(id);
  }

  async assertPrivate(id: string) {
    const approved = this.approved;
    const result = await body<{ permissions?: { id?: string; type?: string; role?: string; deleted?: boolean }[]; nextPageToken?: string }>(
      await this.request(api(`${files}/${id}/permissions`, { fields: "nextPageToken,permissions(id,type,role,deleted)", pageSize: "100" })));
    check(!result.nextPageToken && Array.isArray(result.permissions) && result.permissions.length === approved.length &&
      result.permissions.filter(permission => permission.role === "owner").length === 1 && result.permissions.every(permission =>
        permission.type === "user" && permission.deleted !== true && (permission.role === "owner" || permission.role === "reader")) &&
      result.permissions.map(permission => permission.id).sort().every((id, index) => id === approved[index]), "Drive folder access differs from approved users");
    return result.permissions.find(permission => permission.role === "owner")!.id;
  }

  async assertItemName(parent: string, name: string, expectedId?: string) {
    const result = await body<{ files?: { id: string }[]; nextPageToken?: string }>(await this.request(api(files, {
      q: `'${parent}' in parents and name = '${name.replace(/[\\']/g, "\\$&")}' and trashed = false`,
      fields: "nextPageToken,files(id)", pageSize: "2", spaces: "drive",
    })));
    check(!result.nextPageToken && Array.isArray(result.files) && result.files.length <= 1 &&
      result.files.every(file => expectedId !== undefined && file?.id === expectedId),
      "Drive already contains another item with this name");
    return result.files[0]?.id ?? null;
  }

  assertEntry(row: RemoteFile, entry: RemoteEntry) {
    check(row.id === entry.id && row.name === entry.name && row.mimeType === entry.mime && row.trashed === false && row.driveId == null &&
      row.parents?.length === 1 && row.parents[0] === entry.parent && row.appProperties?.negiBridge === entry.marker,
      "Drive item does not match the reserved identity and parent");
  }

  private metadata(entry: RemoteEntry) {
    return Buffer.from(encoded({ id: entry.id, name: entry.name, mimeType: entry.mime, parents: [entry.parent], appProperties: { negiBridge: entry.marker } }));
  }

  async folder(entry: RemoteEntry) {
    let remote = await this.get(entry.id);
    if (!remote) {
      const response = await this.request(api(files, { fields }), "POST", { "Content-Type": "application/json" }, this.metadata(entry));
      if (response.status === 409) { await discard(response); remote = await this.get(entry.id); }
      else remote = await body<RemoteFile>(response, [200, 201]);
    }
    check(remote?.capabilities?.canAddChildren === true, "Drive child folder cannot be used");
    this.assertEntry(remote, entry);
  }

  async verified(entry: RemoteEntry, owner?: string): Promise<boolean> {
    const remote = await this.get(entry.id);
    if (!remote) return false;
    this.assertEntry(remote, entry);
    const actualOwner = await this.assertPrivate(entry.id);
    check(owner === undefined || actualOwner === owner, "Drive file ownership changed");
    const bytes = entry.bytes!;
    check(remote.size === String(bytes.length), "Drive file size differs");
    const checksum = remote.sha256Checksum ?? digest(await this.readMedia(entry.id, bytes.length));
    check(checksum === digest(bytes), "Drive file SHA-256 differs");
    return true;
  }

  async readMedia(id: string, limit: number) {
    const response = await this.request(api(`${files}/${id}`, { alt: "media" }));
    if (response.status !== 200) await discard(response);
    check(response.status === 200, "Drive bytes could not be verified");
    return consume(response, limit);
  }

  async put(entry: RemoteEntry, assertDestination: () => Promise<void>) {
    if (await this.verified(entry)) return;
    const bytes = entry.bytes!;
    for (let sessionAttempt = 0; sessionAttempt < 2; sessionAttempt++) {
      await assertDestination();
      const start = await this.request(api(upload, { uploadType: "resumable", fields }), "POST", {
        "Content-Type": "application/json", "X-Upload-Content-Length": String(bytes.length), "X-Upload-Content-Type": entry.mime,
      }, this.metadata(entry));
      await discard(start);
      if (start.status === 409) { check(await this.verified(entry), "Drive upload conflict was not verifiable"); return; }
      const location = start.headers.get("location");
      check(start.status === 200 && location && location.length <= 4096, "Drive resumable session unavailable");
      let session: URL;
      try { session = new URL(location); } catch { throw new Error("File Bridge: invalid Drive session location"); }
      check(session.origin === origin && session.pathname === upload && !session.username && !session.password && !session.hash &&
        session.searchParams.getAll("upload_id").length === 1 && session.searchParams.get("upload_id"), "unapproved Drive session location");
      let offset = 0;
      for (let attempt = 0; attempt < 6; attempt++) {
        await assertDestination();
        let reply: Response | undefined;
        try {
          reply = await this.request(session, "PUT", { "Content-Type": entry.mime, "Content-Length": String(bytes.length - offset),
            ...(bytes.length ? { "Content-Range": `bytes ${offset}-${bytes.length - 1}/${bytes.length}` } : {}) }, bytes.subarray(offset));
        } catch (error) {
          if (!(error instanceof Error) || error.message !== "File Bridge: Drive transport interrupted") throw error;
        }
        if (!reply || reply.status >= 500) {
          if (reply) await discard(reply);
          reply = await this.request(session, "PUT", { "Content-Length": "0", "Content-Range": `bytes */${bytes.length}` }, Buffer.alloc(0));
        }
        await discard(reply);
        if (reply.status === 200 || reply.status === 201 || reply.status === 409) {
          check(await this.verified(entry), "completed Drive upload could not be verified");
          return;
        }
        if (reply.status === 404 || reply.status === 410) break;
        check(reply.status === 308, `Drive upload was held (${reply.status})`);
        const range = reply.headers.get("range"), match = range && /^bytes=0-([0-9]+)$/.exec(range);
        const received = match ? Number(match[1]) + 1 : 0;
        check((!range || match) && received >= offset && received < bytes.length, "invalid Drive resumable byte range");
        offset = received;
      }
      if (await this.verified(entry)) return;
    }
    throw new Error("File Bridge: Drive upload incomplete; retain the reservation and retry");
  }
}

type DriveMode = "google-drive" | "simulated";
interface DriveReservation { scopeSha256: string; ids: string[]; mode?: DriveMode }

function reservationPath(workspace: string, { folderId, taskId }: DriveScope) {
  return join(workspace, `.drive-transfer-${digest(`${folderId}\0${taskId}`)}.json`);
}

function notFound(error: unknown) { return (error as NodeJS.ErrnoException)?.code === "ENOENT"; }

async function readDriveRecord<T>(path: string) {
  try {
    const { data } = await readBridgeFile(path, 32_768);
    return { data, value: JSON.parse(data.toString("utf8")) as T };
  } catch (error) { if (notFound(error)) return null; throw error; }
}

async function writeDriveRecord(workspace: string, target: string, value: unknown) {
  const stage = join(workspace, `.drive-transfer-${randomUUID()}.tmp`);
  try {
    await writeFile(stage, encoded(value), { flag: "wx", mode: 0o600, flush: true });
    await rename(stage, target);
  } finally { await unlink(stage).catch(error => { if (!notFound(error)) throw error; }); }
}

function reservedIds(record: DriveReservation, scopeSha256: string, count: number, exclude?: string, mode?: DriveMode) {
  check(record && record.scopeSha256 === scopeSha256 && Array.isArray(record.ids) && record.ids.length === count &&
    record.ids.every(safeId) && !record.ids.some(id => id === exclude) && new Set(record.ids).size === record.ids.length &&
    (record.mode === mode || record.mode === undefined && mode === "google-drive"), "saved Drive reservation differs from the approved scope");
  return record.ids;
}

async function reserveIds(workspace: string, target: string, scopeSha256: string, count: number, client: DriveClient, exclude?: string, mode?: DriveMode) {
  const saved = await readDriveRecord<DriveReservation>(target);
  if (saved) return reservedIds(saved.value, scopeSha256, count, exclude, mode);
  const ids = await client.allocate(count);
  check(!ids.some(id => id === exclude), "Drive generated an already approved folder ID");
  await writeDriveRecord(workspace, target, { scopeSha256, ids, ...(mode ? { mode } : {}) });
  return ids;
}

interface TransferReceipt {
  schema: "negi-drive-verification/1";
  scope: DriveScope;
  scopeSha256: string;
  folderId: string;
  mode: DriveMode;
  verifiedAt: string;
  files: { path: string; id: string; sha256: string }[];
}

const receiptName = (folderId: string) => digest(folderId) + ".json";
const receiptRoot = (workspace: string, taskId: string) => join(workspace, ".drive-receipts", bridgeId(taskId));

async function readTransferReceipt(workspace: string, name: string, manifest: ArtifactManifest) {
  const root = receiptRoot(workspace, manifest.task_id);
  const saved = await readDriveRecord<TransferReceipt>(join(root, name));
  if (!saved) return null;
  const record = saved.value;
  check(record?.schema === "negi-drive-verification/1" && (record.mode === "google-drive" || record.mode === "simulated") &&
    typeof record.verifiedAt === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(record.verifiedAt) &&
    new Date(record.verifiedAt).toISOString() === record.verifiedAt && record.scope, "invalid saved Drive verification");
  const scope = driveScope(manifest, record.scope), scopeSha256 = digest(encoded(scope)), layout = driveLayout(manifest);
  check(name === receiptName(scope.folderId), "Drive verification name differs from the destination");
  const reservation = await readDriveRecord<DriveReservation>(reservationPath(workspace, scope));
  check(reservation, "Drive verification has no saved reservation");
  const ids = reservedIds(reservation.value, scopeSha256, layout.dirs.length + layout.files.length, scope.folderId, record.mode);
  const expected: TransferReceipt = { schema: "negi-drive-verification/1", scope, scopeSha256, folderId: ids[0]!,
    mode: record.mode, verifiedAt: record.verifiedAt, files: layout.files.map((file, index) =>
      ({ path: file.path, id: ids[layout.dirs.length + index]!, sha256: file.sha256 })) };
  check(saved.data.equals(Buffer.from(encoded(expected))), "Drive verification differs from the saved package or reservation");
  return expected;
}

async function saveTransferReceipt(workspace: string, manifest: ArtifactManifest, record: TransferReceipt) {
  const root = receiptRoot(workspace, manifest.task_id);
  for (const path of [join(workspace, ".drive-receipts"), root]) {
    try { await mkdir(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    await verifyBridgeDirectory(path);
  }
  const name = receiptName(record.scope.folderId), prior = await readTransferReceipt(workspace, name, manifest);
  if (prior) {
    check(encoded(prior) === encoded({ ...record, verifiedAt: prior.verifiedAt }), "Drive verification does not match the retained receipt");
    return prior;
  }
  await writeDriveRecord(root, join(root, name), record);
  return record;
}

async function collectDriveTransferReceipts(workspace: string, manifest: ArtifactManifest) {
  const root = receiptRoot(resolve(workspace), manifest.task_id);
  const entries: TransferReceipt[] = [];
  let needsCheck = false;
  try { await verifyBridgeDirectory(root); }
  catch (error) { return { entries, needsCheck: !notFound(error) }; }
  const directory = await opendir(root);
  let examined = 0;
  for await (const entry of directory) {
    if (++examined > 32) { needsCheck = true; break; }
    if (!/^[a-f0-9]{64}\.json$/.test(entry.name)) continue;
    try {
      const saved = await readTransferReceipt(resolve(workspace), entry.name, manifest);
      if (!saved) { needsCheck = true; continue; }
      entries.push(saved);
    } catch { needsCheck = true; }
  }
  return { entries: entries.sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt)), needsCheck };
}

export async function readDriveTransferReceipts(workspace: string, manifest: ArtifactManifest) {
  const root = resolve(workspace), collected = await collectDriveTransferReceipts(root, manifest);
  let needsCheck = collected.needsCheck;
  const entries = [];
  for (const receipt of collected.entries) {
    const { folderId, mode, verifiedAt, files } = receipt;
    let museReturn: { fileId: string; path: string } | undefined;
    let museReturnRead: ReturnType<typeof museReturnReadPlan> | undefined;
    let museReturnCheck: MuseReturnCheck | undefined, museReturnCheckInvalid = false;
    let museReturnWaitExpiredAt: string | undefined;
    try {
      const { scopeSha256 } = museReturnPlan(receipt);
      const ready = await readMuseReturnReady(root, scopeSha256, receipt);
      if (ready) {
        museReturn = { fileId: ready.fileId, path: museReturnPath };
        museReturnRead = museReturnReadPlan(receipt, ready);
      }
    } catch { needsCheck = true; }
    if (museReturnRead) {
      try {
        museReturnCheck = await readMuseReturnCheck(root, museReturnRead);
        museReturnWaitExpiredAt = await readMuseReturnWaitExpired(root, museReturnRead, museReturnCheck);
      }
      catch { needsCheck = true; museReturnCheckInvalid = true; }
    }
    entries.push({ folderId, mode, verifiedAt, files, ...(museReturn ? { museReturn, museReturnRead } : {}),
      ...(museReturnCheck ? { museReturnCheck } : {}), ...(museReturnWaitExpiredAt ? { museReturnWaitExpiredAt } : {}),
      ...(museReturnCheckInvalid ? { museReturnCheckInvalid } : {}) });
  }
  try {
    const singleMarkdown = await readSingleMarkdownReceipt(root, manifest);
    return { entries, needsCheck, ...(singleMarkdown ? { singleMarkdown } : {}) };
  } catch { return { entries, needsCheck: true }; }
}

const exchangeReservation = ".drive-exchange.json";
const exchangeVerification = ".drive-exchange-verified.json";
const exchangeMarker = (clientId: string, owner: string) => digest(encoded({ schema: "negi-drive-exchange/1", clientId, owner }));
const exchangeRecord = (clientId: string, owner: string, folderId: string, mode: DriveMode) =>
  ({ schema: "negi-drive-exchange-verification/1" as const, clientId, owner, folderId, mode });

async function readVerifiedExchange(root: string) {
  const saved = await readDriveRecord<ReturnType<typeof exchangeRecord>>(join(root, exchangeVerification));
  if (!saved) return null;
  const row = saved.value;
  check(row?.schema === "negi-drive-exchange-verification/1" && typeof row.clientId === "string" &&
    /^[A-Za-z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(row.clientId) && safeId(row.owner) && safeId(row.folderId) &&
    (row.mode === "google-drive" || row.mode === "simulated"), "invalid Drive exchange verification");
  const expected = exchangeRecord(row.clientId, row.owner, row.folderId, row.mode);
  const reserved = await readDriveRecord<DriveReservation>(join(root, exchangeReservation));
  check(saved.data.equals(Buffer.from(encoded(expected))) && reserved &&
    reservedIds(reserved.value, exchangeMarker(row.clientId, row.owner), 1, undefined, row.mode)[0] === row.folderId,
    "Drive exchange verification differs from the saved reservation");
  return expected;
}

/** A local suggestion only. The approved plan still checks the live permissions. */
export async function readDriveExchangeDestination(workspace: string): Promise<DriveDestination | null> {
  const saved = await readVerifiedExchange(resolve(workspace));
  return saved?.mode === "google-drive" ? { folderId: saved.folderId, permissionIds: [saved.owner] } : null;
}

const markdownFrontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

async function preparedSingleMarkdown(workspace: string, taskId: string, exchangeWorkspace: string) {
  const id = bridgeId(taskId);
  const saved = await new LocalArtifactProvider(join(resolve(workspace), "local")).read(id);
  check(saved, "verified local package is unavailable");
  const { manifest, inputs } = saved.value;
  const [note] = manifest.artifacts;
  check(manifest.artifacts.length === 1 && note?.source_type === "local_file" &&
    !note.source_path.includes("/") && /\.md$/i.test(note.source_path), "single Markdown requires one approved local Markdown export");
  const bytes = inputs[0]!;
  const frontmatter = markdownFrontmatter.exec(bytes.toString("utf8"))?.[1];
  const lines = frontmatter?.split(/\r?\n/) ?? [];
  const declarations = lines.filter(line => /^(scope|sensitivity):/.test(line));
  check(declarations.length === 2 && declarations.includes("scope: project") && declarations.includes("sensitivity: local") &&
    lines.every(line => /^[a-z][a-z0-9_]*:|^ +-[ \t]+|^$/.test(line)), "single Markdown requires a shared project note; private notes are excluded");
  const exchange = await readVerifiedExchange(resolve(exchangeWorkspace));
  check(exchange, "verified owner-only Drive exchange is unavailable");
  const scope = { schema: "negi-drive-single-markdown/1" as const, taskId: id, folderId: exchange.folderId,
    permissionIds: [exchange.owner], manifestSha256: bridgeManifestSha256(manifest),
    files: [{ path: note.source_path, bytes: note.bytes, sha256: note.sha256 }] as const };
  return { exchange, bytes, plan: { ...scope, scopeSha256: digest(encoded(scope)) } };
}

export async function previewDriveSingleMarkdown(workspace: string, taskId: string, exchangeWorkspace: string) {
  return (await preparedSingleMarkdown(workspace, taskId, exchangeWorkspace)).plan;
}

type SingleMarkdownPlan = Awaited<ReturnType<typeof previewDriveSingleMarkdown>>;
const singleMarkdownReservation = (root: string, { folderId, taskId }: SingleMarkdownPlan) =>
  join(root, ".drive-single-markdown-" + digest(encoded({ folderId, taskId })) + ".json");
const singleMarkdownReceiptPath = (root: string, taskId: string) =>
  join(root, ".drive-single-markdown-verified-" + digest(bridgeId(taskId)) + ".json");

function singleMarkdownReceipt({ scopeSha256, folderId, files: [file] }: SingleMarkdownPlan, mode: DriveMode, id: string) {
  return { state: "DRIVE_SINGLE_MARKDOWN_VERIFIED" as const, mode, scopeSha256, folderId, permissionCount: 1, files: [{ ...file, id }] };
}

async function readSingleMarkdownReceipt(root: string, manifest: ArtifactManifest) {
  const saved = await readDriveRecord<ReturnType<typeof singleMarkdownReceipt>>(singleMarkdownReceiptPath(root, manifest.task_id));
  if (!saved) return null;
  const { plan, exchange, bytes } = await preparedSingleMarkdown(root, manifest.task_id, root);
  check(plan.manifestSha256 === bridgeManifestSha256(manifest), "single Markdown receipt refers to a different package");
  const reservation = await readDriveRecord<DriveReservation>(singleMarkdownReservation(root, plan));
  check(reservation, "single Markdown receipt has no saved reservation");
  const [id] = reservedIds(reservation.value, plan.scopeSha256, 1, plan.folderId, exchange.mode);
  const expected = singleMarkdownReceipt(plan, exchange.mode, id!);
  check(isDeepStrictEqual(saved.value, expected), "single Markdown receipt differs from the saved plan");
  return { ...expected, preview: bytes.length <= 16_384 ? bytes.toString("utf8").replace(markdownFrontmatter, "").trim() : null };
}

/** Send only the approved Markdown bytes into the existing owner exchange. */
export async function publishApprovedDriveSingleMarkdown(workspace: string, taskId: string, exchangeWorkspace: string,
  clientId: string, approvedScopeSha256: string, session: DriveSession) {
  const root = resolve(workspace), { exchange, bytes, plan } = await preparedSingleMarkdown(root, taskId, exchangeWorkspace);
  const mode: DriveMode = session.request ? "simulated" : "google-drive";
  check(plan.scopeSha256 === approvedScopeSha256, "single Markdown transfer scope was not approved");
  check(exchange.mode === mode && exchange.clientId === clientId, "Drive exchange does not match the registered client");
  return withMasterStorageGuard(root, async () => {
    const { folderId, owner } = exchange, client = new DriveClient(session, plan.permissionIds);
    const assertRoot = await checkDriveAccount(client, plan, exchangeMarker(clientId, owner));
    const assertDestination = async () => { await assertRoot(); };
    await assertDestination();
    const [file] = plan.files;
    const target = singleMarkdownReservation(root, plan);
    const [id] = await reserveIds(root, target, plan.scopeSha256, 1, client, folderId, mode);
    const entry: RemoteEntry = { id: id!, parent: folderId, path: file.path, name: file.path, bytes, mime: "text/plain", marker: plan.scopeSha256 };
    const receipt = singleMarkdownReceipt(plan, mode, entry.id);
    const receiptPath = singleMarkdownReceiptPath(root, plan.taskId);
    const prior = await readDriveRecord<ReturnType<typeof singleMarkdownReceipt>>(receiptPath);
    check(!prior || isDeepStrictEqual(prior.value, receipt), "single Markdown receipt differs from the saved plan");
    await client.assertItemName(folderId, entry.name, entry.id);
    await client.put(entry, assertDestination);
    await assertDestination();
    check(await client.assertItemName(folderId, entry.name, entry.id) === entry.id && await client.verified(entry, owner) &&
      (await client.readMedia(entry.id, bytes.length)).equals(bytes), "Drive Markdown readback did not match the approved bytes");
    if (!prior) await writeDriveRecord(root, receiptPath, receipt);
    return receipt;
  });
}

/** The local operator must separately authorize creation of one owner-only
 * folder for this workspace. No permissions mutation is provided here. */
export async function provisionApprovedDriveExchange(workspace: string, clientId: string, session: DriveSession) {
  const root = resolve(workspace), mode: DriveMode = session.request ? "simulated" : "google-drive";
  check(/^[A-Za-z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(clientId), "invalid Drive exchange client ID");
  return withMasterStorageGuard(root, async () => {
    const prior = await readVerifiedExchange(root);
    check(!prior || prior.clientId === clientId && prior.mode === mode, "saved Drive reservation differs from the approved scope");
    const owner = await new DriveClient(session, []).accountPermissionId();
    const client = new DriveClient(session, [owner]), marker = exchangeMarker(clientId, owner);
    const [id] = await reserveIds(root, join(root, exchangeReservation), marker, 1, client, undefined, mode);
    check(id, "Drive exchange folder ID is unavailable");
    const name = `Negi-Teams-Exchange-${digest(id).slice(0, 8)}`;
    await client.dedicatedFolder(id, name, marker);
    if (!prior) await writeDriveRecord(root, join(root, exchangeVerification), exchangeRecord(clientId, owner, id, mode));
    return { state: "PRIVATE_EXCHANGE_VERIFIED", name, folderId: id, permissionIds: [owner] };
  });
}

/** The caller must obtain owner approval and an authenticated Drive session. */
export async function publishApprovedDriveTransfer(workspace: string, taskId: string, destination: DriveDestination,
  approvedScopeSha256: string, session: DriveSession) {
  const root = resolve(workspace), plan = await prepared(root, taskId, destination);
  check(plan.scopeSha256 === approvedScopeSha256, "Drive transfer scope was not approved");
  return publishPreparedDriveTransfer(root, plan, session);
}

async function readDrivePlanDocument(planPath: string): Promise<unknown> {
  const { data } = await readBridgeFile(resolve(planPath), 32 * 1024);
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)); }
  catch { throw Error("File Bridge: invalid Drive transfer plan JSON"); }
}

/** The downloaded document is a preview. The operator must supply its exact
 * approval digest separately, and the package is authenticated again locally. */
async function readApprovedDrivePlan(workspace: string, planPath: string, approvedScopeSha256: string) {
  const supplied = await readDrivePlanDocument(planPath) as Partial<DriveTransferPlan> | null;
  check((supplied?.schema === "negi-drive-transfer/1" || supplied?.schema === "negi-drive-transfer-with-muse-return/1") &&
    safeId(supplied.folderId) && Array.isArray(supplied.permissionIds) &&
    supplied.permissionIds.length <= 20 && supplied.permissionIds.every(safeId), "invalid Drive transfer plan");
  check(typeof approvedScopeSha256 === "string" && /^[a-f0-9]{64}$/.test(approvedScopeSha256) &&
    supplied.scopeSha256 === approvedScopeSha256, "Drive transfer scope was not approved");
  const root = resolve(workspace);
  const plan = await prepared(root, bridgeId(supplied.taskId), { folderId: supplied.folderId, permissionIds: supplied.permissionIds });
  const operation = supplied.schema === "negi-drive-transfer-with-muse-return/1" ? transferWithMuseReturn(plan) : transferPreview(plan);
  check(isDeepStrictEqual(operation, supplied), "Drive transfer plan differs from the verified local package");
  return { root, plan, operation };
}

export async function publishApprovedDrivePlan(workspace: string, planPath: string, approvedScopeSha256: string, session: DriveSession) {
  const { root, plan, operation } = await readApprovedDrivePlan(workspace, planPath, approvedScopeSha256);
  const sent = await publishPreparedDriveTransfer(root, plan, session);
  if (operation.schema === "negi-drive-transfer/1") return sent;
  try {
    const preparedReturn = await preparedMuseReturn(root, plan.scope.taskId, sent.folderId, plan.scope.folderId);
    check(preparedReturn.receipt.scopeSha256 === operation.transferScopeSha256 &&
      preparedReturn.plan.placeholderSha256 === operation.museReturn.sha256, "Muse return slot differs from the approved transfer");
    const ready = await provisionPreparedDriveMuseReturn(preparedReturn, session);
    const museHandoff = museHandoffFromDriveReceipt(preparedReturn.manifest, { ...preparedReturn.receipt, museReturn: ready });
    return { ...sent, scopeSha256: operation.scopeSha256, transferScopeSha256: operation.transferScopeSha256,
      museReturn: ready, ...(museHandoff ? { museHandoff } : {}) };
  } catch (error) {
    const reason = error instanceof Error && error.message.startsWith("File Bridge: ") ? error.message.slice("File Bridge: ".length) : "Drive or saved state unavailable";
    throw Error(`File Bridge: 資料転送は照合済みです。Muse回答ファイルの準備は未完了です。再開には同じ計画と承認用SHA-256を使ってください。 (${reason})`);
  }
}

async function checkDriveAccount(client: DriveClient, { folderId, permissionIds }: DriveDestination, expectedMarker?: string) {
  const account = await client.accountPermissionId();
  check(permissionIds.includes(account), "Google account is outside the approved scope");
  return async () => {
    const folder = await client.get(folderId);
    check(folder?.id === folderId && folder.mimeType === folderMime && folder.trashed === false && folder.driveId == null &&
      folder.capabilities?.canAddChildren === true, "approved Drive destination is unavailable or outside My Drive");
    if (expectedMarker !== undefined) check(folder.ownedByMe === true && folder.appProperties?.negiBridge === expectedMarker,
      "Drive exchange folder does not match the saved owner reservation");
    check(await client.assertPrivate(folderId) === account, "Google account must own the approved Drive destination");
    return account;
  };
}

/** Point-in-time destination check. Allocation and writes remain in the publish path. */
export async function checkApprovedDrivePlan(workspace: string, planPath: string, approvedScopeSha256: string, session: DriveSession) {
  const { root, plan, operation } = await readApprovedDrivePlan(workspace, planPath, approvedScopeSha256);
  const { scope, scopeSha256 } = plan, { taskId, folderId, permissionIds } = scope;
  const mode: DriveMode = session.request ? "simulated" : "google-drive";
  const reservation = await readDriveRecord<DriveReservation>(reservationPath(root, scope));
  const expectedId = reservation ? reservedIds(reservation.value, scopeSha256, plan.entries.length, folderId, mode)[0] : undefined;
  const client = new DriveClient(session, permissionIds), assertRoot = await checkDriveAccount(client, scope);
  const owner = await assertRoot();
  const listed = await client.assertItemName(folderId, taskId, expectedId);
  const existing = expectedId ? await client.get(expectedId) : null;
  check(!listed || existing, "reserved Drive task folder is unavailable");
  if (existing) {
    check(expectedId && existing.capabilities?.canAddChildren === true, "reserved Drive task folder is unavailable");
    client.assertEntry(existing, { path: "", bytes: null, mime: folderMime, id: expectedId, parent: folderId, name: taskId,
      marker: digest(`${scopeSha256}\0`) });
    check(await client.assertPrivate(expectedId) === owner, "Google account must own the reserved Drive task folder");
  }
  await assertRoot();
  const { files } = transferPreview(plan);
  return { state: "DRIVE_DESTINATION_VERIFIED" as const, mode, scopeSha256: operation.scopeSha256, taskId, folderId, permissionCount: permissionIds.length,
    fileCount: files.length, bytes: files.reduce((total, file) => total + file.bytes, 0),
    ...(operation.schema === "negi-drive-transfer-with-muse-return/1" ? { museReturn: operation.museReturn } : {}),
    taskFolder: existing ? "existing-reserved" : expectedId ? "reserved-not-created" : "available" };
}

function remoteTransferEntries({ entries, scope, scopeSha256 }: PreparedTransfer, ids: readonly string[]) {
  const remote = new Map<string, RemoteEntry>();
  for (const [index, entry] of entries.entries()) {
    const parent = entry.path === "" ? scope.folderId : remote.get(posix.dirname(entry.path) === "." ? "" : posix.dirname(entry.path))!.id;
    remote.set(entry.path, { ...entry, id: ids[index]!, parent, name: entry.path ? posix.basename(entry.path) : scope.taskId,
      marker: digest(`${scopeSha256}\0${entry.path}`) });
  }
  return remote;
}

/** Recheck an already published package by exact IDs. This path only reads Drive and local records. */
export async function checkApprovedMuseHandoff(workspace: string, planPath: string, approvedScopeSha256: string, session: DriveSession) {
  const { root, plan, operation } = await readApprovedDrivePlan(workspace, planPath, approvedScopeSha256);
  const { manifest, scope, scopeSha256 } = plan;
  const mode: DriveMode = session.request ? "simulated" : "google-drive";
  const receipt = await readTransferReceipt(root, receiptName(scope.folderId), manifest);
  check(receipt?.mode === mode && receipt.scopeSha256 === scopeSha256, "verified Drive transfer is unavailable for this handoff");
  const reservation = await readDriveRecord<DriveReservation>(reservationPath(root, scope));
  check(reservation, "verified Drive handoff has no saved reservation");
  const ids = reservedIds(reservation.value, scopeSha256, plan.entries.length, scope.folderId, mode);
  check(ids[0] === receipt.folderId && receipt.files.every((file, index) => file.id === ids[ids.length - receipt.files.length + index]),
    "Drive reservation changed before the handoff check");
  const remote = remoteTransferEntries(plan, ids);
  const returnPlan = museReturnPlan(receipt);
  const ready = operation.schema === "negi-drive-transfer-with-muse-return/1" ?
    await readMuseReturnReady(root, returnPlan.scopeSha256, receipt) : null;
  check(operation.schema === "negi-drive-transfer/1" || ready, "approved Muse answer file has not been provisioned");
  check(!ready || !ids.includes(ready.fileId), "Muse return ID collides with the verified transfer");

  const client = new DriveClient(session, scope.permissionIds), assertRoot = await checkDriveAccount(client, scope);
  const owner = await assertRoot();
  for (const entry of remote.values()) {
    check(await client.assertItemName(entry.parent, entry.name, entry.id) === entry.id, "Drive handoff item is unavailable at its approved path");
    if (entry.bytes !== null) {
      check(await client.verified(entry, owner), "Drive handoff file is missing");
    } else {
      const row = await client.get(entry.id);
      check(row, "Drive handoff folder is missing");
      client.assertEntry(row, entry);
      check(await client.assertPrivate(entry.id) === owner, "Drive handoff folder ownership changed");
    }
  }
  if (ready) {
    const answer = await museReturnClient({ root, manifest, receipt, plan: returnPlan }, session);
    const slot = answer.entry(ready.fileId);
    check(await client.assertItemName(slot.parent, slot.name, slot.id) === slot.id, "approved Muse answer file is unavailable");
    const observed = await answer.inspect(slot, owner);
    check(observed, "approved Muse answer file is unavailable");
    check(observed.size === slot.bytes?.length &&
      (observed.checksum ?? digest(await client.readMedia(slot.id, observed.size))) === returnPlan.placeholderSha256,
      "Muse answer file has changed; check the saved answer using the recovery plan");
  }
  await assertRoot();
  const museHandoff = museHandoffFromDriveReceipt(manifest, { ...receipt, ...(ready ? { museReturn: ready } : {}) });
  return { state: "MUSE_HANDOFF_CHECKED", mode, scopeSha256: operation.scopeSha256, taskId: scope.taskId, folderId: receipt.folderId,
    checkedAt: new Date().toISOString(), fileCount: receipt.files.length, ...(ready ? { returnFileId: ready.fileId } : {}),
    ...(museHandoff ? { museHandoff } : {}) };
}

function publishPreparedDriveTransfer(root: string, plan: PreparedTransfer, session: DriveSession) {
  return withMasterStorageGuard(root, async () => {
    const { folderId, permissionIds } = plan.scope, client = new DriveClient(session, permissionIds);
    const assertRoot = await checkDriveAccount(client, plan.scope);
    await assertRoot();
    const target = reservationPath(root, plan.scope);
    const mode: DriveMode = session.request ? "simulated" : "google-drive";
    const ids = await reserveIds(root, target, plan.scopeSha256, plan.entries.length, client, folderId, mode);
    const remote = remoteTransferEntries(plan, ids);
    const task = remote.get("")!;
    await client.assertItemName(folderId, task.name, task.id);
    const assertDestination = async (parent: string) => {
      await assertRoot();
      const chain = [...remote.values()];
      let current = parent;
      while (current !== folderId) {
        const entry = chain.find(item => item.id === current), observed = await client.get(current);
        check(entry?.mime === folderMime && observed?.capabilities?.canAddChildren === true, "Drive parent folder is unavailable");
        client.assertEntry(observed, entry);
        await client.assertPrivate(current);
        current = entry.parent;
      }
    };
    for (const entry of remote.values()) {
      if (entry.bytes === null) {
        await assertDestination(entry.parent);
        await client.folder(entry);
        if (entry === task) await client.assertItemName(folderId, task.name, task.id);
      } else {
        await assertDestination(entry.parent);
        await client.put(entry, () => assertDestination(entry.parent));
      }
    }
    await assertDestination(task.id);
    const verifiedFiles = [...remote.values()].filter(entry => entry.bytes !== null).map(entry => ({ path: entry.path, id: entry.id, sha256: digest(entry.bytes!) }));
    const receipt = await saveTransferReceipt(root, plan.manifest, { schema: "negi-drive-verification/1", scope: plan.scope, scopeSha256: plan.scopeSha256,
      folderId: task.id, mode, verifiedAt: new Date().toISOString(), files: verifiedFiles });
    const museHandoff = museHandoffFromDriveReceipt(plan.manifest, receipt);
    return { state: "DRIVE_VERIFIED", scopeSha256: plan.scopeSha256, folderId: task.id, files: verifiedFiles,
      ...(museHandoff ? { museHandoff } : {}) };
  });
}

const museReturnReservation = (workspace: string, sha256: string) => join(workspace, `.drive-muse-return-${sha256}.json`);
const museReturnReadyPath = (workspace: string, sha256: string) => join(workspace, `.drive-muse-return-${sha256}-ready.json`);
const museReturnReady = (scopeSha256: string, mode: DriveMode, fileId: string) =>
  ({ schema: "negi-drive-muse-return-ready/1", scopeSha256, mode, fileId });

function museReturnPlan(receipt: TransferReceipt) {
  const { scope, scopeSha256: transferScopeSha256, folderId: taskFolderId } = receipt;
  const bytes = museReturnPlaceholder(scope);
  const plan = { schema: "negi-drive-muse-return/1", taskId: scope.taskId, manifestSha256: scope.manifestSha256,
    transferScopeSha256, exchangeFolderId: scope.folderId, taskFolderId, permissionIds: scope.permissionIds,
    path: museReturnPath, placeholderSha256: digest(bytes), maxBytes: maxMuseResultBytes } as const;
  return { ...plan, scopeSha256: digest(encoded(plan)) };
}

function museReturnReadPlan(receipt: TransferReceipt, ready: ReturnType<typeof museReturnReady>) {
  const { scopeSha256: returnScopeSha256, ...slot } = museReturnPlan(receipt);
  const read = { ...slot, schema: "negi-drive-muse-return-read/1", returnScopeSha256, fileId: ready.fileId, mode: receipt.mode } as const;
  return { ...read, scopeSha256: digest(encoded(read)) };
}

type MuseReturnCheckState = "pending" | "recorded" | "held";
const museReturnCheckPath = (root: string, scope: string) => join(root, `.drive-muse-return-${scope}-last-check.json`);
const museReturnCheckRecord = (plan: ReturnType<typeof museReturnReadPlan>, checkedAt: string, state: MuseReturnCheckState) =>
  ({ schema: "negi-drive-muse-return-check/1", scopeSha256: plan.scopeSha256, mode: plan.mode, fileId: plan.fileId, checkedAt, state });
type MuseReturnCheck = ReturnType<typeof museReturnCheckRecord>;
type MuseReturnCheckSnapshot = { record: MuseReturnCheck; identity: string };

async function readMuseReturnCheck(root: string, plan: ReturnType<typeof museReturnReadPlan>) {
  const saved = await readDriveRecord<MuseReturnCheck>(museReturnCheckPath(root, plan.scopeSha256));
  if (!saved) return undefined;
  const { checkedAt, state } = saved.value;
  check(typeof checkedAt === "string" && new Date(checkedAt).toISOString() === checkedAt &&
    (state === "pending" || state === "recorded" || state === "held"), "invalid saved Muse return check");
  const expected = museReturnCheckRecord(plan, checkedAt, state);
  check(saved.data.equals(Buffer.from(encoded(expected))), "Muse return check differs from its local slot");
  return expected;
}

async function recordMuseReturnCheck(root: string, receipt: TransferReceipt, plan: ReturnType<typeof museReturnReadPlan>, state: MuseReturnCheckState) {
  const checkedAt = new Date().toISOString(), current = museReturnCheckRecord(plan, checkedAt, state);
  return withMasterStorageGuard(root, async () => {
    const ready = await readMuseReturnReady(root, plan.returnScopeSha256, receipt);
    check(ready && isDeepStrictEqual(museReturnReadPlan(receipt, ready), plan), "Muse return slot changed before recording its check");
    const prior = await readMuseReturnCheck(root, plan);
    if (prior && prior.checkedAt > checkedAt) return undefined;
    await writeDriveRecord(root, museReturnCheckPath(root, plan.scopeSha256), current);
    return { record: current, identity: await museReturnCheckIdentity(root, plan, current) };
  }, { createIfMissing: false });
}

async function museReturnCheckIdentity(root: string, plan: ReturnType<typeof museReturnReadPlan>, current: MuseReturnCheck) {
  const path = museReturnCheckPath(root, plan.scopeSha256), before = await lstat(path, { bigint: true });
  const stamp = (info: typeof before) => [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].map(value => value.toString());
  const saved = await readMuseReturnCheck(root, plan), after = await lstat(path, { bigint: true });
  check(isDeepStrictEqual(stamp(before), stamp(after)) && isDeepStrictEqual(saved, current), "Muse return check changed during wait observation");
  return digest(encoded({ record: current, identity: stamp(after) }));
}

const museReturnWaitPath = (root: string, scope: string) => join(root, `.drive-muse-return-${scope}-wait-expired.json`);
const museReturnWaitRecord = (plan: ReturnType<typeof museReturnReadPlan>, checkSha256: string, expiredAt: string) =>
  ({ schema: "negi-drive-muse-return-wait/1", scopeSha256: plan.scopeSha256, fileId: plan.fileId, checkSha256, expiredAt });

async function readMuseReturnWaitExpired(root: string, plan: ReturnType<typeof museReturnReadPlan>, current?: MuseReturnCheck) {
  const saved = await readDriveRecord<ReturnType<typeof museReturnWaitRecord>>(museReturnWaitPath(root, plan.scopeSha256));
  if (!saved) return undefined;
  const { checkSha256, expiredAt } = saved.value;
  check(typeof checkSha256 === "string" && /^[a-f0-9]{64}$/.test(checkSha256) && typeof expiredAt === "string" &&
    new Date(expiredAt).toISOString() === expiredAt, "invalid Muse return wait expiration");
  check(saved.data.equals(Buffer.from(encoded(museReturnWaitRecord(plan, checkSha256, expiredAt)))), "Muse return wait differs from its local slot");
  if (current?.state !== "pending" || await museReturnCheckIdentity(root, plan, current) !== checkSha256) return undefined;
  check(expiredAt >= current.checkedAt, "Muse return wait ended before its last check");
  return expiredAt;
}

async function recordMuseReturnWaitExpired(root: string, receipt: TransferReceipt, plan: ReturnType<typeof museReturnReadPlan>, snapshot: MuseReturnCheckSnapshot) {
  const { record: last, identity } = snapshot;
  await withMasterStorageGuard(root, async () => {
    const ready = await readMuseReturnReady(root, plan.returnScopeSha256, receipt);
    check(ready && isDeepStrictEqual(museReturnReadPlan(receipt, ready), plan), "Muse return slot changed after waiting");
    const current = await readMuseReturnCheck(root, plan);
    if (!isDeepStrictEqual(current, last) || current?.state !== "pending" ||
      await museReturnCheckIdentity(root, plan, current) !== identity) return;
    await readMuseReturnWaitExpired(root, plan, current);
    const expiredAt = new Date(Math.max(Date.now(), Date.parse(last.checkedAt))).toISOString();
    await writeDriveRecord(root, museReturnWaitPath(root, plan.scopeSha256),
      museReturnWaitRecord(plan, identity, expiredAt));
  }, { createIfMissing: false });
}

async function readMuseReturnReady(workspace: string, sha256: string, receipt: TransferReceipt) {
  const ready = await readDriveRecord<ReturnType<typeof museReturnReady>>(museReturnReadyPath(workspace, sha256));
  if (!ready) return null;
  const reservation = await readDriveRecord<DriveReservation>(museReturnReservation(workspace, sha256));
  check(reservation, "Muse return slot has no saved reservation");
  const [id] = reservedIds(reservation.value, sha256, 1, receipt.scope.folderId, receipt.mode);
  const expected = museReturnReady(sha256, receipt.mode, id!);
  check(ready.data.equals(Buffer.from(encoded(expected))), "Muse return slot differs from its reservation");
  return expected;
}

async function preparedMuseReturn(workspace: string, taskId: string, taskFolderId: string, exchangeFolderId?: string) {
  check(safeId(taskFolderId), "invalid Drive task folder ID");
  const root = resolve(workspace), saved = await new LocalArtifactProvider(join(root, "local")).read(bridgeId(taskId));
  check(saved, "verified local package is unavailable");
  const manifest = saved.value.manifest;
  const receipts = exchangeFolderId ? [await readTransferReceipt(root, receiptName(exchangeFolderId), manifest)] :
    (await collectDriveTransferReceipts(root, manifest)).entries;
  const matches = receipts.filter((receipt): receipt is TransferReceipt => receipt?.folderId === taskFolderId);
  check(matches.length === 1, "verified Drive task folder is unavailable or ambiguous");
  const receipt = matches[0]!, plan = museReturnPlan(receipt);
  return { root, manifest, receipt, plan };
}

export async function previewDriveMuseReturn(workspace: string, taskId: string, taskFolderId: string) {
  return (await preparedMuseReturn(workspace, taskId, taskFolderId)).plan;
}

async function museReturnClient(prepared: Awaited<ReturnType<typeof preparedMuseReturn>>, session: DriveSession) {
  const { root, receipt, manifest } = prepared, { scope, scopeSha256, mode } = receipt;
  check(mode === (session.request ? "simulated" : "google-drive"), "Muse return session differs from the verified transfer");
  const reservation = await readDriveRecord<DriveReservation>(reservationPath(root, scope));
  check(reservation, "Muse return has no verified transfer reservation");
  const layout = driveLayout(manifest), ids = reservedIds(reservation.value, scopeSha256, layout.dirs.length + layout.files.length, scope.folderId, mode);
  const ancestors = ["", "outputs", "outputs/muse"].map((path, index, paths): RemoteEntry => ({
    path, bytes: null, mime: folderMime, id: ids[layout.dirs.indexOf(path)]!, parent: index === 0 ? scope.folderId : ids[layout.dirs.indexOf(paths[index - 1]!)]!,
    name: path ? posix.basename(path) : scope.taskId, marker: digest(`${scopeSha256}\0${path}`),
  }));
  const client = new DriveClient(session, scope.permissionIds), assertRoot = await checkDriveAccount(client, scope);
  const assertDestination = async () => {
    const owner = await assertRoot();
    for (const entry of ancestors) {
      const row = await client.get(entry.id);
      check(row?.capabilities?.canAddChildren === true, "Muse return parent folder is unavailable");
      client.assertEntry(row, entry);
      check(await client.assertPrivate(entry.id) === owner, "Muse return parent folder ownership changed");
    }
    return owner;
  };
  const entry = (id: string): RemoteEntry => ({ id, parent: ancestors.at(-1)!.id, path: museReturnPath, name: posix.basename(museReturnPath),
    mime: "application/json", marker: digest(`${prepared.plan.scopeSha256}\0${museReturnPath}`),
    bytes: museReturnPlaceholder(scope) });
  const inspect = async (slot: RemoteEntry, owner: string) => {
    const row = await client.get(slot.id);
    if (!row) return null;
    client.assertEntry(row, slot);
    check(row.ownedByMe === true && typeof row.version === "string" && /^[1-9][0-9]{0,19}$/.test(row.version) &&
      typeof row.size === "string" && /^[1-9][0-9]{0,5}$/.test(row.size) && Number(row.size) <= maxMuseResultBytes &&
      (row.sha256Checksum === undefined || typeof row.sha256Checksum === "string" && /^[a-f0-9]{64}$/.test(row.sha256Checksum)),
      "Muse return file metadata is invalid or exceeds its size limit");
    check(await client.assertPrivate(slot.id) === owner, "Muse return file ownership changed");
    return { version: row.version, size: Number(row.size), checksum: row.sha256Checksum };
  };
  return { client, assertDestination, entry, inspect, transferIds: ids };
}

/** Provision one app-owned file for the approved exchange. A written result is never replaced. */
export async function provisionApprovedDriveMuseReturn(workspace: string, taskId: string, taskFolderId: string,
  approvedScopeSha256: string, session: DriveSession) {
  const prepared = await preparedMuseReturn(workspace, taskId, taskFolderId);
  check(prepared.plan.scopeSha256 === approvedScopeSha256, "Muse return slot was not approved");
  return provisionPreparedDriveMuseReturn(prepared, session);
}

function provisionPreparedDriveMuseReturn(prepared: Awaited<ReturnType<typeof preparedMuseReturn>>, session: DriveSession) {
  const { root, plan, receipt } = prepared;
  return withMasterStorageGuard(root, async () => {
    const remote = await museReturnClient(prepared, session), owner = await remote.assertDestination();
    const [id] = await reserveIds(root, museReturnReservation(root, plan.scopeSha256), plan.scopeSha256, 1,
      remote.client, plan.exchangeFolderId, receipt.mode);
    check(id && !remote.transferIds.includes(id), "Muse return ID collides with the verified transfer");
    const entry = remote.entry(id);
    const prior = await readMuseReturnReady(root, plan.scopeSha256, receipt);
    await remote.client.assertItemName(entry.parent, entry.name, entry.id);
    const existing = await remote.inspect(entry, owner);
    check(!prior || existing, "previously provisioned Muse return file is unavailable");
    if (!existing) await remote.client.put(entry, async () => { await remote.assertDestination(); });
    check(await remote.inspect(entry, await remote.assertDestination()), "Muse return file could not be verified");
    await remote.client.assertItemName(entry.parent, entry.name, entry.id);
    const ready = museReturnReady(plan.scopeSha256, receipt.mode, id);
    if (!prior) await writeDriveRecord(root, museReturnReadyPath(root, plan.scopeSha256), ready);
    return { state: "MUSE_RETURN_READY" as const, ...ready, path: museReturnPath };
  });
}

/** Read only the reserved file ID and bind one stable version to the local manifest. */
export async function pullApprovedDriveMuseReturn(workspace: string, taskId: string, taskFolderId: string,
  approvedScopeSha256: string, session: DriveSession) {
  const prepared = await preparedMuseReturn(workspace, taskId, taskFolderId), { root, plan, receipt } = prepared;
  check(plan.scopeSha256 === approvedScopeSha256, "Muse return read was not approved");
  const ready = await readMuseReturnReady(root, plan.scopeSha256, receipt);
  check(ready, "Muse return slot has not been provisioned");
  return pullPreparedDriveMuseReturn(prepared, ready, session);
}

/** A downloaded plan additionally pins the exact existing answer file ID. */
export async function pullApprovedDriveMuseReturnPlan(workspace: string, planPath: string, approvedScopeSha256: string, session: DriveSession) {
  return pullApprovedMuseReturnPlan(workspace, planPath, approvedScopeSha256, session);
}

type MuseReturnCheckObserver = (prepared: Awaited<ReturnType<typeof preparedMuseReturn>>, ready: ReturnType<typeof museReturnReady>, saved?: MuseReturnCheckSnapshot) => void;

async function pullApprovedMuseReturnPlan(workspace: string, planPath: string, approvedScopeSha256: string, session: DriveSession,
  observe?: MuseReturnCheckObserver) {
  const supplied = await readDrivePlanDocument(planPath) as Partial<ReturnType<typeof museReturnReadPlan>> | null;
  check(supplied?.schema === "negi-drive-muse-return-read/1" && safeId(supplied.taskFolderId) &&
    safeId(supplied.exchangeFolderId), "invalid Muse return read plan");
  check(/^[a-f0-9]{64}$/.test(approvedScopeSha256) && supplied.scopeSha256 === approvedScopeSha256, "Muse return read was not approved");
  const prepared = await preparedMuseReturn(workspace, bridgeId(supplied.taskId), supplied.taskFolderId, supplied.exchangeFolderId);
  const ready = await readMuseReturnReady(prepared.root, prepared.plan.scopeSha256, prepared.receipt);
  check(ready && isDeepStrictEqual(museReturnReadPlan(prepared.receipt, ready), supplied), "Muse return read plan differs from the verified local slot");
  return pullPreparedDriveMuseReturn(prepared, ready, session, observe);
}

/** Keep the original approval and session. Only a verified placeholder warrants another read. */
export async function waitForApprovedDriveMuseReturnPlan(workspace: string, planPath: string, approvedScopeSha256: string,
  session: DriveSession, waitMs: number, intervalMs = 30_000) {
  check(Number.isSafeInteger(waitMs) && waitMs > 0 && waitMs <= 600_000 &&
    Number.isSafeInteger(intervalMs) && intervalMs > 0 && intervalMs <= 30_000, "invalid Muse return wait");
  let last: { prepared: Awaited<ReturnType<typeof preparedMuseReturn>>; ready: ReturnType<typeof museReturnReady>; check: MuseReturnCheckSnapshot } | undefined;
  const read = () => pullApprovedMuseReturnPlan(workspace, planPath, approvedScopeSha256, session, (prepared, ready, saved) => {
    last = saved ? { prepared, ready, check: saved } : undefined;
  });
  let result = await read();
  const deadline = performance.now() + waitMs;
  while (result.state === "MUSE_RETURN_PENDING") {
    const remaining = deadline - performance.now();
    if (remaining <= 0) break;
    await delay(Math.ceil(Math.min(intervalMs, remaining)));
    result = await read();
    if (remaining <= intervalMs) break;
  }
  if (result.state === "MUSE_RETURN_PENDING" && last) {
    await recordMuseReturnWaitExpired(last.prepared.root, last.prepared.receipt, museReturnReadPlan(last.prepared.receipt, last.ready), last.check);
  }
  return result;
}

async function pullPreparedDriveMuseReturn(prepared: Awaited<ReturnType<typeof preparedMuseReturn>>, ready: ReturnType<typeof museReturnReady>,
  session: DriveSession, observe?: MuseReturnCheckObserver) {
  const { root, receipt } = prepared, readPlan = museReturnReadPlan(receipt, ready);
  let result: Awaited<ReturnType<typeof pullVerifiedDriveMuseReturn>>;
  try { result = await pullVerifiedDriveMuseReturn(prepared, ready, session); }
  catch (error) {
    // A secondary local status failure must not obscure why the read stopped.
    await recordMuseReturnCheck(root, receipt, readPlan, "held").catch(() => {});
    throw error;
  }
  const saved = await recordMuseReturnCheck(root, receipt, readPlan, result.state === "MUSE_RETURN_PENDING" ? "pending" : "recorded");
  observe?.(prepared, ready, saved);
  return result;
}

async function pullVerifiedDriveMuseReturn(prepared: Awaited<ReturnType<typeof preparedMuseReturn>>, ready: ReturnType<typeof museReturnReady>,
  session: DriveSession) {
  const { root, plan, receipt } = prepared, { taskId } = plan;
  const remote = await museReturnClient(prepared, session);
  check(!remote.transferIds.includes(ready.fileId), "Muse return ID collides with the verified transfer");
  const entry = remote.entry(ready.fileId);
  const before = await remote.inspect(entry, await remote.assertDestination());
  check(before, "reserved Muse return file is unavailable");
  const bytes = await remote.client.readMedia(entry.id, maxMuseResultBytes), sha256 = digest(bytes);
  const after = await remote.inspect(entry, await remote.assertDestination());
  check(isDeepStrictEqual(before, after) && bytes.length === before.size && (!before.checksum || sha256 === before.checksum),
    "Muse return file changed during download");
  if (sha256 === plan.placeholderSha256) return { state: "MUSE_RETURN_PENDING" as const, fileId: entry.id };
  const drive = { fileId: entry.id, version: before.version, sha256 };
  const saved = await new FileBridgeMuseResults(root).importDrive(taskId, plan.manifestSha256, bytes, drive, receipt.mode === "simulated");
  check(saved.drive && isDeepStrictEqual(saved.drive, drive) && saved.origin === (receipt.mode === "simulated" ? "simulated-drive-return" : "drive-return"),
    "Muse return observation was not recorded");
  return { state: "MUSE_RESULT_RECORDED" as const, task_id: taskId, result_id: saved.id, manifest_sha256: saved.manifestSha256,
    origin: saved.origin, mode: receipt.mode, drive: saved.drive, producer_verified: false as const };
}
