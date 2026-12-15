import { negiPageStart } from "../../shared/material3.ts";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const styles = String.raw`
.v2-plan { max-width:1180px }
.v2-state { min-height:24px; margin:0 0 20px; color:var(--md-on-surface-variant); }
.v2-state[data-state=error],.v2-state[data-state=unknown] { color:var(--md-error); }
.v2-state[data-state=registered] { color:var(--md-primary); font-weight:700; }
.v2-layout { display:grid; grid-template-columns:minmax(0,1fr) 340px; grid-template-areas:"main choice" "main side"; gap:24px; align-items:start; }
.v2-main,.v2-side { min-width:0; }
.v2-main { grid-area:main; }
.v2-side { grid-area:side; position:sticky; top:20px; }
.v2-model-choice { grid-area:choice; min-width:0; }
.v2-panel { padding:28px; }
.v2-panel h2 { margin-top:0; }
.v2-panel h3 { margin:24px 0 10px; }
.v2-contract-head { border-bottom:1px solid var(--md-outline-variant); padding-bottom:20px; }
.v2-contract-head h2 { font-size:28px; overflow-wrap:anywhere; }
.v2-contract-head p { color:var(--md-on-surface-variant); overflow-wrap:anywhere; }
.v2-contract-head p,.v2-facts dd { white-space:pre-line; }
.v2-scope { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; }
.v2-facts { display:grid; grid-template-columns:150px minmax(0,1fr); gap:9px 16px; margin:0; }
.v2-facts dt { color:var(--md-on-surface-variant); font-size:13px; }
.v2-facts dd { margin:0; overflow-wrap:anywhere; }
.v2-list { margin:0; padding-left:22px; }
.v2-list li { margin:8px 0; overflow-wrap:anywhere; white-space:pre-line; }
.v2-empty { padding:32px; text-align:center; }
.v2-empty strong { display:block; font-size:20px; margin-bottom:8px; }
.v2-models { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.v2-model { background:var(--md-surface-low); border-radius:18px; padding:16px; min-width:0; }
.v2-model strong,.v2-model span { display:block; overflow-wrap:anywhere; }
.v2-model span { margin-top:6px; color:var(--md-on-surface-variant); font-size:13px; }
.v2-model-choice label { display:block; font-weight:700; margin:16px 0 8px; }
.v2-model-choice select { box-sizing:border-box; width:100%; min-width:0; min-height:48px; border:1px solid var(--md-outline); border-radius:16px; padding:10px 12px; background:var(--md-surface-low); color:var(--md-on-surface); font:inherit; }
.v2-model-choice select:focus-visible { outline:3px solid var(--md-primary); outline-offset:3px; }
.v2-selected-model { overflow-wrap:anywhere; font-size:14px; }
.v2-check { display:flex; gap:12px; align-items:flex-start; margin-top:24px; padding:14px 0; cursor:pointer; }
.v2-check input { width:20px; height:20px; flex:none; accent-color:var(--md-primary); }
.v2-note { color:var(--md-on-surface-variant); font-size:13px; }
.v2-registered { border:2px solid var(--md-primary); }
.v2-registered[hidden],.v2-preview[hidden] { display:none; }
@media (max-width:959px) {
  .v2-layout { grid-template-columns:minmax(0,1fr); grid-template-areas:"choice" "main" "side"; }
  .v2-side { position:static; }
}
@media (max-width:599px) {
  .v2-panel { padding:20px; border-radius:24px; }
  .v2-models { grid-template-columns:1fr; }
  .v2-scope { grid-template-columns:1fr; }
  .v2-facts { grid-template-columns:1fr; gap:4px; }
  .v2-facts dd { margin-bottom:12px; }
  .v2-contract-head h2 { font-size:23px; }
  .v2-empty { padding:24px 18px; }
}
@media (prefers-reduced-motion:reduce) {
  .v2-plan *, .v2-plan *::before, .v2-plan *::after { animation:none!important; transition:none!important; scroll-behavior:auto!important; }
}
`;

/** Material 3 Expressive V2 contract review page. */
export function versionedTaskPlanPageHtml(draftId = ""): string {
  const initialId = UUID.test(draftId) ? draftId : "";
  const start = negiPageStart("Task契約の確認", "task").replace("</head>", `<style>${styles}</style></head>`);
  return start + String.raw`
<div class="md-page-heading"><div><div class="md-eyebrow">TASK CONTRACT · V2</div><h1>Task契約を確認</h1><p>統括が用意した目的・範囲・担当設定を確認してから登録します。</p></div></div>
<p id="v2-state" class="v2-state" role="status" aria-live="polite" data-state="empty">契約案の内容を確認する準備ができています。</p>
<div class="v2-layout v2-plan">
  <section id="v2-choice-panel" class="md-surface v2-panel v2-model-choice" aria-labelledby="v2-choice-title"><h2 id="v2-choice-title">今回の実装担当</h2><p class="v2-note">この契約案で使える保存済みの設定から選べます。確定前は選び直せます。</p><label for="v2-implementer">実装担当モデル</label><select id="v2-implementer" disabled aria-describedby="v2-selected-model v2-model-note"><option value="">担当候補を確認中</option></select><p id="v2-selected-model" class="v2-selected-model"></p><p id="v2-model-note" class="v2-note">統括は、この計画を作成した担当を引き継ぎます。</p></section>
  <div class="v2-main">
    <section id="v2-empty" class="md-surface v2-panel v2-empty" aria-labelledby="v2-empty-title">
      <strong id="v2-empty-title">契約案はまだ表示していません</strong>
      <p>「契約を確認」を押すと、保存された案を確認できます。確認だけでは作業を開始しません。</p>
      <div class="md-actions"><button id="v2-preview" class="md-primary" type="button">契約を確認</button></div>
    </section>
    <section id="v2-preview-panel" class="md-surface v2-panel v2-preview" hidden aria-labelledby="v2-title">
      <div class="v2-contract-head"><span class="md-chip">契約案</span><h2 id="v2-title" tabindex="-1"></h2><p id="v2-objective"></p></div>
      <section aria-labelledby="v2-target-title"><h3 id="v2-target-title">対象</h3><dl id="v2-target" class="v2-facts"></dl></section>
      <section aria-labelledby="v2-scope-title"><h3 id="v2-scope-title">作業範囲</h3><div class="v2-scope"><div><h4>含める内容</h4><ul id="v2-in" class="v2-list"></ul></div><div><h4>含めない内容</h4><ul id="v2-out" class="v2-list"></ul></div></div><h4>変更できる場所</h4><ul id="v2-paths" class="v2-list"></ul></section>
      <section aria-labelledby="v2-model-title"><h3 id="v2-model-title">要求された担当モデル</h3><div id="v2-models" class="v2-models"></div></section>
      <section aria-labelledby="v2-acceptance-title"><h3 id="v2-acceptance-title">合格条件</h3><ul id="v2-acceptance" class="v2-list"></ul></section>
      <section aria-labelledby="v2-invariants-title"><h3 id="v2-invariants-title">守る制約</h3><ul id="v2-invariants" class="v2-list"></ul></section>
      <section aria-labelledby="v2-verification-title"><h3 id="v2-verification-title">必要な検証</h3><ul id="v2-verification" class="v2-list"></ul></section>
      <section aria-labelledby="v2-escalation-title"><h3 id="v2-escalation-title">中断して確認する条件</h3><ul id="v2-escalation" class="v2-list"></ul></section>
      <section aria-labelledby="v2-limits-title"><h3 id="v2-limits-title">実行上限</h3><dl id="v2-limits" class="v2-facts"></dl></section>
      <section aria-labelledby="v2-references-title"><h3 id="v2-references-title">参照した仕様</h3><ul id="v2-references" class="v2-list"></ul></section>
      <section aria-labelledby="v2-plan-title"><h3 id="v2-plan-title">実行計画</h3><ol id="v2-plan" class="v2-list"></ol></section>
      <label class="v2-check"><input id="v2-confirm-check" type="checkbox"><span>目的・範囲・担当・合格条件・制約・検証・実行上限を確認しました。</span></label>
      <div class="md-actions"><button id="v2-confirm" class="md-primary" type="button" disabled>この契約を確定</button><button id="v2-refresh" class="md-tonal" type="button">契約をもう一度確認</button></div>
      <p class="v2-note">確定してもTaskは自動開始しません。登録後にTask一覧から現在の状態を確認します。</p>
    </section>
    <section id="v2-registered" class="md-surface v2-panel v2-registered" hidden aria-labelledby="v2-registered-title">
      <span class="md-chip md-chip-success">登録済み</span><h2 id="v2-registered-title" tabindex="-1">契約を登録しました</h2><p id="v2-registered-copy">Task一覧で登録された契約を確認できます。開始操作はTask一覧で行います。</p>
      <div class="md-actions"><a id="v2-task-link" class="md-button md-primary" hidden>認証済みのTask一覧を開く</a></div>
    </section>
  </div>
  <aside class="v2-side">
    <section class="md-surface v2-panel"><h2>確認の流れ</h2><ol class="v2-list"><li>契約案を確認</li><li>表示内容を確認</li><li>明示的に確定</li><li>Task一覧で状態を確認</li></ol><p class="v2-note">通信が途切れた場合は「登録状態を照合」から元の登録を確認してください。</p></section>
    <div class="md-actions"><button id="v2-reconcile" class="md-tonal" type="button">登録状態を照合</button></div>
    <p id="v2-error" class="md-message" role="alert"></p>
  </aside>
</div>
<script>
(() => {
  const draftId=${JSON.stringify(initialId)};
  const $ = id => document.getElementById(id);
  let preview = null, busy = false, registered = false, needsReconciliation = false, modelOptions = null;
  const state = $("v2-state"), error = $("v2-error"), empty = $("v2-empty"), panel = $("v2-preview-panel"), done = $("v2-registered");
  const previewButton = $("v2-preview"), refreshButton = $("v2-refresh"), confirmButton = $("v2-confirm"), check = $("v2-confirm-check");
  const reconcileButton = $("v2-reconcile");
  const implementerSelect = $("v2-implementer");
  function describeChoice() { const choice = modelOptions && (implementerSelect.value === "" ? { model: modelOptions.defaultModel, effort: modelOptions.defaultEffort } : modelOptions.choices[Number(implementerSelect.value)]); $("v2-selected-model").textContent = choice ? choice.model + " · " + (choice.effort || "effort指定なし") : ""; }
  function message(value, kind) { state.textContent = value; state.dataset.state = kind; }
  function list(id, values, ordered) { const target = $(id); target.replaceChildren(); for (const value of Array.isArray(values) ? values : []) { const item = document.createElement(ordered ? "li" : "li"); item.textContent = String(value); target.append(item); } }
  function model(label, value) { const item = document.createElement("div"); item.className = "v2-model"; const title = document.createElement("strong"), details = document.createElement("span"); title.textContent = label; details.textContent = value ? (value.profileId ? value.profileId + (value.profileVersion ? " v" + value.profileVersion : "") + " · " : "") + value.model + " · " + (value.effort || "effort指定なし") + " · " + value.source : "指定されたモデルを確認できません"; item.append(title, details); return item; }
  function facts(id, pairs) { const target = $(id); target.replaceChildren(); for (const pair of pairs) { const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = pair[0]; dd.textContent = pair[1]; target.append(dt, dd); } }
  function render() {
    empty.hidden = Boolean(preview) || registered; panel.hidden = !preview || registered; done.hidden = !registered;
    $("v2-choice-panel").hidden = registered;
    previewButton.disabled = busy || registered || needsReconciliation || !modelOptions || !modelOptions.mutable; refreshButton.disabled = previewButton.disabled; check.disabled = busy || !preview || registered;
    implementerSelect.disabled = busy || registered || needsReconciliation || !modelOptions || !modelOptions.mutable;
    reconcileButton.disabled = busy;
    confirmButton.disabled = busy || !preview || !check.checked || registered;
    if (!preview) return;
    $("v2-title").textContent = preview.title; $("v2-objective").textContent = preview.target.objective; facts("v2-target", [["プロジェクト", preview.target.project]]);
    list("v2-in", preview.scope.in); list("v2-out", preview.scope.out); list("v2-paths", preview.scope.allowedPaths); list("v2-verification", preview.verification); list("v2-plan", preview.plan, true);
    list("v2-acceptance", preview.acceptance); list("v2-invariants", preview.invariants); list("v2-escalation", preview.escalation);
    facts("v2-limits", [["最大試行回数", preview.limits.maxAttempts + "回"], ["制限時間", preview.limits.timeLimitMinutes + "分"]]);
    list("v2-references", preview.references.map(reference => reference.id + " · " + reference.kind + " v" + reference.version));
    const models = $("v2-models"); models.replaceChildren(model("統括", preview.pins.coordinator), model("実装担当", preview.pins.implementer));
  }
  function resetForFresh(messageText, kind) { preview = null; check.checked = false; const failed = kind === "error" || kind === "unknown"; error.textContent = failed ? messageText || "" : ""; message(failed ? (kind === "unknown" ? "結果を照合してください。" : "契約を確認できませんでした。") : messageText || "契約案の内容を確認する準備ができています。", kind || "empty"); render(); }
  async function responseValue(response) { let value = null; try { value = await response.json(); } catch {} if (!response.ok) { const e = Error(value && typeof value.error === "string" ? value.error : "契約案を確認できませんでした。"); e.httpStatus = response.status; throw e; } return value; }
  function valid(value) { return value && value.schema === "negi-task-authoring-preview/2" && value.draftId === draftId && typeof value.previewSha256 === "string" && /^[0-9a-f]{64}$/.test(value.previewSha256) && value.target && value.scope && value.pins; }
  function showRegistration(value) {
    preview = null; check.checked = false; registered = true; needsReconciliation = false; error.textContent = "";
    message("元の契約登録を確認しました。Task一覧で現在の状態を確認できます。", "registered");
    const link = $("v2-task-link"); if (typeof value.runId === "string") { link.href = "/tasks?run=" + encodeURIComponent(value.runId); link.hidden = false; }
    render(); $("v2-registered-title").focus();
  }
  async function readRegistration() {
    const value = await responseValue(await fetch("/api/task-plans/v2/" + encodeURIComponent(draftId) + "/status", { credentials: "same-origin", cache: "no-store" }));
    if (!value || value.schema !== "negi-task-authoring-confirmation/2") throw Error("登録状態を照合できませんでした。");
    if (value.registered === true) { showRegistration(value); return true; }
    if (value.status === "confirmation_pending") { needsReconciliation = true; resetForFresh("承認記録はありますが、登録の完了は確認できません。開始・再確定せず、保存状態の確認を行ってください。", "unknown"); return true; }
    needsReconciliation = false; return false;
  }
  async function readModels() {
    const value = await responseValue(await fetch("/api/task-plans/v2/" + encodeURIComponent(draftId) + "/models", { credentials: "same-origin", cache: "no-store" }));
    if (!value || value.schema !== "negi-task-authoring-models/1" || value.draftId !== draftId || !Array.isArray(value.choices) || typeof value.mutable !== "boolean") throw Error("担当候補を確認できませんでした。");
    modelOptions = value; implementerSelect.replaceChildren();
    const base = document.createElement("option"); base.value = ""; base.textContent = "契約案の既定 · " + value.defaultModel + " · " + (value.defaultEffort || "effort指定なし"); implementerSelect.append(base);
    value.choices.forEach((choice, index) => { const option = document.createElement("option"); option.value = String(index); option.textContent = choice.model + " · " + (choice.effort || "effort指定なし") + " · " + choice.profileId + " v" + choice.profileVersion; implementerSelect.append(option); });
    if (value.selected) { const index = value.choices.findIndex(choice => choice.profileId === value.selected.profileId && choice.profileVersion === value.selected.profileVersion && choice.profileHash === value.selected.profileHash); if (index < 0) { modelOptions = null; throw Error("保存された担当設定を確認できませんでした。"); } implementerSelect.value = String(index); }
    $("v2-model-note").textContent = value.mutable ? "統括は、この計画を作成した担当を引き継ぎます。担当を変えたら契約をもう一度確認してください。" : "現在、この契約案の担当変更と確定は保留されています。登録状態と保存設定を確認してください。";
    describeChoice();
  }
  async function reconcileDraft() {
    if (busy || !draftId) return; busy = true; render();
    try { if (!await readRegistration()) { await readModels(); resetForFresh("契約はまだ登録されていません。実装担当を選んで「契約を確認」へ進めます。", "empty"); } }
    catch { needsReconciliation = true; resetForFresh("登録状態を照合できませんでした。「登録状態を照合」からもう一度確認してください。", "unknown"); }
    finally { busy = false; render(); }
  }
  async function previewDraft() {
    if (busy || registered || !draftId || !modelOptions || !modelOptions.mutable || needsReconciliation) return; busy = true; preview = null; check.checked = false; error.textContent = ""; message("契約案を確認しています。", "pending"); render();
    try { if (await readRegistration()) { busy = false; render(); return; } } catch { needsReconciliation = true; resetForFresh("登録状態を照合できませんでした。再確定の前に登録状態を照合してください。", "unknown"); busy = false; render(); return; }
    try { const choice = implementerSelect.value === "" ? null : modelOptions.choices[Number(implementerSelect.value)]; if (choice === undefined) throw Error("担当候補を選び直してください。"); const implementerOverride = choice === null ? null : { profileId: choice.profileId, profileVersion: choice.profileVersion, profileHash: choice.profileHash }; const response = await fetch("/api/task-plans/v2/" + encodeURIComponent(draftId) + "/preview", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ implementerOverride }) }); const value = await responseValue(response); if (!valid(value)) throw Error("契約案の表示内容を確認できませんでした。"); preview = value; message("契約案を確認しました。表示内容を読んでから確定してください。", "ready"); render(); $("v2-title").focus(); } catch (e) { resetForFresh(e && typeof e.message === "string" ? e.message : "契約案を確認できませんでした。", "error"); } finally { busy = false; render(); }
  }
  async function confirmDraft() {
    if (busy || registered || !preview || !check.checked) return; busy = true; error.textContent = ""; message("契約を登録しています。", "pending"); render();
    try { const response = await fetch("/api/task-plans/v2/" + encodeURIComponent(draftId) + "/confirm", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedPreviewSha256: preview.previewSha256 }) }); const value = await responseValue(response); if (value && value.registered === true) showRegistration(value); else { needsReconciliation = true; resetForFresh("登録の完了は確認できませんでした。「登録状態を照合」から確認してください。", "unknown"); } } catch (e) { needsReconciliation = true; const network = !e || typeof e.httpStatus !== "number"; resetForFresh(network ? "応答を確認できませんでした。再送せず「登録状態を照合」から確認してください。" : (e.message || "登録状態を照合してください。"), network ? "unknown" : "error"); } finally { busy = false; render(); }
  }
  implementerSelect.addEventListener("change", () => { if (busy || registered) return; describeChoice(); resetForFresh("担当を選び直しました。「契約を確認」から新しい内容を確認してください。", "empty"); });
  previewButton.addEventListener("click", previewDraft); refreshButton.addEventListener("click", previewDraft); reconcileButton.addEventListener("click", reconcileDraft); check.addEventListener("change", render); confirmButton.addEventListener("click", confirmDraft); render(); reconcileDraft();
})();
</script></main></div>`;
}

export const taskPlanV2PageHtml = versionedTaskPlanPageHtml;
