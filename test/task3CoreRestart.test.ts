import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";
import { registeredTask3WorkflowFixture } from "./helpers/task3WorkflowFixture.ts";
import { LocalTaskService } from "../src/server/orchestration/taskService.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { FileScheduler, schedulerCapacityUsage } from "../src/server/orchestration/scheduler.ts";
import { Task3StepScheduler } from "../src/server/orchestration/task3StepScheduling.ts";
import { Task3WorkflowService } from "../src/server/orchestration/task3WorkflowService.ts";
import { Task3WorkflowJournal } from "../src/server/orchestration/task3WorkflowJournal.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";
import { canonicalTaskBindingHash as hash, canonicalTaskBindingJson as json } from "../src/server/orchestration/taskModelBinding.ts";

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

test("ordinary indexed Core reopens one signed Task3 receipt and result on the same address after a process restart",
  { skip: process.platform !== "win32" || process.env.NEGI_TASK3_RESTART_QA !== "1", timeout: 900_000 }, async t => {
    const requestId = randomUUID(), text = "元の依頼文と固定検証の結果を再起動後に確認する。";
    const f = await registeredTask3WorkflowFixture("archive-indexed", undefined, undefined, { requestId, text });
    let stopHost: (() => Promise<number | null>) | undefined;
    let passed = false;
    try {
      await f.brain.stop();
      const setupRoot = f.configuration.setup.root;
      const setup = await f.configuration.startup((await f.configuration.current())!);
      const registration = await LocalTaskService.inspectStorageRegistration(setup.tasks);
      const inventory = new RuntimeJournalInventory(registration), scheduler = new FileScheduler(registration.schedulerPath, { journal: inventory.schedulerJournal() });
      await scheduler.ensureSubscriptionConfiguration();
      const admission = new Task3StepScheduler(f.authority, scheduler);
      let syntheticRuns = 0;
      const service = new Task3WorkflowService(f.authority, { assertSupported: async () => {}, execute: async request => {
        syntheticRuns++;
        return { schema: "negi-task3-step-outcome/1", claimId: request.claimId, requestSha256: hash(request), profileHash: request.binding.profile.hash,
          status: "completed", threadId: "synthetic-restart", turnId: request.stepId,
          outputs: request.role.outputs.map(name => ({ name, text: "再起動確認用の成果" })), usage: null };
      }, close: async () => {} }, () => {}, admission);
      try { assert.equal((await service.run(f.id)).phase, "awaiting-verification"); }
      finally { await service.close(); }
      assert.equal(syntheticRuns, f.config.assignment.workflow.steps.length);
      const runRoot = join(f.authority.root, "runs", f.id);
      const journal = await Task3WorkflowJournal.open(join(runRoot, "workflow"), f.config);
      assert.ok(journal);
      const path = "docs/result.txt", result = "再起動確認用の固定検証結果\n";
      const delta = [{ path, before: null, after: { sha256: sha(Buffer.from(result)) } }];
      const review = Buffer.from(json({ schema: "negi-task3-checkout-review/1", configSha256: f.config.configSha256,
        outcome: "passed", delta, preview: [{ path, before: null, after: result }] }));
      const verification = Buffer.from(json({ runId: f.config.runId, baseSha: f.config.assignment.baseSha,
        mechanicalChecksPassed: true, changedPaths: [path], checks: [{ requirement: "fixture fixed check", passed: true }] }));
      await mkdir(f.config.outputDir, { recursive: true });
      const reviewPath = join(f.config.outputDir, "checkout-review.json"), verificationPath = join(f.config.outputDir, "verification.json");
      await journal.beginCheckoutVerification(hash(delta));
      await writeFile(reviewPath, review, { flag: "wx" }); await writeFile(verificationPath, verification, { flag: "wx" });
      await journal.finishCheckoutVerification(hash(delta), reviewPath + "#sha256=" + sha(review), verificationPath + "#sha256=" + sha(verification));
      assert.equal(schedulerCapacityUsage((await admission.scheduler.read()).state).global, 0);
      const receiptPath = join(setupRoot, "authoring", "task3-planning-requests", requestId + ".json");
      const pinnedPaths = [receiptPath, reviewPath, verificationPath, registration.schedulerPath];
      const readDigests = () => Promise.all(pinnedPaths.map(path => readFile(path).then(sha)));
      const before = await readDigests();
      console.log("Signed planning receipt, shared scheduler and checkout review seeded");

      const accountRef = await f.configuration.setup.accountReference("openai", "synthetic-core-restart");
      const catalog = savedSetupCodexCatalog([setup.config.astra.model, setup.config.sol.model].map(model =>
        ({ model, efforts: ["medium"], inputModalities: ["text"] })), new Date().toISOString(), accountRef);
      const publish = async (change: unknown) => {
        const current = (await f.configuration.current())!, preview = await f.configuration.preview(change, current.hash, [catalog]);
        return f.configuration.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
      };
      for (const [role, model] of [["coordinator", setup.config.astra.model], ["implementer", setup.config.sol.model]] as const) {
        await publish({ kind: "register_profile", profile: { id: role, version: 1, adapterId: catalog.adapterId,
          adapterVersion: catalog.adapterVersion, providerId: "openai", accountRef, model, effort: "medium", requiredInputModalities: ["text"] } });
        const configuration = (await f.configuration.current())!;
        assert.equal(configuration.schema, "negi-project-configuration/2");
        const profile = configuration.modelRegistry.profiles.find(row => row.id === role)!;
        await publish({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role, profileId: profile.id,
          profileVersion: profile.version, profileHash: profile.hash } });
      }

      const home = join(f.root, "restart-home"); await mkdir(home);
      const configPath = join(home, "ebi-team.config.json"), preload = join(home, "deny-provider.mjs");
      await writeFile(configPath, JSON.stringify({ fixedEbi: [] }));
      const packageRoot = process.env.NEGI_TASK3_RESTART_QA_PACKAGE && await realpath(process.env.NEGI_TASK3_RESTART_QA_PACKAGE);
      const installed = process.env.NEGI_TASK3_RESTART_QA_DEPS && await realpath(process.env.NEGI_TASK3_RESTART_QA_DEPS);
      assert.equal(Boolean(packageRoot), Boolean(installed));
      const appServer = packageRoot ? pathToFileURL(join(packageRoot, "dist/server/server/master/appServerProcess.js")).href
        : new URL("../src/server/master/appServerProcess.ts", import.meta.url).href;
      const resolver = join(home, "package-dependencies.mjs");
      if (packageRoot && installed) {
        assert.deepEqual(await readFile(join(packageRoot, "package-lock.json")), await readFile(join(installed, "package-lock.json")));
        await writeFile(resolver, `import { isBuiltin, registerHooks } from 'node:module';\n` +
          `const root=${JSON.stringify(pathToFileURL(packageRoot).href + "/")}, installed=${JSON.stringify(pathToFileURL(join(installed, "package.json")).href)};\n` +
          `registerHooks({resolve(specifier,context,next){return context.parentURL?.startsWith(root)&&/^(?:@[\\w-]+\\/)?[\\w-]/.test(specifier)&&!isBuiltin(specifier)?next(specifier,{...context,parentURL:installed}):next(specifier,context)}});\n`);
      }
      await writeFile(preload, `import {existsSync} from 'node:fs';\n` +
        `if (/(?:start-server\\.mjs|index\\.ts)$/.test(process.argv[1]??'')) {\n` +
        `const { AppServerProcess } = await import(${JSON.stringify(appServer)});\n` +
        `AppServerProcess.launch=AppServerProcess.launchContained=()=>{throw Error('External provider blocked in read-only restart fixture')};\n` +
        `setInterval(()=>{if(existsSync(process.env.NEGI_RESTART_STOP_FILE))process.emit('SIGTERM');},50).unref();\n}\n`);
      const probe = createServer(); probe.listen(0, "127.0.0.1"); await once(probe, "listening");
      const address = probe.address(); assert.ok(address && typeof address !== "string");
      const port = address.port, base = "http://127.0.0.1:" + port, closed = once(probe, "close"); probe.close(); await closed;
      const token = "isolated-restart-token", headers = { cookie: "ebi_auth=" + token };
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:NEGI_|EBI_|CODEX_|OPENAI_|ANTHROPIC_|NPM_CONFIG_|NODE_OPTIONS$)/i.test(name)));
      Object.assign(env, { EBI_PORT: String(port), EBI_HOST: "127.0.0.1", EBI_AUTH_TOKEN: token, EBI_CONFIG_PATH: configPath,
        NEGI_SETUP_ROOT: setupRoot, NEGI_STORAGE_MODE: "indexed", NEGI_VERSIONED_TASKS: "saved-setup/1", EBI_IDLE_NOTIFY: "off", EBI_CONTEXT_GUARD: "off",
        EBI_CONTROL_URL: base, NEGI_STARTUP_TRACE: "1", NODE_DISABLE_COMPILE_CACHE: "1",
        HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
        npm_config_cache: join(home, "npm-cache"), npm_config_logs_max: "0", npm_config_update_notifier: "false",
        npm_config_userconfig: join(home, "unused-user.npmrc"), npm_config_globalconfig: join(home, "unused-global.npmrc") });
      if (packageRoot) env.NODE_OPTIONS = `--import=${pathToFileURL(resolver).href} --import=${pathToFileURL(preload).href}`;
      let cycle = 0;
      const launch = () => {
        const stop = join(home, `stop-${++cycle}.request`);
        const started = performance.now();
        const args = packageRoot ? [join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"), "start"] :
          ["--import", import.meta.resolve("tsx"), "--import", pathToFileURL(preload).href, fileURLToPath(new URL("../src/server/index.ts", import.meta.url))];
        const child = spawn(process.execPath, args,
          { cwd: packageRoot || home, env: { ...env, NEGI_RESTART_STOP_FILE: stop }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        let output = "";
        for (const stream of [child.stdout, child.stderr]) stream.on("data", bytes => { output = (output + bytes.toString()).slice(-48_000); });
        const exited = once(child, "close");
        stopHost = async () => {
          await writeFile(stop, "");
          const outcome = await Promise.race([exited, setTimeout(12_000, null, { ref: false })]);
          if (outcome) return outcome[0] as number | null;
          if (child.pid && child.exitCode === null && child.signalCode === null)
            await promisify(execFile)("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
          await exited;
          throw Error("Core did not exit gracefully");
        };
        return { child, output: () => output, elapsed: () => Math.round(performance.now() - started) };
      };
      const get = (route: string) => fetch(base + route, { headers, signal: AbortSignal.timeout(40_000) });
      const route = "/task-plans/v3?" + new URLSearchParams({ project: f.config.projectId, request: requestId });
      const api = "/api/task-plans/v3/" + f.id;
      const readHost = async () => {
        const host = launch(), deadline = Date.now() + 150_000;
        for (;;) {
          assert.equal(host.child.exitCode, null, host.output());
          try {
            const response = await get(packageRoot ? "/" : "/api/storage");
            if (response.ok) { await response.arrayBuffer(); break; }
          }
          catch { /* polling the same process */ }
          assert.ok(Date.now() < deadline, host.output()); await setTimeout(300);
        }
        const firstResponseMs = host.elapsed();
        const receiptStarted = performance.now();
        const receipt = await get(route), html = await receipt.text();
        const receiptMs = Math.round(performance.now() - receiptStarted), firstReceiptMs = host.elapsed();
        assert.equal(receipt.status, 200, host.output()); assert.match(html, new RegExp(text));
        assert.match(html, /元の依頼と計画担当の回答/); assert.match(html, /draft saved/);
        const registered = await get(api + "/status"); assert.equal(registered.status, 200, host.output());
        assert.deepEqual((await registered.json()).planningReceipt, { requestId, projectId: f.config.projectId });
        const post = (route: string) => fetch(base + route, { method: "POST", body: '{"unexpected":true}',
          headers: { ...headers, origin: base, "content-type": "application/json" }, signal: AbortSignal.timeout(40_000) });
        const legacy = await post("/api/task-plans/unused/confirm");
        assert.equal(legacy.status, 503, host.output()); await legacy.arrayBuffer();
        const preparation = await post(api + "/prepare-preview");
        assert.equal(preparation.status, 400, host.output()); await preparation.arrayBuffer();
        const resultStarted = performance.now();
        const resultResponse = await get(api + "/execution"); assert.equal(resultResponse.status, 200, host.output());
        const view = await resultResponse.json();
        const resultMs = Math.round(performance.now() - resultStarted), firstResultMs = host.elapsed();
        assert.equal(view.readOnly, true); assert.equal(view.phase, "review");
        assert.equal(view.review.reviewSha256, sha(review)); assert.equal(view.review.files[0].after, result);
        const phases = host.output().split(/\r?\n/).filter(line => line.startsWith('{"schema":"negi-startup-trace/1",')).map(line => JSON.parse(line));
        assert.ok(phases.some(phase => phase.phase === "http-listening" && phase.event === "point"));
        const timings = { firstResponseMs, receiptMs, firstReceiptMs, resultMs, firstResultMs, phases };
        console.log("Core startup timings", JSON.stringify({ firstResponseMs, firstReceiptMs, firstResultMs }));
        return { pid: host.child.pid, html, view, timings };
      };
      const first = await readHost(); console.log("Ordinary Core returned the original receipt and fixed result");
      assert.equal(await stopHost!(), 0); stopHost = undefined;
      const second = await readHost();
      assert.notEqual(second.pid, first.pid); assert.equal(second.html, first.html); assert.deepEqual(second.view, first.view);
      assert.deepEqual(await readDigests(), before);
      assert.equal(await stopHost!(), 0); stopHost = undefined;
      const evidence = process.env.NEGI_TASK3_RESTART_QA_EVIDENCE;
      if (evidence) await writeFile(evidence, JSON.stringify({ matched: true, originalReceipt: true, sameAddress: true, processes: [first.pid, second.pid],
        fixedReviewSha256: sha(review), protectedFiles: pinnedPaths.length, syntheticRunsBeforeRestart: syntheticRuns, providerBlocked: true,
        entry: packageRoot ? "npm start" : "tsx source", gracefulExits: [0, 0], timings: [first.timings, second.timings] }, null, 2) + "\n", { flag: "wx" });
      passed = true;
    } catch (error) {
      t.diagnostic("Synthetic restart fixture retained at " + f.root);
      throw error;
    } finally {
      await stopHost?.().catch(error => t.diagnostic("Core stop failed: " + String(error)));
      if (passed) {
        const target = await realpath(f.root), parent = await realpath(tmpdir());
        assert.equal(dirname(target).toLowerCase(), parent.toLowerCase());
        assert.match(basename(target), /^negi-authoring-[A-Za-z0-9]+$/);
        await f.close();
      } else { await f.brain.stop(); await f.tasks.close(); }
    }
  });
