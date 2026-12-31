import { planningStageLabels } from "./officialPlanningStage.ts";
import { task3StartupFailureLabels } from "./task3LiveStage.ts";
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
article>small{display:block}
article[id]{border-color:#146453;scroll-margin-top:.75em}
article>article{padding:1em 0 0;margin-bottom:0;border:none;border-top:1px solid #ccdcd6;border-radius:0}
.request-link{display:inline-block;margin-top:.7em;font-weight:600}
pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:18em;overflow:auto;background:white;padding:.75em;unicode-bidi:plaintext}
textarea{box-sizing:border-box;width:100%;padding:.7em;font:14px/1.5 monospace;resize:vertical}
section:empty{display:none}
.board{border:1px solid #c4d9d0;background:#e5f0eb;border-radius:1em;padding:1em}
.board h2,.board h3{margin:0;font-size:1.1em}
.board p{font-size:.9em;margin:.5em 0 .85em}
.board small{color:#41665c}
.board.stale,.board.stale>small,.attention{color:#89410b}
.board.stale{background:#fff4df;border-color:#e6c398}
.projects{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18em),1fr));gap:.75em}
.project{background:white;min-width:0;border-radius:.75em;padding:1em}
.project h3{display:flex;justify-content:space-between;gap:.5em;align-items:baseline}
.project h3 small{flex:none;font-size:.8em;font-weight:400}
.project details{border-top:1px solid #e0ebe6;margin-top:.6em;padding-top:.6em}
.project summary{cursor:pointer;font-size:.95em}
.project summary small{display:block;margin-left:1.25em}
.project code{color:#40625b;margin-right:.6em}
.project span{font-weight:600}
@media(max-width:480px){body{margin:1em auto;padding:0 .8em}.board{padding:.8em}.project{padding:.8em}}
</style>
<a id="planning-link" href="/planning">Task3 の計画画面へ</a><h1>正式な開発依頼</h1>
<p>内容と計画担当を確認してください。計画作成には担当の利用枠を使います。コードの実行には別の承認が必要です。</p>
<button id="refresh">状態を更新</button><span role="status"></span><main></main>
<script>
const main=document.querySelector('main'), note=document.querySelector('span'), api='/api/planning/development';
function add(parent,tag,value) {
  const el=document.createElement(tag); el.textContent=value; parent.append(el); return el;
}
function handoff(box,r,authority,transferReceipts,dirtyCheckout){
  const t=r.transfer,p=t.review,area=add(box,'section','');
  const labels={offered:'受信待ち',received:'受信済み',claimed:'開始許可を使用済み・完了を照合中',
    review:'工程完了・成果の確認待ち',cancelled:'取消済み',redirected:'再指名済み'};
  const phase=t.verified?.acceptedAt?'受け入れ済み':t.verified?'固定検証合格・受け入れ待ち':labels[t.phase];
  add(area,'strong','端末間の引き継ぎ　'+phase+'（第'+t.version+'版）');
  const who=x=>x.host+' ／ '+x.agent;
  add(area,'p',who(t.from)+' → '+who(t.to)+'\\n完了　'+(t.completed.join('、')||'なし')+
    (t.next && !['cancelled','redirected'].includes(t.phase)?'\\n次の工程　'+t.next:''));
  if(t.authorizedUntil)add(area,'p','承認済み・開始待ち　期限 '+new Date(t.authorizedUntil).toLocaleString());
  if(dirtyCheckout)return;
  if(t.verified){
    const v=t.verified;
    add(area,'strong',v.acceptedAt?'引き継ぎ成果を受け入れ済み':'移行先から固定検証の合格報告が届きました');
    add(area,'p','検証記録　'+v.digest+'\\n対象の作業状態　'+t.checkpoint);
    if(v.acceptedAt){
      add(area,'p','受け入れだけでは元のリポジトリは変更されません。');
      if(!transferReceipts)return;
      const sign=add(area,'button','T3の受入記録を保存して反映先を確認');
      const note=add(area,'p','正式な計画と照合して受入記録に署名します。ファイルは変更しません。');
      note.setAttribute('role','status');
      const changes=add(area,'section','');
      sign.onclick=async()=>{
        if(changes.childElementCount)changes.replaceChildren();
        sign.disabled=true;
        try{
          const res=await fetch(api+'/transfer-receipt',{method:'POST',headers:{'Content-Type':'application/json','X-Negi-Planning-Authority':authority},
            body:JSON.stringify({taskId:r.taskId,version:t.version,digest:v.digest})});
          if(!res.ok)throw Error();
          const {receiptSha256,target}=await res.json();
          note.textContent='署名済みの引き継ぎ受入記録　'+receiptSha256+'\\n'+(target.ready?
            '反映先　'+target.ref+'　'+target.head+'\\n基準コミットと一致し、未保存の変更はありません。':
            '新規の反映を保留しています。反映済みの場合は下のボタンで取り消しを確認できます。');
          sign.textContent='受入記録と反映先を再確認';
          const inspect=add(changes,'button','反映内容・取り消しを確認');
          const detail=add(changes,'section','');
          async function show(operation,previewSha256){
            const question={apply:'表示した変更を元リポジトリに反映しますか？ コミットはしません。',
              undo:'作業中のファイルを反映前に戻しますか？ 作成済みのコミットとリモートのブランチは残ります。',
              commit:'表示した専用ブランチにコミットしますか？ GitHubにはまだ送信しません。',
              remote:'表示したGitHubリポジトリに接続してブランチを確認しますか？',
              push:'表示したコミットをGitHubの新しいブランチに送信しますか？ 公開範囲と自動処理を確認してください。'};
            if(question[operation]&&!confirm(question[operation]))return;
            sign.disabled=inspect.disabled=true;
            detail.replaceChildren();
            const status=add(detail,'p','照合しています…');
            status.setAttribute('role','status');
            try{
              const res=await fetch(api+'/transfer-application',{method:'POST',headers:{'Content-Type':'application/json','X-Negi-Planning-Authority':authority},
                body:JSON.stringify({taskId:r.taskId,version:t.version,digest:v.digest,receiptSha256,operation,previewSha256})});
              const a=await res.json();
              if(res.status===409&&a.code==='publication-held'){status.textContent=a.error;return;}
              if(!res.ok)throw Error();
              note.textContent='署名済みの引き継ぎ受入記録　'+receiptSha256;
              if(a.branch){
                status.textContent=({commit_ready:'コミット内容を確認してください。',committed:'専用ブランチに保存済みです。',
                  push_ready:'新しいブランチに送信できます。',published:'GitHubで同じコミットを確認しました。'})[a.status];
                if(a.status==='published'){
                  add(detail,'p','編集範囲の予約を解除しました。次の依頼を始める前に、元の作業フォルダに残る変更を確認してください。');
                  const link=add(detail,'a','GitHubでコミットを開く');
                  link.href=a.url.replace(/^git@github[.]com:/,'https://github.com/').replace(/[.]git$/,'')+'/commit/'+a.commit;
                  link.target='_blank';link.rel='noopener noreferrer';
                }
                add(detail,'p','専用ブランチ　'+a.branch);
                add(detail,'p','基準　'+a.base);
                add(detail,'p',a.message);
                add(detail,'p','コミットの作成者　'+a.author);
                for(const name of a.files)add(detail,'strong',name).style.display='block';
                if(a.commit)add(detail,'p','コミット　'+a.commit);
                if(a.url)add(detail,'p','送信先　'+a.url);
                else if(a.commit)add(detail,'p','origin の取得先と送信先に同じ GitHub URL を設定してください。');
                add(detail,'p','現在のブランチと作業ファイルはそのまま残ります。取り消しは作業ファイルだけが対象です。');
                const next={commit_ready:['専用ブランチにコミット','commit'],committed:a.url&&['GitHubの送信先を確認','remote'],
                  push_ready:['GitHubにプッシュ','push']}[a.status];
                if(next)add(detail,'button',next[0]).onclick=()=>show(next[1],a.previewSha256);
                return;
              }
              status.textContent=({ready:'反映先　'+a.ref+'　'+a.head,applied:'元リポジトリに反映済みです。',rolled_back:'反映を取り消しました。',held:'反映を保留しています。元の作業状態と操作記録を確認してください。',
                missing:'成果ファイルが未回収です。移行先の引き継ぎ状況から再送してください。'})[a.status];
              for(const file of a.files||[]){
                add(detail,'strong',file.path);
                if(a.status==='ready'){
                  add(detail,'p','変更前');add(detail,'pre',file.before??'（新規）');
                  add(detail,'p','変更後');add(detail,'pre',file.after??'（削除）');
                }
              }
              if(a.previewSha256&&(a.status==='ready'||a.status==='applied')){
                const apply=a.status==='ready';
                if(!apply)add(detail,'button','コミット・送信先を確認').onclick=()=>show('publication');
                add(detail,'button',apply?'元リポジトリに反映':'反映を取り消す').onclick=()=>show(apply?'apply':'undo',a.previewSha256);
              }else if(a.status==='applied')add(detail,'p','現在の変更を保護するため取り消せません。');
            }catch{status.textContent=operation==='remote'||operation==='push'?
              'GitHubの状態を確認できません。認証、同名ブランチと基準コミットを確認してください。再送前に送信先を再確認してください。':
              '操作結果を確認できません。再実行せず、元のファイルと反映状況を確認してください。';}
            finally{sign.disabled=inspect.disabled=false;}
          }
          inspect.onclick=()=>show('preview');
        }catch{note.textContent='署名を確認できません。正式なT3計画と受け入れ済みの版を確認してください。';}
        finally{sign.disabled=false;}
      };
      return;
    }
    add(area,'p','移行先で変更内容と検証記録を確認し、依頼の受け入れ条件を満たすか判断してください。');
    const accept=add(area,'button','検証済みの引き継ぎ成果を受け入れる');
    accept.onclick=async()=>{
      if(!confirm('移行先で確認した成果を受け入れますか？ 元のリポジトリは変更しません。'))return;
      accept.disabled=true;
      try{
        const res=await fetch(api+'/accept-transfer',{method:'POST',headers:{'Content-Type':'application/json','X-Negi-Planning-Authority':authority},
          body:JSON.stringify({taskId:r.taskId,version:t.version,digest:v.digest})});
        if(!res.ok)throw Error();
      }catch{alert('受け入れを確認できません。最新の状態を確認してください。');}
      await load();
    };
    return;
  }
  if(!p){
    if(t.phase==='received'&&!t.authorizedUntil)add(area,'p','承認できるプレビューはありません。移行先と管理端末で状態を確認してください。');
    return;
  }
  const operation=p.after?'ファイルを置換':'内容を照合（読み取りのみ）';
  add(area,'p',operation+'　'+p.path+'\\n承認期限　'+new Date(p.expires).toLocaleString());
  const detail=add(area,'details','');
  add(detail,'summary','作業状態とファイルの照合値');
  add(detail,'small','作業状態　'+t.checkpoint+'\\n変更前　'+p.before+(p.after?'\\n変更後　'+p.after:''));
  const paired=!!p.comparison;
  if(paired)add(area,'strong','確認コード　'+p.comparison.slice(0,16).match(/.{4}/g).join(' '));
  const label=add(area,'label',paired?'移行先の変更内容を確認し、両端末の確認コードが一致しました':'移行先でプレビューの内容を確認し、approval の64文字を貼り付けてください。');
  const field=add(label,'input','');
  if(paired){field.type='checkbox';field.style.width='auto';}
  field.autocomplete='off';field.spellcheck=false;field.maxLength=128;
  const button=add(area,'button','この工程だけ再開を許可');
  button.disabled=true;
  field.oninput=()=>{button.disabled=paired?!field.checked:!/^[0-9a-f]{64}$/.test(field.value.trim());};
  button.onclick=async()=>{
    const approval=field.value.trim();
    if(!confirm(who(t.to)+' で「'+t.next+'」を1回許可しますか？\\n'+operation+'　'+p.path+
      '\\nこの操作だけでは実行されません。成果の受け入れと反映は別の操作です。'))return;
    button.disabled=true;field.disabled=true;
    try{
      const res=await fetch(api+'/resume',{method:'POST',headers:{'Content-Type':'application/json','X-Negi-Planning-Authority':authority},
        body:JSON.stringify({taskId:r.taskId,version:t.version,ticket:p.ticket,...(paired?{comparison:p.comparison}:{approval})})});
      if(!res.ok)throw Error();
    }catch{alert('承認を確認できません。再送する前に最新の状態と照合値を確認してください。');}
    await load();
  };
}
function destinationPanel(d){
  const box=add(main,'article','');
  add(box,'strong','この端末で引き継ぐ　'+d.project+' ／ '+d.host+' ／ '+d.agent);
  add(box,'small','依頼ID　'+d.taskId+'\\n転送期限　'+new Date(d.expires).toLocaleString());
  const message=add(box,'p','初回は受信し、受信済みなら進捗を確認してください。');
  message.setAttribute('role','status');
  const body=add(box,'section','');
  const first=add(box,'button','作業を受信');
  const refresh=add(box,'button','引き継ぎ状況を確認');
  first.onclick=()=>{if(confirm('この端末の隔離コピーに作業を受信しますか？ 元の端末では再開できなくなります。'))run('receive');};
  refresh.onclick=()=>run('status');
  let busy=false;
  async function run(operation,current,replacement){
    if(busy)return;
    busy=true;
    const buttons=[document.getElementById('refresh'),...box.querySelectorAll('button')];
    for(const b of buttons)b.disabled=true;
    message.textContent='照合中…';
    try{
      const res=await fetch(api+'/destination',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({registration:d.registration,operation,replacement,consent:current?.consent,version:current?.version,approval:current?.approval})});
      if(!res.ok)throw Error();
      const result=await res.json();
      first.hidden=true;
      if(operation==='context'){
        const c=result.context;
        const contextBox=body.querySelector('[data-context]');
        contextBox.replaceChildren();
        add(contextBox,'strong','目的と受け入れ条件');
        add(contextBox,'p',[c.objective,...c.acceptance].join('\\n'));
        for(const prior of c.predecessors){
          add(contextBox,'strong','参照する工程　'+prior.stepId);
          for(const output of prior.outputs){
            add(contextBox,'p',output.name);
            add(contextBox,'pre',output.text);
          }
        }
        if(result.consent){
          const model=c.model+' ／ '+c.effort;
          message.textContent='送信内容を確認してください。ファイルはまだ変更されません。';
          add(contextBox,'p',model+' に上記の目的・条件・参照結果と、現在のファイルの相対パス・全文、役割、工程名を送ります。');
          add(contextBox,'button','Codexに変更案を依頼').onclick=()=>{
            if(confirm('ChatGPTの利用枠で '+model+' に1回送信しますか？ 入力中の変更案は送信せず、応答後に生成案を表示します。'))
              run('suggest',{...current,consent:result.consent});
          };
        }else if(result.attempted){
          message.textContent='この工程ではすでに送信手続きを開始しました。二重送信を防ぐため再送できません。変更案は手入力できます。';
        }else message.textContent='参照結果を表示しました。変更案の生成には編集工程と対応モデル、選択済みのChatGPTアカウントが必要です。';
      }else if(operation==='receive'){
        message.textContent='受信しました。「引き継ぎ状況を確認」で次の工程を表示します。';
        body.replaceChildren();
      }else if(operation==='request'){
        message.textContent='申請済みです。管理側の「正式な開発依頼」で確認コードを照合してください。';
        if(result.comparison)add(body,'strong','確認コード　'+result.comparison.slice(0,16).match(/.{4}/g).join(' '));
        const label=add(body,'label','承認用の照合値　期限 '+new Date(result.deadline).toLocaleString());
        const field=add(label,'input','');
        field.readOnly=true;field.value=result.approval;field.onclick=()=>field.select();
        const copy=add(body,'button','照合値をコピー');
        copy.onclick=async()=>{
          try{await navigator.clipboard.writeText(field.value);copy.textContent='コピーしました';}
          catch{field.select();copy.textContent='選択した値をコピーしてください';}
        };
        body.querySelector('[data-request]').hidden=true;
        body.querySelector('[data-editor]')?.remove();
      }else{
        render(result);
        if(operation==='suggest')message.textContent='Codexの提案です。変更前後を確認し、必要なら修正してから申請してください。';
      }
    }catch{
      message.textContent=operation==='execute'||operation==='recover'
        ?'完了を確認できません。再実行せずに引き継ぎ状況を確認してください。未承認なら管理側で承認してください。'
        :'確認できません。受信状況、接続、登録内容と有効期限を確認してください。';
      if(operation==='collect')message.textContent='回収を確認できません。元端末の反映内容と接続期限を確認してください。';
      else if(operation==='verify'||operation==='final')message.textContent='検証結果を確認できません。作業状態と固定検証の設定を確認してください。自動再実行はしません。';
      else if(operation==='prepare')message.textContent='変更案を確認できません。元の内容との差、64 KiB の上限、作業状態を確認してください。';
      else if(operation==='context')message.textContent='参照工程の完了記録を確認できません。自動でモデルには送信しません。';
      else if(operation==='suggest')message.textContent='提案を確認できません。送信済みの可能性があるため自動再送しません。引き継ぎ状況を確認してください。';
      else body.replaceChildren();
    }finally{
      busy=false;
      for(const b of buttons)b.disabled=false;
    }
  }
  function render(s){
    body.replaceChildren();
    const next=typeof s.next==='string'?s.next:s.next?.id;
    add(body,'p','完了　'+(s.completed.join('、')||'なし')+(next?'\\n次の工程　'+next:''));
    if(s.plan){
      const list=add(body,'ol','');
      for(const item of s.plan){
        const state=s.completed.includes(item.id)?'完了':item.id===next?'現在':'待機';
        const row=add(list,'li',state+'　'+item.id+' ／ '+item.role.id+' 第'+item.role.version+'版　'+(item.access==='workspace-write'?'編集可':'読み取り'));
        if(item.dependsOn.length)add(row,'small','　前提 '+item.dependsOn.join('、'));
        if(item.contextFrom.length)add(row,'small','　参照 '+item.contextFrom.join('、'));
      }
    }
    if(s.phase==='review'){
      const f=s.final,v=f?.verified||s.verified;
      message.textContent=v?.acceptedAt?'引き継ぎ成果を受け入れ済みです。':v?'固定検証に合格しました。管理画面で成果を受け入れられます。':'全工程が完了しました。次は固定検証と成果の受け入れです。';
      if(v){
        add(body,'p','検証記録　'+v.digest);
        if(s.returned||f?.returned)add(body,'p','元端末に成果ファイルを回収しました。');
        else if(f?.returned===false)add(body,'p','成果の回収を確認できません。固定検証を繰り返さず、ファイルだけ再送できます。');
        else if(!f||f.collect)add(body,'p','この接続では回収の完了を確認できていません。元端末で確認し、必要な場合だけ再送してください。');
        if(!s.returned&&!f?.returned&&(!f||f.collect))add(body,'button','成果ファイルだけ再送').onclick=()=>{
          if(confirm('検証済みの変更ファイルを元端末の隔離領域へ再送しますか？'))
            run('collect',{version:s.version,approval:v.digest});
        };
      }
      if(!f){
        if(s.canReview)add(body,'button','変更内容と固定検証を確認').onclick=()=>run('final',s);
        else add(body,'p','この端末で対象のプロジェクト設定を一つに特定できません。登録先と編集範囲を確認してください。');
        return;
      }
      for(const file of f.preview){
        add(body,'strong',file.path);
        add(body,'p','変更前');add(body,'pre',file.before??'（新規）');
        add(body,'p','変更後');add(body,'pre',file.after??'（削除）');
      }
      add(body,'strong','固定検証の内容');
      for(const c of f.commands){
        add(body,'p',c.requirement);
        add(body,'pre',JSON.stringify([c.program,...c.args]));
      }
      add(body,'p','git diff --check と変更範囲の確認');
      if(v)return;
      if(f.attempted){
        for(const name of f.failures??[])add(body,"p","不合格　"+name);
        message.textContent=f.failed?'固定検証に失敗しました。受け入れはできません。':'検証の開始記録があります。結果を確認するまで再実行できません。';
        return;
      }
      add(body,'button','固定検証を実行').onclick=()=>{
        if(confirm('この端末の隔離コピーで表示中の検証コマンドを実行し、合格時に検証記録の照合値'+(f.collect?'と変更ファイル':'')+'を管理側へ送信しますか？'))
          run('verify',{version:s.version,approval:f.approval});
      };
    }else if(s.phase==='claimed'){
      message.textContent='開始許可は使用済みです。完了報告が途切れた場合は受領書を照合できます。';
      add(body,'button','再実行せず完了報告を復旧').onclick=()=>run('recover',s);
    }else if(!s.step){
      message.textContent='「引き継ぎ状況を確認」で次の工程を表示できます。表示されない場合は移行先の登録を確認してください。';
    }else{
      const edit=s.step.replaceWith!==undefined;
      message.textContent=s.restored?'保存した変更案を復元しました。内容と承認状況を確認してください。':'この端末で内容を確認し、管理側に承認を申請してください。';
      add(body,'strong',s.step.path+((edit||s.editable)?'　全文置換':'　読み取りのみ'));
      add(body,'p','現在の内容');
      add(body,'pre',s.step.expected);
      if(edit){add(body,'p','変更後の内容');add(body,'pre',s.step.replaceWith);}
      if(s.hasContext){
        const panel=add(body,'section','');
        panel.setAttribute('data-context','');
        add(panel,'button','前工程の結果と送信内容を確認').onclick=()=>run('context',s);
      }
      if(s.editable){
        const editor=add(body,'details','');
        editor.setAttribute('data-editor','');
        editor.open=!edit;
        add(editor,'summary',edit?'変更案を修正':'変更案を作成');
        const label=add(editor,'label','変更後の全文（64 KiBまで）');
        const text=add(label,'textarea','');
        text.rows=10;text.spellcheck=false;text.value=edit?s.step.replaceWith:s.step.expected;
        add(editor,'button','変更案を確認').onclick=()=>{
          const value=s.step.expected.includes('\\r\\n')?text.value.replaceAll('\\n','\\r\\n'):text.value;
          if(value===s.step.expected){message.textContent='現在の内容と同じです。変更案を入力してください。';return;}
          run('prepare',s,value);
        };
        if(!edit){
          message.textContent='変更後の全文を入力してください。承認後に再開するまでファイルは変わりません。';
          return;
        }
      }
      const request=add(body,'button','この内容で承認を申請');
      request.setAttribute('data-request','');
      request.onclick=()=>run('request',s);
      add(body,'button','承認を照合して再開').onclick=()=>{
        if(confirm(s.step.path+' の'+(edit?'置換':'照合')+'を1回実行しますか？'))run('execute',s);
      };
    }
  }
}
async function manage(button,operation,input,authority){
  button.disabled=true;
  const msg=add(button.parentNode,'p','照合中…');
  try{
    const response=await fetch(api+'/'+operation,{method:'POST',headers:{'Content-Type':'application/json',
      ...(authority?{'X-Negi-Planning-Authority':authority}:{})},body:JSON.stringify(input)});
    if(operation==='pair'&&response.status===409){
      const {code,conflict}=await response.json();
      if(code==='scope-occupied'&&conflict?.path){
        const by=conflict.taskId?'依頼 '+conflict.taskId+'（'+conflict.host+'）':'別の依頼';
        msg.textContent='「'+conflict.path+'」が'+by+'の編集範囲と重なります。先の依頼の進捗を確認し、予約の解除後に開き直すか、範囲を分けてください。';
        msg.setAttribute('role','alert');
        return;
      }
      const reasons={
        'scope-occupied':'別の作業が同じ編集範囲を使用中です。親フォルダや大文字・小文字だけが違うパスも重複します。作業の終了を待つか、編集範囲を分けてください。',
        'profile-mismatch':'受信側のプロジェクト設定を一つに特定できません。登録先と編集範囲を確認してください。',
        'step-failed':'工程が失敗したため引き継げません。実行画面で工程ログを確認してください。',
        'still-running':'まだ処理中です。工程の完了と停止を確認してから引き継いでください。',
        'not-paused':'引き継ぎには、工程が完了し、次の工程を再開できる状態での停止が必要です。'};
      if(Object.hasOwn(reasons,code)){msg.textContent=reasons[code];return;}
    }
    if(!response.ok)throw Error();
    if(operation==='create'){
      const {taskId}=await response.json();
      if(!/^[a-f0-9-]{36}$/.test(taskId))throw Error();
      if(button.isConnected)location.hash='task-'+taskId;
      return;
    }
    await load();
  }catch{
    msg.textContent=operation==='create'?'依頼一覧を更新して登録状況を確認してください。':
      '引き継ぎを確認できません。状態を更新し、工程間での停止と相手の待受状態を確認してください。';
  }
}
function requestForm(catalog,authority,open=false){
  const panel=add(main,'details','');
  add(panel,'summary','開発依頼を作成');
  const form=add(panel,'form','');
  const select=add(add(form,'label','プロジェクト　'),'select','');
  for(const p of catalog.projects)add(select,'option',p.id).value=p.id;
  const fields={};
  for(const [key,label] of [['goal','目的'],['later','今回の対象外'],['success','受け入れ条件']]){
    const field=add(add(form,'label',label),'textarea','');
    field.required=true;field.maxLength=600;field.rows=2;fields[key]=field;
  }
  const submit=add(form,'button','依頼を登録');
  if(open){
    panel.open=true;
    requestAnimationFrame(()=>{if(panel.isConnected)fields.goal.focus();});
  }
  const requestId=crypto.randomUUID();
  form.onsubmit=e=>{
    e.preventDefault();
    const text=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value.trim()]));
    if(Object.values(text).some(v=>!v)){alert('各項目を入力してください。');return;}
    if(confirm(select.value+' に依頼を登録しますか？ 計画担当への送信は次の操作です。'))
      manage(submit,'create',{version:1,op:'submitDevelopment',operation:'plan',executionBudgetMicros:0,
        revision:1,confirm:true,requestId,project:select.value,...text},authority);
  };
  return row=>{
    if(Object.values(fields).some(field=>field.value)&&!confirm('入力中の下書きを置き換えますか？'))return;
    select.value=row.project;
    for(const [key,field] of Object.entries(fields))field.value=row[key];
    panel.open=true;
    fields.goal.focus();
  };
}
function offerPanel(box,r,peer,authority){
  if(!r.generation || peer?.mode!=='send' || peer.project!==r.project || r.transfer?.verified?.acceptedAt)return;
  const name=peer.target.host+' ／ '+peer.target.agent;
  if(peer.taskId){
    if(peer.taskId===r.taskId)add(box,'p',name+' の受信待ち・通信中　'+new Date(peer.expires).toLocaleTimeString()+' まで');
    return;
  }
  const send=add(box,'button',name+' への引き継ぎを開く');
  send.onclick=()=>{
    if(confirm('依頼 '+r.taskId+' を '+name+' に公開しますか？ 工程間で停止した作業を1時間受け付けます。相手が受信を始めるとこの端末での実行は止まります。'))
      manage(send,'pair',{taskId:r.taskId,planningId:r.planningId,generation:r.generation},authority);
  };
}
function registrationPanel(result,state,button,a){
  const {projectId,requestId,receiptSha256,preparationSha256,approvalSha256}=a;
  const show=(hash,available)=>{
    state.textContent='実行承認・登録済みです。作業開始は別操作です。';
    add(result,'small','登録設定のハッシュ　'+hash);
    if(available){
      const link=add(result,'a','実行画面で開始・停止・再開を確認');
      link.href='/task-plans/v3?id='+encodeURIComponent(requestId);
      link.style.display='block';
    }else add(result,'p','実行画面は、この依頼と同じプロジェクト設定で実行管理を起動すると利用できます。');
  };
  if(a.registered){show(a.configSha256,a.executionAvailable);return;}
  state.textContent=a.executionAuthorized?'実行承認済みです。登録が残っています。':'準備記録を保存しました。実行は未承認です。';
  if(!a.canApprove){
    add(result,'p',a.executionAvailable?'承認は保留中です。Codexの接続と実行中の作業、保存状態を確認してから、同じ計画を再照合してください。':'同じプロジェクトの実行管理が接続されていません。準備記録はそのまま使えます。');
    return;
  }
  const approve=add(result,'button',a.executionAuthorized?'承認済みの設定を登録':'この条件で実行を承認して登録');
  approve.onclick=async()=>{
    if(!confirm('表示中の計画と実行条件を承認し、Teamsに登録しますか？ 作業は開始しません。'))return;
    button.disabled=approve.disabled=true;
    state.textContent='承認と登録を確認中…';
    try{
      const response=await fetch(api+'/official-register',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({projectId,requestId,receiptSha256,preparationSha256,approvalSha256})});
      if(!response.ok)throw Error();
      const r=await response.json();
      if(r.projectId!==projectId||r.requestId!==requestId||r.receiptSha256!==receiptSha256||
        r.preparationSha256!==preparationSha256||r.approvalSha256!==approvalSha256||
        r.registered!==true||r.dispatchHeld!==true)throw Error();
      show(r.configSha256,r.executionAvailable);
    }catch{state.textContent='登録結果を確認できません。計画を再照合して実行条件と登録状況を確認してください。';}
    finally{button.disabled=false;}
  };
}
function officialPanel(plan,parent=main){
  const box=add(parent,'article','');
  const {projectId,requestId,receiptSha256}=plan;
  add(box,'strong','署名付き計画　'+projectId+' ／ '+plan.title);
  add(box,'p','計画ID　'+requestId);
  const button=add(box,'button','実行準備の前に計画を照合');
  const state=add(box,'p','計画作成後に設定や仕様が変わっていないか確認します。');
  const history=add(box,'button','登録済みの工程記録を確認');
  const result=add(box,'section','');
  const records=add(box,'section','');
  history.onclick=async()=>{
    history.disabled=true;
    records.replaceChildren();const state=add(records,'p','実行記録を照合中…');
    const id=encodeURIComponent(requestId);
    const read=async action=>{
      const response=await fetch('/api/task-plans/v3/'+id+'/'+action,{cache:'no-store',signal:AbortSignal.timeout(30000)});
      if(!response.ok)throw Error();
      return response.json();
    };
    try{
      const contract=await read('status');
      if(contract.schema!=='negi-task-authoring/3'||contract.id!==requestId||contract.officialReceiptSha256!==receiptSha256||
        contract.planningReceipt?.projectId!==projectId||contract.planningReceipt.requestId!==requestId||
        contract.phase!=='registered'||!contract.configSha256)throw Error();
      const activity=await read('activity');
      if(activity.schema!=='negi-task3-activity/1'||activity.id!==requestId||activity.configSha256!==contract.configSha256||
        !Array.isArray(activity.steps)||!activity.steps.length)throw Error();
      const startupFailures=${JSON.stringify(task3StartupFailureLabels)};
      const labels={completed:'完了',waiting:'未着手',failed:'失敗',interrupted:'中断','needs-reconciliation':'終了未確認'};
      const events={claimed:'開始要求を記録','process-bound':'プロセス起動','turn-requesting':'モデルへの要求直前',
        'turn-acknowledged':'モデル作業の受付を確認','result-observed':'結果を受信・確定待ち'};
      const list=add(records,'ol','');
      for(const step of activity.steps){
        if(!Object.hasOwn(labels,step.status)||!Array.isArray(step.events))throw Error();
        const last=step.events.at(-1)?.kind;
        const failure=step.startupFailure;
        const detail=step.status==='failed'&&failure&&Object.hasOwn(startupFailures,failure.stage)&&
          !step.events.some(e=>e.kind==='turn-acknowledged')?' ／ '+startupFailures[failure.stage]+'で失敗・モデル未送信':
          Object.hasOwn(events,last)?' ／ '+events[last]:'';
        add(list,'li',step.id+' ／ '+step.approved.model+' ／ '+labels[step.status]+detail);
      }
      const done=activity.steps.filter(step=>step.status==='completed').length;
      state.textContent='保存済みの工程記録　'+activity.steps.length+'工程中'+done+'工程完了。現在の稼働状況と再開の可否は実行画面で確認してください。';
      add(records,'a','実行画面で詳細を確認').href='/task-plans/v3?id='+id+'#t3-activity';
    }catch{
      records.replaceChildren();add(records,'p','登録済みの工程記録を確認できません。実行中の場合は再送せず、時間をおいて確認してください。');
    }finally{history.disabled=false;}
  };
  button.onclick=async()=>{
    button.disabled=true;result.replaceChildren();state.textContent='照合中…';
    try{
      const response=await fetch(api+'/official-review',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({projectId,requestId,receiptSha256})});
      if(!response.ok)throw Error();
      const r=await response.json();
      if(r.requestId!==requestId||r.projectId!==projectId||r.receiptSha256!==receiptSha256||r.executionAuthorized!==false)throw Error();
      add(result,'strong',r.model+' ／ '+r.effort);
      add(result,'p','基準コミット　'+r.baseSha);
      add(result,'p','変更範囲　'+r.allowedPaths.join('、'));
      add(result,'p',r.githubUrl?'GitHub送信先候補　'+r.githubUrl+'（接続・書き込み権限は未確認）':
        'GitHub送信先を確認できません。ローカル作業は可能です。プッシュするには元リポジトリの origin の取得先と送信先を同じGitHub URLに設定してください。');
      add(result,'p','上限　'+r.maxAttempts+'回 ／ '+r.timeLimitMinutes+'分');
      const list=add(result,'ol','');
      for(const step of r.implementationPlan)add(list,'li',step);
      add(result,'small','署名付き記録　'+receiptSha256);
      if(r.canPrepare){
        const preview=add(result,'button','実行準備をプレビュー');
        preview.onclick=async()=>{
          button.disabled=preview.disabled=true;
          try{
            const response=await fetch(api+'/official-preview',{method:'POST',headers:{'Content-Type':'application/json'},
              body:JSON.stringify({projectId,requestId,receiptSha256})});
            const p=await response.json();
            if(!response.ok){
              if(p.code!=='compiler-mismatch')throw Error();
              state.textContent='準備時と検証プログラムの場所または内容が異なります。最初に準備した環境で再照合してください。';
              return;
            }
            if(p.projectId!==projectId||p.requestId!==requestId||p.receiptSha256!==receiptSha256||p.executionAuthorized!==false)throw Error();
            add(result,'p','担当　'+p.roles.join('、'));
            add(result,'small','準備内容のハッシュ　'+p.preparationSha256);
            state.textContent='準備内容を確認できます。承認・登録状況は実行条件と一緒に表示します。';
            const save=add(result,'button',p.preparationSaved?'保存済みの実行条件を確認':'準備記録を保存して実行条件を確認');
            save.onclick=async()=>{
              button.disabled=save.disabled=true;
              state.textContent='準備記録と実行条件を確認中…';
              try{
                const response=await fetch(api+'/official-save-preparation',{method:'POST',headers:{'Content-Type':'application/json'},
                  body:JSON.stringify({projectId,requestId,receiptSha256,preparationSha256:p.preparationSha256})});
                const a=await response.json();
                if(!response.ok){
                  if(response.status===409&&a.code==='authoring-locked'){
                    state.textContent=(p.preparationSaved?'準備記録は保存済みです。':'')+
                      '書き込みロックのため実行条件を確認できません。他の処理が終わっても続く場合は、ロックの所有者を確認してください。';
                    return;
                  }
                  throw Error();
                }
                if(a.projectId!==projectId||a.requestId!==requestId||a.receiptSha256!==receiptSha256||
                  a.preparationSha256!==p.preparationSha256||typeof a.executionAuthorized!=="boolean")throw Error();
                add(result,'h3','実行条件');
                for(const role of a.roles)add(result,'p',role.id+' ／ '+role.model+' ／ '+role.access);
                add(result,'p','ファイル操作　'+a.filesystem+'　通信　'+a.network);
                add(result,'p','ツール　'+(a.tools.join('、')||'なし'));
                add(result,'p','固定検証　'+a.verification.join('、'));
                add(result,'small','実行条件のハッシュ　'+a.approvalSha256);
                registrationPanel(result,state,button,a);
              }catch{state.textContent=p.preparationSaved?'準備記録は保存済みです。実行条件を取得できなかったため、承認は保留中です。':'実行条件を取得できませんでした。準備記録は保存済みの可能性があります。「実行準備の前に計画を照合」からもう一度プレビューし、保存状態を確認してください。';}
              finally{button.disabled=false;}
            };
          }catch{state.textContent='準備できません。依頼、設定、仕様と作業状態を再確認してください。';}
          finally{button.disabled=false;}
        };
      }
      state.textContent='計画・設定・仕様・基準コミットが一致しました。';
    }catch{result.replaceChildren();state.textContent='照合できません。設定、仕様、作業状態と依頼の最新版を確認してください。';}
    finally{button.disabled=false;}
  };
}
// Keep the editor and approval forms intact. A synchronized summary is
// never substituted for the current version required by an action.
let loadNumber=0;
const progressLabels={waiting:'受け取り待ち',offered:'転送中・受領確認待ち',received:'受信済み・次の工程待ち',
  claimed:'工程の結果待ち',review:'全工程終了・検証待ち',verified:'検証済み・受け入れ待ち',
  accepted:'受け入れ済み',published:'公開済み',cancelled:'引き継ぎ取消済み',redirected:'引き継ぎ先を変更済み'};
const approvals={requested:'元の端末で承認待ち',granted:'承認済み・移行先で再開待ち',expired:'承認期限切れ・再確認が必要'};
const watchers=[];
function watchProgress(path,headers,state,show,clear,stale){
  const controller=new AbortController();
  let timer,tag,checked='',retry=1000;
  watchers.push(()=>{controller.abort();clearTimeout(timer);});
  async function update(){
    if(controller.signal.aborted)return;
    if(document.hidden){timer=setTimeout(update,1000);return;}
    try{
      const result=await fetch(api+path,{headers:tag?{...headers,'If-None-Match':tag}:headers,signal:controller.signal,cache:'no-store'});
      if(controller.signal.aborted)return;
      if([401,403,404].includes(result.status)){
        clear();
        state.textContent=result.status===403?'共有が許可されていません。両端末の共有対象と証明書を確認してください。':
          '同期は終了しました。「状態を更新」で接続を確認してください。';
        return;
      }
      if(result.status!==304){
        if(!result.ok)throw Error();
        const data=await result.json();
        if(controller.signal.aborted)return;
        if(show(data)===false){
          state.textContent='同期終了　'+new Date().toLocaleTimeString();
          return;
        }
        tag=result.headers.get('ETag');
      }else if(!tag)throw Error();
      stale(false);
      checked=new Date().toLocaleTimeString();
      state.textContent='同期中　最終確認 '+checked;
      retry=1000;
    }catch{
      if(controller.signal.aborted)return;
      stale(true);
      state.textContent='最新状態は未確認です。自動で再接続します。'+(checked?' 最終確認 '+checked:'');
      retry=Math.min(retry*2,15000);
    }
    timer=setTimeout(update,retry);
  }
  void update();
}
function displayProgress(sync){
  const panel=add(main,'section','');
  panel.dataset.sync='progress';
  add(panel,'strong',sync.project+' ／ 端末間の進捗');
  const summary=add(panel,'p','進捗を確認中…');
  summary.setAttribute('role','status');
  const state=add(panel,'small','');
  add(panel,'small','　依頼ID　'+sync.taskId);
  let last='',version=-1;
  watchProgress('/progress',{'X-Negi-Progress-ID':sync.id},state,p=>{
    if(!progressLabels[p.phase]||p.version<version)throw Error();
    version=p.version;
    const owner=p.host?'　'+p.host+' ／ '+p.agent:'';
    const count=p.total?'　'+p.completed+' / '+p.total+' 工程完了':'';
    last=(approvals[p.stepApproval]||progressLabels[p.phase])+count+owner;
    summary.textContent=last;
    return !['cancelled','redirected','published'].includes(p.phase);
  },()=>{summary.textContent='同期は終了しました。';},old=>{
    const text=old?(last?'前回の記録　'+last:'進捗を取得できません。'):last;
    if(summary.textContent!==text)summary.textContent=text;
  });
}
function requestLink(parent,id,label){
  const link=add(parent,'a',label);
  link.href='#task-'+encodeURIComponent(id);
  link.className='request-link';
}
function displayBoard(canOpen){
  const panel=add(main,'section','');
  panel.className='board';
  add(panel,'h2','共有プロジェクトの進捗');
  const state=add(panel,'small','接続中…');
  add(panel,'p','計画待ち・計画中・担当中の依頼と、各プロジェクトの直近5件です。');
  const grid=add(panel,'div','');
  grid.className='projects';
  grid.setAttribute('aria-live','polite');
  const labels={...progressLabels,pending:'計画担当の選択待ち',planning:'計画受付中','needs-reconciliation':'計画の照合が必要',
    checking:'実行記録を確認中',paused:'一時停止中',applied:'元リポジトリに反映済み','rolled-back':'反映取り消し済み',
    completed:'計画作成済み',registered:'実行登録済み',failed:'計画作成失敗',interrupted:'計画作成中断','not-sent':'計画未送信',
    expired:'受付期限切れ',cancelled:'依頼取消済み',revoked:'参加権限失効',active:'担当中',ready:'受け取り待ち',
    uncertain:'担当の照合が必要',closed:'担当終了',recalled:'引き継ぎ取消済み'};
  const cards=new Map();
  watchProgress('/projects',{},state,groups=>{
    const keep=new Set(groups.map(g=>g.project));
    for(const [id,card] of cards)if(!keep.has(id)){card.remove();cards.delete(id);}
    for(const group of groups){
      let card=cards.get(group.project);
      if(!card){
        card=add(grid,'div','');
        card.className='project';
        cards.set(group.project,card);
      }
      const key=JSON.stringify(group);
      if(card.summary===key)continue;
      card.summary=key;
      const opened=new Set(Array.from(card.querySelectorAll('details[open]'),e=>e.dataset.task));
      card.replaceChildren();
      const heading=add(card,'h3',group.project);
      add(heading,'small',group.tasks.length+(group.more?' 件以上':' 件'));
      if(!group.tasks.length)add(card,'small','まだ依頼がありません。');
      for(const t of group.tasks){
        const row=add(card,'details','');
        row.dataset.task=t.taskId;
        row.open=opened.has(t.taskId);
        const line=add(row,'summary','');
        add(line,'code',t.taskId.slice(0,8));
        const label=add(line,'span',t.stage==='uncertain'&&!t.owner?'実行記録の確認が必要':approvals[t.approval]||labels[t.stage]);
        if(['requested','expired'].includes(t.approval)||['needs-reconciliation','uncertain','failed','verified'].includes(t.stage))
          label.className='attention';
        const owner=t.owner?t.owner.host+' ／ '+t.owner.agent:'';
        const count=t.total?t.completed+' / '+t.total+' 工程完了':'';
        if(owner||count)add(line,'small',[owner,count].filter(Boolean).join('　'));
        add(row,'small','依頼ID　'+t.taskId);
        if(t.stage==='applied')add(row,'p','共有元でファイルの反映を確認しました。GitHubへの送信状況は含みません。');
        if(t.stage==='registered')add(row,'p','実行の進み具合は共有元の実行管理で確認してください。');
        if(canOpen)requestLink(row,t.taskId,'この依頼を開く');
      }
      if(group.more)add(card,'p','表示は30件までです。残りは共有元の依頼一覧で確認してください。');
    }
  },()=>{cards.clear();grid.replaceChildren();},old=>{panel.classList.toggle('stale',old);});
}
function savedList(){
  return typeof location==='undefined'||!/^#(?:task-|plan-|manage$|new$)/.test(location.hash);
}
let cursor='latest',savedFilter='',listOnly=savedList();
async function load(){
  const current=++loadNumber;
  for(const stop of watchers.splice(0))stop();
  note.textContent='照合中…';main.replaceChildren();
  try {
    const headers={'X-Negi-Development-Page':cursor,'X-Negi-Development-History':'summary'};
    const hash=typeof location==='undefined'?'':location.hash;
    const focus=/^#(?:task|plan)-([a-f0-9-]{36})$/.exec(hash);
    if(focus)headers['X-Negi-Development-Focus']=focus[1];
    if(listOnly)headers['X-Negi-Development-View']='list';
    const res=await fetch(api,{headers});
    if(!res.ok) throw Error();
    const {view,starting,rows,next,sync,board,boardOnly,assignmentsUnavailable,catalog,authority,missing,drafts,deferred,destination,transferReceipts,peer,plans,incompletePlans,officialProject,canCreate,dirtyCheckout,dirtyProjectIds}=await res.json();
    if(current!==loadNumber)return;
    const canOpen=view==='list'&&!starting&&!boardOnly;
    if(board===true)displayBoard(canOpen);
    else if(board){
      const warning=add(main,'section','');
      add(warning,'strong','進捗の共有を開始できませんでした');
      add(warning,'p',board==='duplicate'?
        '端末ペアの progress と NEGI_T35_PROGRESS の両方が指定されています。どちらか一方を残して Teams を再起動してください。':
        'プロジェクトID、証明書、接続先を確認してください。進捗用のポートは引き継ぎ用と分け、設定を直したら Teams を再起動してください。');
    }
    if(sync)displayProgress(sync);
    document.getElementById('planning-link').hidden=!!starting;
    if(boardOnly){
      document.getElementById('planning-link').hidden=true;
      document.querySelector('body > p').textContent='この端末では、共有元の依頼の進捗を確認できます。';
      note.textContent=board===true?'共有進捗の閲覧のみ':'設定の確認が必要です';
      return;
    }
    // Keep the original rows for checking previous requests and preparing follow-ups.
    const focused=/^#(?:task|plan)-/.test(hash);
    const shown=focused?rows.filter(r=>hash==='#task-'+r.taskId||(r.planningId&&hash==='#plan-'+r.planningId)):rows;
    if(focused&&shown.length!==1){
      note.textContent='依頼を特定できません。';
      add(main,'p','この端末の一覧に該当する依頼があるか確認してください。別の端末から共有された進捗は、共有元で開いてください。');
      add(main,'a','依頼一覧に戻る').href='#';
      return;
    }
    note.textContent=!focused&&destination?'受信設定 1 件'+(rows.length?' ／ 開発依頼 '+rows.length+' 件':''):shown.length+' 件';
    if(!focused&&(next||cursor!=='latest'))note.textContent+='（表示中）';
    if(!focused&&cursor!=='latest')add(main,'button','最新の履歴に戻る').onclick=()=>{cursor='latest';return load();};
    let copyRequest;
    if(view==='list'){
      if(assignmentsUnavailable)add(main,'p','担当端末を確認できません。作業を再開する前に、引き継ぎ状況を確認してください。');
      if(starting){
        if(!focused)add(main,'p','実行環境を準備中です。保存済みの受付状況を表示しています。'+
          '「状態を更新」で準備状況を確認できます。取得時刻 '+new Date().toLocaleTimeString());
      }else{
        add(main,'p','保存済みの受付状況です。実行状況と権限は管理画面を開いたときに確認します。');
        add(main,'a','開発依頼を作成').href='#new';
        add(main,'br','');
        add(main,'button','新規依頼・計画・実行管理を開く').onclick=()=>{
          if(typeof history!=='undefined')history.pushState(null,'','#manage');
          listOnly=false;
          return load();
        };
      }
    }else{
      if(!focused)add(main,'a','依頼一覧に戻る').href='#';
      const setup=add(main,'details','');
      add(setup,'summary',peer?(peer.mode==='send'?'送信設定':'受信設定')+'　'+peer.project+' ／ '+peer.target.host:'端末間の引き継ぎ設定を確認');
      if(peer){
        add(setup,'p',peer.mode==='send'?'工程間で停止し、依頼の「引き継ぎを開く」を押してください。':'送信側で待ち受けを開始してから、引き継ぎ可能な依頼を確認してください。');
        add(setup,'p','ペア設定を読み込みました。通信と証明書は接続時に確認します。');
      }else if(destination)add(setup,'p','登録済みの受信設定を使用中です。');
      else add(setup,'p','端末ペアを利用できません。引き継ぐ場合は両端末の NEGI_T35_PAIR、プロジェクト名、証明書、保存状態を確認してください。');
      add(setup,'p','同時に編集する場合は作業コピーと編集範囲を分けてください。端末ペアの転送は一度に1件です。');
      if(dirtyCheckout){
        add(main,'p','起動時に未コミットの変更が見つかり、全案件の新規依頼と実行を停止しています。履歴は閲覧できます。');
        if(dirtyProjectIds?.length)add(main,'a','別の案件を続ける場合は、設定で変更のある案件をまとめて保留できます。').href='/setup#management';
        if(dirtyProjectIds?.length)add(main,'p','変更があったプロジェクトID　'+dirtyProjectIds.join('、'));
        add(main,'p','対象の作業フォルダで git status を確認してください。必要な変更を保全し、未コミットの変更がなくなってからTeamsを再起動してください。');
      }
      if(!authority&&!destination&&peer?.mode!=='receive'&&shown.some(r=>r.phase==='completed'&&!r.transfer?.verified?.acceptedAt)){
        add(main,'p','実行管理に接続できないため、一部の依頼で引き継ぎと成果の受け入れ記録を照合できません。依頼を再送せず、保存状態を確認してください。');
      }
      if(!authority&&shown.some(r=>r.transfer?.verified?.acceptedAt))
        add(main,'p','保存済みの計画と受け入れ記録を照合しました。実行管理は停止中です。');
      if(!authority&&!destination&&peer?.mode!=='receive'&&shown.some(r=>r.phase==='completed'))
        add(main,'a','保存状態を確認').href='/storage';
      if(plans===null)add(main,'p','署名付き計画を読み取れません。計画の保存先を確認してください。');
      if(incompletePlans)add(main,'p','署名付き計画を確認できない案件があります。確認できた計画だけを表示しています。');
      if(!focused)for(const plan of plans||[]){
        if(dirtyCheckout)add(main,'p','署名付き計画　'+plan.requestId);
        else officialPanel(plan);
      }
      if(canCreate&&catalog?.projects?.length&&(!focused||shown[0].phase==='interrupted')){
        if(catalog.unavailableReason==='subscription-held')
          add(main,'p','Codexの接続を確認できません。依頼は保存できます。接続後に画面を更新し、「計画作成を依頼」を押してください。自動では送信されません。');
        copyRequest=requestForm(catalog,authority,hash==='#new');
      }else if(hash==='#new'&&!dirtyCheckout){
        add(main,'p','新規依頼を登録できません。端末管理者の画面でプロジェクト設定と計画担当を確認してください。');
      }
      if(destination&&(!focused||destination.taskId===shown[0].taskId))destinationPanel(destination);
      else if(!focused&&peer?.mode==='receive'){
        const find=add(main,'article','');
        add(find,'strong',peer.project+' ／ '+peer.target.host);
        const button=add(find,'button','引き継ぎ可能な依頼を確認');
        button.onclick=()=>manage(button,'pair',{});
      }
    }
    const stages=${JSON.stringify(planningStageLabels)};
    const counts=new Map(),items=[];
    if(view==='list'&&!focused)for(const r of rows)counts.set(r.project,(counts.get(r.project)||0)+1);
    if(counts.size>1){
      const filter=add(add(main,'label','保存済みの依頼　'),'select','');
      add(filter,'option','全プロジェクト（'+rows.length+' 件）').value='';
      for(const [name,n] of counts)add(filter,'option',name+'（'+n+' 件）').value=name;
      filter.value=counts.has(savedFilter)?savedFilter:'';
      filter.onchange=()=>{
        savedFilter=filter.value;
        for(const [project,box] of items)box.hidden=!!savedFilter&&savedFilter!==project;
      };
    }
    for(const r of shown){
      const box=add(main,'article','');
      if(counts.size>1){
        items.push([r.project,box]);
        box.hidden=counts.has(savedFilter)&&savedFilter!==r.project;
      }
      if(focused){
        box.id=hash.slice(1);
        box.tabIndex=-1;
        add(box,'a','依頼一覧に戻る').href='#';
        add(box,'br','');
        requestAnimationFrame(()=>{
          if(current!==loadNumber)return;
          box.focus?.({preventScroll:true});
          box.scrollIntoView({block:'start'});
        });
      }
      add(box,'strong',r.project+' ／ '+r.agent+' ／ 第'+r.revision+'版');
      add(box,'p','目的　'+r.goal+'\\n対象外　'+r.later+'\\n受入条件　'+r.success);
      const state={pending:'担当選択待ち',expired:'期限切れ',revoked:'参加権限失効',cancelled:'取消済み',planning:view==='list'?'計画受付中':'計画受付を照合中',closed:'計画受付終了'};
      add(box,'small','依頼ID　'+r.taskId+'\\n'+state[r.state]+'　受付期限 '+new Date(r.expiresAt).toLocaleString());
      if(r.planningId){
        const phase={'needs-reconciliation':'要照合',completed:'計画作成済み',failed:'計画作成失敗',interrupted:'計画作成中断','not-sent':'計画未送信'};
        add(box,'p','計画ID　'+r.planningId+'　'+(phase[r.phase]||r.phase||'未確認・再送禁止'));
        if(r.state==='planning' && (r.phase==='needs-reconciliation'||r.planningStage)){
          const detail=Object.hasOwn(stages,r.planningStage)?stages[r.planningStage]:'詳しい処理記録がありません。';
          add(box,'p','最後の記録　'+detail+' 再送せず、画面を更新して計画IDと署名付き計画を確認してください。');
        }
      }
      if(view==='list'){
        if(r.assignment && r.taskId!==sync?.taskId){
          const a=r.assignment;
          const label=a.phase==='ready'?'受け取り待ち・引き継ぎ元':a.phase==='active'?'担当端末':'担当の確認が必要・前回の端末';
          add(box,'p',label+'　'+a.host+' ／ '+a.agent+'（保存時点）');
        }
        if(focused&&starting)add(box,'p','実行環境を準備中です。「状態を更新」でこの依頼の準備状況を確認できます。');
        if(canOpen)requestLink(box,r.taskId,r.state==='pending'?'計画担当を選ぶ':r.phase==='completed'?'計画・実行・成果を確認':'この依頼を開く');
        continue;
      }
      offerPanel(box,r,peer,authority);
      if(r.transfer)handoff(box,r,authority,transferReceipts,dirtyCheckout);
      if(focused&&r.planningId){
        const plan=plans?.find(p=>p.requestId===r.planningId&&p.projectId===r.project);
        if(plan&&dirtyCheckout)add(box,'p','署名付き計画　'+plan.requestId);
        else if(plan){
          if(!r.transfer&&drafts[r.planningId]?.length)add(box,'p','初回は計画を照合し、準備と承認を進めます。登録済みの依頼は「実行設定・承認・停止・再開を確認」から成果も確認できます。');
          officialPanel(plan,box);
        }
      }
      if(dirtyCheckout)continue;
      const head=catalog?.projects.find(p=>p.id===r.project)?.latestRequestId;
      const localPlan=authority&&officialProject===r.project&&r.agent==='端末管理者';
      if(localPlan&&r.state==='planning'&&r.phase==='needs-reconciliation'&&head===r.planningId){
        add(box,'p','応答を回収できない場合は、署名付きの送信予約と正常終了を確認して、この計画を打ち切れます。');
        const stop=add(box,'button','送信の有無が不明なまま計画を打ち切る');
        stop.onclick=async()=>{
          if(!confirm('計画 '+r.planningId+' を打ち切りますか？ 元に戻せません。モデルに届いた可能性があります。記録は残り、新たな送信は行いません。'))return;
          stop.disabled=true;
          try{
            const response=await fetch(api+'/discontinue',{method:'POST',
              headers:{'Content-Type':'application/json','X-Negi-Planning-Authority':authority},
              body:JSON.stringify({taskId:r.taskId,requestId:r.planningId,confirm:'stop-with-delivery-unknown'})});
            if(!response.ok)throw Error();
          }catch{alert('打ち切りを確認できません。応答記録と終了状態を確認してください。再送はしていません。');}
          await load();
        };
      }
      if(localPlan&&r.phase==='interrupted'&&head===r.planningId){
        add(box,'p','送信の有無は不明です。続ける場合は内容を確認して新しい依頼を登録してください。');
        if(copyRequest&&!rows.some(other=>other.project===r.project&&other.state==='pending'))
          add(box,'button','新しい依頼の下書きにコピー').onclick=()=>copyRequest(r);
      }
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
      function draftLinks(ids){
        for(const id of ids){
          const link=add(box,'a','実行設定・承認・停止・再開を確認'+(focused&&id===r.planningId?'':'　'+id));
          link.href='/task-plans/v3?id='+encodeURIComponent(id);
          link.style.overflowWrap='anywhere';
          add(box,'br','');
        }
      }
      draftLinks(drafts[r.planningId]||[]);
      if(deferred?.includes(r.planningId)){
        const check=add(box,'button','この計画の実行記録を照合する');
        check.onclick=async()=>{
          check.disabled=true;
          check.textContent='実行記録を照合中…';
          try{
            const response=await fetch(api,{headers:{...headers,'X-Negi-Development-History':r.planningId,'X-Negi-Development-Focus':r.planningId}});
            if(!response.ok)throw Error();
            const data=await response.json();
            const ids=data.drafts?.[r.planningId];
            if(data.authority!==authority||!data.rows.some(x=>x.taskId===r.taskId&&x.planningId===r.planningId)||!ids)throw Error();
            draftLinks(ids);
            if(!ids.length)add(box,'p','この計画に実行用の下書きはありません。');
            check.remove();
          }catch{
            check.textContent='照合できませんでした。もう一度確認する';
            check.disabled=false;
          }
        };
      }
      if(r.state!=='pending')continue;
      const choices=catalog?.projects.find(p=>p.id===r.project)?.choices.filter(c=>!c.handoffRequired);
      if(!authority||!catalog?.available||!choices?.length){add(box,'p','この案件の計画担当を利用できません。');continue;}
      const select=add(box,'select','');select.setAttribute('aria-label','計画担当');
      for(const c of choices)add(select,'option',[c.role,c.model,c.effort,'設定版'+c.version].join(' ／ ')).value=c.id;
      const previousRequestId=localPlan&&head&&rows.some(old=>old.project===r.project&&old.planningId===head&&
        old.agent==='端末管理者'&&old.state==='closed'&&(old.phase==='interrupted'||
          (old.phase==='completed'&&plans?.some(p=>p.requestId===head&&p.projectId===r.project))))?head:undefined;
      if(localPlan&&head&&rows.some(old=>old.planningId===head&&old.phase==='needs-reconciliation')){
        add(box,'p','前の計画が要照合です。新しい依頼は送信していません。');continue;
      }
      const official=officialProject===r.project&&(!head||!!previousRequestId);
      if(previousRequestId)add(box,'p',rows.some(old=>old.planningId===head&&old.phase==='completed')
        ?'前の依頼の反映記録を確認して、新しい依頼として利用枠を消費します。'
        :'前の計画 '+previousRequestId+' は中断しました。新しい依頼として利用枠を消費します。');
      if(official)add(box,'p','公式Codex App Serverを使用します。ChatGPTの利用枠で依頼内容と登録済みの作業条件を送信します。実行には別途承認が必要です。');
      const button=add(box,'button',official?'公式Codexに計画作成を依頼':'計画作成を依頼');
      button.onclick=async()=>{
        if(!confirm(r.project+' 第'+r.revision+'版を '+select.selectedOptions[0].textContent+' に渡しますか？ 提出者による取消はここまでです。'))return;
        button.disabled=true;
        try{
          const response=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json','X-Negi-Planning-Authority':authority},
            body:JSON.stringify({taskId:r.taskId,project:r.project,revision:r.revision,selectionId:select.value,...(official?{official:true,previousRequestId}:{})})});
          if(!response.ok)throw Error();
        }catch{alert('計画の受付を確認できません。状態を更新し、計画IDを照合してください。');}
        await load();
      };
    }
    if(!focused&&next)add(main,'button','以前の履歴を表示').onclick=()=>{cursor=next;return load();};
  }catch{
    if(current!==loadNumber)return;
    note.textContent='取得できません。ログインと参加者サービスを確認してください。';
    if(!listOnly)add(main,'a','保存済みの一覧に戻る').href='#';
  }
}
if(typeof window!=='undefined')window.addEventListener('hashchange',()=>{
  listOnly=savedList();
  return load();
});
document.getElementById('refresh').onclick=load;load();
</script></html>`;
