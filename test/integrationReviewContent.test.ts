import assert from "node:assert/strict";
import { test } from "node:test";
import { IntegrationReviewCapacityError, MAX_INTEGRATION_REVIEW_BYTES, renderIntegrationReviewContent } from "../src/server/orchestration/integrationReviewContent.ts";

test("actual UTF-8 review renderer accepts exactly 100000 bytes and rejects 100001", () => {
  const input = { id: "integration", title: "容量の確認", baseSha: "a".repeat(40), pins: [], programs: Buffer.from("{}"), changes: "", sections: [] };
  const fixed = renderIntegrationReviewContent(input).length;
  const changes = "x".repeat(MAX_INTEGRATION_REVIEW_BYTES - fixed);
  assert.equal(renderIntegrationReviewContent({ ...input, changes }).length, MAX_INTEGRATION_REVIEW_BYTES);
  assert.throws(() => renderIntegrationReviewContent({ ...input, changes: changes + "x" }), IntegrationReviewCapacityError);
});
