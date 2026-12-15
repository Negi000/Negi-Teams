export function residentDiagnosticSettingsHtml(): string {
  return String.raw`<section class="md-section md-surface" aria-labelledby="resident-diagnostic-title">
<div class="md-section-heading"><h2 id="resident-diagnostic-title">統括の起動確認</h2><div class="md-actions"><button id="resident-diagnostic-refresh" type="button" class="md-tonal">確認状態を更新</button><button id="resident-diagnostic-check" type="button" class="md-tonal" disabled>診断用ファイルを確認</button></div></div>
<p>通常の統括起動は保留中です。ツールの制限を実行環境で保証し、アカウントの出典を照合する必要があります。</p>
<p id="resident-diagnostic-status" class="md-message" role="status" aria-live="polite">前回の確認状態を読み込んでいます。</p>
<p id="resident-diagnostic-time" class="muted"></p>
<p class="muted">ファイルの確認が済んでも起動は有効になりません。この操作はログインやモデルへの送信、Taskの開始を行いません。確認に数秒かかることがあります。</p>
<p><a href="/account-identity">アカウントの照合を確認</a> · <a href="/storage">保存状態を確認</a></p>
</section>
<script>
(()=>{
  const button=document.getElementById('resident-diagnostic-check'),refresh=document.getElementById('resident-diagnostic-refresh'),message=document.getElementById('resident-diagnostic-status'),time=document.getElementById('resident-diagnostic-time');
  let busy=false,phase='not_checked';
  function setBusy(value){busy=value;button.disabled=busy||phase==='checking';refresh.disabled=busy;}
  function show(state){
    const labels={not_checked:'診断用ファイルはまだ確認していません。',checking:'診断用ファイルを確認しています。',verified:'診断用ファイルの整合性を確認しました。通常起動の条件は未確認です。',unavailable:'診断用ファイルを照合できません。保存場所と配布ファイルを確認してください。'};
    if(state.schema!=='negi-resident-diagnostic-view/1'||!Object.hasOwn(labels,state.phase))throw Error('確認状態を読み取れません。');
    phase=state.phase;message.textContent=labels[state.phase];message.dataset.tone=state.phase==='unavailable'?'error':'neutral';
    time.textContent=state.checkedAt?'前回のファイル確認: '+new Date(state.checkedAt).toLocaleString('ja-JP'):'';
    setBusy(busy);
  }
  async function read(check){
    const response=await fetch('/api/setup/resident-diagnostic'+(check?'/check':''),{credentials:'same-origin',cache:'no-store',...(check?{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}:{})});
    if(response.status===401){location.href='/login?returnTo=/setup';throw Error('ログインが必要です。');}
    const value=await response.json();if(!response.ok)throw Error(value.error||'確認状態を読み取れません。');return value;
  }
  async function update(check){
    if(busy)return;setBusy(true);if(check){message.textContent='診断用ファイルを確認しています。';time.textContent='';}
    try{show(await read(check));}catch(error){phase='not_checked';message.textContent=error instanceof Error?error.message:'確認できませんでした。';message.dataset.tone='error';}
    finally{setBusy(false);}
  }
  button.addEventListener('click',()=>void update(true));refresh.addEventListener('click',()=>void update(false));
  void update(false);
})();
</script>`;
}
