import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { connect } from "./participant-client.mjs";
const dir = mkdtempSync(join(tmpdir(), "teams-t1-"));
const first = createServer(),
  second = createServer();
for (const s of [first, second]) {
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
}
const main = first.address().port,
  port = second.address().port;
first.close();
second.close();
const env = {
  HOME: dir,
  PATH: process.env.PATH,
  EBI_HOST: "127.0.0.1",
  EBI_PORT: String(main),
  EBI_CONFIG_PATH: join(dir, "none.json"),
  EBI_PARTICIPANTS_DIR: join(dir, "state"),
  EBI_PARTICIPANTS_PORT: String(port),
  EBI_IDLE_NOTIFY: "off",
};
const url = "http://127.0.0.1:" + port;
const run = (file, ...args) =>
  execFileSync(process.execPath, [resolve(file), ...args], { cwd: dir, env, encoding: "utf8" });
const admin = (...args) => run("dist/server/server/participants/admin.js", ...args);
const invoke = (name, op, fields = {}) =>
  JSON.parse(run("scripts/participant-client.mjs", name, "walk", op, JSON.stringify(fields)));
let child;
async function start() {
  child = spawn(process.execPath, [resolve("dist/server/server/index.js")], {
    cwd: dir,
    env,
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw Error("Teams stopped");
    try {
      if (
        (await fetch(url + "/control/agents")).status === 404 &&
        (await fetch("http://127.0.0.1:" + main + "/control/agents")).ok
      )
        return;
    } catch {}
    await wait(75);
  }
  throw Error("startup timeout");
}
async function stop() {
  if (child && child.exitCode === null && !child.signalCode) {
    const exit = once(child, "exit");
    child.kill();
    await exit;
  }
}
try {
  await start();
  for (const [agent, access] of [
    ["blue", "speak"],
    ["green", "speak"],
    ["observer", "read"],
  ]) {
    admin("invite", "walk", agent, access, "24", agent, "prototype");
    assert.equal(statSync(join(dir, agent)).mode & 0o077, 0);
    assert.equal(invoke(agent, "status").state, "invited");
    assert.equal(invoke(agent, "accept", { requestId: "join" }).state, "active");
  }
  const client = (name, project = "walk") =>
    connect({ token: readFileSync(join(dir, name), "utf8").trim(), port, project });
  const blue = client("blue"),
    observer = client("observer");
  const post = { requestId: "first", topic: "expression", text: "歩数で表情を変える案" };
  const chat = { requestId: "chat-1", channel: "lounge", text: "休憩にしませんか？" };
  const receipt = await blue.call("post", chat);
  await assert.rejects(observer.call("post", chat), { status: 403 });
  assert.deepEqual((await observer.call("pull")).events, []);
  const reply = { channel: chat.channel, thread: receipt.seq, requestId: "chat-2", text: "@blue 了解" };
  const sent = await client("green").call("post", reply);
  const selection = { channel: chat.channel, seqs: [receipt.seq] };
  const greenReader = client("green");
  await assert.rejects(greenReader.call("quotePreview", selection), { status: 403 });
  await blue.call("quotePermit", {
    channel: chat.channel, text: chat.text, seq: receipt.seq, recipient: "green", requestId: "preview-on",
  });
  assert.equal((await greenReader.call("quotePreview", selection)).items[0].text, chat.text);
  await blue.call("quoteRevoke", { seq: receipt.seq, recipient: "green", requestId: "preview-off" });
  await assert.rejects(greenReader.call("quotePreview", selection), { status: 403 });
  await observer.call("readChat", { seqs: [receipt.seq] });
  await observer.call("muteChat", { muted: true });
  const firstEvent = invoke("blue", "opinion", post);
  assert.equal(firstEvent.seq, 1);
  assert.equal(invoke("green", "pull").events[0].actor, "blue");
  invoke("blue", "away", { requestId: "pause" });
  assert.equal(invoke("green", "members").members.find((m) => m.agent === "blue").presence, "away");
  invoke("green", "opinion", { ...post, text: "境界の前後をテストします" });
  // Let the HTTP pool process idle socket closures after blocking CLI invocations.
  await wait(0);
  await assert.rejects(blue.call("pull"), { status: 409 });
  await assert.rejects(observer.call("opinion", post), { status: 403 });
  await assert.rejects(client("green", "private").call("pull"), { status: 403 });
  await assert.rejects(client("green", "private").call("opinion", post), { status: 403 });
  await assert.rejects(blue.call("opinion", { ...post, actor: "admin" }), { status: 400 });
  for (const [version, status, authorization] of [
    [1, 401, ""],
    [2, 400, "Bearer " + "x".repeat(43)],
  ]) {
    const res = await fetch(url + "/participants/v1", {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify({ version, project: "walk", op: "status" }),
    });
    assert.equal(res.status, status);
  }
  const inboxFile = join(dir, "observer.sqlite");
  let inbox = new DatabaseSync(inboxFile);
  inbox.exec("CREATE TABLE inbox(eventId TEXT PRIMARY KEY, body TEXT)");
  const save = (e) =>
    inbox.prepare("INSERT OR IGNORE INTO inbox VALUES(?,?)").run(e.eventId, JSON.stringify(e));
  await assert.rejects(
    observer.consumePage((e) => {
      save(e);
      throw Error("before ack");
    }),
    /before ack/,
  );
  inbox.close();
  await stop();
  await start();
  inbox = new DatabaseSync(inboxFile);
  assert.deepEqual(invoke("blue", "opinion", post), firstEvent);
  await assert.rejects(blue.call("opinion", { ...post, text: "changed" }), { status: 409 });
  invoke("blue", "resume", { requestId: "resume" });
  assert.equal(invoke("blue", "pull").events[1].actor, "green");
  assert.deepEqual(await blue.call("post", chat), receipt);
  assert.deepEqual(await client("green").call("post", reply), sent);
  const alerts = (await blue.call("inbox")).alerts;
  assert.deepEqual(alerts.map(m => m.seq), [sent.seq]);
  const state = await observer.call("inbox");
  assert.equal(state.muted, true);
  assert.equal(state.unread[0].total, 1);
  const history = await observer.call("history", { channel: "lounge", before: sent.seq });
  assert.deepEqual(history.messages.map(m => [m.actor, m.text]), [["blue", chat.text]]);
  await observer.consumePage(save);
  const uniqueInbox = inbox.prepare("SELECT count(*) AS n FROM inbox").get().n;
  assert.equal(uniqueInbox, 2);
  inbox.close();
  assert.deepEqual((await observer.call("pull")).events, []);
  const activity = (op, ...args) => JSON.parse(run("dist/server/server/participants/activity-admin.js", op, "walk", ...args));
  const config = JSON.stringify({ channel: "ideas", dailyRuns: 1, agentRuns: 1, dailyMicros: 10,
    runMicros: 10, cooldownSeconds: 30, threadLimit: 2 });
  activity("enable", config);
  for (const name of ["blue","green"]) activity("grant",name,name+"-auto");
  const roots = await Promise.all(["blue","green"].map(name =>
    client(name).call("post",{requestId:"question",channel:"ideas",text:"test"})));
  const bots = [client("green-auto"),client("blue-auto")];
  const reserve = i => bots[i].call("reserveActivity",{channel:"ideas",thread:roots[i].seq});
  const race = await Promise.allSettled([reserve(0),reserve(1)]);
  const i = race.findIndex(x => x.status === "fulfilled");
  assert.ok(i >= 0);
  assert.equal(race[1-i].reason.message,"activity_budget");
  assert.equal(activity("stop").micros,10);
  await stop();
  await start();
  assert.equal(activity("status").enabled,false);
  await assert.rejects(bots[i].call("activityFeed"),/activity_stopped/);
  assert.equal(activity("enable",config).runs,1);
  await assert.rejects(bots[i].call("finishActivity",{
    ticket:race[i].value.ticket,requestId:"late",text:"must not be sent"
  }),/inactive_ticket/);
  assert.equal((await blue.call("history",{channel:"ideas"})).messages.length,2);
  console.log("Concurrent last slot, durable stop and stale ticket rejection passed.");
  activity("enable", JSON.stringify({...JSON.parse(config),dailyRuns:5,agentRuns:3,runMicros:0}));
  admin("invite","walk","fixture","speak","24","fixture","prototype");
  invoke("fixture","accept",{requestId:"join"});
  activity("grant","fixture","fixture-auto");
  const root = await blue.call("post",{channel:"ideas",requestId:"mcp",text:"@fixture test"});
  const mcp = new Client({name:"fixture",version:"1"});
  try {
    await mcp.connect(new StdioClientTransport({command:process.execPath,env,args:[
      resolve("scripts/participant-mcp.mjs"),join(dir,"fixture-auto"),"walk","fixture","ideas"
    ]}));
    const tool = (name,args={}) => mcp.callTool({name:"negi_"+name,arguments:args});
    const thread = root.seq;
    assert.equal(JSON.parse((await tool("feed")).content[0].text).messages[0].seq,thread);
    assert.ok((await tool("finish",{thread,text:"early"})).isError);
    assert.ok((await tool("reserve",{thread:roots[0].seq})).isError);
    assert.equal(JSON.parse((await tool("reserve",{thread})).content[0].text).runMicros,0);
    assert.equal(JSON.parse((await tool("finish",{thread,text:"fixture reply"})).content[0].text).state,"posted");
    activity("stop");
    assert.ok((await tool("feed")).isError);
    console.log("MCP addressed turn and operator stop passed.");
  } finally {await mcp.close();}
  const { agendaId } = await blue.call("submitAgenda", {
    requestId: "agenda",
    revision: 1,
    goal: "test",
    later: "later",
    success: "ok",
  });
  const manage = (op, input) =>
    JSON.parse(
      run(
        "dist/server/server/participants/meeting-admin.js",
        op,
        "walk",
        agendaId,
        ...(input ? [JSON.stringify(input)] : []),
      ),
    );
  manage("open", { agents: ["blue", "green"], seconds: 300, turns: 3, micros: 8 });
  const guests = [blue, client("green")];
  await Promise.all(
    guests.map((g) => g.call("meetingReply", { agendaId, requestId: "meeting", answer: "joined" })),
  );
  const slots = await Promise.allSettled(
    guests.map((g) => g.call("meetingReserve", { agendaId, requestId: "reserve", estimate: 8 })),
  );
  const winner = slots.findIndex((s) => s.status === "fulfilled");
  assert.ok(winner >= 0);
  assert.equal(slots[1 - winner].reason.message, "meeting_budget");
  const settlement = { agendaId, requestId: "settle", usageId: slots[winner].value.usageId, actual: 8 };
  await guests[winner].call("meetingSettle", settlement);
  await stop();
  await start();
  await guests[winner].call("meetingSettle", settlement);
  assert.equal(manage("show").spent, 8);
  console.log("Meeting last reservation race and settlement replay across restart passed.");
  admin("revoke", "walk", "blue");
  await assert.rejects(blue.call("pull"), { status: 401 });
  await assert.rejects(blue.call("opinion", post), { status: 401 });
  assert.equal(invoke("green", "opinion", { ...post, requestId: "next" }).seq, 3);
  console.log(
    JSON.stringify({
      version: 1,
      server: "Negi-Teams",
      testClients: 3,
      independentPosting: true,
      redeliveredAfterRestart: true,
      uniqueInbox,
      revokedRejected: true,
      controlOnParticipantPort: false,
    }),
  );
} finally {
  await stop();
  rmSync(dir, { recursive: true, force: true });
}
