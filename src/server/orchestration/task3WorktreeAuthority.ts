// Dedicated /3 local preparation. These capabilities are not V2 worktrees and
// grant no provider launch, scheduler slot, tool permission or native ownership.
import { createHash } from "node:crypto";
import { lstat, mkdir, open, readdir, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Task3ExecutionAuthority, Task3WorktreeSource } from "./task3ExecutionAuthority.ts";
import { task3PreparationRequestId } from "./taskExecutionAssignmentEvidence.ts";
import { withRegistrationHistory } from "./projectConfiguration.ts";
import { withMasterStorageGuard } from "./masterStorageGuard.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "./taskModelBinding.ts";
import { workflowFreeze } from "./task3Workflow.ts";
import { task3GitBaseTree, createTask3GitWorktree, captureTask3GitWorktree, assertTask3GitWorktreePinsUnchanged, task3WorktreeChanges, task3WorktreeDelta,
  createTask3StandaloneGit, captureTask3StandaloneGit, assertTask3StandaloneGitPinsUnchanged,
  type Task3CheckoutKind, type Task3StandaloneGitPins, type Task3GitTreeEntry, type Task3WorktreeDelta } from "./task3WorktreeGit.ts";

const norm = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task3 worktree: " + reason); }
async function exists(path: string) {
  try { await lstat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
async function directory(path: string) {
  const info = await lstat(path, { bigint: true });
  check(info.isDirectory() && !info.isSymbolicLink() && norm(await realpath(path)) === norm(path), "directory alias"); return info;
}
async function bytes(path: string, maximum = 2_000_000) {
  await directory(dirname(path)); const first = await lstat(path, { bigint: true });
  check(first.isFile() && !first.isSymbolicLink() && first.nlink === 1n && first.size <= BigInt(maximum) && norm(await realpath(path)) === norm(path), "unsafe marker");
  const handle = await open(path, "r");
  try {
    const opened = await handle.stat({ bigint: true }), buffer = Buffer.alloc(maximum + 1); let length = 0;
    const same = (a: typeof first, b: typeof first) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs &&
      a.ctimeNs === b.ctimeNs && a.nlink === 1n && b.nlink === 1n;
    check(same(first, opened), "marker replaced");
    while (length < buffer.length) { const part = await handle.read(buffer, length, buffer.length - length, length); if (!part.bytesRead) break; length += part.bytesRead; }
    const closing = await handle.stat({ bigint: true }), current = await lstat(path, { bigint: true });
    check(length <= maximum && BigInt(length) === first.size && same(first, closing) && same(first, current) &&
      current.isFile() && !current.isSymbolicLink(), "marker changed during read"); return Buffer.from(buffer.subarray(0, length));
  } finally { await handle.close(); }
}
async function writeNew(path: string, value: unknown) {
  const content = Buffer.from(json(value)); check(content.length <= 2_000_000, "marker exceeds bound");
  const handle = await open(path, "wx", 0o600);
  try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
  check((await bytes(path)).equals(content), "marker publication unconfirmed");
}
function allowedPath(path: string) {
  return path.length > 0 && !/[\\:\x00-\x1f*?\[\]]/.test(path) && !path.startsWith("/") &&
    path.split("/").every(part => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}
export function assertTask3EditScope(roots: readonly string[], changed: readonly string[]) {
  check(roots.length > 0 && roots.every(allowedPath) &&
    changed.every(path => allowedPath(path) && roots.some(root => path === root || path.startsWith(root + "/"))),
    "changes outside approved scope; preserve and inspect");
}
type Pins = Awaited<ReturnType<typeof captureTask3GitWorktree>>;
interface IntentFields {
  id: string; configSha256: string; assignmentHash: string;
  repository: string; checkout: string; baseSha: string; snapshotSha256: string; preparationHash: string;
  scopeSha256: string; verificationSha256: string; treeSha256: string;
}
type Intent = IntentFields & ({ schema: "negi-task3-worktree-intent/1" } |
  { schema: "negi-task3-worktree-intent/2"; checkoutKind: "self-contained-shallow" });
type Created = { schema: "negi-task3-worktree-created/1"; configSha256: string; intentSha256: string; pins: Pins } |
  { schema: "negi-task3-worktree-created/2"; checkoutKind: "self-contained-shallow"; configSha256: string; intentSha256: string; pins: Task3StandaloneGitPins };
function storedKind(intent: Intent, created: Created): Task3CheckoutKind {
  if (intent.schema === "negi-task3-worktree-intent/1" && created.schema === "negi-task3-worktree-created/1" &&
    !("checkoutKind" in intent) && !("checkoutKind" in created)) return "linked";
  check(intent.schema === "negi-task3-worktree-intent/2" && intent.checkoutKind === "self-contained-shallow" &&
    created.schema === "negi-task3-worktree-created/2" && created.checkoutKind === "self-contained-shallow", "checkout format chain differs");
  return "self-contained-shallow";
}
interface Prepared { source: Task3WorktreeSource; entries: Task3GitTreeEntry[]; intent: Intent; created: Created }
export interface PreparedTask3Worktree { readonly schema: "negi-prepared-task3-worktree/1" }
export interface PreparedTask3WorktreeClaim { readonly schema: "negi-prepared-task3-worktree-claim/1" }
interface CapabilityState { data: Prepared; owner: Task3WorktreeAuthority; id: string; invalid: boolean }
const capabilities = new WeakMap<object, CapabilityState>();
const claimed = new Map<string, PreparedTask3WorktreeClaim>();
const claims = new WeakMap<object, { worktree: PreparedTask3Worktree; key: string; released: boolean }>();
function state(value: PreparedTask3Worktree) {
  const record = value && typeof value === "object" ? capabilities.get(value) : undefined;
  check(record && !record.invalid, "original prepared capability required"); return record;
}
function claimState(value: PreparedTask3WorktreeClaim, worktree?: PreparedTask3Worktree) {
  const record = value && typeof value === "object" ? claims.get(value) : undefined;
  check(record && !record.released && claimed.get(record.key) === value && (!worktree || record.worktree === worktree), "original active claim required"); return record;
}
export function readPreparedTask3Worktree(value: PreparedTask3Worktree) {
  const record = state(value), source = record.data.source;
  return workflowFreeze({ schema: "negi-prepared-task3-worktree-diagnostic/1" as const, diagnosticOnly: true as const,
    executionEnabled: false as const, checkout: source.config.checkout, baseSha: source.config.assignment.baseSha,
    configSha256: source.config.configSha256, allowedPaths: source.source.scope.allowedPaths });
}
/** Process-local ownership only. A future native owner/scheduler must additionally
 * prove cross-process capacity and child termination before provider activation. */
export function claimPreparedTask3Worktree(value: PreparedTask3Worktree): PreparedTask3WorktreeClaim {
  const record = state(value), leaf = record.data.created.pins.directories.find(pin => norm(pin.path) === norm(record.data.source.config.checkout));
  check(leaf && !claimed.has(leaf.identity), "prepared worktree already claimed");
  const claim = Object.freeze({ schema: "negi-prepared-task3-worktree-claim/1" as const });
  claimed.set(leaf.identity, claim); claims.set(claim, { worktree: value, key: leaf.identity, released: false }); return claim;
}
export function releasePreparedTask3WorktreeClaim(value: PreparedTask3WorktreeClaim) {
  const record = claimState(value); record.released = true; claimed.delete(record.key);
}
export async function assertPreparedTask3Worktree(value: PreparedTask3Worktree, claim?: PreparedTask3WorktreeClaim) {
  const record = state(value); if (claim) claimState(claim, value);
  try {
    const refreshed = await record.owner.inspect(record.id);
    check(refreshed && json(refreshed) === json(record.data), "prepared worktree ownership or original source changed");
    if (claim) claimState(claim, value);
  } catch (error) { record.invalid = true; throw Error("Task3 prepared worktree invalidated", { cause: error }); }
}
/** Host-only inspection after an original claim and fresh authentication. The
 * returned immutable data is not an execution capability or native admission. */
export async function readTask3PreparedWorktreeContext(value: PreparedTask3Worktree, claim: PreparedTask3WorktreeClaim) {
  claimState(claim, value); await assertPreparedTask3Worktree(value, claim); return workflowFreeze(state(value).data.source);
}

export async function readTask3PreparedWorktreeDelta(value: PreparedTask3Worktree, claim: PreparedTask3WorktreeClaim) {
  const record = state(value); claimState(claim, value);
  try {
    const captured = await record.owner.inspectDelta(record.id);
    check(captured && json(captured.prepared) === json(record.data), "prepared worktree ownership or original source changed");
    state(value); claimState(claim, value);
    return { source: record.data.source, delta: captured.delta };
  } catch (error) { record.invalid = true; throw Error("Task3 prepared worktree invalidated", { cause: error }); }
}

export class Task3WorktreeAuthority {
  private closed = false;
  private failure: unknown;
  private readonly pending = new Set<Promise<unknown>>();
  constructor(private readonly authority: Task3ExecutionAuthority, private readonly newCheckoutKind: Task3CheckoutKind = "linked") {
    check(newCheckoutKind === "linked" || newCheckoutKind === "self-contained-shallow", "unsupported checkout kind");
  }
  belongsTo(authority: Task3ExecutionAuthority) { return this.authority === authority; }
  private intentPath(id: string) { return join(this.authority.root, "runs", id, "worktree-intent.json"); }
  private createdPath(id: string) { return join(this.authority.root, "runs", id, "worktree-created.json"); }
  private track<T>(run: () => Promise<T>): Promise<T> {
    check(!this.closed, "authority closed"); const promise = run(); this.pending.add(promise);
    void promise.then(() => this.pending.delete(promise), () => this.pending.delete(promise)); return promise;
  }
  private async noPartial() {
    const root = join(this.authority.root, "runs"), names = await readdir(root);
    check(names.length <= 1000, "run catalog exceeds preparation bound");
    for (const id of names) {
      task3PreparationRequestId(id); await directory(join(root, id));
      const intent = await exists(this.intentPath(id)), created = await exists(this.createdPath(id));
      check(!intent && !created || intent && created, "unfinished worktree intent; inspect original result without repeating Git");
      if (intent && created) {
        const original = await bytes(this.intentPath(id)), terminal = JSON.parse((await bytes(this.createdPath(id))).toString("utf8")) as Created;
        const intentData = JSON.parse(original.toString("utf8")) as Intent; storedKind(intentData, terminal);
        check(terminal.intentSha256 === sha(original) && terminal.configSha256 === intentData.configSha256, "worktree marker chain differs");
      }
    }
  }
  private async pool<T>(root: string, create: boolean, operation: (hooksRoot: string) => Promise<T>): Promise<T | null> {
    // A retained intent also fences a missing/deleted pool before any mkdir.
    await this.noPartial();
    const intentPath = join(this.authority.root, "worktree-pool-intent.json"), originPath = join(this.authority.root, "worktree-pool-origin.json"),
      hooksRoot = join(this.authority.root, "worktree-empty-hooks");
    const prior = await exists(root), hasIntent = await exists(intentPath), hasOrigin = await exists(originPath);
    const fresh = !prior && !hasIntent && !hasOrigin;
    if (fresh && !create) return null;
    check(fresh || prior && hasIntent && hasOrigin, "original worktree pool missing or partial");
    if (fresh) {
      check(!await exists(hooksRoot), "unowned hooks directory");
      await writeNew(intentPath, { schema: "negi-task3-worktree-pool-intent/1", root, authority: this.authority.root });
    }
    const intent = Buffer.from(json({ schema: "negi-task3-worktree-pool-intent/1", root, authority: this.authority.root }));
    check((await bytes(intentPath)).equals(intent), "pool intent differs");
    let boxed: { ok: true; value: T } | { ok: false; error: unknown };
    try { boxed = await withMasterStorageGuard(root, async () => {
      try {
        if (fresh) { await mkdir(root); await mkdir(hooksRoot); }
        const identity = await directory(root), hooks = await directory(hooksRoot);
        check((await readdir(hooksRoot)).length === 0, "hooks directory changed");
        const origin = { schema: "negi-task3-worktree-pool-origin/1", root, dev: String(identity.dev), ino: String(identity.ino),
          hooksRoot, hooksDev: String(hooks.dev), hooksIno: String(hooks.ino) };
        if (fresh) await writeNew(originPath, origin); else check((await bytes(originPath)).equals(Buffer.from(json(origin))), "pool identity changed");
        const before = await bytes(originPath); await this.noPartial(); const value = await operation(hooksRoot);
        const closingRoot = await directory(root), closingHooks = await directory(hooksRoot);
        check((await bytes(originPath)).equals(before) && (await readdir(hooksRoot)).length === 0 &&
          closingRoot.dev === identity.dev && closingRoot.ino === identity.ino && closingRoot.mode === identity.mode &&
          closingHooks.dev === hooks.dev && closingHooks.ino === hooks.ino && closingHooks.mode === hooks.mode,
        "pool changed during operation");
        return { ok: true as const, value };
      } catch (error) { return { ok: false as const, error }; }
    }, { createIfMissing: fresh }); }
    catch (error) { this.failure = error; throw error; }
    if (!boxed.ok) throw boxed.error; return boxed.value;
  }
  private intent(id: string, source: Task3WorktreeSource, entries: readonly Task3GitTreeEntry[], kind: Task3CheckoutKind): Intent {
    const config = source.config;
    check(norm(config.checkout) === norm(join(source.worktreeRoot, "task-" + id)) &&
      source.source.scope.allowedPaths.length > 0 && source.source.scope.allowedPaths.every(allowedPath), "checkout or edit scope invalid");
    return { ...(kind === "linked" ? { schema: "negi-task3-worktree-intent/1" as const } :
      { schema: "negi-task3-worktree-intent/2" as const, checkoutKind: "self-contained-shallow" as const }),
      id, configSha256: config.configSha256, assignmentHash: config.assignment.hash,
      repository: source.repository, checkout: config.checkout, baseSha: config.assignment.baseSha, snapshotSha256: source.snapshotSha256,
      preparationHash: source.preparationHash, scopeSha256: hash(source.source.scope.allowedPaths), verificationSha256: hash(source.verification), treeSha256: hash(entries) };
  }
  private async capture(id: string, source: Task3WorktreeSource, entries: Task3GitTreeEntry[], includeDelta = false, onPinned?: (prepared: Prepared) => void):
    Promise<{ prepared: Prepared; delta?: Task3WorktreeDelta[] }> {
    const original = await bytes(this.intentPath(id));
    const createdBytes = await bytes(this.createdPath(id)), created = JSON.parse(createdBytes.toString("utf8")) as Created;
    const kind = storedKind(JSON.parse(original.toString("utf8")) as Intent, created), intent = this.intent(id, source, entries, kind);
    check(original.equals(Buffer.from(json(intent))), "original preparation intent differs");
    check(created.configSha256 === source.config.configSha256 &&
      created.intentSha256 === sha(original), "created marker differs");
    const pins = kind === "linked" ? await captureTask3GitWorktree(source.repository, source.config.checkout, source.config.assignment.baseSha) :
      await captureTask3StandaloneGit(source.repository, source.config.checkout, source.config.assignment.baseSha);
    check(json(created.pins) === json(pins), "worktree physical ownership changed");
    const prepared = { source, entries, intent, created };
    onPinned?.(prepared);
    // A full delta already walks the same tree and authenticates every file.
    // Use its paths for the scope check before closing the ownership proofs.
    const delta = includeDelta ? await task3WorktreeDelta(source.config.checkout, entries, kind) : undefined;
    const changed = delta ? delta.map(file => file.path) : await task3WorktreeChanges(source.config.checkout, entries, kind);
    assertTask3EditScope(source.source.scope.allowedPaths, changed);
    if (kind === "linked") await assertTask3GitWorktreePinsUnchanged(source.repository, source.config.checkout, source.config.assignment.baseSha, pins);
    else await assertTask3StandaloneGitPinsUnchanged(source.repository, source.config.checkout, source.config.assignment.baseSha, pins as Task3StandaloneGitPins);
    check((await bytes(this.intentPath(id))).equals(original) &&
      (await bytes(this.createdPath(id))).equals(createdBytes), "worktree ownership changed during scope scan");
    return { prepared, delta };
  }
  private inspectCapture(id: string, includeDelta: boolean, onPinned?: (prepared: Prepared) => void) {
    task3PreparationRequestId(id);
    const inspect = () => this.authority.withRegisteredWorktreeRead(id, source =>
      this.pool(source.worktreeRoot, false, async () => {
        if (!await exists(this.createdPath(id))) {
          check(!await exists(source.config.checkout), "unowned checkout; preserve and inspect"); return null;
        }
        const entries = await task3GitBaseTree(source.repository, source.config.assignment.baseSha);
        return this.capture(id, source, entries, includeDelta, onPinned);
      }));
    // Reopen signed settings before releasing the planner guard. Neither
    // observation is shared with a later inspection or a mutating preparation.
    return this.track(() => this.authority.withHistoricalPlannerRead(() =>
      withRegistrationHistory(observe => observe(inspect)), true));
  }
  /** Read-only: no mkdir, marker, Git checkout, recovery or provider operation. */
  async inspect(id: string): Promise<Prepared | null> { return (await this.inspectCapture(id, false))?.prepared ?? null; }
  async inspectDelta(id: string) {
    const capture = await this.inspectCapture(id, true);
    if (!capture) return null;
    check(capture.delta, "captured delta unavailable");
    return { prepared: capture.prepared, delta: capture.delta };
  }
  async read(id: string): Promise<PreparedTask3Worktree | null> {
    const data = await this.inspect(id); return data ? this.mint(id, data) : null;
  }
  /** Acquire ownership before reading changes and publish only after the signed closing checks. */
  async readClaimedDelta(id: string) {
    let held: { prepared: PreparedTask3Worktree; claim: PreparedTask3WorktreeClaim } | undefined;
    try {
      const capture = await this.inspectCapture(id, true, data => {
        const prepared = this.mint(id, data);
        held = { prepared, claim: claimPreparedTask3Worktree(prepared) };
      });
      if (!capture) return null;
      check(held && capture.delta && !this.closed && !this.failure, "claimed worktree delta unavailable");
      return { ...held, source: state(held.prepared).data.source, delta: capture.delta };
    } catch (error) {
      if (held) releasePreparedTask3WorktreeClaim(held.claim);
      throw error;
    }
  }
  prepare(id: string): Promise<PreparedTask3Worktree> {
    task3PreparationRequestId(id); check(!this.failure, "prior native preparation outcome unconfirmed");
    return this.track(async () => {
      const data = await this.authority.withRegisteredWorktreeSource(id, source => this.pool(source.worktreeRoot, true, async hooksRoot => {
        const entries = await task3GitBaseTree(source.repository, source.config.assignment.baseSha), intent = this.intent(id, source, entries, this.newCheckoutKind);
        if (await exists(this.createdPath(id))) return (await this.capture(id, source, entries)).prepared;
        check(!await exists(this.intentPath(id)) && !await exists(source.config.checkout), "unowned or unfinished checkout; no Git retry");
        await writeNew(this.intentPath(id), intent);
        // Any subsequent error leaves the durable global noPartial fence.
        const options = { repository: source.repository, checkout: source.config.checkout, baseSha: source.config.assignment.baseSha, entries, hooksRoot };
        let created: Created;
        if (this.newCheckoutKind === "linked") {
          await createTask3GitWorktree(options);
          created = { schema: "negi-task3-worktree-created/1", configSha256: source.config.configSha256,
            intentSha256: sha(Buffer.from(json(intent))), pins: await captureTask3GitWorktree(source.repository, source.config.checkout, source.config.assignment.baseSha) };
        } else {
          await createTask3StandaloneGit(options);
          created = { schema: "negi-task3-worktree-created/2", checkoutKind: "self-contained-shallow", configSha256: source.config.configSha256,
            intentSha256: sha(Buffer.from(json(intent))), pins: await captureTask3StandaloneGit(source.repository, source.config.checkout, source.config.assignment.baseSha) };
        }
        check((await task3WorktreeChanges(source.config.checkout, entries, this.newCheckoutKind)).length === 0, "initial checkout differs from approved raw tree");
        await writeNew(this.createdPath(id), created);
        return (await this.capture(id, source, entries)).prepared;
      }));
      check(data, "prepared worktree missing"); return this.mint(id, data);
    });
  }
  private mint(id: string, data: Prepared): PreparedTask3Worktree {
    check(!this.closed && !this.failure, "worktree authority unavailable after preparation");
    const capability = Object.freeze({ schema: "negi-prepared-task3-worktree/1" as const });
    capabilities.set(capability, { data: workflowFreeze(data), id, owner: this, invalid: false }); return capability;
  }
  async close() {
    this.closed = true; await Promise.allSettled([...this.pending]);
    check(!this.failure, "native worktree storage release unconfirmed");
  }
}
