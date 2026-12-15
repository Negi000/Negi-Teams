import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";
import { mobilePlanningPage } from "../src/server/orchestration/mobilePlanningPage.ts";

const key = "negi-mobile-unsent-draft-v1", receiptKey = "negi-mobile-pending-receipt";
const selectionId = "a".repeat(64), requestId = "1e60fb15-4f95-46c1-9848-93094c198c36";
const text = "通信が切れても残したい合成の依頼";
const state = { online: false, ready: false, requests: [], projects: [{ id: "demo", title: "合成プロジェクト", choices: [{ id: selectionId, label: "計画担当" }] }] };
const html = mobilePlanningPage("synthetic-nonce");
const script = new Script(html.match(/<script[^>]*>([\s\S]*?)<\/script>/)![1]!);
class Element {
  value = ""; textContent = ""; disabled = false; hidden = false;
  dataset: Record<string, string> = {};
  children: Element[] = [];
  onclick?: () => void | Promise<void>;
  onchange?: () => void;
  oninput?: () => void;
  onsubmit?: (event: { preventDefault(): void }) => Promise<void>;
  append(...values: Element[]) { this.children.push(...values); }
  replaceChildren() { this.children = []; }
  removeAttribute() {}
}
async function mount(stored = new Map<string, string>(), options: { removeFails?: boolean; sessionFails?: boolean; readFailsAfterWrite?: boolean; storageUnavailable?: boolean; dropAfterSave?: boolean; catalog?: typeof state } = {}) {
  const elements = new Map<string, Element>(), session = new Map<string, string>(), posts: string[] = [];
  let wrote = false;
  const node = (id: string) => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id)!; };
  script.runInNewContext({
    TextEncoder, AbortSignal, URL, crypto: { randomUUID: () => requestId }, setInterval() {},
    document: { hidden: false, addEventListener() {}, createElement: () => new Element(), getElementById: node },
    localStorage: {
      getItem(name: string) { if (options.storageUnavailable || options.readFailsAfterWrite && wrote) throw Error("storage unavailable"); return stored.get(name) ?? null; },
      setItem(name: string, value: string) { if (options.storageUnavailable) throw Error("storage unavailable"); stored.set(name, value); wrote = true; },
      removeItem(name: string) { if (options.removeFails) throw Error("storage unavailable"); stored.delete(name); },
    },
    sessionStorage: {
      getItem: (name: string) => session.get(name) ?? null,
      setItem(name: string, value: string) { if (options.sessionFails) throw Error(); session.set(name, value); },
      removeItem: (name: string) => { session.delete(name); },
    },
    async fetch(path: string, init?: { body: string }) {
      if (init?.body !== undefined) { posts.push(path); if (options.dropAfterSave) throw Error("response lost"); }
      return { ok: true, status: 200, json: async () => path === "/api/state" ? options.catalog ?? state : { requestId } };
    },
  });
  await new Promise<void>(resolve => setImmediate(resolve));
  function fill() { node("project").value = "demo"; node("project").onchange!(); node("choice").value = selectionId; node("instruction").value = text; node("instruction").oninput!(); }
  return { node, posts, session, fill, submit: () => node("request").onsubmit!({ preventDefault() {} }) };
}

test("mobile draft survives a fresh browser session only after an explicit save; restore never submits", async () => {
  const stored = new Map<string, string>(), first = await mount(stored);
  first.fill(); first.node("secret").value = "synthetic-owner-secret";
  assert.equal(stored.size, 0);
  await first.node("draft-save").onclick!();
  assert.equal(stored.size, 1); assert.doesNotMatch(stored.get(key)!, /secret|requestId|token/);
  const reopened = await mount(stored);
  assert.equal(reopened.node("instruction").value, "");
  await reopened.node("draft-restore").onclick!();
  assert.equal(reopened.node("instruction").value, text);
  assert.equal(reopened.node("project").value, "demo"); assert.equal(reopened.node("choice").value, selectionId);
  assert.deepEqual([...first.posts, ...reopened.posts], []);
  await reopened.node("draft-delete").onclick!();
  assert.equal(stored.size, 0); assert.equal(reopened.node("instruction").value, text);
});

test("stale project selections restore only the text and require a current selection", async () => {
  const stored = new Map<string, string>([[key, JSON.stringify({ version: 1, projectId: "removed", selectionId, text })]]);
  const page = await mount(stored);
  await page.node("draft-restore").onclick!();
  assert.equal(page.node("instruction").value, text); assert.equal(page.node("choice").value, "");
  assert.equal(page.node("submit").disabled, true); assert.deepEqual(page.posts, []);
});

test("sending removes only the matching draft before POST, including when its response is lost", async () => {
  const stored = new Map<string, string>(), page = await mount(stored, { dropAfterSave: true });
  page.fill(); await page.node("draft-save").onclick!(); await page.submit();
  assert.equal(stored.size, 0); assert.deepEqual(page.posts, ["/api/requests"]);
  assert.equal(page.session.get(receiptKey), requestId);
  assert.equal(page.node("draft-save").disabled, true); assert.equal(page.node("draft-restore").disabled, true);
  const reopened = await mount(stored);
  assert.equal(reopened.node("instruction").value, ""); assert.deepEqual(reopened.posts, []);
});

test("storage failures preserve input and prevent a POST when the matching saved draft cannot be removed", async () => {
  for (const options of [{ removeFails: true }, { sessionFails: true }, { readFailsAfterWrite: true }]) {
    const stored = new Map<string, string>(), page = await mount(stored, options);
    page.fill(); await page.node("draft-save").onclick!(); await page.submit();
    assert.equal(JSON.parse(stored.get(key)!).text, text);
    assert.equal(page.node("instruction").value, text); assert.deepEqual(page.posts, []);
  }
});

test("unavailable local storage does not block ordinary requests when no draft was saved", async () => {
  const page = await mount(new Map(), { storageUnavailable: true }); page.fill(); await page.submit();
  assert.deepEqual(page.posts, ["/api/requests"]);
});

test("sending different input preserves the saved unsent draft", async () => {
  const stored = new Map<string, string>(), page = await mount(stored); page.fill(); await page.node("draft-save").onclick!();
  page.node("instruction").value = "別の合成依頼"; await page.submit();
  assert.equal(JSON.parse(stored.get(key)!).text, text); assert.deepEqual(page.posts, ["/api/requests"]);
});

test("malformed and oversized drafts cannot replace the current input or trigger a request", async () => {
  for (const saved of ["{", JSON.stringify({ version: 1, projectId: "demo", selectionId, text: "あ".repeat(4001) }), JSON.stringify({ version: 2, projectId: "demo", selectionId, text })]) {
    const page = await mount(new Map([[key, saved]])); page.fill(); await page.node("draft-restore").onclick!();
    assert.equal(page.node("instruction").value, text); assert.deepEqual(page.posts, []);
  }
});

test("valid 12,000-byte text survives JSON escaping without becoming an unreadable saved draft", async () => {
  const stored = new Map<string, string>(), page = await mount(stored), expanded = "\t".repeat(11999) + "x";
  page.fill(); page.node("instruction").value = expanded; await page.node("draft-save").onclick!();
  assert.ok(stored.get(key)!.length > 20000);
  const reopened = await mount(stored); await reopened.node("draft-restore").onclick!();
  assert.equal(reopened.node("instruction").value, expanded); assert.deepEqual(reopened.posts, []);
});
