// After building the server, run one endpoint on each test machine:
// node scripts/qa-project-progress.mjs send|receive tls.json playwright-core/index.mjs browser
// Use temporary TLS credentials and a free progress port. No repository or CLI is opened.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {once} from "node:events";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {pathToFileURL} from "node:url";
import {Participants} from "../dist/server/server/participants/store.js";
import {createPair,splitPairSettings} from "../dist/server/server/orchestration/task3Pair.js";
import {openProjectProgress} from "../dist/server/server/orchestration/projectProgress.js";
import {createTask3PlanningHttp} from "../dist/server/server/orchestration/task3PlanningHttp.js";

const [mode,file,pw,binary]=process.argv.slice(2);
assert(["send","receive"].includes(mode));
const send=mode==="send";
const {chromium}=await import(pathToFileURL(resolve(pw)).href);
const tls=JSON.parse(readFileSync(file,"utf8"));
for(const name of ["ca","cert","key"])tls[name]=resolve(tls[name]);
const teams="negi-teams",navi="negi-navi",owner={host:"win",agent:"codex"},target={host:"pi",agent:"codex"};
const root=mkdtempSync(join(tmpdir(),"negi-board-"));
const auth={token:randomUUID()},errors=[],codes=[];
const db=send?new Participants(":memory:"):undefined;
function submit(project){
  return db.submitLocalDevelopment({version:1,project,op:"submitDevelopment",requestId:randomUUID(),revision:1,
    confirm:true,operation:"plan",executionBudgetMicros:0,goal:"private goal",later:"excluded",success:"private spec"}).taskId;
}
let held=false,reads=0,board,pair,server,browser,scope,other,request;
const checkpoint="b".repeat(64),evidence="e".repeat(64);
try{
  const settings=splitPairSettings({...tls,mode,project:teams,repositoryId:teams,target,
    port:tls.port===39851?39852:39851,progress:{projects:send?[teams,navi]:[navi,teams],port:tls.port},
    ...(send?{owner}:{repository:root,checkoutRoot:root,hooksRoot:root,receiptRoot:root})});
  pair=createPair(settings.pair,()=>false,null,undefined);
  assert.equal(pair.progressInfo(),undefined);
  if(send){
    const taskId=submit(teams);
    other=submit(navi);
    submit("excluded");
    const plan=db.claimDevelopment(taskId,teams,1,"auth","choice");
    db.recordDevelopment("auth",{...plan,phase:"completed"});
    const pin={taskId,project:teams,revision:1,authority:"auth",draftId:randomUUID(),planningId:plan.requestId,
      generation:1,config:"a".repeat(64),approval:"c".repeat(64)};
    db.consumeExecution({...pin,generation:0});
    scope={pin,epoch:1,baseSha:"a".repeat(40),repositoryId:teams,target,allowedPaths:["fixture.txt"]};
    db.transferExecution(scope,owner,checkpoint,evidence,"offer",
      ["check","verify"].map((id,i)=>({id,completed:i===0,access:"read-only"})));
  }
  browser=await chromium.launch({executablePath:resolve(binary),headless:true,chromiumSandbox:true,
    args:["--disable-background-networking","--disable-component-update"]});
  board=await openProjectProgress(settings.board(),send?{
    projectProgress(projects){reads++;return db.projectProgress(projects);}
  }:undefined,()=>held);
  // Before opening the sender's UI only the pinned recipient can increment reads.
  if(send){
    const limit=Date.now()+95000;
    while(reads<3 && Date.now()<limit)await delay(200);
    assert(reads>=3,"receiver did not confirm initial snapshot");
  }else{
    const limit=Date.now()+265000;
    for(;;){
      try{await board.read();break;}
      catch(error){if(Date.now()>limit)throw error;await delay(1000);}
    }
  }
  const handler=createTask3PlanningHttp(null,auth,undefined,undefined,undefined,undefined,
    db?()=>db:undefined,undefined,undefined,{pair,board:()=>board});
  server=createServer((req,res)=>void handler(req,res,new URL(req.url,"http://localhost")));
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const url="http://127.0.0.1:"+server.address().port;
  const page=await browser.newPage({viewport:{width:390,height:850}});
  page.on("pageerror",e=>errors.push(e.message));
  page.on("response",r=>{if(r.url().endsWith("/projects"))codes.push(r.status());});
  await page.context().addCookies([{name:"ebi_auth",value:auth.token,url}]);
  await page.goto(url+"/planning/development");
  const panel=page.locator(".board");
  async function visible(text){
    await panel.filter({hasText:text}).waitFor({timeout:25000});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.doesNotMatch(await panel.innerHTML(),/private|excluded|fixture\.txt/);
  }
  await visible("転送中・受領確認待ち");
  await visible("計画担当の選択待ち");
  assert.equal(await panel.locator(".project").count(),2);
  const ids=await panel.locator("details").evaluateAll(rows=>rows.map(row=>row.dataset.task));
  assert.equal(ids.length,2);
  await panel.locator("summary").last().click();
  if(send){
    await page.locator("main label select").selectOption(navi);
    assert.equal(await page.locator("article:visible").count(),1);
    await delay(2600);
    request=db.claimDevelopment(other,navi,1,"auth","choice");
  }
  await visible("計画受付中");
  if(send){await delay(3200);db.transferExecution(scope,owner,checkpoint,evidence,"accept");}
  await visible("受信済み");
  await visible("pi ／ codex");
  if(send){await delay(3200);held=true;}
  await visible("最新状態は未確認");
  await visible("1 / 2 工程完了");
  if(send){
    db.recordDevelopment("auth",{...request,phase:"completed"});
    await delay(3500);
    held=false;
  }
  await visible("計画作成済み");
  await visible("同期中");
  assert.equal(await panel.locator("details[open]").count(),1);
  assert.deepEqual(await panel.locator("details").evaluateAll(rows=>rows.map(row=>row.dataset.task)),ids);
  if(send)assert.equal(await page.locator("main label select").inputValue(),navi);
  assert.deepEqual(errors,[]);
  assert([200,304,503].every(code=>codes.includes(code)));
  console.log(JSON.stringify({mode,platform:process.platform,browser:browser.version(),ids,
    filtered:true,unchanged:true,recovered:true,owner:"pi",plan:"completed"}));
  if(send)await delay(8500);
}finally{
  board?.close();pair?.close();
  server?.close();server?.closeAllConnections();
  await browser?.close();
  db?.close();
  rmSync(root,{recursive:true,force:true});
}
