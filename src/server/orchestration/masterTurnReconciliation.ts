// Inspect a retained Master turn through registered server authority. No repair,
// settlement, resume, thread creation or model turn is exposed by this service.
import { createHash } from "node:crypto";
import { isAbsolute, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { MasterTurnInspectionView } from "../../shared/masterTurnReconciliation.ts";
import { readMasterTurnArtifact as artifact, verifyMasterTurnDirectory as directory } from "./masterTurnRecords.ts";
import type { FileScheduler } from "./scheduler.ts";

const hash = (bytes: string) => createHash("sha256").update(bytes).digest("hex");
const workPattern = /^master-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const label = (value: unknown): value is string => typeof value === "string" && value.length > 0 &&
  value.length <= 200 && !/[\r\n\0]/.test(value);
function check(value: unknown, reason: string): asserts value {
  if (!value) throw Error("Master turn inspection: " + reason);
}
export interface MasterProviderInspection {
  threadId: string; turnId: string; cwd: string; model: string; providerId: "openai";
  accountRef: string;
  found: boolean; completeSearch: boolean;
  status: "completed" | "failed" | "interrupted" | "inProgress" | null;
  processSafety: { complete: boolean; itemCount: number; itemTypes: string[]; sha256: string; noExecutableItems: boolean };
}
export interface MasterTurnInspectionRegistration {
  masterId: string; turnRoot: string; cwd: string; scheduler: FileScheduler;
  withStorage<T>(run: () => Promise<T>): Promise<T>;
  /** Read-only current signed configuration check; no settings admission/writer. */
  assertCurrent(): Promise<void>;
  configuredAccount(model: string, effort: string): Promise<string | null>;
  inspectProvider(input: { threadId: string; turnId: string; cwd: string; model: string;
    accountRef: string }): Promise<MasterProviderInspection>;
}
export class MasterTurnReconciler {
  private readonly source: Readonly<MasterTurnInspectionRegistration>;
  private readonly schedulerPath: string;
  constructor(raw: MasterTurnInspectionRegistration) {
    check(/^[A-Za-z0-9_-]{1,100}$/.test(raw.masterId) && isAbsolute(raw.turnRoot) && isAbsolute(raw.cwd), "registration invalid");
    check([raw.withStorage, raw.assertCurrent, raw.configuredAccount, raw.inspectProvider].every(fn => typeof fn === "function"), "participants invalid");
    this.source = Object.freeze({ ...raw, turnRoot: resolve(raw.turnRoot), cwd: resolve(raw.cwd),
      withStorage: raw.withStorage.bind(raw), assertCurrent: raw.assertCurrent.bind(raw),
      configuredAccount: raw.configuredAccount.bind(raw), inspectProvider: raw.inspectProvider.bind(raw) });
    this.schedulerPath = resolve(raw.scheduler.path);
  }
  async pending(): Promise<Array<{ workId: string; model: string; effort: string }>> {
    const ids = await this.source.withStorage(async () => {
      await this.source.assertCurrent();
      check(resolve(this.source.scheduler.path) === this.schedulerPath, "scheduler retargeted");
      const entries = (await this.source.scheduler.read()).state?.entries ?? [];
      const ids = entries.filter(entry => entry.status === "needs_reconciliation" &&
        entry.work.masterOwner?.masterId === this.source.masterId && entry.work.checkout === this.source.cwd).map(entry => entry.work.id);
      check(ids.length <= 100, "pending inspection list exceeds bound");
      await this.source.assertCurrent(); return ids;
    });
    const result = [];
    for (const workId of ids) {
      check(workPattern.test(workId), "pending work identity invalid");
      const captured = await this.capture(workId);
      result.push({ workId, model: captured.model, effort: captured.effort });
    }
    return result;
  }
  private async capture(workId: string) {
    const s = this.source;
    return s.withStorage(async () => {
      check(resolve(s.scheduler.path) === this.schedulerPath, "scheduler retargeted");
      await s.assertCurrent();
      const rootIdentity = await directory(s.turnRoot), out = join(s.turnRoot, workId), turnIdentity = await directory(out);
      const cwdIdentity = await directory(s.cwd);
      const schedule = await s.scheduler.read(), entry = schedule.state?.entries.find(e => e.work.id === workId);
      check(entry && entry.status === "needs_reconciliation" && entry.work.masterOwner?.masterId === s.masterId &&
        entry.work.checkout === s.cwd && entry.work.checkoutMode === "read" && entry.work.role === "astra" &&
        entry.claimKey === `${workId}:dispatch`, "held Master owner required");
      const request = await artifact(join(out, "request.json"), 1_000_000), dispatch = await artifact(join(out, "dispatch.json"), 8000),
        provider = await artifact(join(out, "provider.json"), 8000);
      check(request && dispatch && provider, "partial dispatch requires separate recovery");
      const r = request.value, d = dispatch.value, p = provider.value;
      check(Object.keys(r).sort().join() === "at,cwd,effort,inputSha256,masterId,model,schemaVersion,text,threadId,workId" &&
        r.schemaVersion === "negi-master-turn/1" && r.workId === workId && r.masterId === s.masterId && r.cwd === s.cwd &&
        label(r.model) && label(r.effort) && label(r.threadId) && typeof r.text === "string" && r.text.length <= 200_000 &&
        r.inputSha256 === hash(r.text) && typeof r.at === "string" && Number.isFinite(Date.parse(r.at)) &&
        hash(request.bytes) === entry.work.masterOwner.requestSha256, "request owner/hash mismatch");
      check(Object.keys(d).sort().join() === "at,threadId,workId" && d.workId === workId && d.threadId === r.threadId &&
        typeof d.at === "string" && Number.isFinite(Date.parse(d.at)), "dispatch mismatch");
      check(Object.keys(p).sort().join() === "threadId,turnId,workId" && p.workId === workId && p.threadId === r.threadId && label(p.turnId), "provider mismatch");
      check(await artifact(join(out, "outcome.json"), 2_000_000) === null &&
        await artifact(join(out, "not-sent.json"), 8000) === null, "existing terminal requires separate recovery");
      const accountRef = await s.configuredAccount(r.model, r.effort);
      check(accountRef === null || /^account-[0-9a-f]{64}$/.test(accountRef), "configured account invalid");
      for (const [name, original, bound] of [["request.json", request, 1_000_000], ["dispatch.json", dispatch, 8000],
        ["provider.json", provider, 8000]] as const)
        check((await artifact(join(out, name), bound))?.bytes === original.bytes, "source changed during capture");
      check(isDeepStrictEqual(entry, (await s.scheduler.read()).state?.entries.find(e => e.work.id === workId)) &&
        rootIdentity === await directory(s.turnRoot) && turnIdentity === await directory(out) && cwdIdentity === await directory(s.cwd), "authority changed during capture");
      await s.assertCurrent();
      check(resolve(s.scheduler.path) === this.schedulerPath, "scheduler retargeted");
      return { entry, rootIdentity, turnIdentity, cwdIdentity, requestBytes: request.bytes, dispatchBytes: dispatch.bytes,
        providerBytes: provider.bytes, accountRef, threadId: r.threadId, turnId: p.turnId, model: r.model, effort: r.effort };
    });
  }
  async inspect(workId: string): Promise<MasterTurnInspectionView> {
    check(typeof workId === "string" && workPattern.test(workId), "work identity invalid");
    const before = await this.capture(workId), s = this.source;
    let provider: MasterProviderInspection | null = null;
    if (before.accountRef !== null) {
      try {
        const observed = structuredClone(await s.inspectProvider({ threadId: before.threadId, turnId: before.turnId,
          cwd: s.cwd, model: before.model, accountRef: before.accountRef }));
        const safety = observed.processSafety;
        check(observed.threadId === before.threadId && observed.turnId === before.turnId && observed.cwd === s.cwd &&
          observed.model === before.model && observed.providerId === "openai" && observed.accountRef === before.accountRef &&
          typeof observed.found === "boolean" && typeof observed.completeSearch === "boolean" &&
          [null, "completed", "failed", "interrupted", "inProgress"].includes(observed.status), "provider identity invalid");
        check(safety && typeof safety.complete === "boolean" && typeof safety.noExecutableItems === "boolean" &&
          Number.isSafeInteger(safety.itemCount) && safety.itemCount >= 0 && safety.itemCount <= 2000 &&
          Array.isArray(safety.itemTypes) && safety.itemTypes.length <= 100 && safety.itemTypes.every(label) &&
          new Set(safety.itemTypes).size === safety.itemTypes.length && /^[0-9a-f]{64}$/.test(safety.sha256), "item inventory invalid");
        // A passive classification is a strict whitelist, not a tool's claimed status.
        check(!safety.noExecutableItems || safety.complete && safety.itemTypes.every(type =>
          ["agentMessage", "userMessage", "reasoning", "plan", "contextCompaction"].includes(type)), "unsafe passive classification");
        provider = observed;
      } catch { /* Provider errors may contain credentials; retain only a fixed reason. */ }
    }
    // Provider I/O takes place outside the storage scope. A fresh closing capture
    // prevents an old read from being attributed to a changed owner or configuration.
    const after = await this.capture(workId);
    check(isDeepStrictEqual(before, after), "local evidence changed during provider inspection");
    const held: MasterTurnInspectionView["heldReasons"] = ["original-dispatch-account-unverified", "original-process-tree-unverified"];
    if (before.accountRef === null) held.push("configured-account-unavailable");
    else if (!provider) held.push("provider-inspection-unavailable");
    if (provider && (!provider.found || !provider.completeSearch || !["completed", "failed", "interrupted"].includes(provider.status ?? ""))) held.push("provider-not-terminal");
    if (provider && !provider.processSafety.complete) held.push("item-inventory-incomplete");
    return { schema: "negi-master-turn-inspection/1", workId, threadId: before.threadId, turnId: before.turnId,
      model: before.model, effort: before.effort, requestSha256: hash(before.requestBytes), dispatchSha256: hash(before.dispatchBytes),
      providerSha256: hash(before.providerBytes), localEvidenceSha256: hash(JSON.stringify(before)),
      providerStatus: provider?.status ?? null, configuredAccountMatched: provider !== null, originalDispatchAccountVerified: false,
      itemInventory: provider ? { complete: provider.processSafety.complete, itemCount: provider.processSafety.itemCount,
        itemTypes: [...provider.processSafety.itemTypes], sha256: provider.processSafety.sha256,
        noExecutableItems: provider.processSafety.noExecutableItems } : null, heldReasons: held, observedAt: new Date().toISOString(),
      canClose: false, schedulerSettled: false, executionStarted: false, automaticResend: false };
  }
}
