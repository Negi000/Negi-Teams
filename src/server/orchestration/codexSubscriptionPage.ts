import { negiPageStart } from "../../shared/material3.ts";
import { codexReplacementProgress } from "../../shared/codexReplacementProgress.ts";
import type { SubscriptionStatus } from "./codexSubscription.ts";

/** UI state only. Native selection still verifies the original account source. */
export function subscriptionReconnectControls(status: Pick<SubscriptionStatus, "phase" | "account" | "models" | "login" | "smoke" | "selectedAccount">,
  busy: boolean, projectSetupAvailable = false) {
  const ready = status.phase === "ready" && status.account === "chatgpt" && status.models.length > 0;
  const held = busy || !!status.login || status.smoke?.outcome === "unknown";
  const selectable = !held && !status.selectedAccount;
  return {
    restoreDisabled: !selectable || !(status.phase === "disconnected" && status.account === null || ready),
    selectDisabled: !selectable || !ready,
    continueVisible: projectSetupAvailable && !held && ready && status.selectedAccount?.ready === true,
  };
}

export function codexSubscriptionPageHtml(projectSetupAvailable = false, restoreOnStartup = false): string {
  const restoreNote = restoreOnStartup ? "Coreの再起動時に、保存済みの選択元へ一度だけ接続します。接続できなかった場合は状態を確認してください。新規ログインやTaskの開始、自動再送は行いません。" :
    "Coreの再起動後は「保存済みアカウントで接続」で本人確認まで進めます。初回ログイン後は、下のボタンからTask用の接続を確認してください。";
  return negiPageStart("Codexのサブスク接続", "task") + String.raw`
<div class="md-page-heading"><div><div class="md-eyebrow">CODEX CONNECTION</div><h1>Codexのサブスク接続</h1><p>ChatGPTでログインし、選んだモデルの応答を確認します。</p></div><a class="md-button md-tonal" href="/development-progress">開発進捗へ</a></div>
<p id="message" class="md-message" data-tone="neutral" role="status" aria-live="polite">保存状態を確認しています。</p>
<section class="md-surface"><h2>1. 接続を確認・復元</h2><p id="account">未接続</p><p id="cli-selection" hidden></p><p>保存済みのログインを使う場合は「保存済みアカウントで接続」を押してください。モデルへの依頼やTaskの開始は行いません。</p><div class="md-actions"><button id="restore-account" class="md-primary" type="button" disabled>保存済みアカウントで接続</button></div><p>初めて接続する場合はChatGPTでログインします。この接続専用の認証をDドライブに保存します。</p>
<div class="md-actions"><button id="check" class="md-tonal" type="button">接続を確認</button><button id="login" class="md-primary" type="button">ChatGPTでログイン</button><a id="authorize" class="md-button md-primary" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" hidden>ChatGPTのログイン画面を開く</a><button id="cancel" class="md-tonal" type="button" hidden>ログインを中止</button></div><p id="login-note" hidden>ログイン完了後、この画面に戻ってください。15分で待機を終了します。</p></section>
<section class="md-section md-surface"><h2>2. モデルの応答をテスト</h2><label>モデル<select id="model" disabled><option>ログイン後に取得します</option></select></label><p>選択したモデルへ短い固定メッセージを一回送ります。サブスクの利用枠を使います。</p><div class="md-actions"><button id="smoke" class="md-primary" type="button" disabled>応答をテスト</button></div><p id="result" role="status" aria-live="polite">テストはまだ実行していません。</p><p class="muted">この画面は接続確認用です。普段のTask実行と成果の受入状況は、開発進捗に表示します。</p></section>
<section class="md-section md-surface"><h2>3. Task用のアカウントへ接続</h2><p>ログイン済みの同じ認証元を使い、本人確認を行います。認証情報の移動やコピーはありません。</p><p>${restoreNote}</p><button id="select-account" class="md-tonal" type="button" disabled>Task用のアカウントへ接続</button><p id="selected-account" role="status">まだ選択していません。</p>${projectSetupAvailable ? '<a id="continue-setup" class="md-button md-primary" href="/setup" hidden>Taskの準備へ進む</a>' : ""}</section>
${projectSetupAvailable ? '<p><a href="/setup">プロジェクト設定へ</a></p>' : ""}
<script>
const reconnectControls=${subscriptionReconnectControls.toString()};
const projectSetupAvailable=${JSON.stringify(projectSetupAvailable)};
let busy=false,last=null,awaitingLogin=false;
const el=id=>document.getElementById(id);
async function api(action,body){const r=await fetch('/api/codex-connection/'+action,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(r.status===401){location.href='/login?returnTo=/codex-connection';throw Error('ログインが必要です。');}const v=await r.json();if(!r.ok)throw Error(v.error||'接続を確認できませんでした。');return v;}
function paint(v){last=v;
const cli=v.cliSelection, selection=el('cli-selection');
selection.hidden=!cli;
if(cli){
  const reason={executable:'候補が見つかりません',version:'候補の版を確認できません', 'version-policy':'候補が更新条件を満たしません',initialize:'候補の初期接続を確認できません'};
  selection.textContent='接続用 Codex CLI '+cli.version+(cli.decision==='managed'?'（検証済みの管理版）':cli.decision==='upgrade'?'（更新候補を選択）':'（基準版を選択。'+reason[cli.decision]+'）');
}
el('message').textContent=v.message||'保存済みアカウントで接続するか、ChatGPTでログインしてください。';el('account').textContent=v.account==='chatgpt'?'ChatGPTでログイン済み'+(v.plan?'（'+v.plan+'）':''):v.account==='other'?'別の認証方式が選択されています':'未接続';const chosen=el('model').value,keep=v.models.some(m=>m.model===chosen);el('model').replaceChildren();for(const m of v.models||[]){const o=document.createElement('option');o.value=m.model;o.textContent=m.name;if(keep?m.model===chosen:m.isDefault)o.selected=true;el('model').append(o);}el('model').disabled=busy||v.phase!=='ready'||!v.models.length;const login=!!v.login;el('authorize').hidden=!login;el('login-note').hidden=!login;el('cancel').hidden=!login;if(login)el('authorize').href=v.login.url;else el('authorize').removeAttribute('href');const ended=['closed','running','checking','testing'].includes(v.phase);el('check').disabled=busy||login||ended;el('login').disabled=busy||login||v.account==='chatgpt'||ended;el('cancel').disabled=busy;const controls=reconnectControls(v,busy,projectSetupAvailable);el('restore-account').disabled=controls.restoreDisabled;el('select-account').disabled=controls.selectDisabled;if(el('continue-setup'))el('continue-setup').hidden=!controls.continueVisible;el('selected-account').textContent=v.selectedAccount?.ready?'本人確認済みの選択元を接続しました。Taskの依頼と実行の承認は、作業の画面で確認してください。':'まだ選択していません。';el('smoke').disabled=busy||v.phase!=='ready'||v.account!=='chatgpt'||!v.models.length||v.smoke?.outcome==='unknown'||ended;el('result').textContent=v.smoke?(v.smoke.outcome==='passed'?'応答を確認しました':v.smoke.outcome==='failed'?'応答テストが完了しませんでした':'結果を確認できません。自動再送していません。')+' · '+v.smoke.model+' · '+(v.smoke.durationMs/1000).toFixed(1)+'秒':'この接続ではまだテストしていません。';}
async function act(name,body={}){if(busy)return;busy=true;if(last)paint(last);try{const v=await api(name,body);if(name==='login')awaitingLogin=!!v.login;if(name==='cancel')awaitingLogin=false;paint(v);}catch(e){if(last)last={...last,message:e.message};else el('message').textContent=e.message;}finally{busy=false;if(last)paint(last);}}
el('check').onclick=()=>act('check');el('login').onclick=()=>act('login');el('cancel').onclick=()=>act('cancel');el('smoke').onclick=()=>act('smoke',{model:el('model').value});el('select-account').onclick=()=>act('select');
el('restore-account').onclick=()=>act('select');
async function poll(){if(!busy)try{const v=await api('status');paint(v);if(awaitingLogin&&!v.login&&v.phase==='disconnected'){awaitingLogin=false;await act('check');}}catch(e){el('message').textContent=e.message;}}
poll();setInterval(poll,2000);
</script></main></body></html>`;
}

export function codexDevelopmentProgressPageHtml(): string {
  const progress = codexReplacementProgress();
  const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
  const groups = ["基本動作・速度・復旧", "サブスク接続・実作業", "自由なモデル・担当・工程", "日常の入力・会話・文脈", "tools・並列・実行権限", "Windows・画面・運用", "継続利用・最終受入"];
  return negiPageStart("Codex代替の開発進捗", "task") + `<div class="md-page-heading"><div><div class="md-eyebrow">DEVELOPMENT PROGRESS</div><h1>Codex代替の開発進捗</h1><p>${progress.assessedOn}時点</p></div><a class="md-button md-primary" href="/codex-connection">Codexのサブスク接続へ</a></div>
<section class="md-surface"><h2>常用に向けた検証 ${progress.verified} / ${progress.total}項目（${progress.percent}%）</h2><progress style="width:100%" aria-label="確認済みチェック項目率" value="${progress.verified}" max="${progress.total}"></progress><p>残り${progress.total - progress.verified}項目。${progress.method}</p><p><strong>${progress.dailyUseAccepted ? "常用の受入条件を満たしています。" : "常用の受入は未完了です。"}</strong> 各項目の確認済みの工程を下に表示します。</p></section>
<section class="md-section md-surface"><h2>現在試せる範囲</h2><p>実アカウントで接続し、実プロジェクトの検証用コピーで小さな変更1件を通常画面から依頼して、編集、検証、差分確認、反映、取り消しまで確認済みです。</p><p><a href="/task-plans/v3">Task3を開く</a>と、固定検証後の詳細画面から「試用記録を保存」を選べます。記録には検証、受入操作、反映と取り消しの履歴が入ります。実作業かどうかと、利用者の常用受入は別に確認します。</p><p>常用に向けて、実行前の待ち時間、停止や再起動からの復旧、複数プロジェクトでの継続利用を確認します。</p></section>` + groups.map((name, index) => {
    const checks = progress.checkpoints.filter(c => c.id.startsWith(`R${index + 1}-`));
    return `<section class="md-section md-surface"><h2>R${index + 1} ${name} · ${checks.filter(c => c.verified).length}/4</h2><ul>` + checks.map(c => `<li><strong>${c.verified ? "確認済み" : "残作業"}</strong> ${escape(c.id)} ${escape(c.title)}${c.evidence ? `<p class="muted">${c.verified ? "証跡" : "確認できた部分"}: ${escape(c.evidence)}</p>` : ""}</li>`).join("") + "</ul></section>";
  }).join("") + '<p><a href="/setup">プロジェクト設定へ</a></p></main></body></html>';
}
