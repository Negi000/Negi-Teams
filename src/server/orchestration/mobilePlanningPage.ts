import { task3PlanningRequestId } from "../../shared/task3Planning.ts";
import { task3LiveStageLabels } from "./task3LiveStage.ts";
import { task3StartHoldLabels } from "../../shared/task3MobileProgress.ts";

/** The independent relay UI can load while the home PC is disconnected. */
export function mobilePlanningPage(nonce: string) {
  return String.raw`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Negi-Teams | スマホ受付</title><style nonce="${nonce}">
:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{margin:auto;max-width:46rem;padding:1rem 1rem 3rem;line-height:1.6}h1{line-height:1.2}
section,form{border:1px solid gray;border-radius:1rem;padding:1rem;margin:1rem 0}label,input,select,textarea{display:block;width:100%;box-sizing:border-box}label{margin:.6rem 0}
button,input,select,textarea{font:inherit;padding:.5rem;min-height:44px}button{margin:.4rem 0}p,li{overflow-wrap:anywhere}textarea{min-height:8rem;resize:vertical}[hidden]{display:none!important}
.task-link{display:flex;align-items:center;min-height:44px;width:fit-content}
</style></head><body><main><h1>スマホから計画を依頼</h1><p id="message" role="status">中継へのログインを確認しています。</p>
<form id="login" hidden><label>中継のOwnerキー<input id="secret" type="password" required maxlength="160" autocomplete="current-password"></label><button>ログイン</button></form>
<div id="panel" hidden><section><h2>自宅PC</h2><p id="presence" role="status"></p><button id="refresh" type="button">状態を更新</button>
<a id="task-overview" class="task-link" referrerpolicy="no-referrer" hidden>自宅PCのTask3を開く</a></section>
<form id="request"><h2>計画依頼を預ける</h2><p>自宅PCが復帰し、計画担当が使える状態になったら引き渡します。実行の承認と開始は既存のTask3画面で行います。</p>
<label>プロジェクト<select id="project" required></select></label><label>計画担当<select id="choice" required></select></label>
<label>依頼内容<textarea id="instruction" required maxlength="12000"></textarea></label>
<div><button id="draft-save" type="button">下書きをこの端末に保存</button> <button id="draft-restore" type="button">保存した下書きを戻す</button> <button id="draft-delete" type="button">保存した下書きを削除</button></div>
<p>下書きはこのブラウザに1件だけ保存します。共有端末では保存しないでください。保存や復元だけでは送信されません。同じ内容を送信するときは、保存した下書きを先に削除します。</p><p id="draft-note" role="status"></p>
<button id="submit">計画依頼を預ける</button></form>
<section id="receipt" hidden><h2>送信した依頼の受付確認</h2><p id="receipt-note" role="status"></p>
<button id="close-unreceived" type="button" hidden>未受付のIDを締め切る</button></section>
<section><h2>最近の受付</h2><ul id="history"></ul></section></div></main><script nonce="${nonce}">
(() => {
  const $=id=>document.getElementById(id),form=$("request"),project=$("project"),choice=$("choice"),instruction=$("instruction");
  const message=$("message"),login=$("login"),panel=$("panel"),submit=$("submit");
  const labels={queued:"引渡し待ち",checking:"引渡し結果を確認中","checking-missing":"自宅PCで受付記録が見つかりません", "closing-missing":"自宅PCで受付の終了を確認中", "closed-missing":"受付を終了しました",received:"自宅PCで受付済み",starting:"計画担当を起動中",running:"計画を作成中",completed:"計画完了",failed:"失敗",interrupted:"中断", "not-sent":"送信前に終了", "needs-reconciliation":"元の受付を確認中",rejected:"自宅PCで受付不可",expired:"引渡し期限切れ",cancelled:"取消済み"};
  const progressLabels={draft:"準備待ち","preparation-preview":"準備内容の確認待ち",prepared:"準備済み","approval-preview":"承認内容の確認待ち",approved:"承認済み・登録待ち",registered:"登録済み・実行状況未確認",ready:"実行開始待ち","waiting-for-capacity":"実行枠待ち",running:"実行中",stopping:"停止処理中","needs-reconciliation":"実行結果の照合が必要",reconciling:"照合中",failed:"失敗",interrupted:"中断",attention:"確認が必要","awaiting-verification":"固定検証待ち",verifying:"固定検証中",review:"結果の確認待ち","verification-failed":"固定検証で不合格",accepted:"結果を受入済み",applying:"反映中",restoring:"復元中",applied:"反映済み","rolled-back":"反映を取り消し済み"};
  const nativeLabels={"process-bound":"実行プロセスの起動を確認","turn-requesting":"モデル作業の送信直前を記録","turn-acknowledged":"モデル作業の受付を確認","result-observed":"元の実行結果を受信"};
  const startupLabels=${JSON.stringify(task3LiveStageLabels)},startHoldLabels=${JSON.stringify(task3StartHoldLabels)};
  const receiptKey="negi-mobile-pending-receipt",closeUnreceived=$("close-unreceived");
  const draftKey="negi-mobile-unsent-draft-v1",draftNote=$("draft-note");
  let draftAvailable=false;
  let snapshot=null,pending=null,writing=false,refreshInFlight=null,relayReachable=false,receiptMissing=false,receiptId=null;
  try{
    const saved=sessionStorage.getItem(receiptKey);
    if(${task3PlanningRequestId}.test(saved||""))receiptId=saved;
  }catch{}
  function readDraft(){
    const raw=localStorage.getItem(draftKey);if(raw===null)return null;
    if(raw.length>80000)throw Error();
    const value=JSON.parse(raw);
    if(!value||value.version!==1||typeof value.projectId!=="string"||value.projectId.length>160||
      typeof value.selectionId!=="string"||value.selectionId.length>160||typeof value.text!=="string"||
      new TextEncoder().encode(value.text).length>12000)throw Error();
    return {projectId:value.projectId,selectionId:value.selectionId,text:value.text};
  }
  try{draftAvailable=localStorage.getItem(draftKey)!==null;if(draftAvailable)readDraft();draftNote.textContent=draftAvailable?"この端末に保存した下書きがあります。復元して内容を確認してください。":"下書きはまだ保存していません。";}
  catch{draftNote.textContent="端末の下書きを読み取れません。保存や削除ができない場合は、この画面を閉じる前に入力内容を控えてください。";}
  function inputValue(){return {projectId:project.value,selectionId:choice.value,text:instruction.value};}
  function removeDraft(){localStorage.removeItem(draftKey);if(localStorage.getItem(draftKey)!==null)throw Error();draftAvailable=false;}
  function clearMatchingDraft(input){
    let saved;try{saved=readDraft();}catch(error){if(draftAvailable)throw error;return;}
    if(saved&&Object.keys(input).every(key=>saved[key]===input[key])){
      removeDraft();draftNote.textContent="送信する内容の下書きを端末から削除しました。";
    }
  }
  async function json(path,body){
    const response=await fetch(path,{credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000),
      ...(body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})});
    if(response.status===401){panel.hidden=true;login.hidden=false;throw Error("ログインしてください。");}
    const data=await response.json();if(!response.ok)throw Error(data.error||"状態を確認できません。");return data;
  }
  function options(select,items){
    const signature=JSON.stringify(items);if(select.dataset.items===signature)return;
    select.dataset.items=signature;const selected=select.value;select.replaceChildren();
    const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent="選択してください";select.append(placeholder);
    for(const item of items){const node=document.createElement("option");node.value=item.id;node.textContent=item.label;select.append(node);}
    if(items.some(item=>item.id===selected))select.value=selected;
  }
  function controls(){
    submit.disabled=writing||!relayReachable||Boolean(receiptId&&!pending)||!choice.value||!instruction.value.trim();
    project.disabled=choice.disabled=instruction.disabled=writing;
    $("receipt").hidden=!receiptId;
    $("receipt-note").textContent=receiptId?(receiptMissing?
      "中継にまだ受付記録がありません。未受付のIDを締め切ると、遅れて届いた同じIDの送信を防げます。":"中継の受付記録を確認しています。")+" · "+receiptId:"";
    closeUnreceived.hidden=!receiptMissing;
    closeUnreceived.disabled=writing||!relayReachable;
    const draftLocked=writing||Boolean(receiptId);
    $("draft-save").disabled=draftLocked||!instruction.value.trim();
    $("draft-restore").disabled=$("draft-delete").disabled=draftLocked||!draftAvailable;
  }
  function finishReceipt(id,outcome){
    if(id!==receiptId)return;
    if(outcome==="unreceived"){receiptMissing=true;controls();return;}
    if(outcome!=="received"&&outcome!=="closed")throw Error("受付を確認できません。");
    message.textContent=outcome==="received"?"受付ID "+id:"未受付のIDを締め切りました。 · "+id;
    if(outcome==="received"&&pending)instruction.value="";
    receiptId=null;receiptMissing=false;pending=null;
    try{sessionStorage.removeItem(receiptKey);}catch{}
    controls();
  }
  function choices(){const found=snapshot?.projects.find(row=>row.id===project.value);options(choice,found?.choices||[]);controls();}
  function receiptUrl(overview,row){
    if(typeof row.receiptHref!=="string")return null;
    try{
      const url=new URL(overview);
      if(url.protocol!=="https:"||url.pathname!=="/task-plans/v3"||url.username||url.password||url.search||url.hash)return null;
      url.searchParams.set("project",row.projectId);url.searchParams.set("request",row.requestId);
      return row.receiptHref===url.href?url.href:null;
    }catch{return null;}
  }
  function render(value, reachable=true){
    snapshot=value;relayReachable=reachable;login.hidden=true;panel.hidden=false;
    const presence=!reachable?"中継に接続できません。前回の状況を表示しています。":
      value.online?(value.ready?"接続中・受付可能":"接続中・受付待ち"):
      value.coreUnavailable?"中継に接続中・自宅PCのCoreを確認できません。":"OFFLINE · 自宅PCの応答を待っています";
    $("presence").textContent=presence+
      (value.lastSeen?" · Core最終確認 "+new Date(value.lastSeen).toLocaleString("ja-JP"):"")+
      (!value.online&&value.lastWorkerSeen?" · Worker最終連絡 "+new Date(value.lastWorkerSeen).toLocaleString("ja-JP"):"");
    const overview=$("task-overview");
    overview.hidden=!value.taskOverviewHref;
    if(value.taskOverviewHref)overview.href=value.taskOverviewHref;else overview.removeAttribute("href");
    options(project,value.projects.map(row=>({id:row.id,label:row.title})));choices();
    if(reachable&&!writing&&receiptId&&value.requests.some(row=>row.requestId===receiptId))finishReceipt(receiptId,"received");
    const history=$("history"),signature=JSON.stringify([reachable,value.taskOverviewHref,value.requests]);
    if(history.dataset.items===signature)return;
    history.dataset.items=signature;history.replaceChildren();
    for(const row of value.requests){
      const item=document.createElement("li"),description=document.createElement("div");
      description.textContent=(labels[row.phase]||row.phase)+" · "+row.projectId+" · "+row.requestId;
      item.append(description);
      const receipt=receiptUrl(value.taskOverviewHref,row);
      if(receipt){
        const anchor=document.createElement("a");anchor.className="task-link";anchor.href=receipt;anchor.referrerPolicy="no-referrer";
        anchor.textContent="元の計画受付を開く";item.append(anchor);
      }
      for(const [index,id] of row.draftIds.entries()){
        const link=row.draftLinks?.find(candidate=>candidate.id===id);
        if(link){
          const anchor=document.createElement("a");anchor.className="task-link";anchor.href=link.href;anchor.referrerPolicy="no-referrer";
          anchor.textContent=row.draftIds.length===1?"Task3で計画案を確認":"Task3で計画案 "+(index+1)+" を確認";
          item.append(anchor);
        }else{
          const draft=document.createElement("div");draft.textContent="計画案ID "+id;item.append(draft);
        }
        const observation=row.draftProgress?.find(progress=>progress.draftId===id),detail=document.createElement("div");
        if(observation){
          const stage=progressLabels[observation.phase]||"状況未確認";
          const exited=observation.phase==="needs-reconciliation"&&observation.processExitConfirmed===true;
          const step=Object.hasOwn(startupLabels,observation.startupStage)?startupLabels[observation.startupStage]:nativeLabels[observation.nativePhase];
          const facts=[stage];
          if(exited)facts.push("元の実行プロセスは終了済み");
          if(step&&!(exited&&observation.nativePhase==="process-bound"))facts.push(step);
          if(Object.hasOwn(startHoldLabels,observation.startHold))facts.push(startHoldLabels[observation.startHold]);
          const seconds=observation.elapsedSeconds;
          if(Number.isSafeInteger(seconds)&&seconds>=0){
            const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds/60)%60;
            facts.push("経過 "+(hours?hours+"時間":"")+(minutes||hours?minutes+"分":"")+seconds%60+"秒");
          }
          facts.push(new Date(observation.observedAt).toLocaleString("ja-JP"));
          detail.textContent=(!reachable||observation.stale?"前回確認 ":"確認済み ")+facts.join(" · ");
        }else detail.textContent="実行状況は未取得";
        item.append(detail);
      }
      if(row.phase==="queued"){
        const cancel=document.createElement("button");cancel.type="button";cancel.disabled=!reachable;cancel.textContent="この依頼を取り消す";
        cancel.onclick=()=>changeRequest(cancel,row.requestId,"cancel",{});
        item.append(cancel);
      }
      if(row.phase==="checking-missing"){
        const help=document.createElement("p"),close=document.createElement("button");
        help.textContent="自宅PCで元の受付をもう一度確認します。見つからなければ、このIDを終了して新しい依頼を作成できるようにします。";
        close.type="button";close.disabled=!reachable;close.textContent="このIDの受付終了を依頼";
        close.onclick=()=>changeRequest(close,row.requestId,"close-missing",{confirm:true});
        item.append(help,close);
      }
      history.append(item);
    }
  }
  async function changeRequest(button,id,action,body){
    button.disabled=true;
    let failure;
    try{await json("/api/requests/"+id+"/"+action,body);}catch(error){failure=error;}
    if(!panel.hidden)await refresh(true);
    if(failure)message.textContent=failure.message;
    button.disabled=!relayReachable;
  }
  async function load(){
    try{render(await json("/api/state"));}catch(error){
      if(snapshot&&!panel.hidden)render(snapshot,false);message.textContent=error.message;return;
    }
    if(!receiptId||writing)return;
    const id=receiptId;
    try{
      const result=await json("/api/requests/"+id+"/receipt");
      if(!writing)finishReceipt(id,result.outcome);
    }catch(error){receiptMissing=false;controls();message.textContent=error.message;}
  }
  async function refresh(afterAction=false){
    if(refreshInFlight){await refreshInFlight;if(!afterAction)return;}
    refreshInFlight??=load().finally(()=>{refreshInFlight=null;});
    return refreshInFlight;
  }
  closeUnreceived.onclick=async()=>{
    if(!receiptId||!receiptMissing||!relayReachable||writing)return;
    const id=receiptId;writing=true;controls();
    try{finishReceipt(id,(await json("/api/requests/"+id+"/close-unreceived",{confirm:true})).outcome);}
    catch(error){message.textContent=error.message;}
    finally{writing=false;controls();}
    if(!panel.hidden)await refresh(true);
  };
  login.onsubmit=async event=>{event.preventDefault();const field=$("secret");try{await json("/api/session",{secret:field.value});field.value="";message.textContent="ログインしました。";await refresh();}catch(error){message.textContent=error.message;}};
  $("draft-save").onclick=()=>{
    if(writing||receiptId)return;
    const value=inputValue();
    if(!value.text.trim()||new TextEncoder().encode(value.text).length>12000){draftNote.textContent="下書きの依頼内容を12,000バイト以内で入力してください。";return;}
    try{
      localStorage.setItem(draftKey,JSON.stringify({version:1,...value}));
      draftAvailable=true;
      const saved=readDraft();if(!saved||Object.keys(value).some(key=>saved[key]!==value[key]))throw Error();
      draftAvailable=true;draftNote.textContent="この端末に下書きを保存しました。自宅PCには送信していません。";
    }catch{draftNote.textContent="この端末に下書きを保存できません。この画面を閉じる前に入力内容を控えてください。";}
    controls();
  };
  $("draft-restore").onclick=()=>{
    if(writing||receiptId)return;
    try{
      const saved=readDraft();if(!saved){draftAvailable=false;draftNote.textContent="保存した下書きはありません。";controls();return;}
      const found=snapshot?.projects.find(row=>row.id===saved.projectId);
      project.value=found?saved.projectId:"";choices();
      const selected=found?.choices.some(row=>row.id===saved.selectionId);
      choice.value=selected?saved.selectionId:"";instruction.value=saved.text;
      draftNote.textContent=selected?"下書きを戻しました。内容を確認してから送信してください。":"依頼内容を戻しました。現在利用できるプロジェクトと計画担当を選び直してください。";
    }catch{draftNote.textContent="保存した下書きを読み取れません。入力中の内容はそのまま保持します。";}
    controls();
  };
  $("draft-delete").onclick=()=>{
    if(writing||receiptId)return;
    try{removeDraft();draftNote.textContent="この端末の下書きを削除しました。入力中の内容はそのまま保持します。";}
    catch{draftNote.textContent="この端末の下書きを削除できません。";}
    controls();
  };
  form.onsubmit=async event=>{
    event.preventDefault();if(submit.disabled)return;
    const input=inputValue();
    if(new TextEncoder().encode(input.text).length>12000){message.textContent="依頼は12,000バイトまでです。";return;}
    if(pending&&Object.keys(input).some(key=>input[key]!==pending[key])){
      message.textContent="前の依頼の保存結果が不明です。元の入力に戻して同じIDで受付を確認してください。";return;
    }
    if(!pending){
      const id=crypto.randomUUID();
      try{sessionStorage.setItem(receiptKey,id);}catch{message.textContent="このタブに受付IDを記録できないため、送信を開始できません。";return;}
      try{clearMatchingDraft(input);}catch{
        try{sessionStorage.removeItem(receiptKey);}catch{}
        message.textContent="送信する下書きを端末から削除できないため、送信を開始していません。入力内容は保持しています。";return;
      }
      receiptId=id;pending={requestId:id,...input};
    }
    const id=receiptId;writing=true;receiptMissing=false;controls();
    try{const receipt=await json("/api/requests",pending);if(receipt.requestId!==id)throw Error();finishReceipt(id,"received");}
    catch(error){message.textContent=(error.message||"応答を確認できません。")+" · 確認中の受付ID "+id;}
    finally{writing=false;controls();}
    if(!panel.hidden)await refresh(true);
  };
  project.onchange=choices;choice.onchange=controls;instruction.oninput=controls;$("refresh").onclick=()=>refresh();
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)void refresh();});
  setInterval(()=>{if(!document.hidden&&!panel.hidden&&!writing)void refresh();},10000);
  void refresh();
})();</script></body></html>`;
}
