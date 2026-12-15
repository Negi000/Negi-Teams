import { negiPageStart } from "../../shared/material3.ts";

export function accountIdentityPageHtml():string{
  return negiPageStart("アカウントの照合","task")+String.raw`
<div class="md-page-heading"><div><div class="md-eyebrow">ACCOUNT</div><h1>アカウントの照合</h1><p>サーバーで選択したアカウントを、実行前に確認します。</p></div><a class="md-button md-tonal" href="/setup">プロジェクト設定へ</a></div>
<p id="message" class="md-message" data-tone="neutral" role="status" aria-live="polite">保存状態を確認しています。</p>
<section class="md-surface"><h2>選択済みアカウント</h2><p id="selection">読み込み中です。</p><p id="details" class="muted"></p>
<div class="md-actions"><button id="refresh" type="button" class="md-tonal">保存状態を更新</button><button id="observe" type="button" class="md-primary" disabled>アカウントを照合</button></div>
<p class="muted">照合すると、選択済みの認証情報を使ってサービスへ確認します。保存状態の更新ではサービスへ接続しません。</p></section>
<section class="md-section md-surface"><h2>作業の開始とは別の確認です</h2><p>照合だけでTaskを開始したり、以前の作業を再送・完了したりすることはありません。</p><p>認証情報や保存先の変更は、サーバーの管理設定で行ってください。</p></section>
</main></div><script>
const $=id=>document.getElementById(id);let selectionRef=null,busy=false;
const reasons={'configuration-invalid':'サーバーのアカウント設定を確認できません。管理設定を確認してください。','host-held':'サーバーが作業を保留しています。保存状態を確認してください。','source-unavailable':'選択元が変更されたか、読み取れません。管理設定を確認してください。','runtime-unavailable':'アカウント確認用の実行ファイルを確認できません。','closed':'サーバーを終了しています。','termination-unconfirmed':'前回の処理の終了を確認できません。管理状態を確認してください。'};
function message(text,tone='neutral'){ $('message').textContent=text;$('message').dataset.tone=tone; }
function controls(){ $('refresh').disabled=busy;$('observe').disabled=busy||!selectionRef; }
async function api(path,body){const response=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});if(response.status===401){location.href='/login?returnTo=/account-identity';throw Error('ログインが必要です。');}const value=await response.json();if(!response.ok)throw Error(value.error||'状態を確認できませんでした。');return value;}
async function refresh(){busy=true;selectionRef=null;controls();try{const state=await api('/api/account-identity/status');const selected=state.selectedSource;
 $('selection').textContent=selected?selected.sourceId+' · 設定版 '+selected.version:'照合するアカウントはまだ設定されていません。';
 $('details').textContent=selected?'この画面では選択元と認証情報を変更しません。':'サーバーでアカウントの選択元を設定すると、ここで照合できます。';
 selectionRef=state.selectedSourceReady&&selected?selected.selectionRef:null;
 message(state.reason?(reasons[state.reason]||'現在は照合を保留しています。'):selectionRef?'保存状態を確認しました。照合はボタンを押した時だけ行います。':'アカウントの選択元を設定してください。',state.reason?'error':'neutral');
 }catch(error){message(error.message,'error');}finally{busy=false;controls();}}
$('refresh').onclick=refresh;$('observe').onclick=async()=>{if(busy||!selectionRef)return;const expected=selectionRef;busy=true;controls();message('アカウントを照合しています。');try{const result=await api('/api/account-identity/observe',{selectionRef:expected});if(result.selectionRef!==expected||result.selectedAccountMatched!==true)throw Error('照合結果を確認できませんでした。');message('選択済みアカウントとの一致を確認しました。Taskは開始していません。','success');}catch(error){selectionRef=null;message(error.message+' 保存状態を更新してください。','error');}finally{busy=false;controls();}};
refresh();
</script></body></html>`;
}
