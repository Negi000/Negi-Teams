export function projectSetupModelPickerHtml() {
  return String.raw`<div class="md-section"><button id="initial-model-check" class="md-tonal" type="button">Codexのモデル一覧を確認</button><p id="initial-model-status" class="muted" role="status" aria-live="polite">接続済みのChatGPTアカウントからモデル候補を取得します。推論や設定保存は行いません。</p><datalist id="initial-codex-models"></datalist><a href="/codex-connection">Codexの接続を確認する</a></div>`;
}

/** Uses only the existing cookie-authenticated check endpoint. Model IDs,
 * effort and executable remain ordinary draft inputs, never launch authority. */
export function projectSetupModelPickerScript() {
  return String.raw`
const initialModelEfforts=['low','medium','high','xhigh','max','ultra'];
let initialCodexModels=new Map();
function initialModelMessage(text){$('initial-model-status').textContent=text}
function initialEffortOptions(role){
  const select=$(role+'-effort'),before=select.value,model=initialCodexModels.get($(role+'-model').value);
  select.replaceChildren();const prompt=document.createElement('option');prompt.value='';prompt.textContent='選択してください';select.append(prompt);
  for(const value of model?model.efforts:initialModelEfforts){const option=document.createElement('option');option.value=value;option.textContent=value;select.append(option)}
  select.value=Array.from(select.options).some(option=>option.value===before)?before:'';
}
function resetInitialCodexModels(){
  initialCodexModels=new Map();$('initial-codex-models').replaceChildren();
  for(const role of ['astra','sol'])initialEffortOptions(role);
  initialModelMessage('接続済みのChatGPTアカウントからモデル候補を取得します。推論や設定保存は行いません。');
}
for(const role of ['astra','sol'])$(role+'-model').addEventListener('input',()=>initialEffortOptions(role));
$('initial-model-check').onclick=async()=>{
  if(busy)return;checking(true);invalidate();initialModelMessage('モデル一覧を確認しています。入力内容は保持しています。');
  try{
    const response=await fetch('/api/codex-connection/check',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});
    if(response.status===401){location.href='/login?returnTo=/setup';throw Error('ログインが必要です。')}
    const state=await response.json();if(!response.ok)throw Error('一覧を確認できませんでした。接続画面で状態を確認してください。');
    resetInitialCodexModels();
    if(state.phase!=='ready'||state.account!=='chatgpt'||!Array.isArray(state.models)){
      initialModelMessage('ChatGPTの接続を確認できません。Codexの接続画面で状態を確認してください。入力内容は保持しています。');return;
    }
    for(const model of state.models.slice(0,1000)){
      if(!model||typeof model.model!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(model.model)||initialCodexModels.has(model.model)||!Array.isArray(model.efforts))continue;
      const efforts=[...new Set(model.efforts.filter(value=>initialModelEfforts.includes(value)))];if(!efforts.length)continue;
      initialCodexModels.set(model.model,{efforts});
      const option=document.createElement('option');option.value=model.model;option.label=typeof model.name==='string'?model.name.slice(0,150):model.model;$('initial-codex-models').append(option);
    }
    if(!initialCodexModels.size){initialModelMessage('初回設定で使えるモデル一覧を確認できませんでした。接続画面で状態を確認してください。');return}
    let executableFilled=false;
    if(!$('executable').value&&typeof state.setupExecutable==='string'&&state.setupExecutable.length<=2048){$('executable').value=state.setupExecutable;executableFilled=true}
    for(const role of ['astra','sol'])initialEffortOptions(role);
    initialModelMessage(initialCodexModels.size+'件のモデル候補を確認しました。モデルID欄で候補を選ぶと、対応する推論強度を選べます。'+(executableFilled?'空欄の実行ファイルを接続先に合わせました。':''));
  }catch(error){resetInitialCodexModels();initialModelMessage(error.message||'モデル一覧を確認できませんでした。入力内容は保持しています。')}
  finally{checking(false)}
};
`;
}
