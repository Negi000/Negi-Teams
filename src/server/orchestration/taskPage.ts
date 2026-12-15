import { negiPageStart } from "../../shared/material3.ts";

export function taskPageHtml(authoring=false,integrations=false,fileBridge=false): string {
  return negiPageStart("Task実行", "task") + '<div class="md-actions">' + (authoring?'<a class="md-button md-tonal" href="/task-plans">新しいTask・契約案を確認</a>':"") + (integrations?'<a class="md-button md-tonal" href="/integrations">Taskの成果を統合</a>':"") + (fileBridge?'<a class="md-button md-tonal" href="/file-bridge">File Bridgeの資料タスク</a>':"") + '</div>' + String.raw`
<div class="md-page-heading"><div><div class="md-eyebrow">TASKS</div><h1>Task実行</h1><p>契約を確認して開始。現在地と成果を追跡します。</p></div><button id="refresh" class="md-icon-button" aria-label="状態を更新" title="状態を更新">↻</button></div>
<section class="md-surface md-section" aria-labelledby="capacity-title"><div class="md-section-heading"><h2 id="capacity-title">実行枠</h2><span class="md-chip">全プロジェクト</span></div><div id="capacity" class="md-actions" role="status" aria-live="polite"></div><p id="capacity-note" class="muted">状態を確認中…</p></section>
<div class="md-compact-picker"><label for="runs">作業を切り替え<select id="runs"></select></label></div>
<p id="error" class="md-message" role="alert" tabindex="-1"></p>
<div id="empty" class="md-empty" hidden><strong>登録された作業はありません</strong>VaultのTask契約と実行カタログを登録すると、ここに表示されます。</div>
<section id="owner-recovery-surface" class="md-surface md-surface-tertiary md-section" hidden aria-labelledby="owner-recovery-title">
<div class="md-section-heading"><div><div class="md-eyebrow">RECOVERY</div><h2 id="owner-recovery-title">中断後の実行状態を復旧</h2><p>保存された終了結果から、作業の現在地を確認します。</p></div><span id="owner-recovery-state" class="md-chip">未確認</span></div>
<p id="owner-recovery-error" class="md-message" role="alert"></p>
<div id="owner-recovery-panels" data-mobile-view="overview">
<div id="owner-recovery-overview"><h3 id="owner-recovery-task"></h3><p id="owner-recovery-status" role="status" aria-live="polite">終了状態を照合してから続けてください。</p><p class="muted">成果と受入の記録は保持されます。</p><button id="inspect-owner-recovery" class="md-tonal">終了状態を照合</button></div>
<div id="owner-recovery-detail" hidden><h3 id="owner-recovery-detail-title" tabindex="-1">確認して復旧</h3><p id="owner-recovery-note" role="status"></p><dl id="owner-recovery-facts" class="md-key-values"></dl>
<div id="owner-recovery-confirmation"><label class="md-check"><input id="owner-recovery-confirm" type="checkbox">保存済みの終了結果を使って、実行状態を復旧する</label><p class="muted">検証に合格した成果は、復旧後にレビューで確認できます。</p><button id="recover-owner" class="md-primary" disabled>実行状態を復旧</button></div>
<div class="md-actions"><button id="owner-recovery-return" class="md-tonal" hidden>Taskの現在地を確認</button><a id="owner-recovery-storage" class="md-button md-tonal" href="/storage" hidden>保存状態を確認</a><button id="owner-recovery-back" class="md-text">戻る</button></div></div>
</div></section>
<div class="md-list-detail"><aside class="md-list-pane" aria-label="登録された作業"><h2>作業</h2><div id="run-list" class="md-list"></div></aside>
<div id="task-detail" class="md-detail" hidden>
<div class="md-detail-header"><span id="project" class="md-chip"></span><h2 id="title"></h2><p id="objective"></p></div>
<section id="approval-section" class="md-surface md-section md-surface-tertiary" hidden><h2>操作の確認</h2><p>実行に必要な操作を確認してください。</p><div id="approvals"></div><small>操作の許可は、成果の受入とは別の判断です。</small></section>
<section class="md-surface"><div class="md-section-heading"><h2>現在地</h2><span id="state-chip" class="md-chip"></span></div><p id="status" role="status" aria-live="polite" tabindex="-1"></p><p id="limits" class="muted"></p>
<p id="request-origin" class="muted"></p>
<div class="md-actions"><a id="requested-origin-link" class="md-button md-tonal" hidden>委任元の会話</a><a id="created-origin-link" class="md-button md-text" hidden>契約案を作成した会話</a></div><p id="origin-error" class="muted" role="status"></p>
<div class="md-actions"><button id="start" class="md-primary" disabled>契約を確認して実行</button><a id="review-link" class="md-button md-primary" href="/reviews" hidden>この成果をレビュー</a><a id="application-link" class="md-button md-tonal" hidden>反映先を確認</a><a id="correction-link" class="md-button md-tonal" hidden>指摘から部分修正</a><button id="stop" class="md-danger" disabled>停止を要求</button></div>
<div class="md-stepper" aria-label="作業の段階"><div class="md-step" data-step="0"><span class="md-step-number">1</span>契約</div><div class="md-step" data-step="1"><span class="md-step-number">2</span><span id="work-step-label">計画・実装</span></div><div class="md-step" data-step="2"><span class="md-step-number">3</span>検証</div><div class="md-step" data-step="3"><span class="md-step-number">4</span>レビュー</div></div>
<section id="task-model-settings" class="md-section" hidden aria-labelledby="task-model-settings-title"><h3 id="task-model-settings-title">実装担当の設定</h3><dl id="task-model-settings-facts" class="md-key-values"></dl><p id="task-model-settings-note" class="muted"></p></section>
<details><summary>担当と使用量</summary><div id="attempts" class="md-list"></div></details>
<details id="task-diagnostic" class="md-version" hidden><summary>詳細な記録を確認</summary><pre id="task-diagnostic-text"></pre></details>

<details class="md-version"><summary>停止と使用量について</summary><small>停止後に結果が不明な作業は、実行枠を保持して照合を待ちます。自動再試行は行いません。サブスクリプションの金額は不明です。</small></details></section>
<section id="preflight-proof-held" class="md-surface md-section md-surface-tertiary" hidden><h2>終了判断の記録を確認してください</h2><p>保存された終了判断を照合できません。元の要求・差分・台帳を保持し、保存状態を確認してください。</p><a class="md-button md-tonal" href="/storage">保存状態を確認</a></section>
<section id="preflight-section" class="md-surface md-section md-surface-tertiary" hidden aria-labelledby="preflight-title"><div class="md-section-heading"><h2 id="preflight-title" tabindex="-1">開始できなかった作業を確認</h2><span class="md-chip md-chip-warning">確認が必要</span></div><p>開始要求と現在の差分を照合します。確認中は、この作業を再送しません。</p><button id="inspect-preflight" class="md-tonal">未実行か確認する</button><p id="preflight-error" class="md-message" role="alert"></p><div id="preflight-preview" hidden><p id="preflight-summary" role="status"></p><dl id="preflight-facts" class="md-key-values"></dl><h3>保持する差分</h3><ul id="preflight-paths"></ul><ul id="preflight-held" class="md-message"></ul><p>未実行を確認できた開始要求を終了します。元の記録と差分は保持されます。続ける場合は、元の会話で新しい契約案を作成してください。</p><label class="md-check"><input id="preflight-confirm" type="checkbox">記録と差分を保持して、この開始要求を終了する</label><div class="md-actions"><button id="close-preflight" class="md-danger" disabled>開始要求を終了</button></div></div></section>
<section id="reconciliation-section" class="md-surface md-section md-surface-tertiary" hidden aria-labelledby="reconciliation-title"><div class="md-section-heading"><h2 id="reconciliation-title" tabindex="-1">中断した実行を照合</h2><span class="md-chip md-chip-warning">確認が必要</span></div><p>保存された実行、差分、操作の許可を確認します。確認だけでは作業を再開しません。</p><div class="md-actions"><button id="inspect-reconciliation" class="md-tonal">保存された実行を確認</button></div><p id="reconciliation-error" class="md-message" role="alert"></p><div id="reconciliation-preview" hidden><p id="reconciliation-summary" role="status"></p><dl id="reconciliation-facts" class="md-key-values"></dl><h3>残っている差分</h3><ul id="reconciliation-paths"></ul><p id="reconciliation-scope" class="muted"></p><details><summary>実行の識別と操作の許可</summary><dl id="reconciliation-identities" class="md-key-values"></dl><ul id="reconciliation-approvals"></ul></details><ul id="reconciliation-held" class="md-message"></ul><p>終了すると差分と成果を保持して実行枠を解放します。この操作では成果を検証・受入せず、同じ実行を再開しません。</p><label class="md-check"><input id="reconciliation-confirm" type="checkbox">差分と成果を保持し、この実行を終了する</label><div class="md-actions"><button id="close-reconciliation" class="md-danger" disabled>この実行を終了</button></div></div></section>
<section id="revision-candidates-section" class="md-surface md-section md-surface-tertiary" hidden aria-labelledby="revision-candidates-title"><div class="md-section-heading"><h2 id="revision-candidates-title">修正候補</h2><span class="md-chip">成果を保持</span></div><p>検証済みの候補を確認できます。候補の放棄は元の成果と受入記録を保持し、この候補の実行枠を解放します。</p><div class="md-actions"><button id="load-revision-candidates" class="md-tonal">候補を確認</button><button id="more-revision-candidates" class="md-text" hidden>さらに読む</button></div><p id="revision-candidates-status" class="muted" role="status" aria-live="polite"></p><p id="revision-candidates-error" class="md-message" role="alert"></p><div id="revision-candidates-list" class="md-list"></div><div id="revision-candidate-confirmation" hidden><h3 id="revision-candidate-title" tabindex="-1"></h3><p>この候補は採用できなくなります。元の成果を変更する操作や、新しい作業の開始は行いません。</p><label for="revision-candidate-reason">放棄する理由<textarea id="revision-candidate-reason" maxlength="2000" rows="4" placeholder="例: 別の修正方針を選んだため" required></textarea></label><label class="md-check"><input id="revision-candidate-confirm" type="checkbox">この候補を放棄して実行枠を解放する</label><div class="md-actions"><button id="abandon-revision-candidate" class="md-danger" disabled>候補を放棄</button><button id="cancel-revision-candidate" class="md-text">戻る</button></div></div></section>
<details id="contract" class="md-section" open><summary>契約の詳細を確認</summary><section class="md-surface"><h2>契約の識別</h2><dl id="details" class="md-key-values"></dl></section>
<section class="md-surface md-section"><div class="md-contract-grid"><div><h3 id="scope-heading">変更範囲</h3><ul id="paths"></ul></div><div><h3>対象外</h3><ul id="out"></ul></div><div><h3>不変条件</h3><ul id="invariants"></ul></div><div><h3>受入条件</h3><ul id="acceptance"></ul></div><div><h3>必要な検証</h3><ul id="verification"></ul></div></div></section></details>
</div></div>
<section id="revision-publication-recovery" class="md-surface md-section" hidden aria-labelledby="revision-publication-title">
<div class="md-section-heading"><div><h2 id="revision-publication-title">修正版の保存を復旧</h2><p>Taskの詳細を確認できないときも、保存済みのReviewとTaskの進捗を復旧できます。</p></div><span id="revision-publication-state" class="md-chip">未確認</span></div>
<p id="revision-publication-status" class="muted" role="status" aria-live="polite">保存状態は未確認です。必要な場合に確認できます。</p>
<div class="md-actions"><button id="inspect-revision-publications" class="md-tonal">保存の状態を確認</button><button id="more-revision-publications" class="md-text" hidden>さらに読む</button></div>
<p id="revision-publication-error" class="md-message" role="alert"></p>
<div id="revision-publication-panels" class="revision-publication-panels" data-mobile-view="list">
<div id="revision-publication-list-panel" class="revision-publication-list-panel"><h3>確認できる保存</h3><div id="revision-publication-list" class="md-list"></div></div>
<div id="revision-publication-detail" class="revision-publication-detail" hidden>
<div class="md-section-heading"><h3 id="revision-publication-detail-title" tabindex="-1">修正版の保存を復旧</h3><span class="md-chip md-chip-warning">確認が必要</span></div>
<p id="revision-publication-summary" role="status"></p>
<ul id="revision-publication-targets" class="md-list"></ul>
<details><summary>保存済み進捗の詳細</summary><dl id="revision-publication-facts" class="md-key-values"></dl></details>
<ul id="revision-publication-held" class="md-message"></ul>
<p>採用済みの修正版の保存を完了します。成果の受入はレビュー画面で確認できます。</p>
<label class="md-check"><input id="revision-publication-confirm" type="checkbox"><span id="revision-publication-confirm-label">保存済みの進捗を確認し、保存を復旧する</span></label>
<div class="md-actions"><button id="complete-revision-publication" class="md-primary" disabled>保存の復旧を完了</button><button id="back-revision-publication" class="md-text">一覧に戻る</button></div>
</div>
</div>
</section>
</main></div>
<style>
.negi-ui #owner-recovery-panels{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:24px}
.negi-ui #owner-recovery-overview,.negi-ui #owner-recovery-detail{min-width:0}
.negi-ui #owner-recovery-detail{padding:20px;border-radius:24px;background:var(--md-surface-container);color:var(--md-on-surface)}
.negi-ui #owner-recovery-confirmation>button{margin-top:12px}
.negi-ui #owner-recovery-task,.negi-ui #owner-recovery-note{overflow-wrap:anywhere}
@media(max-width:720px){
  .negi-ui #owner-recovery-panels{grid-template-columns:minmax(0,1fr);gap:12px}
  .negi-ui #owner-recovery-panels[data-mobile-view="overview"] #owner-recovery-detail{display:none}
  .negi-ui #owner-recovery-panels[data-mobile-view="detail"] #owner-recovery-overview{display:none}
  .negi-ui #owner-recovery-detail{padding:16px}
  .negi-ui #owner-recovery-confirmation>button{width:100%;white-space:normal}
}
@media(max-width:840px){
  .negi-ui #revision-candidates-list .md-list-item{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;padding:16px}
  .negi-ui #revision-candidates-list .md-list-copy{grid-column:1/-1}
  .negi-ui #revision-candidates-list .md-chip{justify-self:start}
  .negi-ui #revision-candidates-list button{min-width:0;white-space:normal}
  .negi-ui #revision-publication-panels[data-mobile-view="list"] .revision-publication-detail{display:none}
  .negi-ui #revision-publication-panels[data-mobile-view="detail"] .revision-publication-list-panel{display:none}
}
.negi-ui #revision-publication-panels{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:20px;margin-top:16px}
.negi-ui .revision-publication-list-panel,.negi-ui .revision-publication-detail{min-width:0}
.negi-ui #revision-publication-list .md-list-item{align-items:flex-start;gap:12px}
.negi-ui #revision-publication-list .md-list-copy{min-width:0}
.negi-ui #revision-publication-list button{margin-top:8px}
.negi-ui #revision-publication-targets{padding:0;list-style:none}
.negi-ui #revision-publication-targets .md-list-item{display:block}
@media(max-width:840px){
  .negi-ui #revision-publication-panels{grid-template-columns:minmax(0,1fr)}
  .negi-ui #revision-publication-list .md-list-item{display:grid;grid-template-columns:minmax(0,1fr) auto}
  .negi-ui #revision-publication-list .md-list-copy{grid-column:1/-1}
  .negi-ui #revision-publication-list .md-chip{justify-self:start}
  .negi-ui #revision-publication-list button{min-width:0;white-space:normal;margin-top:0;justify-self:end}
}
</style>
<script>
let current=null,busy=false,timer=null,lastRenderKey=null,runs=[],capacityTimer=null,capacityLoading=false,lastCapacityKey=null,reconciliation=null,inspectionRequestId=null,closeRequestId=null,originKey=null,originGeneration=0;const $=id=>document.getElementById(id);const roleLabel=role=>({astra:'Astra',sol:'Sol',luna:'Luna',coordinator:'統括',implementer:'実装担当'})[role]||'担当不明・照合が必要';
const labels={not_started:'開始前',queued:'実行枠を待っています',planning:'Astraが計画中',ready_for_worker:'Solへの引継ぎ待ち',working:'Solが作業中',verifying:'検証中',ready_for_review:'機械検証済み・人間レビュー待ち',accepted:'受入済み',blocked:'保留',stopped:'停止',needs_reconciliation:'結果不明・照合が必要',verified:'機械検証済み',failed:'失敗',cancelled:'待機中に取消',preflight_failed:'実行前の確認に失敗',review_revoked:'人間受入が取り消されました',artifact_changed:'検証後の成果更新・照合が必要',quality_issue:'内容の訂正が必要・受入を保留'};
const isV2Task=v=>v?.executionSchema==='negi-task-execution/2';
const isFinalizing=v=>isV2Task(v)&&v.completionPending===true;
const v2StatusLabels={planning:'計画中',ready_for_worker:'実装開始待ち',working:'作業中'};
function statusLabel(v,research=false){if(isFinalizing(v))return '結果を保存しています';if(isV2Task(v)){if(v.status==='ready_for_review'&&!v.reviewId)return '機械検証済み・人間受入待ち';return v2StatusLabels[v.status]||labels[v.status]||v.status;}return ((research?{ready_for_worker:'Lunaへの引継ぎ待ち',working:'Lunaが調査中'}[v.status]:null)||labels[v.status]||v.status)}
function pinnedProfileLabel(role,profile){return roleLabel(role)+' '+(profile?.profileId??'不明')+' v'+(profile?.profileVersion??'不明')+' / '+(profile?.model??'不明')+' / '+(profile?.effort??'未指定')}
let ownerRecoveryRun=null,ownerRecoveryPreview=null,ownerRecoveryEnabled=null,ownerRecoveryReading=false,ownerRecoveryApplying=false,ownerRecoveryNeedsRead=true,ownerRecoveryGeneration=0;
const ownerRecoveryLabels={recoverable:'復旧できます',recovered:'復旧済み',held:'確認が必要',unavailable:'対象外'};
function validOwnerRecovery(value,run){
  const digest=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
  return Boolean(value&&value.schema==='negi-task-owner-recovery-preview/1'&&value.runId===run&&typeof value.enabled==='boolean'&&
    (value.configSha256===null||digest(value.configSha256))&&Object.hasOwn(ownerRecoveryLabels,value.status)&&
    [null,'verified','failed'].includes(value.outcome)&&(value.sourceSha256===null||digest(value.sourceSha256))&&
    typeof value.note==='string'&&value.note.length<=1200&&
    (!['recoverable','recovered'].includes(value.status)||value.enabled&&digest(value.configSha256)&&value.outcome!==null)&&
    (value.status!=='recoverable'||digest(value.sourceSha256)));
}
function invalidateOwnerRecovery(message=''){
  ownerRecoveryPreview=null;ownerRecoveryNeedsRead=true;
  $('owner-recovery-confirm').checked=false;$('owner-recovery-detail').hidden=true;
  $('owner-recovery-panels').dataset.mobileView='overview';$('owner-recovery-error').textContent=message;
}
function resetOwnerRecovery(run=null){
  ownerRecoveryGeneration++;ownerRecoveryRun=run;ownerRecoveryEnabled=null;ownerRecoveryReading=false;
  invalidateOwnerRecovery();renderOwnerRecovery();
}
function renderOwnerRecovery(){
  const view=ownerRecoveryPreview,blocked=busy||isFinalizing(current)||ownerRecoveryReading||ownerRecoveryApplying;
  $('owner-recovery-surface').hidden=isFinalizing(current)||!ownerRecoveryRun||ownerRecoveryEnabled===false;
  $('owner-recovery-task').textContent=runs.find(run=>run.id===ownerRecoveryRun)?.title||'選択した作業';
  $('owner-recovery-state').textContent=ownerRecoveryApplying?'復旧中':ownerRecoveryReading?'照合中':ownerRecoveryNeedsRead?($('owner-recovery-error').textContent?'再照合が必要':'未確認'):ownerRecoveryLabels[view?.status]||'未確認';
  $('owner-recovery-state').className='md-chip '+(view?.status==='recovered'?'md-chip-success':view?.status==='held'?'md-chip-warning':'');
  $('owner-recovery-status').textContent=ownerRecoveryApplying?'終了結果から実行状態を復旧しています…':ownerRecoveryReading?'保存された終了状態を照合しています…':ownerRecoveryNeedsRead?'終了状態を照合してから続けてください。':view?.note||'終了状態を照合してから続けてください。';
  $('inspect-owner-recovery').disabled=blocked;$('owner-recovery-back').disabled=blocked;
  const eligible=Boolean(view?.status==='recoverable'&&!ownerRecoveryNeedsRead&&view.runId===ownerRecoveryRun&&
    (!current||current.id===ownerRecoveryRun&&current.configSha256===view.configSha256&&!current.live&&!current.acceptedBy));
  $('owner-recovery-confirm').disabled=blocked||!eligible;
  $('recover-owner').disabled=blocked||!eligible||!$('owner-recovery-confirm').checked;
  $('owner-recovery-confirmation').hidden=view?.status!=='recoverable';
  $('owner-recovery-return').hidden=view?.status!=='recovered';$('owner-recovery-return').disabled=blocked;
  $('owner-recovery-storage').hidden=view?.status!=='held';
  if(view){
    $('owner-recovery-detail-title').textContent=view.status==='recovered'?'復旧した状態を確認':view.status==='held'?'終了を確認できません':'確認して復旧';
    $('owner-recovery-note').textContent=view.note;
    keyValues('owner-recovery-facts',[
      ['終了結果',view.outcome==='verified'?'機械検証に合格':view.outcome==='failed'?'作業は終了・成功していません':'未確認'],
      ['実行状態',view.status==='recoverable'?'終了結果を反映できます':view.status==='recovered'?'終了結果を反映済み':'照合を保留'],
      ['成果と受入の記録','保持されます'],
    ]);
  }
}
async function loadOwnerRecovery(showDetail=false){
  if(!ownerRecoveryRun||ownerRecoveryReading||ownerRecoveryApplying||showDetail&&busy)return;
  const run=ownerRecoveryRun,generation=ownerRecoveryGeneration;
  ownerRecoveryReading=true;invalidateOwnerRecovery();renderOwnerRecovery();
  try{
    const value=await api('/api/tasks/'+encodeURIComponent(run)+'/owner-recovery');
    if(generation!==ownerRecoveryGeneration||run!==ownerRecoveryRun)return;
    if(!validOwnerRecovery(value,run))throw Error('Invalid recovery response');
    ownerRecoveryPreview=value;ownerRecoveryEnabled=value.enabled&&value.status!=='unavailable';ownerRecoveryNeedsRead=false;
    if(showDetail&&ownerRecoveryEnabled){$('owner-recovery-detail').hidden=false;$('owner-recovery-panels').dataset.mobileView='detail';$('owner-recovery-detail-title').focus();}
  }catch{
    if(generation===ownerRecoveryGeneration)invalidateOwnerRecovery('終了状態を確認できませんでした。もう一度照合してください。');
  }finally{if(generation===ownerRecoveryGeneration){ownerRecoveryReading=false;renderOwnerRecovery();}}
}
async function recoverOwner(){
  const view=ownerRecoveryPreview;
  if(busy||ownerRecoveryApplying||ownerRecoveryReading||ownerRecoveryNeedsRead||view?.status!=='recoverable'||$('recover-owner').disabled||!$('owner-recovery-confirm').checked)return;
  const run=ownerRecoveryRun,generation=ownerRecoveryGeneration;
  ownerRecoveryApplying=true;busy=true;clearTimeout(timer);renderOwnerRecovery();if(current)render(current);
  $('runs').disabled=true;for(const button of $('run-list').querySelectorAll('button'))button.disabled=true;
  try{
    const value=await api('/api/tasks/'+encodeURIComponent(run)+'/recover-owner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({configSha256:view.configSha256,sourceSha256:view.sourceSha256})});
    if(generation!==ownerRecoveryGeneration||run!==ownerRecoveryRun)return;
    if(value?.schema!=='negi-task-owner-recovery-result/1'||value.runId!==run||value.configSha256!==view.configSha256||value.status!=='recovered'||value.outcome!==view.outcome||typeof value.schedulerChanged!=='boolean')throw Error('Invalid recovery result');
    ownerRecoveryApplying=false;busy=false;await loadOwnerRecovery(true);await load();void loadCapacity();
  }catch{
    if(generation===ownerRecoveryGeneration)invalidateOwnerRecovery('操作の結果を確認できませんでした。終了状態を照合して、保存結果を確認してください。');
  }finally{
    ownerRecoveryApplying=false;busy=false;renderOwnerRecovery();if(current)render(current);
    $('runs').disabled=!runs.length;for(const button of $('run-list').querySelectorAll('button'))button.disabled=false;
    if(generation!==ownerRecoveryGeneration)await loadOwnerRecovery();
    timer=setTimeout(load,3000);
  }
}
$('inspect-owner-recovery').onclick=()=>loadOwnerRecovery(true);$('recover-owner').onclick=recoverOwner;
$('owner-recovery-confirm').onchange=renderOwnerRecovery;
$('owner-recovery-back').onclick=()=>{invalidateOwnerRecovery();renderOwnerRecovery();$('inspect-owner-recovery').focus();};
$('owner-recovery-return').onclick=async()=>{await load();if(!$('task-detail').hidden)$('status').focus();else $('error').focus();};
function id(){const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const h=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)}
async function api(path,opts){if(isFinalizing(current)&&opts?.method==='POST'&&path.startsWith('/api/tasks/'+encodeURIComponent(current.id)+'/'))throw Error('結果の保存が終わるまでお待ちください。');const res=await fetch(path,Object.assign({credentials:'same-origin'},opts));if(res.status===401){const run=$('runs').value;location.href='/login?returnTo='+encodeURIComponent(run?'/tasks?run='+encodeURIComponent(run):'/tasks');throw Error('ログインが必要です')}const value=await res.json();if(!res.ok)throw Error(value.error||'読み込めませんでした');return value}
function list(target,values){$(target).replaceChildren();for(const text of values){const li=document.createElement('li');li.textContent=text;$(target).append(li)}}
function renderModelSettings(v){const section=$('task-model-settings');section.hidden=!isV2Task(v);if(section.hidden)return;
  const settings=v.implementerSettings,facts=$('task-model-settings-facts');facts.replaceChildren();
  const label=(value,missingEffort='未指定')=>value?value.providerId+' / '+value.model+' / '+(value.effort??missingEffort):'未確認';
  for(const [name,value] of [['要求した設定',label(settings?.requested)],['最後に観測した設定',settings?.status==='observed'?label(settings.observed,'未観測'):'未確認']]){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=name;dd.textContent=value;facts.append(dt,dd);}
  $('task-model-settings-note').textContent=settings?.status==='observed'?'実行時に報告された設定を、保存記録から表示しています。':settings?.status==='not_observed'?'実行時の設定はまだ観測されていません。':'実行時の設定を確認できません。保存状態を更新してください。';}
function clearOrigins(){originGeneration++;originKey=null;$('origin-error').textContent='';for(const id of ['requested-origin-link','created-origin-link']){$(id).hidden=true;$(id).removeAttribute('href')}}
async function loadOrigins(run,key){const generation=++originGeneration;for(const id of ['requested-origin-link','created-origin-link']){$(id).hidden=true;$(id).removeAttribute('href')}$('origin-error').textContent='';try{const value=await api('/api/conversations/origins?run='+encodeURIComponent(run));if(generation!==originGeneration||originKey!==key||current?.id!==run)return;for(const [id,source,origin] of [['requested-origin-link','requested',value.requested],['created-origin-link','created',value.created]]){if(origin?.kind==='master'){$(id).href='/conversations?run='+encodeURIComponent(run)+'&source='+source;$(id).hidden=false}}}catch{if(generation===originGeneration&&current?.id===run)$('origin-error').textContent='元の会話へのリンクを確認できません。状態を更新して再確認してください。'}}
async function loadCapacity(){
  if(capacityLoading)return;capacityLoading=true;clearTimeout(capacityTimer);
  try{const v=await api('/api/tasks/capacity/summary'),key=JSON.stringify(v);if(key!==lastCapacityKey){lastCapacityKey=key;$('capacity').replaceChildren();for(const [name,used,limit] of [['計画',v.usage.planners,v.planners],['作業',v.usage.workers,v.workers],['合計',v.usage.global,v.maxConcurrent]]){const chip=document.createElement('span');chip.className='md-chip';chip.textContent=name+' '+used+' / '+limit;$('capacity').append(chip)}
    const notes=[];if(v.usage.waitingWorkers)notes.push('計画完了・作業枠待ち '+v.usage.waitingWorkers+'件');if(v.usage.unresolved)notes.push('結果の照合待ち '+v.usage.unresolved+'件');if(v.usage.legacyUnphased)notes.push('過去の実行 '+v.usage.legacyUnphased+'件は担当を確認できるまで計画・作業の両枠を保持');if(v.draining)notes.push('上限を超える実行が完了するまで、新しい開始を待っています');$('capacity-note').textContent=notes.join('。')||'統括とTaskの計画が同じ枠を使います。';}}
  catch(e){lastCapacityKey=null;$('capacity').replaceChildren();$('capacity-note').textContent=e.message;}
  finally{capacityLoading=false;capacityTimer=setTimeout(loadCapacity,3000);}
}
function taskExplanation(v){
if(isFinalizing(v))return '結果を保存しています。保存が終わると、検証結果と成果を確認できます。';
if(v.acceptedBy&&['quality_issue','artifact_changed'].includes(v.status))return '過去の固定版の受入は記録されています。'+(v.status==='quality_issue'?'現在版への訂正指摘を確認し、統括へ修正を依頼してください。':'現在の成果は検証時から変わっています。元の成果を保持して照合してください。');
if(v.startHoldReason)return v.startHoldReason;
if(v.preflightCloseHeld)return '終了判断の記録を照合できません。保存状態を確認してください。';
if(v.preflightClosed)return 'この開始要求は終了しました。続ける場合は、統括に新しい契約案を依頼してください。';
const guidance={
review_revoked:'成果の受入が取り消されました。レビューで理由を確認し、統括に次の対応を依頼してください。',
artifact_changed:'成果と検証記録を照合してください。固定した版を確認できるまで、受入を保留しています。',
quality_issue:v.canCorrectModel?'レビューの指摘を確認し、「指摘から部分修正」から修正版を作成できます。追加要件は新しいTaskとして依頼してください。':'内容の訂正が必要です。レビューの指摘を確認し、統括に新しい契約案を依頼してください。',
needs_reconciliation:'実行結果を確定できません。下の「保存された実行を確認」から、記録と残っている差分を照合してください。',
preflight_failed:'実行前の確認を通過できませんでした。詳細な記録で原因を確認し、開始要求の状態を照合してください。',
failed:'作業が完了しませんでした。詳細な記録と成果を確認し、統括に次の対応を依頼してください。',
stopped:'作業を停止しました。保存された記録と成果を確認し、続ける場合は統括に新しい契約案を依頼してください。'
};
const v2=isV2Task(v);
if(v2&&v.status==='needs_reconciliation'&&v.canInspectReconciliation===false)return '実行結果を確定できません。保存された記録の照合を待っています。';
if(Object.hasOwn(guidance,v.status))return guidance[v.status];
if(!v2&&v.error==='Luna findings exceeded the fixed review size limit')return '調査結果がレビューに保存できる大きさを超えました。範囲を絞った新しい契約案を統括に依頼してください。';
if(v.error)return v.status==='not_started'?'開始条件を確認できません。詳細な記録で原因を確認してください。':'作業を保留しています。詳細な記録で原因を確認し、統括に次の対応を依頼してください。';
if(v2&&v.status==='ready_for_review'&&!v.reviewId)return '機械検証済み。人間による受入を待っています。';
if(!v2&&!v.live&&v.status==='queued')return '待機中にサーバが再起動した作業は自動開始しません。契約を照合して新しいrunを登録してください。';
if(v.stopRequested)return '停止を要求しました。終了を確認するまで、実行の記録を保持しています。';
if(v.status==='not_started')return '契約の目的・'+(v.taskMode==='read_only_research'?'参照範囲':'変更範囲')+'・受入条件を確認してから開始してください。';
if(v.status==='queued'||v.executionPhase==='waiting_for_worker')return '実行枠が空くのを待っています。待機中は停止を要求できます。';
if(v2&&v.status==='planning')return '契約に沿って計画を作成しています。';
if(v2&&v.status==='ready_for_worker')return '計画ができました。実装を開始する準備をしています。';
if(v2&&v.status==='working')return '契約の変更範囲で作業しています。完了後に検証します。';
if(v.status==='planning')return 'Astraが契約に沿って計画を作成しています。';
if(v.status==='ready_for_worker')return '計画ができました。担当へ引き継ぐ準備をしています。';
if(v.status==='working')return v.taskMode==='read_only_research'?'Lunaが契約の参照範囲を調査しています。完了後に検証します。':'Solが契約の変更範囲で作業しています。完了後に検証します。';
if(v.status==='verifying')return '契約で定めた検証を実行しています。結果を確認するまで、成果の受入を待ちます。';
if(v.status==='accepted')return 'この版は受入済みです。レビューで受入内容を確認できます。';
if(v.status==='cancelled')return '待機中の開始要求を取り消しました。続ける場合は、統括に新しい契約案を依頼してください。';
return '検証結果: '+(({passed:'合格',failed:'不合格'})[v.verificationOutcome]??'未取得')+'。AIの完了宣言は人間受入にしません。';
}
function render(v){const key=JSON.stringify(v)+':'+busy;if(key===lastRenderKey)return;lastRenderKey=key;const previous=current;current=v;const v2=isV2Task(v),research=v.taskMode==='read_only_research',worker=v2?null:(research?v.luna:v.sol),assignee=v2?pinnedProfileLabel('coordinator',v.roleProfiles?.coordinator)+' → '+pinnedProfileLabel('implementer',v.roleProfiles?.implementer):v.astra.model+' / '+v.astra.effort+' → '+(research?'Luna ':'Sol ')+(v.workerProfileSelection?.model??worker?.model??'不明')+' / '+(v.workerProfileSelection?.effort??worker?.effort??'不明');$('scope-heading').textContent=research?'参照範囲':'変更範囲';$('work-step-label').textContent=research?'計画・調査':'計画・実装';$('start').textContent=research?'契約を確認して調査':'契約を確認して実行';if(!previous||previous.id!==v.id||previous.canStart!==v.canStart)$('contract').open=v.canStart;$('title').textContent=v.title+(v.resultRevisionCount?'・修正版 '+v.resultRevisionCount:'');$('objective').textContent=v.objective;$('details').replaceChildren();for(const [k,val] of [['プロジェクト',v.project],['Task・版',v.taskId+' v'+v.version],['基準SHA',v.baseSha],['checkout',v.checkout],['担当',assignee],...(v.lunaPolicy?[['調査の設定',v.workerProfileSelection?(v.workerProfileSelection.source==='approved-policy'?'適用版 '+v.workerProfileSelection.policyId:'既定の設定を使用'):'承認済みの設定が適用できる場合に使用。開始時に固定します。']]:[])]){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=k;dd.textContent=val;$('details').append(dt,dd)}list('paths',v.allowedPaths);list('out',v.outOfScope);list('invariants',v.invariants);renderApprovals(v.approvals);list('acceptance',v.acceptance);list('verification',v.verification);$('status').textContent=statusLabel(v,research)+(v.stopRequested?'・停止要求済み':'');$('attempts').textContent=v.attempts.map(a=>a.role+' '+a.model+' '+a.state+'\n入力 '+(a.usage?.inputTokens??'不明')+' / 出力 '+(a.usage?.outputTokens??'不明')+' / 金額不明').join('\n\n');$('limits').textContent=taskExplanation(v);const diagnostic=$('task-diagnostic');if(!previous||previous.id!==v.id||previous.error!==v.error)diagnostic.open=false;diagnostic.hidden=!v.error;$('task-diagnostic-text').textContent=v.error??'';$('runs').disabled=busy;$('review-link').hidden=!v.reviewId;$('review-link').href='/reviews?case='+encodeURIComponent(v.reviewId??'');$('start').disabled=busy||!v.canStart;$('start').hidden=!v.canStart;$('stop').disabled=busy||!v.canStop||v.stopRequested;
renderModelSettings(v);renderRevisionCandidateState();renderRevisionPublicationState();renderOwnerRecovery();$('task-detail').hidden=false;$('project').textContent=v.project;$('refresh').disabled=busy;$('stop').hidden=!v.canStop&&!v.stopRequested;
$('application-link').hidden=busy||!v2||v.live||isFinalizing(v)||v.status!=='accepted';$('application-link').href='/task-application?run='+encodeURIComponent(v.id);
$('correction-link').hidden=busy||!v.canCorrectModel||!v.reviewId||v.status!=='quality_issue'||!!v.acceptedBy;$('correction-link').href='/task-correction?run='+encodeURIComponent(v.id);
$('request-origin').textContent=v.requestedBy?.kind==='master'?'起動元: 統括から委任':v.requestedBy?.kind==='browser'?'起動元: 利用者がTask画面から開始':v.status==='not_started'?'':'起動元: 過去の記録では未記録';$('request-origin').hidden=!$('request-origin').textContent;
const sourceKey=JSON.stringify([v.id,v.requestedBy]);if(!busy&&sourceKey!==originKey){originKey=sourceKey;void loadOrigins(v.id,sourceKey)}
const waiting=v.live&&v.executionPhase==='waiting_for_worker';if(waiting)$('status').textContent='計画完了・作業枠を待っています'+(v.stopRequested?'・停止要求済み':'');
const flagged=['blocked','needs_reconciliation','failed','preflight_failed','review_revoked','artifact_changed','quality_issue'].includes(v.status);$('state-chip').textContent=flagged?'確認が必要':v.acceptedBy?'受入済み':waiting?'作業枠待ち':v.status==='queued'?'開始待ち':v.live?'実行中':v.status==='ready_for_review'?(v2&&!v.reviewId?'機械検証済み':'レビュー待ち'):statusLabel(v,research);$('state-chip').className='md-chip '+(flagged?'md-chip-warning':v.acceptedBy?'md-chip-success':'');
const step=isFinalizing(v)?2:{not_started:0,queued:0,planning:1,ready_for_worker:1,working:1,verifying:2,ready_for_review:3,verified:3,accepted:4,review_revoked:3,quality_issue:3,artifact_changed:2}[v.status];for(const s of document.querySelectorAll('[data-step]')){s.classList.toggle('current',Number(s.dataset.step)===step);s.classList.toggle('done',step!==undefined&&Number(s.dataset.step)<step);if(Number(s.dataset.step)===step)s.setAttribute('aria-current','step');else s.removeAttribute('aria-current');}
$('attempts').replaceChildren();for(const a of v.attempts){const row=document.createElement('div'),copy=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('small'),chip=document.createElement('span');row.className='md-list-item';copy.className='md-list-copy';title.textContent=roleLabel(a.role)+' · '+a.model;meta.textContent='入力 '+(a.usage?.inputTokens??'不明')+' / 出力 '+(a.usage?.outputTokens??'不明')+' / 金額不明';chip.className='md-chip';chip.textContent=({completed:'完了',running:'実行中',started:'開始',failed:'失敗',interrupted:'中断'})[a.state]||a.state;copy.append(title,meta);row.append(copy,chip);$('attempts').append(row)}
for(const b of $('run-list').querySelectorAll('button')){b.disabled=busy;b.setAttribute('aria-current',String(b.dataset.run===v.id));}
$('preflight-section').hidden=!v.canInspectPreflight;$('inspect-preflight').disabled=busy;renderPreflight();
if(v.preflightClosed){$('status').textContent='開始要求を終了しました';$('state-chip').textContent='未実行・終了済み';}
$('preflight-proof-held').hidden=!v.preflightCloseHeld;$('reconciliation-section').hidden=v.status!=='needs_reconciliation'||v.preflightCloseHeld||v.canInspectReconciliation===false;$('inspect-reconciliation').disabled=busy||v.canInspectReconciliation===false;renderReconciliation();
if(isFinalizing(v)){
$('status').textContent='結果を保存しています';$('state-chip').textContent='結果を保存しています';$('state-chip').className='md-chip';
for(const id of ['start','stop','review-link','application-link','correction-link','preflight-section','reconciliation-section','revision-candidates-section','revision-publication-recovery','owner-recovery-surface','approval-section'])$(id).hidden=true;
for(const id of ['start','stop','recover-owner','owner-recovery-confirm','abandon-revision-candidate','complete-revision-publication','revision-publication-confirm','inspect-preflight','inspect-reconciliation'])$(id).disabled=true;
}
}
let candidateItems=[],candidateCatalog=null,candidateNext=null,candidateLoading=false,candidateGeneration=0,selectedCandidate=null;
const candidateReasons=new Map();
const candidateReasonKey=c=>JSON.stringify([current?.id,current?.configSha256,c.requestId]);
function resetRevisionCandidates(){candidateGeneration++;candidateItems=[];candidateCatalog=null;candidateNext=null;candidateLoading=false;selectedCandidate=null;$('revision-candidates-list').replaceChildren();$('revision-candidate-confirmation').hidden=true;$('revision-candidates-error').textContent='';$('revision-candidates-status').textContent='';$('more-revision-candidates').hidden=true;}
function renderRevisionCandidateState(){const enabled=!isFinalizing(current)&&current?.canManageRevisionCandidates===true;$('revision-candidates-section').hidden=!enabled;$('load-revision-candidates').disabled=busy||candidateLoading;$('more-revision-candidates').disabled=busy||candidateLoading;$('revision-candidate-reason').disabled=busy;$('revision-candidate-confirm').disabled=busy;$('cancel-revision-candidate').disabled=busy;
const reason=$('revision-candidate-reason').value?.trim()||'';$('abandon-revision-candidate').disabled=!enabled||busy||candidateLoading||!selectedCandidate?.canAbandon||!$('revision-candidate-confirm').checked||!reason||reason.length>2000;for(const b of $('revision-candidates-list').querySelectorAll('button'))b.disabled=busy||candidateLoading;}
function showRevisionCandidate(candidate){if(busy||candidateLoading||!candidate.canAbandon)return;selectedCandidate=candidate;$('revision-candidate-title').textContent='修正 '+candidate.revision+'・検証 '+candidate.checkAttempt+' を放棄';$('revision-candidate-reason').value=candidate.reason??candidateReasons.get(candidateReasonKey(candidate))??'';$('revision-candidate-reason').readOnly=candidate.reason!==null;$('revision-candidate-confirm').checked=false;$('revision-candidate-confirmation').hidden=false;renderRevisionCandidateState();$('revision-candidate-title').focus();}
function renderRevisionCandidates(){const target=$('revision-candidates-list');target.replaceChildren();for(const c of candidateItems){const card=document.createElement('div'),copy=document.createElement('div'),title=document.createElement('strong'),note=document.createElement('small'),chip=document.createElement('span');card.className='md-list-item';copy.className='md-list-copy';title.textContent=c.revision===null?'候補の照合が必要':'修正 '+c.revision+'・検証 '+c.checkAttempt;note.textContent=c.note;chip.className='md-chip '+(c.status==='needs_reconciliation'?'md-chip-warning':'');chip.textContent=({queued:'開始待ち',validated:'検証済み',failed:'検証失敗',abandoned:'放棄済み',needs_reconciliation:'照合が必要'})[c.status]||'照合が必要';copy.append(title,note);card.append(copy,chip);if(c.canAbandon){const button=document.createElement('button');button.className='md-text';button.textContent=c.reason!==null?'終了処理を確認':'放棄を確認';button.onclick=()=>showRevisionCandidate(c);card.append(button);}target.append(card);}
$('more-revision-candidates').hidden=candidateNext===null;$('revision-candidates-status').textContent=candidateItems.length?candidateItems.length+'件の候補を確認しました。状態は確認時点のものです。':'修正候補はありません。';if(selectedCandidate){const latest=candidateItems.find(c=>c.requestId===selectedCandidate.requestId);if(!latest?.canAbandon){selectedCandidate=null;$('revision-candidate-confirmation').hidden=true;}else showRevisionCandidate(latest);}renderRevisionCandidateState();}
async function loadRevisionCandidates(more=false){if(!current?.canManageRevisionCandidates||busy||candidateLoading||more&&candidateNext===null)return;const run=current.id,config=current.configSha256,generation=candidateGeneration;candidateLoading=true;renderRevisionCandidateState();$('revision-candidates-error').textContent='';$('revision-candidates-status').textContent='候補を照合しています…';
try{const params=new URLSearchParams({configSha256:config,offset:String(more?candidateNext:0)});if(more)params.set('catalogSha256',candidateCatalog);const page=await api('/api/tasks/'+encodeURIComponent(run)+'/revision-candidates?'+params);if(generation!==candidateGeneration||current?.id!==run||current?.configSha256!==config)return;if(page.runId!==run||page.configSha256!==config)throw Error('候補の対象が変わりました。');candidateItems=more?candidateItems.concat(page.items):page.items;candidateCatalog=page.catalogSha256;candidateNext=page.nextOffset;candidateLoading=false;renderRevisionCandidates();}
catch(e){if(generation===candidateGeneration&&current?.id===run){$('revision-candidates-error').textContent=e.message;$('revision-candidates-status').textContent='状態を確定できません。候補を確認し直してください。';}}
finally{if(generation===candidateGeneration){candidateLoading=false;renderRevisionCandidateState();}}}
async function abandonRevisionCandidate(){if($('abandon-revision-candidate').disabled||!current||!selectedCandidate||busy)return;const run=current.id,config=current.configSha256,candidate=selectedCandidate,generation=candidateGeneration,reason=$('revision-candidate-reason').value.trim();candidateReasons.set(candidateReasonKey(candidate),reason);busy=true;clearTimeout(timer);render(current);
try{await api('/api/tasks/'+encodeURIComponent(run)+'/abandon-revision-candidate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({configSha256:config,candidateId:candidate.requestId,reason})});if(generation!==candidateGeneration||current?.id!==run)return;selectedCandidate=null;$('revision-candidate-confirmation').hidden=true;$('revision-candidates-error').textContent='';busy=false;await loadRevisionCandidates();void loadCapacity();}
catch(e){if(generation===candidateGeneration&&current?.id===run){$('revision-candidate-confirm').checked=false;$('revision-candidates-error').textContent=e.message+' 候補を確認し、保存済みの判断を確認してください。';}}
finally{busy=false;if(current)render(current);timer=setTimeout(load,3000);}}
$('load-revision-candidates').onclick=()=>loadRevisionCandidates();$('more-revision-candidates').onclick=()=>loadRevisionCandidates(true);$('abandon-revision-candidate').onclick=abandonRevisionCandidate;
$('revision-candidate-reason').oninput=()=>{if(selectedCandidate)candidateReasons.set(candidateReasonKey(selectedCandidate),$('revision-candidate-reason').value);renderRevisionCandidateState();};$('revision-candidate-confirm').onchange=renderRevisionCandidateState;
$('cancel-revision-candidate').onclick=()=>{selectedCandidate=null;$('revision-candidate-confirmation').hidden=true;renderRevisionCandidateState();};
let revisionPublicationRun=null,revisionPublicationEntries=[],revisionPublicationCatalogSha256=null,revisionPublicationNextOffset=null,revisionPublicationConfigSha256=null,revisionPublicationSelected=null,revisionPublicationLoading=false,revisionPublicationPublishing=false,revisionPublicationNeedsRead=true,revisionPublicationReadInvalidated=false,revisionPublicationEnabled=null,revisionPublicationGeneration=0;
const revisionPublicationStatusLabels={prepared:'確認待ち',superseded:'別の候補を採用済み',repairable:'復旧できます',published:'保存済み',needs_reconciliation:'照合が必要'};
const revisionPublicationInspectionStatuses=new Set(['repairable','published']);
function revisionPublicationTargetLabel(kind){return kind==='review'?'Review':'Task'}
function revisionPublicationStatusLabel(status){return revisionPublicationStatusLabels[status]||'状態を確認できません'}
function revisionPublicationBytes(value){return Number.isFinite(value)?String(value)+' bytes':'サイズ不明'}
function revisionPublicationTargetState(target){if(!Number.isFinite(target.partialBytes)||!Number.isFinite(target.bytesToAppend))return '状態を確認できません';return target.partialBytes>0||target.bytesToAppend>0?'保存途中・残りを追記':'保存済み'}
function revisionPublicationErrorMessage(error){return error instanceof Error&&error.message?error.message:'保存の状態を確認できませんでした。'}
function revisionPublicationCanSelect(entry){const inspection=entry?.inspection;return Boolean(entry&&['repairable','published'].includes(entry.status)&&inspection&&inspection.schema==='negi-task-revision-publication-repair-inspection/1'&&inspection.runId===revisionPublicationRun&&inspection.adoptionRequestId===entry.adoptionRequestId&&inspection.status===entry.status&&revisionPublicationInspectionStatuses.has(inspection.status)&&typeof inspection.previewSha256==='string'&&inspection.previewSha256)}
function clearRevisionPublicationSelection(){revisionPublicationSelected=null;$('revision-publication-confirm').checked=false;$('revision-publication-detail').hidden=true;$('revision-publication-panels').dataset.mobileView='list';$('revision-publication-targets').replaceChildren();$('revision-publication-facts').replaceChildren();$('revision-publication-held').replaceChildren();$('revision-publication-summary').textContent='';}
function invalidateRevisionPublicationRead(message){revisionPublicationEntries=[];revisionPublicationCatalogSha256=null;revisionPublicationNextOffset=null;revisionPublicationConfigSha256=null;revisionPublicationNeedsRead=true;revisionPublicationReadInvalidated=true;revisionPublicationEnabled=null;clearRevisionPublicationSelection();$('revision-publication-error').textContent=message||'';$('revision-publication-status').textContent=message?'保存の状態を読み直してください。':'保存の状態を確認してから続けてください。';}
function resetRevisionPublication(run=null){revisionPublicationGeneration++;revisionPublicationRun=run||null;revisionPublicationLoading=false;revisionPublicationPublishing=false;revisionPublicationNeedsRead=true;revisionPublicationReadInvalidated=false;revisionPublicationEnabled=null;revisionPublicationEntries=[];revisionPublicationCatalogSha256=null;revisionPublicationNextOffset=null;revisionPublicationConfigSha256=null;clearRevisionPublicationSelection();$('revision-publication-error').textContent='';$('revision-publication-status').textContent='保存状態は未確認です。必要な場合に確認できます。';renderRevisionPublicationState();}
function renderRevisionPublicationList(){const target=$('revision-publication-list');target.replaceChildren();for(const entry of revisionPublicationEntries){const row=document.createElement('div'),copy=document.createElement('div'),title=document.createElement('strong'),note=document.createElement('small'),chip=document.createElement('span'),button=document.createElement('button');row.className='md-list-item';copy.className='md-list-copy';title.textContent=entry.revision===null?'保存された進捗':'修正版 '+entry.revision+' の保存';note.textContent=entry.note||revisionPublicationStatusLabel(entry.status);chip.className='md-chip '+(['needs_reconciliation','prepared'].includes(entry.status)?'md-chip-warning':'');chip.textContent=revisionPublicationStatusLabel(entry.status);copy.append(title,note);button.className='md-text';const selectable=revisionPublicationCanSelect(entry);button.disabled=!selectable||revisionPublicationLoading||revisionPublicationPublishing||busy||isFinalizing(current);button.textContent=selectable?(revisionPublicationSelected?.adoptionRequestId===entry.adoptionRequestId?'選択中':entry.inspection.status==='published'?'保存結果を再確認':'この保存を確認'):(entry.status==='published'?'保存結果を再確認できません':'確認できません');if(selectable)button.onclick=()=>selectRevisionPublication(entry);row.append(copy,chip,button);target.append(row)}}
function renderRevisionPublicationDetail(){const entry=revisionPublicationSelected,inspection=entry?.inspection;const valid=Boolean(entry&&inspection&&revisionPublicationInspectionStatuses.has(inspection.status));$('revision-publication-detail').hidden=!valid;if(!valid){$('revision-publication-confirm').disabled=true;$('complete-revision-publication').disabled=true;return;}const published=inspection.status==='published';const targets=Array.isArray(inspection.targets)?inspection.targets.filter(target=>target&&['task','review'].includes(target.kind)):[];const labels=targets.map(target=>revisionPublicationTargetLabel(target.kind));const summaryTargets=labels.length?labels.join('と'):'ReviewとTask';$('revision-publication-detail-title').textContent=published?'保存結果を再確認':'修正版の保存を復旧';$('revision-publication-summary').textContent=published?'保存済みの'+summaryTargets+'の結果を再確認します。':'保存済みの'+summaryTargets+'の進捗を復旧します。';$('revision-publication-targets').replaceChildren();for(const target of targets){const item=document.createElement('li'),title=document.createElement('strong'),meta=document.createElement('small');item.className='md-list-item';title.textContent=revisionPublicationTargetLabel(target.kind);meta.textContent=revisionPublicationTargetState(target);item.append(title,meta);$('revision-publication-targets').append(item)}keyValues('revision-publication-facts',targets.map(target=>[revisionPublicationTargetLabel(target.kind),'確認 '+revisionPublicationBytes(target.observedBytes)+' / 完了記録 '+revisionPublicationBytes(target.completeBytes)+' / 途中 '+revisionPublicationBytes(target.partialBytes)+' / 追記 '+revisionPublicationBytes(target.bytesToAppend)]));list('revision-publication-held',entry.note&&entry.status!=='repairable'&&entry.status!=='published'?[entry.note]:[]);$('revision-publication-held').hidden=!entry.note||entry.status==='repairable'||entry.status==='published';$('revision-publication-confirm-label').textContent=published?'保存結果を確認し、復旧を完了する':'保存済みの進捗を確認し、保存を復旧する';$('revision-publication-confirm').disabled=busy||isFinalizing(current)||revisionPublicationLoading||revisionPublicationPublishing||!inspection.configSha256&&!revisionPublicationConfigSha256||!inspection.previewSha256;$('complete-revision-publication').textContent=published?'反映を確認':'保存の復旧を完了';$('complete-revision-publication').disabled=busy||isFinalizing(current)||revisionPublicationLoading||revisionPublicationPublishing||!$('revision-publication-confirm').checked||$('revision-publication-confirm').disabled;}
function renderRevisionPublicationState(){const available=!isFinalizing(current)&&Boolean(revisionPublicationRun),unavailable=revisionPublicationEnabled===false;$('revision-publication-recovery').hidden=!available;$('inspect-revision-publications').disabled=!available||unavailable||busy||revisionPublicationLoading||revisionPublicationPublishing;$('more-revision-publications').hidden=!available||unavailable||revisionPublicationNextOffset===null||revisionPublicationEntries.length>=100;$('more-revision-publications').disabled=busy||revisionPublicationLoading||revisionPublicationPublishing;$('revision-publication-state').textContent=!available?'未選択':unavailable?'利用できません':revisionPublicationPublishing?'保存中…':revisionPublicationLoading?'確認中…':revisionPublicationNeedsRead?(revisionPublicationReadInvalidated?'再確認が必要':'未確認'):revisionPublicationEntries.length?revisionPublicationEntries.length+'件を確認済み':'確認済み・該当なし';renderRevisionPublicationList();renderRevisionPublicationDetail();}
function selectRevisionPublication(entry){if(busy||revisionPublicationLoading||revisionPublicationPublishing||!revisionPublicationCanSelect(entry))return;revisionPublicationSelected=entry;$('revision-publication-confirm').checked=false;$('revision-publication-panels').dataset.mobileView='detail';renderRevisionPublicationState();$('revision-publication-detail-title').focus();}
async function loadRevisionPublicationRepairs(more=false){const run=revisionPublicationRun||$('runs').value;if(!run||revisionPublicationLoading||revisionPublicationPublishing||more&&revisionPublicationNextOffset===null)return;const generation=revisionPublicationGeneration,offset=more?revisionPublicationNextOffset:0;if(!more){revisionPublicationEntries=[];revisionPublicationCatalogSha256=null;revisionPublicationNextOffset=null;revisionPublicationConfigSha256=null;revisionPublicationEnabled=null;revisionPublicationNeedsRead=true;clearRevisionPublicationSelection();}$('revision-publication-error').textContent='';$('revision-publication-status').textContent='保存の状態を確認しています…';revisionPublicationLoading=true;renderRevisionPublicationState();try{const params=new URLSearchParams({offset:String(offset)});if(more&&revisionPublicationCatalogSha256)params.set('catalogSha256',revisionPublicationCatalogSha256);const page=await api('/api/tasks/'+encodeURIComponent(run)+'/revision-publication-repairs?'+params);if(generation!==revisionPublicationGeneration||revisionPublicationRun!==run)return;if(page?.schema!=='negi-task-revision-publication-repairs/1'||page.runId!==run||page.offset!==offset||typeof page.enabled!=='boolean'||!Array.isArray(page.entries)||page.entries.length>20)throw Error('保存の状態を確認できません。');const incoming=page.entries;if((page.nextOffset!==null&&(!Number.isInteger(page.nextOffset)||page.nextOffset<=offset||page.nextOffset>100))||incoming.length+(more?revisionPublicationEntries.length:0)>100||!page.enabled&&incoming.length)throw Error('保存の件数を確認できません。');for(const entry of incoming){if(!entry||typeof entry.adoptionRequestId!=='string'||!['prepared','superseded','repairable','published','needs_reconciliation'].includes(entry.status))throw Error('保存の状態を確認できません。');}revisionPublicationEnabled=page.enabled;revisionPublicationEntries=more?revisionPublicationEntries.concat(incoming):incoming;revisionPublicationCatalogSha256=typeof page.catalogSha256==='string'?page.catalogSha256:null;revisionPublicationNextOffset=page.nextOffset;revisionPublicationConfigSha256=typeof page.configSha256==='string'?page.configSha256:null;revisionPublicationNeedsRead=false;revisionPublicationReadInvalidated=false;$('revision-publication-status').textContent=!page.enabled?'この保存の復旧は現在利用できません。':revisionPublicationEntries.length?revisionPublicationEntries.length+'件の保存を確認しました。状態は確認時点のものです。':'復旧が必要な保存はありません。';}catch(error){if(generation===revisionPublicationGeneration&&revisionPublicationRun===run)invalidateRevisionPublicationRead(revisionPublicationErrorMessage(error));}finally{if(generation===revisionPublicationGeneration){revisionPublicationLoading=false;renderRevisionPublicationState();}}}
async function completeRevisionPublication(){const entry=revisionPublicationSelected,inspection=entry?.inspection;if(busy||revisionPublicationLoading||revisionPublicationPublishing||!entry||!inspection||!revisionPublicationCanSelect(entry)||$('revision-publication-confirm').disabled||!$('revision-publication-confirm').checked)return;const run=revisionPublicationRun,generation=revisionPublicationGeneration,configSha256=inspection.configSha256||revisionPublicationConfigSha256,previewSha256=inspection.previewSha256;if(!run||!configSha256||!previewSha256)return;revisionPublicationPublishing=true;clearTimeout(timer);$('revision-publication-status').textContent='保存を復旧しています…';renderRevisionPublicationState();try{const value=await api('/api/tasks/'+encodeURIComponent(run)+'/repair-revision-publication',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({configSha256,adoptionRequestId:entry.adoptionRequestId,previewSha256})});if(generation!==revisionPublicationGeneration||revisionPublicationRun!==run||revisionPublicationSelected?.adoptionRequestId!==entry.adoptionRequestId)return;if(value?.adoptionRequestId!==entry.adoptionRequestId||value.status!=='published'||value.modelTurnStarted!==false||value.checksRerun!==false)throw Error('保存結果を確認できません。');revisionPublicationPublishing=false;revisionPublicationNeedsRead=true;revisionPublicationReadInvalidated=true;clearRevisionPublicationSelection();$('revision-publication-error').textContent='';$('revision-publication-status').textContent='保存の復旧が完了しました。最新の状態を確認しています。';renderRevisionPublicationState();await loadRevisionPublicationRepairs(false);void load();}catch(error){if(generation===revisionPublicationGeneration&&revisionPublicationRun===run){invalidateRevisionPublicationRead(revisionPublicationErrorMessage(error)+' 保存の状態を読み直してから、必要ならもう一度確認してください。');}}finally{if(generation===revisionPublicationGeneration){revisionPublicationPublishing=false;renderRevisionPublicationState();timer=setTimeout(load,3000);}}}
function resetRevisionPublicationForSelection(run){if(revisionPublicationRun!==run)resetRevisionPublication(run);else {renderRevisionPublicationState();renderOwnerRecovery();}}
$('inspect-revision-publications').onclick=()=>loadRevisionPublicationRepairs();$('more-revision-publications').onclick=()=>loadRevisionPublicationRepairs(true);$('complete-revision-publication').onclick=completeRevisionPublication;$('revision-publication-confirm').onchange=renderRevisionPublicationState;$('back-revision-publication').onclick=()=>{clearRevisionPublicationSelection();renderRevisionPublicationState();};
function keyValues(target,rows){$(target).replaceChildren();for(const [label,value] of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value??'未取得';$(target).append(dt,dd)}}
let preflight=null,preflightInspectionId=null,preflightCloseId=null;
function resetPreflight(){preflight=null;preflightInspectionId=null;preflightCloseId=null;$('preflight-confirm').checked=false;$('preflight-error').textContent='';$('preflight-preview').hidden=true;}
function renderPreflight(){const r=preflight;$('preflight-preview').hidden=!r;if(!r)return;const d=r.dossier;
$('preflight-summary').textContent=(r.pendingCloseRequestId?'保存された終了判断を確認しています':'確認時刻: '+new Date(r.observedAt).toLocaleString())+'。状態が変わると終了を保留します。';
keyValues('preflight-facts',[['開始要求',d.requestId],['要求時刻',new Date(d.requestedAt).toLocaleString()],['実行の登録・履歴','なし'],['実行用フォルダー',d.outputFiles.length?'記録あり・照合が必要':'記録なし'],['基準と現在の版',d.checkout.head===current?.baseSha?'一致':'変更あり']]);
list('preflight-paths',d.checkout.changedPaths.length?d.checkout.changedPaths:['変更されたファイルはありません']);list('preflight-held',r.heldReasons);$('preflight-held').hidden=!r.heldReasons.length;
$('preflight-confirm').disabled=busy||!r.canClose;$('close-preflight').disabled=busy||!r.canClose||!$('preflight-confirm').checked;}
async function preflightAction(close){if(!current||busy||close&&(!preflight?.canClose||!$('preflight-confirm').checked))return;const selected=current.id;busy=true;render(current);clearTimeout(timer);
try{const extra=close?{requestId:preflightCloseId||(preflightCloseId=preflight.pendingCloseRequestId||id()),inspectionId:preflight.inspectionId,dossierSha256:preflight.dossierSha256}:{requestId:preflightInspectionId||(preflightInspectionId=id())};
const value=await api('/api/tasks/'+encodeURIComponent(selected)+'/'+(close?'close-preflight':'inspect-preflight'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({configSha256:current.configSha256,...extra})});if(selected!==$('runs').value)return;
if(close){resetPreflight();render(value);$('status').focus();void loadCapacity();}else{preflight=value;preflightInspectionId=null;preflightCloseId=value.pendingCloseRequestId;$('preflight-confirm').checked=false;renderPreflight();$('preflight-title').focus();}$('preflight-error').textContent='';}
catch(e){if(close&&preflight){preflight.canClose=false;preflight.heldReasons=['終了判断の記録と現在の差分を再確認してください。'];$('preflight-confirm').checked=false;}$('preflight-error').textContent=e.message;}
finally{busy=false;if(current)render(current);timer=setTimeout(load,3000)}}
$('inspect-preflight').onclick=()=>preflightAction(false);$('close-preflight').onclick=()=>preflightAction(true);$('preflight-confirm').onchange=renderPreflight;
function renderReconciliation(){const r=reconciliation;$('reconciliation-preview').hidden=!r;if(!r)return;const d=r.dossier;
$('reconciliation-summary').textContent=(r.pendingCloseRequestId?'前の終了判断の記録を確認してください。':'確認時刻: '+new Date(r.observedAt).toLocaleString())+'。最新の差分が変わっている場合は終了を保留します。';
keyValues('reconciliation-facts',[['担当',roleLabel(d.attempt.role)],['保存された実行',({completed:'完了',failed:'失敗',interrupted:'中断',inProgress:'実行中'})[d.provider?.status]??'終了を確認できません'],['元のプロセス',({finished:'所有する処理は終了済み',dead:'所有するプロセスの終了を確認',live:'終了を確認できません',missing:'所有記録なし',unknown:'照合できません'})[d.owner.status]],['成果ファイル',({present:'保存済み・'+d.artifact.bytes+' bytes',absent:'未保存',unsafe:'安全に読めません'})[d.artifact.state]],['実行枠',d.scheduler.entry.phase==='planning'?'計画':d.scheduler.entry.phase==='waiting_for_worker'?'作業待ち':'作業'],['基準と現在の版',d.checkout.head===d.contract.baseSha?'基準の版と一致':'基準から変更あり']]);
list('reconciliation-paths',d.checkout.changedPaths.length?d.checkout.changedPaths:['変更されたファイルはありません']);$('reconciliation-scope').textContent=d.checkout.outsideAllowedPaths.length?'契約の範囲外: '+d.checkout.outsideAllowedPaths.join('、'):'表示した差分は契約の範囲内です。';
keyValues('reconciliation-identities',[['Task・版',d.contract.vaultId+' v'+d.contract.version],['実行',d.runId],['試行',d.attempt.id],['会話',d.attempt.threadId],['ターン',d.attempt.turnId],['最終記録',d.ledger.lastKey],['照合記録',r.dossierSha256]]);
list('reconciliation-approvals',d.approvals.length?['全'+d.approvalSummary.count+'件'+(d.approvalSummary.omitted?'・直近100件を表示':'')].concat(d.approvals.map(a=>a.operation+' / '+a.target+(a.targetTruncated?'…（冒頭のみ・対象SHA256 '+a.targetSha256+'）':'')+' / '+({allow:'許可',deny:'拒否',pending:'未決定',discarded:'終了により無効'})[a.decision])):['操作の許可記録はありません']);list('reconciliation-held',r.heldReasons);$('reconciliation-held').hidden=!r.heldReasons.length;$('reconciliation-confirm').disabled=busy||!r.canClose;$('close-reconciliation').disabled=busy||!r.canClose||!$('reconciliation-confirm').checked;
}
async function reconciliationAction(close){if(!current||busy||current.status!=='needs_reconciliation'||(close&&(!reconciliation?.canClose||!$('reconciliation-confirm').checked)))return;busy=true;render(current);clearTimeout(timer);const selected=current.id;
try{const extra=close?{requestId:closeRequestId||(closeRequestId=reconciliation.pendingCloseRequestId||id()),inspectionId:reconciliation.inspectionId,dossierSha256:reconciliation.dossierSha256}:{requestId:inspectionRequestId||(inspectionRequestId=id())};const value=await api('/api/tasks/'+encodeURIComponent(selected)+'/'+(close?'close-reconciliation':'inspect-reconciliation'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({configSha256:current.configSha256,...extra})});if(selected!==$('runs').value)return;
if(close){reconciliation=null;closeRequestId=null;inspectionRequestId=null;$('reconciliation-confirm').checked=false;render(value);$('status').focus();void loadCapacity();}else{reconciliation=value;inspectionRequestId=null;closeRequestId=value.pendingCloseRequestId;$('reconciliation-confirm').checked=false;renderReconciliation();$('reconciliation-title').focus();}$('reconciliation-error').textContent='';}
catch(e){if(close&&reconciliation){reconciliation.canClose=false;reconciliation.heldReasons=['終了判断の状態を再度確認してください。'];$('reconciliation-confirm').checked=false;}$('reconciliation-error').textContent=e.message+(close?' 保存された実行を再度確認してください。':'');}
finally{busy=false;if(current)render(current);timer=setTimeout(load,3000)}}
$('inspect-reconciliation').onclick=()=>reconciliationAction(false);$('close-reconciliation').onclick=()=>reconciliationAction(true);$('reconciliation-confirm').onchange=renderReconciliation;
function renderApprovals(items){$('approval-section').hidden=!items.length;$('approvals').replaceChildren();for(const item of items){const card=document.createElement('div'),title=document.createElement('p'),target=document.createElement('pre'),expiry=document.createElement('p'),row=document.createElement('div');title.textContent=item.operation.includes('commandExecution')?'コマンド実行':'ファイル変更の許可';target.textContent=item.target;expiry.textContent='期限: '+new Date(item.expiresAt).toLocaleString()+(!item.targetKnown?'・対象情報が不足しているため許可できません':'');row.className='md-actions';for(const decision of ['deny','allow']){const button=document.createElement('button');button.className=decision==='allow'?'md-primary':'md-text';button.textContent=decision==='allow'?'この要求を許可':'この要求を拒否';button.disabled=busy||!item.canDecide||(decision==='allow'&&!item.targetKnown);button.onclick=()=>mutate('approval',{approvalId:item.id,approvalSha256:item.approvalSha256,decision});row.append(button)}card.append(title,target,expiry,row);$('approvals').append(card)}}
async function load(){clearTimeout(timer);if(!$('runs').value)return;const selected=$('runs').value;try{const value=await api('/api/tasks/'+encodeURIComponent(selected));if(value.id===$('runs').value){render(value);$('error').textContent=''}}catch(e){if(selected===$('runs').value){$('error').textContent=e.message;$('start').disabled=true;$('stop').disabled=true;}}finally{timer=setTimeout(load,3000)}}
async function mutate(action,extra={}){if(!current||busy)return;busy=true;render(current);clearTimeout(timer);try{const value=await api('/api/tasks/'+encodeURIComponent(current.id)+'/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:id(),configSha256:current.configSha256,...extra})});if(value.id===$('runs').value)render(value);$('error').textContent=''}catch(e){$('error').textContent=e.message;if(current)current.canStart=false;}finally{busy=false;if(current)render(current);timer=setTimeout(load,3000)}}
$('start').onclick=()=>mutate('start');$('stop').onclick=()=>mutate('stop');$('refresh').onclick=()=>{void loadCapacity();void loadRuns()};$('runs').onchange=()=>selectRun($('runs').value);
function selectRun(run,updateUrl=true){if(current?.id!==run)resetRevisionCandidates();resetPreflight();if(!runs.some(r=>r.id===run)){resetRevisionPublication(null);resetOwnerRecovery(null);clearOrigins();current=null;lastRenderKey=null;$('runs').selectedIndex=-1;$('task-detail').hidden=true;$('error').textContent='指定した作業が見つかりません。作業一覧から選んでください。';return;}resetRevisionPublicationForSelection(run);if(ownerRecoveryRun!==run)resetOwnerRecovery(run);void loadOwnerRecovery();clearOrigins();$('runs').value=run;if(current?.id!==run)current=null;lastRenderKey=null;reconciliation=null;inspectionRequestId=null;closeRequestId=null;$('reconciliation-confirm').checked=false;$('reconciliation-error').textContent='';$('task-detail').hidden=!current;$('start').disabled=true;$('stop').disabled=true;for(const b of $('run-list').querySelectorAll('button'))b.setAttribute('aria-current',String(b.dataset.run===run));if(updateUrl){const url=new URL(location.href);url.searchParams.set('run',run);history.replaceState({},'',url);}return load();}
function renderRunList(){$('run-list').replaceChildren();for(const r of runs){const b=document.createElement('button'),copy=document.createElement('span'),title=document.createElement('strong'),meta=document.createElement('small');b.className='md-list-item';b.dataset.run=r.id;copy.className='md-list-copy';title.textContent=r.title;meta.textContent=r.id;copy.append(title,meta);b.append(copy);b.onclick=()=>selectRun(r.id);$('run-list').append(b);}}
window.addEventListener('popstate',()=>selectRun(new URLSearchParams(location.search).get('run')||runs[0]?.id,false));
async function loadRuns(){
  if(busy)return;
  resetOwnerRecovery(null);busy=true;clearOrigins();clearTimeout(timer);if(current)render(current);$('refresh').disabled=true;
  try{
    runs=await api('/api/tasks');$('runs').replaceChildren();
    for(const r of runs){const option=document.createElement('option');option.value=r.id;option.textContent=r.title;$('runs').append(option)}
    renderRunList();for(const b of $('run-list').querySelectorAll('button'))b.disabled=true;
    $('runs').disabled=true;$('empty').hidden=Boolean(runs.length);
    if(!runs.length){resetRevisionPublication(null);resetOwnerRecovery(null);current=null;lastRenderKey=null;$('task-detail').hidden=true;$('error').textContent='';return;}
    const requested=new URLSearchParams(location.search).get('run');
    if(requested&&!runs.some(r=>r.id===requested)){resetRevisionPublication(null);resetOwnerRecovery(null);current=null;lastRenderKey=null;$('task-detail').hidden=true;$('error').textContent='指定した作業が見つかりません。作業一覧から選んでください。';$('runs').selectedIndex=-1;return;}
    await selectRun(requested||runs[0].id,false);
  }catch(e){current=null;lastRenderKey=null;$('task-detail').hidden=true;$('error').textContent=e.message;}
  finally{busy=false;if(current)render(current);else {renderRevisionPublicationState();renderOwnerRecovery();}$('refresh').disabled=false;$('runs').disabled=!runs.length;for(const b of $('run-list').querySelectorAll('button'))b.disabled=false;}
}
void loadCapacity();void loadRuns();
</script></body></html>`;
}
