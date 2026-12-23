// Participant text is rendered as text nodes only, never interpolated into script or markup.
export const developmentPage = `<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>正式な開発依頼 · Negi-Teams</title>
<style>
body{font:16px/1.65 system-ui;margin:3em auto;padding:0 1em;max-width:48em;color:#173c34;background:#f2f6f4}
article{background:white;border:1px solid #ccdcd6;padding:1.2em;border-radius:1em;margin:1em 0}
p,small{white-space:pre-wrap;overflow-wrap:anywhere;unicode-bidi:plaintext}
button,select{font:inherit;padding:.55em;margin:.3em .4em .3em 0;border-radius:.5em;max-width:100%}
button{background:#146453;color:white;border:none;cursor:pointer}a{color:#146453}
section{border-left:4px solid #146453;padding:.5em 1em;background:#f2f6f4;margin:1em 0;overflow-wrap:anywhere}
input{box-sizing:border-box;width:100%;padding:.6em;font:1em monospace}
button:disabled{opacity:.6;cursor:default}
</style>
<a href="/planning">Task3 の計画画面へ</a><h1>正式な開発依頼</h1>
<p>内容と計画担当を確認してください。計画作成には担当の利用枠を使います。コードの実行には別の承認が必要です。</p>
<button id="refresh">状態を更新</button><span role="status"></span><main></main>
<script>
const main=document.querySelector('main'), note=document.querySelector('span'), api='/api/planning/development';
function add(parent,tag,value) {
  const el=document.createElement(tag); el.textContent=value; parent.append(el); return el;
}
function handoff(box,r,authority){
  const t=r.transfer,p=t.review,area=add(box,'section','');
  const labels={offered:'受信待ち',received:'受信済み',claimed:'開始許可を使用済み・完了を照合中',
    review:'工程完了・成果の確認待ち',cancelled:'取消済み',redirected:'再指名済み'};
  add(area,'strong','端末間の引き継ぎ　'+labels[t.phase]+'（第'+t.version+'版）');
  const who=x=>x.host+' ／ '+x.agent;
  add(area,'p',who(t.from)+' → '+who(t.to)+'\\n完了　'+(t.completed.join('、')||'なし')+
    (t.next && !['cancelled','redirected'].includes(t.phase)?'\\n次の工程　'+t.next:''));
  if(t.authorizedUntil)add(area,'p','承認済み・開始待ち　期限 '+new Date(t.authorizedUntil).toLocaleString());
  if(!p){
    if(t.phase==='received'&&!t.authorizedUntil)add(area,'p','承認できるプレビューはありません。移行先と管理端末で状態を確認してください。');
    return;
  }
  const operation=p.after?'ファイルを置換':'内容を照合（読み取りのみ）';
  add(area,'p',operation+'　'+p.path+'\\n承認期限　'+new Date(p.expires).toLocaleString());
  const detail=add(area,'details','');
  add(detail,'summary','作業状態とファイルの照合値');
  add(detail,'small','作業状態　'+t.checkpoint+'\\n変更前　'+p.before+(p.after?'\\n変更後　'+p.after:''));
  const label=add(area,'label','移行先でプレビューの内容を確認し、approval の64文字を貼り付けてください。');
  const field=add(label,'input','');
  field.autocomplete='off';field.spellcheck=false;field.maxLength=128;
  const button=add(area,'button','この工程だけ再開を許可');
  button.disabled=true;
  field.oninput=()=>{button.disabled=!/^[0-9a-f]{64}$/.test(field.value.trim());};
  button.onclick=async()=>{
    const approval=field.value.trim();
    if(!confirm(who(t.to)+' で「'+t.next+'」を1回許可しますか？\\n'+operation+'　'+p.path+
      '\\nこの操作だけでは実行されません。成果の受け入れと反映は別の操作です。'))return;
    button.disabled=true;field.disabled=true;
    try{
      const res=await fetch(api+'/resume',{method:'POST',headers:{'Content-Type':'application/json','X-Negi-Planning-Authority':authority},
        body:JSON.stringify({taskId:r.taskId,version:t.version,ticket:p.ticket,approval})});
      if(!res.ok)throw Error();
    }catch{alert('承認を確認できません。再送する前に最新の状態と照合値を確認してください。');}
    await load();
  };
}
async function load(){
  note.textContent='照合中…';main.replaceChildren();
  try {
    const res=await fetch(api);
    if(!res.ok) throw Error();
    const {rows,catalog,authority,missing,drafts}=await res.json();
    note.textContent=rows.length+' 件';
    for(const r of rows){
      const box=add(main,'article','');
      add(box,'strong',r.project+' ／ '+r.agent+' ／ 第'+r.revision+'版');
      add(box,'p','目的　'+r.goal+'\\n対象外　'+r.later+'\\n受入条件　'+r.success);
      const state={pending:'担当選択待ち',expired:'期限切れ',revoked:'参加権限失効',cancelled:'取消済み',planning:'計画受付を照合中',closed:'計画受付終了'};
      add(box,'small','依頼ID　'+r.taskId+'\\n'+state[r.state]+'　受付期限 '+new Date(r.expiresAt).toLocaleString());
      if(r.planningId) add(box,'p','計画ID　'+r.planningId+'　'+(r.phase||'未確認・再送禁止'));
      if(r.transfer)handoff(box,r,authority);
      if(r.state==='planning' && missing.includes(r.planningId)){
        const close=add(box,'button','受付記録がない計画IDを終了');
        close.onclick=async()=>{
          if(!confirm('未登録の計画IDを終了しますか？ 登録済みなら状態だけを確認します。再送はしません。'))return;
          close.disabled=true;
          try{
            const response=await fetch('/api/planning/requests/'+encodeURIComponent(r.planningId)+'/close-missing',
              {method:'POST',headers:{'Content-Type':'application/json','X-Negi-Planning-Authority':authority},
              body:JSON.stringify({projectId:r.project})});
            if(!response.ok)throw Error();
          }catch{alert('受付の終了を確認できません。再照合してください。');}
          await load();
        };
      }
      for(const id of drafts[r.planningId]||[]){
        const link=add(box,'a','実行設定・承認・停止・再開を確認　'+id);
        link.href='/task-plans/v3?id='+encodeURIComponent(id);
        link.style.overflowWrap='anywhere';
        add(box,'br','');
      }
      if(r.state!=='pending')continue;
      const choices=catalog?.projects.find(p=>p.id===r.project)?.choices.filter(c=>!c.handoffRequired);
      if(!authority||!catalog.available||!choices?.length){add(box,'p','この案件の計画担当を利用できません。');continue;}
      const select=add(box,'select','');select.setAttribute('aria-label','計画担当');
      for(const c of choices)add(select,'option',[c.role,c.model,c.effort,'設定版'+c.version].join(' ／ ')).value=c.id;
      const button=add(box,'button','計画作成を依頼');
      button.onclick=async()=>{
        if(!confirm(r.project+' 第'+r.revision+'版を '+select.selectedOptions[0].textContent+' に渡しますか？ 提出者による取消はここまでです。'))return;
        button.disabled=true;
        try{
          const response=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json','X-Negi-Planning-Authority':authority},
            body:JSON.stringify({taskId:r.taskId,project:r.project,revision:r.revision,selectionId:select.value})});
          if(!response.ok)throw Error();
        }catch{alert('計画の受付を確認できません。状態を更新し、計画IDを照合してください。');}
        await load();
      };
    }
  }catch{note.textContent='取得できません。ログインと参加者サービスを確認してください。';}
}
document.getElementById('refresh').onclick=load;load();
</script></html>`;
