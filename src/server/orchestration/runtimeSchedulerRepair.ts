import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import type { RuntimeHead } from "./runtimeJournalInventory.ts";
import type { SchedulerPrefixInspection } from "../../shared/schedulerPrefixRecovery.ts";

const MAX_BYTES = 64_000_000, MAX_HEADER = 32_000;
const sha = /^[0-9a-f]{64}$/;
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Scheduler repair: " + reason); }
function fields(value: Record<string, unknown>, expected: string[]) {
  check(Object.keys(value).sort().join() === [...expected].sort().join(), "protocol fields differ");
}
function line(raw: Buffer): Record<string, unknown> {
  const value: unknown = JSON.parse(raw.toString("utf8"));
  check(value && typeof value === "object" && !Array.isArray(value) &&
    Buffer.from(JSON.stringify(value) + "\n").equals(raw), "noncanonical protocol line");
  return value as Record<string, unknown>;
}
interface Source {
  head: RuntimeHead; schedulerSha256: string; schedulerBytes: number; schedulerPresent: boolean;
  observedBytes: number; observedSha256: string; observedPresent: boolean;
}

/** Framed binary source followed by a bounded result. The helper retains native
 * handles until the current scheduler's semantic proof replay acknowledges this
 * exact source. No kill/retry: await actual close, including failed validation. */
export function observeSchedulerRepair(child: ChildProcessWithoutNullStreams, input: string,
  registration: { turnRoot: string; schedulerPath: string }, validate: (bytes: Buffer) => Promise<void>, options: {
    mode?: "inspect" | "repair"; expectedPreviewSha256?: string;
    onInspection?: (inspection: SchedulerPrefixInspection) => void;
  } = {}): Promise<Record<string, unknown>> {
  const mode = options.mode ?? "repair", expectedPreviewSha256 = options.expectedPreviewSha256, onInspection = options.onInspection;
  check(["inspect", "repair"].includes(mode) && (expectedPreviewSha256 === undefined ||
    mode === "repair" && sha.test(expectedPreviewSha256)), "inspection options invalid");
  return new Promise((accept, reject) => {
    let failure: Error | null = null, stderr = "", total = 0;
    let header: Source | null = null, buffer = Buffer.alloc(0), validated: Promise<void> | null = null;
    const bodyChunks: Buffer[] = []; let bodyBytes = 0;
    let result: Record<string, unknown> | null = null, phase: "header" | "body" | "result" | "done" = "header";
    const abort = (error: unknown) => { failure ??= error instanceof Error ? error : Error(String(error)); child.stdin.end(); };
    child.stderr.setEncoding("utf8"); child.stderr.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(0, 300); });
    child.on("error", abort); child.stdin.on("error", abort);
    child.stdout.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BYTES + 2 * MAX_HEADER) { abort(Error("Scheduler repair: source exceeds capacity")); return; }
      if (failure) return;
      try {
        buffer = Buffer.concat([buffer, chunk]);
        if (phase === "header") {
          const end = buffer.indexOf(10);
          check(end < MAX_HEADER && (end >= 0 || buffer.length < MAX_HEADER), "source header capacity");
          if (end < 0) return;
          const sourceLine = buffer.subarray(0, end + 1), row = line(sourceLine); buffer = buffer.subarray(end + 1);
          fields(row, ["schema", "phase", "context", "head", "schedulerSha256", "schedulerBytes", "schedulerPresent",
            "observedBytes", "observedSha256", "observedPresent", "parentIdentity", "fileIdentity",
            ...(Object.hasOwn(row, "authorityIdentity") ? ["authorityIdentity"] : [])]);
          check(row.schema === "negi-runtime-scheduler-repair/1" && row.phase === "source" &&
            JSON.stringify(row.context) === JSON.stringify(registration), "source registration changed");
          const head = row.head as RuntimeHead;
          check(head && typeof head === "object" && !Array.isArray(head), "source head missing");
          fields(head as unknown as Record<string, unknown>, ["seq", "sha256"]);
          const identity = (value: unknown) => Array.isArray(value) && value.length === 3 && value.every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff);
          check(Number.isSafeInteger(head.seq) && head.seq >= 1 && head.seq <= 100_000 && sha.test(head.sha256) &&
            typeof row.schedulerSha256 === "string" && sha.test(row.schedulerSha256) &&
            Number.isSafeInteger(row.schedulerBytes) && Number(row.schedulerBytes) >= 0 && Number(row.schedulerBytes) <= MAX_BYTES &&
            typeof row.schedulerPresent === "boolean" && Number.isSafeInteger(row.observedBytes) && Number(row.observedBytes) >= 0 &&
            Number(row.observedBytes) <= Number(row.schedulerBytes) && typeof row.observedSha256 === "string" && sha.test(row.observedSha256) &&
            typeof row.observedPresent === "boolean" && identity(row.parentIdentity) &&
            (row.observedPresent ? identity(row.fileIdentity) : row.fileIdentity === null && row.observedBytes === 0), "source identity/size invalid");
          const authority = row.authorityIdentity as Record<string, unknown> | undefined;
          if (Object.hasOwn(row, "authorityIdentity")) {
            check(authority && typeof authority === "object" && !Array.isArray(authority), "source authority identity invalid");
            fields(authority, ["database", "key", "registration", "markers", "authoritySha256"]);
            check([authority.database, authority.key, authority.registration].every(identity) && Array.isArray(authority.markers) &&
              authority.markers.length === 2 && authority.markers.every(value => value === null || identity(value)) &&
              typeof authority.authoritySha256 === "string" && sha.test(authority.authoritySha256), "source authority pin invalid");
          }
          check(mode === "repair" && expectedPreviewSha256 === undefined || Boolean(authority), "inspection authority pins unavailable");
          const previewSha256 = hash(sourceLine);
          check(expectedPreviewSha256 === undefined || expectedPreviewSha256 === previewSha256, "scheduler observation changed; inspect again");
          onInspection?.({ schema: "negi-scheduler-prefix-inspection/1", previewSha256, head: { ...head },
            expectedBytes: Number(row.schedulerBytes), observedBytes: Number(row.observedBytes),
            missingBytes: Number(row.schedulerBytes) - Number(row.observedBytes),
            status: row.observedBytes === row.schedulerBytes && row.observedPresent === row.schedulerPresent ? "saved" : "repairable",
            modelTurnStarted: false, checksRerun: false });
          header = row as unknown as Source; phase = "body";
        }
        if (phase === "body" && header) {
          const take = Math.min(buffer.length, header.schedulerBytes - bodyBytes);
          if (take) { bodyChunks.push(buffer.subarray(0, take)); bodyBytes += take; buffer = buffer.subarray(take); }
          if (bodyBytes < header.schedulerBytes) return;
          const raw = Buffer.concat(bodyChunks, bodyBytes); bodyChunks.length = 0;
          check(hash(raw) === header.schedulerSha256 && hash(raw.subarray(0, header.observedBytes)) === header.observedSha256, "source digest differs");
          phase = "result";
          validated = (async () => {
            await validate(raw);
            check(hash(raw) === header!.schedulerSha256, "expected bytes changed during validation");
            check(!failure && child.exitCode === null && child.signalCode === null, "helper exited before semantic acknowledgement");
            child.stdin.end(JSON.stringify({ schema: "negi-runtime-scheduler-repair/1", phase: mode === "inspect" ? "inspected" : "validated",
              head: header!.head, schedulerSha256: header!.schedulerSha256, schedulerBytes: header!.schedulerBytes }) + "\n");
          })().catch(abort);
        }
        if (phase === "result") {
          check(buffer.length <= MAX_HEADER, "result capacity");
          const end = buffer.indexOf(10);
          if (end < 0) return;
          check(end === buffer.length - 1, "extra result bytes");
          result = line(buffer); buffer = Buffer.alloc(0); phase = "done";
          const expectedMissing = mode === "inspect" && header!.observedBytes < header!.schedulerBytes ? ["scheduler"] : [];
          check(result.schema === "negi-runtime-result/1" && result.action === (mode === "inspect" ? "inspectScheduler" : "repairScheduler") &&
            JSON.stringify(result.head) === JSON.stringify(header!.head) && result.schedulerSha256 === header!.schedulerSha256 &&
            result.schedulerBytes === header!.schedulerBytes && result.schedulerPresent === header!.schedulerPresent &&
            result.state === (expectedMissing.length ? "pending" : "clean") &&
            JSON.stringify(result.missing) === JSON.stringify(expectedMissing), "result differs from original source");
        } else if (phase === "done") check(buffer.length === 0, "extra protocol output");
      } catch (error) { abort(error); }
    });
    child.on("close", code => { void (async () => {
      await validated;
      if (failure) reject(failure);
      else if (code !== 0 || phase !== "done" || !result) reject(Error("Scheduler repair held: " + (stderr.trim() || "incomplete native result")));
      else accept(result);
    })(); });
    child.stdin.write(input);
  });
}
