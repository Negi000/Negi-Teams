import { task3BridgeImagePath, task3PlanningRequestId, task3PlanningReusePath, task3PlanningReusePhase,
  type task3OverviewQuery } from "../../shared/task3Planning.ts";
import type { Task3ExecutionHost } from "./task3ExecutionHost.ts";
import type { Task3PlanningService } from "./task3PlanningService.ts";
import { task3ProjectSpacePageHtml, type Task3ProjectSnapshot } from "./task3ProjectSpace.ts";
import { task3WorkReturnPanel, task3WorkReturnStyles } from "./task3WorkReturn.ts";

const home = "/task-plans/v3";
const projectPath = (id: string, requestId?: string) => `${home}?project=${encodeURIComponent(id)}` +
  (requestId ? `&amp;request=${encodeURIComponent(requestId)}` : "");
const detailPath = (id: string) => `${home}?id=${encodeURIComponent(id)}`;
const taskId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const planningLabels = { received: "受付済み", starting: "計画担当を起動中", running: "計画を作成中", completed: "計画完了",
  failed: "失敗", interrupted: "中断", "not-sent": "送信前に終了", "needs-reconciliation": "受付を照合中" };
const operationLabels = { running: "実行中", stopping: "停止処理中", reconciling: "実行結果を照合中",
  verifying: "固定検証中", applying: "反映中", restoring: "復元中" };

type Overview = Awaited<ReturnType<Task3PlanningService["overview"]>>;
export type Task3NavigationShortcut = { requestId: string; id: string; title: string; lastCheck?: { label: string; at: string } };
type ProjectRecord = NonNullable<Awaited<ReturnType<import("./task3Authoring.ts").Task3Authoring["projectRecord"]>>>;

// Both renderers own a complete HTML document. Stream its normal head first so
// the initial navigation and the verified page use the same theme and viewport.
const bodyTag = "<body>";
export function task3OverviewBody(page: string) {
  const index = page.indexOf(bodyTag);
  if (index < 0) throw Error("Task overview requires an HTML body");
  return page.slice(index + bodyTag.length);
}

export function task3OverviewFirstPaint(index: Overview, projectId: string | undefined, fileBridge: boolean,
  shortcuts: ReadonlyMap<string, Task3NavigationShortcut>) {
  const project = index.projects.find(row => row.id === projectId);
  if (projectId && !project) return null;
  const template = project ? task3ProjectSpacePageHtml({ project, snapshot: null, fileBridge }) :
    mobileHome(index, null, fileBridge, true);
  const recent = project ? index.recent.find(row => row.projectId === project.id) : index.recent[0];
  const prior = recent && shortcuts.get(recent.projectId);
  const task = prior && prior.requestId === recent?.requestId ? prior : undefined;
  const destination = (href: string, text: string) => `<a href="${href}">${escape(text)}</a>`;
  const links = [
    ...(task ? [destination(detailPath(task.id), "Taskを開く"), destination(detailPath(task.id) + "#t3-activity", "ログを見る")] : []),
    ...(project ? [destination(home, "ホームへ")] : index.projects.map(row => destination(projectPath(row.id), row.title))),
    ...(recent ? [destination(projectPath(recent.projectId, recent.requestId) + "#project-conversation", "依頼と回答")] : []),
    ...(fileBridge && project && task?.lastCheck ? [destination("/dots-reviews?task=" + encodeURIComponent(task.id), "レビュー記録")] : []),
    ...(fileBridge ? [destination("/file-bridge", "Muse回答")] : []),
  ];
  const style = `<style>.quick-nav,.quick-record{max-width:48rem;margin:auto;padding:24px 18px;font:1rem/1.6 system-ui,sans-serif;overflow-wrap:anywhere}.quick-record{padding-top:0}.quick-nav h1{font-size:1.55rem}.quick-record h2{font-size:1.1rem}.quick-nav p[role=status]{border-top:1px solid var(--line);padding-top:16px;margin-bottom:0;color:var(--muted);font-size:14px}.quick-record strong{white-space:nowrap}.quick-record time{display:block;font-size:13px;color:var(--muted)}.quick-record>a{font-weight:600;color:var(--accent)}.quick-nav nav,.quick-record nav{display:flex;flex-wrap:wrap;gap:6px 16px}.quick-nav a,.quick-record a{display:inline-flex;align-items:center;min-height:44px}.quick-nav:has(~main),.quick-record:has(~main){display:none}</style>`;
  return template.slice(0, template.indexOf("</head>")) + style + "</head><body>" +
    `<section class="quick-nav" aria-label="すぐ開ける画面"><h1>${escape(project?.title ?? "ホーム")}</h1>` +
    (task ? `<p>${escape(task.title)}</p>` : "") +
    (task?.lastCheck ? `<p>前回の確認（${receiptTime(task.lastCheck.at)}） · ${escape(task.lastCheck.label)}</p>` : "") +
    `<nav>${links.join("")}</nav><p role="status">Taskの記録を確認中…${project ? "　照合が終わると、現在の状態を表示します。" : ""}</p></section>`;
}
export function task3RecordedResultHtml(record: ProjectRecord, alreadyLinked: boolean) {
  const links = alreadyLinked ? "" : `<h2>${escape(record.title)}</h2><nav><a href="${detailPath(record.id)}">Taskを開く</a><a href="${detailPath(record.id)}#t3-activity">ログを見る</a></nav>`;
  const v = record.verification;
  if (!links && !v) return "";
  return `<section class="quick-record" aria-label="保存済みのTask記録">${links}` +
    (v ? `<p>保存済みの固定検証 <strong>${v.passed} / ${v.total} 合格</strong> · ${receiptTime(v.at)}</p><a href="${detailPath(record.id)}#t3-review">検証結果と差分を開く</a>` : "") +
    "</section>";
}
const receiptTime = (at: string) => `<time datetime="${escape(at)}">${escape(at.replace("T", " ").slice(0, 16))} UTC</time>`;
function recentReceipts(recent: Overview["recent"]) {
  if (!recent.length) return "";
  return `<section><h2>最近の計画受付</h2><p>プロジェクトごとに最新の受付を表示します。</p><ol class="recent">${recent.map(entry =>
    `<li><a href="${projectPath(entry.projectId, entry.requestId)}">${escape(entry.title)}</a>${receiptTime(entry.at)}</li>`).join("")}</ol></section>`;
}
function planningHistory(project: NonNullable<Overview["selected"]>) {
  if (!project.history.length) return "";
  const link = (id: string) => projectPath(project.projectId, id);
  return `<section><h2>計画の受付履歴</h2><ol>${project.history.map(({ requestId, at }) =>
    `<li><a href="${link(requestId)}"${requestId === project.receipt?.requestId ? ' aria-current="page"' : ""}>${receiptTime(at)} · ${escape(requestId.slice(0, 8))}</a></li>`).join("")}</ol>
<nav aria-label="計画の受付履歴のページ">${project.newer ? `<a href="${link(project.newer)}">新しい受付へ</a>` : ""}${project.older ? `<a href="${link(project.older)}">古い受付へ</a>` : ""}</nav></section>`;
}
function planningConversation(conversation: NonNullable<Overview["selected"]>["conversation"], fileBridge: boolean) {
  if (!conversation) return "";
  const image = conversation.image;
  return `<details class="receipt-conversation" id="project-conversation" open><summary>元の依頼と計画担当の回答</summary>
<h3>依頼</h3><pre>${escape(conversation.request)}</pre>
${image ? `<div class="receipt-image"><h3>受付に記録した参照PNG</h3><p>${escape(image.path)} · ${image.bytes} B<br><code>SHA-256 ${escape(image.sha256)}</code></p>
${fileBridge ? `<a href="${escape(task3BridgeImagePath(image))}" target="_blank" rel="noopener noreferrer">参照PNGを別タブで開く</a>` :
    "<p>参照PNGを開くには、自宅PCでFile Bridgeを利用できる状態にしてください。</p>"}</div>` : ""}
<h3>計画担当の回答</h3>
${conversation.response === null ? "<p>この受付に表示できる回答はありません。</p>" : `<pre>${escape(conversation.response)}</pre>`}</details>`;
}

function mobileHome(overview:Overview|undefined,operation:ReturnType<Task3ExecutionHost["currentOperation"]>,fileBridge:boolean,readOnly:boolean){
  const tasks=(overview?.tasks??[]).filter(task=>taskId.test(task.id));
  const latest=operation&&taskId.test(operation.id)?operation.id:tasks[0]?.id;
  const taskLink=latest?detailPath(latest):null;
  const previous=overview?.recent[0];
  // Mobile shortcuts and recent receipts come from the same verified overview.
  const savedTask=tasks[0];
  const savedReceipt=savedTask&&overview?.recent.find(receipt=>receipt.projectId===savedTask.projectId&&receipt.at===savedTask.at);
  const fallback=savedReceipt?{projectId:savedTask.projectId,taskId:savedTask.id,requestId:savedReceipt.requestId,title:savedTask.title}:undefined;
  const createTask=!readOnly&&previous&&task3PlanningRequestId.test(previous.requestId)?
    task3PlanningReusePath({projectId:previous.projectId,requestId:previous.requestId}):undefined;
  const action=(label:string,description:string,href:string|null)=>href?
    `<a href="${href}"><span><strong>${label}</strong><small>${description}</small></span><span aria-hidden="true">→</span></a>`:
    `<span class="unavailable" aria-disabled="true"><strong>${label}</strong><small>${description}</small></span>`;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ホーム · Negi-Teams</title><style>
  :root{color-scheme:light dark;font:16px/1.6 system-ui,sans-serif;--bg:#f7f9f8;--surface:#fff;--text:#142620;--muted:#52665c;--line:#cedbd4;--accent:#086a48}
  @media(prefers-color-scheme:dark){:root{--bg:#101914;--surface:#19271f;--text:#edf5ef;--muted:#afc5b7;--line:#364b3e;--accent:#9be1b8}}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text)}main{max-width:44rem;margin:auto;padding:24px 18px 40px}header{display:flex;justify-content:space-between;align-items:start;gap:12px}h1{font-size:1.8rem;line-height:1.3;margin:4px 0 20px}h2{font-size:1.15rem;margin:28px 0 10px}p{margin:8px 0;color:var(--muted)}a{color:var(--accent);text-underline-offset:3px}a:focus-visible,summary:focus-visible{outline:3px solid var(--accent);outline-offset:4px}.mode{font-size:.8rem;padding:4px 10px;border:1px solid var(--line);border-radius:24px;white-space:nowrap}.brand{font-size:.875rem;color:var(--muted)}
  .shortcuts{display:grid;gap:10px}.shortcuts>a,.unavailable{display:flex;align-items:center;justify-content:space-between;min-height:80px;padding:14px 18px;border:1px solid var(--line);border-radius:14px;background:var(--surface);text-decoration:none;gap:16px}.shortcuts strong{display:block;font-size:1.18rem}.shortcuts small{display:block;font-size:.875rem;color:var(--muted);margin-top:2px}.shortcuts>a:active{background:var(--line)}.unavailable{opacity:.7;display:block}.task-list{padding:0;margin:0;list-style:none}.task-list>li{padding:16px 0;border-bottom:1px solid var(--line)}.task-title{font-size:1rem;font-weight:600;overflow-wrap:anywhere}.task-meta{font-size:.8rem;color:var(--muted);margin:4px 0}.task-actions{display:flex;gap:12px}.task-actions a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:80px;padding:6px 14px;border:1px solid var(--line);border-radius:9px;text-decoration:none}details{margin-top:24px}summary{padding:12px 0;cursor:pointer}.secondary a{display:inline-flex;align-items:center;min-height:44px;margin-right:12px}time{font-variant-numeric:tabular-nums}
  ${task3WorkReturnStyles}</style></head><body><main data-mobile-home><header><div><div class="brand">Negi-Teams</div><h1>ホーム</h1></div>${readOnly?'<span class="mode">閲覧のみ</span>':""}</header>
  ${task3WorkReturnPanel(overview?.projects ?? [],undefined,fallback)}
  ${createTask?`<nav class="task-actions" aria-label="Taskの作成" style="margin-bottom:14px"><a href="${escape(createTask)}">Taskを作成</a></nav>`:""}
  <nav class="shortcuts" aria-label="主な画面">${action("Task",latest?"最近のTaskを開く":overview?"表示できるTaskはありません":"Taskを確認できません",taskLink)}${action("ログ",latest?"工程の記録を読む":"Taskがあると表示できます",taskLink?taskLink+"#t3-activity":null)}${fileBridge?action("Muse回答","保存した回答を読む","/file-bridge"):""}</nav>
  <p>${operation?`自宅PC：${operationLabels[operation.phase]}`:operation===null?"実行中のTaskはありません。":"自宅PCの実行状況を確認できません。"}</p>
  ${overview?.projects.length?`<section><h2>プロジェクト</h2><ul class="task-list">${overview.projects.map(project=>`<li><a class="task-title" style="display:flex;min-height:48px;align-items:center" href="${projectPath(project.id)}">${escape(project.title)} →</a></li>`).join("")}</ul></section>`:""}
  <h2>最近のTask</h2>${tasks.length?`<ul class="task-list">${tasks.map(task=>`<li><div class="task-title">${escape(task.title)}</div><div class="task-meta">${escape(task.projectTitle)} · ${receiptTime(task.at)}</div><div class="task-actions"><a href="${detailPath(task.id)}">Taskを開く</a><a href="${detailPath(task.id)}#t3-activity">ログを見る</a></div></li>`).join("")}</ul>`:`<p>${overview?"保存されたTaskはまだありません。":"Taskを読み込めませんでした。状態を更新してください。"}</p>`}
  <nav class="secondary" aria-label="補助操作"><a href="${home}">状態を更新</a></nav>
  ${overview?.recent.length?`<details><summary>計画の履歴</summary>${recentReceipts(overview.recent)}</details>`:""}
  </main></body></html>`;
}

export function task3OverviewPageHtml(selection: Exclude<ReturnType<typeof task3OverviewQuery>, undefined>, overview: Overview | undefined,
  operation: ReturnType<Task3ExecutionHost["currentOperation"]>, fileBridge: boolean, desktopNavigation = true, readOnly=false,
  projectSnapshot: Task3ProjectSnapshot | null = null) {
  if(!desktopNavigation&&!selection)return mobileHome(overview,operation,fileBridge,readOnly);
  const current = overview?.selected, selected = overview?.projects.find(project => project.id === selection?.projectId);
  if (selection && !selection.requestId && selected) {
    const matching = current?.projectId === selected.id ? current : null;
    const receipt = matching?.receipt;
    return task3ProjectSpacePageHtml({ project: selected,
      task: receipt?.drafts.find(draft => taskId.test(draft.id)), requestId: receipt?.requestId,
      snapshot: projectSnapshot, fileBridge, readOnly, desktopNavigation,
      planning: receipt ? { phase: receipt.phase, label: planningLabels[receipt.phase] } : undefined,
      history: matching?.history });
  }
  const original = current?.receipt;
  const reuse = original && current?.conversation?.request && selection?.projectId === current.projectId &&
    selection.requestId === original.requestId && task3PlanningRequestId.test(original.requestId) && task3PlanningReusePhase(original.phase) ?
    task3PlanningReusePath({ projectId: current.projectId, requestId: original.requestId }) : undefined;
  const drafts = current?.receipt?.drafts.filter(draft => taskId.test(draft.id)) ?? [];
  const active = operation && taskId.test(operation.id) ? operation : null;
  const refresh = selection ? projectPath(selection.projectId, selection.requestId) : home;
  const newRequest = desktopNavigation ? "/planning" : reuse;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Negi-Teams | 計画と実行</title><style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{margin:auto;max-width:42rem;padding:1rem 1rem 3rem;line-height:1.6}
h1,h2{line-height:1.3}section{border:1px solid gray;border-radius:1rem;padding:1rem;margin:1rem 0}p,li{overflow-wrap:anywhere}
nav{display:flex;flex-wrap:wrap;gap:.5rem 1rem}a{display:inline-flex;align-items:center;min-height:44px}ul,ol{padding-inline-start:1.4rem}
.recent time{display:block;font-size:.875em}
.new-request{padding:0 .9rem;border:1px solid CanvasText;border-radius:.6rem;background:CanvasText;color:Canvas;text-decoration:none;font-weight:600}
.receipt-conversation{margin-top:1rem}.receipt-conversation summary{padding:.55rem 0;cursor:pointer}.receipt-conversation pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;border-inline-start:2px solid GrayText;padding-inline-start:.75rem}
${task3WorkReturnStyles}</style></head><body><main><h1>計画と実行</h1>
${!selection ? task3WorkReturnPanel(overview?.projects ?? []) : selected ? `<p><a href="${projectPath(selected.id)}">← ${escape(selected.title)}</a></p>` : ""}
<nav aria-label="Task3の画面">${desktopNavigation?'<a class="new-request" href="/planning/development">正式な開発依頼と進捗</a>':""}${newRequest ? `<a class="new-request" href="${escape(newRequest)}">新しい依頼</a>` : '<a class="new-request" href="#projects">依頼するプロジェクトを選ぶ</a>'}<a href="${refresh}">状態を更新</a>${selection ? `<a href="${home}">全プロジェクトへ</a>` : ""}${fileBridge ? '<a href="/file-bridge">File Bridgeの資料</a>' : ""}</nav>
${desktopNavigation ? '<nav aria-label="自宅PCの設定"><a href="/codex-connection">Codex接続</a><a href="/setup">プロジェクト設定</a><a href="/storage">保存状態</a><a href="/index.html">チーム・使用状況</a></nav>' : ""}
<section><h2>いま自宅PCで行っている操作</h2>${active ? `<p>${operationLabels[active.phase]}</p><a href="${detailPath(active.id)}">実行中のTask3を開く</a>` :
    operation === null ? "<p>このCoreが処理中の実行や結果操作はありません。</p>" : '<p role="status">自宅PCの実行状況を確認できません。</p>'}</section>
${!selection && overview ? recentReceipts(overview.recent) : ""}
${selection ? `<section><h2>${selected ? escape(selected.title) + "の" : ""}${selection.requestId ? "選んだ受付の計画" : "直近の計画"}</h2>${!overview ? '<p role="status">計画の受付を確認できません。</p>' :
    !selected ? '<p role="status">登録済みのプロジェクトが見つかりません。</p>' : !current ? '<p role="status">このプロジェクトに指定の受付はありません。</p>' :
      !current.receipt ? "<p>計画の受付はありません。</p>" : `<p>${planningLabels[current.receipt.phase]}</p>${drafts.length ? `<ul>${drafts.map(draft =>
        `<li><a href="${detailPath(draft.id)}">${escape(draft.title)}の計画案を開く</a></li>`).join("")}</ul>` : "<p>確認できる計画案はまだありません。</p>"}`}
      ${planningConversation(current?.conversation, fileBridge)}${reuse ? `<p><a href="${escape(reuse)}">この受付を参照して新しい計画を依頼</a></p>` : ""}</section>` : ""}
${selected?.applicationStorage === "different-volume" ? "<section><h2>反映時のファイルの退避先</h2><p>リポジトリとTask3の状態が別のドライブです。追加・削除で退避するファイルの実体はGitの管理フォルダに保存します。</p></section>" : ""}
${current ? planningHistory(current) : ""}
<section id="projects"><h2>登録済みのプロジェクト</h2>${!overview ? '<p role="status">プロジェクトの保存状態を確認できません。</p>' :
    overview.projects.length ? `<ul>${overview.projects.map(project => `<li><a href="${projectPath(project.id)}"${project.id === selection?.projectId ? ' aria-current="page"' : ""}>${escape(project.title)}</a>${project.hasRequest ? "" : " · 受付なし"}${project.applicationStorage === "different-volume" ? " · 退避はリポジトリ側" : ""}</li>`).join("")}</ul>` : "<p>表示できるプロジェクトはありません。</p>"}</section>
</main></body></html>`;
}
