import assert from "node:assert/strict";
import { access, link as hardlink, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { watch } from "node:fs";
import { test } from "node:test";
import {
  isProtectedAccountReferenceAuthority,
  openProtectedAccountReferenceAuthority,
  type ProtectedAccountReferenceAuthority,
} from "../src/server/orchestration/protectedAccountReference.ts";
import {
  assertSelectedSourceCheckoutDisjoint,
  isSelectedAccountSource,
  openSelectedAccountSource,
  prepareSelectedAccountRun,
  readPreparedSelectedAccountRun,
  releasePreparedSelectedAccountRun,
  selectedAccountSourceUsesAuthority,
  type SelectedAccountSource,
} from "../src/server/orchestration/selectedAccountSource.ts";

const windows = { skip: process.platform !== "win32" };
const SECRET = "selected-account-source-synthetic-secret-v18";
const AUTH_BYTES = "synthetic selected credential fixture v1\n";

test("native cleanup accepts the existing Runs directory casing", windows, async()=>{
  const f=await fixture();
  try{
    await rename(join(f.sourceRoot,"runs"),join(f.sourceRoot,"runs-case"));
    await rename(join(f.sourceRoot,"runs-case"),join(f.sourceRoot,"Runs"));
    const source=await openSelectedAccountSource({root:f.sourceRoot,authority:f.authority,excludedRoots:[f.authorityRoot]});
    const prepared=await prepareSelectedAccountRun(source),view=readPreparedSelectedAccountRun(prepared);
    await releasePreparedSelectedAccountRun(prepared);
    assert.equal(await exists(dirname(view.paths.runRoot)),false);
    assert.deepEqual(await readdir(join(f.sourceRoot,"Runs")),[]);await source.assertUnchanged();
  }finally{await cleanup(f.base);}
});

test("holds deep sources before readiness and reserves all contained run descendants", windows, async()=>{
  const f=await fixture();
  try{
    const depth=(path:string)=>{let count=1;while(dirname(path)!==path){count++;path=dirname(path);}return count;};
    let root=join(f.base,"deep");await mkdir(root);
    while(depth(root)<62){root=join(root,"d");await mkdir(root);}
    const install=async(path:string)=>{await mkdir(join(path,"home"));await mkdir(join(path,"runs"));await writeFile(join(path,"home","auth.json"),AUTH_BYTES,{flag:"wx"});await writeFile(join(path,"selection.json"),await readFile(f.selectionPath),{flag:"wx"});};
    await install(root);
    await assert.rejects(openSelectedAccountSource({root,authority:f.authority,excludedRoots:[f.authorityRoot]}),/Selected account source unavailable/);
    assert.deepEqual(await readdir(join(root,"runs")),[]);
    root=dirname(root);assert.equal(depth(root),61);await install(root);
    const source=await openSelectedAccountSource({root,authority:f.authority,excludedRoots:[f.authorityRoot]});
    const prepared=await prepareSelectedAccountRun(source),view=readPreparedSelectedAccountRun(prepared);
    assert.equal(depth(view.paths.taskCwd),64);assert.equal(depth(view.paths.runRoot),64);
    await releasePreparedSelectedAccountRun(prepared);assert.deepEqual(await readdir(join(root,"runs")),[]);await source.assertUnchanged();
  }finally{await cleanup(f.base);}
});

test("native cleanup opens and enumerates long paths without managed path normalization", windows, async()=>{
  const f=await fixture();
  try{
    let root=join(f.base,"long");await mkdir(root);
    while(root.length<300){root=join(root,"long-"+"x".repeat(75));await mkdir(root);}
    await mkdir(join(root,"home"));await mkdir(join(root,"runs"));await writeFile(join(root,"home","auth.json"),AUTH_BYTES,{flag:"wx"});await writeFile(join(root,"selection.json"),await readFile(f.selectionPath),{flag:"wx"});
    const source=await openSelectedAccountSource({root,authority:f.authority,excludedRoots:[f.authorityRoot]});
    const prepared=await prepareSelectedAccountRun(source),view=readPreparedSelectedAccountRun(prepared);
    const nested=join(view.paths.runRoot,"nested-"+"y".repeat(90));await mkdir(nested);await writeFile(join(nested,"z".repeat(120)),"synthetic",{flag:"wx"});
    assert(view.paths.runRoot.length>260);assert(nested.length>400);
    await releasePreparedSelectedAccountRun(prepared);assert.deepEqual(await readdir(join(root,"runs")),[]);await source.assertUnchanged();
    assert.equal(await readFile(join(root,"home","auth.json"),"utf8"),AUTH_BYTES);
  }finally{await cleanup(f.base);}
});

test("native cleanup preserves Unicode source and child paths across redirected console encodings", windows, async()=>{
  const f=await fixture();
  try{
    const root=join(f.base,"認証元-葱-\u{1f331}");await mkdir(root);await mkdir(join(root,"home"));await mkdir(join(root,"runs"));
    await writeFile(join(root,"home","auth.json"),AUTH_BYTES,{flag:"wx"});await writeFile(join(root,"selection.json"),await readFile(f.selectionPath),{flag:"wx"});
    const source=await openSelectedAccountSource({root,authority:f.authority,excludedRoots:[f.authorityRoot]});
    const prepared=await prepareSelectedAccountRun(source),view=readPreparedSelectedAccountRun(prepared),nested=join(view.paths.runRoot,"成果-\u{1f331}");
    await mkdir(nested);await writeFile(join(nested,"記録.txt"),"合成データ",{flag:"wx"});
    await releasePreparedSelectedAccountRun(prepared);assert.deepEqual(await readdir(join(root,"runs")),[]);await source.assertUnchanged();
    assert.equal(await readFile(join(root,"home","auth.json"),"utf8"),AUTH_BYTES);
  }finally{await cleanup(f.base);}
});

test("native cleanup pins the original root during recursive deletion", windows, async()=>{
  const f=await fixture();
  try{
    const source=await openSelectedAccountSource({root:f.sourceRoot,authority:f.authority,excludedRoots:[f.authorityRoot]});
    const prepared=await prepareSelectedAccountRun(source),view=readPreparedSelectedAccountRun(prepared),run=dirname(view.paths.runRoot),moved=run+"-moved";
    for(let offset=0;offset<2048;offset+=128)await Promise.all(Array.from({length:128},(_,index)=>writeFile(join(view.paths.runRoot,"item-"+(offset+index)),"synthetic",{flag:"wx"})));
    let attempted=false,blocked=false;
    const observer=watch(run,(_event,name)=>{if(attempted||String(name)!=="cwd")return;attempted=true;void rename(run,moved).then(()=>{blocked=false;},error=>{blocked=["EPERM","EACCES","EBUSY"].includes((error as NodeJS.ErrnoException).code??"");});});
    const watchErrors:string[]=[];observer.on("error",error=>watchErrors.push((error as NodeJS.ErrnoException).code??"unknown"));
    try{await releasePreparedSelectedAccountRun(prepared);}
    finally{observer.close();}
    for(let retry=0;retry<50&&!blocked;retry++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(attempted,true);assert.equal(blocked,true,"the root rename must be denied while a child deletion proves native traversal is active");
    assert(watchErrors.every(code=>["EPERM","ENOENT"].includes(code)),"only removal of the watched owned directory may invalidate its watcher");
    assert.equal(await exists(moved),false);assert.equal(await exists(run),false);await source.assertUnchanged();
  }finally{await cleanup(f.base);}
});

test("native cleanup rejects a junction and retains data outside its owned run", windows, async()=>{
  const f=await fixture();
  try{
    const source=await openSelectedAccountSource({root:f.sourceRoot,authority:f.authority,excludedRoots:[f.authorityRoot]});
    const prepared=await prepareSelectedAccountRun(source),view=readPreparedSelectedAccountRun(prepared),foreign=join(f.base,"foreign");await mkdir(foreign);await writeFile(join(foreign,"marker"),"must remain",{flag:"wx"});
    await symlink(foreign,join(view.paths.runRoot,"foreign-link"),"junction");await assert.rejects(releasePreparedSelectedAccountRun(prepared));
    assert.equal(await readFile(join(foreign,"marker"),"utf8"),"must remain");assert.equal(await exists(dirname(view.paths.runRoot)),true);await assert.rejects(source.assertUnchanged());
  }finally{await cleanup(f.base);}
});

test("releases only its original owned run, handles concurrent release and retains replacements", windows, async()=>{
  const f=await fixture();
  try{
    const source=await openSelectedAccountSource({root:f.sourceRoot,authority:f.authority,excludedRoots:[f.authorityRoot]});
    const prepared=await prepareSelectedAccountRun(source),view=readPreparedSelectedAccountRun(prepared),run=dirname(view.paths.runRoot);
    await assert.rejects(releasePreparedSelectedAccountRun({...prepared}));
    await Promise.all([releasePreparedSelectedAccountRun(prepared),releasePreparedSelectedAccountRun(prepared)]);
    assert.equal(await exists(run),false);assert.deepEqual(await readdir(join(f.sourceRoot,"runs")),[]);
    await releasePreparedSelectedAccountRun(prepared);assert.throws(()=>readPreparedSelectedAccountRun(prepared));
    await source.assertUnchanged();assert.deepEqual(await readFile(f.authPath,"utf8"),AUTH_BYTES);
    const changed=await prepareSelectedAccountRun(source),changedView=readPreparedSelectedAccountRun(changed),target=dirname(changedView.paths.runRoot),preserved=target+"-preserved";
    await rename(target,preserved);await mkdir(target);await writeFile(join(target,"foreign-marker"),"must remain",{flag:"wx"});
    await assert.rejects(releasePreparedSelectedAccountRun(changed));assert.equal(await readFile(join(target,"foreign-marker"),"utf8"),"must remain");
    assert.equal(await exists(preserved),true);await assert.rejects(source.assertUnchanged());
  }finally{await cleanup(f.base);}
});

type Fixture = {
  base: string;
  authorityRoot: string;
  sourceRoot: string;
  authority: ProtectedAccountReferenceAuthority;
  selectionPath: string;
  authPath: string;
  keyPath: string;
};

async function fixture(): Promise<Fixture> {
  const base = await mkdtemp(join(tmpdir(), "negi-selected-account-source-v18-"));
  const authorityRoot = join(base, "authority");
  const sourceRoot = join(base, "source");
  await mkdir(authorityRoot);
  await mkdir(sourceRoot);
  await writeFile(join(authorityRoot, "server-signing-key"), Buffer.alloc(32, 0x39), { flag: "wx" });
  await mkdir(join(sourceRoot, "home"));
  await mkdir(join(sourceRoot, "runs"));
  const authPath = join(sourceRoot, "home", "auth.json");
  await writeFile(authPath, AUTH_BYTES, { flag: "wx" });
  const authority = await openProtectedAccountReferenceAuthority({ root: authorityRoot, secret: SECRET, excludedRoots: [sourceRoot] });
  const accountRef = await authority.derive("openai", "selected-account-fixture-v18");
  const selectionPath = join(sourceRoot, "selection.json");
  await writeSelection(selectionPath, authority.authorityRef, accountRef);
  return { base, authorityRoot, sourceRoot, authority, selectionPath, authPath, keyPath: join(authorityRoot, "server-signing-key") };
}

async function writeSelection(path: string, authorityRef: string, accountRef: string, extra: Record<string, unknown> = {}): Promise<void> {
  await writeFile(path, JSON.stringify({ schema: "negi-selected-account-source/1", sourceId: "fixture-source-v18",
    version: 1, referenceVersion: "protected-account-v1", authorityRef, accountRef, ...extra }) + "\n", { flag: "w" });
}

async function cleanup(base: string): Promise<void> {
  const target = resolve(base), parent = resolve(tmpdir());
  const rel = relative(parent, target);
  assert(rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
  await rm(target, { recursive: true, force: true });
}

async function exists(path: string): Promise<boolean> {
  try { await access(path); return true; } catch { return false; }
}

async function canSymlink(target: string, path: string, type: "file" | "junction"): Promise<boolean> {
  try { await symlink(target, path, type); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM" || (error as NodeJS.ErrnoException).code === "EACCES") return false;
    throw error;
  }
}

test("opens the fixed existing source read-only and exposes only an opaque capability", windows, async () => {
  const f = await fixture();
  try {
    const before = await readFile(f.selectionPath);
    const source = await openSelectedAccountSource({ root: f.sourceRoot, authority: f.authority, excludedRoots: [f.authorityRoot] });
    assert.equal(isSelectedAccountSource(source), true);
    assert.deepEqual(Reflect.ownKeys(source).sort(), ["accountRef", "assertUnchanged", "authorityRef", "referenceVersion", "schema", "sourceId", "sourceRef", "version"]);
    assert.equal(source.schema, "negi-selected-account-source/1");
    assert.equal(source.referenceVersion, "protected-account-v1");
    assert.equal(source.authorityRef, f.authority.authorityRef);
    const reopened = await openProtectedAccountReferenceAuthority({ root: f.authorityRoot, secret: SECRET, excludedRoots: [] });
    assert.equal(reopened.authorityRef, f.authority.authorityRef);
    assert.equal(selectedAccountSourceUsesAuthority(source, f.authority), true);
    assert.equal(selectedAccountSourceUsesAuthority(source, reopened), false);
    assert.equal(selectedAccountSourceUsesAuthority({ ...source }, f.authority), false);
    assert.match(source.sourceRef, /^source-[a-f0-9]{64}$/);
    assert.match(source.accountRef, /^account-[a-f0-9]{64}$/);
    assert(Object.isFrozen(source));
    await source.assertUnchanged();
    assert.deepEqual(await readFile(f.selectionPath), before);
    assert.deepEqual((await readdir(f.sourceRoot)).sort(), ["home", "runs", "selection.json"]);
  } finally { await cleanup(f.base); }
});

test("requires every existing layout entry and never creates missing storage", windows, async () => {
  const missingSelection = await fixture();
  try {
    await rm(missingSelection.selectionPath);
    await assert.rejects(openSelectedAccountSource({ root: missingSelection.sourceRoot, authority: missingSelection.authority, excludedRoots: [missingSelection.authorityRoot] }), /Selected account source unavailable/);
    assert.equal(await exists(missingSelection.selectionPath), false);
    assert.deepEqual((await readdir(missingSelection.sourceRoot)).sort(), ["home", "runs"]);
  } finally { await cleanup(missingSelection.base); }

  const missingAuth = await fixture();
  try {
    await rm(missingAuth.authPath);
    await assert.rejects(openSelectedAccountSource({ root: missingAuth.sourceRoot, authority: missingAuth.authority, excludedRoots: [missingAuth.authorityRoot] }), /Selected account source unavailable/);
    assert.equal(await exists(missingAuth.authPath), false);
  } finally { await cleanup(missingAuth.base); }
});

test("rejects wrong authority, schema, extra fields, and symmetric root exclusions", windows, async () => {
  const f = await fixture();
  try {
    const wrongRoot = join(f.base, "wrong-authority");
    await mkdir(wrongRoot);
    await writeFile(join(wrongRoot, "server-signing-key"), Buffer.alloc(32, 0x41), { flag: "wx" });
    const wrongAuthority = await openProtectedAccountReferenceAuthority({ root: wrongRoot, secret: SECRET, excludedRoots: [f.sourceRoot] });
    assert.equal(isProtectedAccountReferenceAuthority(wrongAuthority), true);
    await assert.rejects(openSelectedAccountSource({ root: f.sourceRoot, authority: wrongAuthority, excludedRoots: [] }), /Selected account source unavailable/);

    await writeSelection(f.selectionPath, f.authority.authorityRef, await f.authority.derive("openai", "selected-account-fixture-v18"), { schema: "wrong/1" });
    await assert.rejects(openSelectedAccountSource({ root: f.sourceRoot, authority: f.authority, excludedRoots: [f.authorityRoot] }), /Selected account source unavailable/);
    await writeSelection(f.selectionPath, f.authority.authorityRef, await f.authority.derive("openai", "selected-account-fixture-v18"), { options: "forbidden" });
    await assert.rejects(openSelectedAccountSource({ root: f.sourceRoot, authority: f.authority, excludedRoots: [f.authorityRoot] }), /Selected account source unavailable/);

    const child = join(f.sourceRoot, "child");
    await mkdir(child);
    await assert.rejects(openSelectedAccountSource({ root: f.sourceRoot, authority: f.authority, excludedRoots: [f.sourceRoot] }), /Selected account source unavailable/);
    await assert.rejects(openSelectedAccountSource({ root: f.sourceRoot, authority: f.authority, excludedRoots: [child] }), /Selected account source unavailable/);
    await assert.rejects(openSelectedAccountSource({ root: f.sourceRoot, authority: f.authority, excludedRoots: [dirname(f.sourceRoot)] }), /Selected account source unavailable/);
  } finally { await cleanup(f.base); }
});

test("checks checkout disjointness against the private source root while allowing an excluded target", async t => {
  const f = await fixture();
  const checkout = await mkdtemp(join(f.base, "checkout-"));
  const alias = `${f.sourceRoot}-checkout-alias`;
  try {
    const source = await openSelectedAccountSource({
      root: f.sourceRoot,
      authority: f.authority,
      excludedRoots: [f.authorityRoot, checkout],
    });
    await assertSelectedSourceCheckoutDisjoint(source, checkout);
    await assert.rejects(assertSelectedSourceCheckoutDisjoint(source, f.sourceRoot), /Selected account source unavailable/);
    await assert.rejects(assertSelectedSourceCheckoutDisjoint(source, join(f.sourceRoot, "child")), /Selected account source unavailable/);
    await assert.rejects(assertSelectedSourceCheckoutDisjoint(source, dirname(f.sourceRoot)), /Selected account source unavailable/);
    await assert.rejects(assertSelectedSourceCheckoutDisjoint(source, "relative-checkout"), /Selected account source unavailable/);
    await assert.rejects(Reflect.apply(assertSelectedSourceCheckoutDisjoint, undefined, [source, checkout, "extra"]), /Selected account source unavailable/);
    await source.assertUnchanged();

    for (const candidate of [{ ...source }, new Proxy(source, {})]) {
      await assert.rejects(assertSelectedSourceCheckoutDisjoint(candidate as SelectedAccountSource, checkout), /Selected account source unavailable/);
    }

    try {
      await symlink(f.sourceRoot, alias, process.platform === "win32" ? "junction" : undefined);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM" || (error as NodeJS.ErrnoException).code === "EACCES") {
        t.diagnostic("checkout alias creation unavailable; alias case skipped");
      } else throw error;
    }
    if (await exists(alias))
      await assert.rejects(assertSelectedSourceCheckoutDisjoint(source, alias), /Selected account source unavailable/);
    await source.assertUnchanged();
  } finally {
    await cleanup(f.base);
    await cleanup(alias);
  }
});

test("checkout disjointness fails closed after selected-source-root drift", async () => {
  const f = await fixture();
  const preserved = `${f.sourceRoot}-preserved`;
  const checkout = await mkdtemp(join(f.base, "drift-checkout-"));
  try {
    const source = await openSelectedAccountSource({ root: f.sourceRoot, authority: f.authority, excludedRoots: [f.authorityRoot, checkout] });
    await rename(f.sourceRoot, preserved);
    await mkdir(f.sourceRoot);
    await assert.rejects(assertSelectedSourceCheckoutDisjoint(source, checkout), /Selected account source unavailable/);
    await assert.rejects(source.assertUnchanged(), /Selected account source unavailable/);
  } finally {
    await cleanup(f.base);
    await cleanup(preserved);
  }
});

test("permanently invalidates after config, auth, authority-key, hardlink, and alias changes", windows, async t => {
  const f = await fixture();
  try {
    const source = await openSelectedAccountSource({ root: f.sourceRoot, authority: f.authority, excludedRoots: [f.authorityRoot] });
    const originalSelection = await readFile(f.selectionPath);
    await writeFile(f.selectionPath, Buffer.from(originalSelection.toString().replace("fixture-source-v18", "changed-source-v18")), { flag: "w" });
    await writeFile(f.selectionPath, originalSelection, { flag: "w" });
    await assert.rejects(source.assertUnchanged(), /Selected account source unavailable/);
    await assert.rejects(source.assertUnchanged(), /Selected account source unavailable/);
  } finally { await cleanup(f.base); }

  const auth = await fixture();
  try {
    const source = await openSelectedAccountSource({ root: auth.sourceRoot, authority: auth.authority, excludedRoots: [auth.authorityRoot] });
    await writeFile(auth.authPath, "changed credential fixture v2\n", { flag: "w" });
    await writeFile(auth.authPath, AUTH_BYTES, { flag: "w" });
    await assert.rejects(source.assertUnchanged(), /Selected account source unavailable/);
  } finally { await cleanup(auth.base); }

  const key = await fixture();
  try {
    const source = await openSelectedAccountSource({ root: key.sourceRoot, authority: key.authority, excludedRoots: [key.authorityRoot] });
    await writeFile(key.keyPath, Buffer.alloc(32, 0x55), { flag: "w" });
    await writeFile(key.keyPath, Buffer.alloc(32, 0x39), { flag: "w" });
    await assert.rejects(source.assertUnchanged(), /Selected account source unavailable/);
  } finally { await cleanup(key.base); }

  const linked = await fixture();
  try {
    const alias = join(linked.sourceRoot, "selection-alias.json");
    await hardlink(linked.selectionPath, alias);
    await assert.rejects(openSelectedAccountSource({ root: linked.sourceRoot, authority: linked.authority, excludedRoots: [linked.authorityRoot] }), /Selected account source unavailable/);
    await rm(alias);
    const target = join(linked.sourceRoot, "selection-target.json");
    await rename(linked.selectionPath, target);
    const made = await canSymlink(target, linked.selectionPath, "file");
    if (!made) t.diagnostic("symlink creation unavailable; alias case skipped");
    else await assert.rejects(openSelectedAccountSource({ root: linked.sourceRoot, authority: linked.authority, excludedRoots: [linked.authorityRoot] }), /Selected account source unavailable/);
  } finally { await cleanup(linked.base); }
});

test("captures mutable options and rejects fake, proxy, clone, and detached capabilities", windows, async () => {
  const f = await fixture();
  try {
    const excluded = join(f.base, "excluded");
    await mkdir(excluded);
    const options = { root: f.sourceRoot, authority: f.authority, excludedRoots: [excluded] as string[] };
    const opening = openSelectedAccountSource(options);
    options.excludedRoots[0] = f.authorityRoot;
    const source = await opening;
    await source.assertUnchanged();
    const clone = { ...source };
    const proxy = new Proxy(source, {});
    assert.equal(isSelectedAccountSource(clone), false);
    assert.equal(isSelectedAccountSource(proxy), false);
    await assert.rejects((clone as SelectedAccountSource).assertUnchanged(), /Selected account source unavailable/);
    await assert.rejects(proxy.assertUnchanged(), /Selected account source unavailable/);
    const detached = source.assertUnchanged;
    await assert.rejects(detached(), /Selected account source unavailable/);
  } finally { await cleanup(f.base); }
});

test("prepares only an exclusive run namespace and returns a deeply frozen read view", windows, async () => {
  const f = await fixture();
  try {
    const source = await openSelectedAccountSource({ root: f.sourceRoot, authority: f.authority, excludedRoots: [f.authorityRoot] });
    const rootBefore = (await readdir(f.sourceRoot)).sort();
    const prepared = await prepareSelectedAccountRun(source);
    assert.equal(prepared.schema, "negi-selected-account-run/1");
    assert.equal(prepared.sourceRef, source.sourceRef);
    assert(Object.isFrozen(prepared));
    const view = readPreparedSelectedAccountRun(prepared);
    assert.equal(view.source, source);
    assert.equal(view.namespace, f.sourceRoot);
    assert.equal(view.paths.codexHome.toLowerCase(), join(f.sourceRoot, "home").toLowerCase());
    assert.equal(view.paths.taskCwd.toLowerCase(), join(dirname(view.paths.runRoot), "cwd").toLowerCase());
    assert(Object.isFrozen(view));
    assert(Object.isFrozen(view.paths));
    assert(Object.isFrozen(view.home));
    const runs = await readdir(join(f.sourceRoot, "runs"));
    assert.equal(runs.length, 1);
    assert.match(runs[0]!, /^run-[a-f0-9]{32}$/);
    assert.equal(dirname(view.paths.taskCwd).toLowerCase(), dirname(view.paths.runRoot).toLowerCase());
    assert.notEqual(view.paths.taskCwd.toLowerCase(), view.paths.runRoot.toLowerCase());
    assert.deepEqual((await readdir(dirname(view.paths.runRoot))).sort(), ["cwd", "out"]);
    assert.deepEqual(await readdir(view.paths.taskCwd), []);
    assert.deepEqual(await readdir(view.paths.runRoot), []);
    assert.deepEqual((await readdir(f.sourceRoot)).sort(), rootBefore);
    await source.assertUnchanged();
    const cloned = structuredClone(prepared);
    assert.throws(() => readPreparedSelectedAccountRun(cloned), /Selected account run unavailable/);
  } finally { await cleanup(f.base); }
});
