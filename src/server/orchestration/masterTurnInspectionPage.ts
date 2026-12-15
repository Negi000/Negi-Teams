import { negiPageStart } from "../../shared/material3.ts";

export function masterTurnInspectionPageHtml(): string {
  return negiPageStart("統括の未確定の依頼", "task") + String.raw`
<style>.inspection-details{display:grid;grid-template-columns:minmax(110px,1fr) minmax(0,2fr);gap:12px;margin:24px 0}.inspection-details dd{margin:0;overflow-wrap:anywhere}.inspection-empty{padding:24px;border-radius:20px;background:var(--md-surface-container)}@media(max-width:599px){.negi-ui .md-page-heading{display:block}.md-page-heading>.md-button{margin-top:16px;display:inline-flex;white-space:nowrap}.inspection-details{grid-template-columns:1fr;gap:8px}.inspection-details dd{margin-bottom:12px}.inspection-actions{flex-direction:column;align-items:stretch}}
</style>
<div class="md-page-heading"><div><div class="md-eyebrow">CONVERSATION RECOVERY</div><h1>統括の未確定の依頼</h1><p>応答が不明になった依頼を選び、同じ依頼の現在の状態を確認します。</p></div><a class="md-button md-tonal" href="/storage">保存状態へ</a></div>
<p id="message" class="md-message" role="status" aria-live="polite">保持している依頼を確認しています。</p>
<div class="md-supporting-layout"><section class="md-section md-surface" aria-labelledby="requests-title"><h2 id="requests-title">保持している依頼</h2>
<form id="inspection-form"><label for="request">依頼<select id="request" required disabled></select></label><div class="md-actions inspection-actions"><button id="inspect" class="md-primary" type="submit" disabled>同じ依頼の状態を確認</button><button id="refresh" class="md-tonal" type="button">一覧を更新</button></div></form>
<p id="empty" class="inspection-empty" hidden>この保存先に、照合対象の統括の依頼はありません。</p>
<section id="result" hidden aria-labelledby="result-title"><h2 id="result-title">今回の確認結果</h2><dl class="inspection-details"><dt>依頼</dt><dd id="work-id"></dd><dt>応答の状態</dt><dd id="provider-status"></dd><dt>確認した日時</dt><dd id="observed-at"></dd><dt>設定したアカウント</dt><dd id="account-status"></dd><dt>処理の履歴</dt><dd id="items-status"></dd></dl><p class="md-message" data-tone="warning">実行は保留されています。元の実行に結び付くアカウントと、起動した処理全体の終了を確認する証拠が必要です。</p></section>
</section><aside><section class="md-section md-surface md-surface-tertiary" aria-labelledby="help-title"><h2 id="help-title">同じ依頼を照合</h2><p>この確認で依頼を再送したり、処理を再開したりすることはありません。</p><p>状態の確認は、サーバーが実行を保留したメンテナンス中に利用できます。</p><p class="muted">応答の完了や中断が表示されても、成果の受入や実行枠の解放は行われません。</p></section></aside></div>
</main></div><script>
const $=id=>document.getElementById(id);let busy=false;
function message(text,tone='neutral'){$('message').textContent=text;$('message').dataset.tone=tone;}
function controls(){const has=$('request').options.length>0;$('request').disabled=busy||!has;$('inspect').disabled=busy||!has;$('refresh').disabled=busy;}
async function api(path,body){const response=await fetch(path,{method:body?'POST':'GET',headers:body?{'content-type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})});if(!response.ok)throw Error('inspection-unavailable');return response.json();}
async function refresh(){if(busy)return;busy=true;controls();$('result').hidden=true;message('保持している依頼を確認しています。');const selected=$('request').value;
try{const data=await api('/api/storage/master-turns');if(!Array.isArray(data.turns))throw Error('invalid-list');$('request').replaceChildren();for(const turn of data.turns){const option=document.createElement('option');option.value=turn.workId;option.textContent=turn.model+' / '+turn.effort+' · '+turn.workId.slice(-8);$('request').append(option);}if([...$('request').options].some(option=>option.value===selected))$('request').value=selected;$('empty').hidden=data.turns.length!==0;message(data.turns.length?'依頼を選び、同じ依頼の状態を確認してください。':'照合対象の依頼はありません。');}
catch{$('request').replaceChildren();$('empty').hidden=true;message('保持している依頼を確認できません。メンテナンス状態と保存状態を確認してください。依頼は再送していません。','error');}finally{busy=false;controls();}}
$('inspection-form').addEventListener('submit',async event=>{event.preventDefault();if(busy||!$('request').value)return;busy=true;controls();$('result').hidden=true;const workId=$('request').value;message('同じ依頼の現在の状態を確認しています。');
try{const result=await api('/api/storage/master-turn-inspect',{workId});if(result.schema!=='negi-master-turn-inspection/1'||result.workId!==workId||result.canClose!==false||result.schedulerSettled!==false||result.executionStarted!==false||result.automaticResend!==false)throw Error('identity-mismatch');$('work-id').textContent=result.workId;const labels={completed:'応答完了を観測',interrupted:'中断を観測',failed:'失敗を観測',inProgress:'進行中を観測'};$('provider-status').textContent=labels[result.providerStatus]??'確認できません';$('observed-at').textContent=new Date(result.observedAt).toLocaleString('ja-JP');$('account-status').textContent=result.configuredAccountMatched?'現在の設定と一致。元の送信時のアカウントは未確認。':'一致を確認できません';$('items-status').textContent=!result.itemInventory?'確認できません':!result.itemInventory.complete?'履歴の確認が不完全です':result.itemInventory.noExecutableItems?'確認した履歴にツール実行はありません。':'ツール等の実行が含まれます。終了証拠が必要です。';$('result').hidden=false;message('同じ依頼の確認結果を表示しました。実行は保留したままです。','warning');}
catch{message('この依頼の状態を確認できません。保存状態を確認してから、同じ依頼を再確認してください。依頼は再送していません。','error');}finally{busy=false;controls();}});
$('request').addEventListener('change',()=>{$('result').hidden=true;message('選んだ依頼の状態を確認してください。');});$('refresh').addEventListener('click',refresh);refresh();
</script></body></html>`;
}
