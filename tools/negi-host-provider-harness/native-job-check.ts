/** Fresh fake homes only. This verifies native Job receipts, never provider acceptance. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WindowsProcessTree, captureWindowsProcessRecoveryIdentity, inspectWindowsProcessIdentity, readProcessTreeExitEvidence } from "../../src/server/master/windowsProcessTree.ts";

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const args = process.argv.slice(2);
assert([4, 6].includes(args.length), "usage: --binary <candidate.exe> --output <new directory> [--build-record <fresh build-record.json>]");
assert.equal(args[0], "--binary");
assert.equal(args[2], "--output");
assert.equal(process.platform, "win32");
const binary = resolve(args[1]), output = resolve(args[3]);
const manifest = JSON.parse(await readFile(join(dirname(fileURLToPath(import.meta.url)), "manifest.json"), "utf8"));
const binarySha256 = sha(await readFile(binary));
if (args.length === 6) {
  assert.equal(args[4], "--build-record");
  const build = JSON.parse(await readFile(resolve(args[5]), "utf8"));
  assert.equal(build.status, "candidate-not-adopted");
  assert.equal(build.upstreamCommit, manifest.upstreamCommit);
  assert.equal(build.patchSha256, manifest.patchSha256);
  assert.equal(build.lockSha256, manifest.lockSha256);
  assert.equal(build.registered, false); assert.equal(build.executionEnabled, false);
  assert.equal(resolve(build.binary), binary);
  assert.equal(build.binarySha256, binarySha256, "binary differs from fresh build record");
} else {
  assert.equal(binarySha256, manifest.nativeFixtureCandidateSha256, "candidate binary differs from package");
}
await mkdir(output); // Existing evidence or user files are never reused or deleted.

async function snapshot(directory: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  async function visit(folder: string, prefix = "") {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const leaf = prefix + entry.name, path = join(folder, entry.name);
      assert(!entry.isSymbolicLink(), "fixture contains unexpected link");
      if (entry.isDirectory()) await visit(path, leaf + "/");
      else if (entry.isFile()) files[leaf] = sha(await readFile(path));
    }
  }
  await visit(directory);
  return files;
}

const records = [];
for (const mode of ["metadata-eof", "metadata-stop", "active-stop"] as const) {
  const root = join(output, mode), home = join(root, "home"), project = join(root, "project"), owner = join(root, "owner");
  await mkdir(root); await mkdir(home); await mkdir(project); await mkdir(owner);
  await writeFile(join(home, "config.toml"), "[analytics]\nenabled=true\n[features]\nplugins=true\nhooks=true\n");
  const before = await snapshot(home);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ["SYSTEMROOT", "WINDIR", "PATH", "TEMP", "TMP", "PATHEXT"].includes(key.toUpperCase())));
  Object.assign(env, { CODEX_HOME: home, HOME: home, USERPROFILE: home, OPENAI_API_KEY: "fixture-never-real", CODEX_ACCESS_TOKEN: "fixture-never-real" });
  const tools = mode === "active-stop" ? ["negi_read_task"] : [];
  const job = await WindowsProcessTree.launch({ executable: binary, args: ["--tools", JSON.stringify(tools)], cwd: project, env, trustedRoot: owner });
  const rootIdentity = await captureWindowsProcessRecoveryIdentity(owner, job.identity.rootPid);
  let sequence = 0, buffer = "", stderr = "";
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  job.child.stderr.on("data", chunk => { stderr += chunk.toString(); });
  job.child.stdout.on("data", chunk => {
    buffer += chunk.toString();
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      const response = JSON.parse(line), waiter = pending.get(response.id);
      if (waiter) { clearTimeout(waiter.timer); pending.delete(response.id); waiter.resolve(response); }
    }
  });
  const rpc = (method: string, params: unknown) => new Promise<any>((resolveResponse, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(Error("fixture RPC timed out: " + method)); }, 30_000);
    pending.set(id, { resolve: resolveResponse, reject, timer });
    job.child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  });
  const watchdog = setTimeout(() => { void job.stop(15_000).catch(() => {}); }, 60_000);
  try {
    const initialized = await rpc("initialize", { clientInfo: { name: "Codex Desktop", version: "fixture" }, capabilities: { experimentalApi: true } });
    assert.equal(initialized.result.userAgent, "negi-isolated-app-server/1;tools=" + tools.join(","));
    job.child.stdin.write('{"method":"initialized"}\n');
    assert.equal((await rpc("account/read", { refreshToken: true })).result.account, null);
    assert.equal((await rpc("process/spawn", {})).error.code, -32601);
    if (mode !== "active-stop") {
      assert.equal((await rpc("turn/start", {})).error.code, -32601);
      assert.equal((await rpc("config/read", { includeLayers: false })).result.config.analytics.enabled, false);
    }
    if (mode === "metadata-eof") job.child.stdin.end();
    else await job.stop(15_000);
    const exited = await job.exited;
    assert.equal(exited.code, 0, stderr);
    assert(exited.receipt, exited.error ?? "missing receipt");
    assert.equal(exited.receipt.activeProcesses, 0);
    if (mode === "metadata-eof") assert.equal(exited.receipt.rootCode, 0);
    const proof = await readProcessTreeExitEvidence(owner, job.identity);
    assert(proof, "durable signed receipt is unavailable");
    assert.deepEqual(proof.receipt, exited.receipt);
    const physical = await inspectWindowsProcessIdentity(owner, rootIdentity.processIdentity, rootIdentity.processProbe);
    assert.equal(physical, "dead", "original root process still exists or identity is uncertain");
    if (mode !== "active-stop") assert.deepEqual(await snapshot(home), before);
    await writeFile(join(root, "stderr.log"), stderr);
    records.push({ mode, identity: job.identity, receipt: proof.receipt, exitEvidenceSha256: proof.sha256, exitEvidenceSourceSha256: proof.sourceSha256, physicalRootState: physical, metadataFilesUnchanged: mode !== "active-stop" });
  } finally {
    clearTimeout(watchdog);
    for (const waiter of pending.values()) { clearTimeout(waiter.timer); waiter.reject(Error("fixture ended")); }
    pending.clear();
    if (job.child.exitCode === null) await job.stop(15_000);
  }
}
assert.equal(sha(await readFile(binary)), binarySha256);
const result = { schema: 1, status: "fixture-only", binarySha256, modelTurnsStarted: 0, realAccountUsed: false, realAcceptance: false, scope: "Windows Job membership; external brokers are not contained", records };
await writeFile(join(output, "native-job-record.json"), JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ status: result.status, cases: records.length, binarySha256, originalRootProcesses: records.map(record => record.physicalRootState), activeProcesses: records.map(record => record.receipt.activeProcesses), modelTurnsStarted: 0 }));
