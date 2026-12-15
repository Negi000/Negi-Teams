import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { bridgeManifestSha256, parseBridgeContract, TransferService, type TaskContract } from "../src/server/orchestration/fileBridge.ts";
import { createFileBridgeHttp } from "../src/server/orchestration/fileBridgeHttp.ts";
import { FileBridgeMuseResults, museManifestHash, museResultTemplate } from "../src/server/orchestration/fileBridgeMuse.ts";
import { taskPageHtml } from "../src/server/orchestration/taskPage.ts";
import { task3PlanPageHtml } from "../src/server/orchestration/task3PlanPage.ts";
import { loginReturnTo } from "../src/server/auth.ts";
import { createMobileTaskGateway } from "../src/server/orchestration/mobileTaskGateway.ts";
import { createTask3PlanningHttp } from "../src/server/orchestration/task3PlanningHttp.ts";
import { parseTask3PlanningRequest, task3BridgeInputHeaderName, task3BridgeInputPath } from "../src/shared/task3Planning.ts";
import { verifyBridgePng } from "../src/server/orchestration/fileBridgePng.ts";
import { tinyBridgePng } from "./helpers/fileBridgePng.ts";

const taskId = "MUSE-TEST-01";
const artifact = (path: string): TaskContract["artifact_allowlist"][number] => ({ path,
  classification: "approved_for_external_analysis", sharing_policy: "private-allowlisted" });
const contract: TaskContract = { schema_version: "negi-file-bridge/1", task_id: taskId, project_id: "sample-project",
  objective: "Verify the supplied samples", idempotency_key: "example-v1", source_version: "fixtures-v1",
  approved_paths: ["解析/sample.md", "sample.json", "unselected.txt"], artifact_allowlist: [artifact("解析/sample.md"), artifact("sample.json")] };

test("PNG validation rejects embedded metadata, invalid rows, oversized dimensions and trailing payloads", () => {
  const png = tinyBridgePng();
  assert.doesNotThrow(() => verifyBridgePng(png));
  assert.throws(() => verifyBridgePng(tinyBridgePng({ metadata: true })), /metadata/);
  assert.throws(() => verifyBridgePng(tinyBridgePng({ width: 4_194_305 })), /pixel limit/);
  assert.throws(() => verifyBridgePng(tinyBridgePng({ width: 2 })), /image data length/);
  assert.throws(() => verifyBridgePng(tinyBridgePng({ filter: 5 })), /row filter/);
  assert.throws(() => verifyBridgePng(tinyBridgePng({ hidden: true })), /trailing bytes/);
  assert.throws(() => verifyBridgePng(Buffer.concat([png, Buffer.from("trailing")])), /trailing bytes/);
  const broken = Buffer.from(png); broken[31] ^= 1;
  assert.throws(() => verifyBridgePng(broken), /checksum/);
});

async function fixture(run: (f: { source: string; bridge: string; service: TransferService }) => Promise<void>) {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-bridge-"));
  const source = join(root, "source"), bridge = join(root, "bridge");
  try {
    await mkdir(source); await mkdir(bridge); await mkdir(join(source, "解析"));
    await writeFile(join(source, "解析", "sample.md"), "# File Bridge\n");
    await writeFile(join(source, "sample.json"), '{"probe_id":"example"}\n');
    await writeFile(join(source, "unselected.txt"), "outside the artifact allowlist");
    await run({ source, bridge, service: new TransferService(bridge) });
  } finally {
    assert.equal(resolve(root), await realpath(root));
    assert.match(relative(parent, root), /^negi-bridge-[a-zA-Z0-9]+$/);
    await rm(root, { recursive: true });
  }
}

test("prepares two allowlisted inputs, verifies bytes and SHA-256, and deduplicates concurrent or repeated preparation", () => fixture(async f => {
  const [first, repeated] = await Promise.all([f.service.prepare(contract, f.source), f.service.prepare(contract, f.source)]);
  assert.ok(first); assert.equal(first.state, "INPUTS_READY"); assert.deepEqual(first, repeated);
  assert.deepEqual(first, await new TransferService(f.bridge).prepare(contract, f.source));
  assert.deepEqual(first.manifest.artifacts.map(x => x.source_path), ["sample.json", "解析/sample.md"]);
  for (const store of ["local", "mock-drive"]) {
    assert.deepEqual(await readdir(join(f.bridge, store)), [taskId]);
    const pkg = join(f.bridge, store, taskId);
    assert.deepEqual((await readdir(pkg)).sort(), ["inputs", "instructions.md", "manifest.json", "outputs", "review"]);
    assert.deepEqual(await readdir(join(pkg, "outputs")), ["codex", "muse"]);
    for (const item of first.manifest.artifacts) {
      const copied = await readFile(join(pkg, "inputs", item.source_path));
      assert.equal(item.bytes, copied.length);
      assert.equal(item.sha256, createHash("sha256").update(copied).digest("hex"));
      assert.equal(item.sharing_policy, "private-allowlisted");
    }
    await assert.rejects(readFile(join(pkg, "inputs", "unselected.txt")), { code: "ENOENT" });
  }
  await writeFile(join(f.source, "sample.json"), '{}\n');
  await assert.rejects(f.service.prepare(contract, f.source), /already has a different package/);
  assert.deepEqual(first, await f.service.status(taskId));
}));

test("File Bridge links a verified text to one project and the mobile planner rereads the approved bytes on submission", () => fixture(async f => {
  const path = "解析/sample.md", text = "\n# 合成資料\n</pre><script>example</script>\n";
  await writeFile(join(f.source, path), text);
  const saved = await f.service.prepare(contract, f.source);
  assert.ok(saved);
  const item = saved.manifest.artifacts.find(row => row.source_path === path)!;
  const pin = { taskId, manifestSha256: bridgeManifestSha256(saved.manifest), artifactId: item.artifact_id };
  const href = task3BridgeInputPath(pin), proof = Object.values(pin).join(":"), requestId = randomUUID();
  const calls: ReturnType<typeof parseTask3PlanningRequest>[] = [], authority = "a".repeat(64), token = "fixture-cookie";
  const planning = createTask3PlanningHttp({ async catalog() { return { available: true, unavailableReason: null, projects: [] }; },
    async authorityId() { return authority; }, async status() { return null; }, async submit(value) {
      const request = parseTask3PlanningRequest(value); calls.push(request);
      return { requestId: request.requestId, projectId: request.projectId, phase: "received", text: "", draftIds: [], executionStarted: false, noAutomaticRetry: true };
    } }, { token }, undefined, undefined, undefined, f.service);
  const fileBridge = createFileBridgeHttp(f.service, { token }, undefined, undefined, undefined, undefined, true);
  const core = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    if (!await fileBridge(req, res, url) && !await planning(req, res, url)) { res.writeHead(404); res.end(); }
  });
  let gateway: ReturnType<typeof createMobileTaskGateway>;
  const mobile = createServer((req, res) => void gateway(req, res));
  async function listen(server: typeof core) {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); assert.ok(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}`;
  }
  const coreOrigin = await listen(core), origin = await listen(mobile), owner = "owner_" + "b".repeat(32);
  gateway = createMobileTaskGateway(origin, coreOrigin, owner, token);
  try {
    assert.equal(loginReturnTo(href), href);
    assert.equal((await fetch(origin + href, { redirect: "manual" })).headers.get("location"), "/login?returnTo=" + encodeURIComponent(href));
    const login = await fetch(origin + "/login", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ token: owner }) });
    const Cookie = login.headers.get("set-cookie")!.split(";")[0]!, headers = { Cookie };
    const source = await (await fetch(origin + "/file-bridge?task=" + taskId, { headers })).text();
    assert.ok(source.includes(href.replaceAll("&", "&amp;")));
    const preview = await fetch(origin + href, { headers });
    assert.equal(preview.status, 200); assert.equal(preview.headers.get("cache-control"), "no-store");
    const previewHtml = await preview.text();
    assert.match(previewHtml, /この資料を依頼に添付する/);
    assert.match(previewHtml, /&lt;\/pre&gt;&lt;script&gt;example&lt;\/script&gt;/);
    assert.doesNotMatch(previewHtml, /<script>example|probe_id/);
    assert.equal(calls.length, 0);
    const request = { requestId, projectId: contract.project_id, selectionId: "c".repeat(64), text: "この資料を確認してください。" };
    const submit = (data = request, header = proof, extra: Record<string, string> = {}) => fetch(origin + "/api/planning/requests", { method: "POST",
      headers: { Cookie, Origin: origin, "Content-Type": "application/json", "X-Negi-Planning-Authority": authority, [task3BridgeInputHeaderName]: header, ...extra }, body: JSON.stringify(data) });
    assert.equal((await submit(request, proof, { Origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await submit({ ...request, projectId: "other-project" })).status, 409);
    assert.equal((await submit(request, proof.replace(pin.manifestSha256, "f".repeat(64)))).status, 409);
    assert.equal((await submit(request, "../a.txt")).status, 404);
    assert.equal((await submit({ ...request, text: "x".repeat(12_000) })).status, 409);
    assert.equal((await submit(request, proof, { "X-Negi-Follow-Up": randomUUID() + ":" + "a".repeat(64) })).status, 404);
    assert.equal(calls.length, 0);
    assert.equal((await submit()).status, 202);
    assert.equal(calls.length, 1);
    const sent = calls[0]!.text;
    assert.ok(sent.startsWith(request.text + "\n\n"));
    assert.deepEqual(JSON.parse(sent.slice(sent.indexOf("{\n"))), { fileBridge: { ...pin, projectId: contract.project_id, path, sha256: item.sha256, bytes: item.bytes }, text });
    await writeFile(join(f.bridge, "local", taskId, "inputs", path), "edited");
    const stale = await fetch(origin + href, { headers });
    assert.equal(stale.status, 409);
    assert.match(await stale.text(), /資料付き依頼の受付を確認/);
    assert.equal((await submit()).status, 409);
    assert.equal(calls.length, 1);
  } finally {
    await Promise.all([core, mobile].map(server => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); })));
  }
}));

test("imports a local Muse reply for the pinned manifest and previews the allowed review package", () => fixture(async f => {
  const script = fileURLToPath(new URL("../scripts/negi-file-bridge.ts", import.meta.url));
  const run = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", script, ...args]);
    return JSON.parse(stdout);
  };
  const saved = await f.service.prepare(contract, f.source);
  assert.ok(saved);
  const manifest = saved.manifest, sha256 = museManifestHash(manifest);
  const reply = join(f.source, "回答.json"), scopePath = join(f.source, "review-scope.json");
  const answer = { ...museResultTemplate(manifest), findings: ["合成の所見"] };
  const raw = `\uFEFF${JSON.stringify(answer, null, 2)}\r\n`;
  const importReply = (hash = sha256) => run("muse-result-import", taskId, f.bridge, reply, hash);
  await writeFile(reply, raw);
  await assert.rejects(importReply("a".repeat(64)), /資料の版が変わりました/);
  await writeFile(reply, JSON.stringify({ ...answer, input_sha256: ["b".repeat(64), answer.input_sha256[1]] }));
  await assert.rejects(importReply(), /SHA-256が一致しません/);
  await writeFile(reply, Buffer.from([0xff]));
  await assert.rejects(importReply(), /UTF-8/);
  assert.deepEqual(await new FileBridgeMuseResults(f.bridge).list(manifest), { entries: [], needsCheck: false });
  await writeFile(reply, raw);
  const receipt = await importReply();
  assert.equal(receipt.origin, "local-file-import");
  assert.equal(receipt.producer_verified, false);
  assert.ok(!JSON.stringify(receipt).includes(answer.findings[0]!));
  const results = new FileBridgeMuseResults(f.bridge), entries = await results.list(manifest);
  assert.equal(entries.entries[0]!.raw, raw);
  assert.equal(entries.entries[0]!.recordedBy, "local-cli-user");
  assert.equal((await results.save(taskId, sha256, JSON.stringify(answer))).id, receipt.result_id);
  const plan = await run("dots-review-plan", taskId, f.bridge);
  const preview = () => run("dots-review-package", taskId, f.bridge, scopePath);
  await writeFile(scopePath, JSON.stringify(plan.scope));
  assert.deepEqual((await preview()).results, []);
  plan.scope.tasks[0].muse_results = [{ id: receipt.result_id, sha256: createHash("sha256").update(raw).digest("hex") }];
  await writeFile(scopePath, JSON.stringify(plan.scope));
  const review = await preview();
  assert.match(review.package_sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(review.results.map((item: { ref: string }) => item.ref), [`muse-${receipt.result_id}`]);
  assert.ok(!JSON.stringify(review).includes(answer.findings[0]!));
  await assert.rejects(readdir(join(f.bridge, ".dots-reviews")), { code: "ENOENT" });
}));

test("rejects an input without both permissions, reserved paths, traversal, alternate streams, and case aliases", async () => {
  assert.throws(() => parseBridgeContract({ ...contract, approved_paths: ["sample.json"] }), /explicit approval/);
  assert.throws(() => parseBridgeContract({ ...contract, approved_paths: ["a.json", "A.json"] }), /duplicate/);
  for (const path of ["../sample.json", "a/../../sample.json", "C:/sample.json", "a.json:stream", "a\\sample.json", "/sample.json", "CON.json", "a/.", ".git/config.json", "auth.json", ".env", "config/tokens.json", "game.dll"]) {
    assert.throws(() => parseBridgeContract({ ...contract, approved_paths: [path], artifact_allowlist: [artifact(path)] }), /path|supported/);
  }
});

test("the local selection CLI previews without writing and saves only the same files and source approved in the plan", () => fixture(async f => {
  const run = async (...args: string[]) => {
    const script = fileURLToPath(new URL("../scripts/negi-file-bridge.ts", import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", script, ...args]);
    return JSON.parse(stdout);
  };
  const objective = "選択した2点の根拠を照合する", args = [taskId, "sample-project", "local-v1", f.source, f.bridge, objective, "解析/sample.md", "sample.json"];
  const plan = await run("local-plan", ...args);
  assert.equal(plan.state, "LOCAL_PLAN");
  assert.match(plan.instructions, new RegExp(objective));
  assert.deepEqual(plan.manifest.artifacts.map((item: { source_path: string }) => item.source_path), ["sample.json", "解析/sample.md"]);
  assert.deepEqual(await readdir(f.bridge), []);
  const save = (...input: string[]) => run("local-save", "--approve-local", plan.scopeSha256, ...input);
  const sample = join(f.source, "sample.json"), initial = await readFile(sample);
  await writeFile(sample, '{"probe_id":"edited"}\n');
  await assert.rejects(save(...args), /local preparation differs from the approved plan/);
  await writeFile(sample, initial);
  await assert.rejects(save(...args.slice(0, 6), "sample.json", "unselected.txt"), /local preparation differs from the approved plan/);
  const alternate = join(f.source, "alternate");
  await mkdir(alternate); await mkdir(join(alternate, "解析"));
  await writeFile(join(alternate, "sample.json"), initial);
  await writeFile(join(alternate, "解析", "sample.md"), await readFile(join(f.source, "解析", "sample.md")));
  await assert.rejects(save(...args.slice(0, 3), alternate, ...args.slice(4)), /local preparation differs from the approved plan/);
  await assert.rejects(run("local-plan", ...args.slice(0, 6), "../sample.json"), /unsafe or sensitive input path/);
  assert.deepEqual(await readdir(f.bridge), []);

  const saved = await save(...args);
  assert.equal(saved.state, "INPUTS_READY");
  assert.deepEqual(saved.manifest, plan.manifest);
  assert.deepEqual(await save(...args), saved);
  const drive = await run("drive-plan", taskId, f.bridge, "fixture_folder", "fixture_owner");
  assert.notEqual(drive.scopeSha256, plan.scopeSha256);
  assert.equal(drive.files.length, 4);
  assert.deepEqual((await readdir(join(f.bridge, "local", taskId, "inputs"))).sort(), ["sample.json", "解析"].sort());
  await writeFile(sample, '{"probe_id":"later version"}\n');
  await assert.rejects(run("local-plan", ...args), /already has a different package/);
  assert.deepEqual(await f.service.status(taskId), saved);
}));

test("blocks suspected credential content and bounded invalid UTF-8 before either publication", () => fixture(async f => {
  for (const content of ['{"access_token":"fake-only-example-value"}', "-----BEGIN PRIVATE KEY-----\n", Buffer.from([0xc0, 0xaf])]) {
    await writeFile(join(f.source, "sample.json"), content);
    await assert.rejects(f.service.prepare(contract, f.source), /credentials|encoded data/);
    assert.deepEqual(await readdir(f.bridge), []);
  }
}));

test("rejects a symbolic directory escape and hardlinked inputs", () => fixture(async f => {
  const external = join(f.bridge, "outside");
  await mkdir(external); await writeFile(join(external, "sample.md"), "outside");
  await symlink(external, join(f.source, "linked"), "junction");
  await assert.rejects(f.service.prepare({ ...contract, approved_paths: ["linked/sample.md"], artifact_allowlist: [artifact("linked/sample.md")] }, f.source), /alias|unsafe/);
  await link(join(external, "sample.md"), join(f.source, "linked.md"));
  await assert.rejects(f.service.prepare({ ...contract, approved_paths: ["linked.md"], artifact_allowlist: [artifact("linked.md")] }, f.source), /unsafe input/);
  await assert.rejects(f.service.prepare(contract, join(f.source, ".codex")), /protected source/);
}));

test("restarts after a partial Mock Drive transfer using the verified local snapshot", () => fixture(async f => {
  const mock = join(f.bridge, "mock-drive");
  await writeFile(mock, "simulated destination failure");
  await assert.rejects(f.service.prepare(contract, f.source), /unsafe root/);
  await unlink(mock); await mkdir(mock);
  const interruptedStage = join(mock, ".bridge-stage-interrupted");
  await mkdir(interruptedStage); await writeFile(join(interruptedStage, "instructions.md"), "unpublished bytes");
  await unlink(join(f.source, "sample.json"));
  const restarted = new TransferService(f.bridge);
  assert.equal((await restarted.status(taskId))?.state, "PREPARING_ARTIFACTS");
  assert.equal((await restarted.resume(taskId))?.state, "INPUTS_READY");
  assert.deepEqual(await readdir(mock), [".bridge-stage-interrupted", taskId]);
  assert.equal(await readFile(join(interruptedStage, "instructions.md"), "utf8"), "unpublished bytes");
}));

test("the File Bridge detail resumes an interrupted mock save only for the displayed local copy", () => fixture(async f => {
  const mock = join(f.bridge, "mock-drive");
  await writeFile(mock, "synthetic mock store unavailable");
  await assert.rejects(f.service.prepare(contract, f.source), /unsafe root/);
  await unlink(mock);
  await unlink(join(f.source, "sample.json"));
  await writeFile(join(f.source, "解析", "sample.md"), "changed after local approval");
  const restarted = new TransferService(f.bridge);
  const route = createFileBridgeHttp(restarted, { token: "fixture-cookie" });
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).then(found => {
    if (!found) { res.writeHead(404); res.end(); }
  }); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address(); assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port, detail = "/file-bridge?task=" + taskId;
    const resume = "/api/file-bridge/resume?task=" + taskId, cookie = { Cookie: "ebi_auth=fixture-cookie" };
    const post = (body: URLSearchParams, headers: HeadersInit = { ...cookie, Origin: origin }) =>
      fetch(origin + resume, { method: "POST", headers, body, redirect: "manual" });
    const held = await fetch(origin + detail, { headers: cookie });
    assert.equal(held.status, 200);
    const html = await held.text();
    assert.match(html, /PREPARING_ARTIFACTS/);
    assert.ok(html.includes('action="' + resume + '"'));
    const form = /name="manifest" value="([0-9a-f]{64})"/.exec(html);
    assert.ok(form);
    const original = new URLSearchParams({ manifest: form[1]! });
    assert.equal((await fetch(origin + resume, { headers: cookie })).status, 405);
    assert.equal((await post(original, { Origin: origin })).status, 401);
    assert.equal((await post(original, { ...cookie, Origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await post(new URLSearchParams("manifest=x&manifest=y"))).status, 400);
    const stale = await post(new URLSearchParams({ manifest: "0".repeat(64) }));
    assert.equal(stale.status, 409);
    assert.match(await stale.text(), /保存状況を再表示/);
    assert.deepEqual(await readdir(f.bridge), ["local"]);

    const [left, right] = await Promise.all([post(original), post(original)]);
    for (const result of [left, right]) {
      assert.equal(result.status, 303);
      assert.equal(result.headers.get("location"), detail);
    }
    assert.deepEqual(await readdir(mock), [taskId]);
    assert.equal(await readFile(join(mock, taskId, "inputs", "sample.json"), "utf8"), '{"probe_id":"example"}\n');
    assert.equal(await readFile(join(mock, taskId, "inputs", "解析", "sample.md"), "utf8"), "# File Bridge\n");
    const saved = await (await fetch(origin + detail, { headers: cookie })).text();
    assert.match(saved, /INPUTS_READY/);
    assert.doesNotMatch(saved, /Mock Driveへの保存を再開/);
  } finally { await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done())); }
}));

test("a committed package with a malformed manifest or changed data is held on read and on resume", () => fixture(async f => {
  await f.service.prepare(contract, f.source);
  const remote = join(f.bridge, "mock-drive", taskId), manifest = join(remote, "manifest.json");
  const original = await readFile(manifest);
  await writeFile(manifest, original.toString().replace('"source_version": "fixtures-v1"', '"source_version": "changed-v2"'));
  await assert.rejects(f.service.status(taskId), /different package/);
  await assert.rejects(f.service.resume(taskId), /different package/);
  await writeFile(manifest, '{"artifacts":[{"source_path":"../../escape.json"}]}');
  await assert.rejects(f.service.status(taskId), /manifest fields/);
  await writeFile(manifest, original);
  await writeFile(join(remote, "inputs", "sample.json"), '{"probe_id":"changed"}\n');
  await assert.rejects(f.service.status(taskId), /size differs/);
  await assert.rejects(f.service.resume(taskId), /size differs/);
}));

test("the catalog lists recorded packages once, hides staging, and keeps verification in the detail", () => fixture(async f => {
  assert.deepEqual(await f.service.catalog(1), { page: 1, entries: [], more: false, truncated: false });
  await f.service.prepare(contract, f.source);
  const onlyLocal = "LOCAL-ONLY", onlyMock = "MOCK-ONLY";
  for (const id of [onlyLocal, onlyMock]) await f.service.prepare({ ...contract, task_id: id, idempotency_key: id }, f.source);
  await rename(join(f.bridge, "mock-drive", onlyLocal), join(f.bridge, "mock-drive", ".bridge-stage-local"));
  await rename(join(f.bridge, "local", onlyMock), join(f.bridge, "local", ".bridge-stage-mock"));
  const view = await f.service.catalog(1), byId = new Map(view.entries.map(entry => [entry.id, entry]));
  assert.equal(byId.size, 3);
  assert.deepEqual(byId.get(onlyMock), { id: onlyMock, state: "needs-check" });
  assert.equal(byId.get(onlyLocal)?.state, "local-recorded");
  assert.equal(byId.get(taskId)?.state, "mock-recorded");
  await writeFile(join(f.bridge, "mock-drive", taskId, "inputs", "sample.json"), '{"probe_id":"changed"}\n');
  assert.equal((await f.service.catalog(1)).entries.find(entry => entry.id === taskId)?.state, "mock-recorded");
  await assert.rejects(f.service.status(taskId), /size differs/);
  await writeFile(join(f.bridge, "mock-drive", taskId, "manifest.json"), "{}\n");
  assert.deepEqual((await f.service.catalog(1)).entries.find(entry => entry.id === taskId), { id: taskId, state: "needs-check" });
}));

test("the catalog pages bounded groups in most-recent storage order", () => fixture(async f => {
  const local = join(f.bridge, "local");
  await mkdir(local);
  for (let i = 0; i < 21; i++) {
    const path = join(local, "INCOMPLETE-" + i);
    const modified = new Date(Date.UTC(2026, 9, 1) + i * 1000);
    await mkdir(path); await utimes(path, modified, modified);
  }
  const first = await f.service.catalog(1), next = await f.service.catalog(2);
  assert.equal(first.more, true); assert.equal(first.entries.length, 20);
  assert.deepEqual(first.entries[0], { id: "INCOMPLETE-20", state: "needs-check" });
  assert.equal(next.more, false); assert.deepEqual(next.entries, [{ id: "INCOMPLETE-0", state: "needs-check" }]);
  await assert.rejects(f.service.catalog(0), /invalid catalog page/);
}));

test("the responsive view and downloads require the existing cookie, reject mutations, and expose only verified inputs", () => fixture(async f => {
  const status = await f.service.prepare(contract, f.source);
  assert.ok(status);
  let reads = 0;
  const route = createFileBridgeHttp(f.service, { token: "fixture-cookie" }, async manifest => {
    reads++;
    assert.equal(manifest.task_id, taskId);
    return { needsCheck: true, entries: [
      { folderId: "fixture_verified", mode: "google-drive", verifiedAt: "2026-11-06T00:00:00.000Z", files: [] },
      { folderId: "fixture_simulated", mode: "simulated", verifiedAt: "2026-11-06T00:00:01.000Z", files: [] },
    ] };
  });
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).then(found => {
    if (!found) { res.writeHead(404); res.end(); }
  }); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address(); assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`, page = `/file-bridge?task=${taskId}`;
    const input = `/api/file-bridge/input?task=${taskId}&artifact=${status.manifest.artifacts[0]!.artifact_id}`;
    const headers = { Cookie: "ebi_auth=fixture-cookie" };
    assert.equal((await fetch(origin + page, { redirect: "manual" })).status, 302);
    assert.equal((await fetch(origin + input)).status, 401);
    assert.equal(reads, 0);
    assert.equal((await fetch(origin + page, { headers, method: "POST" })).status, 405);
    assert.equal((await fetch(origin + page + "&task=" + taskId, { headers })).status, 400);
    assert.equal((await fetch(origin + "/file-bridge?page=0", { headers })).status, 400);
    assert.equal((await fetch(origin + "/file-bridge?page=51", { headers })).status, 400);
    assert.equal((await fetch(origin + "/file-bridge?page=2&task=" + taskId, { headers })).status, 400);
    const login = await fetch(origin + "/file-bridge?page=2", { redirect: "manual" });
    assert.equal(login.headers.get("location"), "/login?returnTo=%2Ffile-bridge%3Fpage%3D2");
    const list = await fetch(origin + "/file-bridge", { headers });
    assert.equal(list.status, 200);
    const listing = await list.text();
    assert.ok(listing.includes("保存済みの資料タスク") && listing.includes(`href="${page}"`) && listing.includes("sample-project"));
    assert.ok(!listing.includes("INPUTS_READY") && !listing.includes("解析/sample.md"));
    assert.equal(reads, 0);
    assert.doesNotMatch(taskPageHtml(), /href="\/file-bridge"/);
    assert.match(taskPageHtml(false, false, true), /href="\/file-bridge"/);
    const view = await fetch(origin + page, { headers });
    assert.equal(view.status, 200); assert.equal(view.headers.get("cache-control"), "no-store");
    const html = await view.text();
    for (const text of ["viewport", "Mock Drive", "INPUTS_READY", "保存ログ", "sample.json", "解析/sample.md", "SHA-256"]) assert.ok(html.includes(text));
    assert.equal(reads, 1);
    assert.match(html, /実Driveの照合記録/);
    assert.match(html, /https:\/\/drive\.google\.com\/drive\/folders\/fixture_verified/);
    assert.match(html, /Museに渡す依頼文/);
    assert.match(html, /模擬Drive APIの照合記録/);
    assert.match(html, /確認が必要な転送記録/);
    assert.doesNotMatch(html, /fixture_simulated/);
    const download = await fetch(origin + input, { headers });
    assert.equal(download.status, 200); assert.match(download.headers.get("content-disposition") ?? "", /^attachment/);
    assert.equal(await download.text(), '{"probe_id":"example"}\n');
    assert.equal((await fetch(origin + input.replace(/artifact-[a-f0-9]+/, "artifact-" + "0".repeat(64)), { headers })).status, 404);
    await writeFile(join(f.bridge, "mock-drive", taskId, "manifest.json"), "{}\n");
    const held = await fetch(origin + page, { headers });
    assert.equal(held.status, 409);
    const heldHtml = await held.text();
    assert.match(heldHtml, /保存内容を照合できません。/);
    assert.match(heldHtml, /資料タスク一覧に戻る/);
    assert.doesNotMatch(heldHtml, /INPUTS_READY|manifest fields/);
  } finally { await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done())); }
}));

test("the optional File Bridge web picker reviews and saves only the previewed local files", () => fixture(async f => {
  await mkdir(join(f.source, ".git"));
  await writeFile(join(f.source, ".git", "hidden.md"), "hidden");
  await writeFile(join(f.source, "credentials.json"), "{}");
  await writeFile(join(f.source, "danger.md"), "api_key=synthetic-sensitive-value");
  await symlink(f.bridge, join(f.source, "junction"), "junction");
  const auth = { token: "fixture-cookie" };
  const disabled = createFileBridgeHttp(f.service, auth);
  const enabled = createFileBridgeHttp(f.service, auth, undefined, undefined, f.source);
  let route = disabled;
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).then(found => {
    if (!found) { res.writeHead(404); res.end(); }
  }); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address(); assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port, path = "/file-bridge/new", task = "/file-bridge?task=" + taskId;
    const headers = { Cookie: "ebi_auth=fixture-cookie" };
    const selected = new URLSearchParams({ taskId, projectId: "sample-project", sourceVersion: "local-v1", objective: "確認する\r\n<sample>" });
    selected.append("file", "解析/sample.md");
    selected.append("file", "sample.json");
    const post = (body: URLSearchParams, posted: HeadersInit = { ...headers, Origin: origin }) =>
      fetch(origin + path, { method: "POST", body, headers: posted, redirect: "manual" });
    const withApproval = (approval: string) => { const body = new URLSearchParams(selected); body.set("approval", approval); return body; };
    const approvalFrom = (html: string) => {
      const match = /name="approval" value="([a-f0-9]{64}[.][a-f0-9]{64})"/.exec(html);
      assert.ok(match); return match[1]!;
    };
    assert.equal((await fetch(origin + path, { headers })).status, 404);
    assert.doesNotMatch(await (await fetch(origin + "/file-bridge", { headers })).text(), /資料を準備する/);
    route = enabled;
    const login = await fetch(origin + path + "?task=" + taskId, { redirect: "manual" });
    assert.equal(login.status, 302);
    assert.equal(loginReturnTo(path + "?task=" + taskId), path + "?task=" + taskId);
    assert.equal(loginReturnTo("/file-bridge?page=2"), "/file-bridge?page=2");
    for (const invalid of [path + "?page=2", path + "?task=A&task=B", path + "?next=https://elsewhere.invalid", "/file-bridge?page=51"])
      assert.equal(loginReturnTo(invalid), "/");
    assert.equal((await post(selected, { Origin: origin })).status, 401);
    assert.equal((await post(selected, { ...headers, Origin: "https://foreign.invalid" })).status, 403);
    assert.equal((await fetch(origin + path + "?task=A&task=B", { headers })).status, 400);

    assert.match(await (await fetch(origin + task, { headers })).text(), new RegExp(path + "[?]task=" + taskId));
    const task3Id = "abcdefab-cdef-4abc-8def-abcdefabcdef";
    assert.ok(task3PlanPageHtml(task3Id, false, true).includes("/file-bridge?task=" + task3Id));
    assert.ok(!task3PlanPageHtml(task3Id).includes("/file-bridge?task=" + task3Id));
    const form = await fetch(origin + path + "?task=" + taskId, { headers });
    assert.equal(form.status, 200);
    const picker = await form.text();
    assert.match(picker, /name="taskId" value="MUSE-TEST-01"/);
    assert.match(picker, /value="解析\/sample.md"/);
    assert.match(picker, /value="sample.json"/);
    assert.doesNotMatch(picker, /credentials.json|hidden.md|junction|synthetic-sensitive-value/);

    const bad = new URLSearchParams(selected); bad.set("file", "../sample.json");
    assert.equal((await post(bad)).status, 409);
    const sensitive = new URLSearchParams(selected); sensitive.set("file", "danger.md");
    const refused = await post(sensitive);
    assert.equal(refused.status, 409);
    assert.doesNotMatch(await refused.text(), /synthetic-sensitive-value/);
    const duplicate = new URLSearchParams(selected); duplicate.append("taskId", taskId);
    assert.equal((await post(duplicate)).status, 400);
    assert.equal((await post(withApproval("0".repeat(64) + "." + "0".repeat(64)))).status, 409);
    const preview = await post(selected);
    assert.equal(preview.status, 200);
    const html = await preview.text(), approval = approvalFrom(html);
    assert.match(html, /選んだ資料/);
    assert.match(html, /SHA-256 [a-f0-9]{64}/);
    assert.match(html, /&lt;sample&gt;/);
    assert.doesNotMatch(html, /unselected.txt|<sample>/);
    assert.deepEqual(await readdir(f.bridge), []);
    const amended = withApproval(approval); amended.set("objective", "違う依頼");
    assert.equal((await post(amended)).status, 409);
    await writeFile(join(f.source, "sample.json"), '{"changed":true}');
    assert.equal((await post(withApproval(approval))).status, 409);
    assert.deepEqual(await readdir(f.bridge), []);
    const fresh = approvalFrom(await (await post(selected)).text());
    const save = await post(withApproval(fresh));
    assert.equal(save.status, 303);
    assert.equal(save.headers.get("location"), task);
    const saved = await f.service.status(taskId);
    assert.equal(saved?.state, "INPUTS_READY");
    assert.deepEqual(saved?.manifest.artifacts.map(item => item.source_path), ["sample.json", "解析/sample.md"]);
    assert.equal((await post(withApproval(fresh))).status, 303);
    assert.deepEqual(await f.service.status(taskId), saved);
  } finally { await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done())); }
}));

test("Muse paste requires same-origin authentication and an exact task and input binding, preserves original text, and deduplicates saves", () => fixture(async f => {
  const saved = await f.service.prepare(contract, f.source);
  assert.ok(saved);
  const results = new FileBridgeMuseResults(f.bridge), manifest = saved.manifest, manifestHash = museManifestHash(manifest);
  const route = createFileBridgeHttp(f.service, { token: "fixture-cookie" }, undefined, results);
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).then(found => {
    if (!found) { res.writeHead(404); res.end(); }
  }); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address(); assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`, endpoint = `${origin}/api/file-bridge/muse-result?task=${taskId}`;
    const detail = `${origin}/file-bridge?task=${taskId}`;
    const answer = { ...museResultTemplate(manifest), findings: ['原文と <script>alert("fixture")</script>'],
      evidence_refs: ["inputs/sample.json"], unresolved_questions: ["実アカウントの接続"] };
    const raw = JSON.stringify(answer, null, 2) + "\n";
    const headers = { Cookie: "ebi_auth=fixture-cookie", Origin: origin };
    const post = (body: string, suppliedHeaders = headers, hash = manifestHash) => fetch(endpoint, { method: "POST", headers: suppliedHeaders,
      body: new URLSearchParams({ manifest: hash, result: body }), redirect: "manual" });
    assert.equal((await post(raw, { Cookie: "", Origin: origin })).status, 401);
    assert.equal((await post(raw, { ...headers, Origin: "https://outside.invalid" })).status, 403);
    assert.equal((await post(raw, { ...headers, Origin: "null" })).status, 403);
    assert.equal((await post(raw, headers, "0".repeat(64))).status, 409);
    assert.equal((await post(JSON.stringify({ ...answer, task_id: "OTHER-TASK" }))).status, 422);
    const mismatch = await post(JSON.stringify({ ...answer, input_sha256: answer.input_sha256.map(() => "0".repeat(64)) }));
    assert.equal(mismatch.status, 422);
    assert.match(await mismatch.text(), /回答の入力資料IDまたはSHA-256が一致しません。/);
    assert.equal((await post("x".repeat(24_577))).status, 413);
    assert.deepEqual(await results.list(manifest), { entries: [], needsCheck: false });
    const response = await post(raw);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), `/file-bridge?task=${taskId}#bridge-muse`);
    const reordered = JSON.stringify({ ...answer, input_artifact_ids: [...answer.input_artifact_ids].reverse(), input_sha256: [...answer.input_sha256].reverse() });
    for (const duplicate of await Promise.all([post(reordered), post(reordered)])) assert.equal(duplicate.status, 303);
    const reopened = await new FileBridgeMuseResults(f.bridge).list(manifest);
    assert.equal(reopened.entries.length, 1);
    assert.equal(reopened.entries[0]!.raw, raw);
    assert.deepEqual(reopened.entries[0]!.response, answer);
    assert.equal(reopened.entries[0]!.origin, "manual-paste");
    const html = await (await fetch(detail, { headers })).text();
    assert.match(html, /手動取り込み・出所未確認/);
    assert.match(html, /取り込んだ原文/);
    assert.match(html, /&lt;script&gt;alert/);
    assert.doesNotMatch(html, /<script>alert/);
    await writeFile(join(f.bridge, ".muse-results", taskId, reopened.entries[0]!.id + ".json"), '{"raw":"altered"}\n');
    assert.deepEqual(await results.list(manifest), { entries: [], needsCheck: true });
  } finally { await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done())); }
}));

test("the mobile gateway saves and reopens a manifest-pinned Muse answer without broadening the PC routes", () => fixture(async f => {
  const saved = await f.service.prepare(contract, f.source); assert.ok(saved);
  const results = new FileBridgeMuseResults(f.bridge), manifest = saved.manifest, manifestHash = museManifestHash(manifest);
  const token = "synthetic-mobile-core", owner = "owner_" + "m".repeat(32);
  const route = createFileBridgeHttp(f.service, { token }, undefined, results, undefined, undefined, true);
  const core = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).then(found => {
    if (!found) { res.writeHead(404); res.end(); }
  }); });
  let handler: ReturnType<typeof createMobileTaskGateway>;
  const gateway = createServer((req, res) => void handler(req, res));
  await new Promise<void>(done => core.listen(0, "127.0.0.1", done));
  await new Promise<void>(done => gateway.listen(0, "127.0.0.1", done));
  try {
    const address = gateway.address(), coreAddress = core.address();
    assert.ok(address && typeof address === "object" && coreAddress && typeof coreAddress === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    handler = createMobileTaskGateway(origin, `http://127.0.0.1:${coreAddress.port}`, owner, token);
    const login = await fetch(origin + "/login", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ token: owner }) });
    const headers = { Origin: origin, Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    const detail = await fetch(origin + `/file-bridge?task=${taskId}`, { headers });
    assert.equal(detail.headers.get("referrer-policy"), "same-origin");
    const endpoint = `${origin}/api/file-bridge/muse-result?task=${taskId}`;
    const answer = { ...museResultTemplate(manifest), findings: ['スマホからの合成回答 <script>alert("fixture")</script>'], evidence_refs: ["inputs/sample.json"] };
    const raw = JSON.stringify(answer, null, 2) + "\n";
    assert.ok(Buffer.byteLength(raw) > 512);
    const post = (body: string, hash = manifestHash) => fetch(endpoint, { method: "POST", headers, redirect: "manual", body: new URLSearchParams({ manifest: hash, result: body }) });
    assert.equal((await post(raw, "0".repeat(64))).status, 409);
    const invalid = await post(JSON.stringify({ ...answer, task_id: "OTHER-TASK" }));
    assert.equal(invalid.status, 422);
    const errorPage = await invalid.text();
    assert.equal(invalid.headers.get("referrer-policy"), "same-origin");
    assert.match(errorPage, /回答のタスクIDが一致しません/);
    assert.doesNotMatch(errorPage, /href="\/planning"/);
    assert.ok(errorPage.includes("&lt;script&gt;"));
    assert.deepEqual(await results.list(manifest), { entries: [], needsCheck: false });
    for (let i = 0; i < 2; i++) {
      const response = await post(raw); assert.equal(response.status, 303);
      assert.equal(response.headers.get("location"), `/file-bridge?task=${taskId}#bridge-muse`);
      assert.equal(response.headers.get("set-cookie"), null);
      const html = await (await fetch(origin + response.headers.get("location"), { headers })).text();
      assert.match(html, /手動取り込み・出所未確認/); assert.match(html, /&lt;script&gt;alert/);
      assert.doesNotMatch(html, /<script>alert/);
    }
    const reopened = await new FileBridgeMuseResults(f.bridge).list(manifest);
    assert.equal(reopened.entries.length, 1); assert.equal(reopened.entries[0]!.raw, raw);
    const inbox=await fetch(origin+"/file-bridge",{headers});assert.equal(inbox.status,200);
    const inboxHtml=await inbox.text();
    assert.match(inboxHtml,/<h1>Muse回答<\/h1>/);assert.match(inboxHtml,/スマホからの合成回答/);
    assert.match(inboxHtml,/<details open>/);assert.match(inboxHtml,/手動取り込み・出所未確認/);
    assert.doesNotMatch(inboxHtml,/<form|<textarea|<script>alert/);
    assert.deepEqual(await results.list(manifest),reopened,"opening the inbox must preserve saved replies");
    assert.deepEqual(await f.service.status(taskId), saved);
    assert.equal((await fetch(origin + "/file-bridge/new", { headers })).status, 404);
    assert.equal((await fetch(origin + "/file-bridge/drive?task=" + taskId, { headers })).status, 404);
  } finally {
    gateway.closeAllConnections(); core.closeAllConnections();
    await Promise.all([gateway, core].map(server => new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done()))));
  }
}));

test("the sample CLI and Muse form check the two source readbacks independently without including their values in the handoff", () => fixture(async f => {
  const demo = join(f.source, "muse-probe"), bridge = join(demo, "bridge");
  const script = fileURLToPath(new URL("../scripts/negi-file-bridge.ts", import.meta.url));
  const cli = (...args: string[]) => promisify(execFile)(process.execPath, ["--import", "tsx", script, ...args]);
  await cli("sample", demo);
  const service = new TransferService(bridge), id = "MUSE-PROBE-001", saved = await service.status(id);
  assert.ok(saved);
  const local = join(bridge, "local", id);
  const instructions = await readFile(join(local, "instructions.md"), "utf8");
  const json = await readFile(join(local, "inputs", "sample.json"), "utf8");
  const mdCode = /^instructions_probe: (NEGI-MD-[a-f0-9]{32})$/m.exec(instructions)?.[1];
  const jsonCode: string = JSON.parse(json).probe_id;
  assert.ok(mdCode); assert.match(jsonCode, /^NEGI-JSON-[a-f0-9]{32}$/);
  assert.ok(!instructions.includes(jsonCode) && !json.includes(mdCode));

  const manifest = saved.manifest, manifestHash = museManifestHash(manifest);
  const readback = async () => JSON.parse((await cli("muse-probe-status", id, bridge)).stdout);
  assert.deepEqual((await readback()).observations, []);
  const route = createFileBridgeHttp(service, { token: "probe-cookie" }, async () => ({ needsCheck: false, entries: [
    { mode: "google-drive", folderId: "test_fixture", verifiedAt: "2026-11-06T01:00:00.000Z", files: [] },
  ] }), new FileBridgeMuseResults(bridge));
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address(); assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`, headers = { Cookie: "ebi_auth=probe-cookie", Origin: origin };
    const detail = async () => (await fetch(`${origin}/file-bridge?task=${id}`, { headers })).text();
    const firstPage = await detail();
    assert.match(firstPage, /Museに渡す依頼文[\s\S]*instructions\.md = 読み取った値[\s\S]*inputs\/sample\.json = 読み取った probe_id/);
    assert.ok(!firstPage.includes(mdCode) && !firstPage.includes(jsonCode));

    const md = `instructions.md = ${mdCode}`, sample = `inputs/sample.json = ${jsonCode}`;
    for (const evidence_refs of [[md], [md, `inputs/sample.json = ${mdCode}`], [md, sample], [md, md, sample]]) {
      const result = JSON.stringify({ ...museResultTemplate(manifest), findings: ["合成試験の回答"], evidence_refs });
      const response = await fetch(`${origin}/api/file-bridge/muse-result?task=${id}`, { method: "POST", headers, redirect: "manual",
        body: new URLSearchParams({ manifest: manifestHash, result }) });
      assert.equal(response.status, 303);
    }
    const reopened = await new FileBridgeMuseResults(bridge).list(manifest);
    assert.deepEqual(reopened.entries.find(entry => entry.response.evidence_refs.length === 1)?.probe, { instructions: "matched", json: "not-reported" });
    assert.deepEqual(reopened.entries.find(entry => entry.response.evidence_refs.includes(`inputs/sample.json = ${mdCode}`))?.probe,
      { instructions: "matched", json: "mismatch" });
    assert.deepEqual(reopened.entries.find(entry => entry.response.evidence_refs.length === 2 && entry.response.evidence_refs.includes(sample))?.probe,
      { instructions: "matched", json: "matched" });
    assert.deepEqual(reopened.entries.find(entry => entry.response.evidence_refs.length === 3)?.probe, { instructions: "mismatch", json: "matched" });
    const html = await detail();
    assert.match(html, /手動取り込み・出所未確認/);
    assert.match(html, /M-03 依頼書 · 検証値が一致/);
    assert.match(html, /M-04 JSON · 検証値の報告なし/);
    assert.match(html, /M-04 JSON · 検証値が不一致/);
    const matched = reopened.entries.find(entry => entry.probe?.instructions === "matched" && entry.probe.json === "matched")!;
    const driveBytes = Buffer.from(JSON.stringify(matched.response, null, 2) + "\n");
    const drive = { fileId: "fixture_probe_answer", version: "2", sha256: createHash("sha256").update(driveBytes).digest("hex") };
    const recovered = await new FileBridgeMuseResults(bridge).importDrive(id, manifestHash, driveBytes, drive, true);
    assert.equal(recovered.id, matched.id);
    const observed = await readback();
    assert.equal(observed.manifest_sha256, manifestHash);
    assert.equal(observed.needs_check, false);
    assert.deepEqual(observed.observations.map(({ instructions, json }: { instructions: string; json: string }) => `${instructions}/${json}`).sort(),
      ["matched/matched", "matched/mismatch", "matched/not-reported", "mismatch/matched"]);
    assert.deepEqual(observed.observations.find((row: { result_id: string }) => row.result_id === matched.id)?.drive_observations,
      [{ origin: "simulated-drive-return", recorded_at: recovered.recordedAt, ...drive }]);
    assert.ok(observed.observations.every((row: { producer_verified: boolean }) => row.producer_verified === false));
    assert.ok(!JSON.stringify(observed).includes(mdCode) && !JSON.stringify(observed).includes(jsonCode));

    await writeFile(join(local, "instructions.md"), instructions.replace(mdCode, jsonCode));
    const altered = await new FileBridgeMuseResults(bridge).list(manifest);
    assert.equal(altered.needsCheck, true);
    assert.equal(altered.entries.length, 4);
    assert.ok(altered.entries.every(entry => entry.probe === undefined));
    await assert.rejects(readback(), /File Bridge:/);
  } finally { await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done())); }
}));
