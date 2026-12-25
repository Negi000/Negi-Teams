import assert from "node:assert/strict";
import { Script, createContext, runInContext } from "node:vm";
import test from "node:test";
import { storagePageHtml } from "../src/server/orchestration/storagePage.ts";

class FakeElement {
  textContent = "";
  hidden = false;
  disabled = false;
  checked = false;
  value = "";
  dataset: Record<string, string> = {};
  children: FakeElement[] = [];
  listeners = new Map<string, (...args: unknown[]) => unknown>();

  replaceChildren(...children: FakeElement[]) { this.children = children; }
  append(...children: FakeElement[]) { this.children.push(...children); }
  addEventListener(name: string, listener: (...args: unknown[]) => unknown) { this.listeners.set(name, listener); }
  async fire(name: string) { return this.listeners.get(name)?.({ target: this }); }
  setAttribute() {}
  focus() {}
  scrollIntoView() {}
}

function memoryStorage(seed: Array<[string, string]> = []) {
  const values = new Map(seed);
  return {
    get length() { return values.size; },
    key(index: number) { return [...values.keys()][index] ?? null; },
    getItem(key: string) { return values.get(key) ?? null; },
    setItem(key: string, value: string) { values.set(key, String(value)); },
    removeItem(key: string) { values.delete(key); },
  };
}

function pageScript() {
  const scripts = [...storagePageHtml().matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1);
  return scripts.at(-1)![1].replace(/\nselect\(selected\);void refresh\(\);\s*$/, "\n");
}

function response(value: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => value };
}

const registrationSha256 = "b".repeat(64);
const oldDecision = {
  operation: "scheduler-repair",
  decisionId: "00000000-0000-4000-8000-000000000001",
  proofSha256: "1".repeat(64),
  registrationSha256,
};
const oldSummary = {
  schema: "negi-scheduler-prefix-inspection/1",
  previewSha256: "1".repeat(64),
  head: { seq: 7, sha256: "2".repeat(64) },
  expectedBytes: 100,
  observedBytes: 100,
  missingBytes: 0,
  status: "saved",
  modelTurnStarted: false,
  checksRerun: false,
};

function fixture() {
  const oldRecord = { decision: oldDecision, summary: oldSummary };
  const oldKey = `negi-storage-decision/1/${registrationSha256}/${oldDecision.decisionId}`;
  const localStorage = memoryStorage([[oldKey, JSON.stringify(oldRecord)]]);
  const elements = new Map<string, FakeElement>();
  const document = {
    getElementById(id: string) {
      let element = elements.get(id);
      if (!element) { element = new FakeElement(); elements.set(id, element); }
      return element;
    },
    createElement() { return new FakeElement(); },
    querySelectorAll() { return []; },
  };
  const context = createContext({
    document,
    window: { addEventListener() {} },
    localStorage,
    sessionStorage: memoryStorage(),
    location: { href: "" },
    matchMedia: () => ({ matches: false }),
    clearTimeout() {},
    setTimeout() { return 0; },
    console,
  });
  runInContext(pageScript(), context);
  return { context, elements, localStorage, oldKey, oldRecord };
}

function state() {
  return {
    available: true,
    maintenance: true,
    executionHeld: true,
    canApply: true,
    registrationSha256,
    registration: { root: "private-root" },
    bootstrap: { state: "existing" },
    storageMode: "legacy",
    indexedSetupAvailable: false,
    registrationReady: false,
    startupError: null,
    stage: { state: "clean", artifactCount: 0, masterId: "master" },
    runtime: { state: "clean", artifactCount: 0 },
  };
}

function repairPreview(decisionId: string, status: "repairable" | "saved" = "repairable") {
  const previewSha256 = decisionId.replaceAll("-", "").padEnd(64, "3").slice(0, 64);
  return {
    decision: {
      operation: "scheduler-repair",
      decisionId,
      proofSha256: previewSha256,
      registrationSha256,
    },
    summary: {
      schema: "negi-scheduler-prefix-inspection/1",
      previewSha256,
      head: { seq: 8, sha256: "4".repeat(64) },
      expectedBytes: 120,
      observedBytes: status === "saved" ? 120 : 80,
      missingBytes: status === "saved" ? 0 : 40,
      status,
      modelTurnStarted: false,
      checksRerun: false,
    },
  };
}

test("scheduler recovery requires confirmation, keeps old records, and needs an explicit fresh preview after ACK loss", async () => {
  const { context, elements, localStorage, oldKey, oldRecord } = fixture();
  const previews = [
    repairPreview("00000000-0000-4000-8000-000000000002"),
    repairPreview("00000000-0000-4000-8000-000000000003", "saved"),
  ];
  const requests: Array<{ path: string; body?: Record<string, unknown> }> = [];
  Object.assign(context, {
    fetch: async (path: string, options?: { body?: string }) => {
      requests.push({ path, body: options?.body ? JSON.parse(options.body) : undefined });
      if (path === "/api/storage") return response(state());
      if (path === "/api/storage/preview") return response(previews.shift());
      if (path === "/api/storage/apply") return response({ error: "ACK lost" }, 409);
      throw Error(`unexpected request: ${path}`);
    },
  });

  await elements.get("refresh")!.fire("click");
  assert.equal(elements.get("scheduler-refresh-preview")!.hidden, false);
  assert.equal(elements.get("decision-id")!.textContent, oldRecord.decision.decisionId);
  assert.match(elements.get("summary")!.textContent, /前回の確認では実行記録は保存済み/);
  assert.equal(elements.get("apply")!.disabled, true, "a retained scheduler decision needs a fresh preview");
  assert.match(elements.get("confirmation-help")!.textContent, /明示的な再確認/);

  await elements.get("scheduler-refresh-preview")!.fire("click");
  const freshKey = `negi-storage-decision/1/${registrationSha256}/00000000-0000-4000-8000-000000000002`;
  assert.equal(elements.get("decision-id")!.textContent, "00000000-0000-4000-8000-000000000002");
  assert.equal(elements.get("confirm")!.checked, false);
  assert.equal(elements.get("apply")!.disabled, true);
  assert.equal(elements.get("apply")!.textContent, "実行記録の保存を復旧");
  assert.match(elements.get("summary")!.textContent, /保存途中/);
  assert.equal(elements.get("scheduler-diagnostics")!.hidden, false);
  assert.equal(localStorage.getItem(oldKey), JSON.stringify(oldRecord));
  assert.ok(localStorage.getItem(freshKey));

  elements.get("confirm")!.checked = true;
  await elements.get("confirm")!.fire("change");
  assert.equal(elements.get("apply")!.disabled, false);
  await elements.get("apply")!.fire("click");

  const applyRequests = requests.filter(request => request.path === "/api/storage/apply");
  assert.equal(applyRequests.length, 1, "ACK loss must not trigger an automatic POST retry");
  assert.deepEqual(applyRequests[0].body, { decision: repairPreview("00000000-0000-4000-8000-000000000002").decision, confirmed: true });
  assert.equal(elements.get("confirm")!.checked, false);
  assert.equal(elements.get("apply")!.disabled, true);
  assert.equal(elements.get("apply")!.textContent, "保存の状態を再確認してから保存");
  assert.equal(localStorage.getItem(oldKey), JSON.stringify(oldRecord), "the old decision stays immutable");
  assert.ok(localStorage.getItem(freshKey), "the failed preview stays retained for inspection");

  await elements.get("scheduler-refresh-preview")!.fire("click");
  assert.equal(elements.get("decision-id")!.textContent, "00000000-0000-4000-8000-000000000003");
  assert.match(elements.get("summary")!.textContent, /保存済み/);
  assert.equal(elements.get("apply")!.textContent, "保存済み（確認のみ）");
  assert.equal(elements.get("confirm")!.checked, false);
  assert.equal(elements.get("confirm")!.disabled, true, "saved preview is read-only");
  assert.equal(elements.get("apply")!.disabled, true);
  elements.get("confirm")!.checked = true;
  await elements.get("confirm")!.fire("change");
  await elements.get("apply")!.fire("click");
  assert.equal(requests.filter(request => request.path === "/api/storage/apply").length, 1);
});

test("contract mismatch shows a read-only recovery explanation and clears it on fresh status", async () => {
  const { context, elements } = fixture();
  let current = { ...state(), maintenance:false, canApply:false, storageMode:"indexed", indexedSetupAvailable:true,
    registrationReady:true, startupError:"起動を保留しています。", startupHoldReason:"task-contract-authority-changed" as string | null };
  const methods:string[]=[];
  Object.assign(context,{ fetch:async (path:string,options?:{method?:string})=>{
    assert.equal(path,"/api/storage");methods.push(options?.method??"GET");return response(current);
  }});
  await elements.get("refresh")!.fire("click");
  assert.match(elements.get("startup-next-title")!.textContent,/作業契約の照合/);
  assert.match(elements.get("startup-next-copy")!.textContent,/Vault情報またはコンパイラー/);
  assert.equal(elements.get("startup-contract-help")!.hidden,false);
  assert.equal(elements.get("startup-admin")!.hidden,true);
  assert.equal(elements.get("startup-work")!.hidden,true);
  assert.equal(elements.get("apply")!.disabled,true);
  current={...current,startupHoldReason:"unknown"};
  await elements.get("refresh")!.fire("click");
  assert.equal(elements.get("startup-contract-help")!.hidden,true);
  assert.match(elements.get("startup-next-title")!.textContent,/起動条件/);
  current={...current,startupHoldReason:"settings-legacy",startupError:"第1版の担当モデル設定を確認してください。"};
  await elements.get("refresh")!.fire("click");
  assert.equal(elements.get("startup-next-copy")!.textContent,current.startupError);
  assert.equal(elements.get("startup-work")!.hidden,true);
  current={...current,startupHoldReason:null,executionHeld:false,startupError:""};
  await elements.get("refresh")!.fire("click");
  assert.equal(elements.get("startup-contract-help")!.hidden,true);
  assert.equal(elements.get("startup-work")!.hidden,false);
  assert.deepEqual(methods,["GET","GET","GET","GET"]);
});
