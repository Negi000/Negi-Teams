import assert from "node:assert/strict";
import { test } from "node:test";
import { taskProposalReview } from "../src/client/chatModel.ts";

const draftId = "d17cd4e0-52a7-4a10-a3dd-a0eef742fb70";
const versioned = { draftSchema: "negi-task-planner-draft/1", draftId, title: "確認する契約", reviewAvailable: true };

test("versioned proposal opens the V2 confirmation page without following a tool URL", () => {
  for (const url of [undefined, "javascript:alert(1)", "https://untrusted.invalid/", "/task-plans/v2?id=another"]) {
    assert.deepEqual(taskProposalReview({ ...versioned, url }), { href: "/task-plans/v2?id=" + draftId, title: versioned.title });
  }
});

test("versioned and future proposal schemas never fall back to legacy confirmation", () => {
  for (const reviewAvailable of [false, undefined, null, "true", 1]) {
    assert.equal(taskProposalReview({ ...versioned, reviewAvailable }), null);
  }
  for (const draftSchema of ["negi-task-planner-draft/2", "unknown", null, 1]) {
    assert.equal(taskProposalReview({ ...versioned, draftSchema }), null);
  }
});

test("legacy proposal retains its local confirmation route and unavailable state", () => {
  assert.deepEqual(taskProposalReview({ draftId }), { href: "/task-plans?draft=" + draftId, title: "新しいTaskの契約案" });
  assert.deepEqual(taskProposalReview({ draftId, title: "旧契約", reviewAvailable: true }), { href: "/task-plans?draft=" + draftId, title: "旧契約" });
  assert.equal(taskProposalReview({ draftId, reviewAvailable: false }), null);
});

test("malformed result or draft identity cannot form a confirmation link", () => {
  for (const value of [null, false, "text", [], {}, { ...versioned, draftId: null }, { ...versioned, draftId: draftId + "&confirm=true" }, { ...versioned, draftId: "../other" }]) {
    assert.equal(taskProposalReview(value), null);
  }
  assert.equal(taskProposalReview({ ...versioned, title: {} })?.title, "新しいTaskの契約案");
});
