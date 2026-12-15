import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { correctionRestoreGitPinsMatch } from "../src/server/orchestration/taskCorrectionRestoreAdmission.ts";
import { createTaskHttp } from "../src/server/orchestration/taskHttp.ts";
import type { LocalTaskService } from "../src/server/orchestration/taskService.ts";

test("fresh correction permits only authenticated index stat cache changes after release", () => {
  const root = process.platform === "win32" ? "C:\\fixture\\.git" : "/fixture/.git";
  const restored = new Set(["a.txt"]);
  const checksum = (bytes: Buffer) => { createHash("sha1").update(bytes.subarray(0, -20)).digest().copy(bytes, bytes.length - 20); return bytes; };
  const make = (version = 2) => {
    const b = Buffer.alloc(12 + 72 + 20); b.write("DIRC"); b.writeUInt32BE(version, 4); b.writeUInt32BE(1, 8);
    b.writeUInt32BE(0o100644, 12 + 24); b.writeUInt32BE(5, 12 + 36); b.fill(0x11, 12 + 40, 12 + 60);
    b.writeUInt16BE(5, 12 + 60); b.write("a.txt", 12 + 62); return checksum(b);
  };
  const pins = (b: Buffer) => [{ path: join(root, "HEAD"), bytes: Buffer.from("ref: refs/heads/main\n").toString("base64") },
    { path: join(root, "index"), bytes: b.toString("base64") }];
  for (const version of [2, 3]) {
    const original = make(version), cache = Buffer.from(original); cache.fill(0x42, 12, 12 + 24); checksum(cache);
    assert.equal(correctionRestoreGitPinsMatch(pins(cache), pins(original), root, restored), true);
    assert.equal(correctionRestoreGitPinsMatch(pins(cache), pins(original), root, new Set()), false, "foreign stat changes cannot hide files outside the raw restoration proof");
    for (const offset of [12 + 24, 12 + 28, 12 + 36, 12 + 40, 12 + 60, 12 + 62, 12 + 68]) {
      const changed = Buffer.from(cache); changed[offset] ^= 1; checksum(changed);
      assert.equal(correctionRestoreGitPinsMatch(pins(changed), pins(original), root, restored), false, "content, mode, stage, flags, size, path or padding changed");
    }
    const badChecksum = Buffer.from(cache); badChecksum[badChecksum.length - 1] ^= 1;
    assert.equal(correctionRestoreGitPinsMatch(pins(badChecksum), pins(original), root, restored), false);
    assert.equal(correctionRestoreGitPinsMatch([{ ...pins(cache)[0], bytes: "changed" }, pins(cache)[1]], pins(original), root, restored), false);
  }
  const unsupported = make(4), cache = Buffer.from(unsupported); cache[12] ^= 1; checksum(cache);
  assert.equal(correctionRestoreGitPinsMatch(pins(cache), pins(unsupported), root, restored), false);
});

test("correction restore HTTP authenticates opaque scope and keeps all GETs observational", async () => {
  const reads: unknown[][] = [], writes: unknown[][] = [];
  const read = async (...args: unknown[]) => { reads.push(args); return { read: true }; };
  const write = async (...args: unknown[]) => { writes.push(args); if (args.includes("0".repeat(64))) throw Error("PRIVATE_NATIVE_PATH"); return { admitted: true }; };
  const service = { modelCorrectionRestorePreview: read, modelCorrectionRestoreState: read,
    startModelCorrectionRestore: write, resumeModelCorrectionRestore: write, cancelModelCorrectionRestore: write } as unknown as LocalTaskService;
  const handler = createTaskHttp(service, { token: "fixture-token" });
  const server = createServer(async (req, res) => { await handler(req, res, new URL(req.url!, `http://${req.headers.host}`)); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`, endpoint = base + "/api/tasks/task-fixture/";
  const requestId = "00000000-0000-4000-8000-000000000001", operationId = "00000000-0000-4000-8000-000000000002";
  const headers = { cookie: "ebi_auth=fixture-token", origin: base, "content-type": "application/json" };
  try {
    const savedUrl = "/task-correction?run=task-fixture&requestId=" + requestId + "&restoreOperationId=" + operationId;
    const login = await fetch(base + savedUrl, { redirect: "manual" });
    assert.equal(login.status, 302);
    assert.equal(new URL(login.headers.get("location")!, base).searchParams.get("returnTo"), savedUrl, "login retains the exact observable restore operation");
    for (const path of ["model-correction-restore-preview?requestId=" + requestId, "model-correction-restore?requestId=" + requestId,
      "model-correction-restore?requestId=" + requestId + "&operationId=" + operationId]) {
      assert.equal((await fetch(endpoint + path)).status, 401);
      assert.equal((await fetch(endpoint + path, { headers })).status, 200);
    }
    assert.equal(reads.length, 3); assert.equal(writes.length, 0);
    for (const path of ["model-correction-restore", "model-correction-restore-preview"]) {
      assert.equal((await fetch(endpoint + path, { method: "POST", headers, body: JSON.stringify({ requestId, operationId }) })).status, 405);
    }
    assert.equal(reads.length, 3); assert.equal(writes.length, 0, "GET-only endpoints never reach any restore action");
    for (const query of ["", "?requestId=" + requestId + "&requestId=" + requestId,
      "?requestId=" + requestId + "&operationId=" + operationId + "&operationId=" + operationId,
      "?requestId=" + requestId + "&target=outside", "?requestId=../outside", "?requestId=" + requestId + "&operationId=../outside"]) {
      assert.equal((await fetch(endpoint + "model-correction-restore" + query, { headers })).status, 409);
    }
    assert.equal((await fetch(endpoint + "model-correction-restore-preview?requestId=" + requestId + "&operationId=" + operationId, { headers })).status, 409);
    assert.equal(reads.length, 3); assert.equal(writes.length, 0);
    for (const action of ["start", "resume", "cancel"]) {
      const path = "model-correction-restore-" + action;
      const input = action === "start" ? { requestId, operationId, previewSha256: "a".repeat(64) } : { requestId, operationId };
      const post = (data: unknown, origin = base, suffix = "", authenticated = true) => fetch(endpoint + path + suffix,
        { method: "POST", headers: { ...headers, origin, cookie: authenticated ? headers.cookie : "" }, body: JSON.stringify(data) });
      assert.equal((await fetch(endpoint + path, { headers })).status, 405);
      assert.equal((await post(input, base, "", false)).status, 401);
      assert.equal((await post(input, "https://foreign.invalid")).status, 403);
      const before = writes.length;
      for (const data of [{ ...input, target: "outside" }, { ...input, files: [] }, { ...input, command: "unsafe" },
        { ...input, confirmationRef: "fake" }, { ...input, operationId: "../outside" }, { ...input, requestId: "not-a-uuid" },
        action === "start" ? { ...input, previewSha256: "A".repeat(64) } : { ...input, previewSha256: "a".repeat(64) }]) {
        assert.equal((await post(data)).status, 409);
      }
      assert.equal((await post(input, base, "?retry=1")).status, 409);
      assert.equal(writes.length, before, "rejected input never reaches a writer");
      assert.equal((await post(input)).status, action === "cancel" ? 200 : 202);
      assert.equal(writes.length, before + 1);
      if (action === "start") {
        const denied = await post({ ...input, previewSha256: "0".repeat(64) });
        assert.equal(denied.status, 409); assert.doesNotMatch(await denied.text(), /PRIVATE_NATIVE_PATH/);
      }
    }
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
