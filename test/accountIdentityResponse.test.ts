import assert from "node:assert/strict";
import { test } from "node:test";
import { isCurrentAccountObservation } from "../src/server/master/currentAccountCandidate.ts";
import { parseAccountIdentityResponse } from "../src/server/master/accountIdentityResponse.ts";

const NONCE = "a".repeat(64);
const INVALID_RESPONSE = "Account identity response invalid";

function validResponse(accountId = "account-v16-fixture"): Record<string, unknown> {
  return {
    version: 1,
    nonce: NONCE,
    accountId,
    backendVerified: true,
    credentialRefreshPerformed: false,
  };
}

function assertInvalid(raw: unknown, expectedNonce = NONCE, forbiddenText?: string): void {
  assert.throws(
    () => parseAccountIdentityResponse(raw, expectedNonce),
    error => {
      assert(error instanceof Error);
      assert.equal(error.message, INVALID_RESPONSE);
      if (forbiddenText !== undefined) assert.equal(error.message.includes(forbiddenText), false);
      return true;
    },
  );
}

test("accepts the exact v1 response and ASCII ID boundaries", () => {
  assert.equal(parseAccountIdentityResponse(validResponse("!"), NONCE), "!");
  const maximumId = "~".repeat(512);
  assert.equal(parseAccountIdentityResponse(validResponse(maximumId), NONCE), maximumId);
  const frozen = Object.freeze(validResponse("account-v16-fixture"));
  assert.equal(parseAccountIdentityResponse(frozen, NONCE), "account-v16-fixture");
});

test("rejects malformed expected or returned nonces", () => {
  assertInvalid(validResponse(), "A".repeat(64));
  assertInvalid(validResponse(), "a".repeat(63));
  assertInvalid(validResponse(), "a".repeat(65));

  const wrongNonce = validResponse();
  wrongNonce.nonce = "b".repeat(64);
  assertInvalid(wrongNonce);
  const wrongNonceType = validResponse();
  wrongNonceType.nonce = 7;
  assertInvalid(wrongNonceType);
});

test("requires version, backend verification, and no refresh", () => {
  const wrongVersion = validResponse();
  wrongVersion.version = 2;
  assertInvalid(wrongVersion);

  const unverified = validResponse();
  unverified.backendVerified = false;
  assertInvalid(unverified);

  const refreshed = validResponse();
  refreshed.credentialRefreshPerformed = true;
  assertInvalid(refreshed);
});

test("rejects wrong field types and missing required keys", () => {
  const wrongTypes: Array<[string, unknown]> = [
    ["version", "1"],
    ["accountId", 17],
    ["backendVerified", "true"],
    ["credentialRefreshPerformed", 0],
  ];
  for (const [field, value] of wrongTypes) {
    const response = validResponse();
    response[field] = value;
    assertInvalid(response);
  }

  const missing = validResponse();
  delete missing.credentialRefreshPerformed;
  assertInvalid(missing);
  assertInvalid(null);
  assertInvalid([]);
  assertInvalid({});
});

test("requires exactly five string keys, including rejection of symbol and extra keys", () => {
  const extra = { ...validResponse(), extra: "unexpected" };
  assertInvalid(extra);

  const symbolExtra = validResponse();
  Object.defineProperty(symbolExtra, Symbol("extra"), { value: true });
  assertInvalid(symbolExtra);
});

test("rejects empty, non-ASCII, control, and oversized account IDs", () => {
  assertInvalid(validResponse(""));
  assertInvalid(validResponse("ユーザー"));
  assertInvalid(validResponse("account\u0000id"));
  assertInvalid(validResponse("x".repeat(513)));
});

test("uses a fixed parser error without leaking a raw account ID", () => {
  const rawAccountId = "rawID-secret-account-should-not-appear";
  const response = validResponse(rawAccountId);
  response.backendVerified = false;
  assertInvalid(response, NONCE, rawAccountId);
});

function fakeObservation(): Record<string, unknown> {
  return {
    schema: "negi-current-account-observation/1",
    profileId: "negi-current-account-v16-fixture",
    at: "2026-10-15T00:00:00.000Z",
    accountRef: "fixture-reference",
    backendIdentityVerified: true,
    taskProvenance: "none",
    fixtureOnly: true,
    rootReceipt: {},
    registered: false,
    executionEnabled: false,
    accountProvenanceVerified: false,
    configuredAccountMatched: false,
    originalDispatchAccountVerified: false,
    canClose: false,
    schedulerSettled: false,
    automaticResend: false,
  };
}

test("does not recognize plain, fake, frozen, or cloned observation objects", () => {
  const fake = fakeObservation();
  const candidates: unknown[] = [
    null,
    undefined,
    {},
    fake,
    Object.freeze({ ...fake }),
    structuredClone(fake),
    { ...fake, rootReceipt: { activeProcesses: 0 } },
  ];
  for (const candidate of candidates) assert.equal(isCurrentAccountObservation(candidate), false);
});
