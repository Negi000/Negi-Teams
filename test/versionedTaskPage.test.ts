import assert from "node:assert/strict";
import { Script, createContext, runInContext } from "node:vm";
import test from "node:test";
import { taskPageHtml } from "../src/server/orchestration/taskPage.ts";

class FakeElement {
  textContent = "";
  hidden = false;
  disabled = false;
  open = false;
  href = "";
  className = "";
  checked = false;
  value = "";
  readOnly = false;
  children: FakeElement[] = [];
  dataset: Record<string, string> = {};

  constructor(public readonly tagName: string) {}

  replaceChildren(...children: FakeElement[]) { this.children = children; }
  append(...children: FakeElement[]) { this.children.push(...children); }
  querySelectorAll() { return []; }
  setAttribute() {}
  removeAttribute(name: string) { if (name === "href") this.href = ""; }
  focus() {}
}

function pageScript() {
  const scripts = [...taskPageHtml().matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  assert.ok(scripts.length >= 1);
  return scripts.at(-1)!.replace(/\nvoid loadCapacity\(\);void loadRuns\(\);\s*$/, "\n");
}

function fixture() {
  const elements = new Map<string, FakeElement>();
  const listeners = new Map<string, () => unknown>();
  const document = {
    getElementById(id: string) {
      let element = elements.get(id);
      if (!element) { element = new FakeElement("div"); elements.set(id, element); }
      return element;
    },
    createElement(tagName: string) { return new FakeElement(tagName); },
    querySelectorAll() { return []; },
  };
  const context = createContext({
    document,
    window: { addEventListener(name: string, listener: () => unknown) { listeners.set(name, listener); } },
    clearTimeout() {},
    setTimeout() { return 0; },
    encodeURIComponent,
    URL,
    URLSearchParams,
    console,
  });
  const script = pageScript();
  assert.doesNotThrow(() => new Script(script));
  runInContext(script, context);
  return { context, elements, listeners };
}

const v2 = {
  executionSchema: "negi-task-execution/2",
  id: "run-v2",
  title: "V2 task",
  objective: "Implement the task",
  project: "project",
  taskId: "task",
  version: 2,
  baseSha: "sha",
  checkout: "checkout",
  taskMode: "change",
  status: "ready_for_review",
  reviewId: null,
  acceptedBy: null,
  live: false,
  completionPending: false,
  stopRequested: false,
  canStart: false,
  canStop: false,
  canInspectPreflight: false,
  canInspectReconciliation: false,
  resultRevisionCount: 2,
  preflightClosed: false,
  preflightCloseHeld: false,
  roleProfiles: {
    coordinator: { model: "coord-model", effort: "high", profileId: "coord-profile", profileVersion: 4 },
    implementer: { model: "impl-model", effort: null, profileId: "impl-profile", profileVersion: 9 },
  },
  attempts: [{ role: "implementer", model: "impl-model", state: "completed", usage: {} }],
  approvals: [],
  allowedPaths: [],
  outOfScope: [],
  invariants: [],
  acceptance: [],
  verification: [],
};

test("partial correction route appears only for unaccepted current correction feedback", () => {
  const { context, elements } = fixture();
  for (const status of ["ready_for_review", "quality_issue", "artifact_changed", "review_revoked", "accepted"]) {
    (context as Record<string, unknown>).view = { ...v2, status, canCorrectModel: true, reviewId: "review-fixture" };
    runInContext("busy=false; render(view)", context);
    assert.equal(elements.get("correction-link")!.hidden, status !== "quality_issue");
  }
  (context as Record<string, unknown>).view = { ...v2, status: "quality_issue", canCorrectModel: true, reviewId: "review-fixture", acceptedBy: "user:fixture" };
  runInContext("render(view)", context);
  assert.equal(elements.get("correction-link")!.hidden, true);
});

test("generated Task page renders V2 profiles and review/reconciliation gates", () => {
  const { context, elements } = fixture();
  (context as Record<string, unknown>).v2 = v2;
  runInContext("busy=true; render(v2)", context);

  assert.equal(runInContext("roleLabel('coordinator')", context), "統括");
  assert.equal(runInContext("roleLabel('implementer')", context), "実装担当");
  assert.match(elements.get("details")!.children.map(child => child.textContent).join(" "), /coord-profile v4 \/ coord-model \/ high/);
  assert.match(elements.get("details")!.children.map(child => child.textContent).join(" "), /impl-profile v9 \/ impl-model \/ 未指定/);
  assert.equal(elements.get("attempts")!.children[0].children[0].children[0].textContent, "実装担当 · impl-model");
  assert.match(elements.get("status")!.textContent, /機械検証済み/);
  assert.equal(elements.get("state-chip")!.textContent, "機械検証済み");
  assert.equal(elements.get("title")!.textContent, "V2 task・修正版 2");
  assert.equal(elements.get("review-link")!.hidden, true);
  assert.equal(elements.get("reconciliation-section")!.hidden, true);
  assert.doesNotMatch(elements.get("status")!.textContent, /Astra|Sol/);
});

test("Task settings distinguish requested, reported, missing and unauthenticated observations", () => {
  const { context, elements } = fixture();
  const requested = { providerId: "openai", model: "future-worker", effort: "future-strength" };
  Object.assign(context, { view: { ...v2, implementerSettings: { requested, observed: { ...requested, effort: null }, status: "observed" } } });
  runInContext("render(view)", context);
  assert.equal(elements.get("task-model-settings")!.hidden, false);
  assert.deepEqual(elements.get("task-model-settings-facts")!.children.map(child => child.textContent),
    ["要求した設定", "openai / future-worker / future-strength", "最後に観測した設定", "openai / future-worker / 未観測"]);
  for (const status of ["not_observed", "unavailable"]) {
    Object.assign(context, { view: { ...v2, implementerSettings: { requested, observed: requested, status } } });
    runInContext("render(view)", context);
    assert.equal(elements.get("task-model-settings-facts")!.children[3].textContent, "未確認");
    assert.match(elements.get("task-model-settings-note")!.textContent, status === "not_observed" ? /まだ観測/ : /確認できません/);
  }
  Object.assign(context, { view: v2 }); runInContext("render(view)", context);
  assert.equal(elements.get("task-model-settings-facts")!.children[3].textContent, "未確認");
  runInContext("renderModelSettings({executionSchema:'legacy'})", context);
  assert.equal(elements.get("task-model-settings")!.hidden, true);
});

test("V2 failed verification warns only after the live runner has saved the result", () => {
  const { context, elements } = fixture();
  Object.assign(context, { view: { ...v2, live: true, completionPending: true, status: "blocked",
    verificationOutcome: "failed", executionPhase: null, canStart: false, canStop: false } });
  runInContext("busy=false; render(view)", context);
  assert.equal(elements.get("status")!.textContent, "結果を保存しています");
  assert.equal(elements.get("state-chip")!.textContent, "結果を保存しています");
  for (const id of ["start", "stop", "review-link"]) assert.equal(elements.get(id)!.hidden, true);
  runInContext("render({...view, live:false, completionPending:false})", context);
  assert.equal(elements.get("status")!.textContent, "保留");
  assert.equal(elements.get("state-chip")!.textContent, "確認が必要");
});

test("V2 pending publication stays observable and prevents mutations until a fresh terminal read", async () => {
  const { context, elements } = fixture();
  let requests = 0;
  Object.assign(context, { view: { ...v2, completionPending: true, status: "needs_reconciliation", live: false,
    error: "Temporary authenticated replay failure", reviewId: "review", canStart: true, canStop: true,
    canManageRevisionCandidates: true, canInspectReconciliation: true },
    fetch: async () => { requests++; return { ok: true, status: 200, json: async () => (context as Record<string, unknown>).view }; },
  });
  elements.get("runs")!.value = v2.id;
  runInContext("originKey=JSON.stringify([view.id,view.requestedBy]); render(view)", context);
  assert.equal(elements.get("status")!.textContent, "結果を保存しています");
  assert.equal(elements.get("state-chip")!.textContent, "結果を保存しています");
  assert.doesNotMatch(elements.get("state-chip")!.className, /success|warning/);
  assert.match(elements.get("limits")!.textContent, /保存が終わると/);
  assert.equal(elements.get("task-diagnostic-text")!.textContent, "Temporary authenticated replay failure");
  for (const id of ["start", "stop", "review-link", "application-link", "reconciliation-section", "revision-candidates-section"])
    assert.equal(elements.get(id)!.hidden, true, id);
  for (const id of ["start", "stop", "recover-owner", "abandon-revision-candidate", "complete-revision-publication"])
    assert.equal(elements.get(id)!.disabled, true, id);
  // Late reads from another surface must not reopen actions while this Task is saving.
  runInContext("ownerRecoveryRun=view.id; ownerRecoveryEnabled=true; ownerRecoveryNeedsRead=false; ownerRecoveryPreview={status:'recoverable',runId:view.id,configSha256:view.configSha256}; renderOwnerRecovery(); renderRevisionCandidateState(); revisionPublicationRun=view.id; renderRevisionPublicationState()", context);
  assert.equal(elements.get("owner-recovery-surface")!.hidden, true);
  assert.equal(elements.get("recover-owner")!.disabled, true);
  assert.equal(elements.get("revision-candidates-section")!.hidden, true);
  assert.equal(elements.get("revision-publication-recovery")!.hidden, true);
  await assert.rejects(runInContext("api('/api/tasks/'+encodeURIComponent(view.id)+'/stop',{method:'POST'})", context), /保存が終わるまで/);
  assert.equal(requests, 0);
  await runInContext("load()", context);
  assert.equal(requests, 1); assert.equal(elements.get("status")!.textContent, "結果を保存しています");
  runInContext("view={...view,completionPending:false,status:'ready_for_review',error:null,canStart:false,canStop:false}", context);
  await runInContext("load()", context);
  assert.equal(requests, 2);
  assert.equal(elements.get("state-chip")!.textContent, "レビュー待ち");
  assert.equal(elements.get("review-link")!.hidden, false);
  assert.equal(elements.get("task-diagnostic")!.hidden, true);
});

test("application destination link is available only for a settled accepted V2 Task", () => {
  const { context, elements } = fixture();
  Object.assign(context, { view: { ...v2, status: "accepted", acceptedBy: "user:http-review:fixture", reviewId: "review" } });
  runInContext("busy=false;originKey=JSON.stringify([view.id,view.requestedBy]);render(view)", context);
  assert.equal(elements.get("application-link")!.hidden, false);
  assert.equal(elements.get("application-link")!.href, "/task-application?run=" + v2.id);
  runInContext("render({...view,completionPending:true})", context); assert.equal(elements.get("application-link")!.hidden, true);
  runInContext("render({...view,status:'artifact_changed'})", context); assert.equal(elements.get("application-link")!.hidden, true);
  runInContext("render({...view,live:true})", context); assert.equal(elements.get("application-link")!.hidden, true);
});

test("V2 queued work does not show the legacy restart warning", () => {
  const { context } = fixture();
  (context as Record<string, unknown>).legacy = { status: "queued", live: false };
  (context as Record<string, unknown>).queuedV2 = { ...v2, status: "queued", live: false };
  assert.match(String(runInContext("taskExplanation(legacy)", context)), /サーバが再起動/);
  assert.doesNotMatch(String(runInContext("taskExplanation(queuedV2)", context)), /サーバが再起動/);
});

test("Task attention takes precedence over historical acceptance while preserving its explanation", () => {
  for (const status of ["quality_issue", "artifact_changed"]) {
    const { context, elements } = fixture();
    (context as Record<string, unknown>).held = { ...v2, status, acceptedBy: "user:http-review:fixture", reviewId: "review" };
    runInContext("busy=true; render(held)", context);
    assert.equal(elements.get("state-chip")!.textContent, "確認が必要");
    assert.match(elements.get("state-chip")!.className, /warning/);
    assert.match(elements.get("limits")!.textContent, /過去の固定版の受入は記録/);
  }
});

test("candidate UI requires explicit confirmation and retains the same decision after a lost acknowledgement", async () => {
  const { context, elements } = fixture(), requests: { path: string; input: Record<string, unknown> }[] = [];
  Object.assign(context, { view: { ...v2, configSha256: "c".repeat(64), canManageRevisionCandidates: true },
    candidate: { requestId: "00000000-0000-4000-8000-000000000001", revision: 1, checkAttempt: 2,
      status: "validated", canAbandon: true, reason: null, note: "Verified" },
    fetch: async (path: string, options?: { body?: string }) => {
      if (path.includes("abandon-revision-candidate")) {
        requests.push({ path, input: JSON.parse(options!.body!) }); throw Error("ACK lost");
      }
      return { ok: true, status: 200, json: async () => ({ requested: null, created: null }) };
    } });
  runInContext("busy=true; render(view); busy=false; showRevisionCandidate(candidate)", context);
  assert.equal(elements.get("revision-candidates-section")!.hidden, false);
  assert.equal(elements.get("abandon-revision-candidate")!.disabled, true);
  elements.get("revision-candidate-reason")!.value = " Another approach ";
  runInContext("renderRevisionCandidateState()", context);
  assert.equal(elements.get("abandon-revision-candidate")!.disabled, true);
  elements.get("revision-candidate-confirm")!.checked = true;
  runInContext("renderRevisionCandidateState()", context);
  await runInContext("abandonRevisionCandidate()", context);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].input, { configSha256: "c".repeat(64), candidateId: "00000000-0000-4000-8000-000000000001", reason: "Another approach" });
  assert.equal(elements.get("revision-candidate-confirm")!.checked, false);
  assert.equal(elements.get("abandon-revision-candidate")!.disabled, true);
  assert.match(elements.get("revision-candidates-error")!.textContent, /保存済み/);
  runInContext("showRevisionCandidate(candidate)", context);
  assert.equal(elements.get("revision-candidate-reason")!.value, "Another approach");
  await runInContext("abandonRevisionCandidate()", context);
  assert.equal(requests.length, 1, "lost ACK must not trigger an automatic retry");
  runInContext("render({...view,canManageRevisionCandidates:false})", context);
  assert.equal(elements.get("revision-candidates-section")!.hidden, true);
});

test("candidate list discards a late response after changing the selected Task", async () => {
  const { context, elements } = fixture(); let resolve!: (value: unknown) => void;
  const pending = new Promise(value => { resolve = value; });
  Object.assign(context, { view: { ...v2, configSha256: "c".repeat(64), canManageRevisionCandidates: true },
    fetch: async () => ({ ok: true, status: 200, json: () => pending }) });
  runInContext("busy=true;render(view);busy=false", context);
  const loading = runInContext("loadRevisionCandidates()", context);
  runInContext("resetRevisionCandidates();current={...view,id:'other-run'}", context);
  resolve({ runId: v2.id, configSha256: "c".repeat(64), catalogSha256: "d".repeat(64), nextOffset: null,
    items: [{ requestId: "stale", revision: 1, checkAttempt: 1, canAbandon: true }] });
  await loading;
  assert.equal(elements.get("revision-candidates-list")!.children.length, 0);
  assert.equal(runInContext("selectedCandidate", context), null);
});

function repairablePublicationEntry(status: "repairable" | "published" = "repairable") {
  return {
    adoptionRequestId: "00000000-0000-4000-8000-000000000011",
    revision: 3,
    status,
    note: status === "published" ? "保存結果を再確認できます" : "保存済みの進捗があります",
    inspection: {
      schema: "negi-task-revision-publication-repair-inspection/1",
      runId: "run-v2",
      configSha256: "c".repeat(64),
      bindingHash: "b".repeat(64),
      adoptionRequestId: "00000000-0000-4000-8000-000000000011",
      revision: 3,
      status,
      previewSha256: "p".repeat(64),
      targets: [
        { kind: "task", observedBytes: 8, completeBytes: 4, partialBytes: 4, bytesToAppend: 4, finalSha256: "f".repeat(64) },
        { kind: "review", observedBytes: 6, completeBytes: 2, partialBytes: 4, bytesToAppend: 4, finalSha256: "e".repeat(64) },
      ],
      modelTurnStarted: false,
      checksRerun: false,
    },
  };
}

function repairPublicationPage(entries: unknown[]) {
  return {
    schema: "negi-task-revision-publication-repairs/1",
    runId: "run-v2",
    configSha256: "c".repeat(64),
    enabled: true,
    offset: 0,
    nextOffset: null,
    catalogSha256: "d".repeat(64),
    entries,
  };
}

test("a new Task starts with neutral uninspected publication state and retains its start action", async () => {
  const { context, elements } = fixture();
  let requests = 0;
  Object.assign(context, {
    view: { ...v2, status: "not_started", live: false, canStart: true, resultRevisionCount: 0 },
    fetch: async () => { requests++; return { ok: true, status: 200, json: async () => repairPublicationPage([]) }; },
  });
  runInContext("originKey=JSON.stringify([view.id,view.requestedBy]); render(view); resetRevisionPublicationForSelection(view.id)", context);
  assert.equal(requests, 0, "Selecting the Task must not perform a recovery operation");
  assert.equal(elements.get("revision-publication-state")!.textContent, "未確認");
  assert.equal(elements.get("revision-publication-status")!.textContent, "保存状態は未確認です。必要な場合に確認できます。");
  assert.equal(elements.get("start")!.hidden, false);
  assert.equal(elements.get("start")!.disabled, false);
  assert.equal(elements.get("complete-revision-publication")!.disabled, true);
  await runInContext("loadRevisionPublicationRepairs()", context);
  assert.equal(requests, 1);
  assert.equal(elements.get("revision-publication-state")!.textContent, "確認済み・該当なし");
  assert.equal(elements.get("revision-publication-status")!.textContent, "復旧が必要な保存はありません。");
  assert.equal(elements.get("start")!.disabled, false);
});

test("failed publication inspection requires a recheck, and changing Tasks clears stale warnings", async () => {
  const { context, elements } = fixture();
  Object.assign(context, { fetch: async () => ({ ok: false, status: 503, json: async () => ({ error: "inspection unavailable" }) }) });
  runInContext("resetRevisionPublication('run-v2')", context);
  await runInContext("loadRevisionPublicationRepairs()", context);
  assert.equal(elements.get("revision-publication-state")!.textContent, "再確認が必要");
  assert.equal(elements.get("revision-publication-status")!.textContent, "保存の状態を読み直してください。");
  assert.match(elements.get("revision-publication-error")!.textContent, /inspection unavailable/);
  assert.equal(elements.get("complete-revision-publication")!.disabled, true);
  runInContext("resetRevisionPublicationForSelection('run-other')", context);
  assert.equal(elements.get("revision-publication-state")!.textContent, "未確認");
  assert.equal(elements.get("revision-publication-status")!.textContent, "保存状態は未確認です。必要な場合に確認できます。");
  assert.equal(elements.get("revision-publication-error")!.textContent, "");
  assert.equal(elements.get("complete-revision-publication")!.disabled, true);
});

test("publication recovery stays available when the selected Task snapshot fails", async () => {
  const { context, elements } = fixture();
  const page = repairPublicationPage([repairablePublicationEntry()]);
  Object.assign(context, {
    location: { search: "" },
    fetch: async (path: string) => {
      if (path === "/api/tasks") return { ok: true, status: 200, json: async () => [{ id: "run-v2", title: "V2 task" }] };
      if (path.endsWith("/run-v2")) return { ok: false, status: 500, json: async () => ({ error: "partial journal" }) };
      if (path.includes("revision-publication-repairs")) return { ok: true, status: 200, json: async () => page };
      throw Error(`unexpected request: ${path}`);
    },
  });
  await runInContext("loadRuns()", context);
  assert.equal(elements.get("task-detail")!.hidden, true);
  assert.equal(elements.get("revision-publication-recovery")!.hidden, false);
  assert.equal(elements.get("inspect-revision-publications")!.disabled, false);
  await runInContext("loadRevisionPublicationRepairs()", context);
  assert.equal(elements.get("revision-publication-list")!.children.length, 1);
  assert.match(elements.get("revision-publication-status")!.textContent, /1件/);
});

test("publication recovery ignores a late inspection response from the previous run", async () => {
  const { context, elements } = fixture();
  let resolve!: (value: unknown) => void;
  const pending = new Promise(value => { resolve = value; });
  Object.assign(context, {
    fetch: async () => ({ ok: true, status: 200, json: () => pending }),
  });
  runInContext("resetRevisionPublication('run-v2')", context);
  const loading = runInContext("loadRevisionPublicationRepairs()", context);
  runInContext("resetRevisionPublication('run-other')", context);
  resolve(repairPublicationPage([repairablePublicationEntry()]));
  await loading;
  assert.equal(elements.get("revision-publication-list")!.children.length, 0);
  assert.equal(runInContext("revisionPublicationRun", context), "run-other");
});

test("publication recovery gates confirmation and sends one exact POST after an ACK loss", async () => {
  const { context, elements } = fixture();
  const requests: { path: string; input: Record<string, unknown> }[] = [];
  const entry = repairablePublicationEntry();
  Object.assign(context, {
    fetch: async (path: string, options?: { body?: string }) => {
      if (path.includes("revision-publication-repairs")) return { ok: true, status: 200, json: async () => repairPublicationPage([entry]) };
      if (path.includes("repair-revision-publication")) {
        requests.push({ path, input: JSON.parse(options!.body!) });
        throw Error("ACK lost");
      }
      throw Error(`unexpected request: ${path}`);
    },
  });
  runInContext("resetRevisionPublication('run-v2')", context);
  await runInContext("loadRevisionPublicationRepairs()", context);
  runInContext("selectRevisionPublication(revisionPublicationEntries[0])", context);
  assert.equal(elements.get("revision-publication-confirm")!.disabled, false);
  assert.equal(elements.get("complete-revision-publication")!.disabled, true);
  elements.get("revision-publication-confirm")!.checked = true;
  runInContext("renderRevisionPublicationState()", context);
  assert.equal(elements.get("complete-revision-publication")!.disabled, false);
  await runInContext("completeRevisionPublication()", context);
  assert.equal(requests.length, 1, "ACK loss must not trigger an automatic POST retry");
  assert.deepEqual(Object.keys(requests[0].input).sort(), ["adoptionRequestId", "configSha256", "previewSha256"]);
  assert.deepEqual(requests[0].input, {
    configSha256: "c".repeat(64),
    adoptionRequestId: entry.adoptionRequestId,
    previewSha256: "p".repeat(64),
  });
  assert.equal(elements.get("revision-publication-detail")!.hidden, true);
  assert.equal(elements.get("revision-publication-confirm")!.checked, false);
  assert.match(elements.get("revision-publication-status")!.textContent, /読み直して/);
});

test("published publication previews still require an explicit acknowledgement", async () => {
  const { context, elements } = fixture();
  const entry = repairablePublicationEntry("published");
  Object.assign(context, {
    fetch: async (path: string) => {
      if (path.includes("revision-publication-repairs")) return { ok: true, status: 200, json: async () => repairPublicationPage([entry]) };
      throw Error(`unexpected request: ${path}`);
    },
  });
  runInContext("resetRevisionPublication('run-v2')", context);
  await runInContext("loadRevisionPublicationRepairs()", context);
  runInContext("selectRevisionPublication(revisionPublicationEntries[0])", context);
  assert.equal(elements.get("revision-publication-detail-title")!.textContent, "保存結果を再確認");
  assert.equal(elements.get("complete-revision-publication")!.textContent, "反映を確認");
  assert.equal(elements.get("complete-revision-publication")!.disabled, true);
});

test("publication history keeps a superseded preparation without offering recovery", async () => {
  const { context, elements } = fixture();
  const old = { ...repairablePublicationEntry(), status: "superseded", inspection: null,
    note: "別の候補が採用済みです。この準備記録を保持し、復旧対象から外しています。" };
  Object.assign(context, { fetch: async () => ({ ok: true, status: 200,
    json: async () => repairPublicationPage([old]) }) });
  runInContext("resetRevisionPublication('run-v2')", context);
  await runInContext("loadRevisionPublicationRepairs()", context);
  const row = elements.get("revision-publication-list")!.children[0];
  assert.equal(elements.get("revision-publication-error")!.textContent, "");
  assert.match(elements.get("revision-publication-status")!.textContent, /1件/);
  assert.equal(row.children[1].textContent, "別の候補を採用済み");
  assert.equal(row.children[2].disabled, true);
  runInContext("selectRevisionPublication(revisionPublicationEntries[0])", context);
  assert.equal(elements.get("revision-publication-detail")!.hidden, true);
  assert.equal(elements.get("complete-revision-publication")!.disabled, true);
});

const ownerPreview = (status = "recoverable") => ({ schema: "negi-task-owner-recovery-preview/1", runId: "run-v2",
  configSha256: "c".repeat(64), enabled: true, status, outcome: status === "held" ? null : "verified",
  sourceSha256: status === "recoverable" ? "a".repeat(64) : null, note: status === "held" ? "終了を確認できません。" : "保存された終了結果を確認しました。" });

test("owner recovery requires fresh confirmation and holds a changed inspection", async () => {
  const { context, elements } = fixture();
  let preview = ownerPreview();
  Object.assign(context, { fetch: async () => ({ ok: true, status: 200, json: async () => preview }) });
  runInContext("resetOwnerRecovery('run-v2')", context);
  await runInContext("loadOwnerRecovery(true)", context);
  assert.equal(elements.get("owner-recovery-detail")!.hidden, false);
  assert.equal(elements.get("recover-owner")!.disabled, true);
  elements.get("owner-recovery-confirm")!.checked = true;
  runInContext("renderOwnerRecovery()", context);
  assert.equal(elements.get("recover-owner")!.disabled, false);
  preview = ownerPreview("held");
  await runInContext("loadOwnerRecovery(true)", context);
  assert.equal(elements.get("owner-recovery-confirm")!.checked, false);
  assert.equal(elements.get("recover-owner")!.disabled, true);
  assert.equal(elements.get("owner-recovery-confirmation")!.hidden, true);
  assert.equal(elements.get("owner-recovery-detail-title")!.textContent, "終了を確認できません");
});

test("owner recovery ACK loss invalidates confirmation and fresh read never repeats POST", async () => {
  const { context, elements } = fixture();
  let recovered = false;
  const requests: Record<string, unknown>[] = [];
  Object.assign(context, { fetch: async (path: string, options?: { body?: string }) => {
    if (path.endsWith("/owner-recovery")) return { ok: true, status: 200, json: async () => ownerPreview(recovered ? "recovered" : "recoverable") };
    if (path.endsWith("/recover-owner")) { requests.push(JSON.parse(options!.body!)); recovered = true; throw Error("lost ACK"); }
    throw Error(`unexpected request: ${path}`);
  } });
  runInContext("resetOwnerRecovery('run-v2')", context);
  await runInContext("loadOwnerRecovery(true)", context);
  elements.get("owner-recovery-confirm")!.checked = true;
  runInContext("renderOwnerRecovery()", context);
  await runInContext("recoverOwner()", context);
  assert.deepEqual(requests, [{ configSha256: "c".repeat(64), sourceSha256: "a".repeat(64) }]);
  assert.equal(elements.get("owner-recovery-confirm")!.checked, false);
  assert.equal(elements.get("owner-recovery-detail")!.hidden, true);
  assert.equal(elements.get("recover-owner")!.disabled, true);
  assert.match(elements.get("owner-recovery-error")!.textContent, /保存結果を確認/);
  await runInContext("recoverOwner()", context);
  await runInContext("loadOwnerRecovery(true)", context);
  assert.equal(requests.length, 1);
  assert.equal(elements.get("owner-recovery-return")!.hidden, false);
  assert.equal(elements.get("owner-recovery-confirmation")!.hidden, true);
  assert.equal(elements.get("recover-owner")!.disabled, true);
});

test("owner recovery ignores a late previous-run read and rejects mismatched responses", async () => {
  const { context, elements } = fixture();
  let resolve!: (value: unknown) => void;
  const pending = new Promise(value => { resolve = value; });
  Object.assign(context, { fetch: async () => ({ ok: true, status: 200, json: () => pending }) });
  runInContext("resetOwnerRecovery('run-v2')", context);
  const loading = runInContext("loadOwnerRecovery(true)", context);
  runInContext("resetOwnerRecovery('run-other')", context);
  resolve(ownerPreview()); await loading;
  assert.equal(runInContext("ownerRecoveryRun", context), "run-other");
  assert.equal(runInContext("ownerRecoveryPreview", context), null);
  assert.equal(elements.get("owner-recovery-detail")!.hidden, true);
  Object.assign(context, { fetch: async () => ({ ok: true, status: 200, json: async () => ownerPreview() }) });
  await runInContext("loadOwnerRecovery(true)", context);
  assert.equal(elements.get("recover-owner")!.disabled, true);
  assert.match(elements.get("owner-recovery-error")!.textContent, /もう一度照合/);
});

test("owner recovery preserves browser history selection while the previous POST finishes", async () => {
  const { context, elements, listeners } = fixture();
  let resolve!: (value: unknown) => void;
  const pending = new Promise(value => { resolve = value; });
  let posts = 0;
  Object.assign(context, { location: { search: "?run=run-other" }, fetch: async (path: string) => {
    if (path.endsWith("/recover-owner")) { posts++; return { ok: true, status: 200, json: () => pending }; }
    if (path.endsWith("/run-other/owner-recovery")) return { ok: true, status: 200,
      json: async () => ({ ...ownerPreview("held"), runId: "run-other", configSha256: "d".repeat(64) }) };
    if (path.endsWith("/owner-recovery")) return { ok: true, status: 200, json: async () => ownerPreview() };
    if (path.endsWith("/run-other")) return { ok: true, status: 200, json: async () => ({ ...v2, id: "run-other", configSha256: "d".repeat(64) }) };
    if (path.startsWith("/api/conversations/")) return { ok: true, status: 200, json: async () => ({ created: null, requested: null }) };
    throw Error(`unexpected request: ${path}`);
  } });
  runInContext("runs=[{id:'run-v2',title:'First'},{id:'run-other',title:'Other'}];resetOwnerRecovery('run-v2')", context);
  await runInContext("loadOwnerRecovery(true)", context);
  elements.get("owner-recovery-confirm")!.checked = true; runInContext("renderOwnerRecovery()", context);
  const applying = runInContext("recoverOwner()", context);
  await listeners.get("popstate")!();
  assert.equal(elements.get("runs")!.value, "run-other");
  assert.equal(runInContext("ownerRecoveryRun", context), "run-other");
  resolve({ schema: "negi-task-owner-recovery-result/1", runId: "run-v2", configSha256: "c".repeat(64),
    status: "recovered", outcome: "verified", schedulerChanged: true });
  await applying;
  assert.equal(posts, 1);
  assert.equal(runInContext("ownerRecoveryPreview.runId", context), "run-other");
  assert.equal(elements.get("owner-recovery-return")!.hidden, true);
  assert.equal(elements.get("recover-owner")!.disabled, true);
});
