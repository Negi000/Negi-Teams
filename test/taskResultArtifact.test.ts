import assert from "node:assert/strict";
import { test } from "node:test";
import { taskResultArtifactPage, TASK_RESULT_ARTIFACT_PAGE_BYTES, type TaskResultArtifactSource } from "../src/server/orchestration/taskResultArtifact.ts";

const source = (content = "# Result\n固定成果🙂\n"): TaskResultArtifactSource => ({ reviewId: "review", runId: "run", objectiveId: "objective",
  artifactSha256: "a".repeat(64), evidenceSha256: "b".repeat(64), previousSha256: null, content,
  verificationSummary: "Fixed checks passed", limits: "Human acceptance pending", reviewStatus: "awaiting_review", qualityIssue: false });

test("result artifact pages reconstruct escaped controls, Japanese and supplementary characters exactly", () => {
  const value = source(('🙂説明\\\"\n\t\u0001').repeat(7000));
  let offset = 0, pin: string | undefined, content = "", pages = 0;
  do {
    const page = taskResultArtifactPage(value, offset, pin);
    assert.ok(Buffer.byteLength(JSON.stringify(page)) <= TASK_RESULT_ARTIFACT_PAGE_BYTES);
    assert.equal(page.textOffset, offset); assert.equal(page.totalTextLength, value.content.length);
    if (pin) assert.equal(page.sourceSha256, pin);
    pin = page.sourceSha256; content += page.content; pages++;
    if (page.nextTextOffset === null) break;
    assert.ok(page.nextTextOffset > offset); offset = page.nextTextOffset;
  } while (pages < 100);
  assert.ok(pages > 1); assert.equal(content, value.content);
});

test("artifact cursors reject missing pins, stale artifacts and changed fixed verification", () => {
  const value = source(), first = taskResultArtifactPage(value);
  assert.throws(() => taskResultArtifactPage(value, 1), /cursor invalid/);
  assert.throws(() => taskResultArtifactPage({ ...value, artifactSha256: "c".repeat(64) }, 1, first.sourceSha256), /changed/);
  assert.throws(() => taskResultArtifactPage({ ...value, evidenceSha256: "c".repeat(64) }, 1, first.sourceSha256), /changed/);
  assert.throws(() => taskResultArtifactPage({ ...value, objectiveId: "other" }, 1, first.sourceSha256), /changed/);
});

test("artifact cursors preserve immutable source identity across mutable review decisions", () => {
  const value = source(), first = taskResultArtifactPage(value);
  const accepted = taskResultArtifactPage({ ...value, reviewStatus: "accepted", qualityIssue: true }, 1, first.sourceSha256);
  assert.equal(accepted.sourceSha256, first.sourceSha256);
  assert.equal(accepted.reviewStatus, "accepted"); assert.equal(accepted.qualityIssue, true);
  assert.equal(accepted.content, value.content.slice(1));
});

test("artifact cursors reject split surrogate pairs, invalid offsets and oversized metadata", () => {
  const value = source("🙂"), pin = taskResultArtifactPage(value).sourceSha256;
  for (const offset of [-1, 1, 2, 3, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => taskResultArtifactPage(value, offset, pin), /cursor invalid/);
  assert.throws(() => taskResultArtifactPage(value, 0, "bad"), /cursor invalid/);
  assert.throws(() => taskResultArtifactPage({ ...value, limits: "x".repeat(30_000) }), /metadata exceeds/);
  assert.equal(taskResultArtifactPage(source("")).nextTextOffset, null);
});
