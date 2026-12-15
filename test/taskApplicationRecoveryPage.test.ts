import assert from "node:assert/strict";
import test from "node:test";
import { createContext, runInContext, Script } from "node:vm";
import { taskApplicationRecoveryPageHtml } from "../src/server/orchestration/taskApplicationRecoveryPage.ts";
class Element {
  textContent = ""; hidden = false; disabled = false; href = ""; className = ""; checked = false;
  style: Record<string, string> = {}; children: Element[] = []; onclick: (() => void) | null = null; onchange?: () => void;
  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.children = children; }
  focus() {}
}
const operationId = "00000000-0000-4000-8000-000000000001";
function payload(status = "recoverable") {
  return { schema: "negi-task-application-publication-page/1", runId: "task-fixture", configSha256: "a".repeat(64),
    enabled: true, status: "ready", offset: 0, catalogSha256: "c".repeat(64), nextOffset: null,
    entries: [{ operationId, kind: "application", status, outcome: status === "held" ? null : "applied", canRecover: status === "recoverable",
      previewSha256: status === "held" ? null : "b".repeat(64), note: "<img onerror=alert(1)> fixture text" }] };
}
function fixture(query = "?run=task-fixture") {
  const elements = new Map<string, Element>();
  const document = { getElementById(id: string) { let value = elements.get(id); if (!value) { value = new Element(); elements.set(id, value); } return value; },
    createElement() { return new Element(); } };
  const requests: Array<{ url: string; options: Record<string, any>; resolve: (value: unknown) => void; reject: (error: Error) => void }> = [];
  const context = createContext({ document, URLSearchParams, location: { search: query }, encodeURIComponent,
    fetch(url: string, options: Record<string, any>) { return new Promise((resolve, reject) => requests.push({ url, options, resolve, reject })); } });
  const html = taskApplicationRecoveryPageHtml(), source = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1].replace("void load();\n", "\n");
  new Script(source).runInContext(context);
  return { context, requests, el: document.getElementById, html, render(value: unknown) { context.payload = value; runInContext("render(payload)", context); } };
}
function allText(value: Element): string { return [value.textContent, ...value.children.map(allText)].join(" "); }
test("M3 publication page requires selection and confirmation, posts exact identity and rereads saved state", async () => {
  const f = fixture(); f.render(payload());
  assert.match(f.html, /md-supporting-layout/); assert.match(allText(f.el("operations")), /<img onerror=alert\(1\)>/);
  f.el("operations").children[0].children[2].onclick!(); assert.equal(f.el("recover").disabled, true);
  assert.equal(f.el("confirmation").hidden, false); f.el("confirm").checked = true; f.el("confirm").onchange!();
  const request = runInContext("recover()", f.context) as Promise<void>;
  assert.equal(f.requests[0].options.method, "POST"); assert.equal(f.requests[0].options.credentials, "same-origin");
  assert.deepEqual(JSON.parse(f.requests[0].options.body), { configSha256: "a".repeat(64), operationId, kind: "application", previewSha256: "b".repeat(64) });
  assert.equal(f.el("confirmation").hidden, true); assert.equal(f.el("refresh").disabled, true);
  f.requests[0].resolve({ ok: true, json: async () => ({ schema: "negi-task-application-publication-result/1", runId: "task-fixture",
    configSha256: "a".repeat(64), entry: payload("saved").entries[0] }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.requests[1].url, "/api/tasks/task-fixture/application-publications");
  f.requests[1].resolve({ ok: true, json: async () => payload("saved") }); await request;
  assert.match(allText(f.el("operations")), /保存完了/); assert.equal(f.el("confirmation").hidden, true); assert.equal(f.el("refresh").disabled, false);
});
test("publication response loss clears the action and requires a fresh authenticated GET without repeating POST", async () => {
  const f = fixture(); f.render(payload()); f.el("operations").children[0].children[2].onclick!(); f.el("confirm").checked = true;
  const request = runInContext("recover()", f.context) as Promise<void>; f.requests[0].reject(Error("connection lost")); await request;
  assert.equal(f.requests.length, 1); assert.equal(f.el("confirmation").hidden, true); assert.equal(f.el("recover").disabled, true);
  assert.match(f.el("state").textContent, /画面を更新/);
  const reload = runInContext("load()", f.context) as Promise<void>;
  assert.equal(f.requests[1].options.method, undefined);
  f.requests[1].resolve({ ok: true, json: async () => payload("saved") }); await reload;
  assert.match(allText(f.el("operations")), /保存完了/); assert.equal(f.requests.filter(r => r.options.method === "POST").length, 1);
});
test("publication malformed and stale responses cannot leave an older actionable selection", async () => {
  const f = fixture(); f.render(payload()); f.el("operations").children[0].children[2].onclick!();
  const first = runInContext("load()", f.context) as Promise<void>, second = runInContext("load()", f.context) as Promise<void>;
  f.requests[1].resolve({ ok: true, json: async () => payload("held") }); await second;
  f.requests[0].resolve({ ok: true, json: async () => payload() }); await first;
  assert.match(allText(f.el("operations")), /保留/); assert.equal(f.el("confirmation").hidden, true);
  for (const bad of [{ ...payload(), runId: "other" }, { ...payload(), entries: [...payload().entries, ...payload().entries] },
    { ...payload(), entries: [{ ...payload().entries[0], canRecover: false }] }]) assert.throws(() => f.render(bad), /読み取れません/);
  assert.equal(f.el("operations").children.length, 0);
  const empty = fixture(""); await runInContext("load()", empty.context); assert.equal(empty.requests.length, 0);
});

test("native cleanup is inspected only after selection and requires a distinct confirmed POST",async()=>{
 const f=fixture(),page={...payload("held"),schema:"negi-task-application-publication-page/2",nativeRecoveryEnabled:true};f.render(page);
 assert.equal(f.requests.length,0);assert.match(allText(f.el("operations")),/確認して復旧/);
 const inspection=runInContext("inspectNative(page.entries[0])",f.context) as Promise<void>;
 assert.match(f.requests[0].url,/application-native-recovery-preview\?operationId=.*&kind=application$/);assert.equal(f.requests[0].options.method,undefined);
 assert.equal(f.el("confirmation").hidden,true);
 const entry={...payload().entries[0],status:"native_recoverable"};
 f.requests[0].resolve({ok:true,json:async()=>({schema:"negi-task-application-native-recovery-preview/1",runId:page.runId,configSha256:page.configSha256,enabled:true,entry})});await inspection;
 assert.match(f.el("confirm-title").textContent,/終了状態を復旧/);assert.equal(f.el("recover").disabled,true);assert.match(f.el("confirmation-message").textContent,/保護を解放/);
 f.el("confirm").checked=true;f.el("confirm").onchange!();const request=runInContext("recover()",f.context) as Promise<void>;
 assert.match(f.requests[1].url,/recover-application-native$/);assert.deepEqual(JSON.parse(f.requests[1].options.body),{configSha256:page.configSha256,operationId,kind:"application",previewSha256:entry.previewSha256});
 f.requests[1].reject(Error("native response lost"));await request;
 assert.equal(f.requests.filter(r=>r.options.method==="POST").length,1);assert.equal(f.el("confirmation").hidden,true);assert.match(f.el("state").textContent,/画面を更新/);
 const refresh=runInContext("load()",f.context) as Promise<void>;f.requests[2].resolve({ok:true,json:async()=>({...page,entries:payload("saved").entries})});await refresh;
 assert.match(allText(f.el("operations")),/保存完了/);assert.equal(f.requests.filter(r=>r.options.method==="POST").length,1);
});
