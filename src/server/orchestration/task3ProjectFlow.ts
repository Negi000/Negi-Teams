import { task3PlanningProjectId, task3PlanningRequestId } from "../../shared/task3Planning.ts";

const steps = [
  { key: "request", label: "依頼", anchor: "" },
  { key: "plan", label: "計画", anchor: "#t3-plan-panel" },
  { key: "approval", label: "承認", anchor: "#t3-actions" },
  { key: "run", label: "実行・ログ", anchor: "#t3-activity" },
  { key: "result", label: "成果", anchor: "#t3-review" },
] as const;
export type ProjectFlowStage = typeof steps[number]["key"];
type Context = { projectId: string; requestId?: string; taskId?: string; stage: ProjectFlowStage; title?: string; runAvailable?: boolean; resultAvailable?: boolean; showReturn?: boolean };
const esc = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const task3ProjectFlowStyles = `
.project-flow{margin:20px 0 24px;min-width:0;color:var(--ink,var(--md-on-surface));font:14px/1.5 system-ui,sans-serif}
.project-flow[hidden]{display:none}.project-flow p{margin:0 0 10px;overflow-wrap:anywhere}
.project-flow .project-return{display:inline-flex;align-items:center;min-height:44px;color:inherit;text-underline-offset:4px}
.project-flow nav{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));border-bottom:1px solid var(--line,var(--md-outline-variant));gap:4px}
.project-flow nav>a,.project-flow nav>span{display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:8px 2px;min-height:60px;min-width:0;color:inherit;text-decoration:none;border-bottom:3px solid transparent;font-size:12px}
.project-flow nav small{font-size:10px;opacity:.7;margin-bottom:3px}.project-flow nav [aria-current=step]{border-color:var(--accent,var(--md-primary));color:var(--accent,var(--md-primary));font-weight:750}
.project-flow nav [aria-disabled=true]{opacity:.5}.project-flow a:focus-visible{outline:3px solid var(--accent,var(--md-primary));outline-offset:2px}.project-flow nav a:hover{background:var(--soft,var(--md-surface-low))}
`;

/** Links only: moving between stages never grants approval or starts work. */
export function task3ProjectFlowHtml(context: Context) {
  if (!task3PlanningProjectId.test(context.projectId)) return "";
  const project = "/task-plans/v3?project=" + encodeURIComponent(context.projectId);
  const request = context.requestId && task3PlanningRequestId.test(context.requestId) ?
    "/planning?project=" + encodeURIComponent(context.projectId) + "&fromRequest=" + encodeURIComponent(context.requestId) : null;
  const task = context.taskId && uuid.test(context.taskId) ? "/task-plans/v3?id=" + encodeURIComponent(context.taskId) : null;
  const links = steps.map((step, index) => {
    const available = step.key === "request" ? request : task && (step.key !== "approval" || context.stage !== "request") && (step.key !== "run" || (context.runAvailable ?? ["run", "result"].includes(context.stage))) && (step.key !== "result" || (context.resultAvailable ?? context.stage === "result")) ?
      task + (step.key === "approval" && (context.stage === "run" || context.stage === "result") ? "#t3-policy-panel" : step.anchor) : null;
    const content = `<small aria-hidden="true">${index + 1}</small>${step.label}`;
    const current = context.stage === step.key ? ' aria-current="step"' : "";
    return available ? `<a data-flow-step="${step.key}" href="${esc(available)}"${current}>${content}</a>` :
      `<span data-flow-step="${step.key}" aria-disabled="true"${current} title="${step.key === "result" ? "成果の保存後に開けます" : step.key === "run" ? "実行の登録後に開けます" : "計画案の保存後に開けます"}">${content}</span>`;
  }).join("");
  return `<div class="project-flow">${context.showReturn === false ? "" : `<p><a class="project-return" href="${esc(project)}">← ${esc(context.title ?? "プロジェクトへ戻る")}</a></p>`}<nav aria-label="このプロジェクトの流れ">${links}</nav></div>`;
}

/** Same destinations for asynchronously loaded, verified planning/Task records. No network or write side effects. */
export const task3ProjectFlowScript = String.raw`
  function renderProjectFlow(root,context){
    if(!root)return;
    root.replaceChildren();root.className="project-flow";root.hidden=true;
    if(!context||!${task3PlanningProjectId}.test(context.projectId))return;
    const steps=${JSON.stringify(steps)},project="/task-plans/v3?project="+encodeURIComponent(context.projectId);
    const request=${task3PlanningRequestId}.test(context.requestId||"")?"/planning?"+new URLSearchParams({project:context.projectId,fromRequest:context.requestId}):null;
    const task=${uuid}.test(context.taskId||"")?"/task-plans/v3?id="+encodeURIComponent(context.taskId):null;
    const p=document.createElement("p"),back=document.createElement("a");back.className="project-return";back.href=project;back.textContent="← "+(context.title||"プロジェクトへ戻る");p.append(back);root.append(p);
    const nav=document.createElement("nav");nav.setAttribute("aria-label","このプロジェクトの流れ");
    for(const [index,step]of steps.entries()){
      const available=step.key==="request"?request:task&&(step.key!=="approval"||context.stage!=="request")&&(step.key!=="run"||(context.runAvailable??["run","result"].includes(context.stage)))&&(step.key!=="result"||(context.resultAvailable??context.stage==="result"))?
        task+(step.key==="approval"&&["run","result"].includes(context.stage)?"#t3-policy-panel":step.anchor):null;
      const link=document.createElement(available?"a":"span");link.dataset.flowStep=step.key;
      if(available)link.href=available;else{link.setAttribute("aria-disabled","true");link.title=step.key==="result"?"成果の保存後に開けます":step.key==="run"?"実行の登録後に開けます":"計画案の保存後に開けます";}
      if(step.key===context.stage)link.setAttribute("aria-current","step");
      const number=document.createElement("small");number.setAttribute("aria-hidden","true");number.textContent=String(index+1);
      const label=document.createElement("span");label.textContent=step.label;link.append(number,label);nav.append(link);
    }
    root.append(nav);root.hidden=false;
  }
`;
