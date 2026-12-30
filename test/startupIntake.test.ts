import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { WorkContinuity } from "../src/server/orchestration/workContinuity.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { startupIntake } from "../src/server/startupIntake.ts";
import { participantServer } from "../src/server/participants/http.ts";
import { Participants } from "../src/server/participants/store.ts";
import { createTask3PlanningHttp } from "../src/server/orchestration/task3PlanningHttp.ts";

test("fresh startup keeps the auth gate light and yields between recovery and application imports", async t => {
  // Use a fresh module cache and a deliberately incomplete setup. The real
  // entry point must stop before binding a socket or opening any storage.
  const dir = await mkdtemp(join(tmpdir(), "negi-intake-imports-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const probe = `
    import { registerHooks } from "node:module";
    import assert from "node:assert/strict";
    const loaded = new Set();
    const turns = new Map();
    registerHooks({ load(url, context, next) {
      const name = url.split("/").at(-1).split("?")[0];
      loaded.add(name);
      // Check ordering without a wall-clock threshold. A single synchronous
      // import of both groups leaves no opportunity to handle pending input.
      if (name === "reviewService.ts" || name === "applicationServices.ts")
        setImmediate(() => turns.set(name, new Set(loaded)));
      return next(url, context);
    }});
    await assert.rejects(import(process.argv[1]), /NEGI_SETUP_ROOT requires EBI_AUTH_TOKEN/);
    assert(loaded.has("startupIntake.ts"));
    for (const name of ["applicationServices", "managementServices", "task3PlanningHttp", "task3ExecutionHost", "reviewService", "taskService", "agent"])
      assert(!loaded.has(name + ".ts"), "Loaded before intake: " + name);
    const modules = await import(new URL("./startupModules.ts", process.argv[1]));
    const recovery = await modules.loadRecoveryModules();
    assert.equal(typeof recovery.LocalTaskService.open, "function");
    assert.equal(turns.get("reviewService.ts")?.has("taskService.ts"), false);
    for (const name of ["applicationServices", "managementServices", "task3PlanningHttp", "agent"])
      assert(!loaded.has(name + ".ts"), "Loaded during recovery: " + name);
    const app = await modules.loadApplicationModules();
    assert.equal(typeof app.createTask3PlanningHttp, "function");
    assert.equal(turns.get("applicationServices.ts")?.has("managementServices.ts"), false);
  `;
  execFileSync(process.execPath, ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", probe,
    new URL("../src/server/index.ts", import.meta.url).href], {
    cwd: dir, windowsHide: true, timeout: 30000,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: dir, TEMP: dir, TMP: dir, NEGI_SETUP_ROOT: dir },
  });
});

async function listen(t: TestContext, server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const addr = server.address();
  assert(addr && typeof addr === "object");
  return "http://127.0.0.1:" + addr.port;
}

test("while execution is blocked, only authenticated saved rows and independent T1 work are available", async t => {
  const store = new Participants(":memory:");
  const auth = { token: "operator" };
  const gate = startupIntake(auth, () => store);
  const base = await listen(t, createServer((req,res) =>
    gate.serve(req, res, new URL(req.url!, "http://localhost"))));
  const chat = await listen(t, participantServer(store, () =>
    gate.stopped ? null : gate.ready ? {} : { starting: true }));
  const token = store.invite({ project:"walk", agent:"navi", access:"speak",
    capabilities:["design"], expiresAt:Date.now()+600000 });
  const send = (op:string, fields:object) => fetch(chat + "/participants/v1", {
    method:"POST", headers:{ authorization:"Bearer "+token, "content-type":"application/json" },
    body:JSON.stringify({ version:1, project:"walk", op, ...fields }),
  });
  const api = base+"/api/planning/development";
  const headers = { cookie:"ebi_auth=operator" };
  assert.equal((await fetch(api)).status,401);
  assert.equal((await fetch(api,{headers:{cookie:"ebi_auth=wrong"}})).status,401);
  assert.equal((await fetch(api+"?extra=1",{headers})).status,503);
  assert.equal((await fetch(api,{headers:{...headers,"X-Negi-Development-Page":"bad"}})).status,400);
  assert.equal((await fetch(api,{headers:{...headers,"X-Negi-Development-Focus":"bad"}})).status,400);
  assert.equal((await fetch(base+"/planning/development",{redirect:"manual"})).status,302);
  assert.match(await (await fetch(base+"/planning/development",{headers})).text(), /実行環境を準備中/);
  for(const path of ["/control/spawn","/api/planning/development/create","/api/planning/development","/api/task-plans/v3/start"]){
    assert.equal((await fetch(base+path,{method:"POST",headers})).status,503);
  }
  assert.equal((await fetch(base+"/api/planning",{headers})).status,503);
  assert.equal((await send("accept",{requestId:"join"})).status,200);
  assert.equal((await send("post",{requestId:"post",channel:"general",text:"確認"})).status,200);
  const formal = { requestId:"one",revision:1,confirm:true,operation:"plan",executionBudgetMicros:0,
    goal:"歩数を表示",later:"位置情報",success:"架空データで検証" };
  const receipt = await (await send("submitDevelopment",formal)).json();
  assert.equal(receipt.state,"pending");
  const saved = await (await fetch(api,{headers})).json();
  assert.equal(saved.starting,true);
  assert.equal(saved.rows.length,1);
  assert.equal(saved.rows[0].taskId,receipt.taskId);
  assert(!("selectionId" in saved.rows[0]));
  assert.equal((await send("developmentStatus",{submissionId:"one"})).status,503);

  const full = createTask3PlanningHttp(null,auth,undefined,undefined,undefined,undefined,()=>store);
  assert(gate.activate(async(req,res,url)=>{assert(await full(req,res,url));}));
  assert(!gate.activate(async()=>assert.fail()));
  assert.equal((await fetch(api)).status,401);
  assert.equal((await fetch(api,{headers:{...headers,"X-Negi-Development-Page":"bad"}})).status,400);
  const after = await (await fetch(api,{headers:{...headers,"X-Negi-Development-View":"list",
    "X-Negi-Development-Page":"latest"}})).json();
  assert.equal(after.starting,undefined);
  assert.deepEqual(after.rows,saved.rows);
  assert.equal((await send("developmentStatus",{submissionId:"one"})).status,200);
  assert.equal((await (await send("submitDevelopment",formal)).json()).taskId,receipt.taskId);
  gate.stop();
  assert.equal((await fetch(api,{headers})).status,503);
  assert.equal((await send("post",{requestId:"more",channel:"general",text:"停止"})).status,503);
});

test("shutdown during startup permanently rejects late activation", () => {
  const gate = startupIntake({token:"operator"},()=>undefined);
  gate.stop();
  assert(!gate.activate(async()=>assert.fail()));
  assert(!gate.ready);
});

test("only the authenticated local list can see the current saved assignment, during and after startup",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"assignment-"));
  const path=join(dir,"participants.sqlite");
  const store=new Participants(path);
  const db=new DatabaseSync(path);
  t.after(async()=>{db.close();store.close();await rm(dir,{recursive:true,force:true});});
  const core=new WorkContinuity(db,()=>true);
  const {taskId}=store.submitLocalDevelopment({version:1,project:"walk",op:"submitDevelopment",
    requestId:"one",revision:1,confirm:true,operation:"plan",executionBudgetMicros:0,
    goal:"受付テスト",later:"編集",success:"一覧に表示"});
  const owner={project:"walk",taskId,revision:1,host:"pi",agent:"codex"};
  const target={host:"win",agent:"claude"};
  const head="a".repeat(40),checkpoint="b".repeat(64),evidence="e".repeat(64);
  core.apply({...owner,kind:"start",version:0,epoch:0,repository:"repo",base:head,
    operation:"begin",writes:["private-file"],resources:[]});
  const auth={token:"operator"};
  const gate=startupIntake(auth,()=>store);
  const base=await listen(t,createServer((req,res)=>gate.serve(req,res,new URL(req.url!,"http://localhost"))));
  const url=base+"/api/planning/development";
  const get=async(extra={},unavailable=false)=>{
    const res=await fetch(url,{headers:{cookie:"ebi_auth=operator","X-Negi-Development-Page":"latest",
      "X-Negi-Development-View":"list",...extra}});
    assert.equal(res.status,200);
    const page=await res.json();
    assert.equal(page.rows[0].taskId,taskId);
    assert.equal(page.assignmentsUnavailable,unavailable||undefined);
    assert.doesNotMatch(JSON.stringify(page),/private-file|checkpoint|fingerprint|evidence|selectionId|target/);
    return page.rows[0].assignment;
  };
  assert.equal((await fetch(url)).status,401);
  assert.deepEqual(await get(),{phase:"active",host:"pi",agent:"codex",epoch:1});
  assert.equal(await get({"X-Forwarded-For":"192.0.2.1"}),undefined);
  core.apply({...owner,kind:"disconnect",version:1,epoch:1,operation:"lost"});
  assert.equal((await get()).phase,"uncertain");
  core.apply({...owner,kind:"handoff",version:2,epoch:1,operation:"offer",target,checkpoint,evidence});
  assert.deepEqual(await get(),{phase:"ready",host:"pi",agent:"codex",epoch:1});
  const full=createTask3PlanningHttp(null,auth,undefined,undefined,undefined,undefined,()=>store);
  assert(gate.activate(async(req,res,url)=>{assert(await full(req,res,url));}));
  assert.equal(await get({forwarded:"for=192.0.2.1"}),undefined);
  core.apply({...owner,...target,kind:"accept",version:3,epoch:1,operation:"take",base:head,checkpoint});
  assert.deepEqual(await get(),{phase:"active",...target,epoch:2});
  db.exec("UPDATE continuity_heads SET phase='ready'");
  assert.equal(await get({},true),undefined);
  assert.equal(await get({forwarded:"for=192.0.2.1"}),undefined);
  db.exec("UPDATE continuity_heads SET phase='active'");
  core.apply({...owner,...target,kind:"close",version:4,epoch:2,operation:"end",checkpoint,evidence});
  assert.equal(await get(),undefined);
});

test("startup board is operator-only, conditional and read-only until activation", async t => {
  const db = new Participants(":memory:");
  t.after(() => db.close());
  const tag = '"' + 'a'.repeat(64) + '"';
  let reads = 0;
  const gate = startupIntake({token:"operator"}, () => db, () => ({
    close() {},
    async read(previous) {
      reads++;
      return previous === tag ? null : {tag,groups:[{project:"walk",tasks:[],more:false}]};
    }
  }));
  const base = await listen(t, createServer((req,res) =>
    gate.serve(req,res,new URL(req.url!,"http://localhost"))));
  const list = base+"/api/planning/development", url = list+"/projects";
  const headers = {cookie:"ebi_auth=operator"};
  const proxy = {...headers,"x-forwarded-for":"127.0.0.1"};
  assert.equal((await fetch(url)).status,401);
  assert.equal((await fetch(url,{headers:proxy})).status,404);
  assert.equal((await (await fetch(list,{headers:proxy})).json()).board,undefined);
  assert.equal((await fetch(url,{headers,method:"POST"})).status,503);
  assert.equal((await fetch(url,{headers:{...headers,"If-None-Match":"bad"}})).status,400);
  assert.equal(reads,0);
  assert.equal((await (await fetch(list,{headers})).json()).board,true);
  const first=await fetch(url,{headers});
  assert.equal(first.headers.get("etag"),tag);
  assert.deepEqual(await first.json(),[{project:"walk",tasks:[],more:false}]);
  assert.equal((await fetch(url,{headers:{...headers,"If-None-Match":tag}})).status,304);
  gate.activate(async (_req,res)=>{res.writeHead(204).end();});
  assert.equal((await fetch(url,{headers})).status,204);
  gate.stop();
  assert.equal((await fetch(url,{headers})).status,503);
  assert.equal(reads,2);
});
