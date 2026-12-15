import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readdir, realpath, rm } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve, relative } from "node:path";
import { test } from "node:test";
import { TransferService } from "../src/server/orchestration/fileBridge.ts";
import { createTask3FileBridgeHttp } from "../src/server/orchestration/task3FileBridgeHttp.ts";
import { createFileBridgeHttp } from "../src/server/orchestration/fileBridgeHttp.ts";
import { createMobileTaskGateway } from "../src/server/orchestration/mobileTaskGateway.ts";
import { loginReturnTo } from "../src/server/auth.ts";
import type { Task3DotsEvidence } from "../src/server/orchestration/task3DotsReview.ts";
import { task3FileBridgePath } from "../src/shared/task3FileBridge.ts";
import { previewDriveTransfer } from "../src/server/orchestration/fileBridgeDrive.ts";

const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const id = "abcdefab-cdef-4abc-8def-abcdefabcdef", config = "a".repeat(64), review = "b".repeat(64), token = "synthetic-task3-bridge-core";
const code = 'export const result = "verified ✓";\n', report = "# Synthetic result\n<script>notExecutable()</script>\n";
const evidence = (): Task3DotsEvidence => ({ taskId: id, projectId: "synthetic-project", configSha256: config, reviewSha256: review,
  verificationSha256: "c".repeat(64), baseCommit: "d".repeat(40), headCommit: "d".repeat(40), worktreeChangesRecorded: true,
  fixedVerification: "passed", checks: [{ requirement: "synthetic check", passed: true }],
  files: [{ path: "src/result.ts", beforeOid: null, afterOid: null, afterSha256: sha(code), before: null, after: code },
    { path: "analysis/report.md", beforeOid: null, afterOid: null, afterSha256: sha(report), before: null, after: report }] });
async function fixture(run: (bridge: TransferService, root: string) => Promise<void>) {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-task3-bridge-"));
  try { await run(new TransferService(root), root); }
  finally { assert.equal(resolve(root), await realpath(root)); assert.match(relative(parent, root), /^negi-task3-bridge-[A-Za-z0-9]+$/); await rm(root, { recursive: true }); }
}
async function serve(listener: RequestListener) {
  const server = createServer(listener); server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address === "object");
  return { origin: `http://127.0.0.1:${address.port}`, async close() { server.close(); server.closeAllConnections(); await once(server, "close"); } };
}

test("Task3 snapshots preserve selected signed-review bytes and lineage without a source-directory copy", () => fixture(async (bridge, root) => {
  const e = evidence(), selection = { objective: "Inspect the selected implementation and report", fileIds: e.files.map(file => sha(file.path)) };
  const plan = await bridge.planTask3(e, selection);
  assert.deepEqual(await readdir(root), []);
  assert.equal(plan.state, "TASK3_PLAN"); assert.match(plan.manifest.task_id, new RegExp("^" + id + "-muse-[a-f0-9]{16}$"));
  assert.equal(plan.manifest.source_version, "task3-review-" + review);
  assert.ok(plan.instructions.includes('"original_path": "src/result.ts"'));
  assert.ok(plan.instructions.includes('"config_sha256": "' + config + '"'));
  assert.ok(plan.instructions.includes('"review_sha256": "' + review + '"'));
  const saved = await bridge.saveTask3(e, selection, plan.scopeSha256); assert.ok(saved);
  assert.equal(saved.state, "INPUTS_READY"); assert.equal(saved.manifest.artifacts.length, 2);
  assert.ok(saved.manifest.artifacts.every(file => file.source_type === "task3_review" && /^task3\/[a-f0-9]{64}\.txt$/.test(file.source_path)));
  for (const file of saved.manifest.artifacts) {
    const input = await bridge.input(saved.manifest.task_id, file.artifact_id); assert.ok(input);
    assert.ok([code, report].includes(input.data.toString())); assert.equal(sha(input.data), file.sha256);
  }
  assert.deepEqual(await bridge.saveTask3(e, { ...selection, fileIds: [...selection.fileIds].reverse() }, plan.scopeSha256), saved);
  assert.deepEqual(await new TransferService(root).status(saved.manifest.task_id), saved);
  const outbound = await previewDriveTransfer(root, saved.manifest.task_id, { folderId: "approved_root", permissionIds: ["owner_id"] });
  assert.equal(outbound.files.length, 4); assert.ok(outbound.files.some(file => file.path === "instructions.md"));
  const other = join(root, "other"); await mkdir(other); await assert.rejects(new TransferService(other).saveTask3(e, selection, plan.scopeSha256));
}));

test("Task3 source lineage respects the existing instruction budget before preview and still accepts ten normal inputs", () => fixture(async (bridge, root) => {
  const e = evidence(), file = e.files[0]!;
  e.files = Array.from({ length: 10 }, (_, i) => ({ ...file, path: `analysis/result-${i}.ts` }));
  const full = { objective: "Review these ten files", fileIds: e.files.map(file => sha(file.path)) };
  const plan = await bridge.planTask3(e, full); assert.equal(plan.manifest.artifacts.length, 10);
  e.files = Array.from({ length: 10 }, (_, i) => ({ ...file, path: `${"解".repeat(70)}/${"析".repeat(70)}/result-${i}.ts` }));
  await assert.rejects(bridge.planTask3(e, { objective: "a".repeat(2048), fileIds: e.files.map(file => sha(file.path)) }), /8 KiB/);
  assert.deepEqual(await readdir(root), []);
}));

test("Task3 export excludes protected/nontext/partial results and refuses altered bytes, IDs, scope and revision", () => fixture(async (bridge, root) => {
  const e = evidence(), original = e.files[0]!;
  e.files.push(...[".env", "auth.json", "private_key.txt", "../escape.txt", "secret.ts", "archive.zip"].map(path => ({ ...original, path })));
  e.files.push({ ...original, path: "partial.md", after: null }, { ...original, path: "settings.json", after: '{"api_key":"syntheticCredentialValue123456"}', afterSha256: sha('{"api_key":"syntheticCredentialValue123456"}') });
  const available = bridge.task3Candidates(e); assert.equal(available.filter(file => file.available).length, 2);
  for (const file of available.filter(file => !file.available)) await assert.rejects(bridge.planTask3(e, { objective: "Inspect", fileIds: [file.id] }));
  const selection = { objective: "Inspect", fileIds: [sha(original.path)] }, plan = await bridge.planTask3(e, selection);
  await assert.rejects(bridge.saveTask3({ ...e, configSha256: "0".repeat(64) }, selection, plan.scopeSha256));
  await assert.rejects(bridge.saveTask3({ ...e, reviewSha256: "0".repeat(64) }, selection, plan.scopeSha256));
  await assert.rejects(bridge.saveTask3(e, { ...selection, objective: "Another objective" }, plan.scopeSha256));
  await assert.rejects(bridge.planTask3({ ...e, files: [{ ...original, after: code + "changed" }] }, selection));
  for (const fileIds of [[], ["f".repeat(64)], [sha(original.path), sha(original.path)]]) await assert.rejects(bridge.planTask3(e, { ...selection, fileIds }));
  assert.deepEqual(await readdir(root), []);
}));

test("the authenticated Task3 import requires the original pinned source and a preview before local publication", () => fixture(async (bridge, root) => {
  let current = evidence(), reads = 0, changed = false;
  let route = createTask3FileBridgeHttp(bridge, async (task, expectedConfig, expectedReview) => {
    reads++; assert.equal(task, id);
    if (changed || expectedConfig && expectedConfig !== current.configSha256 || expectedReview && expectedReview !== current.reviewSha256) throw Error("private-source-error");
    return structuredClone(current);
  }, { token });
  const core = await serve((req, res) => void route(req, res, new URL(req.url!, "http://localhost")));
  try {
    const path = task3FileBridgePath + "?task=" + id, headers = { Cookie: "ebi_auth=" + token, Origin: core.origin };
    const post = (params: URLSearchParams, extra: Record<string, string> = {}) => fetch(core.origin + path, { method: "POST", headers: { ...headers, ...extra }, body: params, redirect: "manual" });
    const params = new URLSearchParams({ config, review, objective: 'Investigate <script>notExecutable()</script>' }); params.append("file", sha("src/result.ts"));
    const unauthenticated = await fetch(core.origin + path, { redirect: "manual" });
    assert.equal(unauthenticated.status, 302); assert.equal(loginReturnTo(path), path); assert.equal(reads, 0);
    assert.equal((await post(params, { Cookie: "" })).status, 401);
    assert.equal((await post(params, { Origin: "null" })).status, 403);
    assert.equal((await post(params, { Origin: "https://outside.invalid" })).status, 403);
    assert.equal((await post(params, { "Content-Type": "application/json" })).status, 415);
    assert.equal((await post(new URLSearchParams({ ...Object.fromEntries(params), path: "arbitrary.txt" }))).status, 400);
    assert.equal((await fetch(core.origin + path + "&task=" + id, { headers })).status, 400);
    const page = await fetch(core.origin + path, { headers }); assert.equal(page.status, 200); assert.equal(page.headers.get("referrer-policy"), "same-origin");
    assert.match(await page.text(), /src\/result\.ts/);
    const preview = await post(params); assert.equal(preview.status, 200); const html = await preview.text();
    assert.match(html, /&lt;script&gt;/); assert.doesNotMatch(html, /<script>notExecutable/);
    const proof = /name="approval" value="([a-f0-9]{64}\.[a-f0-9]{64})"/.exec(html)?.[1]; assert.ok(proof);
    assert.deepEqual(await readdir(root), []);
    const approve = new URLSearchParams(params); approve.set("approval", proof);
    const forged = new URLSearchParams(approve); forged.set("approval", proof.slice(0, 65) + "0".repeat(64)); assert.equal((await post(forged)).status, 409);
    const altered = new URLSearchParams(approve); altered.set("objective", "Changed after preview"); assert.equal((await post(altered)).status, 409);
    changed = true; const stale = await post(approve); assert.equal(stale.status, 409); assert.doesNotMatch(await stale.text(), /private-source-error/);
    changed = false; assert.deepEqual(await readdir(root), []);
    const savedPage = await post(approve); assert.equal(savedPage.status, 200);
    const savedHtml = await savedPage.text(), packageId = /href="\/file-bridge\?task=([a-z0-9-]+)"/.exec(savedHtml)?.[1]; assert.ok(packageId);
    const saved = await bridge.status(packageId); assert.ok(saved); assert.equal(saved.manifest.artifacts.length, 1);
    assert.equal((await post(approve)).status, 200); assert.deepEqual(await bridge.status(packageId), saved);
    route = createTask3FileBridgeHttp(bridge, async () => current, { token });
    assert.equal((await post(approve)).status, 409, "a restart cannot reuse an old confirmation key");
  } finally { await core.close(); }
}));

test("mobile Task3 import forwards only the same route, bounded forms and fixed Core credentials", () => fixture(async bridge => {
  const e = evidence(), seen: string[] = [], importRoute = createTask3FileBridgeHttp(bridge, async () => e, { token }), view = createFileBridgeHttp(bridge, { token });
  const core = await serve(async (req, res) => {
    seen.push(req.url!); assert.equal(req.headers.cookie, "ebi_auth=" + token); assert.equal(req.headers["x-negi-mobile-task-view"], "1");
    if (req.method === "POST") { assert.equal(req.headers.origin, core.origin); assert.equal(req.headers["content-type"], "application/x-www-form-urlencoded"); }
    if (!await importRoute(req, res, new URL(req.url!, core.origin)) && !await view(req, res, new URL(req.url!, core.origin))) { res.writeHead(404); res.end(); }
  });
  let handler: ReturnType<typeof createMobileTaskGateway>;
  const gateway = await serve((req, res) => void handler(req, res)); const owner = "owner_" + "x".repeat(32);
  handler = createMobileTaskGateway(gateway.origin, core.origin, owner, token);
  try {
    const path = task3FileBridgePath + "?task=" + id;
    assert.equal((await fetch(gateway.origin + path, { redirect: "manual" })).status, 302);
    const login = await fetch(gateway.origin + "/login", { method: "POST", headers: { Origin: gateway.origin, "Content-Type": "application/json" }, body: JSON.stringify({ token: owner }) });
    const headers = { Origin: gateway.origin, Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    const request = (url: string, body?: URLSearchParams) => fetch(gateway.origin + url, { headers, ...(body ? { method: "POST", body } : {}), redirect: "manual" });
    assert.equal((await request(task3FileBridgePath + "?task=other")).status, 404);
    assert.equal((await request(path + "&task=" + id)).status, 404);
    assert.equal((await request(path + "&path=README.md")).status, 404);
    assert.equal((await request(path + "%0A")).status, 404);
    assert.equal(seen.length, 0);
    const page = await request(path); assert.equal(page.status, 200); assert.equal(page.headers.get("referrer-policy"), "same-origin");
    const params = new URLSearchParams({ config, review, objective: "Inspect code" }); params.append("file", sha("src/result.ts"));
    const preview = await request(path, params), html = await preview.text(); assert.equal(preview.status, 200);
    const proof = /name="approval" value="([a-f0-9]{64}\.[a-f0-9]{64})"/.exec(html)?.[1]; assert.ok(proof);
    const oversized = await request(path, new URLSearchParams({ value: "x".repeat(8193) })); assert.equal(oversized.status, 413); assert.equal(seen.length, 2);
    params.set("approval", proof); const response = await request(path, params); assert.equal(response.status, 200); assert.equal(response.headers.get("set-cookie"), null);
    const packageId = /href="\/file-bridge\?task=([a-z0-9-]+)"/.exec(await response.text())?.[1]; assert.ok(packageId);
    assert.equal((await request("/file-bridge?task=" + packageId)).status, 200);
  } finally { await gateway.close(); await core.close(); }
}));
