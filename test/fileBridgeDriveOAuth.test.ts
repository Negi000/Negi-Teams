import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { authorizeDriveDesktop, readDriveDesktopClient } from "../src/server/orchestration/fileBridgeDriveOAuth.ts";

const client = { clientId: "fixture.apps.googleusercontent.com", clientSecret: "fixture-secret" };
const scope = "https://www.googleapis.com/auth/drive.file";
const consentCode = "fixture-consent-code";

function start(request: typeof fetch, timeoutMs = 3000) {
  let opened!: (url: URL) => void;
  const consent = new Promise<URL>(resolve => { opened = resolve; });
  const authorization = authorizeDriveDesktop(client, opened, { request, timeoutMs });
  return { consent, authorization };
}

function callback(consent: URL, codeOrError: Record<string, string>) {
  const url = new URL(consent.searchParams.get("redirect_uri")!);
  url.search = new URLSearchParams({ state: consent.searchParams.get("state")!, ...codeOrError }).toString();
  return url;
}

test("Desktop OAuth uses S256 and drive.file, rejects a forged callback, and exchanges once", async () => {
  let requested: URL | undefined, exchanges = 0;
  const { consent, authorization } = start(async (input, init) => {
    exchanges++;
    assert.equal(String(input), "https://oauth2.googleapis.com/token");
    assert.equal(init?.redirect, "error");
    const form = init?.body as URLSearchParams;
    assert.equal(form.get("grant_type"), "authorization_code");
    assert.equal(form.get("client_id"), client.clientId);
    assert.equal(form.get("client_secret"), client.clientSecret);
    assert.equal(form.get("code"), consentCode);
    assert.equal(form.get("redirect_uri"), requested!.searchParams.get("redirect_uri"));
    assert.equal(createHash("sha256").update(form.get("code_verifier")!).digest("base64url"), requested!.searchParams.get("code_challenge"));
    return Response.json({ token_type: "Bearer", access_token: "fixture-token", expires_in: 3600, scope });
  });
  requested = await consent;
  assert.equal(requested.origin, "https://accounts.google.com");
  assert.equal(requested.searchParams.get("scope"), scope);
  assert.equal(requested.searchParams.get("code_challenge_method"), "S256");
  assert.equal(requested.searchParams.get("access_type"), "online");
  assert.equal(requested.searchParams.has("client_secret"), false);
  const valid = callback(requested, { code: consentCode });
  assert.equal(valid.hostname, "127.0.0.1");
  const forged = callback(requested, { code: "forged", state: "x".repeat(43) });
  assert.equal((await fetch(forged)).status, 400);
  valid.searchParams.append("code", "duplicate");
  assert.equal((await fetch(valid)).status, 400);
  assert.equal(exchanges, 0);
  const response = await fetch(callback(requested, { code: consentCode }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.doesNotMatch(await response.text(), /fixture/);
  const access = await authorization;
  assert.equal(await access(), "fixture-token");
  assert.equal(await access(), "fixture-token");
  assert.equal(exchanges, 1);
});

test("denial and timeout never exchange a token, and excess scopes are refused", async () => {
  let calls = 0;
  const noExchange: typeof fetch = async () => { calls++; throw new Error("unexpected exchange"); };
  const denial = start(noExchange);
  const denied = assert.rejects(denial.authorization, /declined/);
  assert.equal((await fetch(callback(await denial.consent, { error: "access_denied" }))).status, 200);
  await denied;
  const timeout = start(noExchange, 15);
  await assert.rejects(timeout.authorization, /timed out/);
  assert.equal(calls, 0);
  const wrongScope = start(async () => Response.json({ token_type: "Bearer", access_token: "must-not-appear", expires_in: 3600,
    scope: `${scope} https://www.googleapis.com/auth/drive` }));
  const held = assert.rejects(wrongScope.authorization, error => error instanceof Error && /granted scope differs/.test(error.message) &&
    !error.message.includes("must-not-appear"));
  assert.equal((await fetch(callback(await wrongScope.consent, { code: consentCode }))).status, 200);
  await held;
});

test("client loading accepts the downloaded Desktop format and refuses Web or arbitrary token endpoints", async () => {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-oauth-")), path = join(root, "desktop.json");
  try {
    const installed = { client_id: client.clientId, client_secret: client.clientSecret, auth_uri: "https://accounts.google.com/o/oauth2/auth",
      token_uri: "https://oauth2.googleapis.com/token", redirect_uris: ["http://localhost"] };
    await writeFile(path, JSON.stringify({ installed }));
    assert.deepEqual(await readDriveDesktopClient(path), client);
    await writeFile(path, JSON.stringify({ web: installed }));
    await assert.rejects(readDriveDesktopClient(path), /Desktop OAuth client file/);
    await writeFile(path, JSON.stringify({ installed: { ...installed, token_uri: "https://outside.invalid/token" } }));
    await assert.rejects(readDriveDesktopClient(path), /Desktop OAuth client file/);
  } finally {
    assert.equal(await realpath(root), root);
    assert.match(relative(parent, root), /^negi-oauth-[a-zA-Z0-9]+$/);
    await rm(root, { recursive: true });
  }
});
