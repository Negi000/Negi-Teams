// Linux, disposable synthetic sources only. No production grants or cloud IAM.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {chmod, mkdtemp, readFile, readdir, rm, stat, unlink, utimes, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {pathToFileURL} from "node:url";

const root = process.argv[2];
assert(root && process.platform === "linux" && process.getuid() !== 0,
  "Run as an unprivileged Linux user with a trusted SpannerCG checkout");
const {CodeGraph} = await import(pathToFileURL(resolve(root, "dist/index.js")));
const repo = await mkdtemp(join(tmpdir(), "graph-reader-"));
const file = join(repo, "notify.ts");
const edit = name => writeFile(file, `export function ${name}(){ return 1; }\n`);
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
let writer, reader;
const raw = async name => (await reader.getNodesByName(name)).some(n => n.kind === "function");

// Model a local, trusted grant registry. Only flat .ts fixtures are in scope.
// A real service would need an immutable snapshot and atomic publication.
const grant = {agent:"navi", repo:"walk", branch:"main", base:"a".repeat(40), generation:1};
const request = {...grant};
async function verify(scope) {
  assert.deepEqual(scope, grant);
  const files = (await readdir(repo)).filter(p => p.endsWith(".ts")).sort();
  const indexed = await reader.getFiles();
  assert.deepEqual(indexed.map(f => f.path).sort(), files);
  for (const f of indexed) assert.equal(sha(await readFile(join(repo,f.path))), f.contentHash);
}
async function query(scope, during = async () => {}) {
  try {
    await verify(scope);
    const result = await raw("noticeOne");
    await during();
    await verify(scope);
    return {result};
  } catch {
    return null; // No matches, paths, counts or diagnostic details on denial.
  }
}

try {
  await edit("noticeOne");
  const timestamp = Math.floor(Date.now()/1000) - 60;
  await utimes(file,timestamp,timestamp);
  writer = await CodeGraph.init(repo);
  assert.equal((await writer.indexAll()).success, true);
  reader = await CodeGraph.open(repo, {readOnly:true});
  assert.deepEqual(await query(request), {result:true});
  for (const change of [{agent:"other"}, {repo:"other"}, {branch:"other"}, {base:"b".repeat(40)}])
    assert.equal(await query({...request,...change}), null);
  assert.equal(await query(request, async () => { grant.generation++; }), null);
  assert.equal(await query(request), null);
  const renewed = {...grant};
  await chmod(file, 0);
  await assert.rejects(readFile(file), {code:"EACCES"});
  assert.equal(await raw("noticeOne"), true);
  assert.equal(await query(renewed), null);
  await chmod(file, 0o600);
  assert.deepEqual(await query(renewed), {result:true});

  const before = await stat(file);
  assert.equal(await query(renewed, async () => {
    await edit("noticeTwo");
    await utimes(file, before.atime, before.mtime);
  }), null);
  const after = await stat(file);
  assert.equal(after.size,before.size);
  assert.equal(after.mtimeMs,before.mtimeMs);
  assert.equal(await raw("noticeOne"), true);
  assert.equal(await query(renewed), null);
  await writer.sync();
  const synced = await raw("noticeTwo");
  if (!synced) {
    assert.equal(await query(renewed), null);
    assert.equal((await writer.indexAll()).success,true);
  }
  assert.equal(await raw("noticeTwo"),true);
  assert.deepEqual(await query(renewed), {result:false});
  const added = join(repo,"another.ts");
  await writeFile(added,"export function extra(){}\n");
  assert.equal(await query(renewed),null);
  await writer.sync();
  assert.deepEqual(await query(renewed), {result:false});
  await unlink(file);
  assert.equal(await raw("noticeTwo"),true);
  assert.equal(await query(renewed),null);
  await writer.sync();
  assert.equal(await raw("noticeTwo"),false);
  assert.deepEqual(await query(renewed),{result:false});
  console.log(JSON.stringify({rawMetadataAfterSourceDenial:true, sameSizeSync:synced,
    scopeChecks:"passed", revocation:"passed", additionAndDeletion:"passed"}));
} finally {
  reader?.close();
  writer?.close();
  await rm(repo,{recursive:true,force:true});
}
