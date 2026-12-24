import { task3ProjectFlowHtml, task3ProjectFlowStyles, task3ProjectFlowScript } from "./task3ProjectFlow.ts";
import { negiPageStart } from "../../shared/material3.ts";
import { task3BridgeImagePath, task3BridgeInputHeaderName, task3PlanningHoldMessages, task3PlanningReuseHeaderName,
  type Task3BridgeImagePin, type Task3BridgeInputPin, type Task3FollowUpContext, type Task3FollowUpPin, type Task3PlanningReusePin } from "../../shared/task3Planning.ts";

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const styles = task3ProjectFlowStyles + String.raw`
.tp-page { max-width:1040px; min-width:0; }
.tp-page *, .tp-page *::before, .tp-page *::after { box-sizing:border-box; }
.tp-intro { max-width:760px; }
.tp-layout { display:grid; grid-template-columns:minmax(0,1.15fr) minmax(280px,.85fr); gap:20px; align-items:start; }
.tp-layout.tp-receipt-only { grid-template-columns:minmax(0,1fr); max-width:720px; }
.tp-card { min-width:0; padding:clamp(18px,3vw,28px); border-radius:24px; }
.tp-card[hidden] { display:none; }
.tp-card h2 { margin:0 0 14px; }
.tp-card h3 { margin:24px 0 8px; }
.tp-fields { display:grid; gap:18px; min-width:0; }
.tp-fields label { display:block; font-weight:650; margin-bottom:7px; }
.tp-fields select, .tp-fields textarea { display:block; width:100%; max-width:100%; min-width:0; border:1px solid var(--md-outline); border-radius:14px; padding:12px 14px; color:var(--md-on-surface); background:var(--md-surface-low); font:inherit; }
.tp-fields select { min-height:48px; }
.tp-fields textarea { min-height:156px; resize:vertical; line-height:1.55; }
.tp-fields select:focus-visible, .tp-fields textarea:focus-visible, .tp-button:focus-visible, .tp-link:focus-visible { outline:3px solid var(--md-primary); outline-offset:3px; }
.tp-help, .tp-muted { color:var(--md-on-surface-variant); font-size:13px; line-height:1.55; }
.tp-help { margin:7px 0 0; }
.tp-bytes { justify-self:end; margin:-12px 0 0; color:var(--md-on-surface-variant); font-size:12px; font-variant-numeric:tabular-nums; }
.tp-state { min-height:28px; margin:0 0 18px; color:var(--md-on-surface-variant); }
.tp-state[data-tone=error] { color:var(--md-error); }
.tp-state[data-tone=success] { color:var(--md-primary); font-weight:700; }
.tp-notice { margin:0 0 18px; padding:14px 16px; border-radius:16px; color:var(--md-on-secondary-container); background:var(--md-secondary-container); line-height:1.5; }
.tp-notice[hidden], .tp-result-text[hidden] { display:none; }
.tp-notice[data-tone=error] { color:var(--md-on-error-container); background:var(--md-error-container); }
.tp-actions { display:flex; flex-wrap:wrap; gap:10px; margin-top:20px; }
.tp-button { min-height:48px; }
.tp-result-head { display:flex; align-items:flex-start; gap:10px; min-width:0; margin-bottom:10px; }
.tp-phase { flex:none; }
.tp-result-label { min-width:0; margin:2px 0 0; font-size:18px; overflow-wrap:anywhere; }
.tp-result-text { max-width:100%; margin:12px 0; padding:14px; border-radius:14px; background:var(--md-surface-low); color:var(--md-on-surface); white-space:pre-wrap; overflow-wrap:anywhere; word-break:break-word; font:inherit; line-height:1.55; }
.tp-bridge-image { display:block; max-width:100%; height:auto; margin:12px 0; }
.tp-drafts { display:grid; gap:9px; min-width:0; margin-top:14px; }
.tp-link { display:block; min-width:0; width:fit-content; max-width:100%; padding:10px 14px; border-radius:999px; color:var(--md-on-primary-container); background:var(--md-primary-container); overflow-wrap:anywhere; }
.tp-separation { margin:18px 0 0; padding-top:16px; border-top:1px solid var(--md-outline-variant); color:var(--md-on-surface-variant); font-size:13px; line-height:1.55; }
.tp-byte-error { color:var(--md-error); }
@media (max-width:760px) { .tp-layout { grid-template-columns:minmax(0,1fr); } }
@media (max-width:599px) {
  .negi-ui .md-page-heading { display:block; }
  .tp-card { padding:20px; border-radius:22px; }
  .tp-actions { flex-direction:column; align-items:stretch; }
  .tp-actions .tp-button { width:100%; }
  .tp-result-head { display:block; }
  .tp-result-label { margin-top:9px; }
}
@media (prefers-reduced-motion:reduce) { .tp-page *, .tp-page *::before, .tp-page *::after { animation:none!important; transition:none!important; scroll-behavior:auto!important; } }
`;

/** Dedicated request-to-plan surface. Sending is explicit; execution approval remains separate. */
type BridgeInput = { pin: Task3BridgeInputPin; item: { projectId: string; path: string; sha256: string; bytes: number } &
  ({ kind: "text"; text: string } | { kind: "png" }); appendixBytes: number };
type ReusedRequest = Task3PlanningReusePin & { text: string; hadImage: boolean; prefix: string; image?: Task3BridgeImagePin };
export function task3PlanningPageHtml(followUp?: Task3FollowUpContext,
  view: { mobile?: boolean; followUpStatusOnly?: Task3FollowUpPin; bridgeInput?: BridgeInput; bridgeStatusOnly?: Task3BridgeInputPin;
    reusedRequest?: ReusedRequest; reuseUnavailable?: Task3PlanningReusePin } = {}): string {
  const statusOnly = Boolean(view.followUpStatusOnly || view.bridgeStatusOnly || view.reuseUnavailable);
  const archiveStatusOnly = Boolean(view.followUpStatusOnly?.archiveSha256);
  const liveStatusOnly = view.followUpStatusOnly && !archiveStatusOnly ? view.followUpStatusOnly : undefined;
  const heading = archiveStatusOnly ? "復元した依頼の受付を確認" : liveStatusOnly ? "修正依頼の受付を確認" :
    view.bridgeStatusOnly ? "資料付き依頼の受付を確認" : view.reuseUnavailable ? "新しい依頼の受付を確認" :
      view.reusedRequest ? "このプロジェクトに依頼" : "依頼を計画する";
  const start = negiPageStart(heading, "task")
    .replace("</head>", `<style>${styles}</style></head>`);
  const pin = view.followUpStatusOnly ?? followUp;
  const archiveSource = pin?.archiveSha256 ? [pin.taskId, pin.reviewSha256, pin.archiveSha256].join(":") : null;
  const reviewSource = pin && !pin.archiveSha256 ? [pin.taskId, pin.reviewSha256].join(":") : null;
  const bridge = view.bridgeInput, bridgePin = bridge?.pin ?? view.bridgeStatusOnly;
  const bridgeSource = bridgePin ? [bridgePin.taskId, bridgePin.manifestSha256, bridgePin.artifactId].join(":") : null;
  const reuse = view.reusedRequest ?? view.reuseUnavailable;
  const originalReceipt = reuse ? "/task-plans/v3?project=" + encodeURIComponent(reuse.projectId) +
    "&amp;request=" + encodeURIComponent(reuse.requestId) : null;
  return start + String.raw`
<div class="md-page-heading tp-page"><div><div class="md-eyebrow">${statusOnly ? "REQUEST STATUS" : "PLAN A REQUEST"}</div><h1>${heading}</h1><p class="tp-intro">${statusOnly ?
    "参照元を開けない間も、このタブに保存した受付の状態を確認できます。" :
    "依頼を送ると、保存済みの担当が計画案をまとめます。計画案を保存することと、Taskの実行を承認することは別の操作です。"}</p></div></div>
${reuse ? `<div id="tp-project-flow">${task3ProjectFlowHtml({ projectId: reuse.projectId, requestId: reuse.requestId, stage: "request" })}</div>` : '<p><a href="/task-plans/v3">← ホームへ</a></p>'}
${view.mobile ? "" : '<p><a href="/planning/development">正式な開発依頼を作成・確認</a></p>'}
<p id="tp-state" class="tp-state" role="status" aria-live="polite" data-tone="neutral">保存状態を確認しています。</p>
${view.bridgeStatusOnly ? `<p><a href="/file-bridge?task=${encodeURIComponent(view.bridgeStatusOnly.taskId)}">資料タスクへ戻る</a></p>` : ""}
${liveStatusOnly ? `<p><a href="/task-plans/v3?id=${encodeURIComponent(liveStatusOnly.taskId)}">元のTask3を開く</a></p>` : ""}
${view.reuseUnavailable ? `<p><a href="${originalReceipt}">元の計画受付を開く</a></p>` : ""}
<section id="tp-notice" class="tp-notice" role="status" aria-live="polite" hidden></section>
<div class="tp-layout tp-page${statusOnly ? " tp-receipt-only" : ""}">
  <section class="md-surface tp-card" aria-labelledby="tp-form-title"${statusOnly ? " hidden" : ""}>
    <h2 id="tp-form-title">依頼内容</h2>
    ${followUp ? `<details open><summary>元のTask3とレビューの版</summary><pre id="tp-follow-up" class="tp-result-text"></pre>${
      followUp.archiveSha256 && view.mobile ? '<p class="tp-help">差分の詳細はPCの復元履歴で確認できます。</p>' :
        `<a href="${followUp.archiveSha256 ? "/storage/archive?id=" : "/task-plans/v3?id="}${followUp.taskId}">元のTask3を開く</a>`}</details>` : ""}
    ${view.reusedRequest ? `<details><summary>元の計画受付の依頼文</summary><pre id="tp-reuse-text" class="tp-result-text"></pre>
      <p>必要な場合だけ依頼文を下書きにコピーし、今回の指示に合わせて編集してください。</p>
      ${view.reusedRequest.image ? `<p>元の参照画像 · ${escape(view.reusedRequest.image.path)} · ${view.reusedRequest.image.bytes} B</p>
        <img id="tp-reuse-image-preview" class="tp-bridge-image" src="${escape(task3BridgeImagePath(view.reusedRequest.image))}" alt="${escape(view.reusedRequest.image.path)}">
        <pre class="tp-result-text">SHA-256 ${escape(view.reusedRequest.image.sha256)}</pre>
        <label><input id="tp-include-reuse-image" type="checkbox"> 元の参照画像を今回の依頼にも添付する</label>
        <p>選択して送信すると、この画像がCodexの計画担当に渡ります。</p>` :
        view.reusedRequest.hadImage ? "<p>元の参照画像は元の計画受付から確認できます。今回の依頼には添付されません。</p>" : ""}
      <button id="tp-copy-reuse" class="md-tonal tp-button" type="button" disabled>元の依頼文を下書きにコピー</button>
      <p><a href="${originalReceipt}">元の計画受付を開く</a></p></details>` : ""}
    <form id="tp-form" class="tp-fields">
      ${bridge ? `<details open><summary>添付するFile Bridge資料</summary>
        <p>${escape(bridge.item.path)} · ${bridge.item.bytes} B</p><pre class="tp-result-text">SHA-256 ${escape(bridge.item.sha256)}</pre>
        ${bridge.item.kind === "png" ? `<img id="tp-bridge-preview" class="tp-bridge-image" src="${escape(task3BridgeImagePath(bridge.pin))}" alt="${escape(bridge.item.path)}">` :
          `<pre id="tp-bridge-preview" class="tp-result-text">\n${escape(bridge.item.text)}</pre>`}
        <p>${bridge.item.kind === "png" ? "送信すると、上の画像が選択したCodexの計画担当に渡ります。画像に写っている内容を確認してください。" : "送信すると、上の資料の内容が選択した計画担当に渡ります。"}</p>
        <label><input id="tp-include-bridge" type="checkbox" required> この資料を依頼に添付する</label>
        <p><a href="/file-bridge?task=${encodeURIComponent(bridge.pin.taskId)}">資料タスクへ戻る</a></p></details>` : ""}
      <div><label for="tp-project">プロジェクト</label><select id="tp-project" required disabled aria-describedby="tp-project-help tp-application-storage"><option value="">一覧を確認しています</option></select><p id="tp-project-help" class="tp-help">プロジェクトごとに、直近の依頼の状態を確認します。</p><p id="tp-application-storage" class="tp-help" role="status" hidden>リポジトリとTask3の状態が別のドライブです。追加・削除で退避するファイルの実体はGitの管理フォルダに保存します。</p></div>
      <div><label for="tp-choice">計画を作る担当とモデル</label><select id="tp-choice" required disabled aria-describedby="tp-choice-help"><option value="">担当を確認しています</option></select><p id="tp-choice-help" class="tp-help">引継ぎが必要な担当は、この画面から選べません。</p><p id="tp-handoff" class="tp-help" hidden></p></div>
      <div><label for="tp-text">何をしてほしいか</label><textarea id="tp-text" rows="7" maxlength="12000" required disabled aria-describedby="tp-text-help tp-bytes" placeholder="目的、対象、守ってほしいこと、完了の条件を書いてください。"></textarea><p id="tp-text-help" class="tp-help">未送信の入力はプロジェクトごとに保持し、この画面を閉じると破棄します。送信後は自動で再送しません。</p><p id="tp-bytes" class="tp-bytes">0 / 12,000 bytes</p></div>
      <div class="tp-actions"><button id="tp-submit" class="md-primary tp-button" type="submit" disabled>計画案を依頼</button></div>
    </form>
  </section>
  <section class="md-surface tp-card" aria-labelledby="tp-status-title">
    <h2 id="tp-status-title">依頼の状態</h2>
    <div class="tp-result-head"><span id="tp-phase" class="md-chip tp-phase">未送信</span><p id="tp-result-label" class="tp-result-label">プロジェクトを選ぶと、直近の依頼状態を表示します。</p></div>
    <p id="tp-execution" class="tp-muted">この画面からTaskの実行は始まりません。</p>
    <pre id="tp-result-text" class="tp-result-text" hidden></pre>
    <div id="tp-drafts" class="tp-drafts" aria-label="保存した計画案"></div>
    <p id="tp-status-note" class="tp-muted"></p>
    ${view.mobile ? '<p id="tp-observed" class="tp-muted" aria-live="polite" hidden></p>' : ""}
    <div class="tp-actions"><button id="tp-new" class="md-primary tp-button" type="button" hidden>新しい依頼を作成</button><button id="tp-refresh" class="md-tonal tp-button" type="button">状態を更新</button></div>
    <div id="tp-close-missing" hidden><p>元の受付先にこの依頼の記録がありません。このIDを終了すると、遅れて届いた同じ依頼を受け付けなくなります。</p>
      <button id="tp-close" class="md-tonal tp-button" type="button">未受付の依頼IDを終了</button></div>
    <p class="tp-separation">計画案が保存されたら、内容を確認してから別画面で実行を承認します。ここで実行が始まることはありません。</p>
  </section>
</div>
</main></div><script>
(() => {
  const followUp=${JSON.stringify(followUp ?? null).replaceAll("<", "\\u003c")};
  const archiveSource=${JSON.stringify(archiveSource)},archiveStatusOnly=${archiveStatusOnly},mobile=${Boolean(view.mobile)};
  const reviewSource=${JSON.stringify(reviewSource)},liveStatusOnly=${Boolean(liveStatusOnly)},followUpStatusOnly=archiveStatusOnly||liveStatusOnly;
  const bridgeSource=${JSON.stringify(bridgeSource)},bridgeStatusOnly=${Boolean(view.bridgeStatusOnly)};
  const reuse=${JSON.stringify(view.reusedRequest ?? null).replaceAll("<", "\\u003c")},reuseUnavailable=${Boolean(view.reuseUnavailable)};
  const reuseSource=${JSON.stringify(reuse ? reuse.projectId + ":" + reuse.requestId : null)},reuseHeader=${JSON.stringify(task3PlanningReuseHeaderName)};
  const requestPrefix=followUp?.prefix??reuse?.prefix??"",statusOnly=followUpStatusOnly||bridgeStatusOnly||reuseUnavailable;
  const bridgeProject=${JSON.stringify(bridge?.item.projectId ?? null).replaceAll("<", "\\u003c")},bridgeBytes=${bridge?.appendixBytes ?? 0};
  const bridgeHeader=${JSON.stringify(task3BridgeInputHeaderName)},pinnedProject=followUp?.projectId??bridgeProject??reuse?.projectId;
  const bridgeImage=${bridge?.item.kind === "png"};
  const bridgePreview=bridgeImage?document.getElementById("tp-bridge-preview"):null;
  const reuseImage=reuse?.image??null,includeReuseImage=document.getElementById("tp-include-reuse-image");
  const reuseImagePreview=reuseImage?document.getElementById("tp-reuse-image-preview"):null;
  function needsImage(){return bridgeImage||Boolean(includeReuseImage?.checked);}
  function selectedImagePreview(){return bridgeImage?bridgePreview:reuseImagePreview;}
  const followUpHeader=followUp&&[followUp.taskId,followUp.reviewSha256,
    ...(followUp.archiveSha256?[followUp.archiveSha256,followUp.targetConfigurationSha256]:[])].join(":");
  const requestKey="negi.task3Planning.pendingRequest.v1";
  const phaseKey="negi.task3Planning.phase.v1";
  const authorityHeader="X-Negi-Planning-Authority";
  const holdMessages=${JSON.stringify(task3PlanningHoldMessages)};
  const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const phases=["received","starting","running","completed","failed","interrupted","not-sent","needs-reconciliation"];
  const terminal=new Set(["completed","failed","interrupted","not-sent"]);
  const phaseNames={received:"依頼を受け付けました",starting:"計画の準備中です",running:"計画案を作成しています",completed:"計画担当の応答が完了しました",failed:"計画案を保存できませんでした",interrupted:"計画案の作成が中断されました","not-sent":"依頼は送信されませんでした","needs-reconciliation":"以前の依頼の状態を確認できません"};
  const $=name=>document.getElementById("tp-"+name);
  const projectSelect=$("project"),choiceSelect=$("choice"),input=$("text"),submit=$("submit"),refresh=$("refresh");
  const state=$("state"),notice=$("notice"),phaseLabel=$("phase"),resultLabel=$("result-label"),resultText=$("result-text"),drafts=$("drafts"),statusNote=$("status-note"),bytes=$("bytes"),handoff=$("handoff");
  const observed=$("observed");
  let catalog=null,catalogAuthority=null,catalogVerified=false,catalogBusy=false,statusBusy=false,storageUnavailable=false;
  let pending=null,pendingStatus=null,selectedProjectId="",globalMessage="保存状態を確認しています。",globalTone="neutral";
  let pendingObserved=null,watchTimer=null;
  const heads=new Map(),draftsOpen=new Set();const newRequest=$("new");
  // Unsent text belongs to its selected project, including catalog fallback.
  // Keep it only in this page; pending requests retain their separate identity.
  const projectInputs=new Map();let inputProjectId="";
  const closeMissing=$("close-missing"),closeButton=$("close");
  const includeBridge=$("include-bridge");
  let missing=false;
  function plain(value){return value!==null&&typeof value==="object"&&!Array.isArray(value);}
  function exact(value,names){return plain(value)&&Object.keys(value).sort().join(",")===[...names].sort().join(",");}
  function validUuid(value){return typeof value==="string"&&UUID.test(value);}
  function safeId(value,max=100){return typeof value==="string"&&value.length>0&&value.length<=max&&!/[\0\r\n]/.test(value);}
  function validRequest(value){return exact(value,["requestId","projectId","selectionId","text"])&&validUuid(value.requestId)&&safeId(value.projectId)&&safeId(value.selectionId,200)&&typeof value.text==="string"&&value.text.trim().length>0&&!value.text.includes("\0")&&new TextEncoder().encode(value.text).byteLength<=12000;}
  function validStatus(value,requestId,projectId){return exact(value,["requestId","projectId","phase","text","draftIds","executionStarted","noAutomaticRetry"])&&value.requestId===requestId&&validUuid(value.requestId)&&safeId(value.projectId)&&(!projectId||value.projectId===projectId)&&phases.includes(value.phase)&&typeof value.text==="string"&&value.text.length<=200000&&Array.isArray(value.draftIds)&&value.draftIds.length<=100&&value.draftIds.every(validUuid)&&new Set(value.draftIds).size===value.draftIds.length&&value.executionStarted===false&&value.noAutomaticRetry===true;}
  function validCatalog(value){if(!exact(value,["available","unavailableReason","projects"])||typeof value.available!=="boolean"||!Array.isArray(value.projects)||value.projects.length>300)return false;if(value.available?value.unavailableReason!==null:!(typeof value.unavailableReason==="string"&&Object.hasOwn(holdMessages,value.unavailableReason)))return false;const ids=new Set();for(const project of value.projects){if(!exact(project,["id","title","choices","latestRequestId",...(project?.applicationStorage==="different-volume"?["applicationStorage"]:[])])||!safeId(project.id)||typeof project.title!=="string"||project.title.length>200||!Array.isArray(project.choices)||project.choices.length>1000||(project.latestRequestId!==null&&!validUuid(project.latestRequestId))||ids.has(project.id))return false;ids.add(project.id);const choiceIds=new Set();for(const choice of project.choices){if(!exact(choice,["id","version","role","model","effort","handoffRequired",...(choice?.imageSupported===true?["imageSupported"]:[])])||!safeId(choice.id,200)||!Number.isSafeInteger(choice.version)||choice.version<1||![choice.role,choice.model,choice.effort].every(item=>typeof item==="string"&&item.length>0&&item.length<=200&&!/[\0\r\n]/.test(item))||typeof choice.handoffRequired!=="boolean"||choiceIds.has(choice.id))return false;choiceIds.add(choice.id);}}return true;}
  function validAuthority(value){return typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);}
  function validMarker(value){
    return exact(value,["schema","requestId","projectId","phase",...(value?.archiveSource===undefined?[]:["archiveSource"]),
      ...(value?.reviewSource===undefined?[]:["reviewSource"]),...(value?.bridgeSource===undefined?[]:["bridgeSource"]),
      ...(value?.reuseSource===undefined?[]:["reuseSource"]),...(value?.authority===undefined?[]:["authority"])])&&
      (value.archiveSource===undefined||typeof value.archiveSource==="string"&&/^[a-f0-9-]{36}:[a-f0-9]{64}:[a-f0-9]{64}$/.test(value.archiveSource))&&
      (value.reviewSource===undefined||typeof value.reviewSource==="string"&&/^[a-f0-9-]{36}:[a-f0-9]{64}$/.test(value.reviewSource))&&
      (value.bridgeSource===undefined||typeof value.bridgeSource==="string"&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}:[a-f0-9]{64}:artifact-[a-f0-9]{64}$/.test(value.bridgeSource))&&
      (value.reuseSource===undefined||typeof value.reuseSource==="string"&&safeId(value.projectId)&&
        value.reuseSource.startsWith(value.projectId+":")&&validUuid(value.reuseSource.slice(value.projectId.length+1)))&&
      [value.archiveSource,value.reviewSource,value.bridgeSource,value.reuseSource].filter(Boolean).length<=1&&
      (value.authority===undefined||validAuthority(value.authority))&&value.schema==="negi-task3-planning-marker/1"&&
      validUuid(value.requestId)&&safeId(value.projectId)&&typeof value.phase==="string"&&value.phase.length<=40;
  }
  function say(value,tone="neutral"){globalMessage=value;globalTone=tone;state.textContent=value;state.dataset.tone=tone;}
  function storedMarker(phase){
    if(!pending||!pending.requestId||!pending.projectId)return false;
    const {requestId,projectId,archiveSource,reviewSource,bridgeSource,reuseSource,authority}=pending;
    try{
      sessionStorage.setItem(phaseKey,JSON.stringify({schema:"negi-task3-planning-marker/1",requestId,projectId,phase,
        ...(archiveSource?{archiveSource}:{}),...(reviewSource?{reviewSource}:{}),...(bridgeSource?{bridgeSource}:{}),
        ...(reuseSource?{reuseSource}:{}),...(authority?{authority}:{})}));
      return true;
    }catch{return false;}
  }
  function clearStored(){try{sessionStorage.removeItem(requestKey);}catch{}try{sessionStorage.removeItem(phaseKey);}catch{}}
  function restorePending(){
    let raw;
    try{raw=sessionStorage.getItem(requestKey);}catch{storageUnavailable=true;return;}
    if(raw===null)return;
    let value=null,marker=null;
    try{value=JSON.parse(raw);}catch{}
    try{const parsed=JSON.parse(sessionStorage.getItem(phaseKey));if(validMarker(parsed))marker=parsed;}catch{}
    const valid=validRequest(value);
    if(statusOnly&&(!marker||(marker.archiveSource??null)!==archiveSource||(marker.reviewSource??null)!==reviewSource||(marker.bridgeSource??null)!==bridgeSource||
      (marker.reuseSource??null)!==reuseSource||(liveStatusOnly||reuseUnavailable)&&!validAuthority(marker.authority)||
      valid&&(marker.requestId!==value.requestId||marker.projectId!==value.projectId)))return;
    const requestId=statusOnly?marker.requestId:validUuid(value?.requestId)?value.requestId:marker?.requestId??null;
    const projectId=statusOnly?marker.projectId:safeId(value?.projectId)?value.projectId:marker?.projectId??null;
    const original=marker?.requestId===requestId&&marker.projectId===projectId?marker:null;
    pending={raw,request:!statusOnly&&valid?value:null,requestId,projectId,previousHead:null,phase:"restored",
      archiveSource:original?.archiveSource??null,reviewSource:original?.reviewSource??null,bridgeSource:original?.bridgeSource??null,
      reuseSource:original?.reuseSource??null,authority:original?.authority??null};
  }
  async function jsonFetch(path,options){
    const controller=mobile?new AbortController():null;
    const deadline=controller&&setTimeout(()=>controller.abort(),options?.method==="POST"?30000:12000);
    try{
      const response=await fetch(path,{credentials:"same-origin",cache:"no-store",...(options||{}),
        ...(controller?{signal:controller.signal}:{}),headers:{Accept:"application/json",...options?.headers}});
      if(mobile&&response.status===401)location.replace("/login?returnTo="+encodeURIComponent(location.pathname+location.search));
      let value=null;try{value=await response.json();}catch{}
      return{response,value};
    }finally{clearTimeout(deadline);}
  }
  function projectRows(){const rows=catalog?.projects??[];return statusOnly?[]:pinnedProject?rows.filter(project=>project.id===pinnedProject):rows;}
  function currentProject(){return projectRows().find(project=>project.id===projectSelect.value)||null;}
  function canChoose(choice){return !choice.handoffRequired&&(!needsImage()||choice.imageSupported===true);}
  function currentChoice(){const project=currentProject();return project?.choices.find(choice=>choice.id===choiceSelect.value&&canChoose(choice))||null;}
  function currentHead(project){if(!project)return null;const stored=heads.get(project.id);if(stored)return stored;if(project.latestRequestId)return{requestId:project.latestRequestId,status:null,unknown:true};return null;}
  function headBlocks(project){const head=currentHead(project);return Boolean(head&&head.requestId&&(head.unknown||!head.status||!terminal.has(head.status.phase)));}
  function setHead(projectId,requestId,status,unknown=false,at=status?Date.now():null){if(!projectId)return;heads.set(projectId,{requestId,status,unknown,at});}
  function selectProjectInput(projectId){if(projectId===inputProjectId)return;if(inputProjectId){if(input.value)projectInputs.set(inputProjectId,input.value);else projectInputs.delete(inputProjectId);}inputProjectId=projectId;input.value=projectInputs.get(projectId)??"";}
  function renderProjects(){const prior=selectedProjectId||projectSelect.value;projectSelect.replaceChildren();const rows=projectRows();for(const project of rows){const option=document.createElement("option");option.value=project.id;option.textContent=project.title;projectSelect.append(option);}if(rows.some(project=>project.id===prior))projectSelect.value=prior;else projectSelect.value=rows[0]?.id||"";selectedProjectId=projectSelect.value;selectProjectInput(selectedProjectId);if(catalog.available)for(const id of projectInputs.keys())if(!rows.some(project=>project.id===id))projectInputs.delete(id);renderChoices();}
  function needsNewRequest(project){const head=currentHead(project);return Boolean(project&&head?.status&&terminal.has(head.status.phase)&&!draftsOpen.has(project.id));}
  function renderChoices(){const project=currentProject(),prior=choiceSelect.value;choiceSelect.replaceChildren();const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent=project?.choices.length?"担当を選択してください":"選べる担当がありません";choiceSelect.append(placeholder);let firstEnabled="",hasHandoff=false;for(const choice of project?.choices||[]){const option=document.createElement("option");option.value=choice.id;option.textContent="保存版 v"+choice.version+" · "+choice.role+" · "+choice.model+" / "+choice.effort+(choice.handoffRequired?" · 別の引継ぎが必要":"");if(needsImage()&&!choice.imageSupported)option.textContent+=" · 画像対応を確認できません";option.disabled=!canChoose(choice);if(choice.handoffRequired)hasHandoff=true;if(!option.disabled&&!firstEnabled)firstEnabled=choice.id;choiceSelect.append(option);}if([...choiceSelect.options].some(option=>option.value===prior&&!option.disabled))choiceSelect.value=prior;else choiceSelect.value=firstEnabled;handoff.hidden=!hasHandoff;handoff.textContent=hasHandoff?"別の担当から成果を引き継ぐ必要がある選択肢は、この画面では選べません。":"";}
  function statusForProject(project){if(pending&&pending.projectId===project?.id&&pendingStatus)return pendingStatus;return currentHead(project)?.status||null;}
  function renderStatus(){if(reuse)renderProjectFlow($("project-flow"),{projectId:reuse.projectId,requestId:reuse.requestId,stage:"request",title:currentProject()?.title});const project=currentProject(),status=statusForProject(project);drafts.replaceChildren();resultText.hidden=true;resultText.textContent="";statusNote.textContent="";if(pending){phaseLabel.textContent=pendingStatus?phaseNames[pendingStatus.phase]:pending.phase==="posting"?"依頼を送っています":"依頼の状態を確認してください";resultLabel.textContent=pendingStatus?phaseNames[pendingStatus.phase]:pending.phase==="posting"?"送信結果を確認しています。":"保存した依頼を状態確認中です。";if(pendingStatus&&pendingStatus.text){resultText.textContent=pendingStatus.text;resultText.hidden=false;}if(pendingStatus)renderDraftLinks(pendingStatus);statusNote.textContent=pendingStatus&&terminal.has(pendingStatus.phase)?"状態を確認しました。":"再送せず、「状態を更新」から同じ依頼の状態を確認してください。";return;}if(status){phaseLabel.textContent=phaseNames[status.phase];resultLabel.textContent=phaseNames[status.phase];if(status.text){resultText.textContent=status.text;resultText.hidden=false;}renderDraftLinks(status);const head=currentHead(project);statusNote.textContent=head?.unknown?"前回の依頼を確認できません。再送せず、状態を更新してください。":terminal.has(status.phase)?(needsNewRequest(project)?"この依頼は終了しました。「新しい依頼を作成」から次の依頼を入力できます。":reuse?"元の依頼文を参照して、今回の指示を入力できます。":followUp?"元のTask3の結果を参照して、後続の指示を入力できます。":"この依頼は終了しました。次の依頼を入力できます。"):"前回の依頼が進行中です。同じプロジェクトへの新しい依頼は保留しています。";return;}if(statusOnly){phaseLabel.textContent="照合待ち";resultLabel.textContent="このタブに照会対象の受付がありません。";return;}const head=project&&currentHead(project);if(head?.unknown){phaseLabel.textContent="状態を確認してください";resultLabel.textContent="前回の依頼の状態を確認できません。";statusNote.textContent="再送せず、「状態を更新」を押してください。";}else if(head?.requestId){phaseLabel.textContent="状態を確認しています";resultLabel.textContent="前回の依頼の状態を確認しています。";statusNote.textContent="状態の確認が終わるまで、このプロジェクトには新しい依頼を送りません。";}else{phaseLabel.textContent="未送信";resultLabel.textContent=project?"このプロジェクトに確認対象の依頼はありません。":"プロジェクトを選ぶと、直近の依頼状態を表示します。";}}
  ${task3ProjectFlowScript}
  function renderDraftLinks(status){if(reuse)renderProjectFlow($("project-flow"),{projectId:reuse.projectId,requestId:reuse.requestId,taskId:status.draftIds[0],stage:"request",title:currentProject()?.title});for(const id of status.draftIds){const link=document.createElement("a");link.className="tp-link";link.href="/task-plans/v3?id="+encodeURIComponent(id)+"#t3-plan-panel";link.textContent="次へ · 計画案を確認";drafts.append(link);}}
  function render(){const project=currentProject(),projectBlocked=headBlocks(project),needsNew=needsNewRequest(project),busy=catalogBusy||statusBusy||Boolean(pending);state.textContent=globalMessage;state.dataset.tone=globalTone;const unavailable=statusOnly||!catalog||!catalogVerified||!catalog.available;const canBrowse=Boolean(catalog)&&!catalogBusy&&!pending;$("application-storage").hidden=!catalogVerified||project?.applicationStorage!=="different-volume";projectSelect.disabled=!canBrowse||Boolean(pinnedProject);choiceSelect.disabled=!canBrowse||unavailable||storageUnavailable||projectBlocked||needsNew||!(project?.choices.some(canChoose));input.disabled=!canBrowse||unavailable||storageUnavailable||projectBlocked||needsNew||!project;submit.disabled=busy||unavailable||storageUnavailable||projectBlocked||needsNew||mobile&&navigator.onLine===false||bridgeSource&&!includeBridge?.checked||needsImage()&&!selectedImagePreview()?.naturalWidth||!currentChoice()||!input.value.trim()||input.value.includes("\0")||inputBytes()>12000;if(includeBridge)includeBridge.disabled=busy||unavailable||projectBlocked||needsNew;if(includeReuseImage)includeReuseImage.disabled=busy||unavailable||projectBlocked||needsNew;refresh.disabled=catalogBusy||statusBusy||mobile&&navigator.onLine===false;newRequest.hidden=!needsNew;newRequest.disabled=busy||unavailable||storageUnavailable;const overLimit=inputBytes()>12000;bytes.textContent=inputBytes().toLocaleString("ja-JP")+" / 12,000 bytes";bytes.classList.toggle("tp-byte-error",overLimit);if(statusOnly){notice.hidden=true;notice.textContent="";}else if(pending){notice.hidden=false;notice.dataset.tone="error";notice.textContent="この依頼の状態を確認するまで、新しい依頼は送信できません。";}else if(storageUnavailable){notice.hidden=false;notice.dataset.tone="error";notice.textContent="この画面で依頼を安全に保存できません。保存できる状態を確認してから依頼してください。";}else if(catalog?.available===false){notice.hidden=false;notice.dataset.tone="error";notice.textContent=holdMessages[catalog.unavailableReason];}else if(projectBlocked){notice.hidden=false;notice.dataset.tone="error";notice.textContent=currentHead(project)?.unknown?"このプロジェクトの前回の依頼を確認できません。再送せず、状態を更新してください。":"このプロジェクトの前回の依頼が終了するまで、新しい依頼は保留しています。";}else if(needsImage()&&project&&!project.choices.some(canChoose)){notice.hidden=false;notice.dataset.tone="neutral";notice.textContent="このプロジェクトで画像を送れる計画担当を確認できません。";}else if(!projectRows().length&&catalogVerified){notice.hidden=false;notice.dataset.tone="neutral";notice.textContent="依頼できるプロジェクトがありません。プロジェクト設定を確認してください。";}else{notice.hidden=true;notice.textContent="";}renderStatus();renderObserved();scheduleWatch();}
  function pendingRecord(request,raw,previousHead){return{raw,request,requestId:request.requestId,projectId:request.projectId,previousHead,
    phase:"posting",archiveSource,reviewSource,bridgeSource,reuseSource,authority:catalogAuthority};}
  function statusUrl(requestId){return "/api/planning/requests/"+encodeURIComponent(requestId);}
  function terminalStatus(status){return terminal.has(status?.phase);}
  function releasePending(message,tone){const old=pending;pending=null;pendingStatus=null;pendingObserved=null;if(old?.projectId)heads.set(old.projectId,old.previousHead||{requestId:null,status:null,unknown:false});clearStored();say(message,tone);}
  function finishWithStatus(status){pendingObserved=Date.now();if(statusOnly){pendingStatus=status;if(pending){pending.phase=status.phase;storedMarker(status.phase);}say(phaseNames[status.phase]+"。保存済みの受付を確認しました。");return;}setHead(status.projectId,status.requestId,status);pendingStatus=status;storedMarker(status.phase);if(terminalStatus(status)){pending=null;clearStored();say(status.phase==="completed"?(status.draftIds.length?"計画案を保存しました。内容を確認してから、実行を承認できます。":"計画担当の応答が完了しました。保存された計画案はありません。"):phaseNames[status.phase]+"。状態を確認しました。",status.phase==="completed"?"success":status.phase==="not-sent"?"neutral":"error");}else{if(pending)pending.phase=status.phase;storedMarker(status.phase);say(phaseNames[status.phase]+"。再送せず、状態を更新して確認してください。",status.phase==="needs-reconciliation"?"error":"neutral");}}
  function markUnknown(message){if(pending){pending.phase="unknown";storedMarker("unknown");}say(message,"error");}
  async function readOneStatus(requestId,projectId,authority){try{const{response,value}=await jsonFetch(statusUrl(requestId),authority?{headers:{[authorityHeader]:authority}}:undefined);if(!sameAuthority(response,authority)||response.status!==200||!response.ok||!validStatus(value,requestId,projectId))return null;return value;}catch{return null;}}
  function showMissing(value){missing=value;closeMissing.hidden=!value;closeButton.disabled=!value||statusBusy||catalogBusy||mobile&&navigator.onLine===false;}
  function sameAuthority(response,authority){return !authority||response.headers.get(authorityHeader)===authority;}
  async function refreshPending(){
    showMissing(false);
    if(!pending?.requestId){markUnknown("依頼の番号を確認できません。新しい依頼は送らず、保存状態を確認してください。");render();return;}
    statusBusy=true;render();
    const {requestId,projectId,authority}=pending;
    try{
      const {response,value}=await jsonFetch(statusUrl(requestId),authority?{headers:{[authorityHeader]:authority}}:undefined);
      if(sameAuthority(response,authority)){
        if(response.status===200&&validStatus(value,requestId,projectId)){finishWithStatus(value);return;}
        const sameReview=pending.reviewSource===reviewSource||(!statusOnly&&reviewSource&&pending.reviewSource===null);
        if(!followUpStatusOnly&&authority&&pending.archiveSource===archiveSource&&sameReview&&pending.bridgeSource===bridgeSource&&
          pending.reuseSource===reuseSource&&response.status===404&&
          exact(value,["error","notFound","requestId"])&&typeof value.error==="string"&&value.notFound===true&&value.requestId===requestId){
          showMissing(true);
          say("元の受付先に記録がありません。この依頼IDを終了できます。");
          return;
        }
      }
      markUnknown("依頼の状態を確認できません。再送せず、元の受付先で状態を更新してください。");
    }catch{markUnknown("依頼の状態を確認できません。再送せず状態を更新してください。");}
    finally{statusBusy=false;showMissing(missing);render();}
  }
  async function closeUnreceived(){
    if(!missing||statusBusy||catalogBusy||followUpStatusOnly||!pending?.authority||mobile&&navigator.onLine===false)return;
    const {requestId,projectId,authority}=pending;
    statusBusy=true;showMissing(false);render();
    const message=bridgeStatusOnly?"未受付の依頼IDを終了しました。資料を選び直してください。":
      reuseUnavailable?"未受付の依頼IDを終了しました。元の計画受付を開き直してください。":"未受付の依頼IDを終了しました。新しいIDで依頼できます。";
    try{
      const {response,value}=await jsonFetch(statusUrl(requestId)+"/close-missing",{method:"POST",
        headers:{"Content-Type":"application/json",[authorityHeader]:authority},body:JSON.stringify({projectId})});
      if(response.status===200&&sameAuthority(response,authority)&&value?.requestId===requestId&&value.projectId===projectId){
        if(value.outcome==="closed"&&exact(value,["requestId","projectId","outcome"])){
          releasePending(message,"success");
          if(!statusOnly){await loadCatalog();if(catalogVerified)say(message,"success");}
          return;
        }
        if(value.outcome==="recorded"&&exact(value,["requestId","projectId","outcome","status"])&&validStatus(value.status,requestId,projectId)){
          finishWithStatus(value.status);
          return;
        }
      }
      markUnknown("終了結果を確認できません。元のIDの状態を更新してください。");
    }catch{markUnknown("終了結果を確認できません。元のIDの状態を更新してください。");}
    finally{statusBusy=false;render();}
  }
  async function inspectHeads(rows,priorHeads){
    heads.clear();
    for(const project of rows){
      const id=project.latestRequestId,prior=priorHeads?.get(project.id);
      if(id&&prior?.requestId===id)setHead(project.id,id,prior.status,true,prior.at);
      else setHead(project.id,id,null,Boolean(id));
    }
    if(pending)return;
    await Promise.all(rows.filter(project=>project.latestRequestId).map(async project=>{
      const status=await readOneStatus(project.latestRequestId,project.id,mobile?catalogAuthority:null);
      if(status)setHead(project.id,status.requestId,status);
    }));
  }
  async function loadCatalog(){
    if(catalogBusy)return;
    catalogBusy=true;catalogVerified=false;
    const previousAuthority=catalogAuthority;
    catalogAuthority=null;
    say("プロジェクトと直近の依頼状態を確認しています。");render();
    try{
      const{response,value}=await jsonFetch("/api/planning/catalog",{headers:{[authorityHeader]:"probe"}});
      if(response.status!==200||!response.ok||!validCatalog(value))throw Error("catalog");
      const authority=response.headers.get(authorityHeader),old=catalog;
      if(reuse&&!validAuthority(authority))throw Error("reuse authority");
      catalogAuthority=validAuthority(authority)?authority:null;catalog=value;catalogVerified=true;
      if(!selectedProjectId&&pending?.projectId)selectedProjectId=pending.projectId;
      else if(!old||!projectRows().some(project=>project.id===selectedProjectId))selectedProjectId=value.projects[0]?.id||"";
      renderProjects();
      await inspectHeads(projectRows(),mobile&&authority&&authority===previousAuthority?new Map(heads):null);
      if(pending)say("保存した依頼の状態を確認します。再送は行いません。");
      else if(!value.available)say("");
      else say("保存済みの担当と直近の依頼状態を確認しました。");
    }catch{
      catalogVerified=false;catalogAuthority=mobile?previousAuthority:null;
      if(mobile)for(const [projectId,head] of heads)heads.set(projectId,{...head,unknown:Boolean(head.requestId)});
      else heads.clear();
      say("プロジェクトや直近の依頼を確認できません。再送せず、状態を更新してください。","error");
    }finally{catalogBusy=false;render();}
  }
  async function refreshCurrent(){if(catalogBusy||statusBusy)return;showMissing(false);if(statusOnly){if(pending)await refreshPending();else location.reload();return;}await loadCatalog();if(pending)await refreshPending();if(!pending&&catalog?.unavailableReason==="busy")await loadCatalog();}
  function renderObserved(){
    if(reuse)$("copy-reuse").disabled=input.disabled||Boolean(input.value);
    if(!observed)return;
    const head=currentHead(currentProject()),at=pending?pendingObserved:head?.at;
    const stale=navigator.onLine===false||(pending?pending.phase==="unknown"||missing:head?.unknown===true);
    observed.hidden=!at&&!stale;
    observed.textContent=at?(stale?"最後に確認できた時刻 ":"確認時刻 ")+new Date(at).toLocaleString("ja-JP"):
      stale?"現在の状態を確認できません。":"";
  }
  function watching(){
    if(!mobile||document.hidden||navigator.onLine===false||catalogBusy||statusBusy)return false;
    if(pending)return validUuid(pending.requestId)&&validAuthority(pending.authority)&&!terminalStatus(pendingStatus);
    if(!catalogVerified)return !statusOnly;
    const head=currentHead(currentProject());
    return validAuthority(catalogAuthority)&&head?.requestId&&!terminalStatus(head.status);
  }
  function stopWatching(){clearTimeout(watchTimer);watchTimer=null;}
  function scheduleWatch(){
    if(!watching()){stopWatching();return;}
    if(watchTimer!==null)return;
    const head=currentHead(currentProject()),phase=pending?pending.phase:head?.status?.phase;
    const stale=!pending&&!catalogVerified||missing||phase==="unknown"||phase==="needs-reconciliation"||head?.unknown;
    watchTimer=setTimeout(()=>{watchTimer=null;void refreshWatched();},stale?10000:5000);
  }
  async function refreshWatched(){
    if(!watching())return;
    if(pending){
      await refreshPending();
      if(!pending&&catalog?.unavailableReason==="busy")await loadCatalog();
      return;
    }
    if(!catalogVerified){await loadCatalog();return;}
    const project=currentProject(),head=currentHead(project),authority=catalogAuthority;
    statusBusy=true;render();
    try{
      const status=await readOneStatus(head.requestId,project.id,authority);
      if(status)setHead(project.id,head.requestId,status);
      else setHead(project.id,head.requestId,head.status,true,head.at);
      if(currentProject()?.id===project.id&&!status)say("現在の状態を確認できません。最後に取得した状態を表示します。","error");
      if(status&&catalog?.unavailableReason==="busy"&&terminalStatus(status))await loadCatalog();
      else if(currentProject()?.id===project.id&&status)say(phaseNames[status.phase]+"。状態を確認しました。");
    }finally{statusBusy=false;render();}
  }
  function resumeWatching(){
    stopWatching();
    if(document.hidden||navigator.onLine===false)return;
    if(!statusOnly&&!pending&&!catalogVerified&&!catalogBusy&&!statusBusy)void loadCatalog();
    else if(watching())void refreshWatched();
    else render();
  }
  function inputBytes(){return new TextEncoder().encode(requestPrefix+input.value).byteLength+(includeBridge?.checked?bridgeBytes:0);}
  function exactNotAccepted(value,requestId){if(!plain(value)||typeof value.error!=="string"||value.error.length>500)return false;const keys=Object.keys(value).sort().join(",");return keys==="error,notAccepted,requestId"&&value.notAccepted===true&&value.requestId===requestId;}
  async function submitRequest(event){
    event.preventDefault();
    const project=currentProject(),choice=currentChoice(),instruction=input.value,requestText=requestPrefix+instruction;
    if(statusOnly||pending||catalogBusy||statusBusy||storageUnavailable||!catalogVerified||!catalog?.available||reuse&&!catalogAuthority||!project||!choice||headBlocks(project)||needsNewRequest(project)||
      mobile&&navigator.onLine===false||bridgeSource&&!includeBridge?.checked||needsImage()&&!selectedImagePreview()?.naturalWidth||instruction.trim().length===0||instruction.includes("\0")||inputBytes()>12000)return;
    let requestId="";
    try{requestId=crypto.randomUUID();}catch{}
    if(!validUuid(requestId)||requestId===reuse?.requestId){say("この端末で安全な依頼番号を作れません。依頼は送信していません。","error");return;}
    const request={requestId,projectId:project.id,selectionId:choice.id,text:requestText};
    if(!validRequest(request)){say("依頼内容を確認してください。12,000 bytes以内で、空でない内容を入力してください。","error");return;}
    const raw=JSON.stringify(request),previousHead=currentHead(project);
    try{sessionStorage.setItem(requestKey,raw);}catch{say("送信前に依頼を保存できませんでした。依頼は送信していません。","error");return;}
    draftsOpen.delete(project.id);pending=pendingRecord(request,raw,previousHead);pendingStatus=null;pendingObserved=null;setHead(project.id,requestId,null,true);
    if(!storedMarker("posting")){
      pending.phase="unknown";say("送信前の状態を保存できませんでした。依頼は送っていません。保存した依頼の状態確認だけを行います。","error");render();return;
    }
    say("依頼を送っています。結果を確認しています。");statusBusy=true;render();
    const authority=pending.authority,message="送信結果を確認できません。元の依頼を保存したまま、状態確認だけを行います。";
    try{
      const {response,value}=await jsonFetch("/api/planning/requests",{method:"POST",headers:{"Content-Type":"application/json",
        ...(followUp?{"X-Negi-Follow-Up":followUpHeader}:{}),...(bridgeSource?{[bridgeHeader]:bridgeSource}:{}),
        ...(includeReuseImage?.checked&&reuseImage?{[bridgeHeader]:[reuseImage.taskId,reuseImage.manifestSha256,reuseImage.artifactId].join(":")}:{}),
        ...(reuseSource?{[reuseHeader]:reuseSource}:{}),...(authority?{[authorityHeader]:authority}:{})},body:raw});
      if(sameAuthority(response,authority)){
        if(response.status===202&&response.ok&&validStatus(value,requestId,request.projectId)){finishWithStatus(value);return;}
        if(response.status!==202&&!response.ok&&exactNotAccepted(value,requestId)){
          releasePending("この依頼は受け付けられませんでした。内容を確認して、新しい依頼を送れます。","error");return;
        }
      }
      markUnknown(message);
    }catch{markUnknown(message);}finally{statusBusy=false;render();}
  }
  projectSelect.addEventListener("change",()=>{selectedProjectId=projectSelect.value;selectProjectInput(selectedProjectId);renderChoices();say("選んだプロジェクトの直近の依頼状態を確認してください。");render();});
  choiceSelect.addEventListener("change",()=>{render();});
  includeBridge?.addEventListener("change",render);
  input.addEventListener("input",()=>{bytes.textContent=inputBytes().toLocaleString("ja-JP")+" / 12,000 bytes";bytes.classList.toggle("tp-byte-error",inputBytes()>12000);render();});
  $("form").addEventListener("submit",submitRequest);
  refresh.addEventListener("click",refreshCurrent);
  closeButton.addEventListener("click",closeUnreceived);
  if(mobile){
    window.addEventListener("offline",()=>{stopWatching();showMissing(false);render();});
    window.addEventListener("online",resumeWatching);
    window.addEventListener("pagehide",stopWatching);
    window.addEventListener("pageshow",event=>{if(event.persisted)resumeWatching();});
    document.addEventListener("visibilitychange",resumeWatching);
  }
  newRequest.addEventListener("click",()=>{const project=currentProject();if(!project||pending||!needsNewRequest(project)||!catalog?.available)return;draftsOpen.add(project.id);input.value="";if(includeBridge)includeBridge.checked=false;if(includeReuseImage){includeReuseImage.checked=false;renderChoices();}say("新しい依頼内容を入力してください。前の依頼は再送しません。");render();input.focus();});
  if(followUp){$("follow-up").textContent=followUp.prefix.trimEnd();draftsOpen.add(followUp.projectId);}
  if(reuse){
    $("reuse-text").textContent=reuse.text;
    draftsOpen.add(reuse.projectId);
    $("copy-reuse").addEventListener("click",()=>{
      if(input.disabled||input.value)return;
      input.value=reuse.text;
      say("元の依頼文を下書きにコピーしました。今回の指示に合わせて編集してください。");
      render();input.focus();
    });
  }
  bridgePreview?.addEventListener("load",render);bridgePreview?.addEventListener("error",render);
  reuseImagePreview?.addEventListener("load",render);reuseImagePreview?.addEventListener("error",render);
  includeReuseImage?.addEventListener("change",()=>{
    const previous=choiceSelect.value;
    renderChoices();
    if(previous&&choiceSelect.value!==previous)choiceSelect.value="";
    render();
  });
  if(bridgeProject)draftsOpen.add(bridgeProject);
  restorePending();
  if(statusOnly){say(bridgeStatusOnly?"元の資料を照合できません。資料の版やサイズを確認してください。受付IDで状態を確認できます。":
    reuseUnavailable?"元の計画受付を照合できません。このタブに保存した受付は受付IDで確認できます。":
    "元のレビューを照合できません。受付IDで状態を確認できます。","error");render();if(pending)void refreshPending();}
  else loadCatalog().then(()=>{if(pending)void refreshPending();});
})();
</script></body></html>`;
}
