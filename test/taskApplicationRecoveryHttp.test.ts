import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createTaskHttp } from "../src/server/orchestration/taskHttp.ts";
import type { LocalTaskService } from "../src/server/orchestration/taskService.ts";
const operationId = "00000000-0000-4000-8000-000000000001", configSha256 = "a".repeat(64), previewSha256 = "b".repeat(64);
test("publication recovery HTTP enforces authenticated exact GET/POST, same origin and safe failures", async () => {
  let reads = 0, writes = 0;
  const service = { applicationPublications: async () => { reads++; return { enabled: true, entries: [] }; },
    applicationNativeRecoveryPreview:async()=>{reads++;return {native:true}},recoverApplicationNativeRequest:async()=>{writes++;return {native:true}},
    recoverApplicationPublicationRequest: async (_run: string, config: string) => {
      writes++; if (config !== configSha256) throw Error("PRIVATE_TARGET_PATH"); return { saved: true };
    } } as unknown as LocalTaskService;
  const handler = createTaskHttp(service, { token: "fixture-token" });
  const server = createServer(async (req, res) => { if (!await handler(req, res, new URL(req.url!, `http://${req.headers.host}`))) { res.writeHead(404); res.end(); } });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`, path = url + "/api/tasks/task-fixture/";
  const headers = { cookie: "ebi_auth=fixture-token", origin: url, "content-type": "application/json" };
  const input = { configSha256, operationId, kind: "application", previewSha256 };
  const post = (data: unknown, extra = "", origin = url) => fetch(path + "recover-application-publication" + extra,
    { method: "POST", headers: { ...headers, origin }, body: JSON.stringify(data) });
  try {
    assert.equal((await fetch(path + "application-publications")).status, 401);
    assert.equal((await fetch(path + "application-publications", { headers })).status, 200);
    for (const suffix of ["?path=outside", "?offset=01", "?offset=1&offset=2", "?catalogSha256=BAD"])
      assert.equal((await fetch(path + "application-publications" + suffix, { headers })).status, 409);
    assert.equal(reads, 1);
    const nativePath=path+"application-native-recovery-preview?operationId="+operationId+"&kind=application";
    assert.equal((await fetch(nativePath)).status,401);
    assert.equal((await fetch(nativePath,{headers})).status,200);
    for(const suffix of ["&kind=undo","&target=outside"] )assert.equal((await fetch(nativePath+suffix,{headers})).status,409);
    assert.equal(reads,2);
    assert.equal((await post(input, "", "https://foreign.invalid")).status, 403);
    for (const data of [{ ...input, target: "outside" }, { ...input, kind: "rollback" }, { ...input, operationId: "../outside" },
      { ...input, configSha256: "A".repeat(64) }, { ...input, previewSha256: "B".repeat(64) }]) assert.equal((await post(data)).status, 409);
    assert.equal((await post(input, "?retry=1")).status, 409); assert.equal(writes, 0);
    assert.equal((await post(input)).status, 200);
    const nativePost=(data:unknown,origin=url)=>fetch(path+"recover-application-native",{method:"POST",headers:{...headers,origin},body:JSON.stringify(data)});
    assert.equal((await nativePost(input,"https://foreign.invalid")).status,403);
    assert.equal((await nativePost({...input,path:"outside"})).status,409);
    assert.equal((await nativePost(input)).status,200);
    const wrong = await post({ ...input, configSha256: "0".repeat(64) }); assert.equal(wrong.status, 409);
    assert.doesNotMatch(await wrong.text(), /PRIVATE_TARGET_PATH/);
    const unauthenticated = await fetch(url + "/task-application-recovery?run=task-fixture", { redirect: "manual" });
    assert.equal(unauthenticated.status, 302); assert.match(unauthenticated.headers.get("location")!, /task-application-recovery/);
    const page = await fetch(url + "/task-application-recovery?run=task-fixture", { headers });
    assert.equal(page.status, 200); assert.match(await page.text(), /反映の保存状態/);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
