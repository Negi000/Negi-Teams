import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTask3PlanningHttp } from "../src/server/orchestration/task3PlanningHttp.ts";
import { createMobileTaskGateway } from "../src/server/orchestration/mobileTaskGateway.ts";
import { Task3PlanningRejected, Task3PlanningService } from "../src/server/orchestration/task3PlanningService.ts";
import { loginReturnTo } from "../src/server/auth.ts";
import { tinyBridgePng } from "./helpers/fileBridgePng.ts";
import { parseTask3PlanningRequest, type Task3PlanningStatus } from "../src/shared/task3Planning.ts";

test("planning identifies a different Windows volume before submitting an edit", async () => {
  const setupRoot = await mkdtemp(join(tmpdir(), "negi-planning-volume-"));
  try {
    await mkdir(join(setupRoot, "authoring"));
    const projects = [
      { id: "same", repository: setupRoot }, { id: "workspace", repository: process.cwd() },
      { id: "unknown", repository: join(setupRoot, "missing") },
    ];
    const configuration = { hash: "synthetic", projects: projects.map(({ id, repository }) =>
      ({ id, preview: { settings: { title: id, repository } } })) };
    const service = await Task3PlanningService.open({
      configuration: { setup: { root: setupRoot }, withStableHistory: (read: () => Promise<unknown>) => read(),
        current: async () => configuration, executionSettingsSnapshot: async () => ({ history: [configuration], executionSettings: [] }) },
      hostHold: () => null, createSession: async () => assert.fail("A read must not start a session"),
    } as unknown as Parameters<typeof Task3PlanningService.open>[0]);
    try {
      const [storage, workspace] = await Promise.all([setupRoot, process.cwd()].map(path => lstat(path, { bigint: true })));
      const expected = process.platform === "win32" && storage.dev !== workspace.dev ? "different-volume" : undefined;
      const catalog = await service.catalog(), overview = await service.overview("workspace");
      for (const rows of [catalog.projects, overview.projects]) {
        assert.deepEqual(rows.map(row => row.applicationStorage), [undefined, expected, undefined]);
        assert.doesNotMatch(JSON.stringify(rows), /repository|negi-planning-volume-/);
      }
      assert.equal(catalog.available, true);
    } finally { await service.drain(); }
  } finally { await rm(setupRoot, { recursive: true, force: true }); }
});

test("planning HTTP authenticates browser routes, limits input and keeps GET free of submissions", async () => {
  let writes = 0, reads = 0;
  const requestId = randomUUID(), status: Task3PlanningStatus = { requestId, projectId: "project-a", phase: "needs-reconciliation", text: "", draftIds: [], executionStarted: false, noAutomaticRetry: true };
  const handler = createTask3PlanningHttp({ catalog: async () => ({ available: false, unavailableReason: "host-held", projects: [] }),
    submit: async () => { writes++; return status; }, status: async () => { reads++; return status; } }, { token: "synthetic-http-planning" });
  const server = createServer(async (req, res) => { if (!await handler(req, res, new URL(req.url!, "http://" + req.headers.host))) { res.writeHead(404); res.end(); } });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port, headers = { Cookie: "ebi_auth=synthetic-http-planning", Origin: base, "Content-Type": "application/json" };
  try {
    assert.equal(loginReturnTo("/planning"), "/planning"); assert.equal(loginReturnTo("/planning?redirect=https://foreign.example"), "/");
    const login = await fetch(base + "/planning", { redirect: "manual" }); assert.equal(login.status, 302); assert.equal(login.headers.get("location"), "/login?returnTo=%2Fplanning");
    for (const path of ["/api/planning/catalog", "/api/planning/requests/" + requestId]) assert.equal((await fetch(base + path)).status, 401);
    assert.equal((await fetch(base + "/api/planning/catalog?token=synthetic-http-planning")).status, 401);
    const page = await fetch(base + "/planning", { headers }); assert.equal(page.status, 200); assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(await page.text(), /計画/);
    assert.equal((await fetch(base + "/api/planning/catalog", { headers })).status, 200);
    assert.equal((await fetch(base + "/api/planning/requests/" + requestId, { headers })).status, 200); assert.equal(reads, 1);
    for (const [body, extra, expected] of [["{}", { Origin: "https://foreign.example" }, 403], ["{}", { "Content-Type": "text/plain" }, 415], ["{", {}, 400], ["x".repeat(80_001), {}, 413]] as const)
      assert.equal((await fetch(base + "/api/planning/requests", { method: "POST", headers: { ...headers, ...extra }, body })).status, expected);
    assert.equal((await fetch(base + "/api/planning/requests/" + requestId, { method: "POST", headers, body: "{}" })).status, 405);
    assert.equal((await fetch(base + "/api/planning/requests/../../catalog", { headers })).status, 404);
    assert.equal(writes, 0); assert.equal(reads, 1);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("planning HTTP distinguishes a confirmed refusal from an uncertain publication without leaking errors", async () => {
  const requestId = randomUUID(); let mode = "refused";
  const handler = createTask3PlanningHttp({ catalog: async () => { throw Error("private path must not escape"); }, status: async () => null,
    submit: async () => { if (mode === "refused") throw new Task3PlanningRejected(503, "受付を保留しています。"); throw Error("private signing key path"); } }, { token: "fixture" });
  const server = createServer(async (req, res) => { await handler(req, res, new URL(req.url!, "http://" + req.headers.host)); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port, headers = { Cookie: "ebi_auth=fixture", Origin: base, "Content-Type": "application/json" };
  try {
    const submit = () => fetch(base + "/api/planning/requests", { method: "POST", headers, body: JSON.stringify({ requestId }) });
    const refused = await submit(); assert.equal(refused.status, 503); assert.deepEqual(await refused.json(), { error: "受付を保留しています。", notAccepted: true, requestId });
    mode = "unknown"; const unknown = await submit(); assert.equal(unknown.status, 409); const error = await unknown.json() as { error: string; notAccepted?: boolean };
    assert.equal(error.notAccepted, undefined); assert.doesNotMatch(error.error, /private|signing|path/);
    assert.equal((await fetch(base + "/api/planning/requests/" + requestId, { headers })).status, 404);
    const catalog = await fetch(base + "/api/planning/catalog", { headers }); assert.equal(catalog.status, 409); assert.doesNotMatch(await catalog.text(), /private/);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("mobile reuse reads only the exact terminal receipt and admits only a new, explicit request for that project", async () => {
  const projectId = "project-a", from = randomUUID(), requestId = randomUUID(), selectionId = "a".repeat(64);
  const authority = "d".repeat(64), authorityHeader = "X-Negi-Planning-Authority", reuseHeader = "X-Negi-Planning-Reuse";
  const coreToken = "synthetic-reuse-core", owner = "synthetic_" + "b".repeat(32);
  const path = "/planning?" + new URLSearchParams({ project: projectId, fromRequest: from }), pin = projectId + ":" + from;
  const prefix = `元の計画受付 ${from} を参照する新しい依頼です。\n\n`;
  const request = { requestId, projectId, selectionId, text: prefix + "新しい作業をお願いします。" };
  const submitted: unknown[] = [], images: unknown[] = [], data = tinyBridgePng();
  const image = { taskId: "task-from-bridge", manifestSha256: "e".repeat(64), artifactId: "artifact-" + "b".repeat(64),
    path: "reference.png", sha256: createHash("sha256").update(data).digest("hex"), bytes: data.length };
  const attachmentHeader = "X-Negi-Planning-Input", attachment = [image.taskId, image.manifestSha256, image.artifactId].join(":");
  let reads = 0, phase: Task3PlanningStatus["phase"] = "failed", hadImage = true;
  let changed: "path" | "sha256" | "bytes" | "kind" | null = null;
  const handler = createTask3PlanningHttp({ async catalog() { return { available: true, unavailableReason: null, projects: [] }; },
    async authorityId() { return authority; }, async status() { return null; },
    async overview(project, id) {
      reads++;
      return { projects: [], recent: [], selected: project === projectId && id === from ? {
        projectId, receipt: { requestId: from, phase, drafts: [] }, history: [], newer: null, older: null,
        conversation: { request: "元の文面 <script>fixture</script>", response: null,
          ...(hadImage ? { image } : {}) },
      } : null };
    }, async submit(value, archive, image) {
      submitted.push(parseTask3PlanningRequest(value)); images.push(image); assert.equal(archive, undefined);
      return { requestId: parseTask3PlanningRequest(value).requestId, projectId, phase: "received", text: "", draftIds: [], executionStarted: false, noAutomaticRetry: true };
    } }, { token: coreToken }, undefined, undefined, undefined, { async planningInput(task, manifest, artifact) {
      assert.equal(task, image.taskId); assert.equal(manifest, image.manifestSha256); assert.equal(artifact, image.artifactId);
      return { projectId, path: changed === "path" ? "other.png" : image.path, sha256: changed === "sha256" ? "0".repeat(64) : image.sha256,
        bytes: changed === "bytes" ? image.bytes + 1 : image.bytes,
        ...(changed === "kind" ? { kind: "text" as const, text: "changed" } : { kind: "png" as const, data }) };
    } });
  const core = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://" + req.headers.host)); });
  let gateway: ReturnType<typeof createMobileTaskGateway>;
  const mobile = createServer((req, res) => { void gateway(req, res); });
  const listen = async (server: typeof core) => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); assert.ok(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}`;
  };
  const coreOrigin = await listen(core), origin = await listen(mobile);
  gateway = createMobileTaskGateway(origin, coreOrigin, owner, coreToken);
  try {
    assert.equal(loginReturnTo(path), path);
    assert.equal(loginReturnTo(path + "&project=other"), "/");
    const login = await fetch(origin + path, { redirect: "manual" });
    assert.equal(login.status, 302); assert.equal(login.headers.get("location"), "/login?returnTo=" + encodeURIComponent(path));
    assert.equal(reads, 0);
    const session = await fetch(origin + "/login", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ token: owner }) });
    const headers = { Cookie: session.headers.get("set-cookie")!.split(";")[0]!, Origin: origin, "Content-Type": "application/json", [authorityHeader]: authority };
    const opened = await fetch(origin + path, { headers });
    assert.equal(opened.status, 200); assert.equal(opened.headers.get("cache-control"), "no-store");
    const html = await opened.text();
    assert.match(html, /元の依頼文を下書きにコピー/);
    assert.match(html, /元の参照画像を今回の依頼にも添付する/);
    assert.match(html, /reference\.png/);
    assert.doesNotMatch(html, /id="tp-include-reuse-image"[^>]*checked/);
    assert.doesNotMatch(html, /<script>fixture/);
    assert.match(html, /元の文面 \\u003cscript/);
    assert.equal((await fetch(origin + path + "&fromRequest=" + from, { headers })).status, 404);
    assert.equal((await fetch(origin + path.replace(projectId, "other"), { headers })).status, 409);
    const post = (body = request, overrides: Record<string, string> = {}) => fetch(origin + "/api/planning/requests", { method: "POST",
      headers: { ...headers, [reuseHeader]: pin, ...overrides }, body: JSON.stringify(body) });
    assert.equal((await post(request, { [reuseHeader]: pin + ", " + pin })).status, 404);
    assert.equal((await post(request, { [authorityHeader]: "" })).status, 404);
    assert.equal((await post(request, { "X-Negi-Follow-Up": "invalid" })).status, 404);
    assert.equal((await post(request, { "X-Negi-Planning-Input": "invalid" })).status, 404);
    assert.equal((await post(request, { Origin: "https://other.invalid" })).status, 403);
    for (const rejected of [{ ...request, requestId: from }, { ...request, projectId: "other" },
      { ...request, text: "新しい作業をお願いします。" }, { ...request, text: prefix + " " }]) {
      const result = await post(rejected);
      assert.equal(result.status, 409); assert.equal((await result.json()).notAccepted, true);
    }
    phase = "needs-reconciliation";
    const held = await fetch(origin + path, { headers });
    assert.equal(held.status, 409); assert.doesNotMatch(await held.text(), /元の文面|tp-copy-reuse/);
    assert.equal((await post()).status, 409);
    assert.deepEqual(submitted, []);
    phase = "interrupted";
    const accepted = await post();
    assert.equal(accepted.status, 202); assert.equal(accepted.headers.get(authorityHeader), authority);
    assert.deepEqual(submitted, [request]);
    assert.deepEqual(images, [undefined]);
    const next = { ...request, requestId: randomUUID() };
    for (const field of ["path", "sha256", "bytes", "kind"] as const) {
      changed = field;
      assert.equal((await post(next, { [attachmentHeader]: attachment })).status, 409, field);
    }
    changed = null;
    for (const invalid of [attachment.replace(image.taskId, "other"), attachment.replace(image.manifestSha256, "0".repeat(64)),
      attachment.replace(image.artifactId, "artifact-" + "0".repeat(64))]) {
      assert.equal((await post(next, { [attachmentHeader]: invalid })).status, 409);
    }
    hadImage = false;
    assert.equal((await post(next, { [attachmentHeader]: attachment })).status, 409);
    hadImage = true;
    assert.deepEqual(submitted, [request]);
    assert.equal((await post(next, { [attachmentHeader]: attachment })).status, 202);
    assert.deepEqual(images[1], { pin: image, data });
    assert.deepEqual(submitted, [request, next]);
  } finally {
    await Promise.all([core, mobile].map(server => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); })));
  }
});

test("a mobile follow-up is admitted only for the exact review context and project shown", async () => {
  const taskId = randomUUID(), requestId = randomUUID(), reviewSha256 = "f".repeat(64), selectionId = "a".repeat(64);
  const missingId = randomUUID(), authority = "d".repeat(64), authorityHeader = "X-Negi-Planning-Authority";
  const prefix = '元の変更ファイル: "<script>synthetic</script>"\n今回の修正指示:\n';
  const path = `/planning?fromTask=${taskId}&review=${reviewSha256}`, source = `${taskId}:${reviewSha256}`;
  let reads = 0, writes = 0, closes = 0, stale = false;
  const status = (projectId: string): Task3PlanningStatus => ({ requestId, projectId, phase: "completed", text: "",
    draftIds: [], executionStarted: false, noAutomaticRetry: true });
  const coreToken = "synthetic-task3-core", owner = "synthetic_" + "b".repeat(32);
  const handler = createTask3PlanningHttp({ async catalog() { return { available: true, unavailableReason: null, projects: [] }; },
    async authorityId() { return authority; }, async status(id) { return id === requestId ? status("project-a") : null; },
    async closeMissing(id, projectId, expected) {
      assert.equal(expected, authority); assert.equal(projectId, "project-a"); closes++;
      return id === requestId ? { requestId: id, projectId, outcome: "recorded", status: status(projectId) } : { requestId: id, projectId, outcome: "closed" };
    }, async submit(value) {
      const request = parseTask3PlanningRequest(value); writes++;
      assert.deepEqual(request, { requestId, projectId: "project-a", selectionId, text: prefix + "追加の確認をお願いします。" });
      return status(request.projectId);
    } }, { token: coreToken }, undefined, async (id, review) => {
    reads++;
    if (stale || id !== taskId || review !== reviewSha256) throw Error("private original location");
    return { taskId, reviewSha256, projectId: "project-a", prefix };
  });
  const core = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://localhost")); });
  let gateway: ReturnType<typeof createMobileTaskGateway>;
  const mobile = createServer((req, res) => { void gateway(req, res); });
  const listen = async (server: typeof core) => {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); assert.ok(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}`;
  };
  const coreOrigin = await listen(core), origin = await listen(mobile);
  gateway = createMobileTaskGateway(origin, coreOrigin, owner, coreToken);
  try {
    assert.equal(loginReturnTo(path), path);
    assert.equal(loginReturnTo(path + "&review=" + reviewSha256), "/");
    const redirect = await fetch(origin + path, { redirect: "manual" });
    assert.equal(redirect.headers.get("location"), "/login?returnTo=" + encodeURIComponent(path));
    const closure = (id: string) => origin + "/api/planning/requests/" + id + "/close-missing";
    assert.equal((await fetch(closure(missingId), { method: "POST", headers: { Origin: origin, [authorityHeader]: authority } })).status, 401);
    assert.equal(reads, 0);
    const login = await fetch(origin + "/login", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ token: owner }) });
    const headers = { Cookie: login.headers.get("set-cookie")!.split(";")[0]!, Origin: origin, "Content-Type": "application/json" };
    const opened = await fetch(origin + path, { headers });
    assert.equal(opened.status, 200);
    const html = await opened.text();
    assert.match(html, /元のTask3とレビューの版/);
    assert.doesNotMatch(html, /<script>synthetic/);
    assert.match(html, /\\u003cscript/);
    assert.equal(writes, 0);
    assert.equal((await fetch(origin + "/planning", { headers })).status, 404);
    assert.equal((await fetch(origin + path + "&extra=1", { headers })).status, 404);
    assert.equal((await fetch(origin + path + "&archive=" + "e".repeat(64), { headers })).status, 404);
    assert.equal((await fetch(origin + "/api/planning/catalog", { headers })).status, 200);
    const probe = await fetch(origin + "/api/planning/catalog", { headers: { ...headers, [authorityHeader]: "probe" } });
    assert.equal(probe.headers.get(authorityHeader), authority);
    const absent = await fetch(origin + "/api/planning/requests/" + missingId, { headers: { ...headers, [authorityHeader]: authority } });
    assert.equal(absent.status, 404); assert.equal(absent.headers.get(authorityHeader), authority);
    assert.equal((await absent.json()).notFound, true);
    const valid = { requestId, projectId: "project-a", selectionId, text: prefix + "追加の確認をお願いします。" };
    const submit = (body = valid, pin: string | null = source, expected = authority) => fetch(origin + "/api/planning/requests", { method: "POST",
      headers: { ...headers, [authorityHeader]: expected, ...(pin ? { "X-Negi-Follow-Up": pin } : {}) }, body: JSON.stringify(body) });
    assert.equal((await submit(valid, null)).status, 404);
    assert.equal((await submit(valid, source + ":" + "e".repeat(64) + ":" + "d".repeat(64))).status, 404);
    for (const body of [{ ...valid, projectId: "other" }, { ...valid, text: "書き換え" }, { ...valid, text: prefix + " " }]) {
      const denied = await submit(body);
      assert.equal(denied.status, 409);
      assert.equal((await denied.json()).notAccepted, true);
    }
    stale = true;
    const statusOnly = await fetch(origin + path, { headers });
    assert.equal(statusOnly.status, 409);
    assert.match(statusOnly.headers.get("content-type")!, /text\/html/);
    const held = await statusOnly.text();
    assert.match(held, /修正依頼の受付を確認/);
    assert.match(held, /liveStatusOnly=true/);
    assert.match(held, /aria-labelledby="tp-form-title" hidden/);
    assert.doesNotMatch(held, /synthetic|追加の確認をお願いします/);
    assert.equal((await submit()).status, 409);
    assert.equal(writes, 0);
    stale = false;
    assert.equal((await submit(valid, source, "probe")).status, 400);
    assert.equal((await submit(valid, source, "0".repeat(64))).status, 409);
    const accepted = await submit();
    assert.equal(accepted.status, 202); assert.equal(accepted.headers.get(authorityHeader), authority);
    assert.equal((await fetch(origin + "/api/planning/requests/" + requestId, { headers })).status, 200);
    assert.equal((await fetch(origin + "/api/planning/requests/" + requestId + "/close-missing", { headers })).status, 404);
    const close = (id: string, expected?: string, requestOrigin = origin) => fetch(closure(id), { method: "POST",
      headers: { ...headers, Origin: requestOrigin, ...(expected ? { [authorityHeader]: expected } : {}) }, body: JSON.stringify({ projectId: "project-a" }) });
    assert.equal((await close(missingId)).status, 404);
    assert.equal((await close(missingId, "probe")).status, 404);
    assert.equal((await close(missingId, "0".repeat(64))).status, 409);
    assert.equal((await close(missingId, authority, "https://different.invalid")).status, 403);
    assert.equal(closes, 0);
    const closed = await close(missingId, authority);
    assert.equal(closed.status, 200); assert.equal(closed.headers.get(authorityHeader), authority);
    assert.deepEqual(await closed.json(), { requestId: missingId, projectId: "project-a", outcome: "closed" });
    assert.equal((await (await close(requestId, authority)).json()).outcome, "recorded");
    assert.equal(closes, 2);
    assert.equal(writes, 1);
  } finally {
    await Promise.all([core, mobile].map(server => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); })));
  }
});

test("archive follow-up requires the linked archive and destination revision before admission", async () => {
  const taskId = randomUUID(), requestId = randomUUID(), projectId = "project-a", reviewSha256 = "a".repeat(64);
  const archiveSha256 = "b".repeat(64), targetConfigurationSha256 = "c".repeat(64), targetHead = "d".repeat(40);
  const prefix = "復元履歴の元の依頼\n", url = `/planning?fromTask=${taskId}&review=${reviewSha256}&archive=${archiveSha256}`;
  let writes = 0, archivedAvailable = true;
  const handler = createTask3PlanningHttp({ catalog: async () => ({ available: true, unavailableReason: null, projects: [] }),
    status: async () => null, async submit(_body, source) {
      writes++; assert.deepEqual(source, { taskId, reviewSha256, archiveSha256, targetConfigurationSha256, targetHead });
      return { requestId, projectId, phase: "received", text: "", draftIds: [], executionStarted: false, noAutomaticRetry: true };
    } }, { token: "archive-planning-fixture" }, undefined, undefined, async pin => {
    assert.equal(pin.taskId, taskId); assert.equal(pin.reviewSha256, reviewSha256);
    if (!archivedAvailable) throw Error("private archived file path");
    return { taskId, reviewSha256, archiveSha256, targetConfigurationSha256, targetHead, prefix, projectId };
  });
  const server = createServer((req, res) => { void handler(req, res, new URL(req.url!, "http://" + req.headers.host)); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const headers = { Cookie: "ebi_auth=archive-planning-fixture", Origin: origin, "Content-Type": "application/json" };
  const owner = "synthetic_" + "c".repeat(32);
  let gateway: ReturnType<typeof createMobileTaskGateway>;
  const mobile = createServer((req, res) => { void gateway(req, res); });
  await new Promise<void>(resolve => mobile.listen(0, "127.0.0.1", resolve));
  const mobileAddress = mobile.address(); assert.ok(mobileAddress && typeof mobileAddress !== "string");
  const mobileOrigin = "http://127.0.0.1:" + mobileAddress.port;
  gateway = createMobileTaskGateway(mobileOrigin, origin, owner, "archive-planning-fixture", { allowArchivedFollowUp: true });
  try {
    assert.equal(loginReturnTo(url), url);
    assert.equal(loginReturnTo("/storage/archive?id=" + taskId), "/storage/archive?id=" + taskId);
    assert.equal((await fetch(origin + url, { headers })).status, 200);
    assert.equal((await fetch(origin + url.replace(archiveSha256, "e".repeat(64)), { headers })).status, 409);
    const pin = [taskId, reviewSha256, archiveSha256, targetConfigurationSha256].join(":");
    const request = { requestId, projectId, selectionId: "f".repeat(64), text: prefix + "確認してください。" };
    const submit = (header: string, value = request) => fetch(origin + "/api/planning/requests", { method: "POST",
      headers: { ...headers, "X-Negi-Follow-Up": header }, body: JSON.stringify(value) });
    for (const bad of [pin.replace(targetConfigurationSha256, "e".repeat(64)), pin.replace(archiveSha256, "e".repeat(64)),
      pin.split(":").slice(0, 3).join(":")]) assert.equal((await submit(bad)).status, 409);
    assert.equal((await submit(pin, { ...request, text: "すり替え" })).status, 409);
    assert.equal(writes, 0);
    assert.equal((await submit(pin)).status, 202);
    assert.equal(writes, 1);
    const login = await fetch(mobileOrigin + url, { redirect: "manual" });
    assert.equal(login.headers.get("location"), "/login?returnTo=" + encodeURIComponent(url));
    const signedIn = await fetch(mobileOrigin + "/login", { method: "POST", headers: { Origin: mobileOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ token: owner }) });
    const phone = { Cookie: signedIn.headers.get("set-cookie")!.split(";")[0]!, Origin: mobileOrigin, "Content-Type": "application/json" };
    const opened = await fetch(mobileOrigin + url, { headers: phone });
    assert.equal(opened.status, 200);
    const html = await opened.text();
    assert.match(html, /差分の詳細はPCの復元履歴/);
    assert.match(html, /else loadCatalog\(\)\.then/);
    assert.doesNotMatch(html, /href="\/storage\/archive\?id=/);
    for (const path of ["/storage/archive?id=" + taskId, "/api/storage/archive/task3?id=" + taskId, "/api/storage/archive/settings"])
      assert.equal((await fetch(mobileOrigin + path, { headers: phone })).status, 404);
    const sendMobile = () => fetch(mobileOrigin + "/api/planning/requests", { method: "POST",
      headers: { ...phone, "X-Negi-Follow-Up": pin }, body: JSON.stringify(request) });
    assert.equal((await sendMobile()).status, 202);
    archivedAvailable = false;
    const recovery = await fetch(mobileOrigin + url, { headers: phone });
    assert.equal(recovery.status, 409);
    const held = await recovery.text();
    assert.match(held, /archiveStatusOnly=true,mobile=true/);
    assert.match(held, /aria-labelledby="tp-form-title" hidden/);
    assert.doesNotMatch(held, /private archived file path/);
    assert.equal((await sendMobile()).status, 409);
    assert.equal(writes, 2);
  } finally { await Promise.all([server, mobile].map(value => new Promise<void>(resolve => value.close(() => resolve())))); }
});

test("dirty startup reads accepted transfer without reconciling plans or allowing changes", async t=>{
  const store={
    developmentPage:()=>({rows:[{taskId:"task",phase:"completed",planningId:"plan"}]}),
    transferReview:(id:string,authority:string)=>{
      assert.equal(id,"task"); assert.equal(authority,"owner");
      return {verified:{acceptedAt:123}};
    }
  };
  const handler=createTask3PlanningHttp({
    authorityId:async()=>"owner",catalog:async()=>assert.fail(),status:async()=>assert.fail(),submit:async()=>assert.fail()
  },{token:"trial"},undefined,undefined,undefined,undefined,()=>store as never,undefined,undefined,{dirtyCheckout:true,dirtyProjectIds:["docs-project"]});
  const server=createServer((req,res)=>handler(req,res,new URL(req.url!,"http://localhost")));
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.close()});
  const address=server.address();assert.ok(address&&typeof address!=="string");
  const origin="http://127.0.0.1:"+address.port;
  const url=origin+"/api/planning/development",headers={Cookie:"ebi_auth=trial",Origin:origin};
  const view=await (await fetch(url,{headers})).json();
  assert.equal(view.dirtyCheckout,true);
  assert.deepEqual(view.dirtyProjectIds,["docs-project"]);
  const remote=await (await fetch(url,{headers:{...headers,"X-Forwarded-For":"192.0.2.42"}})).json();
  assert.equal(remote.dirtyProjectIds,undefined);
  assert.equal(view.rows[0].transfer.verified.acceptedAt,123);
  assert.equal(view.canCreate,false);
  for(const route of ["/accept","/pair","/create","/official-register"])
    assert.equal((await fetch(url+route,{headers,method:"POST"})).status,503);
});

test("offline official history exposes only matching accepted transfers without an execution authority",async t=>{
  const plan={projectId:"walk",requestId:randomUUID(),receiptSha256:"a".repeat(64),title:"Walk"};
  let owner="signed-store",accepted=true,matched=true,valid=true;
  const store={
    developmentPage:(readOnly:boolean)=>{
      assert.equal(readOnly,true);
      return {rows:[{taskId:"task",phase:"completed",project:"walk",planningId:plan.requestId}]};
    },
    executionSource:()=>({authority:owner,taskId:"task"}),
    transferReview:(id:string,key:string)=>{
      assert.equal(id,"task");assert.equal(key,"signed-store");
      return accepted?{phase:"review",verified:{acceptedAt:123}}:{phase:"received",review:{ticket:"private"}};
    }
  };
  const handler=createTask3PlanningHttp(null,{token:"trial"},undefined,undefined,undefined,undefined,()=>store as never,
    undefined,undefined,{dirtyCheckout:true,official:{
      historyAuthority:async()=>"signed-store",
      list:async()=>{if(!valid)throw Error("invalid receipt");return matched?[plan]:[{...plan,projectId:"other"}]},
      review:async()=>assert.fail()
    }});
  const server=createServer((req,res)=>handler(req,res,new URL(req.url!,"http://localhost")));
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.close()});
  const address=server.address();assert.ok(address&&typeof address!=="string");
  const url="http://127.0.0.1:"+address.port+"/api/planning/development";
  const headers={Cookie:"ebi_auth=trial"};
  const read=async(extra={})=>{
    const view=await (await fetch(url,{headers:{...headers,...extra}})).json();
    assert.equal(view.authority,undefined);
    assert.equal(view.canCreate,false);
    return view.rows[0].transfer;
  };
  assert.equal((await read()).verified.acceptedAt,123);
  assert.equal(await read({"X-Forwarded-For":"127.0.0.1"}),undefined);
  owner="different";assert.equal(await read(),undefined);
  owner="signed-store";accepted=false;assert.equal(await read(),undefined);
  accepted=true;matched=false;assert.equal(await read(),undefined);
  matched=true;valid=false;assert.equal(await read(),undefined);
  assert.equal((await fetch(url+"/accept",{headers,method:"POST"})).status,503);
});

test("official successor checks the applied local predecessor before reserving a new request",async t=>{
  const taskId=randomUUID(),previousRequestId=randomUUID(),requestId=randomUUID(),selectionId="b".repeat(64);
  const project="negi-navi",authority="a".repeat(64);
  let applied=false,claims=0,sends=0;
  const old={state:"closed",phase:"completed",epoch:"local-owner",project,authority};
  const row={taskId,project,revision:1,agent:"端末管理者",state:"pending"};
  const store={
    executionSource:(id:string)=>id===previousRequestId?old:undefined,
    developmentById:(id:string)=>id===taskId?row:undefined,
    claimDevelopment(){claims++;return {requestId,projectId:project}},
    recordDevelopment(){},recordPlanningStage(){}
  };
  const service={authorityId:async()=>authority,catalog:async()=>({available:false,unavailableReason:"runtime-held",
    projects:[{id:project,latestRequestId:previousRequestId,choices:[{id:selectionId,handoffRequired:false}]}]})};
  const planning={project,ready:()=>true,canFollow:async(p:string,id:string)=>applied&&p===project&&id===previousRequestId,
    async prepare(_:unknown,selection:string,owner:string,prior:string){
      assert.deepEqual([selection,owner,prior],[selectionId,authority,previousRequestId]);
      return async()=>{sends++;return {projectId:project,requestId,phase:"completed"}};
    }};
  const handler=createTask3PlanningHttp(service as never,{token:"trial"},undefined,undefined,undefined,undefined,
    ()=>store as never,undefined,undefined,{official:{planning} as never});
  const server=createServer((req,res)=>handler(req,res,new URL(req.url!,"http://localhost")));
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.close()});
  const address=server.address();assert.ok(address&&typeof address!=="string");
  const origin="http://127.0.0.1:"+address.port;
  const submit=()=>fetch(origin+"/api/planning/development",{method:"POST",headers:{
    Cookie:"ebi_auth=trial",Origin:origin,"X-Negi-Planning-Authority":authority,"Content-Type":"application/json"},
    body:JSON.stringify({taskId,project,revision:1,selectionId,official:true,previousRequestId})});
  assert.equal((await submit()).status,409);
  applied=true;
  old.epoch="another-owner";
  assert.equal((await submit()).status,409);
  old.epoch="local-owner";
  assert.deepEqual([claims,sends],[0,0]);
  assert.equal((await submit()).status,200);
  assert.deepEqual([claims,sends],[1,1]);
});
