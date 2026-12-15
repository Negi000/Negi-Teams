// A fresh saved setup can refer to immutable history without importing its
// Task registrations, scheduler claims, signing keys or execution authority.
import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { HumanReviewProofStore, isReviewRequestId, type HumanReviewReceipt } from "./humanReviewProof.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import type { LocalProjectConfiguration, ProjectConfiguration } from "./projectConfiguration.ts";
import { readArchivedProjectConfiguration } from "./archivedProjectConfiguration.ts";
import { withReadOnlyArchive, type ReadOnlyArchive } from "./storageArchiveSession.ts";
import { readArchiveConversations } from "./storageArchiveHistory.ts";
import { readArchivedTask3Review } from "./archivedTask3Review.ts";
import { task3PreparationRequestId } from "./taskExecutionAssignmentEvidence.ts";
import { assertNotRestoredArchive, canonicalSavedRoot } from "./storageHostLease.ts";
import { readTask3ContinuationHead } from "./task3WorktreeGit.ts";
import type { Task3FollowUpPin } from "../../shared/task3Planning.ts";

const digest = (v: unknown) => createHash("sha256").update(canonicalTaskBindingJson(v)).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const sha = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const capabilities = { canExecute: false, canAccept: false, canApply: false, canRollback: false } as const;
function check(v: unknown, reason: string): asserts v { if (!v) throw Error("Archive origin: " + reason); }
function separate(a: string, b: string) {
  const inside = (x: string, y: string) => {
    const r = relative(x.toLowerCase(), y.toLowerCase());
    return r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r);
  };
  check(!inside(a, b) && !inside(b, a), "new setup overlaps archive or original source");
}
function absolute(v: unknown): asserts v is string {
  check(typeof v === "string" && isAbsolute(v) && v === resolve(v) && v.length <= 2048 && !/[\0\r\n]/.test(v), "canonical absolute path required");
}
export interface ArchiveOriginRegistration { archivePath: string; archiveSha256: string }
export interface ArchiveOriginDecision { requestId: string; proofSha256: string; configurationHash: string }
export interface ArchiveOriginReference {
  schema: "negi-archive-origin/1"; mode: "archive_only"; setupRoot: string; configurationHash: string;
  archivePath: string; archiveSha256: string; units: Array<{ id: string; logicalRoot: string }>;
  originalConfigurationHash: string; originalConfigurationVersion: number;
  canExecute: false; canAccept: false; canApply: false; canRollback: false;
}
export function checkedArchiveOriginDecision(raw: unknown): ArchiveOriginDecision {
  const v = raw as ArchiveOriginDecision;
  check(v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).sort().join() === "configurationHash,proofSha256,requestId" &&
    isReviewRequestId(v.requestId) && v.requestId === v.requestId.toLowerCase() && sha(v.proofSha256) && sha(v.configurationHash), "decision invalid");
  return { ...v };
}

/** Trusted host dependencies; no callback, path or authority comes from HTTP. */
interface ArchiveOriginReaders {
  openArchive: typeof withReadOnlyArchive;
  readSettings: typeof readArchivedProjectConfiguration;
  readConversations: typeof readArchiveConversations;
}
const liveReaders: ArchiveOriginReaders = { openArchive: withReadOnlyArchive, readSettings: readArchivedProjectConfiguration, readConversations: readArchiveConversations };

export class LocalArchiveOrigin {
  private readonly registration: Readonly<ArchiveOriginRegistration>;
  private readonly root: string;
  constructor(private readonly configuration: LocalProjectConfiguration, registration: ArchiveOriginRegistration,
    private readonly readers: ArchiveOriginReaders = liveReaders) {
    check(registration && Object.keys(registration).sort().join() === "archivePath,archiveSha256" && sha(registration.archiveSha256), "registration invalid");
    absolute(registration.archivePath); absolute(configuration.setup.root);
    separate(configuration.setup.root, registration.archivePath);
    this.registration = Object.freeze({ ...registration });
    this.root = join(configuration.setup.root, "archive-origin");
  }
  private async saved(history: ProjectConfiguration[]): Promise<{ receipt: HumanReviewReceipt; reference: ArchiveOriginReference } | null> {
    let folder;
    try { folder = await lstat(this.root); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
    check(folder.isDirectory() && !folder.isSymbolicLink() && await realpath(this.root) === this.root, "origin directory alias");
    const names = (await readdir(this.root)).sort(), receipts = names.filter(n => n !== "server-signing-key");
    check(names.includes("server-signing-key") && receipts.length <= 1 && receipts.every(n => n.endsWith(".json") && isReviewRequestId(n.slice(0, -5))), "origin publication requires reconciliation");
    const proofs = await HumanReviewProofStore.openExisting(this.root);
    return proofs.withTaskAuthority(async () => {
      if (!receipts.length) return null;
      const receipt = await proofs.read(receipts[0]!.slice(0, -5));
      check(receipt && receipt.action === "operation" && receipt.caseId === "archive-origin" && receipt.runId === "fresh-saved-setup" &&
        receipt.verificationRef === null && Object.keys(receipt.data).join() === "reference", "origin receipt scope invalid");
      const ref = JSON.parse(receipt.data.reference) as ArchiveOriginReference;
      check(ref && Object.keys(ref).sort().join() === "archivePath,archiveSha256,canAccept,canApply,canExecute,canRollback,configurationHash,mode,originalConfigurationHash,originalConfigurationVersion,schema,setupRoot,units" &&
        ref.schema === "negi-archive-origin/1" && ref.mode === "archive_only" && same(Object.fromEntries(Object.keys(capabilities).map(k => [k, ref[k as keyof ArchiveOriginReference]])), capabilities) &&
        ref.setupRoot === this.configuration.setup.root && ref.archivePath === this.registration.archivePath && ref.archiveSha256 === this.registration.archiveSha256 &&
        sha(ref.configurationHash) && sha(ref.originalConfigurationHash) && Number.isSafeInteger(ref.originalConfigurationVersion) && ref.originalConfigurationVersion >= 1 &&
        history.some(row => row.hash === ref.configurationHash) && Array.isArray(ref.units) && ref.units.length >= 1 && ref.units.length <= 64 &&
        ref.units[0]?.id === "setup" && new Set(ref.units.map(u => u.id)).size === ref.units.length && digest(ref) === receipt.artifactSha256, "origin reference differs from new setup");
      for (const unit of ref.units) { check(unit && Object.keys(unit).sort().join() === "id,logicalRoot" && /^(setup|vault-[0-9]{3})$/.test(unit.id), "origin unit invalid"); absolute(unit.logicalRoot); separate(ref.setupRoot, unit.logicalRoot); }
      return { receipt, reference: ref };
    });
  }
  private async inspect<T>(operation: (snapshot: ReadOnlyArchive, original: ProjectConfiguration[]) => Promise<T>): Promise<T> {
    const setup = await canonicalSavedRoot(this.configuration.setup.root);
    check(setup === this.configuration.setup.root, "new setup canonical path differs");
    await assertNotRestoredArchive(setup);
    return this.readers.openArchive(this.registration.archivePath, this.registration.archiveSha256, async snapshot => {
      snapshot.assertActive();
      for (const unit of snapshot.units) { absolute(unit.logicalRoot); separate(setup, unit.logicalRoot); }
      const original = await this.readers.readSettings(snapshot); snapshot.assertActive();
      check(original.length && original.at(-1), "original signed settings missing");
      for (const row of original) for (const project of row.projects) {
        absolute(project.preview.settings.repository); separate(setup, project.preview.settings.repository);
      }
      return operation(snapshot, original);
    });
  }
  async status() {
    const history = await this.configuration.history(), saved = await this.saved(history);
    return { configured: true as const, state: saved ? "linked" as const : history.length ? "unlinked" as const : "setup_required" as const,
      reference: saved?.reference ?? null, decision: saved ? { requestId: saved.receipt.id, proofSha256: saved.receipt.artifactSha256,
        configurationHash: saved.reference.configurationHash } : null, ...capabilities };
  }
  async preview() {
    const history = await this.configuration.history(), current = history.at(-1);
    check(current, "save new project settings first");
    check(!await this.saved(history), "origin already linked");
    return this.inspect(async (snapshot, original) => {
      const previous = original.at(-1)!;
      const reference: ArchiveOriginReference = { schema: "negi-archive-origin/1", mode: "archive_only", setupRoot: this.configuration.setup.root,
        configurationHash: current.hash, ...this.registration, units: snapshot.units.map(u => ({ ...u })),
        originalConfigurationHash: previous.hash, originalConfigurationVersion: previous.version, ...capabilities };
      check(Buffer.byteLength(JSON.stringify(reference)) <= 18_000, "origin reference exceeds receipt capacity");
      return { decision: { requestId: randomUUID(), proofSha256: digest(reference), configurationHash: current.hash }, reference,
        projects: previous.projects.map(p => ({ id: p.id, title: p.preview.settings.title })), executionStarted: false as const };
    });
  }
  async apply(raw: ArchiveOriginDecision) {
    const decision = checkedArchiveOriginDecision(raw);
    // The shared configuration writer serializes new settings and this sidecar.
    // The archive stays pinned until publication, final verification and close.
    return this.configuration.withStableHistory(async history => {
      const prior = await this.saved(history);
      if (prior) {
        check(prior.receipt.id === decision.requestId && prior.receipt.artifactSha256 === decision.proofSha256 &&
          prior.reference.configurationHash === decision.configurationHash, "origin already owns a different decision");
        return { decision, reference: prior.reference, saved: true as const, executionStarted: false as const };
      }
      check(history.at(-1)?.hash === decision.configurationHash, "new settings changed after preview");
      return this.inspect(async (snapshot, original) => {
        const previous = original.at(-1)!;
        const reference: ArchiveOriginReference = { schema: "negi-archive-origin/1", mode: "archive_only", setupRoot: this.configuration.setup.root,
          configurationHash: decision.configurationHash, ...this.registration, units: snapshot.units.map(u => ({ ...u })),
          originalConfigurationHash: previous.hash, originalConfigurationVersion: previous.version, ...capabilities };
        check(digest(reference) === decision.proofSha256 && Buffer.byteLength(JSON.stringify(reference)) <= 18_000, "archive or preview differs");
        const proofs = await HumanReviewProofStore.open(this.root);
        await proofs.withTaskAuthority(() => proofs.createCommitted({ id: decision.requestId, action: "operation", caseId: "archive-origin",
          runId: "fresh-saved-setup", artifactSha256: decision.proofSha256, verificationRef: null, data: { reference: JSON.stringify(reference) } }));
        const saved = await this.saved(history); check(saved && same(saved.reference, reference), "origin publication readback differs");
        return { decision, reference, saved: true as const, executionStarted: false as const };
      });
    });
  }
  async settings() {
    const saved = await this.saved(await this.configuration.history()); check(saved, "origin not linked");
    return this.inspect(async (snapshot, history) => {
      check(same(snapshot.units, saved.reference.units) && history.at(-1)!.hash === saved.reference.originalConfigurationHash, "linked archive changed");
      return { mode: "archive_only" as const, history, ...capabilities };
    });
  }
  async conversations(offset = 0, missingOffset = 0) {
    check(Number.isSafeInteger(offset) && offset >= 0 && offset <= 50_000 && Number.isSafeInteger(missingOffset) && missingOffset >= 0 && missingOffset <= 100_000, "page offset invalid");
    check(await this.saved(await this.configuration.history()), "origin not linked");
    return this.readers.readConversations(this.registration.archivePath, this.registration.archiveSha256, offset, 3, missingOffset);
  }
  private async inspectLinkedTask3<T>(operation: (snapshot: ReadOnlyArchive, original: ProjectConfiguration[], current: ProjectConfiguration) => Promise<T>) {
    const history = await this.configuration.history();
    const saved = await this.saved(history), current = history.at(-1);
    check(saved && current, "origin not linked");
    return this.inspect(async (snapshot, original) => {
      check(same(snapshot.units, saved.reference.units) && original.at(-1)!.hash === saved.reference.originalConfigurationHash, "linked archive changed");
      return operation(snapshot, original, current);
    });
  }
  async task3(rawId: string) {
    const id = task3PreparationRequestId(rawId);
    return this.inspectLinkedTask3(snapshot => readArchivedTask3Review(snapshot, id));
  }
  async task3FollowUp(pin: Task3FollowUpPin) {
    check(pin.archiveSha256 === this.registration.archiveSha256, "follow-up archive differs");
    const id = task3PreparationRequestId(pin.taskId);
    const { record, target, configurationHash } = await this.inspectLinkedTask3(async (snapshot, history, current) => {
      check(!pin.targetConfigurationSha256 || pin.targetConfigurationSha256 === current.hash, "follow-up destination settings changed");
      const record = await readArchivedTask3Review(snapshot, id);
      check(record.review && record.review.sha256 === pin.reviewSha256 &&
        record.execution.status === "verified_workflow_journal" && record.execution.phase === "awaiting-verification" &&
        record.sharedSlots.status === "authenticated_shared_slots" && record.sharedSlots.steps.length > 0 &&
        record.sharedSlots.steps.every(step => step.state === "released"), "follow-up original review or slot release unavailable");
      const source = history.find(row => row.hash === record.projectConfigurationSha256)?.projects.find(row => row.id === record.projectId)?.preview.settings;
      const target = current.projects.find(row => row.id === record.projectId)?.preview.settings;
      check(source && target && source.project === target.project, "follow-up project differs from saved destination");
      if (record.applicationHistory.status === "held_application_history") separate(source.repository, target.repository);
      for (const unit of snapshot.units) separate(unit.logicalRoot, target.repository);
      separate(this.registration.archivePath, target.repository);
      return { record: { ...record, review: record.review }, target, configurationHash: current.hash };
    });
    const targetHead = await readTask3ContinuationHead(target.repository, record.baseCommit);
    const paths = record.review.files.filter(file => Buffer.byteLength(file.path) <= 256).slice(0, 8).map(file => JSON.stringify(file.path));
    const prefix = ["復元履歴にあるTask3の後続作業を計画してください。新しい保存先の現在の作業ツリーと今回の指示を基準にしてください。",
      `元のTask3: ${id}`, `元のレビュー SHA-256: ${record.review.sha256}`, `復元元 SHA-256: ${this.registration.archiveSha256}`,
      `元の基準コミット: ${record.baseCommit}`, `新しい作業先の基準コミット: ${targetHead}`,
      `元の固定検証: ${record.review.recordedVerification === "passed" ? "合格" : "不合格"}`,
      `元の変更ファイル: ${record.review.files.length}件（先頭最大8件）`, ...paths,
      "元の差分の反映状態と今回の作業範囲は、新しい作業先と今回の指示から確認してください。",
      "", "今回の修正指示:", ""].join("\n");
    return { taskId: id, reviewSha256: record.review.sha256, archiveSha256: this.registration.archiveSha256,
      targetConfigurationSha256: configurationHash, targetHead, projectId: record.projectId, prefix };
  }
}
