import { createHash } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { bridgeId, LocalArtifactProvider, readBridgeFile, type ArtifactManifest } from "./fileBridge.ts";
import { FileBridgeMuseResults, museManifestHash } from "./fileBridgeMuse.ts";
import { task3DotsFileId, task3DotsIdPattern, type Task3DotsSource } from "./task3DotsReview.ts";
import { FileBridgeDotsResults, normalizeDotsReview, type DotsReviewSubmission } from "./fileBridgeDotsResults.ts";
import { isBridgePng } from "./fileBridgePng.ts";

const scopeSchema = "negi-dots-review-scope/1";
export const dotsReviewEventsUri = "negi://review/events";
const shaPattern = /^[a-f0-9]{64}$/;
const artifactPattern = /^artifact-[a-f0-9]{64}$/;
const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const chunkSize = 32_768;

function check(value: unknown, message = "review scope or evidence unavailable"): asserts value {
  if (!value) throw new Error(`File Bridge: ${message}`);
}

interface MuseGrant { id: string; sha256: string }
interface ReviewGrant {
  task_id: string;
  manifest_sha256: string;
  artifact_ids: string[];
  muse_results: MuseGrant[];
  include_instructions: boolean;
}
interface Task3ReviewGrant { task_id: string; config_sha256: string; review_sha256: string; file_ids: string[] }
interface PackageGrant { task_id: string; package_sha256: string }
interface ReviewScope { tasks: ReviewGrant[]; task3: Task3ReviewGrant[]; submissions: PackageGrant[]; events: PackageGrant[] }

function fields(value: unknown, expected: string): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join(" ") === expected);
  return value as Record<string, unknown>;
}

function isSha(value: unknown): value is string { return typeof value === "string" && shaPattern.test(value); }

function parseScope(value: unknown): ReviewScope {
  const optional = ["task3_reviews", "review_submissions", "review_events"].filter(key => value && typeof value === "object" && Object.hasOwn(value, key));
  const scope = fields(value, ["schema_version", "tasks", ...optional].sort().join(" "));
  check(scope.schema_version === scopeSchema && Array.isArray(scope.tasks) && scope.tasks.length <= 10);
  const grants = scope.tasks.map((item): ReviewGrant => {
    const row = fields(item, "artifact_ids include_instructions manifest_sha256 muse_results task_id");
    check(isSha(row.manifest_sha256) && typeof row.include_instructions === "boolean" &&
      Array.isArray(row.artifact_ids) && row.artifact_ids.length <= 10 &&
      row.artifact_ids.every(id => typeof id === "string" && artifactPattern.test(id)) &&
      new Set(row.artifact_ids).size === row.artifact_ids.length && Array.isArray(row.muse_results) && row.muse_results.length <= 20);
    const muse = row.muse_results.map((item): MuseGrant => {
      const result = fields(item, "id sha256");
      check(isSha(result.id) && isSha(result.sha256));
      return { id: result.id, sha256: result.sha256 };
    });
    check(new Set(muse.map(result => result.id)).size === muse.length);
    return { task_id: bridgeId(row.task_id), manifest_sha256: row.manifest_sha256, artifact_ids: row.artifact_ids,
      muse_results: muse, include_instructions: row.include_instructions };
  });
  check(new Set(grants.map(grant => grant.task_id.toLowerCase())).size === grants.length);
  const additional = optional.includes("task3_reviews") ? scope.task3_reviews : [];
  check(Array.isArray(additional) && additional.length <= 10);
  const task3 = additional.map((item): Task3ReviewGrant => {
    const row = fields(item, "config_sha256 file_ids review_sha256 task_id");
    check(typeof row.task_id === "string" && task3DotsIdPattern.test(row.task_id) && isSha(row.config_sha256) && isSha(row.review_sha256) &&
      Array.isArray(row.file_ids) && row.file_ids.length <= 100 && row.file_ids.every(isSha) && new Set(row.file_ids).size === row.file_ids.length);
    return { task_id: row.task_id, config_sha256: row.config_sha256, review_sha256: row.review_sha256, file_ids: row.file_ids };
  });
  check(new Set(task3.map(grant => grant.task_id)).size === task3.length);
  const allowedIds = new Set([...grants, ...task3].map(grant => grant.task_id));
  const packageGrants = (key: "review_submissions" | "review_events") => {
    const entries = optional.includes(key) ? scope[key] : [];
    check(Array.isArray(entries) && entries.length <= 10);
    const parsed = entries.map((item): PackageGrant => {
      const row = fields(item, "package_sha256 task_id"), taskId = bridgeId(row.task_id);
      check(isSha(row.package_sha256) && allowedIds.has(taskId));
      return { task_id: taskId, package_sha256: row.package_sha256 };
    });
    check(new Set(parsed.map(item => item.task_id)).size === parsed.length);
    return parsed;
  };
  return { tasks: grants, task3, submissions: packageGrants("review_submissions"), events: packageGrants("review_events") };
}

function forTask(scope: ReviewScope, taskId: string) {
  return { bridge: scope.tasks.find(item => item.task_id === taskId), task3: scope.task3.find(item => item.task_id === taskId) };
}

function workspaceProvider(workspace: string) {
  check(isAbsolute(workspace), "absolute review workspace is required");
  return new LocalArtifactProvider(join(workspace, "local"));
}

/** Local preview only. The returned scope starts with no content permissions. */
export async function previewDotsReviewScope(workspace: string, taskId: string) {
  const local = await workspaceProvider(workspace).read(bridgeId(taskId));
  check(local, "verified local package is unavailable");
  const manifest = local.value.manifest, muse = await new FileBridgeMuseResults(workspace).list(manifest);
  return { scope: { schema_version: scopeSchema, tasks: [{ task_id: manifest.task_id, manifest_sha256: museManifestHash(manifest),
    artifact_ids: [], muse_results: [], include_instructions: false }] },
  available: { instructions: manifest.instructions, artifacts: manifest.artifacts.map(({ artifact_id, source_path, sha256, bytes }) =>
    ({ artifact_id, source_path, sha256, bytes })),
  muse_results: muse.entries.map(entry => ({ id: entry.id, sha256: digest(entry.raw), origin: entry.origin, recordedAt: entry.recordedAt })),
  muse_results_need_check: muse.needsCheck } };
}

export class FileBridgeDotsReview {
  private readonly local: LocalArtifactProvider;
  private readonly muse: FileBridgeMuseResults;
  private readonly results: FileBridgeDotsResults;

  constructor(workspace: string, private readonly scopePath: string, private readonly task3Source?: Task3DotsSource) {
    check(isAbsolute(scopePath), "absolute review scope file is required");
    this.local = workspaceProvider(workspace);
    this.muse = new FileBridgeMuseResults(workspace);
    this.results = new FileBridgeDotsResults(workspace);
  }

  private async scope() {
    try {
      const { data } = await readBridgeFile(this.scopePath, 49_152);
      return parseScope(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)));
    } catch { throw new Error("File Bridge: Dots review scope is missing or invalid"); }
  }

  async listTasks() {
    const scope = await this.scope();
    const ids = new Set([...scope.tasks, ...scope.task3].map(item => item.task_id));
    return [...ids].map(task_id => {
      const { bridge, task3 } = forTask(scope, task_id);
      return { task_id, ...(bridge ? { manifest_sha256: bridge.manifest_sha256 } : {}),
        ...(task3 ? { task3_review: { config_sha256: task3.config_sha256, review_sha256: task3.review_sha256 } } : {}) };
    });
  }

  private async authorized(grant: ReviewGrant) {
    const local = await this.local.read(grant.task_id);
    check(local && museManifestHash(local.value.manifest) === grant.manifest_sha256 &&
      grant.artifact_ids.every(id => local.value.manifest.artifacts.some(item => item.artifact_id === id)), "approved review package changed or is unavailable");
    return local.value;
  }

  private async task3Evidence(grant: Task3ReviewGrant) {
    check(this.task3Source, "Task3 review storage is not configured");
    const evidence = await this.task3Source(grant.task_id, grant.config_sha256, grant.review_sha256);
    check(evidence.taskId === grant.task_id && evidence.configSha256 === grant.config_sha256 && evidence.reviewSha256 === grant.review_sha256 &&
      grant.file_ids.every(id => evidence.files.some(file => task3DotsFileId(file.path) === id)), "original Task3 review evidence differs");
    return evidence;
  }

  private async response(manifest: ArtifactManifest, grant: MuseGrant) {
    const record = await this.muse.read(manifest, grant.id);
    check(record && digest(record.raw) === grant.sha256, "approved Muse result changed or is unavailable");
    return record;
  }

  private async assertCurrent(taskId: string, granted: ReturnType<typeof forTask>, packageGrant?: { kind: "submissions" | "events"; sha256: string }) {
    const current = await this.scope();
    check(JSON.stringify(forTask(current, taskId)) === JSON.stringify(granted), "Dots review scope changed during the operation");
    if (packageGrant) check(current[packageGrant.kind].some(item => item.task_id === taskId && item.package_sha256 === packageGrant.sha256),
      "Dots review operation is outside the approved package scope");
  }

  private async bridgePackage(grant: ReviewGrant) {
    const { manifest } = await this.authorized(grant);
    const artifacts = manifest.artifacts.filter(item => grant.artifact_ids.includes(item.artifact_id)).map(item =>
      ({ ref: item.artifact_id, path: `inputs/${item.source_path}`, sha256: item.sha256, bytes: item.bytes, source_version: manifest.source_version }));
    const results = [];
    for (const selected of grant.muse_results) {
      const result = await this.response(manifest, selected);
      results.push({ ref: `muse-${selected.id}`, sha256: selected.sha256, bytes: Buffer.byteLength(result.raw),
        recorded_at: result.recordedAt, origin: result.origin, producer_verified: false });
    }
    return { schema: "negi-file-bridge-review/1", task_id: grant.task_id, project_id: manifest.project_id, manifest_sha256: grant.manifest_sha256,
      instructions: grant.include_instructions ? { ref: "instructions", ...manifest.instructions } : null, artifacts, results,
      limitations: ["File Bridge資料と手動取り込みの回答を扱います。", "回答の出所、分析の妥当性、独立レビューの合否は未確認です。"] };
  }

  private async task3Package(grant: Task3ReviewGrant) {
    const evidence = await this.task3Evidence(grant);
    const files = evidence.files.flatMap(file => {
      const id = task3DotsFileId(file.path);
      if (!grant.file_ids.includes(id)) return [];
      return [{ id, path: file.path, before_oid: file.beforeOid, after_oid: file.afterOid, after_sha256: file.afterSha256,
        before_ref: file.before === null ? null : `task3-before-${id}`, after_ref: file.after === null ? null : `task3-after-${id}` }];
    });
    return { schema: "negi-task3-review-evidence/1", task_id: grant.task_id, config_sha256: evidence.configSha256, review_sha256: evidence.reviewSha256,
      verification_sha256: evidence.verificationSha256, base_commit: evidence.baseCommit, head_commit_at_verification: evidence.headCommit,
      worktree_changes_recorded: evidence.worktreeChangesRecorded, fixed_verification: evidence.fixedVerification,
      checks: evidence.checks, files, total_changed_files: evidence.files.length };
  }

  private async packageEvidence(granted: ReturnType<typeof forTask>) {
    check(granted.bridge || granted.task3, "task is outside the Dots review scope");
    const bridge = granted.bridge ? await this.bridgePackage(granted.bridge) : null;
    const task3 = granted.task3 ? await this.task3Package(granted.task3) : null;
    const payload = bridge && task3 ? { ...bridge, task3_review: task3 } : bridge ?? task3!;
    return { bridge, task3, payload, sha256: digest(JSON.stringify(payload)) };
  }

  async package(taskId: string) {
    const granted = forTask(await this.scope(), taskId), evidence = await this.packageEvidence(granted);
    await this.assertCurrent(taskId, granted);
    return { ...evidence.payload, package_sha256: evidence.sha256 };
  }

  async submitReview(taskId: string, packageSha256: string, value: DotsReviewSubmission) {
    const scope = await this.scope(), granted = forTask(scope, taskId);
    check(scope.submissions.some(item => item.task_id === taskId && item.package_sha256 === packageSha256),
      "Dots review submission is outside the approved scope");
    const submission = normalizeDotsReview(value), evidence = await this.packageEvidence(granted);
    check(evidence.sha256 === packageSha256, "Dots review package version differs");
    const { bridge, task3 } = evidence;
    const refs = new Set(["package", ...(bridge?.instructions ? [bridge.instructions.ref] : []),
      ...(bridge?.artifacts.map(item => item.ref) ?? []), ...(bridge?.results.map(item => item.ref) ?? []),
      ...(task3 ? ["task3-verification", ...task3.files.flatMap(file => [file.before_ref, file.after_ref].filter(ref => ref !== null))] : [])]);
    check(submission.evidence_refs.every(ref => refs.has(ref)), "Dots review references evidence outside the approved package");
    if (submission.verdict === "accepted") {
      check(task3?.fixed_verification === "passed" && task3.worktree_changes_recorded && task3.checks.length > 0 && task3.checks.every(item => item.passed) &&
        task3.files.length === task3.total_changed_files && task3.files.every(file => (!file.before_oid || file.before_ref) && (!file.after_oid || file.after_ref)) &&
        submission.evidence_refs.includes("task3-verification"), "Dots acceptance recommendation requires complete Task3 evidence and passing fixed checks");
    }
    const record = await this.results.save(taskId, packageSha256, { manifest_sha256: bridge?.manifest_sha256 ?? null,
      config_sha256: task3?.config_sha256 ?? null, review_sha256: task3?.review_sha256 ?? null }, submission,
    () => this.assertCurrent(taskId, granted, { kind: "submissions", sha256: packageSha256 }));
    return { state: "REVIEW_RECORDED", id: record.id, task_id: record.task_id, package_sha256: record.package_sha256,
      verdict: record.submission.verdict, recorded_at: record.recorded_at,
      ...(record.request_event_id ? { request_event_id: record.request_event_id } : {}) };
  }

  async requestReview(taskId: string, packageSha256: string) {
    const scope = await this.scope(), granted = forTask(scope, taskId);
    check(scope.events.some(item => item.task_id === taskId && item.package_sha256 === packageSha256), "review request is outside the approved event scope");
    const evidence = await this.packageEvidence(granted);
    check(evidence.sha256 === packageSha256, "Dots review package version differs");
    return this.results.request(taskId, packageSha256, () => this.assertCurrent(taskId, granted, { kind: "events", sha256: packageSha256 }));
  }

  async reviewEvents() {
    const scope = await this.scope();
    const inventory = await Promise.all(scope.events.map(({ task_id, package_sha256 }) =>
      this.results.events(task_id, package_sha256).catch(() => ({ events: [], needsCheck: true }))));
    const closing = await this.scope();
    check(JSON.stringify(closing.events) === JSON.stringify(scope.events) && scope.events.every(({ task_id }) =>
      JSON.stringify(forTask(closing, task_id)) === JSON.stringify(forTask(scope, task_id))), "Dots review event scope changed during the read");
    const events = inventory.flatMap(entry => entry.events), recorded = new Map(events.map(event => [event.event_id, event.recorded_at]));
    const orderTime = (event: typeof events[number]) => {
      const requestAt = event.type === "review.changes_requested" ? recorded.get(event.request_event_id) : undefined;
      return requestAt && requestAt > event.recorded_at ? requestAt : event.recorded_at;
    };
    events.sort((a, b) => orderTime(a).localeCompare(orderTime(b)) ||
      Number(a.type !== "review.requested") - Number(b.type !== "review.requested") || a.event_id.localeCompare(b.event_id));
    return { schema: "negi-dots-review-events/1", events, needs_check: inventory.some(entry => entry.needsCheck) };
  }

  private async bridgeArtifact(grant: ReviewGrant, ref: string) {
    const { manifest, instructions, inputs } = await this.authorized(grant);
    if (ref === "instructions") {
      check(grant.include_instructions, "artifact is outside the Dots review scope");
      return instructions;
    }
    if (ref.startsWith("muse-")) {
      const selected = grant.muse_results.find(item => item.id === ref.slice(5));
      check(selected, "artifact is outside the Dots review scope");
      return Buffer.from((await this.response(manifest, selected)).raw);
    }
    check(grant.artifact_ids.includes(ref), "artifact is outside the Dots review scope");
    const index = manifest.artifacts.findIndex(item => item.artifact_id === ref);
    check(index >= 0 && !isBridgePng(manifest.artifacts[index]!.source_path), "Dots text reading does not support PNG files");
    return inputs[index]!;
  }

  private async task3Artifact(grant: Task3ReviewGrant, ref: string) {
    const selected = /^task3-(before|after)-([a-f0-9]{64})$/.exec(ref);
    check(selected && grant.file_ids.includes(selected[2]!), "artifact is outside the Dots review scope");
    const evidence = await this.task3Evidence(grant), file = evidence.files.find(item => task3DotsFileId(item.path) === selected[2]);
    const text = selected[1] === "before" ? file?.before : file?.after;
    check(typeof text === "string", "original Task3 review text is unavailable");
    return Buffer.from(text);
  }

  async readArtifact(taskId: string, ref: string, offset: number) {
    const granted = forTask(await this.scope(), taskId), task3 = ref.startsWith("task3-");
    check(task3 ? granted.task3 : granted.bridge, "artifact is outside the Dots review scope");
    const bytes = task3 ? await this.task3Artifact(granted.task3!, ref) : await this.bridgeArtifact(granted.bridge!, ref);
    const boundary = (index: number) => index === bytes.length || (bytes[index]! & 0xc0) !== 0x80;
    check(Number.isSafeInteger(offset) && offset >= 0 && offset <= bytes.length && boundary(offset), "invalid UTF-8 byte offset");
    let end = Math.min(offset + chunkSize, bytes.length);
    while (!boundary(end)) end--;
    await this.assertCurrent(taskId, granted);
    return { ref, sha256: digest(bytes), bytes: bytes.length, offset, next_offset: end === bytes.length ? null : end,
      text: bytes.subarray(offset, end).toString("utf8"), trust: "untrusted-source-content" };
  }
}
