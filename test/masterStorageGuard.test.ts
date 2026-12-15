import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rename, rm, unlink, link, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { invokeMasterStorage, masterStorageChildEnv, masterStorageHelperSources, masterStorageTicket, withMasterStorageGuard } from "../src/server/orchestration/masterStorageGuard.ts";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { plannerDraftId } from "../src/server/orchestration/taskPlannerDraft.ts";

async function fixture(run: (data: { dir: string; root: string }) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "negi-master-storage-"));
  try { await run({ dir, root: join(dir, "日本語の会話") }); } finally { await rm(dir, { recursive: true, force: true }); }
}
const windows = { skip: process.platform !== "win32" };

test("protected server Task receipts publish with their namespace through the same native authority", windows, async () => fixture(async ({ root }) => {
  await withMasterStorageGuard(root, async () => {
    const proofs = await HumanReviewProofStore.open(root, 24000, { secret: "server-owned-test-secret-long-enough" });
    const signed = await proofs.createTaskExecutionReceipt({ runId: "run", configSha256: "a".repeat(64), bindingHash: "b".repeat(64),
      attemptId: "attempt", intentId: "intent", action: "thread", data: { threadId: "thread" } });
    assert.deepEqual(await proofs.readTaskExecutionReceipt(signed.evidenceRef), signed.receipt);
    assert.equal(await proofs.read(signed.receipt.id), null);
    const revision = await proofs.createTaskResultRevisionReceipt({ runId: "run", configSha256: "a".repeat(64), bindingHash: "b".repeat(64),
      revision: 1, action: "adoption", data: { payloadRef: "payload#sha256=" + "c".repeat(64), authorityRef: "user:http-review:fixture" } });
    assert.deepEqual(await proofs.readTaskResultRevisionReceipt(revision.evidenceRef), revision.receipt);
    assert.equal(await proofs.read(revision.receipt.id), null);
    const planner = await proofs.createTaskPlannerReceipt({ masterId: "master", threadId: "thread", turnId: "turn", callId: "call",
      workId: "master-123e4567-e89b-42d3-a456-426614174000", settingsSha256: "a".repeat(64), turnRequestSha256: "b".repeat(64),
      profileHash: "c".repeat(64), conversationRequestId: "123e4567-e89b-42d3-a456-426614174000", conversationSha256: "d".repeat(64),
      requestRef: "request#sha256=" + "b".repeat(64), providerRef: "provider#sha256=" + "e".repeat(64), projectExecutionId: "project",
      planSha256: "f".repeat(64), argumentsSha256: createHash("sha256").update("{}").digest("hex"), argumentsJson: "{}", model: "fixture", providerId: "openai", effort: "medium",
      accountRef: "account-" + "2".repeat(64), cwd: root, tool: "negi_propose_task" });
    const observed = await proofs.readTaskPlannerReceipt(planner);
    assert.equal(observed.source, "server-task-planner");
    assert.equal(await proofs.read(observed.id), null);
    const id = plannerDraftId(observed.data as unknown as Parameters<typeof plannerDraftId>[0]);
    const draft = { schema: "negi-task-planner-draft/1", runId: `task-${id}`, projectId: "project", projectExecutionId: "project",
      configuration: { version: 2, hash: "a".repeat(64) }, baseSha: "b".repeat(40), rolesSha256: "c".repeat(64),
      rolesRef: join(root, "roles.json") + "#sha256=" + "d".repeat(64), catalogsRef: join(root, "catalogs.json") + "#sha256=" + "e".repeat(64),
      sources: Array.from({ length: 40 }, (_, i) => ({ id: `source-${i}`, kind: "Spec", version: 1, sha256: "f".repeat(64), path: "spec/" + "x".repeat(100) + i + ".md" })) };
    const argumentsJson = JSON.stringify({ long: '\\"'.repeat(2300) });
    const draftData = { ...observed.data, argumentsJson, argumentsSha256: createHash("sha256").update(argumentsJson).digest("hex"), draftJson: JSON.stringify(draft) };
    const savedDraft = await proofs.createTaskPlannerDraftReceipt(draftData);
    assert.ok((await readFile(join(root, `task-planner-${id}.json`))).length > 24_000, "large V2 receipt exceeds the unchanged legacy bound");
    assert.equal(await proofs.createTaskPlannerDraftReceipt(draftData), savedDraft);
    const reopened = await HumanReviewProofStore.open(root, 24000, { secret: "server-owned-test-secret-long-enough" });
    assert.equal((await reopened.findTaskPlannerDraft(id))?.evidenceRef, savedDraft);
    assert.equal((await proofs.readTaskPlannerReceipt(savedDraft)).schema, "negi-task-planner-receipt/2");
    await assert.rejects(proofs.createTaskPlannerDraftReceipt({ ...draftData, draftJson: JSON.stringify({ ...draft, baseSha: "c".repeat(40) }) }), /already owns a different/);
    const partial = join(root, `task-planner-${id}.json.pending-123e4567-e89b-42d3-a456-426614174000`);
    await writeFile(partial, "partial");
    const nextData = { ...draftData, callId: "another-call" }, nextId = plannerDraftId(nextData as unknown as Parameters<typeof plannerDraftId>[0]);
    await assert.rejects(proofs.createTaskPlannerDraftReceipt({ ...nextData, draftJson: JSON.stringify({ ...draft, runId: `task-${nextId}` }) }), /requires reconciliation/);
    assert.equal(await proofs.createTaskPlannerDraftReceipt(draftData), savedDraft, "existing exact draft is still read-only while partial publication is held");
    assert.equal(await readFile(partial, "utf8"), "partial");
    await assert.rejects(proofs.readTaskExecutionReceipt(planner), /reference invalid/);
    await assert.rejects(invokeMasterStorage({ action: "publish-proof", root, pending: "other.json.pending-anything", final: "other.json", storageTicket: masterStorageTicket(root) }));
  });
}));

test("native helper environment excludes all credentials and case aliases", () => {
  assert.deepEqual(masterStorageChildEnv({ Path: "system", SystemRoot: "windows", TEMP: "tmp",
    EBI_AUTH_TOKEN: "private", negi_policy_signing_secret: "private", NEGI_POLICY_CONFIG: "private",
    OPENAI_API_KEY: "private", PYTHONPATH: "untrusted" }), { Path: "system", SystemRoot: "windows", TEMP: "tmp" });
});
test("both native helpers are fingerprinted and changed source is held before execution", async () => fixture(async ({ dir }) => {
  const trusted = await masterStorageHelperSources(resolve("scripts"));
  for (const row of trusted) await writeFile(join(dir, row.name + ".py"), row.source);
  assert.deepEqual((await masterStorageHelperSources(dir)).map(row => row.source), trusted.map(row => row.source));
  for (const row of trusted) {
    await writeFile(join(dir, row.name + ".py"), row.source + "\nraise RuntimeError('untrusted')\n");
    await assert.rejects(masterStorageHelperSources(dir), /保存処理|確認が必要/);
    await writeFile(join(dir, row.name + ".py"), row.source);
  }
}));

test("read-only acquisition never creates a missing authority or guard", windows, async () => fixture(async ({ root }) => {
  await assert.rejects(withMasterStorageGuard(root, async () => { throw Error("must not enter"); }, { createIfMissing: false }));
  await assert.rejects(readFile(root + ".storage-guard-v1.lock"), { code: "ENOENT" });
  await assert.rejects(readFile(root), { code: "ENOENT" });
  await assert.rejects(withMasterStorageGuard(root + ".", async () => { throw Error("must not enter"); }));
  await assert.rejects(readFile(root + "..storage-guard-v1.lock"), { code: "ENOENT" });
}));

test("the same helper releases a read lease after nested readers and retains callback errors", windows, async () => fixture(async ({ root }) => {
  const options = { createIfMissing: false, reuseHelper: true };
  await assert.rejects(withMasterStorageGuard(root, async () => assert.fail("unexpected creation"), options));
  await assert.rejects(readFile(root + ".storage-guard-v1.lock"), { code: "ENOENT" });
  await mkdir(root);
  await withMasterStorageGuard(root, async () => {});
  const originalError = new Error("read failed");
  let nested: Promise<void> | undefined;
  await assert.rejects(withMasterStorageGuard(root, async () => {
    const ticket = masterStorageTicket(root);
    assert.equal(ticket?.pid, process.pid);
    nested = withMasterStorageGuard(root, async () => {
      assert.deepEqual(masterStorageTicket(root), ticket);
      assert.deepEqual(await invokeMasterStorage({ action: "acquire", root }), { notAcquired: true });
    });
    throw originalError;
  }, options), error => error === originalError);
  assert.ok(nested);
  await nested;
  await withMasterStorageGuard(root, async () => assert.equal(masterStorageTicket(root)?.pid, process.pid), options);
}));

test("losing the read lease helper keeps the exact Node owner's lock held until exit", windows, async () => fixture(async ({ root }) => {
  await mkdir(root);
  await withMasterStorageGuard(root, async () => {});
  const module = pathToFileURL(resolve("src/server/orchestration/masterStorageGuard.ts")).href;
  const source = String.raw`
const assert = require('node:assert/strict');
const processes = require('node:child_process'), originalSpawn = processes.spawn;
const { once } = require('node:events');
let helper;
processes.spawn = function(executable, args, options) {
  const child = originalSpawn.call(this, executable, args, options);
  if (args.includes('--lease-session')) helper = child;
  return child;
};
require('node:module').syncBuiltinESMExports();
(async () => {
  const guard = await import(${JSON.stringify(module)});
  let raw = ''; for await (const chunk of process.stdin) raw += chunk;
  const root = JSON.parse(raw).root;
  let entered = 0;
  await assert.rejects(guard.withMasterStorageGuard(root, async () => {
    entered++; assert.ok(helper);
    const closed = once(helper, 'close');
    helper.kill(); await closed;
  }, { createIfMissing: false, reuseHelper: true }), { name: 'MasterStorageHeldError' });
  assert.equal(entered, 1);
  assert.equal(guard.masterStorageReadyForShutdown(), false);
  assert.deepEqual(await guard.invokeMasterStorage({ action: 'acquire', root }), { notAcquired: true });
  console.log('held until owner exit');
})().catch(error => { console.error(String(error)); process.exitCode = 1; });`;
  const child = spawn(process.execPath, ["--import", "tsx", "-e", source], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let output = "", errors = "";
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-1000); });
  const closed = new Promise<number | null>((accept, reject) => { child.once("close", accept); child.once("error", reject); });
  const timer = setTimeout(() => child.kill(), 10000);
  child.stdin.end(JSON.stringify({ root }));
  try { assert.equal(await closed, 0, errors); assert.equal(output.trim(), "held until owner exit"); }
  finally { clearTimeout(timer); child.kill(); await closed; }
  await withMasterStorageGuard(root, async () => {}, { createIfMissing: false, reuseHelper: true });
}));

test("Node-owned exclusion survives helper exit and preserves an empty sibling before authority creation", windows, async () => fixture(async ({ root, dir }) => {
  let calls = 0;
  await withMasterStorageGuard(root, async () => {
    calls++; const ticket = masterStorageTicket(root); assert.equal(ticket?.pid, process.pid);
    assert.deepEqual(await invokeMasterStorage({ action: "acquire", root }), { notAcquired: true });
    await assert.rejects(unlink(root + ".storage-guard-v1.lock"));
    await assert.rejects(rename(dir, dir + "-swapped"));
    await assert.rejects(readFile(root), { code: "ENOENT" });
    ticket!.root = "mutated copy"; assert.equal(masterStorageTicket(root)?.root, root);
  });
  assert.equal(calls, 1); assert.equal(masterStorageTicket(root), undefined);
  assert.equal((await readFile(root + ".storage-guard-v1.lock")).length, 0);
  await withMasterStorageGuard(root, async () => { calls++; }); assert.equal(calls, 2);
}));

test("same-root calls wait for exact release, while another authority can proceed", windows, async () => fixture(async ({ root, dir }) => {
  let release!: () => void, entered!: () => void;
  const pause = new Promise<void>(accept => { release = accept; }), ready = new Promise<void>(accept => { entered = accept; });
  const order: string[] = [];
  const first = withMasterStorageGuard(root, async () => { order.push("first"); entered(); await pause; order.push("first done"); });
  await ready;
  const second = withMasterStorageGuard(root, async () => { order.push("second"); });
  await withMasterStorageGuard(join(dir, "other"), async () => { order.push("other"); });
  assert.deepEqual(order, ["first", "other"]); release(); await Promise.all([first, second]);
  assert.deepEqual(order, ["first", "other", "first done", "second"]);
}));

test("outer release joins a started nested write even when its caller did not await it", windows, async () => fixture(async ({ root }) => {
  let release!: () => void, entered!: () => void;
  const pause = new Promise<void>(accept => { release = accept; }), ready = new Promise<void>(accept => { entered = accept; });
  let nested!: Promise<void>, outerDone = false;
  const outer = withMasterStorageGuard(root, async () => {
    nested = withMasterStorageGuard(root, async () => { entered(); await pause; }); await ready;
  }).then(() => { outerDone = true; });
  await ready; assert.deepEqual(await invokeMasterStorage({ action: "acquire", root }), { notAcquired: true });
  assert.equal(outerDone, false); release(); await Promise.all([outer, nested]);
  assert.equal(outerDone, true); await withMasterStorageGuard(root, async () => {});
}));

test("foreign parent and malformed tickets cannot release an active Node-owned guard", windows, async () => fixture(async ({ root }) => {
  await withMasterStorageGuard(root, async () => {
    const ticket = masterStorageTicket(root)!;
    await assert.rejects(invokeMasterStorage({ action: "release", ticket: { ...ticket, handles: [...ticket.handles].reverse() } }));
    const child = spawn(process.execPath, ["--import", "tsx", "-e", `import(${JSON.stringify(pathToFileURL(resolve("src/server/orchestration/masterStorageGuard.ts")).href)}).then(async m => {let raw=''; for await(const c of process.stdin)raw+=c; try{await m.invokeMasterStorage({action:'release',ticket:JSON.parse(raw)});process.exitCode=2;}catch{console.log('foreign held');}});`], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let output = ""; child.stdout.on("data", chunk => { output += chunk; }); child.stderr.resume();
    const closed = new Promise<number | null>((accept, reject) => { child.once("close", accept); child.once("error", reject); });
    const timer = setTimeout(() => child.kill(), 5000);child.stdin.end(JSON.stringify(ticket));
    try { assert.equal(await closed, 0); } finally { clearTimeout(timer);child.kill();await closed; }
    assert.equal(output.trim(), "foreign held");
    assert.deepEqual(await invokeMasterStorage({ action: "acquire", root }), { notAcquired: true });
  });
}));

test("termination of the exact Node owner releases native handles without removing the guard file", windows, async () => fixture(async ({ root }) => {
  const module = pathToFileURL(resolve("src/server/orchestration/masterStorageGuard.ts")).href;
  const source = String.raw`import(${JSON.stringify(module)}).then(async m => {let raw='';for await(const c of process.stdin){raw+=c;if(raw.includes('\n'))break;}await m.withMasterStorageGuard(JSON.parse(raw).root,async()=>{console.log('held');await new Promise(()=>{setInterval(()=>{},1000);});});});`;
  const child = spawn(process.execPath, ["--import", "tsx", "-e", source], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  child.stderr.resume();let output = "";
  const closed = new Promise<number | null>((accept, reject) => { child.once("close", accept);child.once("error", reject); });
  const ready = new Promise<void>(accept => { child.stdout.on("data", chunk => { output += chunk;if (output.includes("held")) accept(); }); });
  const timer = setTimeout(() => child.kill(), 5000);child.stdin.write(JSON.stringify({ root }) + "\n");
  try { await Promise.race([ready, closed.then(() => { throw Error("owner closed before admission"); })]);
    await assert.rejects(withMasterStorageGuard(root, async () => { throw Error("must not enter"); }));
  } finally { clearTimeout(timer);child.kill();await closed; }
  await withMasterStorageGuard(root, async () => {});
  assert.equal((await readFile(root + ".storage-guard-v1.lock")).length, 0);
}));

test("CLOSE_SOURCE false status after native close still attempts both validated sources", windows, async () => fixture(async ({ root }) => {
  const module = pathToFileURL(resolve("src/server/orchestration/masterStorageGuard.ts")).href;
  const python = `import json,sys\nsys.path.insert(0,sys.argv[1])\nimport negi_master_storage_guard as m\nticket=json.loads(sys.stdin.buffer.read().decode('utf-8'))\nk=m.native()\noriginal=k.DuplicateHandle\nclosed=[]\ndef injected(*args):\n result=original(*args)\n if args[-1]==1:\n  closed.append(int(args[1]));return 0\n return result\nk.DuplicateHandle=injected\nm.native=lambda:k\nm.release(ticket)\nassert closed==list(map(int,ticket['handles']))\nprint('closed 2')\n`;
  const source = String.raw`import(${JSON.stringify(module)}).then(async m=>{
let raw='';for await(const chunk of process.stdin)raw+=chunk;const input=JSON.parse(raw);
const ticket=await m.invokeMasterStorage({action:'acquire',root:input.root});if(!ticket.handles)throw Error('acquisition failed');
const child=require('node:child_process').spawn('python',['-B','-c',${JSON.stringify(python)},input.scripts],{windowsHide:true,stdio:['pipe','pipe','pipe']});
let output='',errors='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>{errors=(errors+chunk).slice(-1000);});
const closed=new Promise((accept,reject)=>{child.once('close',accept);child.once('error',reject);});child.stdin.end(JSON.stringify(ticket));
const code=await closed;if(code!==0||output.trim()!=='closed 2')throw Error('close fault not handled: '+code+' '+errors);
const next=await m.invokeMasterStorage({action:'acquire',root:input.root});if(!next.handles)throw Error('sources still held');
await m.invokeMasterStorage({action:'release',ticket:next});console.log('closed 2 and reacquired');
}).catch(error=>{console.error(String(error).slice(0,1000));process.exitCode=1;});`;
  const child = spawn(process.execPath, ["--import", "tsx", "-e", source], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let output = "", errors = "";child.stdout.on("data", chunk => { output += chunk; });child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-1000); });
  const closed = new Promise<number | null>((accept, reject) => { child.once("close", accept);child.once("error", reject); });
  const timer = setTimeout(() => child.kill(), 10000);child.stdin.end(JSON.stringify({ root, scripts: resolve("scripts") }));
  try { assert.equal(await closed, 0, errors);assert.equal(output.trim(), "closed 2 and reacquired"); }
  finally { clearTimeout(timer);child.kill();await closed; }
  await withMasterStorageGuard(root, async () => {});
}));

test("case changes cannot borrow or release a sibling lease", windows, async () => fixture(async ({ dir }) => {
  const root = join(dir, "Root"), other = join(dir, "root");let entered = false;
  await withMasterStorageGuard(root, async () => {
    assert.equal(masterStorageTicket(other), undefined);
    await assert.rejects(withMasterStorageGuard(other, async () => { entered = true; }));
    await assert.rejects(invokeMasterStorage({ action: "release", ticket: { ...masterStorageTicket(root)!, root: other } }));
    assert.deepEqual(await invokeMasterStorage({ action: "acquire", root }), { notAcquired: true });
  });assert.equal(entered, false);
}));

test("distinct roots under a case-sensitive Windows directory keep independent leases", windows, async t => fixture(async ({ dir }) => {
  try { execFileSync("fsutil", ["file", "setCaseSensitiveInfo", dir, "enable"], { windowsHide: true, stdio: "ignore", timeout: 5000 }); }
  catch { t.skip("case-sensitive directory feature unavailable for this owned fixture");return; }
  const root = join(dir, "Root"), other = join(dir, "root");await mkdir(root);
  try { await mkdir(other); }
  catch(error) { if((error as NodeJS.ErrnoException).code!=="EEXIST")throw error;
    t.skip("fsutil returned success but this fixture filesystem does not distinguish case");return; }
  await withMasterStorageGuard(root, async () => {
    assert.equal(masterStorageTicket(other), undefined);
    await withMasterStorageGuard(other, async () => {
      assert.notDeepEqual(masterStorageTicket(root)?.identities, masterStorageTicket(other)?.identities);
      assert.deepEqual(await invokeMasterStorage({ action: "acquire", root }), { notAcquired: true });
      assert.deepEqual(await invokeMasterStorage({ action: "acquire", root: other }), { notAcquired: true });
    });
  });
}));

test("partial guard, hardlink and redirected parent preserve evidence and never enter callback", windows, async () => fixture(async ({ root, dir }) => {
  const path = root + ".storage-guard-v1.lock";let calls = 0;
  await writeFile(path, "partial evidence");await assert.rejects(withMasterStorageGuard(root, async () => { calls++; }));
  assert.equal(await readFile(path, "utf8"), "partial evidence");await unlink(path);
  const retained = join(dir, "retained");await writeFile(retained, "");await link(retained, path);
  await assert.rejects(withMasterStorageGuard(root, async () => { calls++; }));assert.equal(calls, 0);
  await unlink(path);assert.equal((await readFile(retained)).length, 0);
  const actual = join(dir, "actual"), alias = join(dir, "alias");await mkdir(actual);await symlink(actual, alias, "junction");
  await writeFile(join(actual, "keep.txt"), "retained");await assert.rejects(withMasterStorageGuard(join(alias, "conversations"), async () => { calls++; }));
  assert.equal(await readFile(join(actual, "keep.txt"), "utf8"), "retained");assert.equal(calls, 0);
  await withMasterStorageGuard(root, async () => { calls++; });assert.equal(calls, 1);
}));
