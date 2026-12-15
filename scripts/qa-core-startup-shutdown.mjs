// Offline regression against an existing synthetic signed project. Run through
// storage-guard with CODEX_OUTPUT_ROOT; never pass a user's project/auth state.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { verifyWindowsCoreRelease, windowsCorePlannerAssets } from "./verify-windows-core.mjs";

const [receiptFile, fixtureFile, statePath, dependencies, out, stage = "-", mode = "--verify", baselineFile = "", launchMode = "--state-root"] = process.argv.slice(2);
assert.equal(process.platform, "win32");
assert.equal(await realpath(out), await realpath(process.env.CODEX_OUTPUT_ROOT));
assert.ok(["--observe", "--verify"].includes(mode));
assert.ok(["--state-root", "--profile"].includes(launchMode));
const observe = mode === "--observe";
const read = async path => JSON.parse(await readFile(path, "utf8"));
const { root, candidate } = await read(receiptFile), fixture = await read(fixtureFile), state = await realpath(statePath);
assert.deepEqual(await verifyWindowsCoreRelease(root, candidate.manifestSha256), candidate);
assert.deepEqual(await readFile(join(root, "package-lock.json")), await readFile(join(dependencies, "package-lock.json")));
assert.ok(fixture.scale?.fullyVerifiedTask3 === 1 && fixture.protectedFiles.length === 6, "use the retained synthetic fixture");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const files = [...fixture.protectedFiles, ...await Promise.all([".env", "ebi-team.config.json", "notes.txt"].map(async name => {
  const path = join(state, name); return { path, sha256: sha(await readFile(path)) };
}))];
const verifyInputs = async () => { for (const row of files) assert.equal(sha(await readFile(row.path)), row.sha256, row.path); };
await verifyInputs();
const baseline = baselineFile ? await read(baselineFile) : null;
if (!observe) assert.ok(baseline?.contractSha256 && baseline.executionSha256 && baseline.receiptSha256, "supply the original HTTP result hashes");
const token = /^EBI_AUTH_TOKEN=([a-f0-9]{48})$/m.exec(await readFile(join(state, ".env"), "utf8"))?.[1];
assert.equal(typeof token, "string", "use only the synthetic Core state");
const overrides = {};
if (stage !== "-") {
  const compiled = await read(join(stage, "result.json"));
  const installed = candidate.manifestSha256 !== compiled.candidate.manifestSha256;
  for (const [path, hashes] of Object.entries(compiled.changed)) {
    assert.equal(sha(await readFile(join(stage, path))), hashes.after);
    if (!installed && hashes.before === null) await assert.rejects(readFile(join(root, path)), { code: "ENOENT" });
    else assert.equal(sha(await readFile(join(root, path))), installed ? hashes.after : hashes.before);
    if (!installed) overrides[pathToFileURL(join(root, path)).href] = join(stage, path);
  }
}
const temp = join(out, "temp"); await mkdir(temp);
const connection = join(out, "synthetic-connection"), profilePath = join(out, "core-launch.json");
if (launchMode === "--profile") {
  await mkdir(connection);
  await writeFile(profilePath, JSON.stringify({ schema: "negi-core-launch/1", stateRoot: state, setupRoot: fixture.settings,
    codexConnectionRoot: connection, storageMode: "indexed", versionedTasks: "saved-setup/1" }), { flag: "wx" });
}
const preload = join(out, "preload.mjs"), rootUrl = pathToFileURL(root + "/").href;
await writeFile(preload, `import {existsSync,readFileSync} from 'node:fs';
import fs from 'node:fs/promises';
import {isBuiltin,registerHooks,syncBuiltinESMExports} from 'node:module';
import {Server} from 'node:http';
const root=${JSON.stringify(rootUrl)},deps=${JSON.stringify(pathToFileURL(join(dependencies, "package.json")).href)},overrides=${JSON.stringify(overrides)};
registerHooks({resolve(s,c,n){
 if(c.parentURL?.startsWith(root)&&(s.startsWith('.')||s.startsWith('file:'))){const url=new URL(s,c.parentURL).href;if(overrides[url])return {url,shortCircuit:true}}
 return c.parentURL?.startsWith(root)&&/^[A-Za-z0-9_@-]/.test(s)&&!s.includes(':')&&!isBuiltin(s)?n(s,{...c,parentURL:deps}):n(s,c)
},load(u,c,n){
 if(overrides[u])return {format:'module',source:readFileSync(overrides[u]),shortCircuit:true};
 return n(u,c)
}});
const report=event=>console.error(JSON.stringify({schema:'negi-core-shutdown-probe/1',event}));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let armed=false,held=false,stopped=false;
const {masterStorageReadyForShutdown}=await import(new URL('dist/server/server/orchestration/masterStorageGuard.js',root));
const {storageHostLeaseRoot}=await import(new URL('dist/server/server/orchestration/storageHostLease.js',root));
const exit=process.exit;process.exit=function(code){const host=storageHostLeaseRoot(process.env.NEGI_SETUP_ROOT);report('storage-ready:'+masterStorageReadyForShutdown(host));return exit.call(this,code)};
const gate=async()=>{held=true;report('held');while(!existsSync(process.env.NEGI_QA_RELEASE))await wait(20);report('released')};
const listen=Server.prototype.listen;Server.prototype.listen=function(...args){this.once('listening',()=>{armed=true;report('listening')});return listen.apply(this,args)};
const {AppServerProcess}=await import(new URL('dist/server/server/master/appServerProcess.js',root));
AppServerProcess.launch=AppServerProcess.launchContained=()=>{report('provider-attempt');throw Error('Offline QA: provider disabled')};
if(process.env.NEGI_QA_PHASE==='admission'){
 const {LocalProjectConfiguration}=await import(new URL('dist/server/server/orchestration/projectConfiguration.js',root));
 const admit=LocalProjectConfiguration.prototype.admit;
 LocalProjectConfiguration.prototype.admit=function(hash,operation){return admit.call(this,hash,async()=>{if(armed&&!held)await gate();return operation()})};
}else if(process.env.NEGI_QA_PHASE==='configuration'){
 const original=fs.readFile;
 fs.readFile=async function(path,...args){if(armed&&!held&&String(path).toLowerCase().replaceAll('\\\\','/')===${JSON.stringify(join(state, "ebi-team.config.json").toLowerCase().replaceAll("\\", "/"))})await gate();return original.call(this,path,...args)};
 syncBuiltinESMExports();
}
setInterval(()=>{if(!stopped&&existsSync(process.env.NEGI_QA_STOP)){stopped=true;report('stop-requested');process.emit('SIGTERM')}},20).unref();
`, { flag: "wx" });
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:NEGI_|EBI_|CODEX_|OPENAI_|ANTHROPIC_|NPM_CONFIG_|NODE_OPTIONS$|NODE_COMPILE_CACHE$)/i.test(name)));
Object.assign(env, { ...(launchMode === "--profile" ? { NEGI_CODEX_EXECUTABLE: join(root, windowsCorePlannerAssets[0].path) } :
    { NEGI_SETUP_ROOT: fixture.settings, NEGI_STORAGE_MODE: "indexed", NEGI_VERSIONED_TASKS: "saved-setup/1" }),
  EBI_CONTEXT_GUARD: "off", NEGI_STARTUP_TRACE: "1", NODE_DISABLE_COMPILE_CACHE: "1", PYTHONDONTWRITEBYTECODE: "1",
  TEMP: temp, TMP: temp, HOME: temp, USERPROFILE: temp, APPDATA: temp, LOCALAPPDATA: temp,
  NODE_OPTIONS: "--import=" + pathToFileURL(preload).href });
const cycles = []; let profileReference;
for (const phase of observe ? ["admission"] : [...(launchMode === "--profile" ? ["profile-reference"] : []), "configuration", "admission", "recovery", ...(launchMode === "--profile" ? ["mobile-recovery"] : [])]) {
  const reference = phase === "profile-reference", recovering = reference || phase.endsWith("recovery");
  // A previous browser can reconnect to the retained state's old port and
  // start unrelated reads. Give each owned probe a fresh loopback endpoint.
  const probe = createServer().listen(0, "127.0.0.1"); await once(probe, "listening");
  const port = probe.address().port; await new Promise(accept => probe.close(accept));
  const stop = join(out, phase + ".stop"), release = join(out, phase + ".release");
  const child = spawn(process.execPath, [join(root, "scripts/start-server.mjs"),
    ...(phase === "mobile-recovery" ? ["--mobile-core", "http://127.0.0.1:" + port] : []),
    reference ? "--state-root" : launchMode, launchMode === "--profile" && !reference ? profilePath : state], {
    cwd: out, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: { ...env, ...(reference ? { NEGI_SETUP_ROOT: fixture.settings, NEGI_CODEX_CONNECTION_ROOT: connection,
      NEGI_STORAGE_MODE: "indexed", NEGI_VERSIONED_TASKS: "saved-setup/1" } : {}),
      EBI_PORT: String(port), NEGI_QA_PHASE: phase, NEGI_QA_STOP: stop, NEGI_QA_RELEASE: release } });
  const exited = once(child, "close"); let diagnostics = "", pending = "", closed = false;
  exited.then(() => { closed = true; }); const events = [];
  child.stdout.resume(); child.stderr.on("data", bytes => {
    const text = bytes.toString(); diagnostics = (diagnostics + text).slice(-32_000); pending += text;
    const lines = pending.split(/\r?\n/); pending = lines.pop();
    for (const line of lines) if (line.startsWith('{"schema":"negi-core-shutdown-probe/1"')) events.push(JSON.parse(line).event);
  });
  let failure;
  try {
    for (const deadline = Date.now() + 90_000; !events.includes(recovering ? "listening" : "held");) {
      assert.equal(closed, false, diagnostics); assert.ok(Date.now() < deadline, "startup gate not reached"); await delay(25);
    }
    if (recovering) {
      const get = path => fetch("http://127.0.0.1:" + port + path, { headers: { Cookie: "ebi_auth=" + token }, signal: AbortSignal.timeout(30_000) });
      if (launchMode === "--profile") {
        assert.equal((await get("/api/codex-connection/status")).status, 200, "the profile selects the optional connection service without logging in");
      }
      const response = await get("/api/task-plans/v3/" + fixture.task + "/detail");
      assert.equal(response.status, 200); const detail = await response.json();
      await writeFile(join(out, phase + "-detail.json"), JSON.stringify(detail, null, 2) + "\n", { flag: "wx" });
      assert.equal(sha(JSON.stringify(detail.contract)), baseline.contractSha256);
      if (launchMode === "--profile") {
        if (reference) {
          profileReference = detail;
          // The old probe had no connection service. Prove that only the two
          // runtime permission fields account for that previous view hash.
          assert.equal(detail.execution.readOnly, undefined);
          const previousView = {};
          for (const [name, value] of Object.entries(detail.execution)) {
            previousView[name] = value;
            if (name === "canStart") previousView.readOnly = true;
          }
          previousView.review = { ...previousView.review, canAccept: false };
          assert.equal(sha(JSON.stringify(previousView)), baseline.executionSha256);
        }
        else assert.deepEqual(detail, profileReference, "a profile must match direct environment launch with the same optional connection");
      } else assert.equal(sha(JSON.stringify(detail.execution)), baseline.executionSha256);
      const receipt = await get("/task-plans/v3?" + new URLSearchParams({ project: detail.contract.planningReceipt.projectId, request: fixture.request }));
      assert.equal(receipt.status, 200); assert.equal(sha(await receipt.text()), baseline.receiptSha256);
    }
    await writeFile(stop, "", { flag: "wx" });
    for (const deadline = Date.now() + 3000; !events.includes("stop-requested");) {
      assert.ok(Date.now() < deadline); await delay(20);
    }
    await delay(3000);
    const waitedForStartup = !closed;
    await writeFile(release, "", { flag: "wx" });
    const exit = await Promise.race([exited, delay(15_000, null, { ref: false })]);
    assert.ok(exit, "owned Core did not finish shutdown");
    if (!observe) {
      if (!recovering) {
        assert.equal(waitedForStartup, true, "Core exited while startup still owned an operation");
        assert.ok(events.includes("released"));
      }
      assert.equal(exit[0], 0, diagnostics);
      assert.ok(events.includes("storage-ready:true"));
      assert.equal(events.includes("provider-attempt"), false, "no provider may launch after stop");
      assert.equal(diagnostics.includes('"phase":"execution-ready"'), false, "no ready publication after stop");
      assert.equal(diagnostics.includes("終了処理の完了を確認できません"), false);
    }
    cycles.push({ phase, waitedForStartup, exitCode: exit[0], events, providerAttempts: events.filter(event => event === "provider-attempt").length,
      ...(recovering ? { originalReceiptAndResult: true } : {}) });
    await verifyInputs();
    if (launchMode === "--profile") assert.deepEqual(await readdir(connection), [], "starting must not create/copy Codex credentials");
  } catch (error) { failure = error; }
  finally {
    if (!closed && child.pid) {
      await writeFile(release, "", { flag: "a" }); await writeFile(stop, "", { flag: "a" });
      if (!await Promise.race([exited, delay(5000, null, { ref: false })])) {
        await promisify(execFile)("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }); await exited;
      }
    }
    await writeFile(join(out, phase + "-diagnostics.txt"), diagnostics, { flag: "wx" });
  }
  if (failure) throw failure;
  console.log(JSON.stringify(cycles.at(-1)));
}
await verifyInputs(); assert.deepEqual(await verifyWindowsCoreRelease(root, candidate.manifestSha256), candidate);
const result = { schema: "negi-core-startup-shutdown-qa/1", release: candidate, observe: Boolean(observe), staged: Boolean(Object.keys(overrides).length),
  launchMode, ...(profileReference ? { profileMatchesDirectLaunch: true, connectionDirectoryUnchanged: true,
    connectionViewChanges: ["readOnly", "review.canAccept"],
    previousExecutionSha256: baseline.executionSha256, connectedExecutionSha256: sha(JSON.stringify(profileReference.execution)) } : {}),
  cycles, originalStateUnchanged: true, releaseVerifiedAfterExit: true, providerBlocked: true };
await writeFile(join(out, "result.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify(result));
