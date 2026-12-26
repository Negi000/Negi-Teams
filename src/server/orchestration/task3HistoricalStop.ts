// Read-only compatibility for signed Windows closures. No writer, retry,
// native model outcome or checkout approval is derived from these records.
import { z } from "zod";
import { canonicalTaskBindingHash as hash } from "./taskModelBinding.ts";
import { workflowCheck as check, type Task3NativeProgressPhase } from "./task3Workflow.ts";

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const instant = z.string().refine(s => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s);
const base = { unknownAt: instant, timeLimitMinutes: z.int().positive(), sharedClaimSha256: digest };
const prepared = { ...base, preparedAt: instant, worktreeSha256: digest };
const failed = { status: z.literal("failed"), outputs: z.tuple([]), usage: z.null(),
  claimId: z.string(), requestSha256: digest, claimSha256: digest };
const expired = { ...failed, schema: z.literal("negi-task3-expired-stop/1") };
const historical = z.union([
  z.strictObject({ ...expired, evidence: z.strictObject({ ...base, kind: z.literal("unprepared") }) }),
  z.strictObject({ ...expired, evidence: z.strictObject({ ...prepared, reportedStopAt: instant }) }),
  z.strictObject({ ...expired, progressSha256: digest, evidence: z.strictObject({ ...prepared,
    kind: z.enum(["expired-process", "expired-turn"]), exitEvidenceSha256: digest }) }),
  z.strictObject({ ...failed, schema: z.literal("negi-task3-retained-document/1"), progressSha256: digest,
    exitEvidenceSha256: digest, evidence: z.strictObject({ ...prepared, kind: z.literal("retained-document"),
      fileSha256: digest, deltaSha256: digest }) }),
]);
export type HistoricalStop = z.infer<typeof historical>;

export function verifyHistoricalStop(raw: unknown, context: {
  claimId: string; requestSha256: string; claimSha256: string; claimedAt: string; closedAt: string;
  editor: boolean; progress: readonly { phase: Task3NativeProgressPhase; detail: string; at: string }[];
  exit: { sha256: string; receipt: { activeProcesses: number; rootCode: number; at: string } } | null;
}): HistoricalStop {
  const parsed = historical.safeParse(raw);
  check(parsed.success, "historical stop fields differ");
  const row = parsed.data, { progress, exit } = context;
  const claimed = Date.parse(context.claimedAt), unknown = Date.parse(row.evidence.unknownAt);
  const expires = claimed + row.evidence.timeLimitMinutes * 60_000;
  check(row.claimId === context.claimId && row.requestSha256 === context.requestSha256 &&
    row.claimSha256 === context.claimSha256 && Number.isSafeInteger(expires) &&
    Date.parse(context.closedAt) >= expires && claimed < unknown, "historical stop binding or deadline differs");
  if (!("progressSha256" in row)) {
    check(!progress.length && !exit && unknown < expires, "unexpected native progress for historical stop");
    if ("reportedStopAt" in row.evidence) {
      const reported = Date.parse(row.evidence.reportedStopAt), preparedAt = Date.parse(row.evidence.preparedAt);
      check(claimed < reported && reported < preparedAt && preparedAt <= unknown, "historical stop ordering differs");
    }
    return row;
  }
  const beforeDispatch = row.evidence.kind === "expired-process";
  const phases = ["process-bound", "turn-requesting", "turn-acknowledged"];
  check(context.editor && progress.length === (beforeDispatch ? 1 : 3) && progress.every((p, i) => p.phase === phases[i]) &&
    row.progressSha256 === hash(progress) && exit && exit.receipt.activeProcesses === 0, "historical native stop unconfirmed");
  const ended = Date.parse(exit.receipt.at);
  const times = [claimed, Date.parse(row.evidence.preparedAt), ...progress.map(p => Date.parse(p.at)), ended, unknown];
  check(times.every((at, i) => Number.isFinite(at) && (!i || at >= times[i - 1]!)), "historical native stop ordering differs");
  if (row.schema === "negi-task3-retained-document/1") {
    check(row.exitEvidenceSha256 === exit.sha256 && unknown < expires, "retained document exit differs");
  } else {
    check(row.evidence.exitEvidenceSha256 === exit.sha256 && exit.receipt.rootCode === 143 &&
      Date.parse(progress[beforeDispatch ? 0 : 1]!.at) < expires && ended >= expires, "expired Job exit differs");
  }
  return row;
}
