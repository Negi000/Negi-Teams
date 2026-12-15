import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { HumanReviewProofStore, type HumanReviewReceipt } from "../src/server/orchestration/humanReviewProof.ts";
import { FileReviewChain, type ReviewEvent, type ReviewState } from "../src/server/orchestration/reviewChain.ts";
import { verifyReviewApprovalEvidence, type RegisteredReviewCase } from "../src/server/orchestration/reviewService.ts";

async function fixture(operation: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const f = await setup();
  try { await operation(f); } finally {
    const insideTemp = relative(resolve(tmpdir()), resolve(f.root));
    assert.ok(insideTemp && !insideTemp.startsWith("..") && !isAbsolute(insideTemp) && basename(f.root).startsWith("negi-review-approval-"));
    await rm(f.root, { recursive: true, force: true });
  }
}
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "negi-review-approval-"));
  const proofs = await HumanReviewProofStore.open(join(root, "proofs"));
  const item: RegisteredReviewCase = { id: "original-case", title: "元の成果", artifactRoot: join(root, "absent-output"),
    ledgerPath: join(root, "absent-output", "review.jsonl"), verifiedArtifactSha256: "a".repeat(64),
    evidencePath: join(root, "absent-output", "verification.json"), evidenceSha256: "b".repeat(64),
    verificationSummary: "元の機械検証", limits: "内容の受入は別" };
  const state: ReviewState = { caseId: item.id, runId: "original-run", artifacts: [{ ref: join(item.artifactRoot, "review-result.md"),
    sha256: item.verifiedArtifactSha256, objectiveId: "original-run" }], feedback: [], revisions: [],
    verification: { artifactSha256: item.verifiedArtifactSha256, evidenceRef: item.evidencePath, outcome: "passed" },
    acceptance: null, revoked: null };
  const accept = async (overrides: Partial<Omit<HumanReviewReceipt, "schema" | "at" | "source">> = {}) => {
    const receipt = await proofs.createCommitted({ id: randomUUID(), action: "accept", caseId: item.id, runId: state.runId,
      artifactSha256: item.verifiedArtifactSha256, verificationRef: item.evidencePath,
      data: { evidenceSha256: item.evidenceSha256 }, ...overrides });
    const event: ReviewEvent = { key: `http-review:${receipt.id}:accept`, at: receipt.at,
      action: { type: "accept", artifactSha256: item.verifiedArtifactSha256, approvalRef: `user:http-review:${receipt.id}` } };
    return { receipt, event };
  };
  return { root, proofs, item, state, accept };
}

test("original signed acceptance is replayable with artifact roots absent and a later user correction", async () => fixture(async f => {
  const { event } = await f.accept();
  assert.equal(await verifyReviewApprovalEvidence(f.proofs, f.item, event, f.state), true);
  const laterUserState = structuredClone(f.state);
  laterUserState.feedback.push({ id: "later-user", source: "user", kind: "correction", targetSha256: f.item.verifiedArtifactSha256,
    textRef: "original-user-note", scope: "current_task" });
  assert.equal(await verifyReviewApprovalEvidence(f.proofs, f.item, event, laterUserState), true,
    "current new-decision holds must not invalidate the original historical human signature");
}));

test("valid human HMAC cannot authorize another case, run, artifact or verification", async () => fixture(async f => {
  for (const wrong of [ { caseId: "foreign-case" }, { runId: "foreign-run" }, { artifactSha256: "c".repeat(64) },
    { verificationRef: join(f.root, "other-verification.json") }, { data: { evidenceSha256: "c".repeat(64) } },
    { action: "feedback" as const, data: { kind: "correction", scope: "current_task", text: "not an acceptance" } } ]) {
    const { event } = await f.accept(wrong);
    assert.equal(await verifyReviewApprovalEvidence(f.proofs, f.item, event, f.state), false);
  }
  const { event } = await f.accept();
  assert.equal(await verifyReviewApprovalEvidence(f.proofs, { ...f.item, id: "foreign-case" }, event, f.state), false);
  assert.equal(await verifyReviewApprovalEvidence(f.proofs, { ...f.item, verifiedArtifactSha256: "d".repeat(64) }, event, f.state), false);
}));

test("signed decision must bind its exact event identity and cannot accept pending agent correction", async () => fixture(async f => {
  const { event } = await f.accept();
  assert.equal(await verifyReviewApprovalEvidence(f.proofs, f.item, { ...event, key: "forged-event" }, f.state), false);
  assert.equal(await verifyReviewApprovalEvidence(f.proofs, f.item, { ...event, at: "2000-01-01T00:00:00.000Z" }, f.state), false);
  const pending = structuredClone(f.state);
  pending.feedback.push({ id: "agent-correction", source: "agent", kind: "correction", targetSha256: f.item.verifiedArtifactSha256,
    textRef: "original-agent-note", scope: "current_task" });
  assert.equal(await verifyReviewApprovalEvidence(f.proofs, f.item, event, pending), false);
}));

test("full Review bytes replay signed acceptance and revoke without opening a current journal", async () => fixture(async f => {
  const accepted = await f.accept();
  const revoke = await f.proofs.createCommitted({ id: randomUUID(), action: "revoke", caseId: f.item.id, runId: f.state.runId,
    artifactSha256: f.item.verifiedArtifactSha256, verificationRef: null, data: { reason: "元の明示取消" } });
  const events: ReviewEvent[] = [
    { key: "original-create", at: accepted.receipt.at, action: { type: "create", caseId: f.item.id, runId: f.state.runId, artifact: f.state.artifacts[0]! } },
    { key: "original-verify", at: accepted.receipt.at, action: { type: "verify", ...f.state.verification! } },
    accepted.event,
    { key: `http-review:${revoke.id}:revoke`, at: revoke.at, action: { type: "revoke", reasonRef: `user:http-review:${revoke.id}` } },
  ];
  const chain = new FileReviewChain(f.item.ledgerPath, ({ event, state }) => verifyReviewApprovalEvidence(f.proofs, f.item, event, state));
  const result = await chain.readCompleteBytes(Buffer.from(events.map(event => JSON.stringify(event) + "\n").join("")));
  assert.equal(result.events.length, 4); assert.equal(result.state?.acceptance?.artifactSha256, f.item.verifiedArtifactSha256);
  assert.equal(result.state?.revoked?.reasonRef, `user:http-review:${revoke.id}`);
  const invalid = structuredClone(events); invalid[3]!.key = "forged-revoke";
  await assert.rejects(chain.readCompleteBytes(Buffer.from(invalid.map(event => JSON.stringify(event) + "\n").join(""))), /approval rejected/);
  await assert.rejects(chain.readCompleteBytes(Buffer.from(JSON.stringify(events[0]))), /incomplete log tail/);
}));

test("changed signed human bytes reject instead of being hidden as unaccepted history", async () => fixture(async f => {
  const { receipt, event } = await f.accept(), path = join(f.proofs.root, receipt.id + ".json");
  const envelope = JSON.parse((await readFile(path)).toString()); envelope.receipt.data.evidenceSha256 = "e".repeat(64);
  await writeFile(path, JSON.stringify(envelope) + "\n");
  await assert.rejects(verifyReviewApprovalEvidence(f.proofs, f.item, event, f.state), /signature|invalid|changed/);
}));
