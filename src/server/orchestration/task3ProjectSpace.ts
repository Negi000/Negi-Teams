import { task3PlanningRequestId, task3PlanningReusePhase, type Task3PlanningStatus } from "../../shared/task3Planning.ts";
import { task3ProjectFlowHtml, task3ProjectFlowStyles } from "./task3ProjectFlow.ts";
import { task3WorkReturnPanel, task3WorkReturnStyles } from "./task3WorkReturn.ts";
import type { Task3AuthoringView } from "./task3Authoring.ts";
import type { Task3ExecutionView } from "./task3ExecutionHost.ts";

export interface Task3ProjectSnapshot {
  contract: Task3AuthoringView;
  execution: Task3ExecutionView | null;
  observedAt: string;
}
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const taskId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const home = "/task-plans/v3";

/** A dated observation, not presence or permission to resume a worker. */
export function projectCompanionState(snapshot: Task3ProjectSnapshot | null, now = Date.now()) {
  const unknown = { key: "unknown", label: "状態不明", next: "状態を更新する", anchor: "" };
  if (!snapshot || !Number.isFinite(Date.parse(snapshot.observedAt)) ||
      now - Date.parse(snapshot.observedAt) > 120_000 || Date.parse(snapshot.observedAt) > now + 10_000) return unknown;
  const run = snapshot.execution;
  if (!run) return snapshot.contract.phase === "registered" || snapshot.contract.phase === "attention" ? unknown :
    { key: "idle", label: "実行前", next: "計画を確認する", anchor: "" };
  switch (run.phase) {
    case "review": return { key: "review", label: "確認待ち", next: "結果を確認する", anchor: "#t3-review" };
    case "verification-failed": return { key: "attention", label: "要確認", next: "検証結果を見る", anchor: "#t3-review" };
    case "attention": case "needs-reconciliation":
      return { key: "attention", label: "要照合", next: "記録を確認する", anchor: "" };
    case "stopping": return { key: "stopping", label: "停止処理中", next: "ログを見る", anchor: "#t3-activity" };
    case "reconciling": return { key: "reconciling", label: "照合中", next: "Taskを確認する", anchor: "" };
    case "applying": return { key: "applying", label: "反映中", next: "Taskを確認する", anchor: "" };
    case "restoring": return { key: "restoring", label: "復元中", next: "Taskを確認する", anchor: "" };
    case "failed": case "interrupted":
      return { key: "attention", label: "要確認", next: "結果を確認する", anchor: "#t3-activity" };
    case "running":
      return run.nativeProgress?.phase === "result-observed" ?
        { key: "saving", label: "結果を保存中", next: "ログを見る", anchor: "#t3-activity" } :
        run.nativeProgress?.phase === "turn-acknowledged" ?
          { key: "working", label: "作業中", next: "ログを見る", anchor: "#t3-activity" } :
          { key: "starting", label: "起動中", next: "ログを見る", anchor: "#t3-activity" };
    case "verifying": return { key: "verifying", label: "検証中", next: "検証を見る", anchor: "#t3-review" };
    case "awaiting-verification": return { key: "verification-wait", label: "検証待ち", next: "結果を確認する", anchor: "#t3-review" };
    case "accepted": return run.application?.application.status === "held" || run.application?.undo?.status === "held" ?
      { key: "attention", label: "反映状況を要確認", next: "記録を確認する", anchor: "#t3-review" } :
      run.application?.application.status === "applied" ?
      { key: "applied", label: "反映済み", next: "結果を確認する", anchor: "#t3-review" } :
      run.application?.application.status === "rolled_back" ?
        { key: "rolled-back", label: "反映を取消済み", next: "結果を確認する", anchor: "#t3-review" } :
        { key: "accepted", label: "受入済み", next: "結果を確認する", anchor: "#t3-review" };
    case "waiting-for-capacity": return { key: "waiting", label: "実行枠待ち", next: "Taskを確認する", anchor: "" };
    case "ready":
      return { key: "idle", label: "実行前", next: "Taskを確認する", anchor: "" };
    default: return unknown;
  }
}

function projectTime(at: string) {
  if (!Number.isFinite(Date.parse(at))) return "";
  const label = new Date(at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", hour12: false });
  return `<time datetime="${esc(at)}">${esc(label)} JST</time>`;
}

function resultMessage(state: string, run?: Task3ExecutionView | null) {
  if (state === "unknown") return "現在の実行状態を確認できません。状態を更新してください。";
  if (state === "review") return "成果はレビュー待ちです。受入と元のリポジトリへの反映はまだです。";
  if (state === "accepted") return "成果を受け入れました。元のリポジトリへの反映はまだです。";
  if (state === "applied") return "元のリポジトリへの反映が記録されています。";
  if (state === "rolled-back") return "元のリポジトリへの反映を取り消した記録があります。";
  if (state === "attention" && run?.phase === "accepted") return "成果は受入済みです。反映・取消の記録を照合してください。";
  if (run?.phase === "verification-failed") return "固定検証に合格していません。検証結果と変更内容を確認してください。";
  if (run?.phase === "needs-reconciliation" || run?.phase === "attention") return "結果は未確定です。再実行せず、元の記録を確認してください。";
  if (run?.phase === "failed" || run?.phase === "interrupted") return "実行が完了していません。工程ログを確認してください。";
  if (run?.phase === "awaiting-verification") return "実行が終わり、固定検証を待っています。";
  return "取得時点の記録を表示しています。";
}

export function task3ProjectSpacePageHtml(input: {
  project: { id: string; title: string; hasRequest?: boolean }; task?: { id: string; title: string };
  requestId?: string; snapshot: Task3ProjectSnapshot | null; fileBridge: boolean;
  planning?: { phase: Task3PlanningStatus["phase"]; label: string };
  history?: readonly { requestId: string; at: string }[];
  readOnly?: boolean; desktopNavigation?: boolean;
}) {
  const { project, fileBridge } = input;
  const task = input.task && taskId.test(input.task.id) ? input.task : undefined;
  // A foreign or changed Task never lends its title, state, model or evidence.
  const candidate = input.snapshot;
  const receipt = input.requestId && task3PlanningRequestId.test(input.requestId) ? input.requestId : undefined;
  const run = candidate?.execution;
  const snapshot = task && receipt && candidate?.contract.id === task.id && candidate.contract.planningReceipt?.projectId === project.id &&
    candidate.contract.planningReceipt.requestId === receipt &&
    (!run || run.id === task.id && candidate.contract.configSha256 === run.configSha256 &&
      (!run.review?.record || run.review.record.projectId === project.id) &&
      (!run.review?.phase || run.review.phase === run.phase)) ? candidate : null;
  const state = projectCompanionState(snapshot);
  const href = task ? home + "?id=" + encodeURIComponent(task.id) : "";
  const refresh = home + "?project=" + encodeURIComponent(project.id);
  const conversation = receipt ? refresh + "&amp;request=" + encodeURIComponent(receipt) + "#project-conversation" : null;
  const phase = input.planning?.phase;
  const empty = !task && !receipt && project.hasRequest === false;
  const canRequest = empty && input.desktopNavigation && !input.readOnly;
  const previous = (input.history ?? []).filter(row => row.requestId !== receipt && task3PlanningRequestId.test(row.requestId) &&
    Number.isFinite(Date.parse(row.at))).slice(0, 9);
  const showPlanning = !task && receipt ? input.planning : undefined;
  const planningNote = phase === "needs-reconciliation" ? "受付結果は未確定です。再送せず、元の依頼を確認してください。" :
    task3PlanningReusePhase(phase) ? "この受付に表示できるTaskはありません。依頼と回答を確認してください。" :
      "計画を受け付けました。新しい依頼を送らず、受付の状態を確認できます。";
  const status = empty ? "受付なし" : showPlanning?.label ?? state.label;
  const message = task ? resultMessage(state.key, snapshot?.execution) : showPlanning ? planningNote :
    canRequest ? "依頼画面でこのプロジェクトを選んでください。" : empty ? "このプロジェクトには保存された依頼がありません。" :
      "現在のTaskを照合できません。状態を更新してください。";
  const roleId = snapshot?.contract.workflow?.steps[0]?.roleId;
  const role = snapshot?.contract.roles.find(row => row.id === roleId);
  const implementationName = role && (role.provider !== "openai" || role.adapter !== "codex-app-server") ? "実装担当" : "Codex";
  const review = state.key !== "unknown" ? snapshot?.execution?.review : undefined;
  const checks = review?.checks;
  const passed = checks?.filter(check => check.passed).length ?? 0;
  const files = review?.files ?? [];
  const observed = snapshot && state.key !== "unknown" ? projectTime(snapshot.observedAt) : null;
  const readOnly = input.readOnly || snapshot?.execution?.readOnly;
  const stage = review || state.key === "applying" || state.key === "restoring" ? "result" :
    snapshot?.contract.phase === "registered" ? "run" :
    ["prepared", "approval-preview", "approved"].includes(snapshot?.contract.phase ?? "") ? "approval" : task ? "plan" : "request";
  const link = (label: string, url: string | null, primary = false) => url ?
    `<a class="${primary ? "primary" : ""}" href="${url}">${label}${primary ? '<span aria-hidden="true">→</span>' : ""}</a>` : `<span class="disabled">${label}</span>`;
  const buddy = (name: string, mark: string, label: string, caption: string, key = "disconnected") =>
    `<li data-companion="${esc(name)}" data-status="${key}"><span class="avatar ${key === "disconnected" ? "muted" : ""}" aria-hidden="true">${mark}</span><div><strong>${name}</strong><span class="buddy-state">${label}</span><small>${caption}</small></div></li>`;
  const profile = (name: string, description: string, action: string) =>
    `<div><dt>${esc(name)}</dt><dd><p>${description}</p>${action}</dd></div>`;
  const profiles = `<details class="companion-profiles"><summary>仲間のプロフィール</summary><dl>
    ${profile(implementationName, "承認済みの計画に沿って実装し、差分と固定検証をTaskに残します。",
      snapshot && href ? link("担当Taskを見る", href) : "")}
    ${profile("ゲコ太（Dots）", "方針を整理し、実装の差分や検証結果を独立してレビューします。",
      fileBridge && snapshot && task ? link("このTaskのレビュー記録", "/dots-reviews?task=" + encodeURIComponent(task.id)) : "")}
    ${profile("モカ（Muse）", "資料をもとに独立調査を行い、根拠と未解決点をまとめます。",
      fileBridge ? link("保存したMuse回答を見る", "/file-bridge") : "")}
  </dl></details>`;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(project.title)} · Negi-Teams</title><style>
:root{color-scheme:light dark;--bg:#f5f7f2;--surface:#fff;--ink:#18352c;--muted:#5f7067;--line:#d6dfd6;--accent:#176342;--soft:#e6f0e7;font:16px/1.6 system-ui,sans-serif}
@media(prefers-color-scheme:dark){:root{--bg:#101b16;--surface:#17271f;--ink:#e8f0e9;--muted:#a4b8aa;--line:#364b3e;--accent:#a1dcb5;--soft:#273d2e}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink)}a{color:inherit;text-underline-offset:4px}a:focus-visible,summary:focus-visible{outline:3px solid var(--accent);outline-offset:4px}a{transition:background .15s,transform .15s}a:active{transform:translateY(1px)}
.shell{max-width:1140px;margin:auto;padding:24px 36px 56px}.brandbar{display:flex;justify-content:space-between;align-items:center;padding-bottom:22px;border-bottom:1px solid var(--line);font-size:14px}.brand{font-weight:750;letter-spacing:.02em}.brandbar a{display:inline-flex;align-items:center;min-height:44px}.eyebrow{font-size:12px;letter-spacing:.12em;color:var(--muted);margin:25px 0 8px}.heading{display:flex;align-items:start;justify-content:space-between;gap:16px}.heading h1{font-size:clamp(23px,3vw,32px);line-height:1.4;margin:0;max-width:760px;overflow-wrap:anywhere}.readonly{font-size:12px;white-space:nowrap;color:var(--muted);padding-top:5px}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 254px;gap:46px;margin-top:30px}.work{min-width:0}.work .eyebrow{margin-top:0}.work h2{font-size:21px;line-height:1.55;margin:9px 0 16px;overflow-wrap:anywhere}.status{display:inline-flex;align-items:center;gap:8px;color:var(--accent);font-weight:650;font-size:14px}.dot{width:7px;height:7px;border-radius:50%;background:currentColor}.next{padding:20px 0 24px;border-bottom:1px solid var(--line)}.next p{font-size:13px;color:var(--muted);margin:8px 0 12px}.primary{display:inline-flex;align-items:center;justify-content:space-between;gap:26px;background:var(--accent);color:var(--surface);padding:12px 18px;min-height:48px;border-radius:9px;font-weight:700;text-decoration:none}.primary:hover{filter:brightness(.93)}.links{display:flex;flex-wrap:wrap;gap:8px 22px;padding:15px 0}.links a{display:inline-flex;align-items:center;gap:12px;min-height:44px;font-size:14px}.disabled{color:var(--muted)}.facts{padding:20px 0}.facts h3,aside h2{font-size:14px;margin:0 0 12px}.checks{list-style:none;padding:0;margin:0}.checks li{padding:8px 0;font-size:14px;border-bottom:1px solid var(--line)}.checks li:last-child{border:0}.check-mark{font-weight:700;color:var(--accent);margin-right:8px}.hint,.updated{color:var(--muted);font-size:12px;overflow-wrap:anywhere}.task-key{font-size:12px;color:var(--muted);overflow-wrap:anywhere}
aside{min-width:0;border-left:1px solid var(--line);padding-left:28px}.companions{list-style:none;padding:0;margin:0}.companions li{display:flex;gap:12px;padding:16px 0;align-items:center}.avatar{flex:none;width:42px;height:42px;border-radius:15px;background:var(--soft);color:var(--accent);display:grid;place-items:center;font-weight:750;font-size:19px;letter-spacing:-2px}.avatar.muted{background:transparent;border:1px solid var(--line);color:var(--muted)}.companions strong{display:block;font-size:14px}.buddy-state{display:block;font-size:13px;color:var(--accent)}.companions small{display:block;color:var(--muted);font-size:11px;overflow-wrap:anywhere}.companions [data-status=disconnected] .buddy-state{color:var(--muted)}.foot{margin-top:22px;padding-top:14px;border-top:1px solid var(--line);color:var(--muted);font-size:12px}.summary{white-space:pre-line;overflow-wrap:anywhere;font-size:14px}.more{margin-top:12px}.more summary{min-height:44px;cursor:pointer;font-size:14px}
@media(max-width:700px){.shell{padding:12px 18px 32px}.brandbar{padding-bottom:8px}.eyebrow{margin-top:18px}.heading{display:block}.readonly{display:block;margin-top:8px}.layout{display:flex;flex-direction:column;gap:20px;margin-top:24px}.work h2{font-size:18px;margin:7px 0 12px}.next{padding:12px 0 18px}.primary{width:100%}.facts{padding:12px 0}.links{gap:4px 18px;padding:8px 0}aside{padding:18px 0 12px;border:0;border-top:1px solid var(--line)}aside h2{margin:0 0 3px}.companions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.companions li{display:block;padding:8px 0}.avatar{width:28px;height:28px;border-radius:10px;font-size:14px;margin-bottom:5px}.companions strong{font-size:12px}.buddy-state{font-size:12px}.companions small{font-size:10px}.companions small.model{display:none}.updated{margin:5px 0}.foot{margin-top:8px}}
.result-line{display:flex;align-items:center;gap:4px 16px;flex-wrap:wrap;min-height:40px}
.result-line a{display:inline-flex;align-items:center;min-height:44px;font-size:13px;text-decoration:none;color:var(--muted)}
.result-line a:hover{text-decoration:underline}.result-line .verified{color:var(--accent)}
.work .status.attention,.check-mark.failed,.result-line .failed{color:light-dark(#9c3f11,#ffbc94)}
.work .facts{padding:14px 0}.facts .checks,.facts .files{overflow-wrap:anywhere}.facts .checks{padding-left:0}
.facts .files{padding:0;margin:0;list-style:none}.facts .files li{display:flex;gap:12px;padding:5px 0;font-size:14px}.files span{flex:none;color:var(--muted)}
.facts+.facts{border-top:1px solid var(--line)}.facts time,.history time{font-variant-numeric:tabular-nums}
.work .more summary{padding:10px 0}.history ol{margin:0;padding:0;list-style:none}.history a{display:inline-flex;align-items:center;min-height:44px;flex-wrap:wrap;gap:6px;font-size:14px}
.mode-note{margin:10px 0 0;font-size:13px;color:var(--muted)}.mode-note a{display:inline-flex;align-items:center;min-height:44px}
.work .byline{display:none}.companions li>div{min-width:0}.companions strong,.companions .buddy-state{overflow-wrap:anywhere}
@media(max-width:700px){.work .byline{display:block;font-size:12px;margin:4px 0;color:var(--muted);overflow-wrap:anywhere}.work .next{padding-top:0}.work .eyebrow{margin-bottom:4px}.layout{margin-top:18px}.heading{display:flex;align-items:baseline;gap:10px}.heading .readonly{margin:0}.layout .work{min-width:0}.work .primary{gap:12px}.work .hint{margin:8px 0}.brandbar{padding-bottom:4px}}
@media(prefers-reduced-motion:reduce){a{transition:none}a:active{transform:none}}
.companion-profiles{border-top:1px solid var(--line);margin-top:8px;font-size:13px}.companion-profiles summary{min-height:44px;padding:10px 0;cursor:pointer;font-weight:650}.companion-profiles dl,.companion-profiles dd{margin:0}.companion-profiles dl div{padding:8px 0}.companion-profiles dl div+div{border-top:1px solid var(--line)}.companion-profiles dt{font-weight:750}.companion-profiles p{margin:3px 0;color:var(--muted);overflow-wrap:anywhere}.companion-profiles a{display:inline-flex;align-items:center;gap:8px;min-height:44px;color:var(--accent)}
${task3ProjectFlowStyles}${task3WorkReturnStyles}</style></head><body><main class="shell" data-project-space="${esc(project.id)}"><header class="brandbar"><span class="brand">Negi-Teams</span><a href="${home}">ホームへ</a></header>
<p class="eyebrow">PROJECT</p><div class="heading"><h1>${esc(project.title)}</h1><span class="readonly">${readOnly ? "閲覧のみ" : "プロジェクトの状況"}</span></div>
${task3WorkReturnPanel([project], { projectId: project.id, requestId: input.requestId, taskId: task?.id })}
${task3ProjectFlowHtml({ showReturn: false, projectId: project.id, requestId: phase && !task3PlanningReusePhase(phase) ? undefined : receipt,
  taskId: task?.id, title: "プロジェクトのホーム", stage, runAvailable: Boolean(snapshot?.execution), resultAvailable: Boolean(review) })}
<div class="layout"><section class="work" aria-label="現在の作業"><p class="eyebrow">${task ? "いまのTask" : "計画の受付"}</p>
<div class="result-line"><div class="status${state.key === "attention" ? " attention" : ""}" data-task-state="${task ? state.key : empty ? "empty" : showPlanning ? "planning" : "unknown"}"><span class="dot" aria-hidden="true"></span>${esc(status)}</div>
${checks?.length ? `<a class="${passed === checks.length ? "verified" : "failed"}" href="#project-checks">固定検証 ${passed}/${checks.length} 合格</a>` : ""}
${files.length ? `<a href="#project-files">変更 ${files.length}件</a>` : ""}</div>
<h2>${task ? esc(task.title) : empty ? "Taskはまだありません" : showPlanning ? "直近の依頼" : "作業の確認が必要です"}</h2>
${role && observed ? `<p class="byline">${esc(implementationName === role.model ? implementationName : implementationName + " · " + role.model)} · ${observed}</p>` : ""}
<div class="next"><p>${message}</p>
${canRequest ? link("新しい依頼", "/planning", true) : showPlanning ? link("依頼と回答を確認する", conversation, true) :
    !task || state.key === "unknown" ? link("状態を更新する", refresh, true) : link(state.next, href + state.anchor, true)}</div>
${readOnly ? `<p class="mode-note">現在は閲覧のみです。新しい依頼と実行は保留中です。${input.desktopNavigation ? '<a href="/storage">保存状態を確認</a>' : "自宅PCで保存状態を確認してください。"}</p>` : ""}
<nav class="links" aria-label="このプロジェクトの作業">${task ? link("Task", href) + link("ログ", href + "#t3-activity") + link("差分・検証", href + "#t3-review") : ""}${conversation && !showPlanning ? link("依頼と回答", conversation) : ""}${fileBridge ? link("Muse回答", "/file-bridge") : ""}</nav>
${checks?.length ? `<section id="project-checks" class="facts"><h3>固定検証 ${passed} / ${checks.length} 合格</h3>
<ul class="checks">${checks.map(c => `<li><span class="check-mark${c.passed ? "" : " failed"}">${c.passed ? "✓ 合格" : "! 不合格"}</span>${esc(c.requirement)}</li>`).join("")}</ul>
${review?.record?.verifiedAt ? `<p class="hint">検証日時　${projectTime(review.record.verifiedAt)}</p>` : ""}</section>` :
    task ? "<p class=hint>表示できる固定検証の記録はありません。</p>" : ""}
${review?.files ? `<section id="project-files" class="facts"><h3>変更ファイル ${files.length}件</h3>
<ul class="files">${files.slice(0, 8).map(file => `<li><span>${!file.beforeExists ? "追加" : !file.afterExists ? "削除" : "変更"}</span><bdi>${esc(file.path)}</bdi></li>`).join("")}</ul>
${files.length > 8 ? `<p class="hint">残り${files.length - 8}件は「差分・検証」で確認できます。</p>` : ""}</section>` : ""}
${snapshot ? `<details class="more"><summary>目的と対象を見る</summary><p class="summary">${esc(snapshot.contract.objective)}</p><p class="hint">対象：${snapshot.contract.scope.allowedPaths.map(esc).join("、")}</p></details>` : ""}
${previous.length ? `<details class="more history"><summary>以前の依頼と回答</summary><ol>${previous.map(row =>
    `<li><a href="${refresh}&amp;request=${row.requestId}#project-conversation">${projectTime(row.at)} · ${row.requestId.slice(0, 8)}</a></li>`).join("")}</ol></details>` : ""}
${task ? `<p class="task-key">Task ${esc(task.id)}</p>` : ""}</section>
<aside aria-label="このプロジェクトの仲間"><h2>ここにいる仲間</h2><ul class="companions">${buddy(implementationName, "‹›", state.label, role ? esc(role.title + " · " + role.model) : "Taskの記録を未取得", state.key)}${buddy("ゲコ太", "G", "会話は未接続", "Dots · 方針とレビュー")}${buddy("モカ", "M", "会話は未接続", "Muse · 独立調査")}</ul>${profiles}
<p class="updated">${observed ? `状態取得：${observed}` : "状態を取得できませんでした。"}</p><a href="${refresh}" style="display:inline-flex;min-height:44px;align-items:center;font-size:13px">状態を更新</a><p class="hint">CodexはTaskの取得時点の状態です。仲間の会話は接続確認後に利用できます。</p></aside></div>
<footer class="foot">この画面から実行・受入・反映は行いません。</footer></main></body></html>`;
}
