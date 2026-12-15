import { createHash, randomUUID } from "node:crypto";
import { mkdir, opendir, rename, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { bridgeId, readBridgeFile, verifyBridgeDirectory } from "./fileBridge.ts";
import { withMasterStorageGuard } from "./masterStorageGuard.ts";

export const dotsVerdicts = ["accepted", "changes_requested", "needs_human_decision", "insufficient_evidence"] as const;
export type DotsVerdict = typeof dotsVerdicts[number];
export interface DotsReviewSubmission { verdict: DotsVerdict; summary: string; issues: string[]; evidence_refs: string[] }
export interface DotsReviewAnchors { manifest_sha256: string | null; config_sha256: string | null; review_sha256: string | null }
const schema = "negi-dots-review-submission/1";
const maxRecords = 20;
const encoded = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";

function check(value: unknown, message = "invalid Dots review result"): asserts value {
  if (!value) throw new Error(`File Bridge: ${message}`);
}

function note(value: unknown, limit: number): value is string {
  return typeof value === "string" && Boolean(value.trim()) && Buffer.byteLength(value) <= limit &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) && Buffer.from(value).toString("utf8") === value;
}

export function normalizeDotsReview(value: DotsReviewSubmission) {
  check(value && dotsVerdicts.includes(value.verdict) && note(value.summary, 4096) && Array.isArray(value.issues) &&
    value.issues.length <= 12 && value.issues.every(item => note(item, 1024)) && Array.isArray(value.evidence_refs) &&
    value.evidence_refs.length > 0 && value.evidence_refs.length <= 20 && new Set(value.evidence_refs).size === value.evidence_refs.length &&
    value.evidence_refs.every(ref => typeof ref === "string" && /^(?:package|task3-verification|instructions|(?:artifact|muse|task3-before|task3-after)-[a-f0-9]{64})$/.test(ref)) &&
    (value.verdict !== "changes_requested" || value.issues.length > 0) && (value.verdict !== "accepted" || value.issues.length === 0));
  return { verdict: value.verdict, summary: value.summary, issues: [...value.issues], evidence_refs: [...value.evidence_refs].sort() };
}

interface DotsReviewRecord {
  schema: typeof schema;
  id: string;
  task_id: string;
  package_sha256: string;
  anchors: DotsReviewAnchors;
  request_event_id?: string;
  origin: "local-dots-mcp";
  recorded_at: string;
  submission: DotsReviewSubmission;
}

export interface ReviewRequestedEvent {
  type: "review.requested";
  event_id: string;
  task_id: string;
  package_sha256: string;
  recorded_at: string;
}

export type DotsReviewEvent = ReviewRequestedEvent | (Omit<ReviewRequestedEvent, "type"> & {
  type: "review.changes_requested"; review_id: string; request_event_id: string;
});

function record(taskId: string, packageSha256: string, anchors: DotsReviewAnchors, submission: DotsReviewSubmission, recordedAt: string,
  requestEventId?: string): DotsReviewRecord {
  check(sha(packageSha256) && anchors && (anchors.manifest_sha256 === null || sha(anchors.manifest_sha256)) &&
    (anchors.config_sha256 === null && anchors.review_sha256 === null || sha(anchors.config_sha256) && sha(anchors.review_sha256)) &&
    (anchors.manifest_sha256 || anchors.review_sha256) && (requestEventId === undefined || sha(requestEventId)) &&
    typeof recordedAt === "string" && new Date(recordedAt).toISOString() === recordedAt);
  check(requestEventId === undefined || requested(taskId, packageSha256, recordedAt).event_id === requestEventId,
    "saved Dots review points to a different request");
  const data = { task_id: bridgeId(taskId), package_sha256: packageSha256,
    anchors: { manifest_sha256: anchors.manifest_sha256, config_sha256: anchors.config_sha256, review_sha256: anchors.review_sha256 },
    ...(requestEventId ? { request_event_id: requestEventId } : {}),
    submission: normalizeDotsReview(submission) };
  const id = digest(encoded(data));
  return { schema, id, ...data, origin: "local-dots-mcp", recorded_at: recordedAt };
}

function requested(taskId: string, packageSha256: string, recordedAt: string): ReviewRequestedEvent {
  check(sha(packageSha256) && typeof recordedAt === "string" && new Date(recordedAt).toISOString() === recordedAt);
  return { type: "review.requested", event_id: digest(`review.requested\0${bridgeId(taskId)}\0${packageSha256}`), task_id: taskId,
    package_sha256: packageSha256, recorded_at: recordedAt };
}

async function readRequest(path: string, taskId: string, id: string) {
  let data: Buffer;
  try { ({ data } = await readBridgeFile(path, 4096)); }
  catch (error) { if (missing(error)) return null; throw error; }
  const parsed = JSON.parse(data.toString("utf8")) as ReviewRequestedEvent;
  const expected = requested(taskId, parsed.package_sha256, parsed.recorded_at);
  check(expected.event_id === id && data.equals(Buffer.from(encoded(expected))), "saved Dots review request differs from its recorded content");
  return expected;
}

async function readRecord(path: string, taskId: string, id: string) {
  let data: Buffer;
  try { ({ data } = await readBridgeFile(path, 65_536)); }
  catch (error) { if (missing(error)) return null; throw error; }
  const parsed = JSON.parse(data.toString("utf8")) as DotsReviewRecord;
  const expected = record(taskId, parsed.package_sha256, parsed.anchors, parsed.submission, parsed.recorded_at, parsed.request_event_id);
  check(expected.id === id && data.equals(Buffer.from(encoded(expected))), "saved Dots review differs from its recorded content");
  return expected;
}

async function names(root: string) {
  try { await verifyBridgeDirectory(root); }
  catch (error) { if (missing(error)) return { files: [], limited: false }; throw error; }
  const files: string[] = [], directory = await opendir(root);
  let examined = 0;
  for await (const entry of directory) {
    if (++examined > 64) return { files, limited: true };
    if (/^[a-f0-9]{64}\.json$/.test(entry.name)) files.push(entry.name);
  }
  return { files, limited: false };
}

async function listRecords<T extends { recorded_at: string }>(root: string, read: (path: string, id: string) => Promise<T | null>) {
  const { files, limited } = await names(root);
  const entries: T[] = [];
  let needsCheck = limited || files.length > maxRecords;
  for (const file of files.slice(0, maxRecords)) {
    try {
      const value = await read(join(root, file), file.slice(0, -5));
      if (value) entries.push(value); else needsCheck = true;
    } catch { needsCheck = true; }
  }
  return { entries: entries.sort((a, b) => b.recorded_at.localeCompare(a.recorded_at)), needsCheck };
}

export class FileBridgeDotsResults {
  private readonly workspace: string;
  constructor(workspace: string) { this.workspace = resolve(workspace); }

  private root(taskId: string, directory: ".dots-reviews" | ".dots-review-requests" = ".dots-reviews") {
    return join(this.workspace, directory, bridgeId(taskId));
  }

  async list(taskId: string) {
    return listRecords(this.root(taskId), (path, id) => readRecord(path, taskId, id));
  }

  private requests(taskId: string) {
    return listRecords(this.root(taskId, ".dots-review-requests"), (path, id) => readRequest(path, taskId, id));
  }

  async overview(taskId: string) {
    const requests = await this.requests(taskId).catch(() => ({ entries: [], needsCheck: true }));
    const reviews = await this.list(taskId).catch(() => ({ entries: [], needsCheck: true }));
    const byId = new Map(requests.entries.map(request => [request.event_id, request]));
    const responses = new Map<string, DotsReviewRecord>();
    let needsCheck = requests.needsCheck || reviews.needsCheck;
    for (const entry of reviews.entries) {
      if (!entry.request_event_id) continue;
      if (byId.get(entry.request_event_id)?.package_sha256 !== entry.package_sha256) needsCheck = true;
      else {
        const previous = responses.get(entry.request_event_id);
        if (!previous || (entry.recorded_at === previous.recorded_at && entry.id < previous.id)) responses.set(entry.request_event_id, entry);
      }
    }
    return { entries: reviews.entries, needsCheck, requests: requests.entries.map(request => {
      const review = responses.get(request.event_id);
      return { ...request, status: review ? "REVIEW_RECORDED" as const : reviews.needsCheck ? "REVIEW_NEEDS_CHECK" as const : "REVIEW_PENDING" as const,
        response: review ? { id: review.id, verdict: review.submission.verdict } : null };
    }) };
  }

  async save(taskId: string, packageSha256: string, anchors: DotsReviewAnchors, submission: DotsReviewSubmission, assertCurrent: () => Promise<void>) {
    const now = new Date().toISOString(), requestId = requested(taskId, packageSha256, now).event_id;
    const request = await readRequest(join(this.root(taskId, ".dots-review-requests"), requestId + ".json"), taskId, requestId);
    const value = record(taskId, packageSha256, anchors, submission, now, request?.event_id);
    return this.saveRecord(taskId, ".dots-reviews", value.id, value, path => readRecord(path, taskId, value.id), assertCurrent);
  }

  async request(taskId: string, packageSha256: string, assertCurrent: () => Promise<void>) {
    const value = requested(taskId, packageSha256, new Date().toISOString());
    return this.saveRecord(taskId, ".dots-review-requests", value.event_id, value, path => readRequest(path, taskId, value.event_id), assertCurrent);
  }

  async events(taskId: string, packageSha256: string) {
    const requests = await this.requests(taskId);
    const request = requests.entries.find(item => item.package_sha256 === packageSha256);
    if (!request) return { events: [] as DotsReviewEvent[], needsCheck: requests.needsCheck };
    const reviews = await this.list(taskId), events: DotsReviewEvent[] = [request];
    for (const review of reviews.entries) {
      if (review.package_sha256 !== packageSha256 || review.submission.verdict !== "changes_requested" || review.request_event_id !== request.event_id) continue;
      events.push({ type: "review.changes_requested", event_id: digest(`review.changes_requested\0${review.id}`), task_id: taskId,
        package_sha256: packageSha256, recorded_at: review.recorded_at, review_id: review.id, request_event_id: request.event_id });
    }
    return { events, needsCheck: requests.needsCheck || reviews.needsCheck };
  }

  private async saveRecord<T>(taskId: string, directory: ".dots-reviews" | ".dots-review-requests", id: string, value: T,
    read: (path: string) => Promise<T | null>, assertCurrent: () => Promise<void>) {
    const root = this.root(taskId, directory), target = join(root, id + ".json");
    for (const path of [join(this.workspace, directory), root]) {
      try { await mkdir(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      await verifyBridgeDirectory(path);
    }
    return withMasterStorageGuard(root, async () => {
      await assertCurrent();
      const prior = await read(target);
      if (prior) return prior;
      const inventory = await names(root);
      check(!inventory.limited && inventory.files.length < maxRecords, "Dots review storage limit reached");
      const stage = join(root, `.dots-stage-${randomUUID()}.tmp`);
      try {
        await writeFile(stage, encoded(value), { flag: "wx", mode: 0o600, flush: true });
        await assertCurrent();
        await rename(stage, target);
      } finally { await unlink(stage).catch(error => { if (!missing(error)) throw error; }); }
      const committed = await read(target);
      check(committed);
      return committed;
    });
  }
}
