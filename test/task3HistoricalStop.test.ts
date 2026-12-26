import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalTaskBindingHash as hash } from "../src/server/orchestration/taskModelBinding.ts";
import { verifyHistoricalStop } from "../src/server/orchestration/task3HistoricalStop.ts";

const at = (minute: number) => new Date(minute * 60_000).toISOString();
const binding = { claimId: "test-claim", requestSha256: hash("request"), claimSha256: hash("claim") };
const scope = { ...binding, claimedAt: at(0), closedAt: at(12), editor: true, progress: [], exit: null };
const base = { ...binding, schema: "negi-task3-expired-stop/1", status: "failed", usage: null, outputs: [] };
const times = { unknownAt: at(8), timeLimitMinutes: 10, sharedClaimSha256: hash("slot") };
const prepared = { ...times, preparedAt: at(2), worktreeSha256: hash("tree") };
const progress = [
  { phase: "process-bound", detail: "bound", at: at(3) },
  { phase: "turn-requesting", detail: hash("start"), at: at(4) },
  { phase: "turn-acknowledged", detail: hash("ack"), at: at(5) },
] as const;

test("signed unprepared and reported stops require the exact claim and a passed deadline", () => {
  for (const evidence of [{ ...times, kind: "unprepared" }, { ...prepared, reportedStopAt: at(1) }]) {
    const raw = { ...base, evidence };
    assert.deepEqual(verifyHistoricalStop(raw, scope), raw);
    for (const altered of [{ ...raw, status: "completed" }, { ...raw, outputs: ["not a result"] },
      { ...raw, claimSha256: hash("other") }, { ...raw, evidence: { ...evidence, unknownAt: at(10) } },
      { ...raw, evidence: { ...evidence, extra: true } }]) assert.throws(() => verifyHistoricalStop(altered, scope));
    assert.throws(() => verifyHistoricalStop(raw, { ...scope, closedAt: at(9) }));
    assert.throws(() => verifyHistoricalStop(raw, { ...scope, progress }));
  }
  assert.throws(() => verifyHistoricalStop({ ...base, evidence: { ...prepared, reportedStopAt: at(3) } }, scope));
});

for (const kind of ["expired-process", "expired-turn", "retained-document"]) {
  test(kind + " verifies the original Job exit and progress, never grants a successful result", () => {
    const retained = kind === "retained-document";
    const observed = kind === "expired-process" ? progress.slice(0, 1) : progress;
    const exit = { sha256: hash("exit"), receipt: { activeProcesses: 0, rootCode: retained ? 0 : 143, at: at(retained ? 7 : 10) } };
    const context = { ...scope, exit, progress: observed };
    const raw = { ...base, progressSha256: hash(observed), ...(retained ?
      { schema: "negi-task3-retained-document/1", exitEvidenceSha256: exit.sha256,
        evidence: { ...prepared, kind, fileSha256: hash("file"), deltaSha256: hash("delta") } } :
      { evidence: { ...prepared, kind, unknownAt: at(11), exitEvidenceSha256: exit.sha256 } }) };
    const result = verifyHistoricalStop(raw, context);
    assert.deepEqual(result, raw);
    assert.equal(result.status, "failed");
    assert.deepEqual(result.outputs, []);
    for (const change of [{ exit: null }, { editor: false }, { exit: { ...exit, sha256: hash("other") } },
      { exit: { ...exit, receipt: { ...exit.receipt, activeProcesses: 1 } } },
      { exit: { ...exit, receipt: { ...exit.receipt, at: at(retained ? 9 : 8) } } },
      { progress: observed.slice(1) }]) assert.throws(() => verifyHistoricalStop(raw, { ...context, ...change }));
    assert.throws(() => verifyHistoricalStop({ ...raw, progressSha256: hash("other") }, context));
    if (!retained) assert.throws(() => verifyHistoricalStop(raw, { ...context, exit: { ...exit, receipt: { ...exit.receipt, rootCode: 0 } } }));
  });
}
