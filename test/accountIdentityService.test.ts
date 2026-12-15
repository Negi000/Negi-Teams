import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, relative, isAbsolute } from "node:path";
import { composeAccountIdentityService } from "../src/server/orchestration/accountIdentityService.ts";
import { openProtectedAccountReferenceAuthority } from "../src/server/orchestration/protectedAccountReference.ts";

const secret = "synthetic-account-authority-test-17-only";
function options(env: NodeJS.ProcessEnv = {}) {
  return { env, dotenvDeclaredKeys: [] as string[], authConfigured: true, excludedRoots: [process.cwd()],
    hostHeld: () => false, modelWritableRoots: () => [process.cwd()] };
}
test("unconfigured service does not consult host or model roots and cannot launch", async () => {
  const input = options(); input.hostHeld = () => { throw Error("must not consult"); }; input.modelWritableRoots = () => { throw Error("must not consult"); };
  const service = await composeAccountIdentityService(input);
  assert.equal((await service.inspect()).state, "unconfigured"); assert.equal(service.protectedRoot(), null);
  await assert.rejects(service.observeFixture({taskCwd:"",codexHome:"",runRoot:""}), {message:"Current-account observation unavailable"});
  await service.stop();
});
test("partial, aliased, dotenv-declared and unauthenticated authority configurations hold", async () => {
  const envs = [ {NEGI_ACCOUNT_REFERENCE_SECRET:secret}, {negi_account_reference_root:"E:\\missing",NEGI_ACCOUNT_REFERENCE_SECRET:secret},
    {NEGI_ACCOUNT_REFERENCE_ROOT:"E:\\missing",NEGI_ACCOUNT_REFERENCE_SECRET:secret} ];
  for (const env of envs) {
    const service = await composeAccountIdentityService(options(env));
    const status = await service.inspect(); assert.equal(status.state,"held"); assert.equal(status.reason,"configuration-invalid");
    assert.equal(service.protectedRoot(),null); assert(!JSON.stringify(status).includes(secret));
  }
  for (const change of [{authConfigured:false},{dotenvDeclaredKeys:["negi_account_reference_secret"]}]) {
    const service=await composeAccountIdentityService({...options(envs[2]),...change});
    assert.equal((await service.inspect()).reason,"configuration-invalid");
  }
});
test("existing synthetic authority is read-only, held with host/writable overlap, and invalid after observed key replacement", async t => {
  const tempBase=resolve(tmpdir()), root=await mkdtemp(join(tempBase,"negi-account-service-v17-"));
  t.after(async()=>{const rel=relative(tempBase,resolve(root));assert(rel&&!isAbsolute(rel)&&!rel.startsWith(".."));await rm(root,{recursive:true});});
  const key=join(root,"server-signing-key"),bytes=Buffer.alloc(32,17);await writeFile(key,bytes,{flag:"wx"});
  let held=true,writable=[process.cwd()];
  const service=await composeAccountIdentityService({...options({NEGI_ACCOUNT_REFERENCE_ROOT:root,NEGI_ACCOUNT_REFERENCE_SECRET:secret}),
    hostHeld:()=>held,modelWritableRoots:()=>writable});
  assert.equal((await service.inspect()).reason,"host-held");assert.equal(service.protectedRoot(),root);
  held=false;writable=[root];assert.equal((await service.inspect()).reason,"source-unavailable");
  writable=[process.cwd()];let status=await service.inspect();assert.equal(status.state,"ready");assert.equal(status.packageVerified,true);
  assert.equal(status.executionEnabled,false);assert.equal(status.accountProvenanceVerified,false);assert.equal(status.originalDispatchAccountVerified,false);
  assert(!JSON.stringify(status).includes(root));assert(!JSON.stringify(status).includes(secret));assert.deepEqual(await readFile(key),bytes);
  await writeFile(key,Buffer.alloc(32,18));assert.equal((await service.inspect()).reason,"source-unavailable");
  await writeFile(key,bytes);assert.equal((await service.inspect()).reason,"source-unavailable");
  await service.stop();status=await service.inspect();assert.equal(status.reason,"closed");
});
test("missing key is never created",async t=>{
  const tempBase=resolve(tmpdir()),root=await mkdtemp(join(tempBase,"negi-account-missing-v17-"));
  t.after(async()=>{const rel=relative(tempBase,resolve(root));assert(rel&&!isAbsolute(rel)&&!rel.startsWith(".."));await rm(root,{recursive:true});});
  await mkdir(join(root,"owned"));
  const service=await composeAccountIdentityService(options({NEGI_ACCOUNT_REFERENCE_ROOT:root,NEGI_ACCOUNT_REFERENCE_SECRET:secret}));
  assert.equal((await service.inspect()).reason,"configuration-invalid");await assert.rejects(readFile(join(root,"server-signing-key")),{code:"ENOENT"});
});

test("selected source is preconfigured only, excludes writable roots, and rejects stale/path observations without launching",async t=>{
  const tempBase=resolve(tmpdir()),base=await mkdtemp(join(tempBase,"negi-selected-service-v18-"));
  t.after(async()=>{const rel=relative(tempBase,resolve(base));assert(rel&&!isAbsolute(rel)&&!rel.startsWith(".."));await rm(base,{recursive:true});});
  const root=join(base,"authority"),source=join(base,"source");await mkdir(root);await mkdir(source);await mkdir(join(source,"home"));await mkdir(join(source,"runs"));
  await writeFile(join(root,"server-signing-key"),Buffer.alloc(32,43),{flag:"wx"});await writeFile(join(source,"home","auth.json"),"synthetic source only",{flag:"wx"});
  const authority=await openProtectedAccountReferenceAuthority({root,secret,excludedRoots:[process.cwd()]});
  const selection={schema:"negi-selected-account-source/1",sourceId:"server-selected",version:1,referenceVersion:"protected-account-v1",authorityRef:authority.authorityRef,accountRef:await authority.derive("openai","synthetic-selected-v18")};
  const selectionPath=join(source,"selection.json"),selectionBytes=JSON.stringify(selection);await writeFile(selectionPath,selectionBytes,{flag:"wx"});
  let writable=[process.cwd()];const env={NEGI_ACCOUNT_REFERENCE_ROOT:root,NEGI_ACCOUNT_REFERENCE_SECRET:secret,NEGI_ACCOUNT_SOURCE_ROOT:source};
  const service=await composeAccountIdentityService({...options(env),modelWritableRoots:()=>writable});
  let status=await service.inspect();assert.equal(status.selectedSourceReady,true);assert.equal(status.fixtureOnly,false);assert.equal(status.selectedSource?.sourceId,"server-selected");
  assert.deepEqual(service.protectedRoots(),[root,source]);assert.equal(status.configuredAccountMatched,false);assert.equal(status.originalDispatchAccountVerified,false);
  assert(!JSON.stringify(status).includes(source));assert(!JSON.stringify(status).includes(secret));
  await assert.rejects(service.observeSelected("source-"+"b".repeat(64)),{message:"Selected-account observation unavailable"});
  await assert.rejects(service.observeFixture({taskCwd:"",codexHome:"",runRoot:""}));assert.deepEqual(await readdir(join(source,"runs")),[]);
  writable=[source];status=await service.inspect();assert.equal(status.reason,"source-unavailable");assert.equal(status.selectedSourceReady,false);writable=[process.cwd()];
  await writeFile(selectionPath,JSON.stringify({...selection,version:2}));assert.equal((await service.inspect()).reason,"source-unavailable");
  await writeFile(selectionPath,selectionBytes);assert.equal((await service.inspect()).reason,"source-unavailable");await service.stop();
  const declared=await composeAccountIdentityService({...options(env),dotenvDeclaredKeys:["negi_account_source_root"]});assert.equal((await declared.inspect()).reason,"configuration-invalid");
});
