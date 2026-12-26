import assert from "node:assert/strict";
import { test } from "node:test";
import { StagedTaskAuthorityChangedError } from "../src/server/orchestration/versionedTaskApprovalEvidence.ts";
import { existingVersionedSchedulerParticipants, openVersionedTaskStartup } from "../src/server/orchestration/versionedTaskStartup.ts";
import { startupHoldMessage, settingsHoldMessage, taskStartupHoldReason, TaskSettingsHold } from "../src/server/orchestration/taskStartupHold.ts";

test("startup publishes a closed contract diagnosis without interpreting arbitrary errors", () => {
  const mismatch = new StagedTaskAuthorityChangedError();
  mismatch.message += " C:/private/vault private input";
  assert.equal(taskStartupHoldReason(mismatch), "task-contract-authority-changed");
  for (const other of [null, mismatch.message, new Error(mismatch.message),
    { name: mismatch.name, code: "task-contract-authority-changed", message: mismatch.message }])
    assert.equal(taskStartupHoldReason(other), null);
  assert.equal(JSON.stringify({ startupHoldReason: taskStartupHoldReason(mismatch) }).includes("private"), false);
});

test("normal and maintenance startup distinguish configuration holds before opening storage",async()=>{
  const initial={schema:"negi-project-configuration/1",hash:"private",projects:[{}]};
  for(const [current,reason,copy] of [
    [null,"settings-missing",/登録状況/],
    [{...initial,hash:"changed"},"settings-changed",/起動中/],
    [{...initial,projects:[]},"settings-empty",/作業先/],
    [initial,"settings-legacy",/担当モデル/],
  ] as const){
    for(const open of [openVersionedTaskStartup,existingVersionedSchedulerParticipants]){
      await assert.rejects(open({configuration:{current:async()=>current},bootHash:"private"} as never),error=>{
        assert.ok(error instanceof TaskSettingsHold);
        error.message+=" private input";
        const code=taskStartupHoldReason(error);
        assert.equal(code,reason);
        const text=settingsHoldMessage(code)!;
        assert.match(text,copy);
        assert.doesNotMatch(text,/private/);
        return true;
      });
    }
  }
  assert.equal(taskStartupHoldReason(new Error("V2 startup: settings-legacy")),null);
  assert.equal(settingsHoldMessage(null),null);
  for(const role of ["coordinator-missing","implementer-missing"] as const)
    assert.match(settingsHoldMessage(taskStartupHoldReason(new TaskSettingsHold(role)))!,role==="coordinator-missing"?/統括/:/実装/);
});

test("storage and working tree holds remain distinguishable and omit arbitrary input", () => {
  const combined = startupHoldMessage(null, "task3-authoring-open", true);
  assert.match(combined, /正式な開発依頼の準備/);
  assert.match(combined, /未コミット/);
  const settings = startupHoldMessage("implementer-missing", "versioned-open", false);
  assert.match(settings, /実装の担当モデル/);
  assert.doesNotMatch(settings, /未コミット/);
  assert.doesNotMatch(startupHoldMessage(null, "private path" as never, false), /private/);
});
