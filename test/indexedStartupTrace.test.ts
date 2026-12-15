import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { indexedStartupFixture } from "./helpers/indexedStartupFixture.ts";
import { savedSetupCodexCatalog } from "../src/server/orchestration/modelRegistry.ts";

// Real ordinary server + Windows native storage, synthetic provider. No Task or
// model turn is sent. Trace observation does not repeatedly audit storage while
// the planner is still acquiring its startup authorities.
test("ordinary indexed V2 startup separates HTTP listening from execution ready and resumes without turns", { timeout: 900_000 }, async t => {
  if (process.platform !== "win32") { t.skip("native storage requires Windows"); return; }
  const f = await indexedStartupFixture();
  let server: Awaited<ReturnType<typeof f.launch>> | null = null, success = false;
  const evidencePath = process.env.NEGI_STARTUP_TRACE_QA_EVIDENCE;
  const evidence: Record<string, unknown> = { fixture: f.root, provider: "synthetic", steps: [] };
  const record = async (step: string, detail: unknown) => {
    (evidence.steps as unknown[]).push({ step, detail }); t.diagnostic(step);
    if (evidencePath) await writeFile(evidencePath, JSON.stringify(evidence, null, 2));
  };
  const rows = () => server!.output().split(/\r?\n/).filter(line => line.startsWith('{"schema":"negi-startup-trace/1"')).map(line => JSON.parse(line));
  const waitReady = async () => {
    const start = performance.now(); let last = start;
    for (;;) {
      const current = rows();
      if (current.some(row => row.phase === "execution-ready" && row.event === "point")) return current;
      assert.equal(server!.child.exitCode, null, server!.output());
      assert.equal(server!.child.signalCode, null, server!.output());
      if (performance.now() - last > 30_000) { last = performance.now(); await record("same-host-startup-wait", { pid: server!.child.pid, lastTrace: current.at(-1) }); }
      assert.ok(performance.now() - start < 600_000, server!.output());
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  };
  try {
    const accountRef = await f.project.accountReference("openai", "private-startup-fixture");
    const catalog = savedSetupCodexCatalog([f.config.astra.model, f.config.sol.model].map(model =>
      ({ model, efforts: ["medium"], inputModalities: ["text"] })), new Date().toISOString(), accountRef);
    const apply = async (change: unknown) => {
      const current = (await f.manager.current())!, preview = await f.manager.preview(change, current.hash, [catalog]);
      await f.manager.save(change, current.hash, preview.configuration.hash, randomUUID(), [catalog]);
    };
    for (const [role, model] of [["coordinator", f.config.astra.model], ["implementer", f.config.sol.model]] as const) {
      await apply({ kind: "register_profile", profile: { id: role, version: 1, adapterId: catalog.adapterId,
        adapterVersion: catalog.adapterVersion, providerId: "openai", accountRef, model, effort: "medium", requiredInputModalities: ["text"] } });
      const current = (await f.manager.current())!;
      assert.equal(current.schema, "negi-project-configuration/2");
      if (current.schema !== "negi-project-configuration/2") throw Error("registry missing");
      const profile = current.modelRegistry.profiles.find(row => row.id === role)!;
      await apply({ kind: "set_role_binding", binding: { scope: { kind: "global" }, role,
        profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash } });
    }
    await f.prepare();
    await writeFile(f.providerState, JSON.stringify({ accountId: "private-startup-fixture", threads: {}, nextThread: 0, nextTurn: 0 }));
    await record("prepared", { root: f.root });
    const start = performance.now();
    server = await f.launch({ mode: "indexed", built: process.env.NEGI_STARTUP_TRACE_QA_BUILT === "1",
      env: { NEGI_VERSIONED_TASKS: "saved-setup/1", NEGI_STARTUP_TRACE: "1" } });
    await record("http-observable", { pid: server.child.pid, elapsedMs: performance.now() - start, rows: rows() });
    const traced = await waitReady();
    const state = await server.status(), messages = await server.messages();
    assert.equal(state.executionHeld, false); assert.equal(state.registrationReady, true); assert.equal(state.startupError, null);
    assert.equal(messages.filter(row => row.method === "thread/start").length, 1);
    assert.equal(messages.filter(row => row.method === "turn/start").length, 0);
    const listening = traced.findIndex(row => row.phase === "http-listening"), ready = traced.findIndex(row => row.phase === "execution-ready");
    assert.ok(listening >= 0 && ready > listening);
    assert.equal(traced.filter(row => row.event === "finish" && row.outcome === "threw").length, 0);
    for (const phase of ["master-idle-audit", "master-resident-initial", "master-resident-fresh", "master-thread-start", "master-model-catalog"])
      assert.equal(traced.filter(row => row.phase === phase && row.event === "finish").length, 1);
    for (const row of traced.filter(row => row.event === "start")) {
      assert.equal(traced.filter(other => other.event === "finish" && other.span === row.span && other.phase === row.phase).length, 1);
    }
    await record("execution-ready", { elapsedMs: performance.now() - start, state, trace: traced, output: server.output() });
    const providerBytes = await readFile(f.providerState);
    await server.stop(); server = null;
    const restart = performance.now();
    server = await f.launch({ mode: "indexed", built: process.env.NEGI_STARTUP_TRACE_QA_BUILT === "1",
      env: { NEGI_VERSIONED_TASKS: "saved-setup/1", NEGI_STARTUP_TRACE: "1" } });
    const restartedTrace = await waitReady();
    for (const phase of ["master-resident-initial", "master-resident-fresh", "master-thread-resume", "master-resident-after-resume"])
      assert.equal(restartedTrace.filter(row => row.phase === phase && row.event === "finish").length, 1);
    assert.equal((await server.status()).executionHeld, false);
    const resumed = await server.messages();
    assert.equal(resumed.filter(row => row.method === "thread/start").length, 0);
    assert.equal(resumed.filter(row => row.method === "thread/resume").length, 1);
    assert.equal(resumed.filter(row => row.method === "turn/start").length, 0);
    assert.deepEqual(await readFile(f.providerState), providerBytes);
    await record("restart-no-turn", { elapsedMs: performance.now() - restart, trace: restartedTrace, output: server.output(), providerStateUnchanged: true });
    success = true;
  } catch (error) {
    await record("failed", { error: String(error), trace: server ? rows() : [], output: server?.output() }); throw error;
  } finally {
    await server?.stop();
    if (!success) t.diagnostic("Retained startup trace fixture: " + f.root);
    await f.close(!success);
  }
});
