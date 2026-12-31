import { createHash } from "node:crypto";
import type { SchedulerSnapshot } from "./scheduler.ts";
import { isTask3ScheduledWork, type Task3ScheduledWork } from "./task3SchedulerWork.ts";
import type { Participants } from "../participants/store.ts";
import type { HumanReviewProofStore } from "./humanReviewProof.ts";

type Log = { bytes: string; parentIdentity: string | null; stamp: {dev:number;ino:number} | null };
type Store = Pick<Participants,"readStartupCheckpoint"|"saveStartupCheckpoint">;
type Signer = Pick<HumanReviewProofStore,"startupCheckpointTag">;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

// The signed observation contains no state or commands. Reconstruct from the
// exact original events, then compare with the prior full reducer's result.
export type VerifiedPrefix = {
  length: number;
  accepts(work: Task3ScheduledWork): boolean;
  confirm(state: SchedulerSnapshot | null): void;
};
function prefix(length: number, stateHash: string, accepts: VerifiedPrefix["accepts"]): VerifiedPrefix {
  return { length, accepts, confirm(state) {
    if (!state || hash(JSON.stringify(state)) !== stateHash)
      throw Error("Scheduler restored state differs from the verified checkpoint");
  }};
}

export class StartupCheckpoint {
  private readonly expected = new Map<string, readonly string[]>();
  private readonly reused = new Set<string>();
  private pending?: string;
  private restored = 0;
  get restoredSteps() { return this.restored; }
  constructor(private readonly store: Store, private readonly signer: Signer,
    private readonly context: string, private readonly path: string) {}

  workflow(requestId: string, steps: readonly string[]) {
    this.expected.set(requestId, steps);
  }

  private identity(log: Log) {
    return hash(JSON.stringify([this.context,this.path,log.parentIdentity,log.stamp?.dev,log.stamp?.ino]));
  }

  async restore(path: string, log: Log) {
    if (path !== this.path || !log.stamp || !log.parentIdentity) return;
    try {
      const raw = this.store.readStartupCheckpoint();
      if (!raw) return;
      const { body, tag } = JSON.parse(raw);
      if (typeof body !== "string" || tag !== await this.signer.startupCheckpointTag(body)) return;
      const { identity, length, digest, unfinished, stateHash } = JSON.parse(body);
      if (identity !== this.identity(log) || !Number.isSafeInteger(length) || length <= 0 ||
          log.bytes[length-1] !== "\n" || hash(log.bytes.slice(0,length)) !== digest ||
          typeof stateHash !== "string" || !/^[a-f0-9]{64}$/.test(stateHash) || !Array.isArray(unfinished)) return;
      const changed = new Set<string>(unfinished);
      const touched = new Set<string>();
      // Recheck the whole request when a later step was added.
      for (const line of log.bytes.slice(length).split("\n")) {
        if (!line) continue;
        const { action } = JSON.parse(line);
        if (action.type === "submit" && isTask3ScheduledWork(action.work)) changed.add(action.work.requestId);
        if (action.workId) touched.add(action.workId);
      }
      return prefix(length,stateHash,work => {
        if (changed.has(work.requestId) || touched.has(work.id)) return false;
        this.restored++;
        this.reused.add(work.requestId);
        return true;
      });
    } catch { return; } // Cache loss never grants a shortcut.
  }

  stage(path: string, log: Log, state: SchedulerSnapshot) {
    if (path !== this.path || !log.stamp || !log.parentIdentity || !log.bytes) return;
    // A failed settlement is final for this slot, never a grant to run.
    // Still require the complete registered workflow, including after failure.
    const settled = new Map<string,Set<string>>();
    const unfinished = new Set<string>();
    for (const {work,status,actualCostUsd} of state.entries) if (isTask3ScheduledWork(work)) {
      if ((status !== "verified" && status !== "failed") || actualCostUsd !== null) unfinished.add(work.requestId);
      else if (!this.reused.has(work.requestId)) {
        const steps = settled.get(work.requestId) ?? new Set<string>();
        steps.add(work.stepId);
        settled.set(work.requestId,steps);
      }
    }
    for (const [id,steps] of settled) {
      const expected = this.expected.get(id);
      if (!expected?.length || expected.length !== steps.size || !expected.every(step => steps.has(step)))
        unfinished.add(id);
    }
    const stateHash = hash(JSON.stringify(state));
    this.pending = JSON.stringify({ identity:this.identity(log), length:log.bytes.length,
      digest:hash(log.bytes), stateHash, unfinished:[...unfinished] });
    return prefix(log.bytes.length,stateHash,work=>!unfinished.has(work.requestId));
  }

  async publish() {
    const body = this.pending;
    if (!body || body.length > 512_000) return;
    try {
      const tag = await this.signer.startupCheckpointTag(body);
      const value = JSON.stringify({body,tag});
      if (this.store.readStartupCheckpoint() !== value) this.store.saveStartupCheckpoint(value);
    } catch { /* Optional acceleration only. Keep the previous proven prefix. */ }
  }
}
