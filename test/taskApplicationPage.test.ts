import assert from "node:assert/strict";
import test from "node:test";
import { createContext, runInContext, Script } from "node:vm";
import { taskApplicationPageHtml } from "../src/server/orchestration/taskApplicationPage.ts";
class Element {
  textContent = ""; hidden = false; disabled = false; checked = false; href = ""; className = "";
  style: Record<string, string> = {}; children: Element[] = []; onclick?: () => void; onchange?: () => void;
  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.children = children; }
  removeAttribute(name: string) { if (name === "href") this.href = ""; }
  focus() {}
}
function fixture(query = "?run=task-fixture") {
  const elements = new Map<string, Element>();
  const document = { getElementById(id: string) { let value = elements.get(id); if (!value) { value = new Element(); elements.set(id, value); } return value; }, createElement() { return new Element(); } };
  const requests: Array<{ url: string; options: Record<string, unknown>; resolve: (value: unknown) => void }> = [];
  const location = {search:query};
  const context = createContext({ document, URLSearchParams, location, encodeURIComponent,
    history:{replaceState(_a:unknown,_b:unknown,url:string){location.search=url.slice(url.indexOf("?"))}},crypto:{randomUUID:()=>operationId},
    fetch(url: string, options: Record<string, unknown>) { return new Promise(resolve => requests.push({ url, options, resolve })); } });
  const html = taskApplicationPageHtml(), source = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1].replace("$('refresh').onclick=()=>void load();void load();", "$('refresh').onclick=()=>void load();");
  new Script(source).runInContext(context);
  return { context, requests, el: document.getElementById, html };
}
function ready() {
  return { schema: "negi-task-application-preview/1", runId: "task-fixture", configSha256: "c".repeat(64), status: "ready", holdReason: null,
    note: "受け入れた成果と反映先を確認できました。", reviewId: "review-fixture", canApply: false, previewSha256: "d".repeat(64),
    manifest: { runId: "task-fixture", configSha256: "c".repeat(64), bindingHash: "b".repeat(64), resultRevision: 2, artifactSha256: "a".repeat(64),
      acceptanceRef: "user:http-review:fixture", target: { repository: "E:/project", ref: "refs/heads/main", head: "f".repeat(40), originalRefKnown: false },
      files: [{ path: "src/<img onerror=alert(1)>.ts", operation: "modify", before: { bytes: 1, sha256: "1".repeat(64) }, after: { bytes: 2, sha256: "2".repeat(64) } }] } };
}
function allText(value: Element): string { return [value.textContent, ...value.children.map(allText)].join(" "); }

const operationId="00000000-0000-4000-8000-000000000001";
const page=()=>({schema:"negi-task-application-actions/1",runId:"task-fixture",status:"ready",entries:[]});
const state=()=>({schema:"negi-task-application-action-state/1",runId:"task-fixture",configSha256:"c".repeat(64),operationId,
  application:{status:"applied",note:"反映記録を確認"},undo:{status:"not_requested",note:"取消記録なし"},canInspectUndo:true});
const resolveGet=(request:ReturnType<typeof fixture>["requests"][number],value:unknown)=>request.resolve({ok:true,json:async()=>value});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test("application Material 3 page shows destination and hashes as text and hides disabled writer controls", () => {
  const f = fixture(); f.context.payload = ready(); runInContext("render(payload)", f.context);
  assert.equal(f.el("preview").hidden, false); assert.match(allText(f.el("files")), /<img onerror=alert\(1\)>/);
  assert.match(allText(f.el("target")), /refs\/heads\/main/); assert.match(allText(f.el("target")), /f{40}/);
  assert.match(allText(f.el("result")), /修正版 2/); assert.equal(f.el("review-link").href, "/reviews?case=review-fixture");
  assert.match(f.html, /md-supporting-layout/); assert.match(f.html, /元Taskには反映先のブランチが記録されていません/);
  assert.equal(f.el("apply-confirmation").hidden,true);assert.equal(f.el("apply-action").disabled,true);
});

test("application read uses authenticated GET and a newer hold hides any older ready response", async () => {
  const f = fixture(); const first = runInContext("load()", f.context) as Promise<void>;
  assert.equal(f.requests[0].url, "/api/tasks/task-fixture/application-actions"); assert.equal(f.requests[0].options.credentials, "same-origin");
  assert.equal(f.requests[0].options.method, undefined); assert.equal(f.el("refresh").disabled, true);
  const second = runInContext("load()", f.context) as Promise<void>;
  resolveGet(f.requests[1],page());await tick();
  resolveGet(f.requests[2],{...ready(),status:"held",holdReason:"unknown",manifest:null,previewSha256:null,note:"状態を照合できません。"});await second;
  resolveGet(f.requests[0],page());await first;
  assert.equal(f.el("preview").hidden, true); assert.match(f.el("state").textContent, /照合できません/); assert.equal(f.el("refresh").disabled, false);
});

test("application malformed response, different Task or missing selection never leaves an old preview visible", async () => {
  const f = fixture(); f.context.payload = ready(); runInContext("render(payload)", f.context);
  const pending = runInContext("load()", f.context) as Promise<void>;
  resolveGet(f.requests[0],page());await tick();resolveGet(f.requests[1],{...ready(),runId:"other-task"});await pending;
  assert.equal(f.el("preview").hidden, true); assert.equal(f.el("files").children.length, 0); assert.equal(f.el("review-link").hidden, true);
  assert.ok(f.el("error").textContent);
  const empty = fixture(""); await runInContext("load()", empty.context); assert.equal(empty.requests.length, 0); assert.match(empty.el("error").textContent, /Task画面から/);
});
test("application acknowledgement loss preserves selected identity and refresh only observes, never replays",async()=>{
 const f=fixture();f.context.payload={...ready(),canApply:true};runInContext("render(payload)",f.context);
 await runInContext("act('application')",f.context);assert.equal(f.requests.length,0,"no confirmation means no action");
 f.el("confirm-apply").checked=true;f.el("confirm-apply").onchange!();assert.equal(f.el("apply-action").disabled,false);
 const apply=runInContext("act('application')",f.context) as Promise<void>;assert.equal(f.requests.length,1);
 const request=f.requests[0];assert.equal(request.options.method,"POST");assert.equal(request.url,"/api/tasks/task-fixture/apply-application");
 assert.deepEqual(JSON.parse(request.options.body as string),{configSha256:"c".repeat(64),operationId,previewSha256:"d".repeat(64)});
 request.resolve({ok:true,json:async()=>{throw Error("fixture lost acknowledgement")}});await apply;
 assert.equal(f.el("apply-confirmation").hidden,true);assert.match(f.el("state").textContent,/再実行せず/);
 const reload=runInContext("load()",f.context) as Promise<void>;resolveGet(f.requests[1],page());await tick();
 assert.equal(f.requests[2].url,"/api/tasks/task-fixture/application-action?operationId="+operationId);resolveGet(f.requests[2],state());await reload;
 assert.equal(f.requests.filter(r=>r.options.method==="POST").length,1);assert.equal(f.el("inspect-undo").hidden,false);
 const inspection=runInContext("inspectUndo()",f.context) as Promise<void>;resolveGet(f.requests[3],{
  schema:"negi-task-application-undo-action-preview/1",runId:"task-fixture",configSha256:"c".repeat(64),operationId,status:"ready",canRollback:true,previewSha256:"e".repeat(64),note:"元に戻す変更",files:[{path:"src/<script>.ts",action:"restore_original_bytes"}]});await inspection;
 assert.equal(f.el("undo-action").disabled,true);assert.match(allText(f.el("undo-files")),/<script>/);
 await runInContext("act('undo')",f.context);assert.equal(f.requests.length,4,"undo requires its separate confirmation");
 f.el("confirm-undo").checked=true;const undo=runInContext("act('undo')",f.context) as Promise<void>;
 assert.equal(f.requests[4].url,"/api/tasks/task-fixture/undo-application");
 const undone={...state(),undo:{status:"rolled_back",note:"元に戻した記録"},canInspectUndo:false};
 resolveGet(f.requests[4],{schema:"negi-task-application-action-result/1",kind:"undo",state:undone,notificationPending:false});await tick();resolveGet(f.requests[5],{...page(),entries:[undone]});await undo;
 assert.equal(f.el("inspect-undo").hidden,true);assert.match(f.el("operation-state").textContent,/元に戻した/);
 assert.equal(f.el("confirm-apply").checked,false);assert.equal(f.el("confirm-undo").checked,false);
});
