// Isolated browser timing, no production launch settings or model account.
// Build server JS first. Arguments: playwright-core index.mjs, browser executable,
// optionally --indexed (Windows only, invoke with node --import tsx).
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { Participants } from "../dist/server/server/participants/store.js";
import { startupIntake } from "../dist/server/server/startupIntake.js";

const count = 1000, goal = "起動確認用の依頼";
const ms = start => Math.round(performance.now() - start);

function seed(folder) {
  const db = new Participants(join(folder, "participants.sqlite"));
  try {
    db.submitLocalDevelopment({version:1, project:"fixture", op:"submitDevelopment", requestId:"startup",
      revision:1, confirm:true, operation:"plan", executionBudgetMicros:0, goal, later:"編集", success:"一覧に表示"});
  } finally { db.close(); }
}

async function history(folder) {
  const {task3SchedulerEvent} = await import("../dist/server/server/orchestration/task3SchedulerWork.js");
  const {HumanReviewProofStore} = await import("../dist/server/server/orchestration/humanReviewProof.js");
  const at = "2026-10-23T00:00:00Z", events = [{key:"init",at,action:{type:"configure",maxConcurrent:2,budgetUsd:0}}];
  const accountRef = "account-" + "d".repeat(64);
  for (let n = 0; n <= count; n++) {
    const work = {schema:"negi-scheduled-task/3", id:"task3-00000000-0000-5000-8000-"+String(n).padStart(12,"0"), requestId:randomUUID(),
      stepId:"inspect", parentId:null, dependencies:[], checkout:folder, resources:[{name:"account:"+accountRef,mode:"write"}],
      reserveUsd:0, logicalRole:"reader", slotClass:"worker", permissionPolicy:{id:"fixture",sha256:"e".repeat(64),checkoutMode:"read"},
      configSha256:"a".repeat(64),bindingHash:"b".repeat(64),accountRef,providerId:"fixture"};
    events.push(task3SchedulerEvent(work,"submit-"+n,at,{type:"submit",work}));
    if (n < count) events.push(task3SchedulerEvent(work,"claim-"+n,at,{type:"claim",workId:work.id}),
      task3SchedulerEvent(work,"done-"+n,at,{type:"settle",workId:work.id,outcome:"verified",evidenceRef:"ok",actualCostUsd:null}));
  }
  await writeFile(join(folder,"scheduler.jsonl"),events.map(e=>JSON.stringify(e)).join("\n")+"\n",{flag:"wx"});
  await HumanReviewProofStore.open(join(folder,"proofs"));
}

// Measure the shared path on both architectures. The native inventory and
// external verifier are doubles. The HTTP page, SQLite and reducer are real.
async function serve(folder, token) {
  const store = new Participants(join(folder,"participants.sqlite"));
  // Same SQLite view before and after activation, without binding a peer port.
  const board = {async read() {
    return {groups:store.projectProgress(["fixture"]),tag:'"' + 'a'.repeat(64) + '"'};
  }};
  const auth = {token}, intake = startupIntake(auth,()=>store,()=>board);
  const server = createServer((req,res)=>intake.serve(req,res,new URL(req.url,"http://127.0.0.1")));
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  process.once("disconnect",()=>{
    server.close(()=>store.close());
    // Chromium may have a spare TCP connection without an HTTP request.
    server.closeAllConnections();
  });
  process.send({base:"http://127.0.0.1:"+server.address().port});
  const started = performance.now(), path = join(folder,"scheduler.jsonl");
  // Mirror the server's startup order. Loading these modules at the top of
  // this script would charge the early listener for the full planning API.
  const [{HumanReviewProofStore}, {StartupCheckpoint}, {FileScheduler, currentStartupCheckpoint, startupInspections}] = await Promise.all([
    import("../dist/server/server/orchestration/humanReviewProof.js"),
    import("../dist/server/server/orchestration/startupCheckpoint.js"),
    import("../dist/server/server/orchestration/scheduler.js")
  ]);
  const recoveryImportMs = ms(started);
  const signer = await HumanReviewProofStore.openExisting(join(folder,"proofs"));
  const checkpoint = new StartupCheckpoint(store,signer,"fixture",path);
  const seen = new Set();
  const source = new FileScheduler(path).usingTask3Step(async ({work})=>{
    seen.add(work.requestId);
    currentStartupCheckpoint()?.workflow(work.requestId,[work.stepId]);
    return true;
  },read=>read(),{independentTasks:true});
  const scheduler = new FileScheduler(path,{task3Source:source}).usingJournal({
    withStorage:run=>run(), audit:async()=>{}, appendIntent:async()=>assert.fail("unexpected write")
  });
  const inspect = startupInspections();
  const read = ()=>scheduler.inspectStableState(async state=>{
    assert.equal(state.entries.length,count+1);
    assert.equal(state.entries.filter(row=>row.status==="verified").length,count);
    assert.equal(state.entries.at(-1).status,"queued");
  });
  const verified = await inspect(read,checkpoint);
  await inspect(read);
  await verified?.publish();
  const loading = performance.now();
  const {createTask3PlanningHttp} = await import("../dist/server/server/orchestration/task3PlanningHttp.js");
  const applicationImportMs = ms(loading);
  const full = createTask3PlanningHttp(null,auth,undefined,undefined,undefined,undefined,()=>store,undefined,undefined,{board:()=>board});
  assert(intake.activate(async (req,res,url)=>{if(!await full(req,res,url)){res.writeHead(404);res.end();}}));
  process.send({auditMs:ms(started),recoveryImportMs,applicationImportMs,checked:seen.size,restored:checkpoint.restoredSteps});
}

// Browser and probe run outside the busy server. A single outstanding probe
// measures waiting time including event-loop stalls without building a queue.
async function observe(page, base, token, start, finished, checkBoard = false) {
  const listeningMs = ms(start), samples = [];
  let closed = false;
  const sample = async()=>{
    do {
      const t = performance.now();
      const res = await fetch(base+"/api/planning/development",{headers:{cookie:"ebi_auth="+token,
        "X-Negi-Development-View":"list","X-Negi-Development-Page":"latest"},signal:AbortSignal.timeout(30000)});
      assert.equal(res.status,200);
      const data = await res.json();
      assert.equal(data.rows[0].goal,goal);
      samples.push({ms:ms(t),starting:!!data.starting});
      if (!data.starting) break;
      await delay(50);
    } while (!closed);
  };
  const interact = async()=>{
    await page.context().addCookies([{name:"ebi_auth",value:token,url:base}]);
    await page.goto(base+"/planning/development");
    const row = page.locator("main article").filter({hasText:goal});
    await row.waitFor();
    const visibleMs = ms(start);
    if (checkBoard) await page.locator(".board .project summary").waitFor();
    const boardMs = checkBoard ? ms(start) : undefined;
    const refresh = async()=>{
      await page.locator("#refresh").click();
      await row.waitFor();
    };
    const preparingAtRender = await page.locator("#planning-link").isHidden();
    await refresh();
    const firstActionMs = ms(start);
    console.log(JSON.stringify({listeningMs,visibleMs,boardMs,firstActionMs,preparingAtRender}));
    await finished;
    await refresh();
    await page.getByRole("button",{name:"新規依頼・計画・実行管理を開く"}).waitFor();
  };
  try {
    const [, , result] = await Promise.all([sample(),interact(),finished]);
    assert(samples.length);
    console.log(JSON.stringify({...result,requests:samples.length,preparing:samples.filter(s=>s.starting).length,
      maxListMs:Math.max(...samples.map(s=>s.ms)),management:true}));
  } finally { closed=true; }
}

async function shared(browser) {
  const folder = await mkdtemp(join(tmpdir(),"negi-intake-"));
  try {
    seed(folder);
    await history(folder);
    for (const warm of [false,true]) {
      const page = await browser.newPage(), token = randomUUID();
      console.log(warm?"restart":"initial");
      const start = performance.now();
      const child = fork(new URL(import.meta.url),["--serve",folder,token],{cwd:folder,execArgv:[],windowsHide:true});
      const exit = once(child,"exit");
      const message = async()=>Promise.race([once(child,"message",{signal:AbortSignal.timeout(60000)}).then(([value])=>value),
        exit.then(([code])=>{throw Error("fixture exited "+code);})]);
      try {
        const {base} = await message();
        const finished = message().then(result=>{
          assert.equal(result.restored,warm?count:0);
          assert.equal(result.checked,warm?1:count+1);
          return result;
        });
        await observe(page,base,token,start,finished,true);
      } finally {
        if(child.connected)child.disconnect();
        await exit;
        await page.close();
      }
    }
  } finally { await rm(folder,{recursive:true,force:true,maxRetries:3}); }
}

if (process.argv[2]==="--serve" && process.send) {
  await serve(process.argv[3],process.argv[4]);
} else {
  const [driver,binary,mode] = process.argv.slice(2);
  assert(driver && binary && (!mode || mode==="--indexed"));
  const {chromium} = await import(pathToFileURL(resolve(driver)).href);
  const browser = await chromium.launch({executablePath:resolve(binary),headless:true,chromiumSandbox:true,
    args:["--disable-background-networking","--disable-component-update"]});
  try {
    console.log(JSON.stringify({platform:process.platform,arch:process.arch,node:process.version,browser:browser.version()}));
    if (mode) await indexed(browser);
    else await shared(browser);
  } finally { await browser.close(); }
}

// Windows only: exercise the actual compiled index, project setup, exclusive
// host lease and native inventory with the existing synthetic account fixture.
async function indexed(browser) {
  assert.equal(process.platform,"win32");
  const {indexedStartupFixture,prepareIndexedStartup} = await import("../test/helpers/indexedStartupFixture.ts");
  const f = await indexedStartupFixture();
  let server;
  try {
    await prepareIndexedStartup(f);
    const folder = join(f.root,"members"), page = await browser.newPage();
    seed(folder);
    const probe = createServer();
    probe.listen(0,"127.0.0.1");
    await once(probe,"listening");
    const port = probe.address().port;
    await new Promise(resolve=>probe.close(resolve));
    const token = randomUUID();
    server = await f.launch({mode:"indexed",built:true,observeStartup:true,
      preload:'console.error("qa-preloaded-ms",performance.now());',env:{
      NEGI_VERSIONED_TASKS:"saved-setup/1",NEGI_STARTUP_TRACE:"1",
      EBI_PARTICIPANTS_DIR:folder,EBI_PARTICIPANTS_PORT:String(port),EBI_AUTH_TOKEN:token
    }});
    const waitFor = async phase=>{
      while (ms(server.started) < 210000) {
        const rows = server.output().split(/\r?\n/).slice(0,-1)
          .filter(line=>line.startsWith('{"schema":"negi-startup-trace/1"')).map(line=>JSON.parse(line));
        const row = rows.find(row=>row.phase===phase && row.event==="point");
        if (row) return rows;
        if (server.child.exitCode!==null || server.child.signalCode!==null ||
            rows.some(row=>row.phase==="http-listening"))
          throw Error("Startup stopped before "+phase+" at "+rows.at(-1)?.phase);
        await delay(20);
      }
      throw Error("Timeout waiting for "+phase);
    };
    // The child's elapsedMs starts after static imports. Keep the parent's
    // first observation separate, including process creation and the preload.
    const initial = await waitFor("module-ready");
    const firstTraceMs = ms(server.started);
    // These two timestamps share the child's monotonic clock, independent of
    // spawn latency and the parent's polling interval.
    const preloaded = Number(server.output().match(/^qa-preloaded-ms ([\d.]+)\r?$/m)?.[1]);
    const moduleReady = initial.find(row=>row.phase==="module-ready" && row.event==="point").processMs;
    assert(Number.isFinite(moduleReady) && preloaded >= 0 && moduleReady >= preloaded);
    const intake = await waitFor("intake-listening");
    const setup = intake.find(row=>row.phase==="configuration-startup" && row.event==="finish");
    const listening = intake.find(row=>row.phase==="intake-listening" && row.event==="point");
    const finished = waitFor("http-listening").then(rows=>{
      const index = (phase,event) => rows.findIndex(r=>r.phase===phase && r.event===event);
      const recovery = index("recovery-import","finish"), application = index("application-import","finish");
      assert(index("intake-listening","point") < index("recovery-import","start") &&
        index("recovery-import","start") < recovery && recovery < index("application-import","start") &&
        index("application-import","start") < application && application < index("http-listening","point"));
      return {
        normalApiMs:ms(server.started),firstTraceMs,
        nodeToPreloadMs:Math.round(preloaded),entryLoadMs:Math.round(moduleReady-preloaded),
        traceToSetupMs:setup?.elapsedMs,traceToIntakeMs:listening.elapsedMs,
        recoveryImportMs:rows[recovery].durationMs,applicationImportMs:rows[application].durationMs,
        failedPhases:rows.filter(r=>r.outcome==="threw").map(r=>r.phase),
        phases:rows.filter(r=>r.event==="finish" && (r.durationMs>=100 || r.phase.startsWith("tasks-") ||
          r.phase.startsWith("versioned-") || r.phase==="task3-authoring-open" || r.phase==="indexed-storage-admission"))
          .map(r=>[r.phase,Math.round(r.durationMs)])
      };
    });
    await observe(page,server.base,token,server.started,finished);
    const turns = (await server.messages()).filter(row=>row.method==="turn/start");
    assert.equal(turns.length,0);
    assert.deepEqual((await finished).failedPhases,[]);
    console.log("indexed browser ready, zero turns");
  } finally {
    await server?.stop();
    await f.close();
  }
}
