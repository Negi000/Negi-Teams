import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { bridgeManifestSha256, TransferService } from "../src/server/orchestration/fileBridge.ts";
import { checkApprovedDrivePlan, checkApprovedMuseHandoff, previewDriveSingleMarkdown, previewDriveTransfer, previewDriveMuseReturn, provisionApprovedDriveExchange, provisionApprovedDriveMuseReturn,
  publishApprovedDrivePlan, publishApprovedDriveSingleMarkdown, publishApprovedDriveTransfer, pullApprovedDriveMuseReturn, pullApprovedDriveMuseReturnPlan,
  readDriveExchangeDestination, readDriveTransferReceipts, waitForApprovedDriveMuseReturnPlan } from "../src/server/orchestration/fileBridgeDrive.ts";
import { FileBridgeMuseResults, museDriveHandoff, museResultTemplate } from "../src/server/orchestration/fileBridgeMuse.ts";

import { createFileBridgeHttp } from "../src/server/orchestration/fileBridgeHttp.ts";
import { loginReturnTo } from "../src/server/auth.ts";
import { createMobileTaskGateway } from "../src/server/orchestration/mobileTaskGateway.ts";
import { tinyBridgePng } from "./helpers/fileBridgePng.ts";

const task = "DRIVE-PROBE-TEST";
const destination = { folderId: "approved_root", permissionIds: ["reader_id", "owner_id"] };
const folderMime = "application/vnd.google-apps.folder";
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

async function fixture(run: (workspace: string) => Promise<void>, image = false) {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, "negi-drive-"));
  try {
    const source = join(root, "source"), workspace = join(root, "bridge"), paths = ["analysis/sample.json", "notes.md"];
    await mkdir(join(source, "analysis"), { recursive: true }); await mkdir(workspace);
    await writeFile(join(source, paths[0]!), '{"probe_id":"sample-data-for-drive"}\n');
    await writeFile(join(source, paths[1]!), "# Sample analysis\n");
    if (image) { paths.push("analysis/screenshot.png"); await writeFile(join(source, paths[2]!), tinyBridgePng()); }
    await new TransferService(workspace).prepare({ schema_version: "negi-file-bridge/1", task_id: task, project_id: "probe",
      objective: "Local Drive transport test", idempotency_key: "probe-v1", source_version: "sample-v1", approved_paths: paths,
      artifact_allowlist: paths.map(path => ({ path, classification: "approved_for_external_analysis", sharing_policy: "private-allowlisted" })) }, source);
    await run(workspace);
  } finally {
    assert.equal(await realpath(root), root);
    assert.match(relative(parent, root), /^negi-drive-[a-zA-Z0-9]+$/);
    await rm(root, { recursive: true });
  }
}

type RemoteItem = { id: string; name: string; parents?: string[]; mimeType: string; appProperties?: object;
  trashed: boolean; size?: string; sha256Checksum?: string; version?: string; ownedByMe?: boolean; capabilities?: { canAddChildren: boolean } };

function fakeDrive(ownerOnly = false) {
  const root = { id: destination.folderId, name: "Exchange", mimeType: folderMime, trashed: false, capabilities: { canAddChildren: true } };
  const objects = new Map<string, RemoteItem>([[root.id, root]]), stored = new Map<string, Buffer>();
  const uploads: string[] = [], folders: string[] = [], suffixes: number[] = [];
  const events = { allocations: 0, tokens: 0, requests: 0, probes: 0, checksumDownloads: 0 };
  const faults = { publicRoot: false, publicItem: "", invalidSession: false, interrupt: false, failFile: "", account: "owner_id" };
  let allocated = 0;
  const sessions = new Map<string, { item: RemoteItem; size: number; data: Buffer }>();
  const request: typeof fetch = async (input, init) => {
    events.requests++;
    const url = new URL(String(input)), method = init?.method, headers = new Headers(init?.headers);
    assert.equal(url.origin, "https://www.googleapis.com");
    assert.equal(init?.redirect, "manual");
    assert.equal(headers.get("authorization"), "Bearer fixture-token");
    const data = () => Buffer.from(init?.body as Uint8Array);
    const json = (value: unknown, status = 200) => Response.json(value, { status });
    if (url.pathname.endsWith("/generateIds")) {
      events.allocations++;
      return json({ ids: Array.from({ length: Number(url.searchParams.get("count")) }, () => `reserved_${allocated++}`) });
    }
    if (url.pathname === "/drive/v3/about") return json({ user: { permissionId: faults.account } });
    if (url.pathname.endsWith("/permissions")) {
      const publicAccess = faults.publicRoot || url.pathname.split("/").at(-2) === faults.publicItem;
      return json({ permissions: [{ id: "owner_id", type: "user", role: "owner" },
        ...(!ownerOnly || publicAccess ? [{ id: "reader_id", type: publicAccess ? "anyone" : "user", role: "reader" }] : [])] });
    }
    if (url.pathname === "/drive/v3/files" && method === "GET") {
      const [, parent, name] = /^'([^']+)' in parents and name = '([^']+)' and trashed = false$/.exec(url.searchParams.get("q")!)!;
      assert.ok(parent && name && objects.has(parent));
      return json({ files: [...objects.values()].filter(item => item.name === name && !item.trashed && item.parents?.includes(parent)).map(item => ({ id: item.id })) });
    }
    if (url.pathname === "/drive/v3/files" && method === "POST") {
      const raw = JSON.parse(data().toString());
      if (raw.parents) assert.ok(objects.has(raw.parents[0])); else assert.ok(ownerOnly);
      if (objects.has(raw.id)) return json({}, 409);
      const item = { ...raw, trashed: false, ownedByMe: true, capabilities: { canAddChildren: true } };
      objects.set(raw.id, item); folders.push(raw.name);
      return json(item, 201);
    }
    if (url.pathname === "/upload/drive/v3/files" && method === "POST") {
      const item = { ...JSON.parse(data().toString()), trashed: false } as RemoteItem;
      if (item.name.endsWith(".png")) {
        assert.equal(item.mimeType, "image/png");
        assert.equal(headers.get("x-upload-content-type"), "image/png");
      }
      assert.ok(objects.has(item.parents![0]!));
      if (faults.failFile === item.name) return json({}, 503);
      if (objects.has(item.id)) return json({}, 409);
      sessions.set(item.id, { item, size: Number(headers.get("x-upload-content-length")), data: Buffer.alloc(0) });
      const location = faults.invalidSession ? "https://outside.invalid/upload/drive/v3/files" :
        `https://www.googleapis.com/upload/drive/v3/files?upload_id=${item.id}`;
      return new Response(null, { headers: { Location: location } });
    }
    if (url.pathname === "/upload/drive/v3/files" && method === "PUT") {
      const session = sessions.get(url.searchParams.get("upload_id")!)!;
      const range = headers.get("content-range");
      if (range?.startsWith("bytes */")) {
        events.probes++;
        return new Response(null, { status: 308, headers: { Range: `bytes=0-${session.data.length - 1}` } });
      }
      const offset = session.data.length;
      if (session.size) assert.equal(range, `bytes ${offset}-${session.size - 1}/${session.size}`);
      if (faults.interrupt) {
        faults.interrupt = false;
        session.data = data().subarray(0, 3);
        throw new Error("fixture disconnected mid-upload");
      }
      suffixes.push(offset);
      session.data = Buffer.concat([session.data, data()]);
      assert.equal(session.data.length, session.size);
      const item = { ...session.item, size: String(session.size), version: "1", ownedByMe: true,
        ...(session.item.name === "notes.md" ? {} : { sha256Checksum: hash(session.data) }) };
      uploads.push(item.name); stored.set(item.id, session.data); objects.set(item.id, item);
      return json(item, 201);
    }
    if (url.pathname.startsWith("/drive/v3/files/") && method === "GET") {
      const id = url.pathname.split("/").at(-1)!;
      if (url.searchParams.get("alt") === "media") {
        events.checksumDownloads++;
        return new Response(Uint8Array.from(stored.get(id)!));
      }
      return json(objects.get(id) ?? {}, objects.has(id) ? 200 : 404);
    }
    throw new Error("unexpected fixture route");
  };
  return { request, getAccessToken: async () => { events.tokens++; return "fixture-token"; }, objects, stored, uploads, folders, suffixes, events, faults };
}

test("single Markdown uses the saved owner exchange and sends just the checked Markdown bytes", () => fixture(async workspace => {
  const source = join(workspace, "..", "source"), service = new TransferService(workspace);
  const bytes = Buffer.from("---\nscope: project\nsensitivity: local\n---\n# 合成共有ノート\n");
  await writeFile(join(source, "shared.md"), bytes);
  const selection = { taskId: "single-md", projectId: "probe", sourceVersion: "v1", objective: "Synthetic shared note", files: ["shared.md"] };
  const local = await service.planLocal(selection, source);
  await service.saveLocal(selection, source, local.scopeSha256);
  const fake = fakeDrive(true), clientId = "single-markdown.apps.googleusercontent.com";
  const exchange = await provisionApprovedDriveExchange(workspace, clientId, fake);
  const plan = await previewDriveSingleMarkdown(workspace, selection.taskId, workspace);
  assert.deepEqual(plan.files, [{ path: "shared.md", bytes: bytes.length, sha256: hash(bytes) }]);
  const publish = (scope = plan.scopeSha256) => publishApprovedDriveSingleMarkdown(workspace, selection.taskId, workspace, clientId, scope, fake);
  const allocations = fake.events.allocations, tokens = fake.events.tokens;
  await assert.rejects(publish("0".repeat(64)), /not approved/);
  assert.equal(fake.events.tokens, tokens);
  fake.faults.account = "another_owner";
  await assert.rejects(publish(), /outside the approved scope/);
  fake.faults.account = "owner_id";
  fake.faults.publicRoot = true;
  await assert.rejects(publish(), /access differs/);
  fake.faults.publicRoot = false;
  assert.equal(fake.events.allocations, allocations);
  assert.deepEqual(fake.uploads, []);

  const sent = await publish();
  assert.equal(sent.state, "DRIVE_SINGLE_MARKDOWN_VERIFIED");
  assert.equal(sent.permissionCount, 1);
  assert.deepEqual(fake.objects.get(sent.files[0]!.id)?.parents, [exchange.folderId]);
  assert.deepEqual(fake.stored.get(sent.files[0]!.id), bytes);
  assert.deepEqual(await publish(), sent);
  assert.deepEqual(fake.uploads, ["shared.md"]);
  assert.deepEqual(fake.folders, [exchange.name]);
  assert.equal(fake.events.allocations, allocations + 1);
  const receipts = await readDriveTransferReceipts(workspace, local.manifest);
  assert.deepEqual(receipts.singleMarkdown, { ...sent, preview: "# 合成共有ノート" });
  const savedReceipt = (await readdir(workspace)).find(name => name.startsWith(".drive-single-markdown-verified-"));
  assert.ok(savedReceipt);
  await writeFile(join(workspace, savedReceipt), JSON.stringify({ ...sent, files: [{ ...sent.files[0], id: "unrelated_file" }] }));
  assert.deepEqual(await readDriveTransferReceipts(workspace, local.manifest), { entries: [], needsCheck: true });
}));

test("single Markdown excludes private notes even when explicitly staged as the only input", () => fixture(async workspace => {
  const source = join(workspace, "..", "source"), service = new TransferService(workspace);
  await writeFile(join(source, "memory.md"), "---\nagent: muse\nscope: project\nsensitivity: private\n---\n# 合成の私的記憶\n");
  const selection = { taskId: "private-md", projectId: "probe", sourceVersion: "v1", objective: "Synthetic private note", files: ["memory.md"] };
  const local = await service.planLocal(selection, source);
  await service.saveLocal(selection, source, local.scopeSha256);
  const fake = fakeDrive(true);
  await assert.rejects(previewDriveSingleMarkdown(workspace, task, workspace), /one approved local Markdown/);
  await assert.rejects(previewDriveSingleMarkdown(workspace, selection.taskId, workspace), /private notes are excluded/);
  await assert.rejects(publishApprovedDriveSingleMarkdown(workspace, selection.taskId, workspace, "example.apps.googleusercontent.com",
    "0".repeat(64), fake), /private notes are excluded/);
  assert.equal(fake.events.requests, 0);
}));

test("an allowlisted PNG is previewed only after login and its original bytes reach the private simulated Drive", () => fixture(async workspace => {
  const service = new TransferService(workspace), state = await service.status(task);
  assert.ok(state);
  const png = state.manifest.artifacts.find(item => item.source_path.endsWith(".png"))!;
  const text = state.manifest.artifacts.find(item => item.source_path.endsWith(".json"))!;
  const token = "synthetic-png-core", owner = "synthetic_" + "x".repeat(32);
  const bridge = createFileBridgeHttp(service, { token }, undefined, undefined, undefined, undefined, true);
  const core = createServer(async (req, res) => {
    if (!await bridge(req, res, new URL(req.url!, "http://localhost"))) { res.writeHead(404); res.end(); }
  });
  let gateway: ReturnType<typeof createMobileTaskGateway>;
  const mobile = createServer((req, res) => void gateway(req, res));
  async function listen(server: typeof core) {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); assert.ok(address && typeof address !== "string");
    return `http://127.0.0.1:${address.port}`;
  }
  const coreOrigin = await listen(core), origin = await listen(mobile);
  gateway = createMobileTaskGateway(origin, coreOrigin, owner, token);
  try {
    const link = `/api/file-bridge/input?task=${task}&artifact=${png.artifact_id}`;
    const preview = link + "&preview=1";
    assert.equal((await fetch(origin + preview)).status, 401);
    const login = await fetch(origin + "/login", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ token: owner }) });
    const headers = { Cookie: login.headers.get("set-cookie")!.split(";")[0]! };
    const html = await (await fetch(origin + "/file-bridge?task=" + task, { headers })).text();
    assert.ok(html.includes(`src="${preview.replaceAll("&", "&amp;")}"`));
    assert.ok(html.includes(`&amp;artifact=${png.artifact_id}">この資料で計画を依頼`));
    assert.match(html, /この資料で計画を依頼/);
    const image = await fetch(origin + preview, { headers });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/png");
    assert.equal(image.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), tinyBridgePng());
    const pinnedPreview = preview + "&manifest=" + bridgeManifestSha256(state.manifest);
    assert.deepEqual(Buffer.from(await (await fetch(origin + pinnedPreview, { headers })).arrayBuffer()), tinyBridgePng());
    assert.equal((await fetch(origin + preview + "&manifest=" + "f".repeat(64), { headers })).status, 404);
    assert.match((await fetch(origin + link, { headers })).headers.get("content-disposition")!, /^attachment;/);
    assert.equal((await fetch(origin + `/api/file-bridge/input?task=${task}&artifact=${text.artifact_id}&preview=1`, { headers })).status, 404);
    const fake = fakeDrive(), plan = await previewDriveTransfer(workspace, task, destination);
    assert.equal(fake.events.requests, 0);
    await publishApprovedDriveTransfer(workspace, task, destination, plan.scopeSha256, fake);
    const uploaded = [...fake.objects.values()].find(item => item.name === "screenshot.png")!;
    assert.equal(uploaded.mimeType, "image/png");
    assert.equal(uploaded.sha256Checksum, png.sha256);
    assert.deepEqual(fake.stored.get(uploaded.id), tinyBridgePng());
    await writeFile(join(workspace, "local", task, "inputs", png.source_path), tinyBridgePng({ filter: 1 }));
    assert.equal((await fetch(origin + preview, { headers })).status, 409);
  } finally {
    await Promise.all([core, mobile].map(server => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); })));
  }
}, true));

test("Muse return plans provision one private file and recover one stable response without Drive writes", () => fixture(async workspace => {
  const fake = fakeDrive(), input = await new TransferService(workspace).status(task);
  assert.ok(input);
  const outbound = await previewDriveTransfer(workspace, task, destination);
  const sent = await publishApprovedDriveTransfer(workspace, task, destination, outbound.scopeSha256, fake);
  const plan = await previewDriveMuseReturn(workspace, task, sent.folderId), tokens = fake.events.tokens;
  assert.equal(plan.path, "outputs/muse/report.json");
  assert.equal(plan.transferScopeSha256, outbound.scopeSha256);
  assert.deepEqual(plan.permissionIds, destination.permissionIds.slice().sort());
  const resultReader = new FileBridgeMuseResults(workspace);
  await assert.rejects(previewDriveMuseReturn(workspace, task, destination.folderId), /task folder/);
  await assert.rejects(provisionApprovedDriveMuseReturn(workspace, task, sent.folderId, "0".repeat(64), fake), /not approved/);
  await assert.rejects(pullApprovedDriveMuseReturn(workspace, task, sent.folderId, plan.scopeSha256, fake), /not been provisioned/);
  assert.equal(fake.events.tokens, tokens);

  const script = fileURLToPath(new URL("../scripts/negi-file-bridge.ts", import.meta.url));
  const cli = await promisify(execFile)(process.execPath, ["--import", import.meta.resolve("tsx"), script,
    "muse-return-plan", task, workspace, sent.folderId], { windowsHide: true });
  assert.deepEqual(JSON.parse(cli.stdout), plan);
  await assert.rejects(promisify(execFile)(process.execPath, ["--import", import.meta.resolve("tsx"), script,
    "muse-return-pull", task, workspace, sent.folderId, join(workspace, "absent-client.json"), "--approve-read-return", "0".repeat(64)], { windowsHide: true }),
  /Muse return read was not approved/);

  const allocations = fake.events.allocations;
  fake.faults.failFile = "report.json";
  await assert.rejects(provisionApprovedDriveMuseReturn(workspace, task, sent.folderId, plan.scopeSha256, fake), /session unavailable/);
  assert.equal((await readDriveTransferReceipts(workspace, input.manifest)).entries[0]?.museReturn, undefined);
  fake.faults.failFile = "";
  const ready = await provisionApprovedDriveMuseReturn(workspace, task, sent.folderId, plan.scopeSha256, fake);
  assert.equal(fake.events.allocations, allocations + 1);
  assert.equal(ready.state, "MUSE_RETURN_READY");
  assert.equal(fake.uploads.filter(name => name === "report.json").length, 1);
  const slot = fake.objects.get(ready.fileId)!;
  assert.equal(fake.objects.get(slot.parents![0]!)?.name, "muse");
  assert.equal(hash(fake.stored.get(slot.id)!), plan.placeholderSha256);
  const receipts = await readDriveTransferReceipts(workspace, input.manifest);
  assert.deepEqual(receipts.entries[0]?.museReturn, { fileId: slot.id, path: plan.path });
  assert.match(museDriveHandoff(input.manifest, sent.folderId, slot.id).prompt, /同じファイルID/);
  const reads = { getAccessToken: fake.getAccessToken, request: (async (url, init) => {
    assert.equal(init?.method, "GET");
    assert.doesNotMatch(String(url), /generateIds|\/upload\//);
    return fake.request(url, init);
  }) as typeof fetch };
  const pull = () => pullApprovedDriveMuseReturn(workspace, task, sent.folderId, plan.scopeSha256, reads);
  assert.deepEqual(await pull(), { state: "MUSE_RETURN_PENDING", fileId: slot.id });
  assert.deepEqual(await resultReader.list(input.manifest), { entries: [], needsCheck: false });

  const report = Buffer.from(JSON.stringify({ ...museResultTemplate(input.manifest), findings: ["返却ファイルの所見"],
    evidence_refs: ["inputs/notes.md"] }));
  const update = (data: Buffer, version: string) => {
    fake.stored.set(slot.id, data); Object.assign(slot, { version, size: String(data.length), sha256Checksum: hash(data) });
  };
  update(Buffer.from(JSON.stringify({ ...museResultTemplate(input.manifest), task_id: "WRONG-TASK", findings: ["invalid"] })), "2");
  await assert.rejects(pull(), /タスクIDが一致しません/);
  assert.equal((await resultReader.list(input.manifest)).entries.length, 0);
  update(report, "3");
  const imported = await pull();
  assert.equal(imported.state, "MUSE_RESULT_RECORDED");
  assert.deepEqual(imported.drive, { fileId: slot.id, version: "3", sha256: hash(report) });
  assert.equal(imported.producer_verified, false);
  assert.deepEqual(await pull(), imported);
  assert.deepEqual(await provisionApprovedDriveMuseReturn(workspace, task, sent.folderId, plan.scopeSha256, fake), ready);
  assert.equal(fake.uploads.filter(name => name === "report.json").length, 1);
  assert.deepEqual(fake.stored.get(slot.id), report);
  const local = await new FileBridgeMuseResults(workspace).list(input.manifest);
  assert.equal(local.entries.length, 1);
  assert.equal(local.entries[0]?.origin, "simulated-drive-return");
  assert.deepEqual(local.entries[0]?.drive, imported.drive);
  assert.deepEqual(local.entries[0]?.response.findings, ["返却ファイルの所見"]);
  const revised = Buffer.from(JSON.stringify(JSON.parse(report.toString("utf8")), null, 2) + "\n");
  update(revised, "4");
  const later = await pull();
  assert.equal(later.state, "MUSE_RESULT_RECORDED");
  assert.equal(later.result_id, imported.result_id);
  assert.deepEqual(later.drive, { fileId: slot.id, version: "4", sha256: hash(revised) });
  assert.deepEqual(await pull(), later);
  const route = createFileBridgeHttp(new TransferService(workspace), { token: "return-fixture" },
    manifest => readDriveTransferReceipts(workspace, manifest), resultReader);
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).catch(error => res.destroy(error)); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address(); assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/file-bridge?task=${task}`, { headers: { Cookie: "ebi_auth=return-fixture" } });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /模擬回答ファイル outputs\/muse\/report\.json を準備済み/);
    assert.match(html, /模擬Driveから回収・作成者未確認/);
    assert.match(html, /模擬Driveから回収・作成者未確認 · Drive版 4/);
    assert.ok(html.includes(hash(revised)));
    assert.match(html, /返却ファイルの所見/);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }

  const moving = { ...reads, request: (async (url, init) => {
    const reply = await reads.request(url, init);
    if (new URL(String(url)).searchParams.get("alt") === "media") slot.version = "5";
    return reply;
  }) as typeof fetch };
  await assert.rejects(pullApprovedDriveMuseReturn(workspace, task, sent.folderId, plan.scopeSha256, moving), /changed during download/);
  fake.faults.publicItem = slot.id;
  await assert.rejects(pull(), /access differs/);
  fake.faults.publicItem = "";
  fake.objects.delete(slot.id);
  await assert.rejects(provisionApprovedDriveMuseReturn(workspace, task, sent.folderId, plan.scopeSha256, fake), /previously provisioned/);
  assert.equal(fake.uploads.filter(name => name === "report.json").length, 1);
  assert.equal((await resultReader.list(input.manifest)).entries.length, 1);
}));

test("the browser exports a checked Drive plan and the upload accepts only the exact approved local document", () => fixture(async workspace => {
  const service = new TransferService(workspace), fake = fakeDrive();
  const route = createFileBridgeHttp(service, { token: "drive-plan-cookie" }, undefined, undefined, undefined,
    (id, dest, includeMuseReturn) => previewDriveTransfer(workspace, id, dest, includeMuseReturn));
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).then(found => {
    if (!found) { res.writeHead(404); res.end(); }
  }); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address(); assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port, detail = "/file-bridge?task=" + task, path = "/file-bridge/drive?task=" + task;
    const headers = { Cookie: "ebi_auth=drive-plan-cookie" };
    const post = (body: URLSearchParams, posted: HeadersInit = { ...headers, Origin: origin }) =>
      fetch(origin + path, { headers: posted, method: "POST", body });
    const originalStores = await readdir(workspace);
    assert.equal(loginReturnTo(path), path);
    assert.equal(loginReturnTo("/file-bridge/drive"), "/");
    assert.equal(loginReturnTo(path + "&next=https://foreign.invalid"), "/");
    const loggedOut = await fetch(origin + path, { redirect: "manual" });
    assert.equal(loggedOut.status, 302);
    assert.equal(loggedOut.headers.get("location"), "/login?returnTo=" + encodeURIComponent(path));
    assert.equal((await fetch(origin + path + "&task=" + task, { headers })).status, 400);
    const detailHtml = await (await fetch(origin + detail, { headers })).text();
    assert.match(detailHtml, /Google Driveの送信範囲を確認/);
    const localContents = /<details id="bridge-transfer-contents">([\s\S]+?)<\/details>/.exec(detailHtml)?.[1];
    assert.ok(localContents);
    const originalPlan = await previewDriveTransfer(workspace, task, destination);
    for (const file of originalPlan.files) assert.ok(localContents.includes(`${file.path} · ${file.bytes} B <code>SHA-256 ${file.sha256}</code>`));
    assert.ok(!localContents.includes(destination.folderId));
    assert.match(localContents, /instructions\.md/);
    assert.match(localContents, /manifest\.json/);
    const mobile = await (await fetch(origin + detail, { headers: { ...headers, "X-Negi-Mobile-Task-View": "1" } })).text();
    assert.ok(mobile.includes(localContents));
    assert.match(mobile, /送信先の指定と転送計画の保存は、自宅PC/);
    assert.doesNotMatch(mobile, /href="\/file-bridge\/drive/);
    const form = await fetch(origin + path, { headers });
    assert.equal(form.status, 200);
    const manifest = /name="manifest" value="([0-9a-f]{64})"/.exec(await form.text());
    assert.ok(manifest);
    const body = new URLSearchParams({ manifest: manifest[1]!, folder: destination.folderId, permissions: "reader_id\r\nowner_id" });
    assert.equal((await post(body, { Origin: origin })).status, 401);
    assert.equal((await post(body, { ...headers, Origin: "https://foreign.invalid" })).status, 403);
    const duplicate = new URLSearchParams(body); duplicate.append("folder", destination.folderId);
    assert.equal((await post(duplicate)).status, 400);
    const preview = await post(body);
    assert.equal(preview.status, 200);
    const html = await preview.text(), match = /id="bridge-drive-scope">([a-f0-9]{64})/.exec(html);
    assert.ok(match);
    const scope = match[1]!, downloaded = new URLSearchParams(body);
    downloaded.set("scope", scope);
    assert.match(html, /approved_root/);
    assert.match(html, /inputs\/analysis\/sample.json/);
    assert.match(html, /instructions.md/);
    assert.match(html, /manifest.json/);
    assert.match(html, /drive-check-plan.*送信先を読み取り確認/);
    assert.match(html, /drive-publish-plan/);
    assert.doesNotMatch(html, /sample-data-for-drive/);
    const changed = new URLSearchParams(downloaded); changed.set("folder", "elsewhere_root");
    assert.equal((await post(changed)).status, 409);
    changed.set("folder", destination.folderId); changed.set("manifest", "0".repeat(64));
    assert.equal((await post(changed)).status, 409);

    const download = await post(downloaded);
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("content-disposition"), 'attachment; filename="' + task + '-drive-plan.json"');
    assert.equal(download.headers.get("cache-control"), "no-store");
    const plan = await download.json();
    assert.deepEqual(plan, await previewDriveTransfer(workspace, task, destination));
    const combinedBody = new URLSearchParams(body); combinedBody.set("with_return", "1");
    const combinedPreview = await post(combinedBody);
    assert.equal(combinedPreview.status, 200);
    const combinedHtml = await combinedPreview.text();
    assert.match(combinedHtml, /同時に用意するMuse回答ファイル/);
    assert.match(combinedHtml, /outputs\/muse\/report\.json/);
    combinedBody.set("scope", scope);
    assert.equal((await post(combinedBody)).status, 409, "transfer-only approval cannot add a remote write");
    combinedBody.set("scope", /id="bridge-drive-scope">([a-f0-9]{64})/.exec(combinedHtml)![1]!);
    const combinedDownload = await post(combinedBody);
    assert.equal(combinedDownload.status, 200);
    assert.deepEqual(await combinedDownload.json(), await previewDriveTransfer(workspace, task, destination, true));
    assert.deepEqual(await readdir(workspace), originalStores);
    assert.equal(fake.events.tokens, 0);
    assert.equal(fake.events.requests, 0);

    const file = join(workspace, "..", "downloaded-plan.json"), altered = structuredClone(plan);
    altered.files[0].sha256 = "0".repeat(64);
    await writeFile(file, JSON.stringify(altered));
    await assert.rejects(publishApprovedDrivePlan(workspace, file, scope, fake), /plan differs/);
    await writeFile(file, JSON.stringify(plan));
    await assert.rejects(publishApprovedDrivePlan(workspace, file, "0".repeat(64), fake), /not approved/);
    assert.equal(fake.events.tokens, 0);
    assert.equal(fake.events.requests, 0);
    const sent = await publishApprovedDrivePlan(workspace, file, scope, fake);
    assert.equal(sent.state, "DRIVE_VERIFIED");
    assert.equal(sent.museHandoff, undefined);
    assert.deepEqual(fake.uploads, ["sample.json", "notes.md", "instructions.md", "manifest.json"]);
  } finally { await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done())); }
}));

test("approved publishing returns the same Muse handoff as reopening its retained receipt", t => fixture(async workspace => {
  const fake = fakeDrive(), plan = await previewDriveTransfer(workspace, task, destination);
  const planFile = join(workspace, "..", "approved-plan.json");
  await writeFile(planFile, JSON.stringify(plan));
  // Intercept the default transport inside this test process. No live Drive requests are made.
  t.mock.method(globalThis, "fetch", fake.request);
  const session = { getAccessToken: fake.getAccessToken };
  const sent = await publishApprovedDrivePlan(workspace, planFile, plan.scopeSha256, session);
  assert.equal(sent.state, "DRIVE_VERIFIED");
  const handoff = sent.museHandoff;
  assert.ok(handoff);
  assert.equal(handoff.state, "MUSE_HANDOFF_READY");
  assert.equal(handoff.task_id, task);
  assert.equal(handoff.manifest_sha256, plan.manifestSha256);
  assert.equal(handoff.folderUrl, `https://drive.google.com/drive/folders/${sent.folderId}`);
  assert.match(handoff.prompt, /inputs\/analysis\/sample\.json/);
  assert.doesNotMatch(handoff.prompt, /sample-data-for-drive|fixture-token|probe_id/);

  const script = fileURLToPath(new URL("../scripts/negi-file-bridge.ts", import.meta.url));
  const reopened = await promisify(execFile)(process.execPath, ["--import", "tsx", script, "muse-handoff", task, workspace, sent.folderId]);
  assert.deepEqual(JSON.parse(reopened.stdout), handoff);
  assert.deepEqual(await publishApprovedDrivePlan(workspace, planFile, plan.scopeSha256, session), sent);
  assert.equal(fake.events.allocations, 1);
  assert.deepEqual(fake.uploads, ["sample.json", "notes.md", "instructions.md", "manifest.json"]);
}));

test("an approved combined plan resumes answer preparation and hands off the original file ID", t => fixture(async workspace => {
  const fake = fakeDrive(), plan = await previewDriveTransfer(workspace, task, destination, true);
  assert.equal(plan.schema, "negi-drive-transfer-with-muse-return/1");
  const transferOnly = await previewDriveTransfer(workspace, task, destination), planFile = join(workspace, "..", "combined.json");
  assert.equal(plan.transferScopeSha256, transferOnly.scopeSha256);
  assert.notEqual(plan.scopeSha256, transferOnly.scopeSha256);
  const script = fileURLToPath(new URL("../scripts/negi-file-bridge.ts", import.meta.url));
  const cli = await promisify(execFile)(process.execPath, ["--import", import.meta.resolve("tsx"), script,
    "drive-plan", "--with-muse-return", task, workspace, destination.folderId, ...destination.permissionIds]);
  assert.deepEqual(JSON.parse(cli.stdout), plan);

  const localFetch = globalThis.fetch.bind(globalThis);
  let watchReadOnly = false, afterRequest: ((url: URL) => Promise<void>) | undefined;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (watchReadOnly) assert.equal(init?.method, "GET");
    const response = await fake.request(input, init);
    await afterRequest?.(new URL(String(input)));
    return response;
  });
  const session = { getAccessToken: fake.getAccessToken };
  const publish = (approval = plan.scopeSha256) => publishApprovedDrivePlan(workspace, planFile, approval, session);
  await writeFile(planFile, JSON.stringify({ ...plan, museReturn: { ...plan.museReturn, path: "outputs/muse/other.json" } }));
  await assert.rejects(publish(), /plan differs/);
  await writeFile(planFile, JSON.stringify(plan));
  await assert.rejects(publish(transferOnly.scopeSha256), /not approved/);
  const checkHandoff = () => checkApprovedMuseHandoff(workspace, planFile, plan.scopeSha256, session);
  await assert.rejects(checkHandoff(), /verified Drive transfer is unavailable/);
  assert.equal(fake.events.tokens, 0);
  const destinationCheck = await checkApprovedDrivePlan(workspace, planFile, plan.scopeSha256, session);
  assert.equal(destinationCheck.scopeSha256, plan.scopeSha256);
  assert.deepEqual(destinationCheck.museReturn, plan.museReturn);
  assert.equal(fake.events.allocations, 0);

  fake.faults.failFile = "report.json";
  await assert.rejects(publish(), /資料転送は照合済み.*Muse回答ファイルの準備は未完了.*session unavailable/);
  assert.deepEqual(fake.uploads, ["sample.json", "notes.md", "instructions.md", "manifest.json"]);
  const local = await new TransferService(workspace).status(task);
  assert.ok(local);
  const receipt = (await readDriveTransferReceipts(workspace, local.manifest)).entries[0];
  assert.ok(receipt);
  assert.equal(receipt.museReturn, undefined);
  const tokensBeforeReturn = fake.events.tokens;
  await assert.rejects(checkHandoff(), /answer file has not been provisioned/);
  assert.equal(fake.events.tokens, tokensBeforeReturn);
  fake.faults.failFile = "";
  const parent = [...fake.objects.values()].find(item => item.name === "muse")!;
  fake.objects.set("foreign_report", { id: "foreign_report", name: "report.json", parents: [parent.id], mimeType: "application/json", trashed: false });
  await assert.rejects(publish(), /another item/);
  fake.objects.delete("foreign_report");
  const sent = await publish();
  assert.ok("museReturn" in sent && sent.museReturn && sent.museHandoff);
  assert.equal(sent.scopeSha256, plan.scopeSha256);
  assert.equal(sent.folderId, receipt.folderId);
  assert.equal(fake.events.allocations, 2);
  const { fileId, scopeSha256 } = sent.museReturn;
  assert.ok(sent.museHandoff.prompt.includes("https://drive.google.com/open?id=" + fileId));
  assert.equal(hash(fake.stored.get(fileId)!), plan.museReturn.sha256);
  const reopened = await promisify(execFile)(process.execPath, ["--import", import.meta.resolve("tsx"), script, "muse-handoff", task, workspace, sent.folderId]);
  assert.deepEqual(JSON.parse(reopened.stdout), sent.museHandoff);

  watchReadOnly = true;
  const workspaceBefore = (await readdir(workspace, { recursive: true })).sort();
  const checked = await checkHandoff();
  assert.equal(checked.state, "MUSE_HANDOFF_CHECKED");
  assert.equal(checked.mode, "google-drive");
  assert.equal(checked.scopeSha256, plan.scopeSha256);
  assert.equal(checked.fileCount, sent.files.length);
  assert.equal(checked.returnFileId, fileId);
  assert.deepEqual(checked.museHandoff, sent.museHandoff);
  const notes = [...fake.objects.values()].find(item => item.name === "notes.md")!;
  const notesBytes = fake.stored.get(notes.id)!;
  fake.stored.set(notes.id, Buffer.alloc(notesBytes.length, 65));
  await assert.rejects(checkHandoff(), /Drive file SHA-256 differs/);
  fake.stored.set(notes.id, notesBytes);
  fake.faults.publicItem = notes.id;
  await assert.rejects(checkHandoff(), /access differs from approved users/);
  fake.faults.publicItem = "";
  fake.objects.set("foreign_notes", { ...notes, id: "foreign_notes" });
  await assert.rejects(checkHandoff(), /another item with this name/);
  fake.objects.delete("foreign_notes");
  const answerSlot = fake.objects.get(fileId)!;
  const priorAnswerHash = answerSlot.sha256Checksum;
  answerSlot.sha256Checksum = "a".repeat(64);
  await assert.rejects(checkHandoff(), /answer file has changed/);
  answerSlot.sha256Checksum = priorAnswerHash;
  assert.deepEqual((await readdir(workspace, { recursive: true })).sort(), workspaceBefore);
  assert.equal(fake.events.allocations, 2);
  watchReadOnly = false;

  const readyReceipt = (await readDriveTransferReceipts(workspace, local.manifest)).entries[0];
  const recovery = readyReceipt?.museReturnRead;
  assert.ok(recovery);
  assert.equal(recovery.fileId, fileId);
  assert.equal(recovery.returnScopeSha256, scopeSha256);
  assert.notEqual(recovery.scopeSha256, scopeSha256);
  assert.equal(recovery.manifestSha256, bridgeManifestSha256(local.manifest));
  const recoveryFile = join(workspace, "..", "recovery.json");
  const route = createFileBridgeHttp(new TransferService(workspace), { token: "recovery-fixture" },
    manifest => readDriveTransferReceipts(workspace, manifest));
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).catch(error => res.destroy(error)); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const tokensBeforePlan = fake.events.tokens, requestsBeforePlan = fake.events.requests;
  try {
    const address = server.address(); assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`, headers = { Cookie: "ebi_auth=recovery-fixture" };
    const detail = `${origin}/file-bridge?task=${task}`;
    const path = `/api/file-bridge/muse-return-plan?scope=${recovery.scopeSha256}&task=${task}`;
    const html = await (await localFetch(detail, { headers })).text();
    assert.ok(html.includes(path.replace("&", "&amp;")));
    assert.match(html, /muse-return-pull-plan/);
    assert.match(html, /--wait-minutes 5/);
    const mobileHeaders = { ...headers, "X-Negi-Mobile-Task-View": "1" };
    const mobile = await (await localFetch(detail, { headers: mobileHeaders })).text();
    assert.match(mobile, /回収計画は自宅PC/);
    assert.doesNotMatch(mobile, /muse-return-pull-plan|回収計画JSONを保存/);
    assert.equal((await localFetch(origin + path, { headers: mobileHeaders })).status, 404);
    assert.equal((await localFetch(origin + path)).status, 401);
    assert.equal((await localFetch(origin + path, { headers, method: "POST" })).status, 405);
    assert.equal((await localFetch(origin + path + "&task=" + task, { headers })).status, 400);
    assert.equal((await localFetch(origin + path.replace(recovery.scopeSha256, "0".repeat(64)), { headers })).status, 404);
    const download = await localFetch(origin + path, { headers });
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("content-disposition"), `attachment; filename="${task}-muse-return-plan.json"`);
    const raw = await download.text(); assert.deepEqual(JSON.parse(raw), recovery);
    await writeFile(recoveryFile, raw);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
  assert.equal(fake.events.tokens, tokensBeforePlan);
  assert.equal(fake.events.requests, requestsBeforePlan);
  const recoverPlan = () => pullApprovedDriveMuseReturnPlan(workspace, recoveryFile, recovery.scopeSha256, session);
  await assert.rejects(pullApprovedDriveMuseReturnPlan(workspace, recoveryFile, scopeSha256, session), /read was not approved/);
  await writeFile(recoveryFile, JSON.stringify({ ...recovery, fileId: "other_file" }));
  await assert.rejects(recoverPlan(), /differs from the verified local slot/);
  await assert.rejects(promisify(execFile)(process.execPath, ["--import", import.meta.resolve("tsx"), script,
    "muse-return-pull-plan", recoveryFile, workspace, join(workspace, "absent-client.json"), "--approve-read-return", recovery.scopeSha256, "--wait-minutes", "5"],
  { windowsHide: true }), /differs from the verified local slot/);
  await assert.rejects(promisify(execFile)(process.execPath, ["--import", import.meta.resolve("tsx"), script,
    "muse-return-pull-plan", recoveryFile, workspace, join(workspace, "absent-client.json"), "--approve-read-return", recovery.scopeSha256, "--wait-minutes", "11"],
  { windowsHide: true }), /Usage:.*--wait-minutes/);
  await writeFile(recoveryFile, JSON.stringify(recovery));
  const readyPath = join(workspace, `.drive-muse-return-${scopeSha256}-ready.json`);
  const reservationPath = join(workspace, `.drive-muse-return-${scopeSha256}.json`);
  const readyText = await readFile(readyPath, "utf8"), reservedText = await readFile(reservationPath, "utf8");
  try {
    assert.ok(readyText.includes(fileId) && reservedText.includes(fileId));
    await writeFile(readyPath, readyText.replace(fileId, "other_file"));
    await writeFile(reservationPath, reservedText.replace(fileId, "other_file"));
    await assert.rejects(recoverPlan(), /differs from the verified local slot/);
  } finally {
    await writeFile(readyPath, readyText); await writeFile(reservationPath, reservedText);
  }
  assert.equal(fake.events.tokens, tokensBeforePlan);
  assert.equal(fake.events.requests, requestsBeforePlan);
  const pending = { state: "MUSE_RETURN_PENDING", fileId };
  assert.deepEqual(await recoverPlan(), pending);

  const watch = () => waitForApprovedDriveMuseReturnPlan(workspace, recoveryFile, recovery.scopeSha256, session, 30);
  const afterPlaceholder = (update: () => Promise<void>) => {
    let downloaded = false;
    afterRequest = async url => {
      if (url.pathname === "/drive/v3/files/" + fileId && url.searchParams.get("alt") === "media") downloaded = true;
      if (downloaded && url.pathname === "/drive/v3/files/" + fileId + "/permissions") {
        afterRequest = undefined;
        await update();
      }
    };
  };
  watchReadOnly = true;
  let downloads = fake.events.checksumDownloads;
  assert.deepEqual(await watch(), pending);
  assert.equal(fake.events.checksumDownloads - downloads, 2, "one initial read and one final read after the wait");
  downloads = fake.events.checksumDownloads;
  afterPlaceholder(() => writeFile(recoveryFile, JSON.stringify({ ...recovery, fileId: "other_file" })));
  try { await assert.rejects(watch(), /differs from the verified local slot/); }
  finally { await writeFile(recoveryFile, JSON.stringify(recovery)); }
  assert.equal(fake.events.checksumDownloads - downloads, 1, "a changed plan cannot start a new Drive read");
  downloads = fake.events.checksumDownloads;
  afterPlaceholder(async () => { fake.faults.publicItem = fileId; });
  try { await assert.rejects(watch(), /Drive folder access differs from approved users/); }
  finally { fake.faults.publicItem = ""; }
  assert.equal(fake.events.checksumDownloads - downloads, 1, "a broader share is refused before the next download");

  const answerObject = { ...museResultTemplate(local.manifest), findings: ["合成回答"] };
  const answer = Buffer.from(JSON.stringify(answerObject));
  const results = new FileBridgeMuseResults(workspace), manifestSha256 = bridgeManifestSha256(local.manifest);
  const manual = await results.save(task, manifestSha256, JSON.stringify(answerObject, null, 2) + "\n");
  const resultRoot = join(workspace, ".muse-results", task), originalPath = join(resultRoot, manual.id + ".json");
  const originalBytes = await readFile(originalPath);
  afterPlaceholder(async () => {
    fake.stored.set(fileId, answer);
    Object.assign(fake.objects.get(fileId)!, { version: "2", size: String(answer.length), sha256Checksum: hash(answer) });
  });
  downloads = fake.events.checksumDownloads;
  const result = await watch();
  assert.equal(fake.events.checksumDownloads - downloads, 2, "waiting stops after importing the first completed answer");
  watchReadOnly = false;
  assert.deepEqual(await publish(), sent);
  assert.equal(fake.uploads.filter(name => name === "report.json").length, 1);
  assert.deepEqual(fake.stored.get(fileId), answer);
  const pull = () => pullApprovedDriveMuseReturn(workspace, task, sent.folderId, scopeSha256, session);
  assert.deepEqual(await recoverPlan(), result);
  assert.equal(result.state, "MUSE_RESULT_RECORDED");
  assert.equal(result.result_id, manual.id);
  assert.equal(result.origin, "drive-return");
  assert.deepEqual(result.drive, { fileId, version: "2", sha256: hash(answer) });
  assert.deepEqual(await Promise.all([pull(), pull()]), [result, result]);
  const reopenedResults = await new FileBridgeMuseResults(workspace).list(local.manifest);
  assert.equal(reopenedResults.needsCheck, false);
  assert.equal(reopenedResults.entries.length, 1);
  const [entry] = reopenedResults.entries;
  assert.equal(entry?.origin, "manual-paste");
  assert.equal(entry?.raw, manual.raw);
  assert.deepEqual(entry?.driveObservations?.map(({ origin, drive, raw }) => ({ origin, drive, raw })),
    [{ origin: "drive-return", drive: result.drive, raw: answer.toString("utf8") }]);
  assert.deepEqual(await results.read(local.manifest, manual.id), manual);
  assert.deepEqual(await readFile(originalPath), originalBytes);
  const sidecars = (await readdir(resultRoot)).filter(name => name.startsWith("drive-"));
  assert.equal(sidecars.length, 1);
  await writeFile(join(resultRoot, sidecars[0]!), "{}\n");
  assert.deepEqual(await results.list(local.manifest), { entries: [manual], needsCheck: true });
  await assert.rejects(pull(), /saved Muse result could not be verified/);
}));

test("mobile File Bridge distinguishes the last check from a saved answer for the same Drive slot", () => fixture(async workspace => {
  const fake = fakeDrive(), service = new TransferService(workspace), results = new FileBridgeMuseResults(workspace);
  const saved = (await service.status(task))!;
  const send = await previewDriveTransfer(workspace, task, destination);
  const sent = await publishApprovedDriveTransfer(workspace, task, destination, send.scopeSha256, fake);
  const returnPlan = await previewDriveMuseReturn(workspace, task, sent.folderId);
  const slot = await provisionApprovedDriveMuseReturn(workspace, task, sent.folderId, returnPlan.scopeSha256, fake);
  const readReceipts = () => readDriveTransferReceipts(workspace, saved.manifest);
  const readPlan = (await readReceipts()).entries[0]?.museReturnRead;
  assert.ok(readPlan);
  const pull = () => pullApprovedDriveMuseReturn(workspace, task, sent.folderId, returnPlan.scopeSha256, fake);

  const route = createFileBridgeHttp(service, { token: "return-check-fixture" }, readReceipts, results);
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")).catch(error => res.destroy(error)); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/file-bridge?task=${task}`;
    const headers = { Cookie: "ebi_auth=return-check-fixture", "X-Negi-Mobile-Task-View": "1" };
    const page = async () => {
      const before = fake.events.requests;
      const response = await fetch(url, { headers });
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.equal(fake.events.requests, before, "mobile read must not contact Drive");
      return html;
    };
    assert.match(await page(), /data-muse-return-state="unknown"/);
    assert.equal((await pull()).state, "MUSE_RETURN_PENDING");
    const pending = await page();
    assert.match(pending, /data-muse-return-state="pending"[^>]*>.*前回の確認では未回答.*<time datetime=/);
    assert.match(pending, /回収状況を更新/);

    const planPath = join(workspace, "approved-return-wait.json");
    await writeFile(planPath, JSON.stringify(readPlan));
    assert.equal((await waitForApprovedDriveMuseReturnPlan(workspace, planPath, readPlan.scopeSha256, fake, 20)).state, "MUSE_RETURN_PENDING");
    const expired = (await readReceipts()).entries[0];
    assert.ok(expired?.museReturnWaitExpiredAt);
    assert.match(await page(), /data-muse-return-wait="expired"/);
    assert.match(await page(), /待機上限までに回答を確認できませんでした/);
    const checkPathBefore = join(workspace, `.drive-muse-return-${readPlan.scopeSha256}-last-check.json`);
    const checkBefore = JSON.parse(await readFile(checkPathBefore, "utf8"));
    assert.deepEqual(Object.keys(checkBefore).sort(), ["checkedAt", "fileId", "mode", "schema", "scopeSha256", "state"]);
    const waitPath = join(workspace, `.drive-muse-return-${readPlan.scopeSha256}-wait-expired.json`);
    const waitOriginal = await readFile(waitPath, "utf8");
    const identicalCheck = await readFile(checkPathBefore, "utf8");
    await writeFile(checkPathBefore, identicalCheck);
    assert.equal((await readReceipts()).entries[0]?.museReturnWaitExpiredAt, undefined,
      "rewriting the same old-format bytes and checkedAt expires the prior wait observation");
    await writeFile(waitPath, waitOriginal.replace(slot.fileId, "other_file"));
    assert.match(await page(), /data-muse-return-state="held"/);
    await writeFile(waitPath, waitOriginal);
    assert.equal((await pull()).state, "MUSE_RETURN_PENDING");
    assert.equal((await readReceipts()).entries[0]?.museReturnWaitExpiredAt, undefined);
    assert.doesNotMatch(await page(), /data-muse-return-wait="expired"/);
    assert.equal(await readFile(waitPath, "utf8"), waitOriginal, "a newer read does not rewrite the retained wait record");
    const latestCheck = await readFile(checkPathBefore, "utf8");
    await writeFile(checkPathBefore, JSON.stringify({ ...JSON.parse(latestCheck), checkedAt: "2000-01-01T00:00:00.000Z" }, null, 2) + "\n");
    assert.equal((await readReceipts()).entries[0]?.museReturnWaitExpiredAt, undefined, "the old wait requires exactly its own check");
    await writeFile(checkPathBefore, latestCheck);

    fake.faults.publicItem = slot.fileId;
    try { await assert.rejects(pull(), /Drive folder access differs from approved users/); }
    finally { fake.faults.publicItem = ""; }
    assert.match(await page(), /data-muse-return-state="held"[^>]*>.*照合が必要.*<time datetime=/);

    const answer = Buffer.from(JSON.stringify({ ...museResultTemplate(saved.manifest), findings: ["合成回答"] }));
    fake.stored.set(slot.fileId, answer);
    Object.assign(fake.objects.get(slot.fileId)!, { version: "2", size: String(answer.length), sha256Checksum: hash(answer) });
    assert.equal((await pull()).state, "MUSE_RESULT_RECORDED");
    const recovered = await page();
    assert.match(recovered, /data-muse-return-state="recorded"[^>]*>.*回収済み.*<time datetime=/);
    assert.match(recovered, /href="#bridge-muse">保存した回答を開く/);

    const checkPath = join(workspace, `.drive-muse-return-${readPlan.scopeSha256}-last-check.json`);
    const original = await readFile(checkPath, "utf8");
    await writeFile(checkPath, original.replace(slot.fileId, "unrelated_file"));
    const tampered = await page();
    assert.match(tampered, /data-muse-return-state="held"/);
    assert.doesNotMatch(tampered, /data-muse-return-state="recorded"/);
    assert.match(tampered, /href="#bridge-muse">保存した回答を開く/);
    assert.equal(fake.uploads.filter(name => name === "report.json").length, 1);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}));

test("scope mismatch or broader Drive access blocks all upload requests", () => fixture(async workspace => {
  const fake = fakeDrive();
  const plan = await previewDriveTransfer(workspace, task, destination);
  assert.equal(plan.files.length, 4);
  assert.equal(plan.files.at(-1)?.path, "manifest.json");
  await assert.rejects(publishApprovedDriveTransfer(workspace, task, { ...destination, folderId: "other_root" }, plan.scopeSha256, fake), /not approved/);
  assert.equal(fake.events.tokens, 0); assert.equal(fake.events.requests, 0);
  fake.faults.account = "reader_id";
  await assert.rejects(publishApprovedDriveTransfer(workspace, task, destination, plan.scopeSha256, fake), /must own/);
  fake.faults.account = "owner_id";
  fake.faults.publicRoot = true;
  await assert.rejects(publishApprovedDriveTransfer(workspace, task, destination, plan.scopeSha256, fake), /access differs/);
  assert.equal(fake.events.allocations, 0); assert.deepEqual(fake.uploads, []); assert.deepEqual(fake.folders, []);
}));

test("approved Drive preflight reads only and distinguishes a name conflict from a resumable folder", () => fixture(async workspace => {
  const fake = fakeDrive(), file = join(workspace, "..", "drive-preflight.json");
  const plan = await previewDriveTransfer(workspace, task, destination);
  const readOnly = { getAccessToken: fake.getAccessToken, request: (async (input, init) => {
    const path = new URL(String(input)).pathname;
    assert.equal(init?.method, "GET");
    assert.doesNotMatch(path, /generateIds|^\/upload\//);
    return fake.request(input, init);
  }) as typeof fetch };
  const check = () => checkApprovedDrivePlan(workspace, file, plan.scopeSha256, readOnly);
  const originalFiles = await readdir(workspace);
  const tampered = structuredClone(plan);
  tampered.files[0]!.bytes++;
  await writeFile(file, JSON.stringify(tampered));
  await assert.rejects(check(), /plan differs/);
  await writeFile(file, JSON.stringify(plan));
  await assert.rejects(checkApprovedDrivePlan(workspace, file, "0".repeat(64), readOnly), /not approved/);
  assert.equal(fake.events.tokens, 0);

  assert.deepEqual(await check(), { state:"DRIVE_DESTINATION_VERIFIED", mode:"simulated", scopeSha256:plan.scopeSha256,
    taskId:task, folderId:destination.folderId, permissionCount:2, fileCount:plan.files.length,
    bytes:plan.files.reduce((sum, item) => sum+item.bytes, 0), taskFolder:"available" });
  fake.faults.account = "reader_id";
  await assert.rejects(check(), /must own/);
  fake.faults.account = "owner_id";
  fake.faults.publicRoot = true;
  await assert.rejects(check(), /access differs/);
  fake.faults.publicRoot = false;
  fake.objects.set("foreign", { id:"foreign", name:task, parents:[destination.folderId], mimeType:folderMime, trashed:false });
  await assert.rejects(check(), /another item with this name/);
  fake.objects.delete("foreign");
  assert.equal(fake.events.allocations, 0);
  assert.deepEqual(await readdir(workspace), originalFiles);

  const stopBeforeCreate = { ...fake, request: (async (input, init) => new URL(String(input)).pathname === "/drive/v3/files" && init?.method === "POST"
    ? Response.json({}, { status:503 }) : fake.request(input, init)) as typeof fetch };
  await assert.rejects(publishApprovedDrivePlan(workspace, file, plan.scopeSha256, stopBeforeCreate), /503/);
  assert.equal((await check()).taskFolder, "reserved-not-created");
  assert.equal(fake.events.allocations, 1);
  assert.deepEqual(fake.uploads, []);
  const published = await publishApprovedDrivePlan(workspace, file, plan.scopeSha256, fake);
  assert.equal((await check()).taskFolder, "existing-reserved");
  const delayedListing = { ...readOnly, request: (async (input, init) => new URL(String(input)).pathname === "/drive/v3/files"
    ? Response.json({ files: [] }) : readOnly.request(input, init)) as typeof fetch };
  assert.equal((await checkApprovedDrivePlan(workspace, file, plan.scopeSha256, delayedListing)).taskFolder, "existing-reserved");
  fake.faults.publicItem = published.folderId;
  await assert.rejects(check(), /access differs/);
  assert.equal(fake.events.allocations, 1);
  assert.deepEqual(fake.uploads, ["sample.json", "notes.md", "instructions.md", "manifest.json"]);
}));

test("the dedicated exchange is owner-only, retained across reruns, and usable with the same approved account", () => fixture(async workspace => {
  const fake = fakeDrive(true), oauthClient = "example.apps.googleusercontent.com";
  const exchange = await provisionApprovedDriveExchange(workspace, oauthClient, fake);
  assert.deepEqual(exchange.permissionIds, ["owner_id"]);
  assert.equal(await readDriveExchangeDestination(workspace), null, "a simulated destination is never suggested");
  assert.match(exchange.name, /^Negi-Teams-Exchange-[a-f0-9]{8}$/);
  assert.deepEqual(await provisionApprovedDriveExchange(workspace, oauthClient, fake), exchange);
  assert.equal(fake.events.allocations, 1); assert.deepEqual(fake.folders, [exchange.name]);
  await assert.rejects(provisionApprovedDriveExchange(workspace, "other.apps.googleusercontent.com", fake), /reservation differs/);
  const plan = await previewDriveTransfer(workspace, task, exchange);
  const result = await publishApprovedDriveTransfer(workspace, task, exchange, plan.scopeSha256, fake);
  assert.equal(result.state, "DRIVE_VERIFIED");
  assert.deepEqual(fake.objects.get(result.folderId)?.parents, [exchange.folderId]);
  assert.deepEqual(fake.uploads, ["sample.json", "notes.md", "instructions.md", "manifest.json"]);
}));

test("the PC reuses only an owner-verified exchange and a plan still requires explicit approval", t => fixture(async workspace => {
  const fake = fakeDrive(true), client = "verified-example.apps.googleusercontent.com";
  const reservation = join(workspace, ".drive-exchange.json"), verified = join(workspace, ".drive-exchange-verified.json");
  const session = { getAccessToken: fake.getAccessToken }, localFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === "https://www.googleapis.com") return fake.request(input, init);
    assert.equal(url.protocol, "http:");
    assert.equal(url.hostname, "127.0.0.1");
    return localFetch(input, init);
  });
  fake.faults.publicRoot = true;
  await assert.rejects(provisionApprovedDriveExchange(workspace, client, session), /access differs/);
  assert.equal(await readDriveExchangeDestination(workspace), null);
  const { scopeSha256, ids } = JSON.parse(await readFile(reservation, "utf8"));
  await writeFile(reservation, JSON.stringify({ scopeSha256, ids }, null, 2) + "\n");
  fake.faults.publicRoot = false;
  const exchange = await provisionApprovedDriveExchange(workspace, client, session);
  assert.equal(exchange.folderId, ids[0]);
  assert.equal(fake.events.allocations, 1);
  const destination = await readDriveExchangeDestination(workspace);
  assert.deepEqual(destination, { folderId: exchange.folderId, permissionIds: ["owner_id"] });
  assert.doesNotMatch(await readFile(verified, "utf8"), /fixture-token/);
  assert.ok(destination);
  const route = createFileBridgeHttp(new TransferService(workspace), { token: "exchange-fixture" }, undefined, undefined, undefined,
    (id, selected, includeReturn) => previewDriveTransfer(workspace, id, selected, includeReturn),
    false, () => readDriveExchangeDestination(workspace));
  const server = createServer((req, res) => { void route(req, res, new URL(req.url!, "http://localhost")); });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address(); assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port, path = origin + "/file-bridge/drive?task=" + task;
    const headers = { Cookie: "ebi_auth=exchange-fixture" }, before = fake.events.requests;
    assert.equal((await fetch(path, { redirect: "manual" })).status, 302);
    const mobile = await (await fetch(path, { headers: { ...headers, "X-Negi-Mobile-Task-View": "1" } })).text();
    assert.ok(!mobile.includes(destination.folderId));
    const page = await (await fetch(path, { headers })).text();
    assert.ok(page.includes(`name="folder" maxlength="128" value="${destination.folderId}"`));
    assert.match(page, /rows="3" required>owner_id<\/textarea>/);
    assert.doesNotMatch(page, /googleusercontent\.com|fixture-token/);
    const manifest = /name="manifest" value="([a-f0-9]{64})"/.exec(page)?.[1];
    assert.ok(manifest);
    const form = new URLSearchParams({ manifest, folder: destination.folderId, permissions: "owner_id", with_return: "1" });
    const post = () => fetch(path, { method: "POST", body: form, headers: { ...headers, Origin: origin } });
    const preview = await (await post()).text(), scope = /id="bridge-drive-scope">([a-f0-9]{64})/.exec(preview)?.[1];
    assert.ok(scope);
    form.set("scope", scope);
    assert.deepEqual(await (await post()).json(), await previewDriveTransfer(workspace, task, destination, true));
    assert.equal(fake.events.requests, before);
    assert.deepEqual(fake.uploads, []);

    const saved = JSON.parse(await readFile(verified, "utf8"));
    await writeFile(verified, JSON.stringify({ ...saved, owner: "unexpected_owner" }, null, 2) + "\n");
    await assert.rejects(readDriveExchangeDestination(workspace), /reservation differs/);
    const held = await (await fetch(path, { headers })).text();
    assert.ok(!held.includes(destination.folderId));
    assert.match(held, /保存済みの宛先を照合できませんでした/);
  } finally { await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done())); }
}));

test("Drive uploads resume by range, verify bytes and publish the manifest last", () => fixture(async workspace => {
  const fake = fakeDrive(); fake.faults.interrupt = true;
  const plan = await previewDriveTransfer(workspace, task, destination);
  const result = await publishApprovedDriveTransfer(workspace, task, destination, plan.scopeSha256, fake);
  assert.equal(result.state, "DRIVE_VERIFIED");
  assert.equal(fake.events.probes, 1); assert.ok(fake.suffixes.includes(3));
  assert.equal(fake.events.checksumDownloads, 1);
  assert.deepEqual(fake.uploads, ["sample.json", "notes.md", "instructions.md", "manifest.json"]);
  for (const file of result.files) assert.equal(hash(fake.stored.get(file.id)!), file.sha256);
  const local = await new TransferService(workspace).status(task);
  assert.ok(local);
  const saved = await readDriveTransferReceipts(workspace, local.manifest);
  assert.equal(saved.needsCheck, false);
  assert.equal(saved.entries.length, 1);
  assert.deepEqual(saved.entries[0]!.files, result.files);
  assert.equal(saved.entries[0]!.mode, "simulated");
  assert.equal(saved.entries[0]!.folderId, result.folderId);
  assert.deepEqual(await publishApprovedDriveTransfer(workspace, task, destination, plan.scopeSha256, fake), result);
  assert.deepEqual(await readDriveTransferReceipts(workspace, local.manifest), saved);
  assert.equal(fake.events.allocations, 1); assert.equal(fake.uploads.length, 4);
  const receipt = (await readdir(workspace)).find(name => /^\.drive-transfer-[a-f0-9]+\.json$/.test(name));
  assert.ok(receipt);
  const contents = await readFile(join(workspace, receipt), "utf8");
  assert.match(contents, /reserved_0/);
  assert.doesNotMatch(contents, /fixture-token|upload_id/);
  const receiptRoot = join(workspace, ".drive-receipts", task);
  const [storedName] = await readdir(receiptRoot);
  assert.ok(storedName);
  const path = join(receiptRoot, storedName);
  const evidence = await readFile(path, "utf8");
  assert.doesNotMatch(evidence, /fixture-token|upload_id/);
  const script = fileURLToPath(new URL("../scripts/negi-file-bridge.ts", import.meta.url));
  const handoff = (id = result.folderId) => promisify(execFile)(process.execPath, ["--import", "tsx", script, "muse-handoff", task, workspace, id]);
  await assert.rejects(handoff(), /verified Google Drive task folder not found/);
  await writeFile(path, evidence.replace('"mode": "simulated"', '"mode": "google-drive"'));
  assert.deepEqual(await readDriveTransferReceipts(workspace, local.manifest), { entries: [], needsCheck: true });
  await assert.rejects(handoff(), /verified Google Drive task folder not found/);

  // A local fixture for reading the live receipt format. Its Drive bytes were supplied by fakeDrive.
  await writeFile(join(workspace, receipt), contents.replace('"mode": "simulated"', '"mode": "google-drive"'));
  const resultJson = JSON.parse((await handoff()).stdout);
  assert.equal(resultJson.state, "MUSE_HANDOFF_READY");
  assert.equal(resultJson.manifest_sha256, plan.manifestSha256);
  assert.equal(resultJson.folderUrl, `https://drive.google.com/drive/folders/${result.folderId}`);
  assert.match(resultJson.prompt, /inputs\/analysis\/sample\.json/);
  assert.doesNotMatch(resultJson.prompt, /sample-data-for-drive|fixture-token|probe_id|検証値/);
  await assert.rejects(handoff(destination.folderId), /verified Google Drive task folder not found/);

  await writeFile(path, evidence.replace(result.files[0]!.sha256, "0".repeat(64)));
  assert.deepEqual(await readDriveTransferReceipts(workspace, local.manifest), { entries: [], needsCheck: true });
}));

test("a restarted transfer reuses saved IDs and stops on a wrong session origin or checksum", () => fixture(async workspace => {
  const fake = fakeDrive(), plan = await previewDriveTransfer(workspace, task, destination);
  fake.faults.failFile = "notes.md";
  await assert.rejects(publishApprovedDriveTransfer(workspace, task, destination, plan.scopeSha256, fake), /session unavailable/);
  assert.deepEqual(fake.uploads, ["sample.json"]);
  const local = await new TransferService(workspace).status(task);
  assert.ok(local);
  assert.deepEqual(await readDriveTransferReceipts(workspace, local.manifest), { entries: [], needsCheck: false });
  fake.faults.failFile = ""; fake.faults.invalidSession = true;
  await assert.rejects(publishApprovedDriveTransfer(workspace, task, destination, plan.scopeSha256, fake), /unapproved Drive session/);
  assert.deepEqual(fake.uploads, ["sample.json"]);
  fake.faults.invalidSession = false;
  const result = await publishApprovedDriveTransfer(workspace, task, destination, plan.scopeSha256, fake);
  assert.equal(fake.events.allocations, 1);
  assert.deepEqual(fake.uploads, ["sample.json", "notes.md", "instructions.md", "manifest.json"]);
  fake.objects.get(result.files[0]!.id)!.sha256Checksum = "0".repeat(64);
  await assert.rejects(publishApprovedDriveTransfer(workspace, task, destination, plan.scopeSha256, fake), /SHA-256 differs/);
  fake.objects.get(result.files[0]!.id)!.sha256Checksum = result.files[0]!.sha256;
  fake.faults.publicItem = result.files[0]!.id;
  await assert.rejects(publishApprovedDriveTransfer(workspace, task, destination, plan.scopeSha256, fake), /access differs/);
  assert.equal(fake.uploads.length, 4);
}));
