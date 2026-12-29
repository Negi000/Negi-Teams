import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {once} from "node:events";
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {openProjectProgress} from "../src/server/orchestration/projectProgress.ts";
import {startProgressViewer} from "../src/server/progressViewer.ts";

const cli = fileURLToPath(new URL("../scripts/progress-pair.mjs", import.meta.url));
function configure(...args: string[]) {
  return execFileSync(process.execPath, [cli, ...args], {encoding:"utf8", stdio:"pipe"});
}
const read = (dir: string, name = "progress.json") => JSON.parse(readFileSync(join(dir, name), "utf8"));

test("progress pairing keeps keys local, rejects a mismatched scope and never replaces existing settings", t => {
  const dir = mkdtempSync(join(tmpdir(), "negi-pair-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const a = join(dir,"a"), b = join(dir,"b");
  assert.throws(() => configure("init", a, "send", "0.0.0.0", "39855", "teams"));
  assert.throws(() => configure("init", a, "send", "127.0.0.1", "39855", "teams", "teams"));
  assert(!existsSync(a));
  const output = configure("init", a, "send", "127.0.0.1", "39855", "teams");
  const original = readFileSync(join(a, "local.key"));
  assert(!output.includes("PRIVATE KEY"));
  assert(!JSON.stringify(read(a, "public.json")).includes("PRIVATE KEY"));
  assert.throws(() => configure("init", a, "send", "127.0.0.1", "39855", "teams"));
  assert.deepEqual(readFileSync(join(a, "local.key")), original);
  configure("init", b, "receive", "127.0.0.1", "39855", "navi");
  assert.throws(() => configure("link", a, join(a,"public.json")));
  assert.throws(() => configure("link", a, join(b,"public.json")));
  const unexpected = join(dir,"bad.json");
  writeFileSync(unexpected,JSON.stringify({...read(b,"public.json"),projects:["teams"],key:"untrusted"}));
  assert.throws(() => configure("link", a, unexpected));
  assert(!existsSync(join(a, "peer.crt")));
  assert(!existsSync(join(a, "progress.json")));
});

test("Pi viewer authenticates the existing page and reads only selected projects over mutual TLS", async t => {
  const dir = mkdtempSync(join(tmpdir(), "negi-view-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const win = join(dir,"win"), pi = join(dir,"pi");
  const reserve = createServer().listen(0,"127.0.0.1");
  await once(reserve,"listening");
  const address = reserve.address();
  assert(address && typeof address !== "string");
  const port = String(address.port);
  await new Promise<void>(resolve=>reserve.close(()=>resolve()));
  configure("init", win, "send", "127.0.0.1", port, "teams", "navi");
  configure("init", pi, "receive", "127.0.0.1", port, "navi", "teams");
  configure("link", win, join(pi,"public.json"));
  configure("link", pi, join(win,"public.json"));
  assert.throws(() => configure("link", pi, join(win,"public.json")));
  const auth = {token: randomUUID()};
  await assert.rejects(startProgressViewer(read(win), auth, 0));
  await assert.rejects(startProgressViewer(read(pi), {token:null}, 0));
  const server = await startProgressViewer(read(pi), auth, 0);
  t.after(()=>{server.close();server.closeAllConnections();});
  const host = server.address();
  assert(host && typeof host !== "string" && host.address === "127.0.0.1");
  const origin = "http://127.0.0.1:"+host.port, api = origin+"/api/planning/development";
  const page = origin+"/planning/development";
  const projects = api+"/projects";
  assert.equal((await fetch(page, {redirect:"manual"})).status,302);
  assert.equal((await fetch(projects)).status,401);
  const login = (site:string) => fetch(origin+"/login", {method:"POST",headers:{origin:site,"content-type":"application/json"},
    body:JSON.stringify({token:auth.token})});
  assert.equal((await login("https://example.org")).status,403);
  const reply = await login(origin);
  assert.equal(reply.status,200);
  const headers = {cookie: reply.headers.get("set-cookie")!.split(";")[0]};
  assert.equal((await fetch(page,{headers})).status,200);
  const list = await (await fetch(api,{headers})).json();
  assert(list.boardOnly && list.board && !list.authority && !list.catalog);
  assert.deepEqual(list.rows,[]);
  for (const path of ["/api/setup","/api/codex-connection/status","/control/spawn","/participants/v1","/api/planning/development/progress"]) {
    assert.equal((await fetch(origin+path,{headers})).status,404);
  }
  assert.equal((await fetch(api,{headers,method:"POST",body:"{}"})).status,405);
  assert.equal((await fetch(projects,{headers:{...headers,"x-forwarded-for":"127.0.0.1"}})).status,403);
  assert.equal((await fetch(projects,{headers})).status,503);
  const id = randomUUID();
  let stage = "pending";
  const sender = await openProjectProgress(read(win), {projectProgress: ids => ids.map(project =>
    ({project,more:false,tasks:project==="navi"?[{taskId:id,stage}]:[]}))}, ()=>false);
  t.after(()=>sender.close());
  const first = await fetch(projects,{headers});
  assert.equal(first.status,200);
  const groups = await first.json();
  assert.deepEqual(groups.map((g:{project:string})=>g.project),["navi","teams"]);
  assert.deepEqual(groups[0].tasks,[{taskId:id,stage}]);
  const poll = () => fetch(projects,{headers:{...headers,"If-None-Match":first.headers.get("etag")!}});
  assert.equal((await poll()).status,304);
  stage = "completed";
  assert.deepEqual((await (await poll()).json())[0].tasks,[{taskId:id,stage}]);
});
