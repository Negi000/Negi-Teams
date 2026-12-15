import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { copyFile, link, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { accountRuntimeLocation, ACCOUNT_RUNTIME_PROFILE, verifyAccountRuntimePackage } from "../src/server/master/accountRuntimePackage.ts";

const app=dirname(dirname(fileURLToPath(import.meta.url))),source=join(app,"tools","negi-account-runtime");
async function fixture(){
  const root=await mkdtemp(join(tmpdir(),"negi-account-package-")),module=join(root,"src","server","master","accountRuntimePackage.ts"),pkg=join(root,"tools","negi-account-runtime");
  await mkdir(dirname(module),{recursive:true});await mkdir(join(pkg,"bin"),{recursive:true});await mkdir(join(pkg,"provenance"));
  await copyFile(join(app,"src","server","master","accountRuntimePackage.ts"),module);
  await copyFile(join(app,"src","server","master","accountCandidatePaths.ts"),join(dirname(module),"accountCandidatePaths.ts"));
  await copyFile(join(source,"manifest.json"),join(pkg,"manifest.json"));
  const manifest=JSON.parse(await readFile(join(source,"manifest.json"),"utf8"));
  for(const row of manifest.provenance)await copyFile(join(source,row.path),join(pkg,row.path));
  const loaded:typeof import("../src/server/master/accountRuntimePackage.ts")=await import(pathToFileURL(module).href);
  return {root,pkg,loaded,image:join(pkg,"bin","negi-account-host.exe")};
}
test("account package uses the owned source layout and immutable ABI3 profile",async()=>{
  assert.equal(accountRuntimeLocation().applicationRoot,app);assert(Object.isFrozen(ACCOUNT_RUNTIME_PROFILE));assert(Object.isFrozen(ACCOUNT_RUNTIME_PROFILE.args));
  assert.equal(ACCOUNT_RUNTIME_PROFILE.abi,"negi-isolated-app-server/3");assert.deepEqual(ACCOUNT_RUNTIME_PROFILE.args,["--tools","[]","--verify-account"]);
  assert.equal((await verifyAccountRuntimePackage()).packageId,"negi-account-v14-win-x64");
});
test("missing account payload stays held and cannot become execution authority",async()=>{
  const f=await fixture(),status=await f.loaded.inspectAccountRuntimePackage();
  assert.equal(status.packageVerified,false);assert.equal(status.registered,false);assert.equal(status.executionEnabled,false);assert.equal(status.defaultNativeLaunchHold,true);
});
test("account manifest field insertion and changed provenance fail closed",async()=>{
  const f=await fixture(),path=join(f.pkg,"manifest.json"),manifest=JSON.parse(await readFile(path,"utf8"));manifest.registered=true;
  await writeFile(path,JSON.stringify(manifest));await assert.rejects(f.loaded.verifyAccountRuntimePackage(),/SHA-256/);
  const p=await fixture();await writeFile(join(p.pkg,"provenance","build-record.json"),"altered record");
  await assert.rejects(p.loaded.verifyAccountRuntimePackage(),/identity\/size/);
});
test("short or hardlinked account image rejects without launching",async()=>{
  const f=await fixture();await writeFile(f.image,"partial");await assert.rejects(f.loaded.verifyAccountRuntimePackage(),/identity\/size/);
  const linked=await fixture(),path=join(linked.root,"foreign.exe");await writeFile(path,"untrusted");await link(path,linked.image);
  await assert.rejects(linked.loaded.verifyAccountRuntimePackage(),/identity\/size/);
});

test("an external account runtime must use a local canonical path and the original fixed package", { skip: process.platform !== "win32" }, async () => {
  const run = (root: string, probe: string) => execFileSync(process.execPath, ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e",
    `import assert from 'node:assert/strict';
    import {accountRuntimeLocation, assertExternalAccountRuntimeDisjoint, verifyAccountRuntimePackage} from './src/server/master/accountRuntimePackage.ts';
    ${probe}`], { cwd: app, env: { ...process.env, NEGI_ACCOUNT_RUNTIME_ROOT: root }, windowsHide: true, encoding: "utf8" });
  run(source.replaceAll("\\", "/"), `
    import {dirname, join} from 'node:path';
    const location = accountRuntimeLocation();
    assert.equal(location.externalPackageRoot, location.packageRoot);
    assert.equal((await verifyAccountRuntimePackage()).image.path, location.executable);
    assert.throws(() => assertExternalAccountRuntimeDisjoint(dirname(location.packageRoot)), /overlaps/);
    assert.throws(() => assertExternalAccountRuntimeDisjoint(join(location.packageRoot, 'bin')), /overlaps/);
  `);
  run("relative/package", `await assert.rejects(verifyAccountRuntimePackage(), /root is invalid/);`);
  const missing = join(await mkdtemp(join(tmpdir(), "negi-account-override-")), "missing");
  run(missing, `await assert.rejects(verifyAccountRuntimePackage(), { code: 'ENOENT' });`);
});
