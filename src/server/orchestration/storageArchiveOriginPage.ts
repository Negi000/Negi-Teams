import { negiPageStart } from "../../shared/material3.ts";

export function storageArchiveOriginPageHtml(mobileFollowUpOrigin?: string) {
  return negiPageStart("復元履歴", "task") + String.raw`
<style>.archive-heading{max-width:720px}.archive-next{padding:28px;border-radius:32px;background:var(--md-primary-container);color:var(--md-on-primary-container)}.archive-next h2{font-size:28px}.archive-history pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:60vh;overflow-y:auto}.archive-projects{display:flex;flex-wrap:wrap;gap:12px}.archive-reference{overflow-wrap:anywhere}.archive-history .md-actions{margin-top:20px}#archive-confirmation{padding:24px;border-radius:24px}.md-page-heading>.md-button{white-space:nowrap;flex-shrink:0}.archive-heading{min-width:0}.archive-items .md-list-item{display:block}.archive-items p{white-space:pre-wrap;overflow-wrap:anywhere}@media(max-width:599px){.md-page-heading{flex-direction:column;align-items:stretch}.md-page-heading>.md-button{align-self:flex-start}#archive-confirmation{padding:16px}.archive-next{padding:20px;border-radius:24px}.archive-next h2{font-size:24px}.archive-history .md-actions{flex-direction:column;align-items:stretch}}</style>
<div class="md-page-heading"><div class="archive-heading"><div class="md-eyebrow">RESTORE & CONTINUE</div><h1>復元履歴</h1><p>元の会話・設定を参照しながら、新しい保存先で作業を続ける準備をします。</p></div><a class="md-button md-tonal" href="/storage">保存状態へ</a></div>
<p id="archive-message" class="md-message" data-tone="neutral" role="status" aria-live="polite">保存先を確認しています。</p>
<section class="md-section archive-next" aria-labelledby="archive-next-title"><h2 id="archive-next-title">新しい作業を準備</h2><p id="archive-next-copy">新しい保存先の設定、履歴との結び付き、会話と実行の記録を順に確認します。</p><div class="md-actions"><a class="md-button md-primary" href="/setup">プロジェクト設定</a><a class="md-button md-tonal" href="/storage">保存の準備を確認</a><a id="archive-work" class="md-button md-tonal" href="/?view=overview" hidden>作業一覧へ</a></div></section>
<section id="archive-link" class="md-section md-surface" aria-labelledby="archive-link-title" hidden><h2 id="archive-link-title">この保存先に履歴を結び付ける</h2><p>新規Taskは、現在のプロジェクト設定と新しい実行記録に保存されます。元のTaskの再開・再反映・undoは、追加の復旧処理が必要です。</p><button id="archive-preview" type="button" class="md-tonal">結び付ける内容を確認</button>
<section id="archive-confirmation" class="md-section md-surface-tonal" hidden tabindex="-1"><h3>復元元と新しい保存先</h3><div id="archive-projects" class="archive-projects"></div><dl id="archive-summary" class="md-facts archive-reference"></dl><details class="md-version"><summary>保存する参照と確認ID</summary><pre id="archive-proof"></pre></details><label class="md-check"><input id="archive-confirm" type="checkbox">表示した履歴を、この保存先に結び付ける</label><div class="md-actions"><button id="archive-apply" class="md-primary" type="button" disabled>履歴を結び付ける</button><button id="archive-retry" class="md-tonal" type="button" hidden>同じ確認IDで保存を確認</button></div><p class="muted">通信が途切れた場合は、保持した同じ確認IDで保存状態を確認できます。</p></section></section>
<section id="archive-history" class="md-section md-surface archive-history" aria-labelledby="archive-history-title" hidden><h2 id="archive-history-title">保存済みの履歴</h2><p>履歴の確認は、新しい作業の開始とは別の操作です。保存が途中の記録は、その状態を保って表示します。</p><div class="md-actions"><button id="archive-settings" type="button" class="md-tonal">元の設定を確認</button><button id="archive-conversations" type="button" class="md-tonal">元の会話記録を確認</button><button id="archive-more" type="button" class="md-text" hidden>次の記録</button></div>
<form id="archive-task3-form" class="md-actions"><label for="archive-task3-id">元のTask3 ID</label><input id="archive-task3-id" class="md-input" type="text" maxlength="36" required spellcheck="false" autocomplete="off"><button id="archive-task3" type="submit" class="md-tonal">Task3のレビューを確認</button></form>
<p id="archive-page" class="muted"></p><div id="archive-items" class="md-list archive-items"></div><details class="md-version"><summary>元の保存記録を詳しく確認</summary><pre id="archive-content" tabindex="0" aria-label="復元した履歴"></pre></details></section>
</main></div><script>
(()=>{
const $=id=>document.getElementById(id),key='negi-archive-origin/1',sha=/^[a-f0-9]{64}$/,uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const mobileFollowUpOrigin=${JSON.stringify(mobileFollowUpOrigin ?? null).replaceAll("<", "\\u003c")};
let record=null,linked=false,busy=false,offset=0,total=0,unknown=false,archiveSha256=null;
const message=(t,tone='neutral')=>{$('archive-message').textContent=t;$('archive-message').dataset.tone=tone;};
const sameDecision=(a,b)=>!!a&&!!b&&Object.keys(a).sort().join()==='configurationHash,proofSha256,requestId'&&Object.keys(b).sort().join()==='configurationHash,proofSha256,requestId'&&['requestId','proofSha256','configurationHash'].every(k=>a[k]===b[k]);
const valid=r=>!!r&&r.host===location.origin&&typeof r.submitted==='boolean'&&r.preview&&Object.keys(r.preview.decision||{}).sort().join()==='configurationHash,proofSha256,requestId'&&uuid.test(r.preview.decision.requestId)&&sha.test(r.preview.decision.proofSha256)&&sha.test(r.preview.decision.configurationHash);
function stored(){try{const raw=localStorage.getItem(key);if(raw===null)return null;const r=JSON.parse(raw);if(!valid(r))throw Error();return r;}catch{throw Error('保持した確認IDを読めません。ブラウザーの保存設定を確認してください。');}}
function controls(){for(const id of ['archive-preview','archive-settings','archive-conversations','archive-more','archive-task3'])$(id).disabled=busy||unknown;$('archive-apply').disabled=busy||unknown||!record||!$('archive-confirm').checked;$('archive-retry').disabled=busy||!record;$('archive-retry').hidden=!unknown;}
async function api(path,body){const r=await fetch('/api/storage/archive'+path,{credentials:'same-origin',cache:'no-store',...(body!==undefined?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});if(r.status===401){location.href='/login?returnTo=/storage/archive';throw Error('ログインが必要です。');}const v=await r.json();if(!r.ok)throw Error(v.error||'復元履歴を確認できません。');return v;}
function render(){if(!record)return;const p=record.preview,ref=p.reference;$('archive-confirmation').hidden=false;$('archive-proof').textContent=JSON.stringify(p,null,2);$('archive-projects').replaceChildren();for(const project of p.projects||[]){const el=document.createElement('span');el.className='md-chip';el.textContent=project.title;$('archive-projects').append(el);}const dl=$('archive-summary');dl.replaceChildren();for(const [title,value] of [['復元元',ref?.archivePath],['新しい保存先',ref?.setupRoot],['元の設定版',ref?.originalConfigurationVersion]]){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=title;dd.textContent=String(value??'');dl.append(dt,dd);}controls();}
async function refresh(){busy=true;controls();try{record=stored();unknown=record?.submitted===true;render();const v=await api('');linked=v.state==='linked';archiveSha256=linked&&sha.test(v.reference?.archiveSha256)?v.reference.archiveSha256:null;$('archive-history').hidden=!linked;$('archive-link').hidden=linked||v.state==='setup_required';if(linked){if(record&&!sameDecision(v.decision,record.preview.decision)){unknown=true;$('archive-link').hidden=false;render();message('別の確認IDで履歴が保存されています。今回の保存成功は確認できないため、保持した確認IDを残しています。','error');}else{record=null;unknown=false;$('archive-confirmation').hidden=true;try{localStorage.removeItem(key);}catch{message('履歴は保存済みですが、確認IDを消去できません。','error');}message('復元履歴をこの保存先に結び付けました。','success');}}else if(v.state==='setup_required')message('新しい保存先のプロジェクト設定を先に保存してください。');else{render();message(record?'保持した確認IDを復元しました。内容を確認して保存状態を確認できます。':'結び付ける履歴を確認できます。');}const r=await fetch('/api/storage/activation',{credentials:'same-origin',cache:'no-store'});if(r.ok){const a=await r.json();$('archive-work').hidden=a.schema!=='negi-host-activation/1'||a.phase!=='ready';$('archive-next-copy').textContent=a.phase==='ready'?'新しい作業領域は起動済みです。作業一覧から新規Taskを作成できます。':'プロジェクト設定と保存の準備を確認し、通常起動へ進んでください。';}}catch(e){message(e.message);}finally{busy=false;controls();}}
$('archive-preview').onclick=async()=>{busy=true;controls();try{const preview=await api('/preview',{}),next={host:location.origin,preview,submitted:false};if(!valid(next))throw Error('確認内容を受け取れませんでした。');localStorage.setItem(key,JSON.stringify(next));if(localStorage.getItem(key)!==JSON.stringify(next))throw Error('確認IDを保存できません。');record=next;render();$('archive-confirmation').focus();message('復元元と新しい保存先を確認してください。');}catch(e){message(e.message);}finally{busy=false;controls();}};
async function apply(){if(!record||(!unknown&&!$('archive-confirm').checked))return;busy=true;controls();try{if(JSON.stringify(stored())!==JSON.stringify(record))throw Error('保持した確認IDが変わりました。');record={...record,submitted:true};localStorage.setItem(key,JSON.stringify(record));if(localStorage.getItem(key)!==JSON.stringify(record))throw Error('確認IDを保存できません。');unknown=true;const v=await api('/apply',{decision:record.preview.decision,confirmed:true});if(v.saved!==true||!sameDecision(v.decision,record.preview.decision))throw Error('保存済みの内容を確認できません。');unknown=false;await refresh();}catch(e){unknown=true;message(e.message+' 同じ確認IDを保持しています。');}finally{busy=false;controls();}}
$('archive-apply').onclick=apply;$('archive-retry').onclick=apply;$('archive-confirm').onchange=controls;
function renderHistory(kind,v){const list=$('archive-items');list.replaceChildren();const add=(title,body)=>{const item=document.createElement('article'),heading=document.createElement('strong'),copy=document.createElement('p');item.className='md-list-item';heading.textContent=title;copy.textContent=body;item.append(heading,copy);list.append(item);};if(kind==='settings'){for(const row of [...v.history].reverse())add('設定版 '+row.version,row.projects.map(p=>p.preview.settings.title+' · '+p.id).join('\n'));}else{for(const row of v.conversations.items)add(row.masterId,row.state==='clean'?'会話の保存記録を確認済み':'会話の保存が途中です');for(const row of v.turns.items){const labels={recorded:'返答の保存済み',pending:'保存途中',cancelled:'取消済み',not_sent:'未送信'};const text=typeof row.request?.text==='string'?row.request.text:typeof row.request?.prompt==='string'?row.request.prompt:null;const reply=typeof row.outcome?.finalText==='string'?row.outcome.finalText:null;add(labels[row.state]||'確認が必要',[text,reply].filter(Boolean).join('\n\n')||'元の依頼と返答の記録を保持しています。');}if(!list.children.length)add('このページの記録はありません','前の表示開始位置から確認してください。');}}
async function history(kind){busy=true;controls();try{const v=await api(kind==='settings'?'/settings':'/conversations?offset='+offset);$('archive-content').textContent=JSON.stringify(v,null,2);renderHistory(kind,v);if(kind==='conversations'){total=Math.max(v.conversations.total,v.operations.total,v.turns.total);$('archive-page').textContent='表示開始位置 '+offset+' / 最大 '+total+' 件。'+(v.runtime.state==='pending'?'保存が途中の記録を含みます。':'');$('archive-more').hidden=offset+3>=total;}else{$('archive-page').textContent='元の署名付き設定履歴';$('archive-more').hidden=true;}}catch(e){message(e.message);}finally{busy=false;controls();}}
$('archive-settings').onclick=()=>history('settings');$('archive-conversations').onclick=()=>{offset=0;void history('conversations');};$('archive-more').onclick=()=>{offset+=3;void history('conversations');};
$('archive-task3-form').onsubmit=async event=>{
  event.preventDefault();if(!linked||busy||unknown)return;
  const id=$('archive-task3-id').value.trim();
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)){message('元のTask3 IDを確認してください。','error');return;}
  busy=true;controls();$('archive-more').hidden=true;$('archive-items').replaceChildren();$('archive-content').textContent='';
  $('archive-page').textContent='Task3の履歴を照合しています。';
  try{
    const v=await api('/task3?id='+encodeURIComponent(id));
    if(v.mode!=='archive_only'||v.taskId!==id||v.registration!=='signed')throw Error('元のTask3を照合できません。');
    $('archive-page').textContent=v.review
      ? '署名付きレビューを確認しました。固定検証 '+(v.review.recordedVerification==='passed'?'合格':'不合格')+'。受入記録 '+(v.review.acceptanceRecorded?'あり':'なし')+'。'
      : '署名付き登録を確認しました。署名付きレビューの表示対象はありません。';
    if(v.planner?.status==='authenticated_planner_origin')$('archive-page').textContent+=' 元の依頼と計画を照合済み。';
    else if(v.planner?.status==='held_planner_origin')$('archive-page').textContent+=' 元の依頼との照合待ち。';
    if(v.planner?.plan){
      const plan=document.createElement('details'),title=document.createElement('summary'),steps=document.createElement('ol');
      title.textContent='保存した計画 '+v.planner.plan.title;
      for(const step of v.planner.plan.steps){const item=document.createElement('li');item.textContent=step;steps.append(item);}
      plan.append(title,steps);$('archive-items').append(plan);
    }
    const execution=v.execution;
    if(execution?.status==='held_workflow')$('archive-page').textContent+=' 実行履歴は照合待ちです。';
    else if(execution?.status==='no_workflow_record')$('archive-page').textContent+=' 実行の保存記録はありません。';
    else if(execution?.status==='verified_workflow_journal'){
      const states=new Map([['waiting','開始前'],['ready','開始前'],['needs-reconciliation','照合待ち'],
        ['failed','失敗'],['interrupted','中断'],['completed','完了'],['awaiting-verification','全工程の終了を確認']]);
      const betweenSteps=execution.phase==='ready'&&execution.steps.some(step=>step.status==='completed');
      $('archive-page').textContent+=' 実行履歴 '+(betweenSteps?'次の工程待ち':states.get(execution.phase)||execution.phase)+'。';
      for(const step of execution.steps){
        const row=document.createElement('p');row.textContent=step.id+' '+(states.get(step.status)||step.status);
        $('archive-items').append(row);
      }
    }
    const slots=v.sharedSlots;
    if(slots?.status==='held_shared_slots')$('archive-page').textContent+=' 共有実行枠は照合待ちです。';
    else if(slots?.status==='no_shared_slot_record')$('archive-page').textContent+=' 共有実行枠の保存記録はありません。';
    else if(slots?.status==='authenticated_shared_slots'){
      const states=new Map([['released','解放済み'],['retained','保存時に保持'],['queued','保存時に空き待ち'],['not_acquired','取得前']]);
      const list=$('archive-items');
      for(const step of slots.steps){
        const row=document.createElement('p');row.textContent=step.id+' の共有実行枠 '+states.get(step.state);
        list.append(row);
      }
    }
    const history=v.applicationHistory;
    if(history?.status==='held_application_history')$('archive-page').textContent+=' 反映・取り消しの履歴には照合待ちの記録があります。';
    else if(history?.entries?.length===1){
      const entry=history.entries[0];
      $('archive-page').textContent+=' '+(entry.application==='applied'?'反映済み。':'反映途中の変更を復元済み。');
      if(entry.undo==='rolled_back')$('archive-page').textContent+=' 反映の取り消し済み。';
    }else if(history?.status==='authenticated_application_history')$('archive-page').textContent+=' 反映・取り消しの保存記録はありません。';
    if(archiveSha256&&sha.test(v.review?.sha256)&&execution?.phase==='awaiting-verification'&&
      slots?.status==='authenticated_shared_slots'&&slots.steps.length&&slots.steps.every(step=>step.state==='released')){
      const next=document.createElement('a');next.className='md-button md-tonal';
      next.href='/planning?fromTask='+encodeURIComponent(id)+'&review='+v.review.sha256+'&archive='+archiveSha256;
      next.textContent='この結果から新しい保存先で修正を依頼';$('archive-items').append(next);
      if(mobileFollowUpOrigin){
        const mobile=document.createElement('a');mobile.className='md-button md-tonal';
        mobile.href=new URL(next.getAttribute('href'),mobileFollowUpOrigin).href;
        mobile.rel='noreferrer';mobile.textContent='スマホ用の修正依頼リンク';$('archive-items').append(mobile);
      }
    }
    $('archive-content').textContent=JSON.stringify(v,null,2);
  }catch(e){$('archive-page').textContent='Task3の履歴を確認できません。';message(e.message,'error');}
  finally{busy=false;controls();}
};
window.addEventListener('storage',e=>{if(e.key!==null&&e.key!==key)return;if(record){unknown=true;message('保持した確認IDの状態が変わりました。再読込して確認してください。');controls();}});
void refresh().then(()=>{
  const query=new URLSearchParams(location.search),id=query.get('id');
  if(linked&&!unknown&&query.size===1&&id){$('archive-task3-id').value=id;$('archive-task3-form').requestSubmit();}
});
})();
</script></body></html>`;
}
