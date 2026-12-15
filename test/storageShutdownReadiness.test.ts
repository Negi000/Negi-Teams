import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { masterStorageReadyForShutdown, withMasterStorageGuard } from "../src/server/orchestration/masterStorageGuard.ts";
import { acquireStorageHostLease, storageHostLeaseRoot } from "../src/server/orchestration/storageHostLease.ts";

async function fixture(run: (root: string) => Promise<void>) {
  const parent = resolve(tmpdir()), root = await mkdtemp(join(parent, "negi-shutdown-storage-"));
  try { assert.match(root, /^D:[\\/]/i); await run(root); }
  finally { assert.equal(dirname(resolve(root)), parent); assert.ok(basename(root).startsWith("negi-shutdown-storage-")); await rm(root, { recursive: true, force: true }); }
}
test("shutdown readiness stays false across active and nested native reads, and true after confirmed release", { skip: process.platform !== "win32" }, async () => fixture(async root => {
  assert.equal(masterStorageReadyForShutdown(), true);
  await withMasterStorageGuard(join(root, "authority"), async () => {
    assert.equal(masterStorageReadyForShutdown(), false);
    await withMasterStorageGuard(join(root, "authority"), async () => { assert.equal(masterStorageReadyForShutdown(), false); });
    assert.equal(masterStorageReadyForShutdown(), false);
    await withMasterStorageGuard(join(root, "another-authority"), async () => { assert.equal(masterStorageReadyForShutdown(), false); });
    assert.equal(masterStorageReadyForShutdown(), false);
  });
  assert.equal(masterStorageReadyForShutdown(), true);
  await assert.rejects(withMasterStorageGuard(join(root, "business-refusal"), async () => { throw Error("ordinary business refusal"); }), /business refusal/);
  assert.equal(masterStorageReadyForShutdown(), true);
}));

test("shutdown allows only the acquired host lifetime lease to remain held", { skip: process.platform !== "win32" }, async () => fixture(async root => {
  const settings = join(root, "settings");
  const hostLease = await acquireStorageHostLease(settings);
  const leaseRoot = storageHostLeaseRoot(hostLease.root);
  try {
    assert.equal(masterStorageReadyForShutdown(leaseRoot), true);
    assert.equal(masterStorageReadyForShutdown(), false);
    assert.equal(masterStorageReadyForShutdown(storageHostLeaseRoot(join(root, "other"))), false);
    await withMasterStorageGuard(join(root, "authority"), async () => {
      assert.equal(masterStorageReadyForShutdown(leaseRoot), false);
    });
    assert.equal(masterStorageReadyForShutdown(leaseRoot), true);
  } finally {
    await hostLease.release();
  }
  assert.equal(masterStorageReadyForShutdown(leaseRoot), false);
  assert.equal(masterStorageReadyForShutdown(), true);
}));

test("shutdown readiness retains an unconfirmed native release even after handles were closed", { skip: process.platform !== "win32", timeout: 60_000 }, async () => fixture(async root => {
  const moduleUrl = pathToFileURL(resolve("src/server/orchestration/masterStorageGuard.ts")).href;
  const script = `import assert from 'node:assert/strict';import {withMasterStorageGuard,masterStorageTicket,invokeMasterStorage,masterStorageReadyForShutdown} from ${JSON.stringify(moduleUrl)};
    const root=process.argv[1];await assert.rejects(withMasterStorageGuard(root,async()=>{
      assert.equal(masterStorageReadyForShutdown(),false);const ticket=masterStorageTicket(root);assert.ok(ticket);
      assert.deepEqual(await invokeMasterStorage({action:'release',ticket}),{released:true});
    }));assert.equal(masterStorageReadyForShutdown(),false);console.log(JSON.stringify({released:false,uncertainRegistrationRetained:true}));`;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, join(root, "authority")], { env: process.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = ""; child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
  child.stdout.on("data", chunk => { stdout += chunk; }); child.stderr.on("data", chunk => { stderr += chunk; });
  const code = await new Promise<number | null>((resolveExit, reject) => { child.once("error", reject); child.once("close", resolveExit); });
  assert.equal(code, 0, stderr); assert.deepEqual(JSON.parse(stdout), { released: false, uncertainRegistrationRetained: true });
  assert.equal(masterStorageReadyForShutdown(), true, "child's intentionally held registration is not imported into its parent");
}));
