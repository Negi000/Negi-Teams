import { task3ProjectFlowStyles, task3ProjectFlowScript } from "./task3ProjectFlow.ts";
import { task3WorkReturnStorage, task3WorkReturnStyles } from "./task3WorkReturn.ts";
import { negiPageStart } from "../../shared/material3.ts";
import { task3PlanningProjectId, task3PlanningRequestId } from "../../shared/task3Planning.ts";
import { task3LiveStageLabels, task3StartupFailureLabels } from "./task3LiveStage.ts";
import { task3StartHoldLabels } from "../../shared/task3MobileProgress.ts";
import { task3OperationLabels } from "../../shared/task3Operation.ts";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const styles = task3ProjectFlowStyles + task3WorkReturnStyles + String.raw`
.t3-page { max-width:1040px; }
.t3-state { min-height:24px; margin:0 0 20px; color:var(--md-on-surface-variant); }
.t3-state[data-tone=error],.t3-attention { color:var(--md-error); }
.t3-state[data-tone=success] { color:var(--md-primary); font-weight:700; }
.t3-connection { margin:0 0 8px; color:var(--md-on-surface-variant); overflow-wrap:anywhere; }
.t3-live-stage { margin:-12px 0 16px; overflow-wrap:anywhere; }
.t3-result-progress { margin:0 0 16px; padding:12px 14px; border:1px solid var(--md-outline-variant); border-radius:12px; overflow-wrap:anywhere; }
.t3-result-progress p { margin:4px 0; }
.t3-connection[data-connection=offline],.t3-connection[data-connection=unavailable],.t3-connection[data-connection=login] { color:var(--md-error); }
.t3-status-actions { margin-bottom:20px; }
.t3-card { padding:clamp(18px,3vw,30px); min-width:0; }
.t3-card h2 { margin:0 0 10px; }
.t3-card h3 { margin:26px 0 10px; }
.t3-contract-head { border-bottom:1px solid var(--md-outline-variant); padding-bottom:18px; }
.t3-contract-head h2 { overflow-wrap:anywhere; }
.t3-contract-head p { white-space:pre-line; overflow-wrap:anywhere; }
.t3-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; }
.t3-detail { min-width:0; padding:16px; border-radius:18px; background:var(--md-surface-low); }
.t3-recovery { margin:16px 0; overflow-wrap:anywhere; }
.t3-card .t3-recovery h3 { margin-top:0; }
.t3-detail h4 { margin:0 0 8px; font-size:15px; }
.t3-list { margin:0; padding-left:22px; }
.t3-list li { margin:7px 0; overflow-wrap:anywhere; white-space:pre-line; }
.t3-facts { display:grid; grid-template-columns:130px minmax(0,1fr); gap:7px 14px; margin:0; }
.t3-facts dt { color:var(--md-on-surface-variant); font-size:13px; }
.t3-facts dd { margin:0; overflow-wrap:anywhere; white-space:pre-line; }
.t3-steps { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; margin:22px 0; }
.t3-step { padding:10px 8px; text-align:center; border-radius:14px; background:var(--md-surface-high); color:var(--md-on-surface-variant); font-size:12px; }
.t3-step[data-current=true] { background:var(--md-primary-container); color:var(--md-on-primary-container); font-weight:700; }
.t3-actions { align-items:stretch; }
.t3-actions button { max-width:100%; white-space:normal; }
.t3-check { display:flex; align-items:flex-start; gap:12px; margin-top:22px; padding:12px 0; cursor:pointer; }
.t3-check input { flex:none; margin:3px 0 0; }
.t3-role { margin:12px 0; }
.t3-role h4 { margin:0 0 8px; overflow-wrap:anywhere; }
.t3-role .t3-facts { grid-template-columns:110px minmax(0,1fr); }
.t3-attention { padding:20px; border-radius:20px; background:var(--md-error-container); }
.t3-registered { border:2px solid var(--md-primary); }
.t3-review pre { overflow:auto; max-height:24rem; white-space:pre; padding:10px; background:var(--md-surface-low); }
.t3-review code { overflow-wrap:anywhere; }
#t3-publication { overflow-wrap:anywhere; }
#t3-publication h3 { margin-top:0; }
#t3-publication pre { max-height:24rem; overflow:auto; white-space:pre-wrap; padding:12px; background:var(--md-surface); border-radius:12px; }
#t3-publication a { display:inline-block; margin:4px 18px 4px 0; }
#t3-publication .t3-summary { color:var(--md-primary); font-weight:600; }
.t3-activity pre { overflow:auto; max-height:24rem; white-space:pre-wrap; overflow-wrap:anywhere; padding:10px; background:var(--md-surface-low); }
.t3-activity h4 { overflow-wrap:anywhere; }
.t3-activity li { margin:6px 0; overflow-wrap:anywhere; }
.t3-live { margin-top:16px; }
@media (max-width:760px) { .t3-grid { grid-template-columns:minmax(0,1fr); } }
@media (max-width:599px) {
  .t3-facts,.t3-role .t3-facts { grid-template-columns:minmax(0,1fr); gap:3px; }
  .t3-facts dd { margin-bottom:9px; }
  .t3-steps { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .t3-actions { flex-direction:column; }
  .t3-actions button { width:100%; }
}
@media (prefers-reduced-motion:reduce) {
  .t3-page *, .t3-page *::before, .t3-page *::after { animation:none!important; transition:none!important; scroll-behavior:auto!important; }
}
`;

/** Authenticated Task authoring and registration page. Mutations require explicit user actions. */
export function task3PlanPageHtml(id: string, dotsReviews = false, fileBridge = false, mobile = false, detail = false): string {
  const initialId = UUID.test(id) ? id : "";
  const start = negiPageStart("Task計画の確認", "task").replace("</head>", `<style>${styles}</style></head>`);
  return start + String.raw`
<div class="md-page-heading"><div><div class="md-eyebrow">TASK AUTHORING · V3</div><h1>${mobile?"Task":"Task計画を確認"}</h1><p>${mobile?"保存したTaskの内容と実行結果を確認できます。":"計画の準備、実行設定の承認、登録を段階ごとに確認します。"}</p></div></div>
<p><a href="/task-plans/v3">${mobile?"← ホーム":"自宅PCのTask3へ戻る"}</a></p>
<div id="t3-project-flow" class="project-flow" hidden></div>
<p id="t3-flow-next" hidden></p>
<section id="t3-work-note" class="t3-work-return" hidden aria-labelledby="t3-work-heading">
  <h2 id="t3-work-heading">引継ぎ</h2><p id="t3-work-summary"></p><p id="t3-work-warning" role="status" hidden></p>
  <nav aria-label="引継ぎの参照先"><a id="t3-work-conversation">元の依頼と会話</a><a id="t3-work-next"></a></nav>
  <button id="t3-work-adopt" class="md-tonal" type="button" hidden>この版を前回の作業として記憶</button>
  <details id="t3-handoff"><summary>引継ぎMarkdownを見る</summary><pre id="t3-work-markdown"></pre>
    <a id="t3-work-download" hidden>Markdownを保存</a></details>
</section>
${dotsReviews && initialId ? `<p><a href="/dots-reviews?task=${initialId}">Dotsのレビュー記録</a></p>` : ""}
${fileBridge && initialId ? `<p><a href="/file-bridge?task=${initialId}">File Bridgeの資料</a></p>` : ""}
${fileBridge && initialId ? `<p><a href="/file-bridge/from-task3?task=${initialId}">成果をFile Bridgeへ</a></p>` : ""}
<p id="t3-connection" class="t3-connection" role="status">自宅PCとの接続を確認しています。</p>
<p id="t3-last-confirmed" class="t3-connection" hidden></p>
<p id="t3-state" class="t3-state" role="status" aria-live="polite" data-tone="neutral">保存状態を読み込みます。</p>
<aside id="t3-conflict" hidden role="alert"><p id="t3-conflict-text" class="t3-attention"></p>
<a id="t3-conflict-link" href="/planning/development">正式な開発依頼で担当端末と進捗を確認</a></aside>
<p id="t3-live-stage" class="t3-live-stage" role="status" hidden></p>
<p id="t3-elapsed" class="t3-connection" hidden></p>
<div id="t3-result-progress" class="t3-result-progress" hidden><p id="t3-result-progress-copy" role="status"></p><p id="t3-result-progress-time" class="t3-connection"></p></div>
<div class="md-actions t3-actions t3-status-actions">
  <button id="t3-refresh" class="md-tonal" type="button">状態を更新</button>
  <button id="t3-pause" class="md-tonal" type="button" hidden>工程の区切りで一時停止</button>
  <button id="t3-stop" class="md-tonal" type="button" hidden>停止を要求</button>
  <a id="t3-login" class="md-tonal" href="/login?returnTo=${encodeURIComponent("/task-plans/v3?id=" + initialId)}" hidden>ログインし直す</a>
</div>
<section id="t3-attention" class="t3-attention" role="alert" hidden><strong>確認が必要です</strong><p>現在の状態を確認できません。登録や実行の操作は保留されています。「状態を更新」から確認してください。</p></section>
<section id="t3-content" class="md-surface t3-card t3-page" aria-labelledby="t3-title" hidden>
  <div class="t3-contract-head"><span id="t3-phase" class="md-chip"></span><h2 id="t3-title" tabindex="-1"></h2><p id="t3-objective"></p><a id="t3-planning-receipt" class="md-tonal" hidden>元の計画受付を開く</a> <a id="t3-planning-reuse" class="md-tonal" hidden>元の受付を参照して新しい計画を依頼</a></div>
  <section id="t3-recovery" class="t3-detail t3-recovery" aria-labelledby="t3-recovery-title" hidden>
    <h3 id="t3-recovery-title">実行結果の照合</h3><p id="t3-recovery-status"></p><p id="t3-recovery-exit"></p>
    <p id="t3-recovery-step" hidden></p><button id="t3-recovery-activity" class="md-tonal" type="button" aria-controls="t3-activity-output" hidden>対象工程の記録を開く</button>
  </section>
  <div class="t3-steps" aria-label="実行までの段階"><div id="t3-step-1" class="t3-step">1 · 準備</div><div id="t3-step-2" class="t3-step">2 · 実行設定</div><div id="t3-step-3" class="t3-step">3 · 登録</div><div id="t3-step-4" class="t3-step">4 · 実行</div></div>
  <div class="t3-grid">
    <section class="t3-detail"><h3>対象と範囲</h3><dl id="t3-project" class="t3-facts"></dl><h4>含める内容</h4><ul id="t3-in" class="t3-list"></ul><h4>含めない内容</h4><ul id="t3-out" class="t3-list"></ul><h4>変更するファイル</h4><ul id="t3-paths" class="t3-list"></ul></section>
    <section class="t3-detail"><h3>実行上限</h3><dl id="t3-limits" class="t3-facts"></dl><h4>参照した仕様</h4><ul id="t3-references" class="t3-list"></ul></section>
    <section id="t3-plan-panel" class="t3-detail" tabindex="-1"><h3>実行計画</h3><ol id="t3-plan" class="t3-list"></ol></section>
    <section class="t3-detail"><h3>合格条件</h3><ul id="t3-acceptance" class="t3-list"></ul></section>
    <section class="t3-detail"><h3>守る制約</h3><ul id="t3-invariants" class="t3-list"></ul></section>
    <section class="t3-detail"><h3>中断して確認する条件</h3><ul id="t3-escalation" class="t3-list"></ul></section>
    <section class="t3-detail"><h3>必要な検証</h3><ul id="t3-verification" class="t3-list"></ul></section>
    <section class="t3-detail"><h3>担当の詳細</h3><div id="t3-roles"></div></section>
    <section id="t3-workflow-panel" class="t3-detail"><h3>作業の流れ</h3><div id="t3-workflow"></div></section>
    <section id="t3-policy-panel" class="t3-detail"><h3>実行ポリシー</h3><dl id="t3-policy" class="t3-facts"></dl></section>
  </div>
  <section id="t3-review" class="t3-review" aria-label="固定検証と変更内容" hidden></section>
  <section id="t3-activity" class="t3-activity t3-detail" aria-labelledby="t3-activity-title" hidden>
    <h3 id="t3-activity-title">工程ログと成果</h3>
    <button id="t3-activity-load" class="md-tonal" type="button">記録を取得</button>
    <p id="t3-activity-status" role="status"></p>
    <div id="t3-activity-steps"></div><div id="t3-activity-output"></div>
  </section>
  <section id="t3-live" class="t3-live t3-activity t3-detail" aria-labelledby="t3-live-title" hidden>
    <h3 id="t3-live-title">実行中のコマンド出力</h3>
    <button id="t3-live-toggle" class="md-tonal" type="button" aria-expanded="false" aria-controls="t3-live-body">出力を表示</button>
    <div id="t3-live-body" hidden><p id="t3-live-status" role="status"></p><pre id="t3-live-text" tabindex="0" aria-label="コマンド出力の末尾" hidden></pre></div>
  </section>
  <section id="t3-publication" class="t3-detail" hidden></section>
  <label id="t3-ack-label" class="t3-check" hidden><input id="t3-ack" type="checkbox"><span id="t3-ack-copy"></span></label>
  <div id="t3-actions" class="md-actions t3-actions"></div>
  <p id="t3-registered-copy" class="md-message" data-tone="success" hidden>登録済み・実行は保留中です。実行は開始されていません。</p>
  <p id="t3-decision-shadow" class="md-message" hidden></p>
</section>
<script>
(() => {
  const id=${JSON.stringify(initialId)},mobile=${JSON.stringify(mobile)};
  const openingHandoff=window.location?.hash==="#t3-handoff";
  // The handoff fits within the mobile gateway's read limit by checking the
  // saved contract and execution separately. readExecution still checks both IDs and the config digest.
  let pairedStatus=${JSON.stringify(detail)}&&!openingHandoff;
  const receiptProjectPattern=new RegExp(${JSON.stringify(task3PlanningProjectId.source)}),receiptRequestPattern=new RegExp(${JSON.stringify(task3PlanningRequestId.source)});
  const api="/api/task-plans/v3/"+encodeURIComponent(id);
  const $=name=>document.getElementById("t3-"+name);
  const phases=["draft","preparation-preview","prepared","approval-preview","approved","registered","attention"];
  let view=null,execution=null,targetPreview=null,previewError=false,busy=false,locked=false,attention=false,ack=false;
  let applicationRecoveryPreview=null,applicationRecoveryError=false;
  let publication=null,publicationError="",publishing="";
  let resultProgress=null;
  const operationLabels=${JSON.stringify(task3OperationLabels)};
  const resultActionLabels={accept:"成果の受入を確認しています。",verify:"固定検証を準備しています。",reconcile:"保存済みの結果を照合しています。",
    "apply-preview":"反映先と変更するファイルを照合しています。",apply:"反映と固定検証の結果を待っています。",
    "undo-preview":"元に戻す内容を照合しています。",undo:"取消と検証の結果を待っています。",
    "application-recovery-preview":"復旧の条件を照合しています。","application-recovery-confirm":"復旧の結果を待っています。"};
  let pendingStop=null;
  const stopStorageKey="negi-task3-stop-observation:"+id;
  if(id)try{
    const saved=/^([0-9a-f]{64})[.]([0-9a-f]{64})$/i.exec(sessionStorage.getItem(stopStorageKey)||"");
    if(saved)pendingStop={configSha256:saved[1],observationId:saved[2]};
  }catch{}
  let connection="checking",lastConfirmed=null,refreshTimer,reading=null,revision=0;
  let openLogOnRead=window.location?.hash==="#t3-activity";
  let activityRead=null;
  let liveOpen=false,liveRefresh=false,liveRead=null;
  const state=$("state"),content=$("content"),alert=$("attention"),refresh=$("refresh"),actions=$("actions"),ackLabel=$("ack-label"),ackInput=$("ack");
  const activePhases=new Set(["waiting-for-capacity","running","stopping","reconciling","verifying","applying","restoring"]);
  const connectionLabels={checking:"自宅PCとの接続を確認しています。",online:"自宅PCのNegi-Teamsから状態を取得しました。",offline:"OFFLINE · 自宅PCのNegi-Teamsに接続できません。",unavailable:"応答はありましたが、Taskの状態を確認できません。",login:"ログインが必要です。"};
  const labels={draft:"準備前", "preparation-preview":"準備内容の確認", prepared:"準備済み", "approval-preview":"実行設定の確認", approved:"承認済み", registered:"登録済み", attention:"確認が必要"};
  const executionLabels={ready:"登録済み。実行の開始を待っています。","waiting-for-capacity":"共有の実行枠が空くまで待機しています。",running:"Taskを実行しています。","awaiting-verification":"モデル作業が完了しました。固定検証を待っています。",verifying:"結果を確認しています。","verification-failed":"固定検証は不合格でした。",review:"固定検証に合格しました。差分を確認してください。",accepted:"この結果を受け入れました。",applying:"反映と固定検証を実行しています。",restoring:"反映前の状態に戻しています。","needs-reconciliation":"実行結果の照合が必要です。",failed:"Taskは失敗で終了しました。",interrupted:"Taskは中断しました。",attention:"実行または検証の照合が必要です。"};
  executionLabels.reconciling="保存済みの結果と元の実行記録を照合しています。";
  executionLabels.stopping="停止を要求しました。実行の終了を確認しています。";
  const startHoldLabels=${JSON.stringify(task3StartHoldLabels)};
  const nativeProgressLabels={"process-bound":"Windowsの実行プロセスの起動を確認しました。","turn-requesting":"モデル作業を要求する直前まで記録されています。","turn-acknowledged":"実行プロセスがモデル作業の要求を受け付けました。","result-observed":"元の実行から結果を受信し、確定前に記録しました。"};
  const startupFailureLabels=${JSON.stringify(task3StartupFailureLabels)};
  const liveStageLabels=${JSON.stringify(task3LiveStageLabels)};
  const signedLiveStageLabels={"turn-requesting":"モデル作業を要求中","turn-acknowledged":"モデル作業の受付を確認済み・結果待ち","result-observed":"元の実行結果を受信済み・終了を照合中"};
  const activityLabels={...nativeProgressLabels,claimed:"工程の実行要求を記録",waiting:"待機中","needs-reconciliation":"照合待ち",completed:"完了",failed:"失敗",interrupted:"中断"};
  function validExecution(value,contract){return value&&value.schema==="negi-task3-execution-view/1"&&value.id===id&&value.configSha256===contract.configSha256&&Object.hasOwn(executionLabels,value.phase)&&typeof value.canStart==="boolean";}
  async function requestJson(path,options={},timeout=30000){
    const timeoutSignal=options.method!=="POST"||path==="/stop"?AbortSignal.timeout(timeout):undefined;
    const signal=options.signal&&timeoutSignal?AbortSignal.any([options.signal,timeoutSignal]):options.signal??timeoutSignal;
    let response;
    try{response=await fetch(api+path,{credentials:"same-origin",cache:"no-store",redirect:"manual",...options,signal});}
    catch{throw Error("offline");}
    if(response.type==="opaqueredirect"||response.status===401)throw Error("login");
    if(response.status===502||response.status===504)throw Error("offline");
    if(path==="/detail"&&response.status===404)throw Error("missing");
    if(response.status===409&&path==="/publication")return {status:409,value:await response.json()};
    if(response.status===409&&["/step-preview","/start-preview","/start"].includes(path)){
      const value=await response.json();
      if(value.code==="scope-occupied"&&value.conflict?.path)return {status:409,value};
    }
    if(!response.ok)throw Error("unavailable");
    try{return {status:response.status,value:await response.json()};}
    catch(error){throw Error(signal?.aborted||error instanceof TypeError?"offline":"unavailable");}
  }
  async function readExecution(contract,timeout,signal){
    if(contract.phase!=="registered")return null;
    const {value}=await requestJson("/execution",{headers:{Accept:"application/json"},signal},timeout);
    if(!validExecution(value,contract))throw Error("unavailable");
    return value;
  }
  function showConnection(){
    const label=$("connection"),last=$("last-confirmed");
    label.dataset.connection=connection;
    if(label.textContent!==connectionLabels[connection])label.textContent=connectionLabels[connection];
    last.hidden=!lastConfirmed;
    if(lastConfirmed)last.textContent=(connection==="online"?"確認時刻 ":"最後に確認できた時刻 ")+lastConfirmed.toLocaleString("ja-JP");
    $("login").hidden=connection!=="login";
  }
  function confirmConnection(){connection="online";lastConfirmed=new Date();showConnection();}
  function resetConfirmation(){publication=null;publicationError="";targetPreview=null;previewError=false;applicationRecoveryPreview=null;applicationRecoveryError=false;ack=false;ackInput.checked=false;}
  function loseConnection(error){
    connection=error.message==="offline"||error.message==="login"?error.message:"unavailable";
    resetConfirmation();
    closeLiveOutput();
    if(connection==="login"){
      view=null;execution=null;lastConfirmed=null;activityRead?.abort();
      $("activity-steps").replaceChildren();$("activity-output").replaceChildren();$("activity-status").textContent="";
    }
    showConnection();
  }
  function scheduleRefresh(){
    clearTimeout(refreshTimer);
    if(document.hidden||locked||connection==="login"||window.navigator?.onLine===false)return;
    if(pendingStop||connection==="offline"||connection==="unavailable"||activePhases.has(execution?.phase)||
      execution?.startHold==="execution-busy"||execution?.startHold==="result-busy")
      refreshTimer=setTimeout(()=>void readStatus(true),connection==="online"?4000:8000);
  }
  function say(value,tone="neutral"){state.textContent=value;state.dataset.tone=tone;}
  function text(value){return value==null?"":String(value);}
  function addList(name,values){const target=$(name);target.replaceChildren();for(const value of Array.isArray(values)?values:[]){const item=document.createElement("li");item.textContent=text(value);target.append(item);}}
  function addFacts(name,pairs){const target=$(name);target.replaceChildren();for(const [label,value] of pairs){const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=label;dd.textContent=text(value);target.append(dt,dd);}}
  function details(pairs){const dl=document.createElement("dl");dl.className="t3-facts";for(const [key,value] of pairs){const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=key;dd.textContent=text(value);dl.append(dt,dd);}return dl;}
  function valid(value){return value&&value.schema==="negi-task-authoring/3"&&value.id===id&&phases.includes(value.phase)&&value.dispatchHeld===true&&value.executionStarted===false&&value.registered===(value.phase==="registered");}
  function hashPresent(value){return typeof value==="string"&&/^[0-9a-f]{64}$/i.test(value);}
  function trackStop(value){
    pendingStop=value;
    try{
      if(value?.observationId)sessionStorage.setItem(stopStorageKey,value.configSha256+"."+value.observationId);
      else sessionStorage.removeItem(stopStorageKey);
    }catch{}
  }
  function stopIdentity(value){
    if(!pendingStop||!value)return "unknown";
    if(value.configSha256!==pendingStop.configSha256||value.phase!=="running")return "different";
    if(pendingStop.observationId&&hashPresent(value.stopObservationId))
      return value.stopObservationId===pendingStop.observationId?"same":"different";
    if(pendingStop.stopSha256&&hashPresent(value.stopSha256))return value.stopSha256===pendingStop.stopSha256?"same":"different";
    return "unknown";
  }
  function makeButton(label,fn,primary=false){const button=document.createElement("button");button.type="button";button.className=primary?"md-primary":"md-tonal";button.textContent=label;button.addEventListener("click",fn);actions.append(button);return button;}
  function renderRole(role){const section=document.createElement("section");section.className="t3-role";const heading=document.createElement("h4");heading.textContent=text(role.title)||"担当";section.append(heading);const pairs=[["担当ID・版",text(role.id)+(role.version==null?"":" · v"+text(role.version))],["指示",role.instructions],["入力",Array.isArray(role.inputs)?role.inputs.join("、"):""],["出力",Array.isArray(role.outputs)?role.outputs.join("、"):""],["アクセス",role.access],["モデル",role.model],["プロバイダー",role.provider],["アダプター",role.adapter],["設定元",role.source]];if(role.parameters&&typeof role.parameters==="object")pairs.push(["パラメーター",Object.entries(role.parameters).filter(([key])=>!/^account[-_]?refs?$/i.test(key)).map(([key,value])=>key+"："+text(value)).join("、")]);section.append(details(pairs));return section;}
  function renderWorkflow(workflow){
    const wrap=document.createElement("div"), heading=document.createElement("p");
    heading.textContent=text(workflow.title)+(workflow.version==null?"":" · v"+text(workflow.version));wrap.append(heading);
    for(const step of Array.isArray(workflow.steps)?workflow.steps:[]){
      const section=document.createElement("section"), title=document.createElement("h4");
      section.className="t3-role";title.textContent=text(step.id);
      const facts=[["担当ID",step.roleId],["前提",Array.isArray(step.dependsOn)?step.dependsOn.join("、"):""],
        ["引き継ぐコンテキスト",Array.isArray(step.contextFrom)?step.contextFrom.join("、"):""]];
      if(Array.isArray(step.effectiveTools))facts.push(["工程で許可するツール",step.effectiveTools.join("、")||"なし"]);
      section.append(title,details(facts));wrap.append(section);
    }
    return wrap;
  }
  function recoveryStep(){
    const step=execution?.recovery?.stepId;
    return typeof step==="string"&&Array.isArray(view?.workflow?.steps)&&view.workflow.steps.some(row=>row?.id===step)?step:null;
  }
  function renderRecovery(){
    const panel=$("recovery"),reason=$("recovery-status"),exit=$("recovery-exit"),step=$("recovery-step"),open=$("recovery-activity");
    panel.hidden=view?.phase!=="registered"||execution?.phase!=="needs-reconciliation";
    if(panel.hidden){reason.textContent=exit.textContent=step.textContent="";step.hidden=open.hidden=true;return;}
    const status=execution.recovery?.status, current=connection==="online";
    const message=status==="shared-claim-open"?"共有実行枠に元の実行要求が残っています。":
      status==="multiple-claims"?"照合が必要な実行要求が複数あります。":
      status==="result-ready"?"復旧に使える保存済みの結果を確認できました。":"復旧に使える保存済みの結果は未確認です。";
    reason.textContent=(current?"":"前回の確認 · ")+message;
    const exitConfirmed=status==="result-ready"||execution.nativeProgress?.processExitConfirmed===true;
    exit.textContent=exitConfirmed?"記録にあるWindowsプロセスの終了を確認済みです。":"元のWindowsプロセスの終了は未確認です。";
    const stepId=recoveryStep();step.hidden=open.hidden=stepId===null;step.textContent=stepId===null?"":"確認対象の工程 · "+stepId;
    open.disabled=!current;
  }
  ${task3ProjectFlowScript}
  ${task3WorkReturnStorage}
  let observedWorkOnPage=false,workStorageFailed=false,currentWorkPin=null;
  function workSummary(){
    const run=execution?.phase,app=execution?.application?.application?.status;
    if(run==="review")return {result:"確認待ち",pending:"差分の確認と成果の受入判断",next:"差分と検証を確認",anchor:"#t3-review"};
    if(run==="accepted"){
      const undone=execution.application?.undo.status==="rolled_back"||app==="rolled_back";
      const result=undone?"反映の取消済み":app==="applied"?"反映済み":"成果を受入済み";
      return {result,pending:!app?"反映するかの判断":"反映記録の確認",next:"成果を確認",anchor:"#t3-review"};
    }
    if(execution)return {result:executionLabels[run],pending:"現在の記録を確認",next:"実行ログを確認",anchor:"#t3-activity"};
    return {result:labels[view.phase],pending:"計画と実行条件の確認",next:"計画を確認",anchor:"#t3-plan-panel"};
  }
  function renderWorkReturn(){
    const panel=$("work-note"),warning=$("work-warning"),adopt=$("work-adopt"),download=$("work-download");
    const receipt=view?.planningReceipt;
    const pin={projectId:receipt?.projectId,requestId:receipt?.requestId,taskId:id,
      configSha256:validWorkDigest(view?.configSha256)?view.configSha256:null,
      reviewSha256:validWorkDigest(execution?.review?.reviewSha256)?execution.review.reviewSha256:null};
    currentWorkPin=null;adopt.hidden=true;download.hidden=true;download.removeAttribute("href");
    panel.hidden=!view||attention||!validWorkPin(pin)||!lastConfirmed;
    if(panel.hidden){$("work-markdown").textContent="";return;}
    const confirmed=connection==="online"&&(view.phase!=="registered"||validExecution(execution,view));
    const previous=readWorkPin(),sameTask=previous?.taskId===pin.taskId;
    const conflict=sameTask&&(previous.projectId!==pin.projectId||previous.requestId!==pin.requestId||
      previous.configSha256!==null&&previous.configSha256!==pin.configSha256||
      previous.reviewSha256!==null&&previous.reviewSha256!==pin.reviewSha256);
    if(confirmed&&!observedWorkOnPage){
      observedWorkOnPage=true;
      if(!conflict)workStorageFailed=!saveWorkPin(pin);
    }
    if(confirmed)currentWorkPin=pin;
    adopt.hidden=!confirmed||!conflict;
    warning.textContent=!confirmed?"最後に確認できた記録です。接続が戻ったら状態を確認してください。":
      conflict?"前回記憶した計画受付・実行設定・レビューのいずれかが現在の記録と異なります。表示中の版を確認してください。":
      workStorageFailed?"このブラウザには前回の作業を記憶できません。":"";
    warning.hidden=!warning.textContent;
    const hasCompleteView=view.phase!=="registered"||execution!==null;
    const summary=hasCompleteView?workSummary():{result:"実行状態は確認できません",pending:"記録の再確認",next:"計画を確認",anchor:"#t3-plan-panel"};
    const checks=execution?.review?.checks;
    const result=summary.result+(Array.isArray(checks)&&checks.length?" · 固定検証 "+checks.filter(check=>check.passed).length+" / "+checks.length+" 合格":"");
    const at=lastConfirmed.toISOString();
    $("work-summary").textContent=result+" · "+lastConfirmed.toLocaleString("ja-JP");
    $("work-conversation").href=workConversationPath(pin);
    const next=$("work-next");next.href=summary.anchor;next.textContent=summary.next;
    // Keep the bounded contract objective as literal Markdown text. Do not export private conversation/response or raw logs.
    const goal=(typeof view.objective==="string"?view.objective:"目的の記録なし").slice(0,1200).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g," ");
    const markdown=["# Taskの引継ぎ","","## 目的","",...goal.split("\n").map(line=>"    "+line),"",
      "- 直近結果: "+result,"- 未解決: "+summary.pending,"- 次に見る場所: "+summary.next,"",
      "## 出典","","- 状態取得時刻: "+at,"- 照合状態: "+(warning.textContent||"現在の保存記録を確認済み"),
      "- プロジェクト: "+pin.projectId,"- 計画受付: "+pin.requestId,"- Task: "+pin.taskId,
      ...(pin.configSha256?["- 実行設定 SHA-256: "+pin.configSha256]:[]),
      ...(pin.reviewSha256?["- レビュー SHA-256: "+pin.reviewSha256]:[]),""].join("\n");
    $("work-markdown").textContent=markdown;
    if(confirmed&&!conflict){
      download.href="data:text/markdown;charset=utf-8,"+encodeURIComponent(markdown.toWellFormed());
      download.download="task-"+id+"-handoff.md";download.hidden=false;
    }
  }
  let openedFlowAnchor=null;
  function renderFlow(){
    const receipt=view?.planningReceipt,root=$("project-flow"),next=$("flow-next");
    root.hidden=true;next.hidden=true;next.replaceChildren();
    if(attention||!view||!receipt||!receiptProjectPattern.test(receipt.projectId)||!receiptRequestPattern.test(receipt.requestId))return;
    const phase=view.phase,run=execution?.phase;
    const stage=phase==="draft"||phase==="preparation-preview"?"plan":phase!=="registered"?"approval":
      execution?.review?"result":"run";
    renderProjectFlow(root,{projectId:receipt.projectId,requestId:receipt.requestId,taskId:id,stage,title:view.project,runAvailable:Boolean(execution),resultAvailable:Boolean(execution?.review)});
    const link=document.createElement("a");link.className="md-tonal";
    link.href=stage==="result"?"#t3-review":stage==="run"?run==="ready"||run==="waiting-for-capacity"?"#t3-actions":"#t3-activity":"#t3-actions";
    link.textContent=stage==="result"?"差分と検証結果を確認":stage==="run"?run==="ready"||run==="waiting-for-capacity"?"実行条件を確認":"実行ログを確認":stage==="plan"?"計画を確認して準備へ":"実行設定と承認を確認";
    if(canPublish()&&!targetPreview){
      link.href="#t3-publication";
      link.textContent=publication?.status==="published"?"GitHubの送信結果を確認":"反映済みの変更をGitHubへ";
    }
    next.append(link);next.hidden=false;
  }
  function revealFlowAnchor(){
    const hash=window.location?.hash;
    if(!["#t3-plan-panel","#t3-policy-panel","#t3-actions","#t3-activity","#t3-review","#t3-publication","#t3-handoff"].includes(hash)||openedFlowAnchor===hash)return;
    const target=document.getElementById(hash.slice(1));
    if(!target||target.hidden)return;
    if(hash==="#t3-handoff"){
      if($("work-note").hidden)return;
      target.open=true;
    }else if(content.hidden)return;
    target.scrollIntoView?.({block:"start"});openedFlowAnchor=hash;
  }
  function renderView(){
    renderFlow();
    renderWorkReturn();
    Promise.resolve().then(revealFlowAnchor);
    renderResultProgress();
    const executionNotice=$("registered-copy"),decisionNotice=$("decision-shadow"),stop=$("stop");
    const receiptLink=$("planning-receipt");receiptLink.hidden=true;receiptLink.removeAttribute("href");
    const reuseLink=$("planning-reuse");reuseLink.hidden=true;reuseLink.removeAttribute("href");
    alert.hidden=!attention;content.hidden=attention||!view;actions.replaceChildren();ackLabel.hidden=true;executionNotice.hidden=true;
    decisionNotice.hidden=true;decisionNotice.textContent="";
    delete executionNotice.dataset.executionPhase;delete executionNotice.dataset.nativeProgress;
    $("review").hidden=true;$("review").replaceChildren();
    $("publication").hidden=true;$("publication").replaceChildren();
    const phase=view&&view.phase;
    renderLiveStage(phase);
    renderElapsed(phase);
    renderRecovery();
    $("activity").hidden=phase!=="registered"||!execution;
    $("live").hidden=!canReadLiveOutput();
    if($("live").hidden)closeLiveOutput();
    const writeDisabled=busy||locked||connection!=="online";
    const disabled=writeDisabled||Boolean(reading&&!reading.automatic);
    refresh.disabled=busy||Boolean(reading)||!id||connection==="login";
    stop.hidden=attention||phase!=="registered"||execution?.phase!=="running"||!hashPresent(execution.stopSha256);
    const retryStop=stopIdentity(execution)==="same";
    $("pause").hidden=stop.hidden||mobile||Boolean(pendingStop);
    $("pause").disabled=writeDisabled||Boolean(execution?.pausing);
    $("pause").textContent=execution?.pausing?"一時停止を予約済み":"工程の区切りで一時停止";
    stop.disabled=writeDisabled||Boolean(pendingStop&&!retryStop);
    stop.textContent=retryStop&&connection==="online"?"停止を再度要求":"停止を要求";
    if(attention||!view){
      if(connection!=="checking")say(connection==="login"?"ログイン後に状態を確認してください。":"保存状態を表示できません。状態を更新してください。","error");
      return;
    }
    $("phase").textContent=labels[phase]||"状態";$("title").textContent=text(view.title);$("objective").textContent=text(view.objective);
    const receipt=view.planningReceipt;
    if(receipt&&typeof receipt.projectId==="string"&&typeof receipt.requestId==="string"&&
        receiptProjectPattern.test(receipt.projectId)&&receiptRequestPattern.test(receipt.requestId)){
      receiptLink.href="/task-plans/v3?"+new URLSearchParams({project:receipt.projectId,request:receipt.requestId});receiptLink.hidden=false;
      if(phase==="registered"&&!writeDisabled&&(execution?.phase==="failed"||execution?.phase==="interrupted")){
        reuseLink.href="/planning?"+new URLSearchParams({project:receipt.projectId,fromRequest:receipt.requestId});reuseLink.hidden=false;
      }
    }
    addFacts("project",[["プロジェクト",view.project]]);addList("in",view.scope&&view.scope.in);addList("out",view.scope&&view.scope.out);addList("paths",view.scope&&view.scope.allowedPaths);
    addList("plan",view.plan);addList("acceptance",view.acceptance);addList("invariants",view.invariants);addList("escalation",view.escalation);addList("verification",view.verification);
    addFacts("limits",[["最大試行回数",text(view.limits&&view.limits.maxAttempts)+"回"],["制限時間",text(view.limits&&view.limits.timeLimitMinutes)+"分"]]);
    addList("references",(Array.isArray(view.references)?view.references:[]).map(item=>text(item.id)+(item.kind?" · "+text(item.kind):"")+(item.version==null?"":" · v"+text(item.version))));
    const roles=$("roles");roles.replaceChildren();for(const role of Array.isArray(view.roles)?view.roles:[])roles.append(renderRole(role));if(!roles.childNodes.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="準備確定後に担当詳細を表示します。";roles.append(empty);}
    const workflowPanel=$("workflow-panel"),workflow=$("workflow");workflow.replaceChildren();workflowPanel.hidden=!view.workflow;if(view.workflow)workflow.append(renderWorkflow(view.workflow));
    const policyPanel=$("policy-panel");policyPanel.hidden=!view.policy;if(view.policy)addFacts("policy",[["ファイル操作",view.policy.filesystem],["ネットワーク",view.policy.network],["利用ツール",Array.isArray(view.policy.tools)?view.policy.tools.join("、"):""],["人の確認",view.policy.humanReview],["必要な検証",Array.isArray(view.policy.verificationRequirements)?view.policy.verificationRequirements.join("、"):""]]);
    for(let n=1;n<=4;n++)$("step-"+n).dataset.current=String((phase==="draft"||phase==="preparation-preview")?n===1:(phase==="prepared"||phase==="approval-preview")?n===2:phase==="approved"?n===3:n===4);
    ackInput.disabled=disabled;
    if(phase==="draft")makeButton("準備内容をプレビュー",()=>post("prepare-preview",{},"preparation-preview"),true).disabled=disabled;
    if(phase==="preparation-preview"){ackLabel.hidden=false;$("ack-copy").textContent="表示された目的・範囲・計画・合格条件・担当・制約・検証・上限を確認しました。";makeButton("この内容で準備を確定",()=>{if(hashPresent(view.preparationSha256))post("prepare-confirm",{expectedHash:view.preparationSha256},"prepared");},true).disabled=disabled||!ack||!hashPresent(view.preparationSha256);}
    if(phase==="prepared")makeButton("実行設定を確認",()=>post("approval-preview",{},"approval-preview"),true).disabled=disabled;
    if(phase==="approval-preview"){ackLabel.hidden=false;$("ack-copy").textContent="表示された担当・ワークフロー・実行ポリシー・検証条件を確認しました。";makeButton("この設定で承認",()=>{if(hashPresent(view.approvalSha256))post("confirm",{expectedHash:view.approvalSha256},"approved");},true).disabled=disabled||!ack||!hashPresent(view.approvalSha256);}
    if(phase==="approved")makeButton("登録する",()=>{if(hashPresent(view.configSha256))post("register",{expectedHash:view.configSha256},"registered");},true).disabled=disabled||!hashPresent(view.configSha256);
    if(phase==="registered"){
      executionNotice.hidden=false;
      if(execution)executionNotice.dataset.executionPhase=execution.phase;
      const startHold=!execution?.canStart&&Object.hasOwn(startHoldLabels,execution?.startHold)?execution.startHold:null;
      executionNotice.textContent=execution?(execution.phase==="ready"&&!execution.canStart&&!startHold?
        "登録済み。Codex接続または実行の開始条件を確認してください。":executionLabels[execution.phase]):
        reading&&connection==="checking"?"登録済み。実行結果を確認しています。":"登録済み。実行状態は確認できません。";
      if(startHold)executionNotice.textContent+=" "+(connection==="online"?"":"前回確認 · ")+startHoldLabels[startHold];
      else if(execution?.readOnly===true)executionNotice.textContent+=" Codex接続を利用できないため、保存済みの記録を表示しています。";
      if(execution?.phase==="running"&&execution.liveStage&&
        !["settling-step","draining-runtime"].includes(execution.liveStage.phase)&&
        !["turn-acknowledged","result-observed"].includes(execution.nativeProgress?.phase)){
        executionNotice.textContent="実行を受け付け、準備を進めています。";
      }
      if(execution?.pausing)executionNotice.textContent="現在の工程の終了と保存を待っています。次の工程は開始しません。";
      if(execution?.resumable&&execution.canStart)executionNotice.textContent="完了した工程を保持しています。次の未実行工程から再開できます。";
      const advisory=execution?.decisionShadow;
      const categories={owner_review:"確認が必要",working:"処理中・待機中",settled:"処理済み"};
      if(advisory?.status==="held"){
        decisionNotice.textContent="Decisionsの補助判定は保留中です。";decisionNotice.hidden=false;
      }else if(advisory?.status==="shadow"&&advisory.source==="mock"&&Object.hasOwn(categories,advisory.core)&&Object.hasOwn(categories,advisory.comparison)){
        const core=categories[advisory.core],comparison=categories[advisory.comparison];
        decisionNotice.textContent="補助判定の比較（ローカル模擬） Core "+core+" ／ 模擬 "+comparison+(core===comparison?"（一致）":"（差分あり）");
        decisionNotice.hidden=false;
      }
      const progress=execution?.nativeProgress;
      if(progress&&Object.hasOwn(nativeProgressLabels,progress.phase)){
        executionNotice.dataset.nativeProgress=progress.phase;
        executionNotice.textContent+=" "+nativeProgressLabels[progress.phase];
        if(progress.processExitConfirmed===true)executionNotice.textContent+=" 元のWindowsプロセスの終了を確認しました。";
      }
      if(execution?.canStart && !mobile && view.officialReceiptSha256 && view.planningReceipt)
        makeButton("次の1工程だけ実行",()=>postExecution("start",view.configSha256,202,{},true),true).disabled=disabled;
      if(execution?.canStart)makeButton(execution.resumable?"次の工程から再開":"実行を開始",startExecution,true).disabled=disabled;
      else if(!mobile&&execution?.phase==="ready"&&(!startHold||startHold.startsWith("connection-"))){const link=document.createElement("a");link.href="/codex-connection";link.className="md-tonal";link.textContent="Codex接続を確認";actions.append(link);}
      if(!mobile&&execution?.resumable&&view.planningReceipt){
        const link=document.createElement("a");
        link.href="/planning/development#plan-"+encodeURIComponent(view.planningReceipt.requestId);
        link.className="md-tonal";link.textContent="開発依頼で端末の引き継ぎを確認";actions.append(link);
      }
      if(execution?.canVerify)makeButton("固定検証を実行",()=>postExecution("verify",view.configSha256,202),true).disabled=disabled;
      if(execution?.phase==="needs-reconciliation"&&hashPresent(execution.recoverySha256))
        makeButton("保存済みの結果を照合する",()=>postExecution("reconcile",execution.recoverySha256,200),true).disabled=disabled;
      if(execution?.review){
        renderCheckoutReview(execution.review);
        if(!disabled&&execution.review.record){
          const download=document.createElement("a");download.className="md-tonal";
          download.href=api+"/trial-evidence";download.textContent="試用記録を保存";
          actions.append(download);
        }
        if(execution.readOnly!==true&&hashPresent(execution.review.reviewSha256)){
          const followUp=document.createElement("a");followUp.className="md-tonal";
          followUp.href="/planning?fromTask="+encodeURIComponent(id)+"&review="+execution.review.reviewSha256;
          followUp.textContent="この結果から修正を依頼";actions.append(followUp);
        }
        if(execution.review.canAccept){
          ackLabel.hidden=false;$("ack-copy").textContent="固定検証の結果と表示された変更内容を確認しました。";
          makeButton("この結果を受け入れる",()=>postExecution("accept",execution.review.reviewSha256,200),true).disabled=disabled||!ack;
        }
        if(execution.phase==="accepted"){
          const operation=execution.application;
          if(operation)renderApplicationHistory(operation);
          if(canPublish()&&!targetPreview){
            renderPublication(disabled);
            executionNotice.textContent=publication?.status==="published"?"GitHubへの送信を確認しました。":"反映済み。専用ブランチと送信状況を確認できます。";
          }
          if(operation?.operationId===id&&execution.canRecoverApplication===true)renderApplicationRecovery(operation,disabled);
          if(!operation&&execution.readOnly!==true)makeButton("反映先を確認",()=>previewTarget("apply")).disabled=disabled;
          else if(operation?.canInspectUndo&&!publication?.clean)makeButton("元に戻す内容を確認",()=>previewTarget("undo")).disabled=disabled;
          if(previewError){const note=document.createElement("p");note.textContent="受け入れた成果と現在の反映先を照合できません。作業ツリーと基準コミットを確認してください。";$("review").append(note);}
          if(targetPreview&&execution.readOnly!==true){
            const {kind,value}=targetPreview,undo=kind==="undo";
            renderTargetPreview(kind,value);
            if(undo?value.canRollback&&operation?.canInspectUndo:execution.canApply&&!operation&&!value.hold){
              ackLabel.hidden=false;$("ack-copy").textContent=undo?"元に戻すファイルを確認しました。":"反映先のブランチと変更するファイルを確認しました。";
              makeButton(undo?"反映前の状態に戻す":"この作業ツリーに反映",()=>postExecution(kind,value.previewSha256,200),true).disabled=disabled||!ack;
            }
          }
        }
      }
    }
    if(locked)say("操作の結果を確認できません。再送せず「状態を更新」から保存状態を照合してください。","error");
    else if(pendingStop&&!busy)say(connection==="online"?
      retryStop?"元の実行は進行中です。停止の受付はまだ確認できません。":"停止の受付はまだ確認できません。元の実行を識別できるまで停止操作を保留します。":
      "停止の受付を確認できません。接続が戻ると状態を読み直します。自動で再送することはありません。","error");
    else if(connection!=="online")say("最後に取得した状態を表示しています。状態を再確認できるまで操作は保留されます。","error");
    else if(phase==="registered"){if(!busy)say(executionNotice.textContent);}
    else if(phase==="draft")say("計画案を読み込みました。準備内容のプレビューから進めてください。");
    else if(phase==="preparation-preview")say("準備内容を確認してください。確認後に明示的に確定できます。");
    else if(phase==="prepared")say("準備済みです。次に実行設定を確認できます。","success");
    else if(phase==="approval-preview")say("実行設定を確認してください。承認後も登録は別操作です。");
    else if(phase==="approved")say("承認済みです。登録は別の明示操作で行います。","success");
  }
  function renderElapsed(phase){
    const element=$("elapsed"),seconds=execution?.elapsedSeconds;
    const show=phase==="registered"&&Number.isSafeInteger(seconds)&&seconds>=0&&
      ["running","stopping","reconciling","verifying","applying","restoring"].includes(execution.phase);
    element.hidden=!show;
    if(!show){element.textContent="";return;}
    const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds/60)%60;
    element.textContent=(connection==="online"?"確認済みの経過時間 ":"最後に確認した経過時間 ")+
      (hours?hours+"時間":"")+(minutes||hours?minutes+"分":"")+seconds%60+"秒";
  }
  function renderLiveStage(phase){
    const element=$("live-stage"),stage=execution?.liveStage;
    const show=phase==="registered"&&connection==="online"&&["running","stopping"].includes(execution?.phase)&&
      stage&&Object.hasOwn(liveStageLabels,stage.phase);
    element.hidden=!show;
    if(!show){element.textContent="";delete element.dataset.stage;return;}
    const signed=execution.nativeProgress;
    const useSigned=stage.phase==="connecting-model"&&signed&&Object.hasOwn(signedLiveStageLabels,signed.phase);
    const title=useSigned?signedLiveStageLabels[signed.phase]:liveStageLabels[stage.phase];
    const at=new Date(useSigned?signed.at:stage.at);
    const step=typeof stage.stepId==="string"&&stage.stepId?stage.stepId+" · ":"";
    const message="現在の工程 · "+step+title+(Number.isFinite(at.getTime())?" · 工程の時刻 "+at.toLocaleTimeString("ja-JP"):"");
    if(element.textContent!==message)element.textContent=message;
    element.dataset.stage=useSigned?signed.phase:stage.phase;
  }
  async function readActivity(step){
    if(activityRead||view?.phase!=="registered"||connection==="login")return;
    const read=new AbortController(),expected=view.configSha256;
    const status=$("activity-status"),steps=$("activity-steps"),output=$("activity-output"),load=$("activity-load");
    activityRead=read;load.disabled=true;status.textContent="自宅PCから記録を取得しています。";
    try{
      const path="/activity"+(step===undefined?"":"?step="+encodeURIComponent(step));
      const {value}=await requestJson(path,{headers:{Accept:"application/json"},signal:read.signal},15000);
      if(read.signal.aborted)return;
      if(view?.phase!=="registered"||view.configSha256!==expected||value?.schema!=="negi-task3-activity/1"||value.id!==id||
        value.configSha256!==expected||!Array.isArray(value.steps)|| (step===undefined ? value.selected!==null : value.selected?.stepId!==step))
        throw Error("unavailable");
      const entries=[],result=[];
      for(const record of value.steps){
        if(typeof record?.id!=="string"||!Array.isArray(record.events))throw Error("unavailable");
        const entry=document.createElement("section"),heading=document.createElement("h4"),events=document.createElement("ul");
        const label=Object.hasOwn(activityLabels,record.status)?activityLabels[record.status]:"状況未確認";
        heading.textContent=text(record.id)+" · "+label;entry.append(heading);
        if(record.approved){
          const {role,model,filesystem}=record.approved;
          if(typeof role!=="string"||typeof model!=="string"||!["read-only","workspace-write"].includes(filesystem))throw Error("unavailable");
          const assignment=document.createElement("p");
          assignment.textContent="承認済みの担当・モデル・ファイル権限　"+text(role)+" · "+text(model)+" · "+(filesystem==="read-only"?"読み取りのみ":"作業ツリーへの書き込み");
          entry.append(assignment);
          const scope=document.createElement("p");
          const acknowledged=record.events.some(event=>event.kind==="turn-acknowledged");
          const claimed=record.events.some(event=>event.kind==="claimed");
          scope.textContent=acknowledged?"承認設定に紐づくモデル要求の受付を署名記録で確認しました。":
            claimed?"承認設定に紐づく工程要求を確認しました。モデル要求の受付は未確認です。":"工程要求の署名記録はまだありません。";
          const failure=record.startupFailure;
          if(record.status==="failed"&&failure&&!acknowledged&&Object.hasOwn(startupFailureLabels,failure.stage)){
            scope.textContent=startupFailureLabels[failure.stage]+"で失敗しました。モデルへの送信はありません。";
            if(failure.termination==="signed-job-zero")scope.textContent+=" 実行プロセスの終了を確認しました。";
            if(failure.termination==="not-started")scope.textContent+=" 実行プロセスは起動していません。";
          }
          entry.append(scope);
        }
        for(const event of record.events){
          if(!Object.hasOwn(activityLabels,event.kind))continue;
          const row=document.createElement("li"),at=new Date(event.at);
          row.textContent=(Number.isFinite(at.getTime())?at.toLocaleString("ja-JP")+" · ":"")+activityLabels[event.kind];events.append(row);
        }
        entry.append(events);
        if(["completed","failed","interrupted"].includes(record.status)){
          const button=document.createElement("button");button.className="md-tonal";button.type="button";
          button.textContent=text(record.id)+" の成果を表示";button.addEventListener("click",()=>void readActivity(record.id));entry.append(button);
        }
        entries.push(entry);
      }
      if(value.selected){
        if(value.selected.outputs!==null&&!Array.isArray(value.selected.outputs))throw Error("unavailable");
        const heading=document.createElement("h4");heading.textContent=text(value.selected.stepId)+" の成果（実行時の記録）";result.push(heading);
        if(!value.selected.outputs?.length){
          const terminal=value.steps.some(record=>record.id===step&&["completed","failed","interrupted"].includes(record.status));
          const note=document.createElement("p");note.textContent=terminal?"この工程の終端記録に成果はありません。":"この工程の終端結果は確認できません。";result.push(note);
        }
        for(const item of value.selected.outputs??[]){
          const title=document.createElement("strong"),body=document.createElement("pre");
          title.textContent=text(item.name);body.textContent=text(item.text);result.push(title,body);
        }
      }
      steps.replaceChildren();steps.append(...entries);output.replaceChildren();output.append(...result);
      if(value.selected)output.scrollIntoView?.({block:"nearest"});
      status.textContent="記録の取得時刻 "+new Date().toLocaleString("ja-JP");
    }catch(error){
      if(read.signal.aborted)return;
      if(error.message==="login"){revision++;reading?.controller.abort();loseConnection(error);renderView();return;}
      status.textContent="最新の記録を取得できません。取得済みの表示は前回の記録です。";
    }finally{activityRead=null;load.disabled=false;}
  }
  function canReadLiveOutput(){
    return view?.phase==="registered"&&connection==="online"&&["running","stopping"].includes(execution?.phase);
  }
  function setLiveOutput(message,body=""){
    const status=$("live-status"),output=$("live-text");
    if(status.textContent!==message)status.textContent=message;
    if(output.textContent!==body)output.textContent=body;
    output.hidden=!body;
  }
  function closeLiveOutput(){
    liveOpen=false;liveRefresh=false;
    const request=liveRead;liveRead=null;request?.abort();
    const button=$("live-toggle");button.textContent="出力を表示";button.setAttribute("aria-expanded","false");
    $("live-body").hidden=true;setLiveOutput("");
  }
  async function readLiveOutput(){
    if(!liveRefresh||liveRead||document.hidden||!canReadLiveOutput())return;
    const request=new AbortController(),config=view.configSha256;liveRead=request;
    try{
      const {value}=await requestJson("/live-output",{headers:{Accept:"application/json"},signal:request.signal},8000);
      if(liveRead!==request||request.signal.aborted||!canReadLiveOutput()||view.configSha256!==config)return;
      if(value?.id!==id)throw Error("unavailable");
      if(value.status==="disabled"||value.status==="inactive"){
        liveRefresh=false;
        setLiveOutput(value.status==="disabled"?"このCoreではコマンド出力の表示が無効です。":"実行中の出力はありません。");
      }else if(value.status==="waiting"){
        setLiveOutput("コマンド出力を待っています。");
      }else if(value.status==="live"&&value.configSha256===config&&typeof value.stepId==="string"&&
        typeof value.text==="string"&&value.text.length<=16384&&typeof value.truncated==="boolean"){
        const note=value.truncated?" · 末尾のみ表示":value.text?"":" · コマンド出力を待っています。";
        setLiveOutput(value.stepId+note,value.text);
      }else throw Error("unavailable");
    }catch(error){
      if(liveRead!==request||request.signal.aborted)return;
      if(error.message==="login"){revision++;reading?.controller.abort();loseConnection(error);renderView();return;}
      setLiveOutput("現在の出力を取得できません。");
    }finally{if(liveRead===request)liveRead=null;}
  }
  function applyView(value,nextExecution){
    view=value;execution=nextExecution;attention=value.phase==="attention";locked=false;resetConfirmation();
    if(stopIdentity(nextExecution)==="different")trackStop(null);
    if(attention)say("確認が必要です。状態を更新してください。","error");
  }
  async function readStatus(automatic=false){
    if(busy||reading||!id||connection==="login"||(automatic&&locked))return;
    clearTimeout(refreshTimer);
    const attempt={automatic,controller:new AbortController()};
    reading=attempt;
    const began=revision,signal=attempt.controller.signal;let contract=null;
    if(automatic)refresh.disabled=true;
    else renderView();
    try{
      const registered=view?.phase==="registered"?view:null;
      const timeout=automatic&&!openingHandoff?15000:30000;
      const options={headers:{Accept:"application/json"},signal};
      let paired;
      if(!registered&&pairedStatus){
        try{
          paired=(await requestJson("/detail",options,timeout)).value;
          if(!paired||!Object.hasOwn(paired,"execution"))throw Error("unavailable");
        }catch(error){
          if(error.message!=="missing")throw error;
          pairedStatus=false;
        }
      }
      if(began!==revision)return;
      const value=registered??(paired?paired.contract:(await requestJson("/status",options,timeout)).value);
      if(began!==revision)return;
      if(!valid(value))throw Error("unavailable");
      contract=value;
      if(!view&&value.phase==="registered"){
        view=value;lastConfirmed=new Date();showConnection();renderView();
      }
      const nextExecution=paired?paired.execution:await readExecution(value,timeout,signal);
      if(began!==revision)return;
      if(paired&&(value.phase==="registered"?!validExecution(nextExecution,value):nextExecution!==null))throw Error("unavailable");
      const changed=connection!=="online"||value!==view||JSON.stringify(nextExecution)!==JSON.stringify(execution);
      confirmConnection();
      if(!automatic||changed){applyView(value,nextExecution);if(automatic)renderView();}
    }catch(error){if(began===revision){
      const oldConnection=connection,hadView=Boolean(view);
      if(!view&&contract){view=contract;lastConfirmed=new Date();}
      loseConnection(error);if(automatic&&(oldConnection!==connection||hadView!==Boolean(view)))renderView();
    }}
    finally{
      if(reading===attempt){
        reading=null;
        if(automatic)refresh.disabled=busy||!id||connection==="login";
        else renderView();
        scheduleRefresh();
        void readLiveOutput();
        if(openLogOnRead&&connection==="online"&&view?.phase==="registered"){
          openLogOnRead=false;$("activity").scrollIntoView({block:"start"});void readActivity();
        }
      }
    }
  }
  function renderResultProgress(){
    const panel=$("result-progress"),progress=resultProgress;panel.hidden=!progress;
    if(!progress)return;
    const observed=progress.observed,current=Boolean(observed&&!progress.stale);
    panel.dataset.state=observed?.state||"checking";panel.dataset.current=String(current);
    const stage=observed?.state==="active"?operationLabels[observed.phase]:observed?.state==="other-active"?"自宅PCは別の処理を実行中":
      observed?.state==="idle"?"処理の応答を待っています。完了は受信した結果で確認します。":"自宅PCの工程を確認しています。";
    const copy=progress.stale?"現在の工程を取得できません。"+(observed?" 前回確認: "+stage:""):progress.label+" "+stage;
    if($("result-progress-copy").textContent!==copy)$("result-progress-copy").textContent=copy;
    $("result-progress-time").textContent="この画面での待機 "+Math.max(0,Math.floor((performance.now()-progress.started)/1000))+"秒"+
      (observed?" · "+(current?"確認時刻 ":"最後の確認時刻 ")+new Date(observed.observedAt).toLocaleTimeString("ja-JP"):"");
  }
  function pauseResultProgress(){
    const progress=resultProgress;if(!progress)return;clearTimeout(progress.timer);progress.read?.abort();progress.stale=true;renderResultProgress();
  }
  function stopResultProgress(){
    const progress=resultProgress;resultProgress=null;
    if(progress){clearTimeout(progress.timer);progress.read?.abort();}
    renderResultProgress();
  }
  async function readResultProgress(progress){
    if(resultProgress!==progress||!busy||progress.read||document.hidden||window.navigator?.onLine===false)return;
    clearTimeout(progress.timer);const read=new AbortController();progress.read=read;
    try{
      const {value}=await requestJson("/operation",{headers:{Accept:"application/json"},signal:read.signal},5000);
      if(resultProgress!==progress||read.signal.aborted)return;
      if(value?.schema!=="negi-task3-operation/1"||value.id!==id||typeof value.observedAt!=="string"||value.observedAt.length>40||
          !Number.isFinite(Date.parse(value.observedAt))||!["active","idle","other-active","unavailable"].includes(value.state)||
          value.state==="active"&&!Object.hasOwn(operationLabels,value.phase))throw Error("unavailable");
      progress.observed=value;progress.stale=false;renderResultProgress();
    }catch{if(resultProgress===progress&&!read.signal.aborted){progress.stale=true;renderResultProgress();}}
    finally{
      if(progress.read===read)progress.read=null;
      if(resultProgress===progress&&busy&&!document.hidden&&window.navigator?.onLine!==false)
        progress.timer=setTimeout(()=>void readResultProgress(progress),2000);
    }
  }
  function beginPost(allowDuringRead=false,action=null){
    if(busy||locked||attention||connection!=="online"||(!allowDuringRead&&reading&&!reading.automatic))return false;
    revision++;clearTimeout(refreshTimer);busy=true;
    const previousRead=reading;reading=null;previousRead?.controller.abort();
    resetConfirmation();
    if(action&&Object.hasOwn(resultActionLabels,action)){
      const progress={label:resultActionLabels[action],started:performance.now(),observed:null,stale:false,read:null,timer:null};
      resultProgress=progress;void readResultProgress(progress);
    }
    renderView();say("処理を確認しています。");return true;
  }
  function endPost(){stopResultProgress();busy=false;renderView();scheduleRefresh();}
  function sendJson(action,body){return requestJson("/"+action,{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify(body)},15000);}
  async function post(action,body,expectedPhase){
    if(!view||!beginPost())return;
    try{
      const {value}=await sendJson(action,body);
      if(!valid(value)||value.phase!==expectedPhase)throw Error("unavailable");
      const nextExecution=await readExecution(value);
      confirmConnection();applyView(value,nextExecution);
    }catch(error){locked=true;loseConnection(error);}finally{endPost();}
  }
  function renderCheckoutReview(review){
    const panel=$("review");panel.hidden=false;
    const title=document.createElement("h3");title.textContent="固定検証と変更内容";panel.append(title);
    if(hashPresent(review.reviewSha256)){
      const reference=document.createElement("p"),hash=document.createElement("code");
      reference.textContent="レビューのSHA-256 ";hash.textContent=review.reviewSha256;reference.append(hash);panel.append(reference);
    }
    const checks=document.createElement("ul");
    for(const check of review.checks){const item=document.createElement("li");item.textContent=text(check.requirement)+" · "+(check.passed?"合格":"不合格");checks.append(item);}
    panel.append(checks);
    for(const file of review.files){
      const filePanel=document.createElement("details"),name=document.createElement("summary");name.textContent=text(file.path);filePanel.append(name);
      for(const [label,exists,value] of [["変更前",file.beforeExists,file.before],["変更後",file.afterExists,file.after]]){
        const caption=document.createElement("strong");caption.textContent=label;
        const pre=document.createElement("pre");pre.textContent=!exists?"ファイルなし":value===null?"この画面で表示できない形式です。":value;
        filePanel.append(caption,pre);
      }
      panel.append(filePanel);
    }
  }
  function canPublish(){
    const a=execution?.application;
    return !mobile&&view?.planningReceipt&&execution?.phase==="accepted"&&execution.readOnly!==true&&
      a?.operationId===id&&a.canInspectUndo&&a.application.status==="applied"&&a.undo.status==="not_requested"&&
      hashPresent(execution.review?.reviewSha256);
  }
  const publicationSteps={
    commit_ready:["コミットする内容を確認してください。","専用ブランチにコミット","commit"],
    committed:["専用ブランチに保存済みです。GitHubの状態は未確認です。","GitHubの送信先を確認","remote"],
    push_ready:["送信先に同名のブランチはありません。","GitHubにプッシュ","push"],
    published:["GitHubで同じコミットを確認しました。"]
  };
  function renderPublication(disabled){
    const panel=$("publication"),a=publication;
    panel.hidden=false;
    const heading=document.createElement("h3"),state=document.createElement("p");
    heading.textContent="GitHubへの送信";
    state.setAttribute("role","status");
    panel.append(heading,state);
    if(!a){
      state.textContent=publishing||publicationError||"反映済みのファイルを依頼専用のブランチに保存できます。送信には別途確認が必要です。";
      makeButton("コミット・送信先を確認",()=>publish("publication"),true).disabled=disabled;
      return;
    }
    const [message,label,action]=publicationSteps[a.status];
    state.textContent=a.clean&&a.status==="committed"?"この端末のコミットが反映記録と一致しました。GitHubと比較できます。":message;
    state.className="t3-summary";
    const rows=[["対象ファイル",a.files.join("、")],["専用ブランチ",a.branch]];
    if(a.url)rows.push(["送信先",a.url]);
    rows.push(["作成者",a.author]);
    panel.append(details(rows));
    const metadata=document.createElement("details"),caption=document.createElement("summary");
    caption.textContent="コミットと作業ブランチの詳細";
    const refs=[[a.sourceCommit?"送信時の親":"基準",a.base],["内容",a.message]];
    if(a.workBranch)refs.push(["作業ブランチ",a.workBranch]);
    if(a.sourceCommit)refs.push(["端末の成果",a.sourceCommit],["共通の版",a.common]);
    if(a.commit)refs.push([a.status==="committed"&&a.clean?"端末のコミット":"コミット",a.commit]);
    metadata.append(caption,details(refs));panel.append(metadata);
    const note=document.createElement("p");
    note.textContent=a.commit&&!a.url?"origin の取得先と送信先を同じ GitHub URL に設定してください。":
      a.clean?"端末ではコミット済みです。Teamsからの反映取り消しは終了しています。":
      "現在のブランチと作業ファイルは変わりません。反映を取り消しても作成済みのコミットと送信済みのブランチは残ります。";
    panel.append(note);
    if(a.sourceCommit){
      const summary=document.createElement("h4"),scope=document.createElement("p"),patch=document.createElement("pre");
      summary.textContent=a.status==="published"?"GitHubに送った差分":"GitHubに送る差分";
      scope.textContent="端末の"+a.ahead+"件のコミットから、対象ファイルの最終差分だけを1件に"+(a.status==="published"?"まとめました。":"まとめます。")+"過去の変更も差分に含まれます。";
      patch.textContent=a.patch;patch.tabIndex=0;patch.setAttribute("aria-label","送信する変更の全差分");
      panel.append(summary,scope,patch);
    }
    if(action&&(!a.commit||a.url))makeButton(label,()=>publish(action),true).disabled=disabled;
    if(a.status==="published"){
      const link=document.createElement("a");
      link.href=a.url.replace(/^git@github\.com:/,"https://github.com/").replace(/[.]git$/,"")+"/commit/"+a.commit;
      link.target="_blank";link.rel="noopener noreferrer";link.textContent="GitHubでコミットを開く";panel.append(link);
      if(a.clean){
        const next=document.createElement("a");next.href="/planning/development#new";next.textContent="次の開発依頼を作成";panel.append(next);
      }else if(a.workBranch&&hashPresent(a.previewSha256)){
        note.textContent="送信は完了しました。端末の作業ブランチを成果のコミットまで進めると、ファイルをそのまま残して次の依頼に進めます。";
        makeButton("作業ブランチを進めて次の依頼に備える",()=>publish("finish"),true).disabled=disabled;
      }
    }
  }
  async function publish(operation){
    if(!canPublish()||busy)return;
    const previous=publication,expectedHash=previous?.previewSha256??execution.review.reviewSha256;
    if(operation==="push"&&!window.confirm(["このコミットをGitHubの新しいブランチに送信しますか？",
        previous.url,previous.branch,previous.commit,previous.sourceCommit?"以前の変更を含む表示中の差分を1件にまとめます。":"公開範囲と自動処理を確認してください。"].join("\n")))return;
    if(operation==="finish"&&!window.confirm(["端末の作業ブランチをこの成果まで進めますか？",
        previous.workBranch,previous.sourceCommit||previous.commit,"ファイルの内容は変わりません。この依頼の反映を取り消せなくなります。GitHubへの追加送信はありません。"].join("\n")))return;
    if(!beginPost())return;
    publishing=({publication:"反映済みのファイルを照合中です。",commit:"専用ブランチに保存中です。",
      remote:"GitHubのブランチを確認中です。",push:"GitHubに送信し、コミットを照合中です。",finish:"送信結果を照合し、作業ブランチを更新中です。"})[operation];
    renderView();
    try{
      const {value:a,status}=await sendJson("publication",{operation,expectedHash});
      if(status===409&&a.code==="publication-held"){publicationError=a.error;return;}
      if(status!==200)throw Error("unavailable");
      const states={publication:["commit_ready","committed"],commit:["committed"],remote:["push_ready","published"],push:["published"],finish:["published"]};
      if(!states[operation].includes(a.status)||!receiptRequestPattern.test(a.taskId)||a.branch!=="negi/task-"+a.taskId||
        !Array.isArray(a.files)||!a.files.length||!/^[a-f0-9]{40}$/.test(a.base)||
        a.status!=="published"&&!hashPresent(a.previewSha256)||a.status!=="commit_ready"&&!/^[a-f0-9]{40}$/.test(a.commit)||
        a.url&&!/^(?:https:\/\/github\.com\/|git@github\.com:)[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(a.url)||
        a.sourceCommit&&(!/^[a-f0-9]{40}$/.test(a.sourceCommit)||!/^[a-f0-9]{40}$/.test(a.common)||typeof a.patch!=="string"||!a.patch||!Number.isSafeInteger(a.ahead)||a.ahead<1)||
        operation==="remote"&&(a.sourceCommit||a.commit)!==previous.commit||
        (operation==="remote"||operation==="push"||operation==="finish")&&(!a.url||a.url!==previous.url)||
        (operation==="push"||operation==="finish")&&(a.commit!==previous.commit||a.sourceCommit!==previous.sourceCommit)||
        operation==="finish"&&a.clean!==true||
        previous&&previous.branch!==a.branch)throw Error("unavailable");
      confirmConnection();publication=a;
    }catch(error){
      if(error.message==="login"||error.message==="offline")loseConnection(error);
      publicationError=operation==="finish"?
        "GitHubへの送信は確認済みです。端末の作業ブランチと未保存の変更を確認してから、送信状況を再確認してください。":
        operation==="push"||operation==="remote"?
        "送信結果は未確認です。再送せず、コミットと送信先を再確認してください。GitHubの認証、同名ブランチ、基準コミットが送信先のブランチ先頭にあるかを確認してください。":
        "コミットを確認できません。正式依頼の登録、反映後の追加変更、Gitの作成者設定と専用ブランチを確認してください。";
    }finally{publishing="";endPost();}
  }
  function renderApplicationHistory(operation){
    const title=document.createElement("h4");title.textContent="反映と取り消しの履歴";
    const rows=[["反映",operation.application.note]];
    if(operation.undo.status!=="not_requested")rows.push(["取り消し",operation.undo.note]);
    $("review").append(title,details(rows));
  }
  const recoveryKinds={application:"反映",undo:"取り消し"};
  function applicationRecoveryHeld(kind){
    const operation=execution?.application;
    return execution?.phase==="accepted"&&execution.canRecoverApplication===true&&operation?.operationId===id&&operation[kind]?.status==="held";
  }
  function renderApplicationRecovery(operation,disabled){
    for(const kind of Object.keys(recoveryKinds)){
      if(operation[kind].status==="held")
        makeButton(recoveryKinds[kind]+"の復旧内容を確認",()=>previewApplicationRecovery(kind)).disabled=disabled;
    }
    const panel=$("review"),entry=applicationRecoveryPreview;
    if(applicationRecoveryError){
      const message=document.createElement("p");message.setAttribute("role","status");
      message.textContent="復旧の条件を確認できません。状態を更新してから照合してください。";panel.append(message);
    }
    if(!entry||!applicationRecoveryHeld(entry.kind))return;
    const heading=document.createElement("h4"),note=document.createElement("p");
    heading.id="t3-application-recovery-preview";heading.tabIndex=-1;heading.textContent=recoveryKinds[entry.kind]+"の復旧内容";
    note.textContent=entry.note;note.setAttribute("role","status");
    panel.append(heading,note);
    if(!entry.canRecover)return;
    const mode=entry.status==="native_recoverable"?"native":"publication";
    const result=entry.outcome==="applied"?"反映済み":"反映前の状態に復元済み";
    panel.append(details([["記録済みの結果",result],["今回の操作",mode==="native"?"保護の解放と結果の保存":"結果の保存"]]));
    ackLabel.hidden=false;$("ack-copy").textContent="記録済みの結果と、今回の復旧で行う操作を確認しました。";
    makeButton(mode==="native"?"保護の解放と結果の保存":"結果の保存を完了",()=>{
      if(ack&&applicationRecoveryPreview===entry&&applicationRecoveryHeld(entry.kind))
        void postExecution("application-recovery-confirm",entry.previewSha256,200,{kind:entry.kind,mode});
    },true).disabled=disabled||!ack;
  }
  async function previewApplicationRecovery(kind){
    if(!applicationRecoveryHeld(kind)||!beginPost(false,"application-recovery-preview"))return;
    const expectedHash=execution.configSha256;
    try{
      const {value}=await sendJson("application-recovery-preview",{expectedHash,kind}),entry=value?.entry;
      if(value?.schema!=="negi-task-application-native-recovery-preview/1"||value.configSha256!==expectedHash||value.enabled!==true||
        entry?.operationId!==id||entry.kind!==kind||typeof entry.note!=="string"||typeof entry.canRecover!=="boolean"||
        !["held","saved","recoverable","native_recoverable"].includes(entry.status)||
        entry.canRecover!==["recoverable","native_recoverable"].includes(entry.status)||
        entry.canRecover&&(!hashPresent(entry.previewSha256)||!["applied","rolled_back"].includes(entry.outcome)))throw Error("unavailable");
      confirmConnection();applicationRecoveryPreview=entry;
    }catch(error){
      if(error.message==="login"||error.message==="offline")loseConnection(error);
      else applicationRecoveryError=true;
    }finally{endPost();if(applicationRecoveryPreview)$("application-recovery-preview")?.focus?.();}
  }
  function renderTargetPreview(kind,preview){
    const panel=$("review"),heading=document.createElement("h3"),files=document.createElement("ul");
    const undo=kind==="undo";
    heading.textContent=undo?"元に戻すファイル":"反映先の確認結果";
    const labels={add:"追加",modify:"変更",delete:"削除",remove_added_file:"追加したファイルを取り除く",restore_original_object:"元のファイルを復元",restore_original_bytes:"元の内容を復元"};
    for(const file of preview.files){const item=document.createElement("li");item.textContent=text(labels[file.operation||file.action])+" · "+text(file.path);files.append(item);}
    panel.append(heading);
    if(undo){
      const note=document.createElement("p");
      note.textContent=text(preview.note)+" 作業ファイルを戻しても、作成済みのコミットとGitHub上のブランチは残ります。";
      panel.append(note);
    }
    else {
      panel.append(details([["反映先",view.project],["ブランチ",preview.ref||"ブランチ未選択"],["基準コミット",preview.head]]));
      if(preview.hold){const note=document.createElement("p");note.textContent=text(preview.hold);panel.append(note);}
    }
    panel.append(files);
  }
  async function previewTarget(kind){
    if(execution?.phase!=="accepted"||execution.readOnly===true||!hashPresent(execution.review?.reviewSha256)||!beginPost(false,kind+"-preview"))return;
    const expectedHash=execution.review.reviewSha256;
    try{
      const {value}=await sendJson(kind+"-preview",{expectedHash});
      if(!Array.isArray(value.files))throw Error();
      if(kind==="apply"&&(value.schema!=="negi-task3-application-preview/1"||value.id!==id||value.reviewSha256!==expectedHash||!hashPresent(value.previewSha256)))throw Error();
      if(kind==="undo"&&(value.schema!=="negi-task-application-undo-action-preview/1"||value.operationId!==id||value.configSha256!==view.configSha256||(value.canRollback&&!hashPresent(value.previewSha256))))throw Error();
      confirmConnection();targetPreview={kind,value};
    }catch(error){
      if(error.message==="login"||error.message==="offline")loseConnection(error);
      else previewError=true;
    }finally{endPost();}
  }
  function showEditConflict(result){
    if(result.status!==409||result.value?.code!=="scope-occupied")return false;
    const c=result.value.conflict;
    const owner=c.taskId?"依頼 "+c.taskId+"（"+c.host+"）":"別の依頼";
    const next=c.phase==="uncertain"?"切断前の作業が停止したか確認してください。切断だけでは予約は解除されません。":
      c.phase==="ready"?"受信待ちです。引き継ぎを完了するか、送信側で取消状況を確認してください。":
      "先の作業の予約が解除されるまで待つか、編集範囲を分けて計画を作成してください。";
    $("conflict-text").textContent="開始を保留しました。「"+c.path+"」が"+owner+"の編集範囲と重なります。"+next+" 解消後にもう一度開始条件を確認してください。";
    $("conflict-link").href="/planning/development"+(c.taskId?"#task-"+encodeURIComponent(c.taskId):"");
    $("conflict").hidden=false;
    return true;
  }
  function startExecution(){if(execution?.canStart)void postExecution("start",view.configSha256,202);}
  async function postExecution(action,expectedHash,statusCode,fields={},singleStep=false){
    const stopping=action==="stop";
    if(view?.phase!=="registered"||!hashPresent(expectedHash)||(stopping&&pendingStop&&stopIdentity(execution)!=="same")||!beginPost(stopping,action))return;
    if(stopping)trackStop({configSha256:view.configSha256,stopSha256:expectedHash,
      observationId:hashPresent(execution?.stopObservationId)?execution.stopObservationId:null});
    try{
      if(action==="start"&&view.planningReceipt&&!mobile){
        $("conflict").hidden=true;
        const review=await sendJson(singleStep?"step-preview":"start-preview",{expectedHash});
        if(showEditConflict(review))return;
        if(singleStep && (!review.value?.formal || review.value.singleStep!==true))throw Error("unavailable");
        if(review.status!==200||typeof review.value?.formal!=="boolean")throw Error("unavailable");
        if(review.value.formal){
          const s=review.value.summary;
          if(!hashPresent(review.value.token)||s.draftId!==id||s.config!==expectedHash||s.approval!==view.approvalSha256||
              s.planningId!==view.planningReceipt.requestId||s.project!==view.planningReceipt.projectId||
              s.executionBudgetMicros!==0||s.operation!=="isolated-worktree")throw Error("unavailable");
          const question=[singleStep?"次の1工程だけを実行して停止しますか？ 後続の工程は自動で開始しません。":execution.resumable?"次の未実行工程から再開しますか？":"この正式依頼の隔離実行を承認しますか？",
            s.project+" 第"+s.revision+"版 ／ "+s.taskId,
            ...(s.shareOnStart?["開始時に目的・対象外・受入条件をTeamsの共有進捗に登録します。"]:[]),
            "隔離作業領域　"+s.draftId,"許可パス　"+s.paths.join("、"),
            "権限　"+s.policy.filesystem+" ／ 外部ネットワーク禁止",
            "Codex サブスク使用 ／ 追加API予算 0 ／ 制限 "+s.limits.timeLimitMinutes+"分",
            "開始確認の期限　"+new Date(review.value.expires).toLocaleTimeString(),
            "目的　"+s.goal,"対象外　"+s.later,"受入条件　"+s.success];
          if(!window.confirm(question.join("\n")))return;
          expectedHash=review.value.token;
        }
      }
      const {status,value}=await sendJson(action,{...fields,expectedHash});
      if(action==="start"&&showEditConflict({status,value}))return;
      if(status!==statusCode||!validExecution(value,view)||stopping&&value.phase!=="stopping")throw Error("unavailable");
      if(stopping)trackStop(null);
      confirmConnection();execution=value;
    }catch(error){
      if(!stopping)locked=true;
      loseConnection(error);
    }finally{endPost();}
  }
  function resumeStatus(){
    if(document.hidden){clearTimeout(refreshTimer);closeLiveOutput();pauseResultProgress();return;}
    if(resultProgress)void readResultProgress(resultProgress);
    if(view?.phase==="registered"||connection==="offline"||connection==="unavailable")void readStatus(true);
  }
  window.addEventListener("offline",()=>{
    if(connection==="login")return;
    revision++;
    const previousRead=reading;reading=null;previousRead?.controller.abort();
    pauseResultProgress();loseConnection(Error("offline"));renderView();scheduleRefresh();
  });
  window.addEventListener("online",resumeStatus);
  window.addEventListener("hashchange",()=>{
    openedFlowAnchor=null;revealFlowAnchor();
    if(window.location?.hash==="#t3-activity"&&connection==="online"&&view?.phase==="registered"&&execution)void readActivity();
  });
  window.addEventListener("pagehide",()=>{clearTimeout(refreshTimer);closeLiveOutput();pauseResultProgress();});
  window.addEventListener("pageshow",event=>{if(event.persisted)resumeStatus();});
  document.addEventListener("visibilitychange",resumeStatus);
  ackInput.addEventListener("change",()=>{ack=ackInput.checked;renderView();});
  refresh.addEventListener("click",()=>void readStatus());
  $("work-adopt").addEventListener("click",()=>{
    if(!currentWorkPin)return;
    workStorageFailed=!saveWorkPin(currentWorkPin);
    renderWorkReturn();
  });
  $("activity-load").addEventListener("click",()=>void readActivity());
  $("recovery-activity").addEventListener("click",()=>{
    const step=recoveryStep();
    if(connection==="online"&&execution?.phase==="needs-reconciliation"&&step!==null)void readActivity(step);
  });
  $("live-toggle").addEventListener("click",()=>{
    if(liveOpen){closeLiveOutput();return;}
    if(!canReadLiveOutput())return;
    liveOpen=true;liveRefresh=true;
    const button=$("live-toggle");button.textContent="出力を閉じる";button.setAttribute("aria-expanded","true");
    $("live-body").hidden=false;setLiveOutput("自宅PCから出力を取得しています。");
    void readLiveOutput();
  });
  $("pause").addEventListener("click",()=>{if(execution?.phase==="running"&&!execution.pausing)void postExecution("pause",execution.stopSha256,202);});
  $("stop").addEventListener("click",()=>{if(execution?.phase==="running")void postExecution("stop",execution.stopSha256,202);});
  renderView();void readStatus();
})();
</script></main></div>`;
}
