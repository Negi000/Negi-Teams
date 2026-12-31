import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { developmentPage } from "../src/server/orchestration/developmentPage.ts";

const taskId=randomUUID(),planningId=randomUUID();
const selected={project:"navi",taskId,planningId,state:"closed",phase:"completed",goal:"phone",revision:1};
const other={...selected,project:"demo",taskId:randomUUID(),planningId:randomUUID(),goal:"unrelated"};
const plans=[other,selected].map(row=>({projectId:row.project,requestId:row.planningId,title:row.goal}));
const rows=[other,selected];
const full={rows,plans,authority:"planning",missing:[],drafts:{[planningId]:[planningId]}};
const script=developmentPage.split("<script>")[1].split("</script>")[0];

async function page(reply:(headers:Record<string,string>)=>unknown,hash=""){
  class Element {
    id="";textContent="";href="";value="";hidden=false;style={};
    dataset={};classList={toggle(){}};
    children:Element[]=[];
    setAttribute(){}
    querySelectorAll(){return [];}
    open=false;
    append(child:Element){this.children.push(child);}
    replaceChildren(){this.children=[];}
    scrollIntoView(){scrolled=this.id;}
    focus(){focused=this.id;}
    onchange?():void;
    onclick?():Promise<void>;
    all():Element[]{return [this,...this.children.flatMap(x=>x.all())];}
    constructor(readonly tag:string){}
  }
  let scrolled="",focused="",hashchange!:()=>Promise<void>;
  const main=new Element("main"),note=new Element("span"),refresh=new Element("button");
  const location={hash},requests:Record<string,string>[]=[];
  await runInNewContext(script,{
    crypto:{randomUUID},AbortController,setTimeout(){},clearTimeout(){},
    document:{querySelector:(s:string)=>s==="main"?main:note,getElementById:()=>refresh,createElement:(tag:string)=>new Element(tag)},
    window:{addEventListener:(event:string,callback:()=>Promise<void>)=>{if(event==="hashchange")hashchange=callback;}},
    requestAnimationFrame:(f:()=>void)=>f(),location,
    fetch:async(url:string,{headers,method="GET"}:{headers:Record<string,string>;method?:string})=>{
      requests.push({...headers,method});
      if(url.endsWith("/projects"))return {status:200,ok:true,headers:{get:()=>"tag"},
        json:async()=>[{project:"navi",tasks:[{taskId,stage:"registered"}]}]};
      return {ok:true,json:async()=>reply(headers)};
    }
  });
  return {main,note,requests,refresh,find:(s:string)=>main.all().find(el=>el.textContent===s),
    change:(hash:string)=>{location.hash=hash;return hashchange();},focus:()=>[focused,scrolled]};
}

test("open a saved request, show only its own plan and execution, then restore list filter and cursor",async()=>{
  const ui=await page(headers=>headers["X-Negi-Development-View"]?
    {view:"list",rows,next:headers["X-Negi-Development-Page"]==="latest"?other.taskId:undefined}:full);
  await ui.find("以前の履歴を表示")!.onclick!();
  const filter=ui.main.all().find(e=>e.tag==="select")!;
  filter.value="navi";filter.onchange!();
  const target=ui.main.children.find(e=>e.tag==="article"&&!e.hidden)!;
  const link=target.children.find(e=>e.tag==="a")!;
  assert.equal(link.href,"#task-"+taskId);
  await ui.change(link.href);
  assert.equal(ui.requests.at(-1)?.["X-Negi-Development-Focus"],taskId);
  assert.equal(ui.requests.at(-1)?.["X-Negi-Development-View"],undefined);
  assert.deepEqual(ui.focus(),["task-"+taskId,"task-"+taskId]);
  assert.ok(ui.find("署名付き計画　navi ／ phone"));
  assert.ok(!ui.main.all().some(e=>e.textContent.includes(other.goal)));
  assert.equal(ui.find("実行設定・承認・停止・再開を確認")?.href,"/task-plans/v3?id="+planningId);
  await ui.change("");
  assert.equal(ui.requests.at(-1)?.["X-Negi-Development-Page"],other.taskId);
  assert.equal(ui.main.all().find(e=>e.tag==="select")!.value,"navi");
  assert.equal(ui.main.children.filter(e=>e.tag==="article"&&!e.hidden).length,1);
  await ui.change("#plan-"+planningId);
  assert.equal(ui.requests.at(-1)?.["X-Negi-Development-Focus"],planningId);
  assert.ok(ui.find("署名付き計画　navi ／ phone"));
  assert.equal(ui.requests.length,5);
  assert.ok(ui.requests.every(r=>r.method==="GET"&&r["X-Negi-Development-History"]==="summary"));
});

test("the operator board links to a task without giving viewer or startup pages a management link",async()=>{
  for(const mode of ["operator","starting","viewer"]){
    const viewer=mode==="viewer";
    const ui=await page(()=>({view:"list",rows:[],board:true,boardOnly:viewer,starting:mode==="starting"}),
      viewer?"#task-"+taskId:"");
    await new Promise<void>(ok=>setImmediate(ok));
    const link=ui.find("この依頼を開く");
    assert.ok(ui.find("依頼ID　"+taskId));
    assert.equal(link?.href,mode==="operator"?"#task-"+taskId:undefined);
    assert.equal(ui.requests.length,2);
    assert.ok(ui.requests.every(r=>r.method==="GET"));
  }
});

test("registration opens the returned task without a second submit or a planning call",async()=>{
  const location={hash:"#manage"};
  const calls:string[]=[];
  const manage=runInNewContext(script.slice(script.indexOf("async function manage"),script.indexOf("function requestForm"))+";manage",{
    location,api:"/api/planning/development",add:()=>({}),fetch:async(url:string)=>{
      calls.push(url);
      return {ok:true,json:async()=>({taskId})};
    }
  });
  await manage({isConnected:true},"create",{},"auth");
  assert.deepEqual(calls,["/api/planning/development/create"]);
  assert.equal(location.hash,"task-"+taskId);
});

test("startup and unknown tasks never reveal another task's controls",async()=>{
  let starting=true;
  const ui=await page(()=>starting?{view:"list",rows,starting}:full,"#task-"+taskId);
  assert.ok(ui.main.all().some(e=>e.textContent.includes("実行環境を準備中")));
  assert.ok(!ui.main.all().some(e=>e.tag==="button"||e.href.startsWith("#task-")));
  starting=false;
  await ui.refresh.onclick!();
  assert.ok(ui.find("実行準備の前に計画を照合"));
  await ui.change("#task-"+randomUUID());
  assert.match(ui.note.textContent,/依頼を特定できません/);
  assert.ok(ui.find("依頼一覧に戻る"));
  assert.ok(!ui.main.all().some(e=>e.tag==="button"||e.tag==="article"));
});

test("a late navigation error cannot obscure a newer request",async()=>{
  const pending=Promise.withResolvers();
  const ui=await page(h=>h["X-Negi-Development-Focus"]===other.taskId?pending.promise:full);
  const older=ui.change("#task-"+other.taskId);
  await ui.change("#task-"+taskId);
  pending.reject(new Error("offline"));
  await older;
  assert.deepEqual(ui.focus(),["task-"+taskId,"task-"+taskId]);
  assert.equal(ui.note.textContent,"1 件");
  assert.ok(!ui.find("保存済みの一覧に戻る"));
});

test("the new request shortcut opens the editor without starting a request",async()=>{
  const ui=await page(headers=>headers["X-Negi-Development-View"]?{view:"list",rows:[]}:
    {...full,canCreate:true,catalog:{projects:[{id:"navi"}]}});
  assert.equal(ui.find("開発依頼を作成")?.href,"#new");
  await ui.change("#new");
  const editor=ui.main.all().find(row=>row.tag==="details"&&row.children.some(e=>e.textContent==="開発依頼を作成"));
  assert.equal(editor?.open,true);
  assert.ok(ui.requests.every(r=>r.method==="GET"));
});
