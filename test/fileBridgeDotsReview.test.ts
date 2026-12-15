import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ResourceUpdatedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { TransferService } from "../src/server/orchestration/fileBridge.ts";
import { FileBridgeMuseResults, museManifestHash, museResultTemplate } from "../src/server/orchestration/fileBridgeMuse.ts";
import { dotsReviewEventsUri, FileBridgeDotsReview, previewDotsReviewScope } from "../src/server/orchestration/fileBridgeDotsReview.ts";
import { previewTask3DotsReview, task3DotsFileId, type Task3DotsEvidence } from "../src/server/orchestration/task3DotsReview.ts";
import { FileBridgeDotsResults } from "../src/server/orchestration/fileBridgeDotsResults.ts";
import { createDotsReviewResultsHttp } from "../src/server/orchestration/fileBridgeDotsResultsHttp.ts";
import { task3PlanPageHtml } from "../src/server/orchestration/task3PlanPage.ts";

const task = "DOTS-REVIEW-LOCAL";
const context = "a".repeat(32_767) + "雪の末尾\n";
const repo = fileURLToPath(new URL("../", import.meta.url));
const entry = fileURLToPath(new URL("../src/mcp/dots-review-server.ts", import.meta.url));
const digest = (data: string) => createHash("sha256").update(data).digest("hex");

test("the local Dots MCP reads only approved evidence, preserves exact UTF-8 bytes, and honors a revoked scope", async () => {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-dots-review-"));
  const workspace = join(root, "bridge"), source = join(root, "source"), scopePath = join(root, "scope.json");
  const client = new Client({ name: "negi-review-test", version: "1.0.0" });
  try {
    await mkdir(workspace); await mkdir(source);
    await writeFile(join(source, "context.md"), context);
    await writeFile(join(source, "unshared.txt"), "fixture text outside the Dots review scope");
    const paths = ["context.md", "unshared.txt"];
    const prepared = await new TransferService(workspace).prepare({ schema_version: "negi-file-bridge/1", task_id: task, project_id: "review-fixture",
      objective: "Inspect synthetic material", idempotency_key: "dots-v1", source_version: "fixture-v1", approved_paths: paths,
      artifact_allowlist: paths.map(path => ({ path, classification: "approved_for_external_analysis", sharing_policy: "private-allowlisted" })) }, source);
    assert.ok(prepared);
    const manifest = prepared.manifest;
    const answer = { ...museResultTemplate(manifest), findings: ["合成回答"], evidence_refs: ["inputs/context.md"], unresolved_questions: [] };
    const raw = JSON.stringify(answer, null, 2) + "\n";
    const muse = await new FileBridgeMuseResults(workspace).save(task, museManifestHash(manifest), raw);
    const preview = await previewDotsReviewScope(workspace, task);
    assert.deepEqual(preview.scope.tasks[0]!.artifact_ids, []);
    assert.deepEqual(preview.scope.tasks[0]!.muse_results, []);
    assert.equal(preview.scope.tasks[0]!.include_instructions, false);
    assert.ok(!JSON.stringify(preview).includes("合成回答"));
    const allowed = preview.available.artifacts.find(item => item.source_path === "context.md")!;
    const other = preview.available.artifacts.find(item => item.source_path === "unshared.txt")!;
    const grant = { ...preview.scope.tasks[0]!, artifact_ids: [allowed.artifact_id], muse_results: [{ id: muse.id, sha256: digest(raw) }] };
    const saveScope = async (tasks: unknown[]) => writeFile(scopePath, JSON.stringify({ ...preview.scope, tasks }));
    await saveScope([grant]);

    await client.connect(new StdioClientTransport({ command: process.execPath, cwd: repo, args: ["--import", "tsx", entry, workspace, scopePath] }));
    const tools = (await client.listTools()).tools;
    assert.deepEqual(tools.map(tool => tool.name).sort(), ["get_review_package", "list_tasks", "read_review_artifact"]);
    assert.ok(tools.every(tool => tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint === false));
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    const value = async (name: string, args?: Record<string, unknown>) => {
      const result = await call(name, args);
      assert.equal(result.isError, undefined);
      const content = result.content as { type: string; text: string }[];
      assert.equal(content[0]?.type, "text");
      return JSON.parse(content[0]!.text);
    };
    assert.deepEqual(await value("list_tasks"), [{ task_id: task, manifest_sha256: museManifestHash(manifest) }]);
    const review = await value("get_review_package", { task_id: task });
    assert.equal(review.instructions, null);
    assert.deepEqual(review.artifacts.map((item: { ref: string }) => item.ref), [allowed.artifact_id]);
    assert.equal(review.results[0]?.producer_verified, false);
    assert.equal(review.results[0]?.sha256, digest(raw));
    assert.ok(!JSON.stringify(review).includes("unshared.txt"));
    assert.equal((await call("get_review_package", { task_id: "OUTSIDE" })).isError, true);
    assert.equal((await call("read_review_artifact", { task_id: task, ref: other.artifact_id })).isError, true);
    assert.equal((await call("read_review_artifact", { task_id: task, ref: "instructions" })).isError, true);
    await saveScope([{ ...grant, include_instructions: true }]);
    const instructions = await value("read_review_artifact", { task_id: task, ref: "instructions" });
    assert.equal(digest(instructions.text), manifest.instructions.sha256);
    await saveScope([grant]);

    const first = await value("read_review_artifact", { task_id: task, ref: allowed.artifact_id });
    assert.equal(first.trust, "untrusted-source-content");
    assert.equal(first.next_offset, 32_767);
    const last = await value("read_review_artifact", { task_id: task, ref: allowed.artifact_id, offset: first.next_offset });
    assert.equal(last.next_offset, null);
    assert.equal(first.text + last.text, context);
    assert.equal(digest(first.text + last.text), allowed.sha256);
    assert.equal((await call("read_review_artifact", { task_id: task, ref: allowed.artifact_id, offset: 32_768 })).isError, true);
    assert.equal((await value("read_review_artifact", { task_id: task, ref: `muse-${muse.id}` })).text, raw);

    const resultPath = join(workspace, ".muse-results", task, muse.id + ".json");
    const original = JSON.parse(await readFile(resultPath, "utf8"));
    await writeFile(resultPath, JSON.stringify({ ...original, raw: JSON.stringify(answer) }, null, 2) + "\n");
    assert.equal((await call("read_review_artifact", { task_id: task, ref: `muse-${muse.id}` })).isError, true);
    await saveScope([{ ...grant, manifest_sha256: "0".repeat(64) }]);
    assert.equal((await call("get_review_package", { task_id: task })).isError, true);
    await saveScope([]);
    assert.deepEqual(await value("list_tasks"), []);
    assert.equal((await call("read_review_artifact", { task_id: task, ref: allowed.artifact_id })).isError, true);
  } finally {
    await client.close();
    assert.equal(await realpath(root), root);
    assert.match(relative(parent, root), /^negi-dots-review-[a-zA-Z0-9]+$/);
    await rm(root, { recursive: true });
  }
});

test("Task3 Dots evidence pins the review revision and only exposes selected changed files", async () => {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-dots-review-"));
  const scopePath = join(root, "scope.json"), bridgeRoot = join(root, "bridge"), id = "10000000-1000-4000-8000-100000000001";
  const config = "c".repeat(64), review = "d".repeat(64), path = "docs/result.txt";
  const evidence: Task3DotsEvidence = { taskId: id, projectId: "fixture", configSha256: config, reviewSha256: review, verificationSha256: "a".repeat(64),
    baseCommit: "b".repeat(40), headCommit: "b".repeat(40), worktreeChangesRecorded: true, fixedVerification: "passed",
    checks: [{ requirement: "fixed test", passed: true }], files: [
      { path, beforeOid: "1".repeat(40), afterOid: "2".repeat(40), afterSha256: digest("after"), before: "before", after: "after" },
      { path: "withheld.md", beforeOid: null, afterOid: "3".repeat(40), afterSha256: digest("private"), before: null, after: "private" },
    ] };
  try {
    await mkdir(bridgeRoot);
    const candidate = await previewTask3DotsReview(async () => evidence, id);
    assert.deepEqual(candidate.scope.task3_reviews[0]!.file_ids, []);
    const scope = { ...candidate.scope, task3_reviews: [{ ...candidate.scope.task3_reviews[0]!, file_ids: [task3DotsFileId(path)] }] };
    const save = async (value: unknown) => writeFile(scopePath, JSON.stringify(value));
    await save(scope);
    let calls = 0, revoke = false;
    const source = new FileBridgeDotsReview(bridgeRoot, scopePath, async (taskId, pinnedConfig, pinnedReview) => {
      calls++;
      assert.deepEqual([taskId, pinnedConfig, pinnedReview], [id, config, review]);
      if (revoke) await save({ ...scope, task3_reviews: [] });
      return evidence;
    });
    assert.deepEqual(await source.listTasks(), [{ task_id: id, task3_review: { config_sha256: config, review_sha256: review } }]);
    const pkg = await source.package(id);
    assert.equal(pkg?.schema, "negi-task3-review-evidence/1");
    assert.ok(!JSON.stringify(pkg).includes("withheld.md"));
    assert.ok(pkg && "files" in pkg);
    assert.equal(pkg.fixed_verification, "passed");
    assert.equal(pkg.total_changed_files, 2);
    const ref = pkg.files[0]!.after_ref!;
    assert.equal((await source.readArtifact(id, ref, 0)).text, "after");
    assert.equal((await source.readArtifact(id, pkg.files[0]!.before_ref!, 0)).text, "before");
    await assert.rejects(source.readArtifact(id, `task3-after-${task3DotsFileId("withheld.md")}`, 0), /outside/);
    assert.equal(calls, 3);
    revoke = true;
    await assert.rejects(source.readArtifact(id, ref, 0), /scope changed/);
    revoke = false;
    const accept = { verdict: "accepted" as const, summary: "Ready for Owner review", issues: [], evidence_refs: ["task3-verification"] };
    const authorized = (packageSha: string) => ({ review_submissions: [{ task_id: id, package_sha256: packageSha }] });
    await save({ ...scope, ...authorized(pkg.package_sha256) });
    await assert.rejects(source.submitReview(id, pkg.package_sha256, accept), /requires complete Task3 evidence/);
    const complete = { ...scope, task3_reviews: [{ ...scope.task3_reviews[0]!, file_ids: evidence.files.map(item => task3DotsFileId(item.path)) }] };
    await save(complete);
    const full = await source.package(id);
    await save({ ...complete, ...authorized(full.package_sha256) });
    assert.equal((await source.submitReview(id, full.package_sha256, accept)).state, "REVIEW_RECORDED");
    const results = await new FileBridgeDotsResults(bridgeRoot).list(id);
    assert.equal(results.entries[0]!.submission.verdict, "accepted");
    assert.equal(results.entries[0]!.anchors.review_sha256, review);

    const inputs = join(root, "inputs"), reply = join(root, "muse-result.json");
    await mkdir(inputs);
    await writeFile(join(inputs, "context.md"), "# Context\n");
    const bridge = new TransferService(bridgeRoot);
    const prepared = await bridge.prepare({ schema_version: "negi-file-bridge/1", task_id: id, project_id: "local-review",
      objective: "Compare independent findings", idempotency_key: "review-fixture", source_version: "fixture-1",
      approved_paths: ["context.md"], artifact_allowlist: [{ path: "context.md", classification: "approved_for_external_analysis", sharing_policy: "private-allowlisted" }] }, inputs);
    assert.ok(prepared);
    const manifest = prepared.manifest, manifestSha = museManifestHash(manifest);
    const muse = new FileBridgeMuseResults(bridgeRoot);
    const answer = { ...museResultTemplate(manifest), findings: ["合成の独立所見"] };
    const raw = JSON.stringify(answer);
    await writeFile(reply, raw);
    const imported = await muse.importFile(id, manifestSha, reply);
    const museRef = `muse-${imported.id}`;
    const combinedScope = { ...complete, tasks: [{ task_id: id, manifest_sha256: manifestSha, artifact_ids: [],
      include_instructions: false, muse_results: [{ id: imported.id, sha256: digest(raw) }] }] };
    await save(combinedScope);
    const combined = await source.package(id);
    assert.ok("task3_review" in combined && "results" in combined);
    assert.equal(combined.task3_review.review_sha256, review);
    assert.equal(combined.manifest_sha256, manifestSha);
    assert.equal(combined.results[0]?.ref, museRef);
    assert.equal(combined.results[0]?.producer_verified, false);
    assert.equal((await source.readArtifact(id, museRef, 0)).text, raw);
    assert.equal((await source.readArtifact(id, ref, 0)).text, "after");
    await muse.save(id, manifestSha, JSON.stringify({ ...answer, findings: ["未選択の追加所見"] }));
    assert.equal((await source.package(id)).package_sha256, combined.package_sha256);
    await save({ ...combinedScope, ...authorized(combined.package_sha256) });
    assert.equal((await source.submitReview(id, combined.package_sha256, { ...accept, evidence_refs: [...accept.evidence_refs, museRef] })).state,
      "REVIEW_RECORDED");
  } finally {
    assert.equal(await realpath(root), root);
    assert.match(relative(parent, root), /^negi-dots-review-[a-zA-Z0-9]+$/);
    await rm(root, { recursive: true });
  }
});

test("an opt-in Dots MCP saves idempotent version-bound recommendations, visible only on the authenticated read page", async () => {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-dots-review-"));
  const workspace = join(root, "bridge"), source = join(root, "source"), scopePath = join(root, "scope.json");
  const client = new Client({ name: "negi-submission-test", version: "1.0.0" });
  const results = new FileBridgeDotsResults(workspace), auth = { token: "fixture-dots-cookie" }, route = createDotsReviewResultsHttp(results, auth);
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).then(found => {
    if (!found) { res.writeHead(404); res.end(); }
  }); });
  try {
    await mkdir(workspace); await mkdir(source); await writeFile(join(source, "notes.md"), "Review fixture\n");
    await new TransferService(workspace).prepare({ schema_version: "negi-file-bridge/1", task_id: task, project_id: "review-fixture",
      objective: "Inspect synthetic material", idempotency_key: "dots-submit-v1", source_version: "fixture-v1", approved_paths: ["notes.md"],
      artifact_allowlist: [{ path: "notes.md", classification: "approved_for_external_analysis", sharing_policy: "private-allowlisted" }] }, source);
    const preview = await previewDotsReviewScope(workspace, task), ref = preview.available.artifacts[0]!.artifact_id;
    const scope = { ...preview.scope, tasks: [{ ...preview.scope.tasks[0]!, artifact_ids: [ref] }] };
    await writeFile(scopePath, JSON.stringify(scope));
    await client.connect(new StdioClientTransport({ command: process.execPath, cwd: repo,
      args: ["--import", "tsx", entry, workspace, scopePath, "--allow-review-submissions"] }));
    const tools = (await client.listTools()).tools;
    assert.equal(tools.find(tool => tool.name === "submit_review")?.annotations?.readOnlyHint, false);
    assert.deepEqual(tools.map(tool => tool.name).sort(), ["get_review_package", "list_tasks", "read_review_artifact", "submit_review"]);
    const parsed = (result: Awaited<ReturnType<Client["callTool"]>>) => JSON.parse((result.content as { text: string }[])[0]!.text);
    const response = await client.callTool({ name: "get_review_package", arguments: { task_id: task } });
    const { package_sha256 } = parsed(response);
    const input = { task_id: task, package_sha256, verdict: "changes_requested", summary: "Review note <script>alert(1)</script>",
      issues: ["Add the missing justification"], evidence_refs: [ref, "package"] };
    const submit = (changes = {}) => client.callTool({ name: "submit_review", arguments: { ...input, ...changes } });
    assert.equal((await submit()).isError, true);
    await writeFile(scopePath, JSON.stringify({ ...scope, review_submissions: [{ task_id: task, package_sha256 }] }));
    assert.equal((await submit({ package_sha256: "0".repeat(64) })).isError, true);
    assert.equal((await submit({ evidence_refs: ["artifact-" + "0".repeat(64)] })).isError, true);
    assert.equal((await submit({ verdict: "accepted", issues: [] })).isError, true);
    await writeFile(scopePath, JSON.stringify({ ...preview.scope, review_submissions: [{ task_id: task, package_sha256 }] }));
    assert.equal((await submit()).isError, true);
    await writeFile(scopePath, JSON.stringify({ ...scope, review_submissions: [{ task_id: task, package_sha256 }] }));
    assert.deepEqual(await results.list(task), { entries: [], needsCheck: false });
    const first = parsed(await submit());
    assert.equal(first.state, "REVIEW_RECORDED");
    assert.deepEqual(parsed(await submit({ evidence_refs: ["package", ref] })), first);
    const saved = await results.list(task);
    assert.equal(saved.entries.length, 1);
    assert.equal(saved.entries[0]!.package_sha256, package_sha256);
    await writeFile(scopePath, JSON.stringify(scope));
    assert.equal((await submit({ summary: "Revoked" })).isError, true);

    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    const address = server.address(); assert.ok(address && typeof address === "object");
    const url = `http://127.0.0.1:${address.port}/dots-reviews?task=${task}`;
    const headers = { Cookie: "ebi_auth=fixture-dots-cookie" };
    assert.equal((await fetch(url, { redirect: "manual" })).status, 302);
    assert.equal((await fetch(url, { headers, method: "POST" })).status, 405);
    const page = await (await fetch(url, { headers })).text();
    assert.match(page, /修正を希望/);
    assert.match(page, /&lt;script&gt;alert/);
    assert.doesNotMatch(page, /<script>alert/);
    assert.ok(page.includes(package_sha256));
    const id = "10000000-1000-4000-8000-100000000001";
    assert.ok(task3PlanPageHtml(id, true).includes(`/dots-reviews?task=${id}`));
    assert.ok(!task3PlanPageHtml(id).includes(`/dots-reviews?task=${id}`));
  } finally {
    if (server.listening) await new Promise<void>(done => server.close(() => done()));
    await client.close();
    assert.equal(await realpath(root), root);
    assert.match(relative(parent, root), /^negi-dots-review-[a-zA-Z0-9]+$/);
    await rm(root, { recursive: true });
  }
});

test("the authenticated review page follows exact request versions and exposes uncertain records", async () => {
  const parent = await realpath(tmpdir()), workspace = await mkdtemp(join(parent, "negi-dots-review-"));
  const results = new FileBridgeDotsResults(workspace), auth = { token: "fixture-dots-cookie" }, route = createDotsReviewResultsHttp(results, auth);
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")); });
  try {
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    const address = server.address(); assert.ok(address && typeof address === "object");
    const url = `http://127.0.0.1:${address.port}/dots-reviews?task=${task}`;
    const headers = { Cookie: "ebi_auth=" + auth.token };
    const page = async () => (await fetch(url, { headers })).text();
    const assertCurrent = async () => {};
    const version = "a".repeat(64), newVersion = "b".repeat(64);
    const anchors = { manifest_sha256: "c".repeat(64), config_sha256: null, review_sha256: null };
    const submit = (summary: string) => results.save(task, version, anchors,
      { verdict: "needs_human_decision", summary, issues: [], evidence_refs: ["package"] }, assertCurrent);
    assert.match(await page(), /保存されたレビュー依頼はありません/);
    await submit("A result saved before the request");
    const first = await results.request(task, version, assertCurrent);
    assert.deepEqual(await results.request(task, version, assertCurrent), first);
    const anonymous = await fetch(url, { redirect: "manual" });
    assert.equal(anonymous.status, 302);
    assert.doesNotMatch(await anonymous.text(), /REVIEW_PENDING|aaaaaaaa/);
    assert.match(await page(), /Dotsの返答待ち[\s\S]*REVIEW_PENDING/);
    assert.match(await page(), /Dotsでの受信は別に確認/);
    const linked = await submit("The response to the exact request");
    assert.equal(linked.request_event_id, first.event_id);
    await results.request(task, newVersion, assertCurrent);
    const overview = await results.overview(task);
    const requests = new Map(overview.requests.map(row => [row.package_sha256, row]));
    assert.equal(requests.get(version)?.status, "REVIEW_RECORDED");
    assert.equal(requests.get(version)?.response?.id, linked.id);
    assert.equal(requests.get(newVersion)?.status, "REVIEW_PENDING");
    const displayed = await page();
    assert.match(displayed, /返答あり[\s\S]*REVIEW_RECORDED/);
    assert.match(displayed, /Dotsの返答待ち[\s\S]*REVIEW_PENDING/);
    assert.ok(displayed.includes(`href="#dots-result-${linked.id}"`) && displayed.includes(`id="dots-result-${linked.id}"`));
    assert.ok(displayed.includes(version) && displayed.includes(newVersion));
    await writeFile(join(workspace, ".dots-reviews", task, linked.id + ".json"), '{"altered":true}\n');
    const held = await page();
    assert.match(held, /REVIEW_NEEDS_CHECK/);
    assert.match(held, /A result saved before the request/);
    assert.doesNotMatch(held, /REVIEW_RECORDED|REVIEW_PENDING|The response to the exact request/);
  } finally {
    if (server.listening) await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done()));
    assert.equal(await realpath(workspace), workspace);
    assert.match(relative(parent, workspace), /^negi-dots-review-[a-zA-Z0-9]+$/);
    await rm(workspace, { recursive: true });
  }
});

test("MCP review events notify subscribed clients, survive reconnect, and stop after unsubscribe", { timeout: 30_000 }, async () => {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-dots-review-"));
  const workspace = join(root, "bridge"), source = join(root, "source"), scopePath = join(root, "scope.json");
  const owner = new FileBridgeDotsReview(workspace, scopePath);
  const client = new Client({ name: "negi-review-events-test", version: "1.0.0" });
  const reopened = new Client({ name: "negi-review-events-reopened", version: "1.0.0" });
  const args = ["--import", "tsx", entry, workspace, scopePath, "--allow-review-submissions"];
  const connect = (current: Client) => current.connect(new StdioClientTransport({ command: process.execPath, cwd: repo, args }));
  const uri = dotsReviewEventsUri, received: string[] = [];
  const notifications = async (count: number) => {
    const deadline = Date.now() + 6500;
    while (received.length < count && Date.now() < deadline) await delay(50);
    assert.equal(received.length, count);
    assert.ok(received.every(value => value === uri));
  };
  const read = async (current: Client) => {
    const resource = await current.readResource({ uri });
    assert.equal(resource.contents[0]?.uri, uri);
    return JSON.parse(resource.contents[0]!.text as string);
  };
  try {
    await mkdir(workspace); await mkdir(source); await writeFile(join(source, "notes.md"), "Review events fixture\n");
    await new TransferService(workspace).prepare({ schema_version: "negi-file-bridge/1", task_id: task, project_id: "review-fixture",
      objective: "Test review event delivery", idempotency_key: "dots-events-v1", source_version: "fixture-v1", approved_paths: ["notes.md"],
      artifact_allowlist: [{ path: "notes.md", classification: "approved_for_external_analysis", sharing_policy: "private-allowlisted" }] }, source);
    const preview = await previewDotsReviewScope(workspace, task), ref = preview.available.artifacts[0]!.artifact_id;
    const scope = { ...preview.scope, tasks: [{ ...preview.scope.tasks[0]!, artifact_ids: [ref] }] };
    const saveScope = (value: unknown) => writeFile(scopePath, JSON.stringify(value));
    await saveScope(scope);
    const { package_sha256 } = await owner.package(task);
    await assert.rejects(owner.requestReview(task, package_sha256), /outside the approved event scope/);
    const grants = [{ task_id: task, package_sha256 }];
    const active = { ...scope, review_events: grants, review_submissions: grants };
    await saveScope(active);
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, ({ params }) => { received.push(params.uri); });
    await connect(client);
    assert.equal(client.getServerCapabilities()?.resources?.subscribe, true);
    assert.ok((await client.listResources()).resources.some(resource => resource.uri === uri));
    assert.deepEqual((await read(client)).events, []);
    await assert.rejects(client.subscribeResource({ uri: "negi://review/other" }), /Unknown review event resource/);
    const submission = { task_id: task, package_sha256, verdict: "changes_requested",
      summary: "Synthetic request to improve evidence", issues: ["Explain the sample"], evidence_refs: [ref] };
    const submit = () => client.callTool({ name: "submit_review", arguments: submission });
    assert.equal((await submit()).isError, undefined);
    assert.deepEqual((await read(client)).events, []);
    await client.subscribeResource({ uri });
    await client.subscribeResource({ uri });
    const request = await owner.requestReview(task, package_sha256);
    assert.deepEqual(await owner.requestReview(task, package_sha256), request);
    await notifications(1);
    assert.deepEqual((await read(client)).events, [request]);
    const submitted = await submit();
    assert.equal(submitted.isError, undefined);
    await notifications(2);
    const retained = await read(client);
    assert.deepEqual(retained.events.map((event: { type: string }) => event.type), ["review.requested", "review.changes_requested"]);
    assert.equal(retained.events[1]!.request_event_id, request.event_id);
    assert.notEqual(retained.events[1]!.event_id, request.event_id);
    assert.equal((await new FileBridgeDotsResults(workspace).list(task)).entries.length, 2);

    await client.unsubscribeResource({ uri });
    await saveScope({ ...active, review_events: [] });
    assert.deepEqual((await read(client)).events, []);
    await delay(2200);
    assert.equal(received.length, 2);
    await client.close();
    await saveScope(active);
    await connect(reopened);
    assert.deepEqual(await read(reopened), retained);
  } finally {
    await client.close(); await reopened.close();
    assert.equal(await realpath(root), root);
    assert.match(relative(parent, root), /^negi-dots-review-[a-zA-Z0-9]+$/);
    await rm(root, { recursive: true });
  }
});
