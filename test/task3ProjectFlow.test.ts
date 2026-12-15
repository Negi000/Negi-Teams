import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";
import { task3ProjectFlowHtml, task3ProjectFlowScript } from "../src/server/orchestration/task3ProjectFlow.ts";
import { task3PlanningPageHtml } from "../src/server/orchestration/task3PlanningPage.ts";

const taskId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", requestId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const base = { projectId: "sample-project", requestId, taskId };
class Element {
  childNodes: Element[] = []; dataset: Record<string,string> = {}; attrs: Record<string,string> = {};
  href?: string; textContent = ""; hidden = false;
  constructor(public tag = "div") {}
  replaceChildren() { this.childNodes = []; }
  append(...items: Element[]) { this.childNodes.push(...items); }
  setAttribute(name: string, value: string) { this.attrs[name] = value; }
}
function client(context: object) {
  const root = new Element();
  new Script(task3ProjectFlowScript + ";renderProjectFlow(root,context);").runInNewContext({
    document: { createElement: (name: string) => new Element(name) }, root, context, URLSearchParams,
    fetch() { assert.fail("navigation must not request or submit anything"); },
  });
  return root;
}
test("review journey keeps project, request and exact Task identity in all five GET destinations", () => {
  const html = task3ProjectFlowHtml({ ...base, stage: "result", title: '<Trial "one">' });
  const root = client({ ...base, stage: "result" }), links = root.childNodes[1]!.childNodes;
  assert.equal(links.length, 5);
  assert.equal(links[0]!.href, "/planning?project=sample-project&fromRequest="+requestId);
  for (const [index, anchor] of [[1,"#t3-plan-panel"],[2,"#t3-policy-panel"],[3,"#t3-activity"],[4,"#t3-review"]] as const) {
    assert.equal(links[index]!.href, "/task-plans/v3?id="+taskId+anchor);
    assert(html.includes(links[index]!.href!));
  }
  assert.equal(links[4]!.attrs["aria-current"], "step");
  assert(html.includes('&lt;Trial &quot;one&quot;&gt;'));
  assert.doesNotMatch(html, /<script|<form|\/start|\/accept|\/apply/);
});
test("draft, approval and running stages expose only available destinations", () => {
  for (const stage of ["request","plan","approval","run"] as const) {
    const root = client({ ...base, stage });
    const links = root.childNodes[1]!.childNodes;
    assert.equal(links[4]!.attrs["aria-disabled"], "true", stage);
    assert.equal(links[4]!.href, undefined);
    if (stage !== "run") assert.equal(links[3]!.href, undefined);
    if (stage === "request") assert.equal(links[2]!.href, undefined, "check the saved plan before its approval settings");
    if (stage === "approval") assert.equal(links[2]!.href, "/task-plans/v3?id="+taskId+"#t3-actions");
  }
});
test("invalid sources cannot inject destinations; missing execution cannot create a log or result link", () => {
  const invalid = { ...base, projectId: "trial&next=//foreign.invalid", stage: "result" as const };
  assert.equal(task3ProjectFlowHtml(invalid), ""); assert.equal(client(invalid).hidden, true);
  const root = client({ ...base, requestId: "bad", stage: "run", runAvailable: false, resultAvailable: false });
  const links = root.childNodes[1]!.childNodes;
  for (const index of [0,3,4]) assert.equal(links[index]!.href, undefined);
});
test("project-bound request retains source pin, project return and an explicit submit, with valid inline script", () => {
  const html = task3PlanningPageHtml(undefined, { mobile: true, reusedRequest: { projectId: base.projectId, requestId, text: "READMEの起動手順", prefix: "元の受付\n", hadImage: false } });
  assert(html.includes('href="/task-plans/v3?project=sample-project"'));
  assert(html.includes('id="tp-submit"')); assert(html.includes('id="tp-copy-reuse"'));
  for (const script of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Script(script[1]!));
});
