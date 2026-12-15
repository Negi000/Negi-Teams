import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { readBridgeFile } from "./fileBridge.ts";

const authorizeUrl = "https://accounts.google.com/o/oauth2/v2/auth";
const tokenUrl = "https://oauth2.googleapis.com/token";
const scope = "https://www.googleapis.com/auth/drive.file";
const callbackPath = "/file-bridge/oauth";
const tokenPattern = /^[A-Za-z0-9._~+/-]+=*$/;

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(`File Bridge: ${message}`);
}

export interface DriveDesktopClient { clientId: string; clientSecret?: string }

export async function readDriveDesktopClient(path: string): Promise<DriveDesktopClient> {
  try {
    const { data } = await readBridgeFile(resolve(path), 16_384);
    const document = JSON.parse(data.toString("utf8"));
    const client = document?.installed;
    check(client && !document.web && (!client.auth_uri || [authorizeUrl, "https://accounts.google.com/o/oauth2/auth"].includes(client.auth_uri)) &&
      (!client.token_uri || client.token_uri === tokenUrl), "Google Desktop OAuth client required");
    return validateClient({ clientId: client.client_id, clientSecret: client.client_secret });
  } catch { throw new Error("File Bridge: Google Desktop OAuth client file is unavailable or invalid"); }
}

function validateClient(client: DriveDesktopClient) {
  check(typeof client.clientId === "string" && /^[A-Za-z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(client.clientId) &&
    (client.clientSecret === undefined || typeof client.clientSecret === "string" && client.clientSecret.length > 0 &&
      client.clientSecret.length <= 512 && tokenPattern.test(client.clientSecret)), "Google Desktop OAuth client is invalid");
  return { clientId: client.clientId, clientSecret: client.clientSecret };
}

function sameState(expected: string, actual: string | null) {
  return actual !== null && /^[A-Za-z0-9_-]{43}$/.test(actual) && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

function reply(res: ServerResponse, status: number, message: string) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Connection": "close",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
  res.end(message);
}

async function receiveCode(client: DriveDesktopClient, showConsent: (url: URL) => void, timeoutMs: number) {
  const verifier = randomBytes(32).toString("base64url"), state = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  let localOrigin = "", localHost = "", accepted = false, settle!: (value: { code: string } | { denied: true } | null) => void;
  const completed = new Promise<{ code: string } | { denied: true } | null>(resolve => { settle = resolve; });
  const server = createServer({ maxHeaderSize: 8192 }, (req, res) => {
    if (accepted || !localHost || req.method !== "GET" || req.socket.remoteAddress !== "127.0.0.1" ||
      req.headers.host !== localHost || !req.url?.startsWith(callbackPath + "?") || req.url.length > 4096) {
      reply(res, 404, "File Bridgeの認証応答を受け付けられません。"); return;
    }
    const query = new URL(req.url, localOrigin).searchParams;
    if (query.getAll("state").length !== 1 || !sameState(state, query.get("state"))) {
      reply(res, 400, "認証応答を確認できません。"); return;
    }
    const code = query.get("code"), denied = query.getAll("error").length === 1 && query.get("error") === "access_denied";
    const approved = query.getAll("code").length === 1 && code !== null && /^[\x21-\x7e]{1,2048}$/.test(code) && !query.has("error");
    if (!approved && !(denied && !query.has("code"))) {
      reply(res, 400, "認証応答を確認できません。"); return;
    }
    accepted = true;
    const result = approved ? { code } : { denied: true as const };
    res.once("finish", () => settle(result));
    res.once("close", () => settle(result));
    reply(res, 200, approved ? "認証応答を受け付けました。ターミナルに戻ってください。" : "Googleの認証を中止しました。");
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
    });
    const address = server.address();
    check(address && typeof address !== "string" && address.address === "127.0.0.1", "Drive OAuth callback could not start");
    localHost = `127.0.0.1:${address.port}`;
    localOrigin = `http://${localHost}`;
    const redirectUri = localOrigin + callbackPath;
    const url = new URL(authorizeUrl);
    url.search = new URLSearchParams({ client_id: client.clientId, redirect_uri: redirectUri, response_type: "code", scope,
      state, code_challenge: challenge, code_challenge_method: "S256", access_type: "online", prompt: "select_account" }).toString();
    timer = setTimeout(() => settle(null), timeoutMs);
    showConsent(url);
    const result = await completed;
    check(result, "Google authorization timed out");
    check("code" in result, "Google authorization was declined");
    return { code: result.code, verifier, redirectUri };
  } finally {
    clearTimeout(timer);
    if (server.listening) await new Promise<void>(done => {
      server.close(() => done());
      server.closeAllConnections();
    });
  }
}

export async function authorizeDriveDesktop(client: DriveDesktopClient, showConsent: (url: URL) => void,
  options: { request?: typeof fetch; timeoutMs?: number } = {}) {
  const registered = validateClient(client);
  const { code, verifier, redirectUri } = await receiveCode(registered, showConsent, options.timeoutMs ?? 300_000);
  const form = new URLSearchParams({ client_id: registered.clientId, code, code_verifier: verifier, redirect_uri: redirectUri,
    grant_type: "authorization_code" });
  if (registered.clientSecret) form.set("client_secret", registered.clientSecret);
  let token: string, expiresAt: number;
  try {
    const response = await (options.request ?? fetch)(tokenUrl, { method: "POST", redirect: "error", body: form,
      headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("token request rejected");
    }
    const reader = response.body?.getReader();
    check(reader, "empty Google OAuth response");
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        length += next.value.length;
        check(length <= 32_768, "Google OAuth response exceeded the allowed size");
        chunks.push(next.value);
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    const result = JSON.parse(Buffer.concat(chunks, length).toString("utf8"));
    check(result && typeof result.access_token === "string" && result.access_token.length <= 8192 && tokenPattern.test(result.access_token) &&
      typeof result.token_type === "string" && result.token_type.toLowerCase() === "bearer" && result.scope === scope &&
      Number.isSafeInteger(result.expires_in) && result.expires_in >= 60 && result.expires_in <= 86_400, "Google OAuth token scope or expiry differs");
    token = result.access_token;
    expiresAt = Date.now() + result.expires_in * 1000;
  } catch { throw new Error("File Bridge: Google token exchange failed or the granted scope differs"); }
  return async () => {
    check(Date.now() + 30_000 < expiresAt, "Google access token expired; rerun the same approved transfer");
    return token;
  };
}
