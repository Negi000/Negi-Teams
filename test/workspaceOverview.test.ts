import assert from "node:assert/strict";
import { test } from "node:test";
import { taskInProgress, taskNeedsAttention, taskOverviewStatusLabel, type TaskOverview } from "../src/shared/workspace.ts";

const task: TaskOverview = { id: "task", title: "保存待ち", project: "project", status: "needs_reconciliation",
  live: false, canStart: false, reviewId: null, approvalCount: 0, resultRevisionCount: 0, error: "一時的な照合エラー" };

test("pending publication remains in progress until a fresh terminal projection", () => {
  const pending = { ...task, completionPending: true };
  assert.equal(taskInProgress(pending), true);
  assert.equal(taskNeedsAttention(pending), false);
  assert.equal(taskOverviewStatusLabel(pending), "結果を保存しています");
  const done = { ...pending, completionPending: false, status: "ready_for_review", error: null };
  assert.equal(taskInProgress(done), false); assert.equal(taskNeedsAttention(done), false);
  assert.equal(taskOverviewStatusLabel(done), "レビュー待ち");
});

test("post-publication replay failure still needs attention", () => {
  const held = { ...task, completionPending: false };
  assert.equal(taskInProgress(held), false); assert.equal(taskNeedsAttention(held), true);
  assert.equal(taskOverviewStatusLabel(held), "照合が必要");
});

test("legacy projections preserve live, approval and unknown-state behavior", () => {
  assert.equal(taskInProgress({ ...task, live: true }), true);
  assert.equal(taskNeedsAttention({ ...task, status: "working", approvalCount: 1 }), true);
  assert.equal(taskNeedsAttention({ ...task, status: "unknown" }), true);
});
