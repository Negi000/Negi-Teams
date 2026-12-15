// Explicitly registered local review cases; no arbitrary file paths come from HTTP.
import { createHash } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { HumanReviewProofStore, type HumanReviewReceipt } from "./humanReviewProof.ts";
import { FileReviewChain, type ReviewArtifact, type ReviewEvent, type ReviewFeedback, type ReviewState } from "./reviewChain.ts";
import { taskReviewPresentation, type TaskReviewPresentation } from "./reviewPresentation.ts";
import type { IntegrationBaseChoice } from "./integrationBaseline.ts";
import { ResultSourceBusyError, withResultSourceLock } from "./resultSourceLock.ts";
import { canonicalTaskBindingHash } from "./taskModelBinding.ts";
import type { VerifiedRevisionCandidate } from "./versionedTaskRevisionCandidate.ts";
import { revisionCandidateAbandonmentDecision, type RevisionCandidateAbandonmentDecision } from "./versionedTaskRevisionAbandonment.ts";
import { revisionCandidateAbandonId } from "./versionedTaskRevisionIdentity.ts";
import { taskResultArtifactPage } from "./taskResultArtifact.ts";
export class ReviewDecisionBusyError extends Error {
  constructor(){super("レビューに関連する操作が進行中です。状態を更新して確認してください。");this.name="ReviewDecisionBusyError"}
}

export interface RegisteredReviewCase {
  id: string;
  title: string;
  ledgerPath: string;
  artifactRoot: string;
  verifiedArtifactSha256: string;
  evidencePath: string;
  evidenceSha256: string;
  verificationSummary: string;
  limits: string;
}
/** Host-owned bindings installed before a dynamic case becomes visible to HTTP. */
export interface ReviewRegistrationBindings {
  currentCheck?: () => Promise<void>;
  presentation?: (content: string) => TaskReviewPresentation | null;
}
export interface ReviewServiceConfig {
  storageRoot: string;
  writableRoots: string[];
  cases: RegisteredReviewCase[];
}
export interface ReviewCaseView {
  id: string;
  title: string;
  runId: string;
  objectiveId: string;
  artifactSha256: string;
  previousSha256: string | null;
  content: string;
  presentation: TaskReviewPresentation | null;
  verificationSummary: string;
  limits: string;
  integrityError: string | null;
  /** Current bytes differ; a quality hold alone does not change the artifact. */
  artifactChanged?: boolean;
  status: "awaiting_review" | "accepted" | "revoked";
  canAccept: boolean;
  qualityIssue: boolean;
  resultNotificationError?: string;
  knowledge?: { candidates: Array<{ id: string; title: string; status: string }>; error: string | null };
  integration?: { id: string; baseSha: string; sources: Array<{ runId: string; taskId: string; taskVersion: number;
    revision: number; artifactSha256: string; evidenceSha256: string }>; baselines?:IntegrationBaseChoice[] };
  feedback: Array<{ id: string; kind: ReviewFeedback["kind"]; scope: ReviewFeedback["scope"];
    targetSha256: string | null; text: string | null; authenticated: boolean; source: ReviewFeedback["source"] }>;
}

function hash(bytes: Buffer): string { return createHash("sha256").update(bytes).digest("hex"); }
function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith("../") &&
    !rel.startsWith("..\\") && !isAbsolute(rel));
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Review config object required");
  return value as Record<string, unknown>;
}
function string(row: Record<string, unknown>, key: string, max: number): string {
  const value = row[key];
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`Review ${key} invalid`);
  return value;
}
function path(row: Record<string, unknown>, key: string): string {
  const value = string(row, key, 2048);
  if (!isAbsolute(value)) throw new Error(`Review ${key} must be absolute`);
  return resolve(value);
}
function sha(row: Record<string, unknown>, key: string): string {
  const value = string(row, key, 64);
  if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error(`Review ${key} must be SHA-256`);
  return value.toLowerCase();
}
export function parseReviewServiceConfig(value: unknown): ReviewServiceConfig {
  const row = object(value);
  if (!Array.isArray(row.writableRoots) || row.writableRoots.length > 100 ||
      !Array.isArray(row.cases) || row.cases.length > 100)
    throw new Error("Review roots/cases invalid");
  const writableRoots = row.writableRoots.map((root) => path({ root }, "root"));
  const cases = row.cases.map((entry) => {
    const item = object(entry);
    const id = string(item, "id", 100);
    if (!/^[a-zA-Z0-9._-]+$/.test(id)) throw new Error("Review case ID invalid");
    return { id, title: string(item, "title", 200), ledgerPath: path(item, "ledgerPath"),
      artifactRoot: path(item, "artifactRoot"), verifiedArtifactSha256: sha(item, "verifiedArtifactSha256"),
      evidencePath: path(item, "evidencePath"), evidenceSha256: sha(item, "evidenceSha256"),
      verificationSummary: string(item, "verificationSummary", 4000), limits: string(item, "limits", 4000) };
  });
  if (new Set(cases.map((item) => item.id)).size !== cases.length)
    throw new Error("Review case IDs repeated");
  return { storageRoot: path(row, "storageRoot"), writableRoots, cases };
}

async function boundedFile(path: string, maximum: number): Promise<Buffer> {
  const entry = await lstat(path);
  if (!entry.isFile() || entry.isSymbolicLink() || entry.size > maximum)
    throw new Error("Registered review file is unavailable or exceeds its limit");
  const bytes = await readFile(path);
  if (bytes.length > maximum) throw new Error("Registered review file grew beyond its limit");
  return bytes;
}
function resultStorageIdentity(registration: { root:string;turnRoot:string;schedulerPath:string }): string {
  if(![registration.root,registration.turnRoot,registration.schedulerPath].every(value=>typeof value==="string"&&isAbsolute(value)))
    throw Error("Review result storage registration must be absolute");
  // Match masterStorageGuard: canonical casing remains significant on Windows.
  const canonical=(value:string)=>resolve(value);
  return JSON.stringify({root:canonical(registration.root),turnRoot:canonical(registration.turnRoot),schedulerPath:canonical(registration.schedulerPath)});
}
function receiptRef(id: string): string { return `user:http-review:${id}`; }
function receiptId(ref: string): string | null {
  return ref.match(/^user:http-review:([0-9a-f-]{36})$/i)?.[1].toLowerCase() ?? null;
}
function pendingAgentCorrection(state: ReviewState): boolean {
  const latest = state.artifacts.at(-1)!;
  return state.feedback.some((item) => item.source === "agent" && item.kind === "correction" &&
    item.targetSha256 === latest.sha256);
}
function pendingCurrentCorrection(state: ReviewState): boolean {
  return pendingAgentCorrection(state) || state.feedback.some(item => item.source === "user" &&
    item.kind === "correction" && item.scope === "current_task" && item.targetSha256 === state.artifacts.at(-1)!.sha256);
}
export const MAX_REVIEW_FEEDBACK = 100;
export const MAX_ARTIFACT_CORRECTIONS = 20;

export interface TaskFeedbackPage {
  reviewId: string; runId: string; objectiveId: string; artifactSha256: string;
  feedbackSha256: string; offset: number; total: number; nextOffset: number | null;
  textOffset: number; nextTextOffset: number | null;
  feedback: ReviewCaseView["feedback"];
}
export const TASK_FEEDBACK_PAGE_BYTES = 24_000;

/** Historical human decisions share one rule for live and archive replay.
 * The caller supplies the authenticated original proof reader and registered
 * artifact; this helper performs no filesystem, signing or current-Git read. */
export async function verifyReviewApprovalEvidence(proofs: Pick<HumanReviewProofStore, "read">,
  item: RegisteredReviewCase, event: ReviewEvent, state: ReviewState): Promise<boolean> {
  if (state.caseId !== item.id || event.action.type !== "accept" && event.action.type !== "revoke") return false;
  if (event.action.type === "accept" && pendingAgentCorrection(state)) return false;
  // Preserve the replay rule for already signed decisions. Current user
  // correction holds remain enforced before a new live acceptance.
  const ref = event.action.type === "accept" ? event.action.approvalRef : event.action.reasonRef;
  const id = receiptId(ref);
  if (!id) return false;
  const receipt = await proofs.read(id);
  if (event.action.type === "revoke") return Boolean(receipt && receipt.action === "revoke" &&
    receipt.caseId === state.caseId && receipt.runId === state.runId && receipt.at === event.at &&
    receipt.artifactSha256 === state.acceptance?.artifactSha256 && receipt.data.reason?.trim() &&
    event.key === `http-review:${id}:revoke`);
  return Boolean(receipt && receipt.action === "accept" && receipt.caseId === state.caseId &&
    receipt.runId === state.runId && receipt.artifactSha256 === event.action.artifactSha256 &&
    receipt.artifactSha256 === item.verifiedArtifactSha256 && receipt.at === event.at &&
    event.key === `http-review:${id}:accept` && receipt.verificationRef === state.verification?.evidenceRef &&
    receipt.data.evidenceSha256 === item.evidenceSha256);
}

/** Used by both current pages and immutable revision prefixes. Authentication
 * binds the original event, never a reconstructed or later comment. */
export async function readReviewFeedback(proofs: Pick<HumanReviewProofStore, "read">, feedback: ReviewFeedback,
  item: RegisteredReviewCase, runId: string, event?: ReviewEvent): Promise<ReviewCaseView["feedback"][number]> {
  const id = receiptId(feedback.textRef), receipt = id ? await proofs.read(id) : null;
  const authenticated = Boolean(receipt && receipt.action === "feedback" && receipt.caseId === item.id &&
    receipt.runId === runId && receipt.artifactSha256 === feedback.targetSha256 &&
    receipt.data.kind === feedback.kind && receipt.data.scope === feedback.scope &&
    feedback.source === "user" && feedback.id === `http-feedback:${id}` &&
    event?.key === `http-review:${id}:feedback` && event.at === receipt.at);
  let text: string | null = authenticated ? receipt!.data.text : null;
  if (feedback.source === "agent") {
    const ref = feedback.textRef.match(/^local-agent:(.+)#sha256=([0-9a-f]{64})$/i);
    if (ref && isAbsolute(ref[1])) {
      try {
        const actual = await realpath(ref[1]);
        if (inside(item.artifactRoot, actual)) {
          const bytes = await boundedFile(actual, 12_000);
          if (hash(bytes) === ref[2]) text = bytes.toString("utf8");
        }
      } catch { /* Agent notes remain unauthenticated material. */ }
    }
  }
  return { id: feedback.id, kind: feedback.kind, scope: feedback.scope, source: feedback.source,
    targetSha256: feedback.targetSha256, text, authenticated };
}
export function reviewFeedbackSourceHash(id: string, state: ReviewState, feedback: ReviewCaseView["feedback"]): string {
  const facts = state.feedback.map((entry, index) => ({ ...entry, authenticated: feedback[index].authenticated,
    textSha256: feedback[index].text === null ? null : hash(Buffer.from(feedback[index].text!)) }));
  return canonicalTaskBindingHash({ caseId: id, runId: state.runId, artifacts: state.artifacts, feedback: facts,
    verification: state.verification, acceptance: state.acceptance, revoked: state.revoked });
}

export class LocalReviewService {
  private resultSourceStorage: { identity: string; withStorage: <T>(operation:()=>Promise<T>)=>Promise<T> } | null = null;
  private resultSourceStarted = false;
  /** Trusted composition only. Bind before source operations; never switch roots. */
  bindResultSourceStorage(registration: { root:string;turnRoot:string;schedulerPath:string },
    withStorage: <T>(operation:()=>Promise<T>)=>Promise<T>): void {
    const identity=resultStorageIdentity(registration);
    if(this.resultSourceStorage?.identity===identity)return;
    if(this.resultSourceStorage||this.resultSourceStarted)throw Error("Review result storage cannot change after source operations");
    this.resultSourceStorage={identity,withStorage};
  }
  /** Validate trusted integration readers before entering any source/native guard. */
  assertResultSourceStorage(registration: { root:string;turnRoot:string;schedulerPath:string } | null): void {
    if(registration===undefined)throw Error("Integration source requires explicit review result storage registration");
    const identity=registration===null?null:resultStorageIdentity(registration);
    if(identity!==(this.resultSourceStorage?.identity??null))
      throw Error("Integration source must share the review result storage registration");
  }
  async withResultSource<T>(operation:()=>Promise<T>):Promise<T> {
    this.resultSourceStarted=true;
    const run=()=>withResultSourceLock(this.proofs.root,operation);
    // Native storage must precede the source gate in every Task and review path.
    // Both guards support nested calls from the owning asynchronous operation.
    try{return await (this.resultSourceStorage?this.resultSourceStorage.withStorage(run):run())}
    catch(error){if(error instanceof ResultSourceBusyError)throw new ReviewDecisionBusyError();throw error}
  }
  private async decisionLockOnce<T>(id:string,operation:()=>Promise<T>):Promise<T> {
    this.registered(id);
    const path=join(this.proofs.root,`decision-${createHash("sha256").update(id).digest("hex")}.lock`);
    let file:Awaited<ReturnType<typeof open>>;
    try{file=await open(path,"wx",0o600)}catch(e){if((e as NodeJS.ErrnoException).code==="EEXIST")throw new ReviewDecisionBusyError();throw e}
    try{return await operation()}finally{await file.close();await unlink(path)}
  }
  async withCurrentAcceptance<T>(id:string,artifactSha256:string,operation:()=>Promise<T>):Promise<T> {
    // The accepted case stays immutable behind its case lock. Expensive
    // baseline/worktree operations must not hold every result's source gate.
    return this.decisionLockOnce(id,async()=>{
      const view=await this.snapshot(id,{includeRelations:false, includeFeedback:false});
      if(view.status!=="accepted"||view.integrityError||view.artifactSha256!==artifactSha256)throw Error("先行成果の受入または固定版が変わっています。");
      return operation();
    });
  }
  private readonly integrationBaselines=new Map<string,()=>Promise<IntegrationBaseChoice[]>>();
  bindIntegrationBaselines(id:string,read:()=>Promise<IntegrationBaseChoice[]>):void {this.registered(id);this.integrationBaselines.set(id,read)}
  private readonly integrationDetails = new Map<string, NonNullable<ReviewCaseView["integration"]>>();
  bindIntegrationDetails(id: string, details: NonNullable<ReviewCaseView["integration"]>): void {
    this.registered(id);
    this.integrationDetails.set(id, structuredClone(details));
  }
  private knowledgeBridge?: {
    capture: (view: ReviewCaseView, feedbackId: string) => Promise<void>;
    links: (caseId: string) => Promise<NonNullable<ReviewCaseView["knowledge"]>>;
  };
  connectKnowledge(bridge: NonNullable<LocalReviewService["knowledgeBridge"]>): void {
    this.knowledgeBridge = bridge;
  }
  private readonly currentChecks = new Map<string, () => Promise<void>>();
  private readonly presentations = new Map<string, (content:string)=>TaskReviewPresentation|null>();
  /** Presentation from a registered immutable result kind, never browser input. */
  bindPresentation(id:string,project:(content:string)=>TaskReviewPresentation|null):void {
    this.registered(id);this.presentations.set(id,project);
  }
  private readonly resultListeners=new Set<(caseId:string)=>Promise<void>>();
  subscribeResultChanges(listener:(caseId:string)=>Promise<void>):()=>void{
    this.resultListeners.add(listener);return ()=>{this.resultListeners.delete(listener)};
  }
  private async notifyResultChange(id:string):Promise<boolean>{
    const outcomes=await Promise.allSettled([...this.resultListeners].map(listener=>listener(id)));
    return outcomes.some(o=>o.status==="rejected");
  }
  private async resultChangeView(id:string,notificationFailed:boolean):Promise<ReviewCaseView>{
    const view=await this.snapshot(id);
    return notificationFailed?{...view,resultNotificationError:
      "操作は保存済みです。Taskの通知を更新できません。再読み込みして現在の状態を確認してください。"}:view;
  }
  private readonly registrations = new Map<string, Promise<void>>();
  private constructor(private readonly config: ReviewServiceConfig,
                      private readonly proofs: HumanReviewProofStore) {}

  static async open(raw: unknown): Promise<LocalReviewService> {
    const config = parseReviewServiceConfig(raw);
    const writableRoots = await Promise.all(config.writableRoots.map((root) => realpath(root)));
    let storage: string;
    try {
      if ((await lstat(config.storageRoot)).isSymbolicLink()) throw new Error("Review storage cannot be a symlink");
      storage = await realpath(config.storageRoot);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      storage = join(await realpath(dirname(config.storageRoot)), basename(config.storageRoot));
    }
    for (const item of config.cases) {
      item.artifactRoot = await realpath(item.artifactRoot);
      item.ledgerPath = await realpath(item.ledgerPath);
      item.evidencePath = await realpath(item.evidencePath);
      if (inside(item.artifactRoot, storage) ||
          writableRoots.some((root) => inside(root, storage) || inside(root, item.ledgerPath)))
        throw new Error("Review state must be outside registered model writable roots and artifacts");
    }
    const proofs = await HumanReviewProofStore.open(config.storageRoot);
    if (new Set(config.cases.map((item) => item.ledgerPath.toLowerCase())).size !== config.cases.length)
      throw new Error("Review ledgers cannot be registered under multiple cases");
    if (config.cases.some((item) => inside(item.artifactRoot, proofs.root)) ||
        writableRoots.some((root) => inside(root, proofs.root)))
      throw new Error("Review storage resolved inside a model writable root");
    const service = new LocalReviewService(config, proofs);
    await mkdir(join(proofs.root, "artifacts"), { recursive: true });
    const artifactDirectory = await lstat(join(proofs.root, "artifacts"));
    if (!artifactDirectory.isDirectory() || artifactDirectory.isSymbolicLink())
      throw new Error("Review preview directory has an unsafe type");
    for (const item of config.cases) {
      const state = (await service.chain(item).read()).state;
      if (!state || state.caseId !== item.id) throw new Error("Registered review case does not match its ledger");
      // A known content issue can remain visible after restart, with acceptance held.
      await service.checkCurrent(item, state, true);
      const latest = state.artifacts.at(-1)!;
      const bytes = await service.artifactBytes(item, latest.ref);
      if (hash(bytes) !== item.verifiedArtifactSha256) throw new Error("Review artifact changed during registration");
      const frozen = service.frozenPath(item);
      try {
        const file = await open(frozen, "wx", 0o600);
        try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      if (hash(await boundedFile(frozen, 100_000)) !== item.verifiedArtifactSha256)
        throw new Error("Stored review artifact hash differs from registered version");
    }
    return service;
  }

  list(): Array<{ id: string; title: string }> {
    return this.config.cases.map(({ id, title }) => ({ id, title }));
  }
  knowledgeWritableRoots(): string[] {
    return [...this.config.writableRoots, ...this.config.cases.map(item => item.artifactRoot)];
  }
  modelWritableRoots():string[]{return [...this.config.writableRoots]}
  /** Trusted local result registration. Recovery uses this server's receipt verifier. */
  async registerPinnedResult(item: RegisteredReviewCase, runId: string, artifactRef: string, bindings?: ReviewRegistrationBindings): Promise<void> {
    await this.checkPinnedResultFiles(item, artifactRef);
    const chain = this.chain(item), current = (await chain.read()).state;
    if (current && (current.caseId !== item.id || current.runId !== runId || current.artifacts.length !== 1 ||
        current.artifacts[0].sha256 !== item.verifiedArtifactSha256 || current.artifacts[0].objectiveId !== runId ||
        resolve(current.artifacts[0].ref) !== resolve(artifactRef))) throw new Error("Pinned result ledger identity differs");
    if (!current) await chain.append({ key: "pinned-result:create", at: new Date().toISOString(), action: {
      type: "create", caseId: item.id, runId, artifact: { ref: artifactRef, sha256: item.verifiedArtifactSha256, objectiveId: runId } } });
    if (!current?.verification) await chain.append({ key: "pinned-result:verify", at: new Date().toISOString(), action: {
      type: "verify", artifactSha256: item.verifiedArtifactSha256, evidenceRef: item.evidencePath, outcome: "passed" } });
    await this.registerCase(item, bindings);
  }
  private async checkPinnedResultFiles(item: RegisteredReviewCase, artifactRef: string): Promise<void> {
    if (![item.ledgerPath, item.artifactRoot, item.evidencePath, artifactRef].every(isAbsolute))
      throw new Error("Pinned result paths must be absolute");
    const root = await realpath(item.artifactRoot), parent = await realpath(dirname(item.ledgerPath));
    const actualArtifact = await realpath(artifactRef), actualEvidence = await realpath(item.evidencePath);
    const ledger = join(parent, basename(item.ledgerPath));
    if (inside(root, this.proofs.root) || this.config.writableRoots.some(path =>
      inside(path, ledger) || inside(path, actualEvidence) || inside(path, actualArtifact)))
      throw new Error("Pinned result state must be outside model writable roots");
    if (!inside(root, actualArtifact) || hash(await boundedFile(artifactRef, 100_000)) !== item.verifiedArtifactSha256 ||
        hash(await boundedFile(item.evidencePath, 2_000_000)) !== item.evidenceSha256)
      throw new Error("Pinned result bytes differ from registration");
    try { await boundedFile(item.ledgerPath, 2_000_000); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  /** Trusted signed-chain catch-up only. It creates no Review events and installs
   * the current check under the same source gate as the visible replacement. */
  async registerPinnedRevision(item: RegisteredReviewCase, runId: string, artifactRef: string,
    artifacts: ReviewArtifact[], bindings: ReviewRegistrationBindings): Promise<void> {
    const pinned = structuredClone({ item, runId, artifactRef, artifacts });
    const fixedBindings = { ...bindings };
    if (!fixedBindings.currentCheck) throw Error("Pinned revision requires its current authority");
    return this.withResultSource(async () => {
      const { item, runId, artifactRef, artifacts } = pinned;
      await this.checkPinnedResultFiles(item, artifactRef);
      const current = (await this.chain(item).read()).state;
      if (!current || artifacts.length < 2 || artifacts.length > 100 || current.caseId !== item.id || current.runId !== runId ||
          artifacts.some(artifact => artifact.objectiveId !== runId) || canonicalTaskBindingHash(current.artifacts) !== canonicalTaskBindingHash(artifacts) ||
          current.artifacts.at(-1)?.ref !== artifactRef || current.artifacts.at(-1)?.sha256 !== item.verifiedArtifactSha256 ||
          current.verification?.outcome !== "passed" || current.verification.artifactSha256 !== item.verifiedArtifactSha256 ||
          current.verification.evidenceRef !== item.evidencePath || current.revisions.length !== artifacts.length - 1 ||
          current.revisions.some((revision, index) => !revision.sameObjective || revision.fromSha256 !== artifacts[index].sha256 ||
            revision.toSha256 !== artifacts[index + 1].sha256)) throw Error("Pinned revision ledger identity differs");
      const existing = this.config.cases.find(entry => entry.id === item.id);
      if (!existing) { await this.registerCase(item, fixedBindings); return; }
      const position = artifacts.findIndex(artifact => artifact.sha256 === existing.verifiedArtifactSha256);
      if (position < 0 || existing.ledgerPath !== await realpath(item.ledgerPath) || existing.artifactRoot !== await realpath(item.artifactRoot) || existing.title !== item.title)
        throw Error("Pinned revision differs from its registered predecessor");
      const checked = await LocalReviewService.open({ ...this.config, cases: [item] });
      this.installBindings(item.id, fixedBindings);
      this.config.cases[this.config.cases.indexOf(existing)] = checked.config.cases[0];
    });
  }
  /** Local server registration only. HTTP cannot register file paths. */
  async registerCase(item: RegisteredReviewCase, bindings?: ReviewRegistrationBindings): Promise<void> {
    const pending = this.registrations.get(item.id);
    if (pending) { await pending; return this.registerCase(item, bindings); }
    const operation = this.registerCaseOnce(item, bindings);
    this.registrations.set(item.id, operation);
    try { await operation; } finally { this.registrations.delete(item.id); }
  }
  private async registerCaseOnce(item: RegisteredReviewCase, bindings?: ReviewRegistrationBindings): Promise<void> {
    const checked = await LocalReviewService.open({ ...this.config, cases: [item] });
    const existing = this.config.cases.find((entry) => entry.id === item.id);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(checked.config.cases[0])) throw new Error("Review case ID was reused");
      this.installBindings(item.id, bindings);
      return;
    }
    if (this.config.cases.some((entry) => entry.ledgerPath.toLowerCase() === checked.config.cases[0].ledgerPath.toLowerCase()))
      throw new Error("Review ledger already registered");
    if (this.config.cases.length >= 100) throw new Error("Review case catalog is full");
    this.installBindings(item.id, bindings);
    this.config.cases.push(checked.config.cases[0]);
  }
  private installBindings(id: string, bindings?: ReviewRegistrationBindings) {
    if (bindings?.currentCheck) this.currentChecks.set(id, bindings.currentCheck);
    if (bindings?.presentation) this.presentations.set(id, bindings.presentation);
  }
  /** Cache hint only: never authenticates files or a human decision. A caller
   * must still verify its signed manifest and read the current Review state. */
  matchesPinnedRegistration(item: RegisteredReviewCase, bindings: ReviewRegistrationBindings): boolean {
    const existing = this.config.cases.find(entry => entry.id === item.id);
    const normalized = (entry: RegisteredReviewCase) => {
      const path = (value: string) => process.platform === "win32" ? resolve(value).toLowerCase() : resolve(value);
      return { ...entry, ledgerPath: path(entry.ledgerPath), artifactRoot: path(entry.artifactRoot), evidencePath: path(entry.evidencePath) };
    };
    return Boolean(existing && !this.registrations.has(item.id) && bindings.currentCheck && this.currentChecks.get(item.id) === bindings.currentCheck &&
      this.presentations.get(item.id) === bindings.presentation &&
      canonicalTaskBindingHash(normalized(existing)) === canonicalTaskBindingHash(normalized(item)));
  }
  async registerWritableRoots(raw: string[]): Promise<void> {
    const roots = await Promise.all(raw.map((root) => realpath(root)));
    if (roots.some((root) => inside(root, this.proofs.root) ||
        this.config.cases.some((item) => inside(root, item.ledgerPath))))
      throw new Error("Review state overlaps a Task writable checkout");
    this.config.writableRoots = [...new Set([...this.config.writableRoots, ...roots])];
  }
  /** Server-local replacement after a same-objective revision and new verification. */
  async registerRevision(previousSha256: string, item: RegisteredReviewCase): Promise<void> {
    return this.withResultSource(()=>this.registerRevisionOnce(previousSha256,item));
  }
  private async registerRevisionOnce(previousSha256: string, item: RegisteredReviewCase): Promise<void> {
    const existing = this.config.cases.find((entry) => entry.id === item.id);
    if (!existing) { await this.registerCase(item); return; }
    if (JSON.stringify(existing) === JSON.stringify(item)) return;
    if (existing.verifiedArtifactSha256 !== previousSha256 || existing.ledgerPath !== item.ledgerPath ||
        existing.artifactRoot !== item.artifactRoot || existing.title !== item.title)
      throw new Error("Review revision does not match the previous registered case");
    const state = (await this.chain(item).read()).state;
    if (!state || state.acceptance || state.revoked || !state.revisions.some((revision) =>
      revision.fromSha256 === previousSha256 && revision.toSha256 === item.verifiedArtifactSha256 && revision.sameObjective))
      throw new Error("Review replacement requires a linked, unaccepted same-objective revision");
    const checked = await LocalReviewService.open({ ...this.config, cases: [item] });
    this.config.cases[this.config.cases.indexOf(existing)] = checked.config.cases[0];
    this.currentChecks.delete(item.id);
  }
  bindCurrentCheck(id: string, check: () => Promise<void>): void {
    this.registered(id);
    this.currentChecks.set(id, check);
  }
  async readState(id: string): Promise<ReviewState> {
    const state = (await this.chain(this.registered(id)).read()).state;
    if (!state) throw new Error("Review case has no state");
    return state;
  }
  /** Local Task journal replay can inspect the next pinned case before registering it. */
  async readCandidateState(item: RegisteredReviewCase): Promise<ReviewState> {
    const state = (await this.chain(item).read()).state;
    if (!state || state.caseId !== item.id) throw new Error("Candidate review state differs from its registered identity");
    return state;
  }
  async receipt(ref: string): Promise<HumanReviewReceipt | null> {
    const id = receiptId(ref);
    return id ? this.proofs.read(id) : null;
  }
  private registered(id: string): RegisteredReviewCase {
    const item = this.config.cases.find((entry) => entry.id === id);
    if (!item) throw new Error("Review case is not registered");
    return item;
  }
  private frozenPath(item: RegisteredReviewCase): string {
    return join(this.proofs.root, "artifacts", `${item.verifiedArtifactSha256}.md`);
  }
  private chain(item: RegisteredReviewCase): FileReviewChain {
    return new FileReviewChain(item.ledgerPath, ({ event, state }) => this.verifyAcceptance(item, event, state));
  }
  private async artifactBytes(item: RegisteredReviewCase, ref: string): Promise<Buffer> {
    if (!isAbsolute(ref)) throw new Error("Review artifact path must be registered locally");
    const actual = await realpath(ref);
    if (!inside(item.artifactRoot, actual)) throw new Error("Review artifact escaped its registered root");
    return boundedFile(actual, 100_000);
  }
  private async checkCurrent(item: RegisteredReviewCase, state: ReviewState, allowQualityIssue = false): Promise<void> {
    const latest = state.artifacts.at(-1)!;
    if (state.caseId !== item.id || latest.sha256 !== item.verifiedArtifactSha256 ||
        state.verification?.artifactSha256 !== latest.sha256 || state.verification.outcome !== "passed" ||
        !isAbsolute(state.verification.evidenceRef) ||
        await realpath(state.verification.evidenceRef) !== item.evidencePath)
      throw new Error("成果の版または検証根拠が登録時から変わっています。再検証が必要です。");
    if (hash(await this.artifactBytes(item, latest.ref)) !== latest.sha256 ||
        hash(await boundedFile(item.evidencePath, 2_000_000)) !== item.evidenceSha256)
      throw new Error("成果または検証根拠の内容が更新されています。再検証が必要です。");
    await this.currentChecks.get(item.id)?.();
    if (!allowQualityIssue && pendingCurrentCorrection(state))
      throw new Error("この版には未修正の訂正指摘があります。指摘と修正版を確認してから受け入れてください。");
  }
  private async verifyAcceptance(item: RegisteredReviewCase, event: ReviewEvent, state: ReviewState): Promise<boolean> {
    return verifyReviewApprovalEvidence(this.proofs, item, event, state);
  }
  private async feedbackView(feedback: ReviewFeedback, item: RegisteredReviewCase, runId: string, event?: ReviewEvent) {
    return readReviewFeedback(this.proofs, feedback, item, runId, event);
  }

  /** Bounded planner input. Receipt references and local note paths stay local. */
  private async feedbackViews(item: RegisteredReviewCase, state: ReviewState, events: ReviewEvent[]) {
    const feedback: ReviewCaseView["feedback"] = [];
    const byId = new Map(events.flatMap(event => event.action.type === "feedback" ? [[event.action.feedback.id, event] as const] : []));
    // Keep older large histories readable without unbounded concurrent IO.
    for (let offset = 0; offset < state.feedback.length; offset += 8)
      feedback.push(...await Promise.all(state.feedback.slice(offset, offset + 8).map(entry => this.feedbackView(entry, item, state.runId, byId.get(entry.id)))));
    return feedback;
  }
  async feedbackSource(id: string) {
    const item = this.registered(id), { state, events } = await this.chain(item).read();
    if (!state) throw Error("Review case has no state");
    const feedback = await this.feedbackViews(item, state, events);
    return { reviewId: id, runId: state.runId, objectiveId: state.artifacts.at(-1)!.objectiveId,
      artifactSha256: item.verifiedArtifactSha256, feedback, feedbackSha256: reviewFeedbackSourceHash(id, state, feedback) };
  }
  /** Trusted host readers share the original protected human authority. This
   * exposes no receipt writer and must not be routed to browser/model tools. */
  revisionAuthority(): Pick<HumanReviewProofStore, "read" | "withTaskAuthority"> {
    return Object.freeze({ read: this.proofs.read.bind(this.proofs), withTaskAuthority: this.proofs.withTaskAuthority.bind(this.proofs) });
  }
  /** Authenticated Task action composition only. The model and ordinary
   * revision reader never receive this human receipt writer. */
  async recordModelRevisionAdoption(candidate: VerifiedRevisionCandidate, payloadRef: string, requestId: string,
    beforeSign: () => Promise<void>): Promise<HumanReviewReceipt> {
    if (!candidate.correction || candidate.candidate.outcome !== "passed" || typeof beforeSign !== "function" ||
      !/^[a-f0-9-]{36}$/.test(requestId) || !/^.{1,4096}#sha256=[a-f0-9]{64}$/.test(payloadRef) || /[\0\r\n]/.test(payloadRef))
      throw Error("Confirmed model revision and human action required");
    const original = this.registered(candidate.original.manifest.review.id);
    if (original.id !== candidate.original.manifest.review.id) throw Error("Revision case differs");
    return this.withResultSource(() => this.proofs.withTaskAuthority(async () => {
      await beforeSign();
      return this.proofs.createCommitted({ id: requestId, action: "revision-adopt", caseId: original.id,
        runId: candidate.request.runId, artifactSha256: candidate.request.source.fromArtifactRef.slice(-64),
        verificationRef: candidate.request.source.fromEvidenceRef, data: { payloadRef } });
    }));
  }
  /** Narrow trusted-host composition. The host reauthenticates this frozen
   * decision and the exact candidate lease before signing, inside the shared
   * source gate. Never route this method directly to browser/model input. */
  async recordRevisionCandidateAbandonment(candidate: VerifiedRevisionCandidate, reason: string,
    beforeSign: (decision: Readonly<RevisionCandidateAbandonmentDecision>) => Promise<void>): Promise<HumanReviewReceipt> {
    const decision = Object.freeze(structuredClone(revisionCandidateAbandonmentDecision(candidate, reason)));
    if (candidate.candidate.outcome !== "passed" || typeof beforeSign !== "function") throw Error("Finished candidate authority required for abandonment");
    return this.withResultSource(() => this.proofs.withTaskAuthority(async () => {
      await beforeSign(decision);
      return this.proofs.createCommitted({ id: revisionCandidateAbandonId(decision.requestId, "human"), action: "revision-abandon",
        caseId: decision.caseId, runId: decision.runId, artifactSha256: decision.artifactSha256, verificationRef: decision.verificationRef,
        data: { validationResultRef: decision.resultReceiptRef, reason: decision.reason } });
    }));
  }
  /** Frozen source reader only. It grants no correction, dispatch or human decision. */
  async artifactPage(id: string, textOffset = 0, expectedSourceSha256?: string) {
    const item = this.registered(id);
    const view = await this.snapshot(id, { includeRelations: false, includeFeedback: false });
    if (view.artifactChanged || view.integrityError && !view.qualityIssue)
      throw Error("Result artifact or its fixed verification requires reconciliation");
    if (hash(Buffer.from(view.content, "utf8")) !== view.artifactSha256)
      throw Error("Frozen result is not an exact UTF-8 text source");
    return taskResultArtifactPage({ reviewId: id, runId: view.runId, objectiveId: view.objectiveId,
      artifactSha256: view.artifactSha256, evidenceSha256: item.evidenceSha256, previousSha256: view.previousSha256,
      content: view.content, verificationSummary: view.verificationSummary, limits: view.limits,
      reviewStatus: view.status, qualityIssue: view.qualityIssue }, textOffset, expectedSourceSha256);
  }
  async feedbackPage(id: string, offset = 0, expectedSha256?: string, textOffset = 0): Promise<TaskFeedbackPage> {
    if (!Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isSafeInteger(textOffset) || textOffset < 0 ||
      (expectedSha256 !== undefined && !/^[a-f0-9]{64}$/.test(expectedSha256)) || ((offset > 0 || textOffset > 0) && !expectedSha256))
      throw Error("Feedback page identity invalid");
    const source = await this.feedbackSource(id);
    if (expectedSha256 && source.feedbackSha256 !== expectedSha256 || offset > source.feedback.length)
      throw Error("Feedback changed; read the first page again");
    const entry = source.feedback[offset], text = entry?.text ?? null;
    if (textOffset > (text?.length ?? 0) || textOffset > 0 && textOffset === (text?.length ?? 0) ||
      text && textOffset > 0 && /[\uD800-\uDBFF]/.test(text[textOffset - 1]) && /[\uDC00-\uDFFF]/.test(text[textOffset]))
      throw Error("Feedback text cursor invalid");
    const page = (end: number): TaskFeedbackPage => ({ reviewId: id, runId: source.runId, objectiveId: source.objectiveId, artifactSha256: source.artifactSha256,
      feedbackSha256: source.feedbackSha256, offset, total: source.feedback.length,
      nextOffset: text !== null && end < text.length ? offset : offset + 1 < source.feedback.length ? offset + 1 : null,
      textOffset, nextTextOffset: text !== null && end < text.length ? end : null,
      feedback: entry ? [{ ...entry, text: text === null ? null : text.slice(textOffset, end) }] : [] });
    const fits = (end: number) => Buffer.byteLength(JSON.stringify(page(end))) <= TASK_FEEDBACK_PAGE_BYTES;
    if (fits(text?.length ?? 0)) return page(text?.length ?? 0);
    // Budget the actual JSON, including escaped controls and every cursor. A
    // saved signed comment or bounded agent note may need more than one page.
    let lo = textOffset, hi = text?.length ?? 0;
    while (lo < hi) { const end = Math.ceil((lo + hi) / 2); if (fits(end)) lo = end; else hi = end - 1; }
    if (text && /[\uD800-\uDBFF]/.test(text[lo - 1]) && /[\uDC00-\uDFFF]/.test(text[lo])) lo--;
    if (lo <= textOffset || !fits(lo)) throw Error("Feedback metadata exceeds page limit");
    return page(lo);
  }

  async snapshot(id: string,options:{includeRelations?:boolean; includeFeedback?:boolean}={}): Promise<ReviewCaseView> {
    const item = this.registered(id);
    const { state, events } = await this.chain(item).read();
    if (!state) throw new Error("Review ledger is empty");
    let integrityError: string | null = null;
    let artifactChanged = false;
    try { await this.checkCurrent(item, state, true); }
    catch { artifactChanged = true; integrityError = "成果の版・内容または検証根拠が更新されています。再検証が必要です。"; }
    if (!integrityError && pendingCurrentCorrection(state))
      integrityError = "この版には未修正の訂正指摘があります。原文と機械検証は保存されています。修正版と再検証を確認してから受け入れてください。";
    const bytes = await boundedFile(this.frozenPath(item), 100_000);
    if (hash(bytes) !== item.verifiedArtifactSha256) throw new Error("Review preview hash is invalid");
    return { id: item.id, title: item.title, runId: state.runId,
      objectiveId: state.artifacts.at(-1)!.objectiveId,
      artifactSha256: item.verifiedArtifactSha256,
      previousSha256: state.artifacts.length > 1 ? state.artifacts.at(-2)!.sha256 : null,
      content: bytes.toString("utf8"), presentation: (this.presentations.get(id)??taskReviewPresentation)(bytes.toString("utf8")), verificationSummary: item.verificationSummary,
      limits: item.limits, integrityError, artifactChanged,
      status: state.revoked ? "revoked" : state.acceptance ? "accepted" : "awaiting_review",
      canAccept: !integrityError && state.acceptance === null && state.revoked === null,
      qualityIssue: pendingCurrentCorrection(state),
      ...(options.includeRelations!==false&&this.integrationDetails.has(id) ? { integration: { ...structuredClone(this.integrationDetails.get(id)!),
        ...(this.integrationBaselines.has(id)?{baselines:await this.integrationBaselines.get(id)!()}:{} ) } } : {}),
      ...(options.includeRelations!==false&&this.knowledgeBridge && !this.integrationDetails.has(id) ? { knowledge: await this.knowledgeBridge.links(id).catch(() => ({
        candidates: [], error: "知識候補を読み取れません。知識画面で状態を確認してください。" })) } : {}),
      feedback: options.includeFeedback === false ? [] : await this.feedbackViews(item, state, events) };
  }

  async accept(id: string, artifactSha256: string, requestId: string): Promise<ReviewCaseView> {
    const failed=await this.withResultSource(async()=>{
      await this.decisionLockOnce(id,()=>this.acceptOnce(id,artifactSha256,requestId));
      return this.notifyResultChange(id);
    });
    return this.resultChangeView(id,failed);
  }
  private async acceptOnce(id: string, artifactSha256: string, requestId: string): Promise<void> {
    const item = this.registered(id);
    const ledger = this.chain(item);
    const state = (await ledger.read()).state;
    if (!state || state.revoked || artifactSha256 !== item.verifiedArtifactSha256)
      throw new Error("受入対象の版が一致しません。画面を更新してください。");
    await this.checkCurrent(item, state);
    const receipt = await this.proofs.create({ id: requestId, action: "accept", caseId: id,
      runId: state.runId, artifactSha256, verificationRef: state.verification!.evidenceRef,
      data: { evidenceSha256: item.evidenceSha256 } });
    await ledger.append({ key: `http-review:${receipt.id}:accept`, at: receipt.at,
      action: { type: "accept", artifactSha256, approvalRef: receiptRef(receipt.id) } });
  }

  async feedback(id: string, input: { artifactSha256: string; requestId: string;
    text: string; kind: ReviewFeedback["kind"]; scope: ReviewFeedback["scope"] }): Promise<ReviewCaseView> {
    const { receiptId, failed } = await this.withResultSource(async () => {
      const receiptId = await this.decisionLockOnce(id, () => this.feedbackOnce(id, input));
      return { receiptId, failed: await this.notifyResultChange(id) };
    });
    const view = await this.resultChangeView(id, failed);
    if (this.knowledgeBridge && !this.integrationDetails.has(id)) {
      try { await this.knowledgeBridge.capture(view, `http-feedback:${receiptId}`); }
      catch { return { ...view, knowledge: { candidates: view.knowledge?.candidates ?? [],
        error: "コメントは保存済みです。知識候補の作成に失敗しました。知識画面から再試行できます。" } }; }
      return this.resultChangeView(id, failed);
    }
    return view;
  }
  private async feedbackOnce(id: string, input: { artifactSha256: string; requestId: string;
    text: string; kind: ReviewFeedback["kind"]; scope: ReviewFeedback["scope"] }): Promise<string> {
    const item = this.registered(id);
    const ledger = this.chain(item);
    const { state, events } = await ledger.read();
    if (!state || input.artifactSha256 !== item.verifiedArtifactSha256 ||
        !input.text.trim() || input.text.length > 6000 ||
        !["praise", "correction", "new_requirement", "unclear"].includes(input.kind) ||
        !["current_task", "future_preference", "unspecified"].includes(input.scope))
      throw new Error("指摘の対象または内容が不正です。");
    const receiptInput = { id: input.requestId, action: "feedback" as const, caseId: id, runId: state.runId,
      artifactSha256: input.artifactSha256, verificationRef: null, data: { text: input.text.trim(), kind: input.kind, scope: input.scope } };
    const pendingReceipt = await this.proofs.read(input.requestId);
    const priorEvent = events.find(event => event.action.type === "feedback" && event.action.feedback.id === `http-feedback:${input.requestId.toLowerCase()}`);
    if (priorEvent && (!pendingReceipt || priorEvent.key !== `http-review:${pendingReceipt.id}:feedback` || priorEvent.at !== pendingReceipt.at))
      throw Error("元のコメントの署名記録を照合できません。原文を作り直さず保存状態を確認してください。");
    if (pendingReceipt && (pendingReceipt.action !== receiptInput.action || pendingReceipt.caseId !== id || pendingReceipt.runId !== state.runId ||
      pendingReceipt.artifactSha256 !== input.artifactSha256 || pendingReceipt.verificationRef !== null ||
      canonicalTaskBindingHash(pendingReceipt.data) !== canonicalTaskBindingHash(receiptInput.data)))
      throw Error("Review request ID reused with different feedback");
    // A receipt persisted before a crash may finish its original append after
    // another comment consumes the last slot. Never create a new receipt first
    // to bypass the bound; only the exact pre-existing signed input can recover.
    const repeated = Boolean(pendingReceipt) || typeof input.requestId === "string" &&
      state.feedback.some(entry => entry.id === `http-feedback:${input.requestId.toLowerCase()}`);
    if (!repeated && state.feedback.length >= MAX_REVIEW_FEEDBACK)
      throw Error("このレビューのコメントは100件に達しています。保存済みの指摘を確認し、続きは新しい作業で扱ってください。");
    if (!repeated && input.kind === "correction" && state.feedback.filter(entry => entry.kind === "correction" &&
      entry.targetSha256 === input.artifactSha256).length >= MAX_ARTIFACT_CORRECTIONS)
      throw Error("この版への訂正指摘は20件に達しています。保存済みの指摘をまとめて修正版を確認してください。");
    const receipt = await this.proofs.create(receiptInput);
    await ledger.append({ key: `http-review:${receipt.id}:feedback`, at: receipt.at,
      action: { type: "feedback", feedback: { id: `http-feedback:${receipt.id}`, source: "user",
        kind: input.kind, scope: input.scope, targetSha256: input.artifactSha256,
        textRef: receiptRef(receipt.id) } } });
    return receipt.id;
  }

  async revoke(id: string, artifactSha256: string, requestId: string, reason: string): Promise<ReviewCaseView> {
    const failed=await this.withResultSource(async()=>{
      await this.decisionLockOnce(id,()=>this.revokeOnce(id,artifactSha256,requestId,reason));
      return this.notifyResultChange(id);
    });
    return this.resultChangeView(id,failed);
  }
  private async revokeOnce(id: string, artifactSha256: string, requestId: string, reason: string): Promise<void> {
    const item = this.registered(id);
    const ledger = this.chain(item);
    const state = (await ledger.read()).state;
    if (!state?.acceptance || state.acceptance.artifactSha256 !== artifactSha256 ||
        !reason.trim() || reason.length > 2000) throw new Error("受入取消には対象の版と理由が必要です。");
    const receipt: HumanReviewReceipt = await this.proofs.create({ id: requestId, action: "revoke",
      caseId: id, runId: state.runId, artifactSha256, verificationRef: null, data: { reason: reason.trim() } });
    await ledger.append({ key: `http-review:${receipt.id}:revoke`, at: receipt.at,
      action: { type: "revoke", reasonRef: receiptRef(receipt.id) } });
  }
}
