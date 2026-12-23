import {test} from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {developmentPage} from "../src/server/orchestration/developmentPage.ts";

test("development page confirms the selected step and sends only review pins",async()=>{
  const elements:Element[]=[];
  class Element {
    textContent="";disabled=false;value="";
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
  const row={project:"walk",agent:"navi",state:"closed",revision:1,taskId:"task",goal:"<script>",transfer};
  let confirmed=false,posts=0;
  const fetch=async(url:string,options?:{body:string})=>{
    if(options){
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
  await runInNewContext(script,{document,fetch,confirm});
  const field=elements.find(e=>e.tag==="input")!,button=elements.find(e=>e.textContent==="この工程だけ再開を許可")!;
  assert.ok(button.disabled);
  field.value="bad";field.oninput!();assert.ok(button.disabled);
  field.value="a".repeat(64);field.oninput!();assert.ok(!button.disabled);
  await button.onclick!();assert.equal(posts,0);
  confirmed=true;
  await button.onclick!();assert.equal(posts,1);
  assert.equal(note.textContent,"1 件");
});
