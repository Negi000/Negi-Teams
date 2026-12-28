import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import test, { type TestContext } from "node:test";
import { startupIntake } from "../src/server/startupIntake.ts";
import { participantServer } from "../src/server/participants/http.ts";
import { Participants } from "../src/server/participants/store.ts";
import { createTask3PlanningHttp } from "../src/server/orchestration/task3PlanningHttp.ts";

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
