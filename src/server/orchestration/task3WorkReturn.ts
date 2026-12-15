import { createHash } from "node:crypto";
import { task3PlanningProjectId, task3PlanningRequestId } from "../../shared/task3Planning.ts";

export const task3WorkReturnStyles = `
.t3-work-return{margin:14px 0;padding:12px 0;border-block:1px solid var(--line,var(--md-outline-variant,GrayText));font-size:.9rem;overflow-wrap:anywhere}
.t3-work-return[hidden]{display:none}.t3-work-return h2,.t3-work-return p{margin:0 0 6px}
.t3-work-return h2{font-size:1rem}.t3-work-return nav{display:flex;flex-wrap:wrap;gap:0 16px}
.t3-work-return a,.t3-work-return summary{display:inline-flex;align-items:center;min-height:44px;color:inherit}
.t3-work-return summary{display:list-item;cursor:pointer;padding:10px 0;box-sizing:border-box}
.t3-work-return a[hidden],.t3-work-return button[hidden]{display:none}
.t3-work-return pre{margin:8px 0;padding:12px;background:var(--soft,var(--md-surface-low,Canvas));font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}
`;

// One same-origin browser pointer. Only record identities and evidence hashes are persisted.
const workTaskPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const task3WorkReturnStorage = String.raw`
  const workReturnKey="negi-task3-last-work-v1";
  const workProjectPattern=${task3PlanningProjectId};
  const workRequestPattern=${task3PlanningRequestId};
  const workTaskPattern=${workTaskPattern};
  const workDigestPattern=/^[0-9a-f]{64}$/;
  const validWorkDigest=value=>typeof value==="string"&&workDigestPattern.test(value);
  function validWorkPin(pin){
    return pin&&typeof pin.projectId==="string"&&workProjectPattern.test(pin.projectId)&&
      typeof pin.requestId==="string"&&workRequestPattern.test(pin.requestId)&&
      typeof pin.taskId==="string"&&workTaskPattern.test(pin.taskId)&&
      (pin.configSha256===null||validWorkDigest(pin.configSha256))&&
      (pin.reviewSha256===null||validWorkDigest(pin.reviewSha256));
  }
  function readWorkPin(){
    try{
      const raw=localStorage.getItem(workReturnKey);
      if(!raw||raw.length>600)return null;
      const pin=JSON.parse(raw);
      return validWorkPin(pin)?pin:null;
    }catch{return null;}
  }
  function saveWorkPin(pin){
    try{localStorage.setItem(workReturnKey,JSON.stringify(pin));return true;}
    catch{return false;}
  }
  function workConversationPath(pin){
    return "/task-plans/v3?"+new URLSearchParams({project:pin.projectId,request:pin.requestId})+"#project-conversation";
  }
`;

// The overview CSP permits precisely this script. There is no network call or HTML interpolation in it.
const overviewScript = String.raw`(() => {
${task3WorkReturnStorage}
  const panel=document.getElementById("t3-work-return");
  if(!panel)return;
  const saved=panel.querySelector("[data-resume-saved]");
  const remembered=panel.querySelector("[data-resume-local]");
  function show(){
    const pin=readWorkPin();
    const project=pin&&document.getElementById("t3-resume-projects").options;
    const match=project&&Array.from(project).find(option=>option.value===pin.projectId);
    const hasRememberedWork=!!match&&(!panel.dataset.project||panel.dataset.project===pin.projectId);
    panel.hidden=!hasRememberedWork&&!saved;
    remembered.hidden=!hasRememberedWork;
    if(saved)saved.hidden=hasRememberedWork;
    if(!hasRememberedWork)return;
    remembered.querySelector("[data-resume-title]").textContent=match.textContent;
    remembered.querySelector("[data-resume-task]").href="/task-plans/v3?id="+pin.taskId+"#t3-handoff";
    remembered.querySelector("[data-resume-conversation]").href=workConversationPath(pin);
    const latest=panel.dataset.request&&panel.dataset.request!==pin.requestId||panel.dataset.task&&panel.dataset.task!==pin.taskId;
    remembered.querySelector("[data-resume-newer]").hidden=!latest;
  }
  window.addEventListener("pageshow",show);
  window.addEventListener("storage",event=>{if(event.key===workReturnKey||event.key===null)show();});
  show();
})();`;
export const task3WorkReturnCspHash = `'sha256-${createHash("sha256").update(overviewScript).digest("base64")}'`;

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
type SavedWork = { projectId: string; requestId: string; taskId: string; title: string };
export function task3WorkReturnPanel(projects: readonly { id: string; title: string }[],
  current?: { projectId: string; requestId?: string; taskId?: string }, fallback?: SavedWork) {
  if (!projects.length) return "";
  const saved = fallback && task3PlanningProjectId.test(fallback.projectId) && task3PlanningRequestId.test(fallback.requestId) &&
    workTaskPattern.test(fallback.taskId) && projects.some(project => project.id === fallback.projectId);
  const links = (taskHref?: string, conversationHref?: string) => `<nav aria-label="前回の作業"><a data-resume-task${taskHref ? ` href="${escape(taskHref)}"` : ""}>Taskと引継ぎを開く</a><a data-resume-conversation${conversationHref ? ` href="${escape(conversationHref)}"` : ""}>前回の依頼と会話</a></nav>`;
  const options = projects.map(p => `<option value="${escape(p.id)}">${escape(p.title)}</option>`).join("");
  return `<select id="t3-resume-projects" hidden aria-hidden="true">${options}</select>
<section class="t3-work-return" id="t3-work-return" data-project="${escape(current?.projectId ?? "")}" data-request="${escape(current?.requestId ?? "")}" data-task="${escape(current?.taskId ?? "")}"${saved ? "" : " hidden"} aria-labelledby="t3-resume-title">
  <h2 id="t3-resume-title">前回の作業</h2>
  ${saved ? `<div data-resume-saved><p>最近保存された作業</p><p>${escape(fallback.title)}</p>${links(`/task-plans/v3?id=${fallback.taskId}#t3-handoff`, `/task-plans/v3?${new URLSearchParams({ project: fallback.projectId, request: fallback.requestId })}#project-conversation`)}</div>` : ""}
  <div data-resume-local hidden><p data-resume-title></p><p data-resume-newer hidden>このプロジェクトの直近の作業とは別です。</p>${links()}</div>
</section><script>${overviewScript}</script>`;
}
