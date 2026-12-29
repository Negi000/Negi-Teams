import {test} from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {developmentPage} from "../src/server/orchestration/developmentPage.ts";

test("development page confirms the selected step and sends only review pins",async()=>{
  const elements:Element[]=[];
  class Element {
    textContent="";disabled=false;value="";id="";style={};
    remove(){elements.splice(elements.indexOf(this),1);}
    scrollIntoView(){focused=this.id==="task-task";}
    onclick?:()=>Promise<void>;
    oninput?:()=>void;
    append(child:Element){elements.push(child);}
    replaceChildren(){elements.length=0;}
    constructor(readonly tag:string){}
  }
  const main=new Element("main"),note=new Element("span"),refresh=new Element("button");
  const document={querySelector:(s:string)=>s==="main"?main:note,getElementById:()=>refresh,
    createElement:(tag:string)=>new Element(tag)};
  const transfer={version:2,phase:"received",from:{host:"pi",agent:"codex"},to:{host:"win",agent:"codex"},
    completed:["inspect"],next:"edit",checkpoint:"current",
    review:{path:"src/b",ticket:"ticket",expires:Date.now()+60000,before:"before",after:"after"}};
  const row={project:"walk",agent:"navi",state:"closed",planningId:"plan",phase:"completed",revision:1,taskId:"task",goal:"<script>",transfer};
  let confirmed=false,posts=0;
  const fetch=async(url:string,options?:{body:string})=>{
    if(options?.body){
      posts++;
      assert.equal(url,"/api/planning/development/resume");
      assert.deepEqual(JSON.parse(options.body),{taskId:"task",version:2,ticket:"ticket",approval:"a".repeat(64)});
      return {ok:true};
    }
    return {ok:true,json:async()=>({rows:[row],authority:"auth",drafts:{},missing:[]})};
  };
  const confirm=(message:string)=>{
    assert.match(message,/win.*edit/);
    assert.match(message,/src\/b/);
    return confirmed;
  };
  const script=developmentPage.split("<script>")[1].split("</script>")[0];
  let focused=false;
  await runInNewContext(script,{document,fetch,confirm,location:{hash:"#task-task"},
    requestAnimationFrame:(callback:()=>void)=>callback()});
  assert.ok(focused);
  assert.ok(elements.some(e=>e.textContent==="計画ID　plan　計画作成済み"));
  const field=elements.find(e=>e.tag==="input")!,button=elements.find(e=>e.textContent==="この工程だけ再開を許可")!;
  assert.ok(button.disabled);
  field.value="bad";field.oninput!();assert.ok(button.disabled);
  field.value="a".repeat(64);field.oninput!();assert.ok(!button.disabled);
  await button.onclick!();assert.equal(posts,0);
  confirmed=true;
  await button.onclick!();assert.equal(posts,1);
  assert.equal(note.textContent,"1 件");
  assert.ok(!elements.some(e=>e.textContent==="保存状態を確認"));
  const requests:string[]=[];
  const history=async(_url:string,options:{headers:Record<string,string>})=>{
    const key=options.headers["X-Negi-Development-History"];
    requests.push(key);
    return {ok:true,json:async()=>({rows:[{...row,transfer:undefined}],authority:"auth",missing:[],
      deferred:["plan"],drafts:key==="plan"?{plan:["chosen"]}:{}})};
  };
  await runInNewContext(script,{document,fetch:history});
  assert.deepEqual(requests,["summary"]);
  await elements.find(e=>e.textContent==="この計画の実行記録を照合する")!.onclick!();
  assert.deepEqual(requests,["summary","plan"]);
  assert.ok(elements.some(e=>e.textContent.endsWith("確認　chosen")));
  let starting=true;
  const saved=async()=>({ok:true,json:async()=>({view:"list",starting,rows:[row]})});
  await runInNewContext(script,{document,fetch:saved});
  assert.ok(elements.some(e=>e.textContent.includes("実行環境を準備中")));
  assert.ok(!elements.some(e=>e.tag==="button"));
  starting=false;
  await refresh.onclick!();
  assert.ok(elements.some(e=>e.textContent==="新規依頼・計画・実行管理を開く"));
  assert.equal(posts,1);
  const views:string[]=[];
  const quick=async(_url:string,options:{headers:Record<string,string>})=>{
    const view=options.headers["X-Negi-Development-View"],cursor=options.headers["X-Negi-Development-Page"];
    views.push([view,cursor].join("/"));
    return {ok:true,json:async()=>({view,rows:[{...row,transfer:undefined}],drafts:{},missing:[],next:cursor==="latest"?"older":undefined})};
  };
  await runInNewContext(script,{document,fetch:quick});
  assert.deepEqual(views,["list/latest"]);
  assert.ok(!elements.some(e=>e.textContent.includes("照合できません")));
  await elements.find(e=>e.textContent==="以前の履歴を表示")!.onclick!();
  await elements.find(e=>e.textContent==="新規依頼・計画・実行管理を開く")!.onclick!();
  assert.deepEqual(views,["list/latest","list/older","/older"]);
  const offline=async()=>({ok:true,json:async()=>({rows:[{...row,transfer:undefined}],drafts:{},missing:[]})});
  await runInNewContext(script,{document,fetch:offline});
  assert.ok(elements.some(e=>e.textContent.includes("受け入れ記録を照合できません")));
  assert.ok(elements.some(e=>e.tag==="a"&&e.textContent==="保存状態を確認"));
  assert.ok(!elements.some(e=>e.tag==="button"));
  assert.equal(posts,1);
});

test("accepted transfer requests only its pinned receipt and shows a blocked target",async()=>{
  const elements:Element[]=[];
  class Element {
    textContent="";disabled=false;
    onclick?:()=>Promise<void>;
    setAttribute(){}
    append(child:Element){elements.push(child);}
    replaceChildren(){elements.length=0;}
    constructor(readonly tag:string){}
  }
  const main=new Element("main"),note=new Element("span"),refresh=new Element("button");
  const document={querySelector:(s:string)=>s==="main"?main:note,getElementById:()=>refresh,
    createElement:(tag:string)=>new Element(tag)};
  const transfer={version:8,phase:"review",from:{host:"pi",agent:"codex"},to:{host:"win",agent:"codex"},
    completed:["inspect","edit","check"],checkpoint:"current",verified:{acceptedAt:123,digest:"f".repeat(64)}};
  const row={project:"walk",agent:"navi",state:"closed",revision:1,taskId:"task",transfer};
  let posts=0;
  const fetch=async(url:string,options?:{body:string})=>{
    if(!options?.body)return {ok:true,json:async()=>({rows:[row],authority:"auth",drafts:{},missing:[],transferReceipts:true})};
    posts++;
    assert.equal(url,"/api/planning/development/transfer-receipt");
    assert.deepEqual(JSON.parse(options.body),{taskId:"task",version:8,digest:transfer.verified.digest});
    return {ok:true,json:async()=>({receiptSha256:"signed",target:{ready:false}})};
  };
  await runInNewContext(developmentPage.split("<script>")[1].split("</script>")[0],{document,fetch});
  assert.equal(posts,0);
  await elements.find(e=>e.textContent==="T3の受入記録を保存して反映先を確認")!.onclick!();
  assert.equal(posts,1);
  assert.ok(elements.some(e=>e.textContent?.includes("反映を保留")));
  const history=async()=>({ok:true,json:async()=>({rows:[{...row,phase:"completed"}],dirtyCheckout:true,dirtyProjectIds:["docs-project","demo"],
    plans:[{requestId:"saved-plan"}],drafts:{},missing:[]})});
  await runInNewContext(developmentPage.split("<script>")[1].split("</script>")[0],{document,fetch:history});
  assert.ok(elements.some(e=>e.textContent.includes("未コミット")));
  assert.ok(elements.some(e=>e.textContent.includes("docs-project、demo")));
  assert.ok(elements.some(e=>e.textContent.includes("git status")));
  assert.ok(elements.some(e=>e.textContent.includes("実行管理は停止中")));
  assert.ok(elements.some(e=>e.tag==="a"&&e.textContent==="保存状態を確認"));
  assert.ok(!elements.some(e=>e.textContent.includes("照合できません")));
  assert.ok(elements.some(e=>e.textContent.includes("受け入れ済み")));
  assert.ok(elements.some(e=>e.textContent.includes("saved-plan")));
  assert.ok(!elements.some(e=>e.tag==="button"));
});

test("official review stays local, checks the selected receipt and does not authorize a start",async t=>{
  const {createServer}=await import("node:http");
  const {createTask3DevelopmentHttp}=await import("../src/server/orchestration/task3PlanningHttp.ts");
  const row={projectId:"walk",requestId:crypto.randomUUID(),receiptSha256:"a".repeat(64)};
  const {withTaskAuthoringWriter}=await import("../src/server/orchestration/taskAuthoringWriter.ts");
  const {mkdtemp,rm}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const root=await mkdtemp(join(tmpdir(),"negi-authoring-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  let calls=0;
  const handler=createTask3DevelopmentHttp({token:"local"},{official:{
      list:async()=>[{...row,title:"Walk"}],
      approveAndRegister:async input=>{
        const pin={...row,preparationSha256:"e".repeat(64),approvalSha256:"f".repeat(64)};
        assert.deepEqual(input,pin);
        return {...pin,configSha256:"a".repeat(64),runId:"task-"+row.requestId,executionAvailable:false,registered:true,dispatchHeld:true};
      },
      savePreparation:async input=>{
        assert.deepEqual(input,{...row,preparationSha256:"e".repeat(64)});
        await withTaskAuthoringWriter(root,async()=>{});
        return {...row,executionAuthorized:false,preparationSha256:"e".repeat(64),approvalSha256:"f".repeat(64),
          roles:[],tools:[],filesystem:"read-only",network:"denied",verification:["check"],registered:false,canApprove:true,executionAvailable:false,configSha256:undefined};
      },
      preview:async input=>{
        assert.deepEqual(input,row);
        return {...row,executionAuthorized:false,preparationSaved:false,roles:["worker"],preparationSha256:"e".repeat(64)};
      },
      review:async input=>{
        calls++;
        assert.deepEqual(input,row);
        return {...row,githubUrl:null,executionAuthorized:false,allowedPaths:["a"],implementationPlan:["[edit] change"],
          model:"example",effort:"medium",settingsHash:"c".repeat(64),baseSha:"b".repeat(40),maxAttempts:1,timeLimitMinutes:10};
      }
    }});
  const server=createServer((req,res)=>void handler(req,res,new URL(req.url!,"http://localhost")));
  await new Promise<void>(ok=>server.listen(0,"127.0.0.1",ok));
  t.after(()=>{server.close();});
  const address=server.address();assert.ok(address&&typeof address==="object");
  const origin="http://127.0.0.1:"+address.port,api=origin+"/api/planning/development";
  const headers={cookie:"ebi_auth=local",origin,"content-type":"application/json"};
  const send=(extra={},data={})=>fetch(api+"/official-review",{method:"POST",headers:{...headers,...extra},
    body:JSON.stringify({...row,...data})});
  assert.equal((await (await fetch(api,{headers})).json()).plans[0].requestId,row.requestId);
  assert.equal((await send({cookie:""})).status,401);
  assert.equal((await send({origin:"https://other.invalid"})).status,403);
  assert.equal((await send({forwarded:"host=localhost"})).status,404);
  assert.equal(calls,0);
  assert.equal((await (await send()).json()).executionAuthorized,false);
  assert.equal((await send({},{receiptSha256:"d".repeat(64)})).status,409);
  const preview=(extra={})=>fetch(api+"/official-preview",{method:"POST",headers:{...headers,...extra},body:JSON.stringify(row)});
  assert.equal((await preview({cookie:""})).status,401);
  assert.equal((await preview({origin:"https://other.invalid"})).status,403);
  assert.equal((await preview({forwarded:"host=localhost"})).status,404);
  assert.deepEqual((await (await preview()).json()).roles,["worker"]);
  const save=(extra={},hash="e".repeat(64))=>fetch(api+"/official-save-preparation",{method:"POST",headers:{...headers,...extra},
    body:JSON.stringify({...row,preparationSha256:hash})});
  assert.equal((await save({cookie:""})).status,401);
  assert.equal((await save({origin:"https://other.invalid"})).status,403);
  assert.equal((await save({forwarded:"host=localhost"})).status,404);
  assert.equal((await save({},"c".repeat(64))).status,409);
  await withTaskAuthoringWriter(root,async()=>{
    const blocked=await save();
    assert.equal(blocked.status,409);
    const body=await blocked.json();
    assert.equal(body.code,"authoring-locked");
    assert.ok(!JSON.stringify(body).includes(root));
  });
  assert.equal((await (await save()).json()).executionAuthorized,false);
  const register=(extra={},hash="f".repeat(64))=>fetch(api+"/official-register",{method:"POST",headers:{...headers,...extra},
    body:JSON.stringify({...row,preparationSha256:"e".repeat(64),approvalSha256:hash})});
  assert.equal((await register({cookie:""})).status,401);
  assert.equal((await register({origin:"https://other.invalid"})).status,403);
  assert.equal((await register({forwarded:"host=localhost"})).status,404);
  assert.equal((await register({},"c".repeat(64))).status,409);
  assert.equal((await (await register()).json()).dispatchHeld,true);
});

test("official registration requires confirmation and posts only displayed hashes",async()=>{
  const controls:any[]=[];
  let consent=false,posts=0;
  const pin={projectId:"walk",requestId:crypto.randomUUID(),receiptSha256:"a".repeat(64),
    preparationSha256:"b".repeat(64),approvalSha256:"c".repeat(64)};
  const script=developmentPage.split("<script>")[1].split("</script>")[0];
  const state={textContent:""},button={disabled:false};
  const panel=runInNewContext(script.slice(script.indexOf("function registrationPanel"),script.indexOf("function officialPanel"))+";registrationPanel",{
    api:"/api/planning/development",confirm:()=>consent,
    add:(_:unknown,tag:string,textContent:string)=>{const el={tag,textContent,style:{}};controls.push(el);return el;},
    fetch:async(url:string,options:{body:string})=>{
      assert.equal(url,"/api/planning/development/official-register");
      assert.deepEqual(JSON.parse(options.body),pin);
      posts++;
      return {ok:true,json:async()=>({...pin,registered:true,dispatchHeld:true,configSha256:"d".repeat(64)})};
    }
  });
  panel({},state,button,{...pin,canApprove:true,roles:["ignored"]});
  await controls[0].onclick();
  assert.equal(posts,0);
  consent=true;
  await controls[0].onclick();
  assert.equal(posts,1);
  assert.match(state.textContent,/登録済み/);
  controls.length=0;
  panel({},state,button,{...pin,canApprove:true,registered:true,executionAvailable:true,configSha256:"d".repeat(64)});
  assert.ok(!controls.some(el=>el.tag==="button"));
  assert.equal(controls.find(el=>el.tag==="a").href,"/task-plans/v3?id="+pin.requestId);
});

test("official review distinguishes a missing GitHub destination from an unverified candidate",async()=>{
  const script=developmentPage.split("<script>")[1].split("</script>")[0];
  const plan={projectId:"walk",requestId:crypto.randomUUID(),receiptSha256:"a".repeat(64)};
  for(const githubUrl of [null,"https://github.com/example/trial.git"]){
    const controls:any[]=[];
    const panel=runInNewContext(script.slice(script.indexOf("function officialPanel"),script.indexOf("async function load()"))+";officialPanel",{
      main:{},api:"/api/planning/development",
      add:(_:unknown,tag:string,textContent:string)=>{const el={tag,textContent,replaceChildren(){}};controls.push(el);return el;},
      fetch:async(url:string)=>{
        assert.equal(url,"/api/planning/development/official-review");
        return {ok:true,json:async()=>({...plan,githubUrl,executionAuthorized:false,allowedPaths:["a"],implementationPlan:[],canPrepare:true})};
      }
    });
    panel(plan);
    await controls.find(el=>el.tag==="button").onclick();
    const text=controls.map(el=>el.textContent).join(" ");
    assert.match(text,githubUrl?/example\/trial.git（接続・書き込み権限は未確認）/:/GitHub送信先を確認できません/);
    assert.match(text,/実行準備をプレビュー/);
  }
});

test("lost preparation response allows a fresh preview without automatic retry or approval",async()=>{
  const script=developmentPage.split("<script>")[1].split("</script>")[0];
  const plan={projectId:"walk",requestId:crypto.randomUUID(),receiptSha256:"a".repeat(64)};
  const controls:any[]=[],calls:string[]=[];
  const panel=runInNewContext(script.slice(script.indexOf("function officialPanel"),script.indexOf("async function load()"))+";officialPanel",{
    main:{},api:"/api/planning/development",
    add:(_:unknown,tag:string,textContent:string)=>{
      const el={tag,textContent,replaceChildren(){controls.splice(controls.indexOf(el)+1);}};
      controls.push(el);return el;
    },
    fetch:async(url:string)=>{
      const op=url.split("/official-")[1];
      calls.push(op);
      if(op==="save-preparation"){
        if(calls.length===3)throw Error("response lost");
        return {ok:false,status:409,json:async()=>({code:"authoring-locked"})};
      }
      return {ok:true,json:async()=>({...plan,executionAuthorized:false,allowedPaths:["a"],implementationPlan:[],
        canPrepare:true,roles:["worker"],preparationSha256:"b".repeat(64),preparationSaved:calls.includes("save-preparation")})};
    }
  });
  panel(plan);
  const review=controls.find(el=>el.tag==="button");
  const preview=async()=>{
    await review.onclick();
    await controls.find(el=>el.textContent==="実行準備をプレビュー").onclick();
  };
  await preview();
  await controls.find(el=>el.textContent==="準備記録を保存して実行条件を確認").onclick();
  assert.ok(controls.some(el=>el.textContent.includes("保存済みの可能性")));
  assert.equal(review.disabled,false);
  await preview();
  assert.ok(controls.some(el=>el.textContent==="保存済みの実行条件を確認"));
  assert.deepEqual(calls,["review","preview","save-preparation","review","preview"]);
  await controls.find(el=>el.textContent==="保存済みの実行条件を確認").onclick();
  assert.ok(controls.some(el=>el.textContent.includes("保存済みです。書き込みロック")));
  assert.ok(!controls.some(el=>el.textContent==="この条件で実行を承認して登録"));
});

test("official plan reads saved steps without preparing, approving or starting again",async()=>{
  const script=developmentPage.split("<script>")[1].split("</script>")[0];
  const plan={projectId:"walk",requestId:crypto.randomUUID(),receiptSha256:"a".repeat(64)};
  const contract={schema:"negi-task-authoring/3",phase:"registered",id:plan.requestId,planningReceipt:plan,
    officialReceiptSha256:plan.receiptSha256,configSha256:"b".repeat(64)};
  const activity={schema:"negi-task3-activity/1",id:plan.requestId,configSha256:contract.configSha256,steps:[
    {id:"inspect",approved:{model:"Sol"},status:"needs-reconciliation",events:[{kind:"turn-acknowledged"}]},
    {id:"edit",approved:{model:"Sol"},status:"waiting",events:[]}]};
  const paths:string[]=[],main:any={children:[]};
  const panel=runInNewContext(script.slice(script.indexOf("function officialPanel"),script.indexOf("async function load()"))+";officialPanel",{
    main,AbortSignal,
    add:(parent:any,tag:string,textContent:string)=>{
      const el={tag,textContent,children:[],replaceChildren(){this.children=[];}};
      parent.children.push(el);return el;
    },
    fetch:async(url:string,options:{method?:string})=>{
      assert.equal(options.method??"GET","GET");
      paths.push(url);
      return {ok:true,json:async()=>url.endsWith("/status")?contract:activity};
    }
  });
  panel(plan);
  const button=main.children[0].children.find((x:any)=>x.textContent==="登録済みの工程記録を確認");
  await button.onclick();
  const root="/api/task-plans/v3/"+plan.requestId;
  assert.deepEqual(paths,[root+"/status",root+"/activity"]);
  assert.match(JSON.stringify(main),/inspect ／ Sol ／ 終了未確認 ／ モデル作業の受付を確認/);
  assert.match(JSON.stringify(main),/edit ／ Sol ／ 未着手/);
  activity.steps[0].status="completed";
  activity.steps[0].events.push({kind:"completed"});
  await button.onclick();
  assert.match(JSON.stringify(main),/2工程中1工程完了/);
  assert.match(JSON.stringify(main),/#t3-activity/);
  activity.steps[0]={id:"inspect",approved:{model:"Sol"},status:"failed",events:[{kind:"claimed"},{kind:"failed"}]};
  await button.onclick();
  assert.doesNotMatch(JSON.stringify(main),/モデル未送信/);
  Object.assign(activity.steps[0],{startupFailure:{stage:"spawn",termination:"signed-job-zero"}});
  await button.onclick();
  assert.match(JSON.stringify(main),/実行プロセスの起動・接続確認で失敗・モデル未送信/);
  activity.configSha256="c".repeat(64);
  await button.onclick();
  assert.doesNotMatch(JSON.stringify(main),/工程中|#t3-activity/);
  assert.match(JSON.stringify(main),/記録を確認できません/);
  contract.officialReceiptSha256="d".repeat(64);
  await button.onclick();
  assert.equal(paths.at(-1),root+"/status");
});

test("handoff distinguishes a failed step from a paused run without contacting the peer",async t=>{
  const {createTask3PlanningHttp}=await import("../src/server/orchestration/task3PlanningHttp.ts");
  const {Task3ExecutionHost}=await import("../src/server/orchestration/task3ExecutionHost.ts");
  const {Participants}=await import("../src/server/participants/store.ts");
  const {createServer}=await import("node:http");
  const db=new Participants(":memory:");
  const {EditOccupied}=await import("../src/server/orchestration/workContinuity.ts");
  const {PairBlocked}=await import("../src/server/orchestration/task3Pair.ts");
  let phase="failed",config="config";
  const pair={info:()=>({mode:"send" as const,project:"walk",target:{host:"pi",agent:"codex"}}),
    progressInfo:()=>undefined,progress:async()=>assert.fail("no progress connection"),
    progressInfo:()=>undefined,progress:async()=>assert.fail("no progress connection"),
    receiver:()=>undefined,close(){},async start(){
      if(phase==="scope-occupied")throw new EditOccupied({path:"docs",host:"pi",taskId:"other",phase:"active"});
      if(phase==="profile-mismatch")throw new PairBlocked(phase);
      await Task3ExecutionHost.prototype.registeredOffer.call({
        status:async()=>({id:"draft",configSha256:config,phase})
      } as any,{pin:{draftId:"draft",config:"config"}} as any);
    }};
  const handler=createTask3PlanningHttp({authorityId:async()=>"auth"} as any,{token:"local"},
    undefined,undefined,undefined,undefined,()=>db,undefined,undefined,{pair});
  const server=createServer((req,res)=>void handler(req,res,new URL(req.url!,"http://localhost")));
  t.after(()=>{server.close();db.close();});
  await new Promise<void>(ok=>server.listen(0,"127.0.0.1",ok));
  const address=server.address();assert.ok(address&&typeof address==="object");
  const origin="http://127.0.0.1:"+address.port;
  const script=developmentPage.split("<script>")[1].split("</script>")[0];
  const message={textContent:"",setAttribute(){}};
  let calls=0;
  const manage=runInNewContext(script.slice(script.indexOf("async function manage"),script.indexOf("function requestForm"))+";manage",{
    api:origin+"/api/planning/development",add:()=>message,fetch:(url:string,init:RequestInit)=>{
      calls++;return fetch(url,{...init,headers:{...init.headers,cookie:"ebi_auth=local",origin}});
    }
  });
  for(const [state,expected] of [["scope-occupied",/docs.*other.*pi.*予約の解除/],["profile-mismatch",/受信側のプロジェクト/],["failed",/工程が失敗/],["running",/まだ処理中/],["needs-reconciliation",/再開できる状態/]] as const){
    phase=state;
    await manage({},"pair",{},"auth");
    assert.match(message.textContent,expected);
  }
  config="changed";phase="failed";
  await manage({},"pair",{},"auth");
  assert.match(message.textContent,/引き継ぎを確認できません/);
  assert.equal(calls,6);
});
