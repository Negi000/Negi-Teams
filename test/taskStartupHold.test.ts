import assert from "node:assert/strict";
import { test } from "node:test";
import { StagedTaskAuthorityChangedError } from "../src/server/orchestration/versionedTaskApprovalEvidence.ts";
import { taskStartupHoldReason } from "../src/server/orchestration/taskStartupHold.ts";

test("startup publishes a closed contract diagnosis without interpreting arbitrary errors", () => {
  const mismatch = new StagedTaskAuthorityChangedError();
  mismatch.message += " C:/private/vault private input";
  assert.equal(taskStartupHoldReason(mismatch), "task-contract-authority-changed");
  for (const other of [null, mismatch.message, new Error(mismatch.message),
    { name: mismatch.name, code: "task-contract-authority-changed", message: mismatch.message }])
    assert.equal(taskStartupHoldReason(other), null);
  assert.equal(JSON.stringify({ startupHoldReason: taskStartupHoldReason(mismatch) }).includes("private"), false);
});
