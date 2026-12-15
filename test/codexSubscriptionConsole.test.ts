import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { request } from "node:http";

test("standalone console preserves the main cookie, recovers after restart, and rejects foreign Host", { timeout: 20_000 }, async t => {
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/negi-codex-connect.mjs"], {
    cwd: process.cwd(), env: { ...process.env, NEGI_CONNECT_PORT: "0", NEGI_CODEX_EXECUTABLE: process.execPath },
    windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
  });
  const exited = new Promise<void>(yes => child.once("exit", () => yes()));
  // GET-only fixture: no provider child, credential home or model turn is opened.
  t.after(async () => { child.kill(); await exited; });
  const info = await new Promise<{ url: string }>((yes, no) => {
    let bytes = "";
    child.once("error", no); child.once("exit", () => no(Error("Console exited before listen")));
    child.stdout.on("data", part => { bytes += part; if (bytes.length > 4096) no(Error("Unexpected console output"));
      if (bytes.includes("\n")) { try { yes(JSON.parse(bytes.split("\n")[0])); } catch (error) { no(error); } } });
  });
  const origin = new URL(info.url).origin;
  const page = await fetch(info.url, { headers: { Cookie: "ebi_auth=existing-main-login" } });
  assert.equal(page.status, 200);
  const setCookie = page.headers.get("set-cookie")!;
  assert.match(setCookie, /^negi_connection_[0-9a-f]+=.+; HttpOnly; SameSite=Strict; Path=\/$/);
  assert(!setCookie.startsWith("ebi_auth=")); await page.text();
  const status = await fetch(origin + "/api/codex-connection/status", { headers: { Cookie: "ebi_auth=existing-main-login; " + setCookie.split(";")[0] } });
  assert.equal(status.status, 200); assert.equal((await status.json()).phase, "disconnected");
  const restored = await fetch(origin + "/login?returnTo=/codex-connection", { redirect: "manual" });
  assert.equal(restored.status, 302); assert.equal(restored.headers.get("location"), "/codex-connection");
  assert(restored.headers.get("set-cookie")?.startsWith("negi_connection_")); await restored.text();
  // fetch owns Host and can replace it; use the actual HTTP transport here.
  const foreign = await new Promise<number | undefined>((yes, no) => {
    const req = request(origin + "/codex-connection", { headers: { Host: "foreign.invalid" } }, res => {
      res.resume(); res.once("end", () => yes(res.statusCode));
    }); req.once("error", no); req.end();
  });
  assert.equal(foreign, 403);
});
