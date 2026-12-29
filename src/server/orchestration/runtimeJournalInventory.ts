import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { MasterTurnJournal } from "./masterTurnAdmission.ts";
import { FileScheduler, type SchedulerJournal } from "./scheduler.ts";
import { masterStorageChildEnv, masterStorageTicket, withMasterStorageGuard } from "./masterStorageGuard.ts";
import { runtimeStoragePaths } from "./runtimeStoragePaths.ts";
import { observeRuntimeHelper } from "./runtimeHelperObservation.ts";
import { inspectStableRuntime } from "./runtimeStableRead.ts";
import { observeSchedulerRepair } from "./runtimeSchedulerRepair.ts";
import type { SchedulerPrefixInspection } from "../../shared/schedulerPrefixRecovery.ts";

// Both archive readers load this helper as an in-memory Python module.
export const RUNTIME_JOURNAL_INVENTORY_HELPER_SHA256 = "cae22634f47929e59ead51db932ab75c4c5482d1cfac767ed13de13139691acf";

export interface RuntimeHead { seq: number; sha256: string }
export interface RuntimeBaselinePreview { proofSha256: string; schedulerSha256: string; schedulerBytes: number; schedulerPresent: boolean; artifactCount: number }
export interface RuntimeInventoryAudit extends Omit<RuntimeBaselinePreview, "proofSha256"> {
  head: RuntimeHead; state: "clean" | "pending"; missing: string[];
}
const sha = /^[0-9a-f]{64}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const target = /^master-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/(request|dispatch|provider|outcome|not-sent)\.json$/;
const hash = (bytes: string) => createHash("sha256").update(bytes).digest("hex");
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Runtime inventory: " + reason); }
function fields(value: Record<string, unknown>, expected: string[]) {
  check(Object.keys(value).sort().join() === [...expected].sort().join(), "helper result fields");
}

function inventorySummary(row: Record<string, unknown>): Omit<RuntimeBaselinePreview, "proofSha256"> {
  check(typeof row.schedulerSha256 === "string" && sha.test(row.schedulerSha256) && Number.isSafeInteger(row.schedulerBytes) &&
    Number(row.schedulerBytes) >= 0 && Number(row.schedulerBytes) <= 64_000_000 && Number.isSafeInteger(row.artifactCount) &&
    Number(row.artifactCount) >= 0 && Number(row.artifactCount) <= 50_000 && typeof row.schedulerPresent === "boolean", "inventory summary invalid");
  return { schedulerSha256: row.schedulerSha256, schedulerBytes: Number(row.schedulerBytes), schedulerPresent: row.schedulerPresent, artifactCount: Number(row.artifactCount) };
}
function auditResult(row: Record<string, unknown>): RuntimeInventoryAudit {
  const result = inventorySummary(row), head = row.head as RuntimeHead;
  check(head && typeof head === "object" && !Array.isArray(head), "head missing"); fields(head as unknown as Record<string, unknown>, ["seq", "sha256"]);
  check(Number.isSafeInteger(head.seq) && head.seq >= 1 && head.seq <= 100_000 && sha.test(head.sha256) &&
    Array.isArray(row.missing) && row.missing.length <= result.artifactCount + 1 && row.missing.every(path => typeof path === "string" && (path === "scheduler" || target.test(path))) &&
    new Set(row.missing).size === row.missing.length && row.state === (row.missing.length ? "pending" : "clean"), "audit state invalid");
  return { ...result, head: { ...head }, missing: row.missing as string[], state: row.state as "clean" | "pending" };
}
/** Shared strict decoder for standalone and paired read-only observations. */
export function decodeRuntimeInventoryAudit(value: unknown): RuntimeInventoryAudit {
  check(value && typeof value === "object" && !Array.isArray(value), "audit row missing");
  const row = value as Record<string, unknown>;
  fields(row, ["schema", "action", "head", "state", "missing", "schedulerSha256", "schedulerBytes", "schedulerPresent", "artifactCount"]);
  check(row.schema === "negi-runtime-result/1" && row.action === "audit", "helper action mismatch");
  return auditResult(row);
}

/** Trusted server registration only. Explicit baseline uses the existing signing
 * authority; reading never bootstraps/replays. Both journals share one guard and
 * a root-wide index, independently of each Master's stage checkpoint. */
export class RuntimeJournalInventory {
  readonly databasePath: string;
  readonly registrationPath: string;
  private readonly root: string;
  private readonly context: Readonly<{ turnRoot: string; schedulerPath: string }>;
  constructor(options: { root: string; turnRoot: string; schedulerPath: string }) {
    check([options.root, options.turnRoot, options.schedulerPath].every(isAbsolute), "absolute server registration required");
    this.root = resolve(options.root);
    this.context = Object.freeze({ turnRoot: resolve(options.turnRoot), schedulerPath: resolve(options.schedulerPath) });
    const paths = runtimeStoragePaths(this.context.schedulerPath);
    this.databasePath = paths.database; this.registrationPath = paths.registration;
  }
  withStorage<T>(run: () => Promise<T>): Promise<T> {
    return withMasterStorageGuard(this.root, run, { createIfMissing: false });
  }
  /** Keep the initial audit and the following read-only admission under one
   * native guard. Each nested reader still validates its own current evidence.
   * Release must finish before any service opens writable stores. */
  withStartupInspection<T>(inspect: () => Promise<T>): Promise<T> {
    return withMasterStorageGuard(this.root, inspect, { createIfMissing: false, reuseHelper: true });
  }
  private async invoke(action: string, extra: Record<string, unknown> = {}, confirm?: () => Promise<void>): Promise<Record<string, unknown>> {
    const frozen = structuredClone(extra);
    check(!confirm || action === "auditScheduler", "replay confirmation is limited to scheduler reads");
    return this.withStorage(async () => {
      let filename = fileURLToPath(new URL("../../../scripts/negi_runtime_inventory.py", import.meta.url));
      try { await lstat(filename); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        filename = fileURLToPath(new URL("../../../../scripts/negi_runtime_inventory.py", import.meta.url));
      }
      const info = await lstat(filename); check(info.isFile() && !info.isSymbolicLink(), "fixed helper unavailable");
      const input = JSON.stringify({ action, root: this.root, context: this.context, ...frozen, storageTicket: masterStorageTicket(this.root) }) + "\n";
      check(Buffer.byteLength(input) <= 8_000_000, "input too large");
      const child = spawn("python", ["-S", "-B", filename, ...(confirm ? ["--observe-scheduler-audit"] : [])],
        { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...withoutControlPlaneEnv(), PYTHONIOENCODING: "utf-8" } });
      const output = await observeRuntimeHelper(child, input, ["preview","audit","auditScheduler"].includes(action),
        undefined, undefined, confirm);
      const value: unknown = JSON.parse(output);
      check(value && typeof value === "object" && !Array.isArray(value) && JSON.stringify(value) + "\n" === output, "noncanonical helper result");
      const row = value as Record<string, unknown>;
      check(row.schema === "negi-runtime-result/1" && row.action === action, "helper action mismatch");
      return row;
    });
  }
  private summary(row: Record<string, unknown>): Omit<RuntimeBaselinePreview, "proofSha256"> {
    return inventorySummary(row);
  }
  private auditResult(row: Record<string, unknown>): RuntimeInventoryAudit {
    return auditResult(row);
  }
  async previewBaseline(): Promise<RuntimeBaselinePreview> {
    return this.withStorage(async () => {
      const row = await this.invoke("preview"); fields(row, ["schema", "action", "proofSha256", "schedulerSha256", "schedulerBytes", "schedulerPresent", "artifactCount"]);
      check(typeof row.proofSha256 === "string" && sha.test(row.proofSha256), "baseline proof invalid");
      const summary = this.summary(row);
      // A completed initial authority has already fenced default writers. Use
      // the same FileScheduler reducer in a private, read-only registration,
      // bound to the native pre/post preview. Never expose an unindexed writer.
      const reader = new FileScheduler(this.context.schedulerPath, { journal: {
        withStorage: run => this.withStorage(run),
        audit: async snapshot => {
          check(snapshot.path === this.context.schedulerPath && hash(snapshot.bytes) === summary.schedulerSha256 &&
            Buffer.byteLength(snapshot.bytes) === summary.schedulerBytes, "baseline scheduler differs from native preview");
        },
        appendIntent: async () => { throw Error("Baseline inspection cannot append scheduler events"); }
      } });
      await reader.read();
      check(JSON.stringify(await this.invoke("preview")) === JSON.stringify(row), "baseline changed during semantic inspection");
      return { ...summary, proofSha256: row.proofSha256 };
    });
  }
  async adoptBaseline(input: { decisionId: string; expectedProofSha256: string }): Promise<RuntimeInventoryAudit> {
    const frozen = { decisionId: input.decisionId, expectedProofSha256: input.expectedProofSha256 };
    check(uuid.test(frozen.decisionId) && sha.test(frozen.expectedProofSha256), "explicit decision/proof required");
    const row = await this.invoke("adopt", frozen);
    fields(row, ["schema", "action", "head", "state", "missing", "schedulerSha256", "schedulerBytes", "schedulerPresent", "artifactCount", "decisionId", "proofSha256"]);
    check(row.decisionId === frozen.decisionId && row.proofSha256 === frozen.expectedProofSha256, "baseline decision differs");
    return this.auditResult(row);
  }
  async audit(): Promise<RuntimeInventoryAudit> {
    return decodeRuntimeInventoryAudit(await this.invoke("audit"));
  }
  private async clean(): Promise<RuntimeInventoryAudit> {
    const audit = await this.audit(); check(audit.state === "clean", "pending storage; preserve original intent"); return audit;
  }
  private verifyAppend(row: Record<string, unknown>, previous: RuntimeHead, bytes: string) {
    fields(row, ["schema", "action", "head", "dataSha256"]);
    const head = row.head as RuntimeHead;
    check(head && typeof head === "object" && !Array.isArray(head), "append head missing"); fields(head as unknown as Record<string, unknown>, ["seq", "sha256"]);
    check(head.seq === previous.seq + 1 && sha.test(head.sha256) && row.dataSha256 === hash(bytes), "committed intent differs");
  }
  private schedulerPrefix(mode: "inspect" | "repair", validate: (bytes: Buffer) => Promise<void>, expectedPreviewSha256?: string): Promise<SchedulerPrefixInspection> {
    return this.withStorage(async () => {
      let filename = fileURLToPath(new URL("../../../scripts/negi_runtime_scheduler_repair.py", import.meta.url));
      try { await lstat(filename); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        filename = fileURLToPath(new URL("../../../../scripts/negi_runtime_scheduler_repair.py", import.meta.url));
      }
      const info = await lstat(filename); check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1, "fixed repair helper unavailable");
      const request = JSON.stringify({ root: this.root, context: this.context, action: mode === "inspect" ? "inspectScheduler" : "repairScheduler",
        storageTicket: masterStorageTicket(this.root), ...(expectedPreviewSha256 === undefined ? {} : { expectedPreviewSha256 }) }) + "\n";
      check(Buffer.byteLength(request) <= 32_000, "repair input too large");
      const child = spawn("python", ["-S", "-B", filename], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...masterStorageChildEnv(), PYTHONIOENCODING: "utf-8" } });
      let inspection: SchedulerPrefixInspection | undefined;
      const row = await observeSchedulerRepair(child, request, this.context, validate, {
        mode, expectedPreviewSha256, onInspection: view => { inspection = view; } });
      fields(row, ["schema", "action", "head", "state", "missing", "schedulerSha256", "schedulerBytes", "schedulerPresent", "artifactCount"]);
      const audit = this.auditResult(row);
      check(inspection && (mode === "inspect" || audit.state === "clean"), "repair final audit held");
      return inspection;
    });
  }
  schedulerJournal(): SchedulerJournal {
    const audit = async (snapshot: { path: string; bytes: string }, confirm?: () => Promise<void>) => {
      check(snapshot.path === this.context.schedulerPath, "scheduler registration changed");
      const row = await this.invoke("auditScheduler", { schedulerSha256: hash(snapshot.bytes), schedulerBytes: Buffer.byteLength(snapshot.bytes) }, confirm);
      fields(row, ["schema", "action", "head", "state", "missing", "schedulerSha256", "schedulerBytes", "schedulerPresent", "artifactCount"]);
      check(this.auditResult(row).state === "clean", "pending storage; preserve original intent");
    };
    return Object.freeze({ withStorage: <T>(run: () => Promise<T>) => this.withStorage(run),
      audit: snapshot => audit(snapshot),
      ...(process.platform === "win32" ? { auditReplay: audit } : {}),
      ...(process.platform === "win32" ? { stableRead: <T>(snapshot: { path: string; bytes: string },
        run: (audits: Pick<SchedulerJournal, "audit" | "auditReplay">) => Promise<T>) => this.withStorage(async () => {
        const frozen = structuredClone(snapshot);
        let active = true, failure: unknown, opened!: () => void, refused!: (error: unknown) => void;
        const opening = new Promise<void>((accept, reject) => { opened = accept; refused = reject; });
        void opening.catch(() => {});
        const pending = new Set<Promise<void>>();
        const confirm = (observed: { path: string; bytes: string }) => {
          check(active, "protected scheduler read expired");
          if (observed.path !== frozen.path || observed.bytes !== frozen.bytes) {
            failure ??= Error("Runtime inventory: protected scheduler snapshot changed"); throw failure;
          }
        };
        // Prepare the readonly replay while native authentication runs. Each
        // audit still waits for its authenticated opening frame, so inspection
        // cannot consume the prepared state before both have succeeded.
        const reading = Promise.resolve().then(async () => {
          try {
            const result = await run({ audit: async observed => { await opening; confirm(observed); },
              auditReplay: (observed, replay) => {
                confirm(observed);
                const operation = Promise.resolve().then(replay).then(async () => { await opening; confirm(observed); });
                pending.add(operation);
                void operation.then(() => pending.delete(operation), error => {
                  pending.delete(operation);
                  failure ??= error instanceof Error ? error : Error("Runtime inventory: protected replay rejected", { cause: error });
                });
                return operation;
              } });
            while (pending.size) await Promise.allSettled([...pending]);
            if (failure) throw failure;
            return result;
          } finally { while (pending.size) await Promise.allSettled([...pending]); }
        });
        void reading.catch(() => {});
        try {
          return await inspectStableRuntime({ root: this.root, ...this.context }, frozen, async () => { opened(); return reading; });
        } catch (error) { refused(error); throw error; }
        finally { active = false; await Promise.allSettled([reading]); }
      }) } : {}),
      repairPrefix: async (input, validate) => {
        check(input.path === this.context.schedulerPath, "scheduler repair registration changed");
        await this.schedulerPrefix("repair", validate, input.expectedPreviewSha256);
      },
      inspectPrefix: async (input, validate) => {
        check(input.path === this.context.schedulerPath, "scheduler inspection registration changed");
        return this.schedulerPrefix("inspect", validate);
      },
      appendIntent: async input => {
        const frozen = structuredClone(input); check(frozen.path === this.context.schedulerPath, "scheduler registration changed");
        const before = await this.clean();
        const row = await this.invoke("appendScheduler", { expectedHead: before.head, bytes: frozen.bytes,
          previousSha256: hash(frozen.previousBytes), previousBytes: Buffer.byteLength(frozen.previousBytes) });
        this.verifyAppend(row, before.head, frozen.bytes);
      } } satisfies SchedulerJournal);
  }
  turnJournal(): MasterTurnJournal {
    return Object.freeze({ withStorage: <T>(run: () => Promise<T>) => this.withStorage(run), audit: async () => { await this.clean(); },
      appendIntent: async input => {
        const frozen = structuredClone(input), relativePath = frozen.workId + "/" + frozen.relativePath;
        check(target.test(relativePath), "turn target invalid");
        const before = await this.clean(); const row = await this.invoke("appendTurn", { expectedHead: before.head, relativePath, bytes: frozen.bytes });
        this.verifyAppend(row, before.head, frozen.bytes);
      } } satisfies MasterTurnJournal);
  }
}
