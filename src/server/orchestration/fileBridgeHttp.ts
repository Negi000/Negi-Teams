import { createHash, createHmac, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { material3BootScript, negiPageStart } from "../../shared/material3.ts";
import { maxTask3BridgeInputBytes, task3BridgeInputPath } from "../../shared/task3Planning.ts";
import { isBridgePng } from "./fileBridgePng.ts";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import { bridgeId, bridgeManifestSha256, maxBridgeCatalogPage, type ArtifactManifest, type LocalBridgeSelection, type TransferService } from "./fileBridge.ts";
import { driveTransferContents, type DriveDestination, type DriveTransferPlan, type readDriveTransferReceipts } from "./fileBridgeDrive.ts";
import { maxMuseResultBytes, museDriveHandoff, museManifestHash, museResultTemplate, MuseResultInputError, type FileBridgeMuseResults } from "./fileBridgeMuse.ts";
import { isMuseReadProbe, museProbeReplyInstructions } from "./fileBridgeMuseProbe.ts";

const pagePath = "/file-bridge";
const attachmentPath = "/api/file-bridge/input";
const museResultPath = "/api/file-bridge/muse-result";
const preparePath = "/file-bridge/new";
const resumePath = "/api/file-bridge/resume";
const drivePlanPath = "/file-bridge/drive";
const museReturnPlanPath = "/api/file-bridge/muse-return-plan";
const baseHeaders = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };
const bootHash = createHash("sha256").update(material3BootScript).digest("base64");
const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

const taskPath = (id: string) => `${pagePath}?task=${encodeURIComponent(id)}`;
const localPath = (id: string | null) => id ? `${preparePath}?task=${encodeURIComponent(id)}` : preparePath;
const drivePath = (id: string) => `${drivePlanPath}?task=${encodeURIComponent(id)}`;
const listPath = (index: number) => index === 1 ? pagePath : `${pagePath}?page=${index}`;
type DriveReceipts = Awaited<ReturnType<typeof readDriveTransferReceipts>>;
type MuseResults = Awaited<ReturnType<FileBridgeMuseResults["list"]>>;
const readbackLabel = { matched: "検証値が一致", mismatch: "検証値が不一致", "not-reported": "検証値の報告なし" };
const museOriginLabel = { "manual-paste": "手動取り込み", "local-file-import": "ファイル取り込み",
  "drive-return": "Google Driveから回収", "simulated-drive-return": "模擬Driveから回収" };

function museView(manifest: ArtifactManifest, results: MuseResults, draft: string, error: string, readOnly=false, sectionId="bridge-muse") {
  const section = (title: string, notes: string[]) => `<h4>${title}</h4>${notes.length ? `<ul class="bridge-items">${notes.map(note => `<li>${escape(note)}</li>`).join("")}</ul>` : "<p>記載なし</p>"}`;
  return `<section id="${sectionId}" class="bridge-card md-surface-tonal" aria-labelledby="${sectionId}-title"><h2 id="${sectionId}-title">${readOnly?escape(manifest.task_id):"Museの結果を記録"}</h2>
    ${readOnly?"":`
    <p>Driveから回収した回答や手動で受け取った回答を、このタスクと入力資料の版に紐づけます。回答の作成者と所見は別に確認してください。</p>
    ${isMuseReadProbe(manifest) ? `<p>${escape(museProbeReplyInstructions)}</p>` : ""}
    <details><summary>受け付けるJSON形式</summary><pre class="bridge-raw">${escape(JSON.stringify(museResultTemplate(manifest), null, 2))}</pre></details>
    ${error ? `<p role="alert">${escape(error)}</p>` : ""}
    <form method="post" action="${museResultPath}?task=${encodeURIComponent(manifest.task_id)}" class="bridge-handoff">
      <input type="hidden" name="manifest" value="${museManifestHash(manifest)}">
      <label class="bridge-handoff">Museから受け取ったJSON<textarea name="result" required rows="8" maxlength="${maxMuseResultBytes}">${escape(draft)}</textarea></label>
      <button class="md-button md-tonal" type="submit">タスクに保存</button>
    </form>`}<h3>保存した回答</h3>
    ${results.needsCheck ? "<p>確認が必要な回答記録があります。</p>" : ""}
    ${results.entries.length ? results.entries.map(entry => `<details${readOnly?" open":""}><summary><time datetime="${escape(entry.recordedAt)}">${escape(entry.recordedAt)}</time> · ${museOriginLabel[entry.origin]}・${entry.drive ? "作成者未確認" : "出所未確認"}</summary>
      ${entry.drive ? `<p>Drive版 ${escape(entry.drive.version)} · SHA-256 <code>${escape(entry.drive.sha256)}</code></p>` : ""}
      ${entry.driveObservations?.map(observation => `<details><summary>${museOriginLabel[observation.origin]}・作成者未確認 · Drive版 ${escape(observation.drive.version)}</summary>
        <p><time datetime="${escape(observation.recordedAt)}">${escape(observation.recordedAt)}</time> · ファイルID <code>${escape(observation.drive.fileId)}</code> · SHA-256 <code>${escape(observation.drive.sha256)}</code></p>
        <pre class="bridge-raw">${escape(observation.raw)}</pre></details>`).join("") ?? ""}
      ${entry.probe ? `<ul class="bridge-items"><li>M-03 依頼書 · ${readbackLabel[entry.probe.instructions]}</li><li>M-04 JSON · ${readbackLabel[entry.probe.json]}</li></ul>` : ""}
      ${section("所見", entry.response.findings)}${section("根拠", entry.response.evidence_refs)}${section("未解決項目", entry.response.unresolved_questions)}
      <details><summary>取り込んだ原文</summary><pre class="bridge-raw">${escape(entry.raw)}</pre></details></details>`).join("") : "<p>保存された回答はありません。</p>"}</section>`;
}

function museReturnStatus(entry: DriveReceipts["entries"][number], results?: MuseResults) {
  if (!entry.museReturn) return "";
  const fileId = entry.museReturn.fileId, origin = entry.mode === "simulated" ? "simulated-drive-return" : "drive-return";
  const saved = results?.entries.some(result => result.origin === origin && result.drive?.fileId === fileId ||
    result.driveObservations?.some(observation => observation.origin === origin && observation.drive.fileId === fileId));
  const check = entry.museReturnCheck;
  const incomplete = entry.museReturnCheckInvalid || results?.needsCheck || check?.state === "recorded" && !saved;
  const state = incomplete ? "held" : check?.state ?? (saved ? "recorded" : "unknown");
  const labels = { held: "回収の照合が必要です。自宅PCで回収状況を確認してください。", pending: "前回の確認では未回答",
    recorded: "この回答ファイルから回収済み", unknown: "回収の確認記録はまだありません。" };
  const expiredAt = state === "pending" ? entry.museReturnWaitExpiredAt : undefined;
  return `<p data-muse-return-state="${state}"><strong>${expiredAt ? "待機上限までに回答を確認できませんでした" : labels[state]}</strong>${check && !incomplete ?
    ` · 確認時刻 <time datetime="${escape(check.checkedAt)}">${escape(check.checkedAt)}</time>` : ""}</p>${expiredAt ?
    `<p data-muse-return-wait="expired">待機終了 <time datetime="${escape(expiredAt)}">${escape(expiredAt)}</time>。再確認する場合は、自宅PCで同じ回収計画と承認値のコマンドを実行してください。</p>` : ""}${saved ?
    '<p><a href="#bridge-muse">保存した回答を開く</a></p>' : ""}`;
}

function singleMarkdownView(record: NonNullable<DriveReceipts["singleMarkdown"]>) {
  const file = record.files[0]!;
  const title = record.mode === "google-drive" ? "Markdownの単体送信済み" : "Markdownの単体送信試験";
  return `<section id="bridge-single-markdown" class="bridge-card md-surface-tonal" aria-labelledby="bridge-single-markdown-title">
    <h2 id="bridge-single-markdown-title">${title}</h2>
    <p>${escape(file.path)} · ${file.bytes} B</p>
    ${record.mode === "google-drive" ? `<p><a class="md-button md-tonal" href="https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view" target="_blank" rel="noopener noreferrer">Google Driveで開く</a></p>` : ""}
    ${record.preview !== null ? `<pre class="bridge-raw">${escape(record.preview)}</pre>` : ""}
    <details><summary>照合情報</summary><p>転送時のSHA-256 <code>${file.sha256}</code></p></details>
  </section>`;
}

function driveView(manifest: ArtifactManifest, receipts: DriveReceipts, mobile: boolean, results?: MuseResults) {
  return `<section class="bridge-card md-surface-tonal" aria-labelledby="bridge-drive"><h2 id="bridge-drive">Google Driveの転送記録</h2>
    <p>保存した照合時点の記録です。現在のDrive権限とMuseでの取得は別に確認してください。</p>
    ${receipts.needsCheck ? "<p>確認が必要な転送記録があります。</p>" : ""}
    ${receipts.entries.some(entry => entry.museReturn) ? `<form method="get" action="${pagePath}" class="bridge-handoff">
      <input type="hidden" name="task" value="${escape(manifest.task_id)}">
      <button type="submit" class="md-button md-tonal">回収状況を更新</button></form>
      <p>自宅PCに保存した最後の確認結果を表示します。</p>` : ""}
    ${receipts.entries.length ? receipts.entries.map(entry => {
      const status = museReturnStatus(entry, results);
      const recorded = `<p><time datetime="${escape(entry.verifiedAt)}">${escape(entry.verifiedAt)}</time> · ${entry.files.length}ファイルを照合</p>`;
      if (entry.mode === "simulated") return `<div><h3>模擬Drive APIの照合記録</h3>${recorded}${entry.museReturn ?
        `<p>模擬回答ファイル ${escape(entry.museReturn.path)} を準備済み</p>` : ""}${status}</div>`;
      const { folderUrl, prompt } = museDriveHandoff(manifest, entry.folderId, entry.museReturn?.fileId);
      const plan = entry.museReturnRead;
      const recovery = plan && !mobile ? `<details><summary>Muse回答の回収計画</summary>
        <dl><dt>タスクのDriveフォルダID</dt><dd><code>${escape(plan.taskFolderId)}</code></dd>
        <dt>回収するファイル</dt><dd>${escape(plan.path)} · 最大 ${plan.maxBytes} B</dd>
        <dt>ファイルID</dt><dd><code>${escape(plan.fileId)}</code></dd>
        <dt>承認用SHA-256</dt><dd><code>${escape(plan.scopeSha256)}</code></dd></dl>
        <p><a class="md-button md-tonal" href="${museReturnPlanPath}?scope=${encodeURIComponent(plan.scopeSha256)}&amp;task=${encodeURIComponent(manifest.task_id)}">回収計画JSONを保存</a></p>
        <p>回収を承認する場合は、自宅PCで保存したJSONと上の承認用SHA-256を指定します。</p>
        <pre class="bridge-raw">node --import tsx scripts/negi-file-bridge.ts muse-return-pull-plan "PLAN_JSON" "BRIDGE_DIR" "CLIENT_JSON" --approve-read-return ${escape(plan.scopeSha256)}</pre>
        <p>回答を待ってから回収する場合は、コマンド末尾に <code>--wait-minutes 5</code> を追加します。自宅PCでコマンドを開いたままにしてください。</p>
        <p>Windows配布版では、先頭の <code>node --import tsx scripts/negi-file-bridge.ts</code> を <code>node dist/server/server/fileBridgeCli.js</code> に置き換えます。</p></details>` :
        entry.museReturn ? `<p>${mobile ? "回答ファイルを準備済み。回収計画は自宅PCでこのタスクを開くと確認できます。" : "回答ファイルを準備済み。回収計画を照合できません。"}</p>` : "";
      return `<div><h3>実Driveの照合記録</h3>${recorded}<p><a href="${folderUrl}" target="_blank" rel="noopener noreferrer">非公開のDriveフォルダを開く</a></p>
        <label class="bridge-handoff">Museに渡す依頼文<textarea readonly rows="8">${escape(prompt)}</textarea></label>
        ${status}${recovery}</div>`;
    }).join("") : "<p>表示できる転送照合の完了記録はありません。</p>"}</section>`;
}

function transferContents(manifest: ArtifactManifest) {
  const { files, fitsDriveLayout } = driveTransferContents(manifest);
  return `<details id="bridge-transfer-contents"><summary>Drive送信に含まれるファイル（${files.length}件）</summary>
    <p>照合済みローカル資料の版 <code>${escape(manifest.source_version)}</code>。依頼書とmanifestを含め、送信先を指定する前に照合できます。</p>
    ${fitsDriveLayout ? "" : "<p>この資料はDrive転送の経路数上限を超えています。</p>"}
    <ul class="bridge-items">${files.map(file => `<li>${escape(file.path)} · ${file.bytes} B <code>SHA-256 ${file.sha256}</code></li>`).join("")}</ul></details>`;
}

function catalogView(catalog: Awaited<ReturnType<TransferService["catalog"]>>) {
  return `<section class="bridge-card md-surface-tonal" aria-labelledby="bridge-catalog"><h2 id="bridge-catalog">保存済みの資料タスク</h2>
    <p>保存記録を表示しています。入力のSHA-256はタスク詳細で照合します。</p>
    ${catalog.truncated ? "<p>一覧の読み取り上限に達しました。表示されないタスクはIDで開いてください。</p>" : ""}
    ${catalog.entries.length ? `<ul class="bridge-items">${catalog.entries.map(entry => `<li><a href="${taskPath(entry.id)}">${escape(entry.id)}</a>
      ${entry.state === "needs-check" ? "<p>保存記録の確認が必要です。</p>" : `<p>${escape(entry.project)} · 資料 ${entry.inputCount}件 · ${entry.state === "mock-recorded" ? "Mock Driveに保存記録あり" : "ローカルに保存記録あり"}</p><time datetime="${escape(entry.savedAt)}">${escape(entry.savedAt)}</time>`}</li>`).join("")}</ul>` : "<p>このページに資料の保存記録はありません。</p>"}
    <nav class="bridge-pages" aria-label="資料一覧のページ">${catalog.page > 1 ? `<a class="md-button md-tonal" href="${listPath(catalog.page - 1)}">前へ</a>` : ""}<span>${catalog.page}ページ</span>${catalog.more ? `<a class="md-button md-tonal" href="${listPath(catalog.page + 1)}">次へ</a>` : ""}</nav></section>`;
}

function bridgePageStart() {
  return negiPageStart("File Bridge", "task") + `<style>
    .bridge-card{padding:clamp(16px,4vw,28px);margin:16px 0;overflow-wrap:anywhere;min-width:0}
    .bridge-form{display:flex;flex-wrap:wrap;gap:12px;align-items:end}.bridge-form label{display:grid;gap:6px;flex:1 1 14rem}
    .bridge-form input{box-sizing:border-box;width:100%;padding:12px;border-radius:12px;border:1px solid var(--md-outline);background:var(--md-surface);color:var(--md-on-surface)}
    .bridge-items{padding-left:1.25rem}.bridge-items li{margin-bottom:12px}.bridge-items code{display:block}
    .bridge-items li p{margin:.35rem 0}.bridge-pages{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
    .bridge-handoff{display:grid;gap:8px}.bridge-handoff textarea{width:100%;box-sizing:border-box;padding:12px;resize:vertical;background:var(--md-surface);color:var(--md-on-surface)}
    .bridge-handoff button{justify-self:start}.bridge-raw{white-space:pre-wrap;overflow-wrap:anywhere}
    .bridge-image{display:block;max-width:100%;max-height:30rem;object-fit:contain;margin-block:12px}
    .bridge-select{min-width:0;border:1px solid var(--md-outline);border-radius:12px;padding:12px}
    .bridge-select label{display:flex;align-items:center;gap:8px;padding:8px 0}
    </style>`;
}

function mobileMuseInbox(rows:Array<{manifest:ArtifactManifest;results:MuseResults}>,catalog:Awaited<ReturnType<TransferService["catalog"]>>,needsCheck:boolean){
  return bridgePageStart()+`<p><a class="md-button md-tonal" href="/task-plans/v3">← ホーム</a></p><h1>Muse回答</h1><p>自宅PCに保存した回答を表示しています。</p>
    ${needsCheck?'<p role="status">確認できない保存記録があります。資料の一覧で確認してください。</p>':""}
    ${rows.length?rows.sort((a,b)=>b.results.entries[0]!.recordedAt.localeCompare(a.results.entries[0]!.recordedAt)).map((row,index)=>museView(row.manifest,row.results,"","",true,"saved-muse-"+index)).join(""):"<p>このページに保存した回答はありません。</p>"}
    <nav class="bridge-pages" aria-label="Muse回答のページ">${catalog.page>1?`<a class="md-button md-tonal" href="${listPath(catalog.page-1)}">前へ</a>`:""}${catalog.more?`<a class="md-button md-tonal" href="${listPath(catalog.page+1)}">次へ</a>`:""}</nav>
    <details><summary>資料の一覧</summary>${catalogView(catalog)}</details></main></div>`;
}

function page(id: string | null, data: Awaited<ReturnType<TransferService["status"]>>,
  catalog: Awaited<ReturnType<TransferService["catalog"]>> | null, message: string, receipts?: DriveReceipts,
  muse?: { results: MuseResults; draft?: string; error?: string }, prepare = false, drivePlan: boolean | "pc-only" = false, planningInput = false, mobile = false) {
  return bridgePageStart() + `<h1>File Bridge</h1><p>ローカルとMock Driveの資料準備を表示します。Museでの取得は別に確認します。</p>
    <p><a href="/task-plans/v3">自宅PCのTask3</a></p>
    ${id ? `<p><a href="${pagePath}">資料タスク一覧に戻る</a></p>` : ""}
    ${receipts?.singleMarkdown ? singleMarkdownView(receipts.singleMarkdown) : ""}
    ${prepare && !data ? `<p><a class="md-button md-tonal" href="${localPath(id)}">資料を準備する</a></p>` : ""}
    <form class="bridge-form" method="get" action="${pagePath}"><label>タスクID<input name="task" required maxlength="80" value="${escape(id ?? "")}"></label><button type="submit" class="md-button md-tonal">保存状況を確認</button></form>
    <p role="status">${message}</p>` + (catalog ? catalogView(catalog) : "") + (data ? `<section class="bridge-card md-surface-tonal" aria-labelledby="bridge-status"><h2 id="bridge-status">資料の準備状況</h2>
    <p>${escape(data.manifest.project_id)} / ${escape(data.manifest.task_id)}</p><p><strong>${data.state === "INPUTS_READY" ? "Mock Driveで照合済み" : "ローカル照合済み・Mock Drive待ち"}</strong> <code>${data.state}</code></p>
    <p><a href="/dots-reviews?task=${encodeURIComponent(data.manifest.task_id)}">Dotsのレビュー記録</a></p>
    ${drivePlan === true ? `<p><a class="md-button md-tonal" href="${drivePath(data.manifest.task_id)}">Google Driveの送信範囲を確認</a></p>` :
      drivePlan === "pc-only" ? "<p>送信先の指定と転送計画の保存は、自宅PCでこの資料タスクを開いて行います。</p>" : ""}
    <p>確認済み工程 ${data.events.length} / 2</p>
    ${data.state === "PREPARING_ARTIFACTS" ? `<form method="post" action="${resumePath}?task=${encodeURIComponent(data.manifest.task_id)}" class="bridge-handoff">
      <p>照合済みのローカルコピーを使って、Mock Driveへの保存を再開できます。</p>
      <input type="hidden" name="manifest" value="${bridgeManifestSha256(data.manifest)}">
      <button type="submit" class="md-button md-tonal">Mock Driveへの保存を再開</button>
    </form>` : ""}<h3>保存ログ</h3><ol class="bridge-items">${data.events.map(event => `<li><time datetime="${escape(event.at)}">${escape(event.at)}</time> ${event.kind === "local-verified" ? "ローカル保存・照合" : "Mock Drive保存・照合"}</li>`).join("")}</ol>
    <h3>入力資料</h3><ul class="bridge-items">${data.manifest.artifacts.map(item => {
      const url = `${attachmentPath}?task=${encodeURIComponent(data.manifest.task_id)}&amp;artifact=${encodeURIComponent(item.artifact_id)}`;
      const png = isBridgePng(item.source_path);
      const preview = png ? `<img class="bridge-image" src="${url}&amp;preview=1" alt="${escape(item.source_path)}" loading="lazy" decoding="async">` : "";
      const action = planningInput && (png || item.bytes <= maxTask3BridgeInputBytes) ? `<a class="md-button md-tonal" href="${escape(task3BridgeInputPath({ taskId: data.manifest.task_id,
          manifestSha256: bridgeManifestSha256(data.manifest), artifactId: item.artifact_id }))}">この資料で計画を依頼</a>` : "";
      return `<li><a href="${url}">${escape(item.source_path)}</a> · ${item.bytes} B <code>SHA-256 ${item.sha256}</code>${preview}${action}</li>`;
    }).join("")}</ul>${transferContents(data.manifest)}
    ${uuid.test(data.manifest.task_id) ? `<a class="md-button md-tonal" href="/task-plans/v3?id=${data.manifest.task_id}">既存のTask画面で停止・承認を確認</a>` : "<p>このIDは資料の記録です。実行・停止・承認は既存Task画面で管理します。</p>"}</section>` : "") +
    (data && receipts && (receipts.entries.length || receipts.needsCheck || !receipts.singleMarkdown) ? driveView(data.manifest, receipts, mobile, muse?.results) : "") +
    (data && muse ? museView(data.manifest, muse.results, muse.draft ?? "", muse.error ?? "") : "") +
    "</main></div></body></html>";
}

function sameOrigin(req: IncomingMessage) {
  try {
    const supplied = req.headers.origin, origin = new URL(supplied ?? "");
    return origin.origin === supplied && (origin.protocol === "https:" || origin.protocol === "http:") && origin.host === req.headers.host;
  } catch { return false; }
}

class BridgeFormError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function readForm(req: IncomingMessage, limit: number) {
  if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers["content-type"] ?? "")) {
    throw new BridgeFormError("画面のフォームから送信してください。", 415);
  }
  const tooLarge = () => new BridgeFormError("入力が大きすぎます。", 413);
  if (Number(req.headers["content-length"]) > limit) throw tooLarge();
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    length += bytes.length;
    if (length > limit) throw tooLarge();
    chunks.push(bytes);
  }
  let params: URLSearchParams;
  try {
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    decodeURIComponent(raw);
    params = new URLSearchParams(raw);
  } catch { throw new BridgeFormError("フォームの文字コードを確認してください。", 400); }
  return params;
}

async function museForm(req: IncomingMessage) {
  const params = await readForm(req, 3 * maxMuseResultBytes + 1024);
  const manifest = params.get("manifest"), raw = params.get("result");
  if ([...params.keys()].sort().join(" ") !== "manifest result" || !manifest || !/^[a-f0-9]{64}$/.test(manifest) || raw === null) {
    throw new BridgeFormError("タスクの資料の版を確認してください。", 400);
  }
  if (Buffer.byteLength(raw) > maxMuseResultBytes) throw new BridgeFormError("入力が大きすぎます。", 413);
  return { manifest, raw };
}

const selectionFields = ["taskId", "projectId", "sourceVersion", "objective"] as const;
async function localForm(req: IncomingMessage) {
  const params = await readForm(req, 40 * 1024);
  const bad = () => new BridgeFormError("タスク情報と選んだ資料を確認してください。", 400);
  if ([...params.keys()].some(key => !selectionFields.some(field => field === key) && key !== "file" && key !== "approval") ||
      selectionFields.some(key => params.getAll(key).length !== 1) || params.getAll("approval").length > 1) throw bad();
  const files = params.getAll("file");
  if (!files.length || files.length > 10) throw bad();
  const selection: LocalBridgeSelection = { taskId: params.get("taskId")!, projectId: params.get("projectId")!,
    sourceVersion: params.get("sourceVersion")!, objective: params.get("objective")!.replace(/\r\n?/g, "\n"), files };
  return { selection, approval: params.get("approval") };
}

function localPage(id: string | null, content: string) {
  return bridgePageStart() + `<h1>File Bridgeで資料を準備</h1><p><a href="${id ? taskPath(id) : pagePath}">資料タスクへ戻る</a></p>
    <section class="bridge-card md-surface-tonal">${content}</section></main></div></body></html>`;
}

function selectionView(id: string | null, listing: Awaited<ReturnType<TransferService["localCandidates"]>>) {
  if (!listing.files.length) return localPage(id, "<p>選べる資料がありません。受け渡し専用フォルダにMarkdown、JSON、テキスト、PNGを置いてください。</p>");
  return localPage(id, `<p>設定済みの受け渡し専用フォルダから、必要な資料を10件まで選んでください。</p>
    ${listing.truncated ? "<p>一覧の表示上限に達しました。専用フォルダに必要な資料だけを置くと選びやすくなります。</p>" : ""}
    <form method="post" action="${preparePath}" class="bridge-handoff">
      <div class="bridge-form">
        <label>タスクID<input name="taskId" value="${escape(id ?? "")}" maxlength="80" required></label>
        <label>プロジェクトID<input name="projectId" maxlength="80" required></label>
        <label>資料の版<input name="sourceVersion" value="local-v1" maxlength="96" required></label>
      </div>
      <label class="bridge-handoff">Museへの依頼内容<textarea name="objective" required maxlength="4096" rows="4"></textarea></label>
      <fieldset class="bridge-select"><legend>入力資料</legend>${listing.files.map(file =>
        `<label><input type="checkbox" name="file" value="${escape(file.path)}"><span>${escape(file.path)} · ${file.bytes} B</span></label>`).join("")}</fieldset>
      <button class="md-button md-tonal" type="submit">保存内容を確認</button>
    </form>`);
}

function localPreview(selection: LocalBridgeSelection, plan: Awaited<ReturnType<TransferService["planLocal"]>>, approval: string) {
  const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escape(value)}">`;
  return localPage(selection.taskId, `<h2>保存内容の確認</h2><p>${escape(selection.projectId)} / ${escape(selection.taskId)} · ${escape(selection.sourceVersion)}</p>
    <p>承認すると、この版をローカルとMock Driveに保存します。Google Driveへ送るには別の承認が必要です。</p>
    <h3>選んだ資料</h3><ul class="bridge-items">${plan.manifest.artifacts.map(file =>
      `<li>${escape(file.source_path)} · ${file.bytes} B <code>SHA-256 ${file.sha256}</code></li>`).join("")}</ul>
    <details><summary>依頼書を確認</summary><pre class="bridge-raw">${escape(plan.instructions)}</pre></details>
    <form method="post" action="${preparePath}" class="bridge-handoff">
      ${selectionFields.map(field => hidden(field, selection[field])).join("")}
      ${selection.files.map(file => hidden("file", file)).join("")}${hidden("approval", approval)}
      <button class="md-button md-tonal" type="submit">この資料を承認して保存</button>
      <a href="${localPath(selection.taskId)}">選び直す</a>
    </form>`);
}

function drivePlanPage(id: string, content: string) {
  return bridgePageStart() + `<h1>Google Driveの送信範囲を確認</h1>
    <p><a href="${taskPath(id)}">資料タスクへ戻る</a></p><section class="bridge-card md-surface-tonal">
    <p>タスク ${escape(id)} の転送計画をローカルで作成します。</p>${content}</section></main></div></body></html>`;
}

function drivePlanForm(id: string, manifestSha256: string, plan?: DriveTransferPlan, saved?: DriveDestination | null, savedInvalid = false) {
  const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escape(value)}">`;
  const returnFile = plan?.schema === "negi-drive-transfer-with-muse-return/1" ? plan.museReturn : undefined;
  return drivePlanPage(id, (plan ? `<h2>送信内容の確認</h2>
    <dl><dt>専用フォルダID</dt><dd><code>${escape(plan.folderId)}</code></dd>
    <dt>許可する権限ID</dt><dd>${plan.permissionIds.map(id => `<code>${escape(id)}</code>`).join(" · ")}</dd>
    <dt>承認用SHA-256</dt><dd><code id="bridge-drive-scope">${plan.scopeSha256}</code></dd></dl>
    <ul class="bridge-items">${plan.files.map(file => `<li>${escape(file.path)} · ${file.bytes} B <code>SHA-256 ${file.sha256}</code></li>`).join("")}</ul>
    ${returnFile ? `<h3>同時に用意するMuse回答ファイル</h3><p><code>${escape(returnFile.path)}</code> · 初期内容 ${returnFile.bytes} B · 回答上限 ${returnFile.maxBytes} B<br><code>SHA-256 ${returnFile.sha256}</code></p>` : ""}
    <p>計画JSONを保存すると、ローカルの <code>drive-check-plan</code> でGoogle Driveの送信先を読み取り確認できます。送信を承認した場合は <code>drive-publish-plan</code> を使います。どちらも上記の承認用SHA-256を指定します。</p>
    <p>転送後にMuseへ渡す場合は、同じ計画JSONと承認用SHA-256で <code>muse-handoff-check</code> を実行すると、Drive側の資料と共有範囲を再照合して依頼文を取得できます。</p>` :
    (saved ? "<p>このPCで照合した所有者限定フォルダを入力しました。送信前にDriveの権限を再確認してください。</p>" :
      "<p>所有者が承認した専用フォルダIDと権限IDを指定してください。</p>") +
    (savedInvalid ? '<p role="alert">保存済みの宛先を照合できませんでした。確認済みの宛先を入力してください。</p>' : "")) +
    `<form method="post" action="${drivePath(id)}" class="bridge-handoff">
    ${hidden("manifest", manifestSha256)}
    ${plan ? hidden("folder", plan.folderId) + hidden("permissions", plan.permissionIds.join(" ")) + hidden("scope", plan.scopeSha256) +
      (returnFile ? hidden("with_return", "1") : "") :
      `<div class="bridge-form"><label>専用フォルダID<input name="folder" maxlength="128" value="${escape(saved?.folderId ?? "")}" required></label></div>
      <label class="bridge-handoff">許可する権限ID（改行区切り）<textarea name="permissions" maxlength="2600" rows="3" required>${escape(saved?.permissionIds.join("\n") ?? "")}</textarea></label>
      <label><input type="checkbox" name="with_return" value="1"> Muse回答ファイル1件も用意する</label>`}
    <button type="submit" class="md-button md-tonal">${plan ? "転送計画JSONを保存" : "転送計画を確認"}</button>
    ${plan ? `<a href="${drivePath(id)}">送信先を選び直す</a>` : ""}</form>`);
}

export function createFileBridgeHttp(service: Pick<TransferService, "status" | "input" | "catalog" | "localCandidates" | "planLocal" | "saveLocal" | "resume"> | null,
  auth: AuthConfig, readReceipts?: (manifest: ArtifactManifest) => Promise<DriveReceipts>,
  museResults?: Pick<FileBridgeMuseResults, "list" | "save">, localSource?: string,
  previewDrive?: (task: string, destination: DriveDestination, includeMuseReturn?: boolean) => Promise<DriveTransferPlan>, planningInput = false,
  readDriveDestination?: () => Promise<DriveDestination | null>) {
  const source = localSource && isAbsolute(localSource) && dirname(resolve(localSource)) !== resolve(localSource) ? resolve(localSource) : null;
  const proofKey = source ? randomBytes(32) : null;
  const signPlan = (scope: string) => createHmac("sha256", proofKey!).update("negi-file-bridge-local-web/1\0").update(scope).digest("hex");
  const savedMuse = (manifest: ArtifactManifest) => museResults?.list(manifest).catch(() => ({ entries: [], needsCheck: true }));
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    const isPage = url.pathname === pagePath, isMuse = url.pathname === museResultPath, isLocal = url.pathname === preparePath,
      isResume = url.pathname === resumePath, isDrivePlan = url.pathname === drivePlanPath, isReturnPlan = url.pathname === museReturnPlanPath;
    if (!service || (!isPage && !isResume && url.pathname !== attachmentPath && !(isMuse && museResults) &&
        !(isLocal && source) && !(isDrivePlan && previewDrive) && !(isReturnPlan && readReceipts))) return false;
    const send = (status: number, message: string) => {
      res.writeHead(status, { ...baseHeaders, "Content-Type": "text/plain; charset=utf-8" }); res.end(message);
    };
    const sendPage = (status: number, html: string) => {
      res.writeHead(status, { ...baseHeaders, "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "same-origin",
        "Content-Security-Policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'sha256-${bootHash}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` });
      res.end(html);
    };
    const params = [...url.searchParams.keys()].sort().join(" ");
    const mobile = req.headers["x-negi-mobile-task-view"] === "1";
    const previewManifest = url.searchParams.get("manifest");
    const imagePreview = url.pathname === attachmentPath && url.searchParams.get("preview") === "1" &&
      (params === "artifact preview task" || params === "artifact manifest preview task" && /^[a-f0-9]{64}$/.test(previewManifest ?? ""));
    let id: string | null = null, index = 1, valid = true;
    try {
      if (isPage && params === "page") {
        const requested = url.searchParams.get("page") ?? "";
        index = Number(requested);
        valid = /^[1-9][0-9]?$/.test(requested) && index <= maxBridgeCatalogPage;
      } else if (imagePreview || params === (isReturnPlan ? "scope task" : isPage || isMuse || isLocal || isResume || isDrivePlan ? "task" : "artifact task")) id = bridgeId(url.searchParams.get("task"));
      else valid = (isPage || isLocal) && params === "";
    } catch { valid = false; }
    const cookie = parseCookie(req.headers.cookie, "ebi_auth");
    if (!auth.token || !cookie || !tokenMatches(cookie, auth.token)) {
      if ((isPage || isLocal || isDrivePlan) && req.method === "GET") {
        const destination = !valid ? pagePath : isDrivePlan ? drivePath(id!) : isLocal ? localPath(id) : id ? taskPath(id) : listPath(index);
        res.writeHead(302, { ...baseHeaders, Location: "/login?returnTo=" + encodeURIComponent(destination) }); res.end();
      } else send(401, "ログインしてください。");
      return true;
    }
    if (isReturnPlan) {
      if (req.method !== "GET") { send(405, "この操作は対応していません。"); return true; }
      const scope = url.searchParams.get("scope");
      if (!valid || !id || !/^[a-f0-9]{64}$/.test(scope ?? "")) { send(400, "回収計画を確認してください。"); return true; }
      if (mobile) { send(404, "自宅PCで回収計画を確認してください。"); return true; }
      try {
        const data = await service.status(id);
        const plans = data ? (await readReceipts!(data.manifest)).entries.filter(entry => entry.mode === "google-drive" &&
          entry.museReturnRead?.scopeSha256 === scope).map(entry => entry.museReturnRead!) : [];
        if (plans.length !== 1) { send(404, "照合済みの回収計画が見つかりません。"); return true; }
        res.writeHead(200, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${id}-muse-return-plan.json"`, "Content-Security-Policy": "sandbox" });
        res.end(JSON.stringify(plans[0], null, 2) + "\n");
      } catch { send(409, "回収計画を照合できません。資料タスクを開き直してください。"); }
      return true;
    }
    if (isDrivePlan) {
      if (req.method !== "GET" && req.method !== "POST") { send(405, "この操作は対応していません。"); return true; }
      if (!valid || !id) { send(400, "タスクIDを確認してください。"); return true; }
      if (req.method === "POST" && !sameOrigin(req)) { send(403, "同じサイトの送信範囲画面から操作してください。"); return true; }
      try {
        if (req.method === "GET") {
          const data = await service.status(id);
          if (!data) sendPage(404, drivePlanPage(id, "<p>照合済みの資料がありません。</p>"));
          else {
            const saved = !mobile && readDriveDestination ? await readDriveDestination().catch(() => undefined) : null;
            sendPage(200, drivePlanForm(id, bridgeManifestSha256(data.manifest), undefined, saved, saved === undefined));
          }
        } else {
          const form = await readForm(req, 12 * 1024);
          const manifest = form.get("manifest"), folderId = form.get("folder"), permissions = form.get("permissions"), scope = form.get("scope");
          const withReturn = form.get("with_return");
          const expectedFields = "folder manifest permissions" + (scope === null ? "" : " scope") + (withReturn === null ? "" : " with_return");
          if ([...form.keys()].sort().join(" ") !== expectedFields || !manifest || !/^[a-f0-9]{64}$/.test(manifest) || !folderId || !permissions ||
              (scope !== null && !/^[a-f0-9]{64}$/.test(scope)) || (withReturn !== null && withReturn !== "1"))
            throw new BridgeFormError("送信先とタスクの資料の版を確認してください。", 400);
          const plan = await previewDrive!(id, { folderId: folderId.trim(), permissionIds: permissions.trim().split(/\s+/) }, withReturn === "1");
          if (plan.manifestSha256 !== manifest || (scope !== null && plan.scopeSha256 !== scope))
            throw new BridgeFormError("確認した資料または送信先が変わりました。転送計画を確認し直してください。", 409);
          if (scope === null) sendPage(200, drivePlanForm(id, manifest, plan));
          else {
            res.writeHead(200, { ...baseHeaders, "Content-Type": "application/json; charset=utf-8",
              "Content-Disposition": `attachment; filename="${id}-drive-plan.json"`, "Content-Security-Policy": "sandbox" });
            res.end(JSON.stringify(plan, null, 2) + "\n");
          }
        }
      } catch (error) {
        const message = error instanceof BridgeFormError ? error.message : "送信範囲を照合できません。保存資料と送信先を確認してください。";
        sendPage(error instanceof BridgeFormError ? error.status : 409,
          drivePlanPage(id, `<p role="alert">${message}</p><p><a href="${drivePath(id)}">転送計画を確認し直す</a></p>`));
      }
      return true;
    }
    if (isLocal) {
      if (req.method !== "GET" && req.method !== "POST") { send(405, "この操作は対応していません。"); return true; }
      if (!valid || (req.method === "POST" && url.search)) { send(400, "タスクIDを確認してください。"); return true; }
      if (req.method === "POST" && !sameOrigin(req)) { send(403, "同じサイトの準備画面から操作してください。"); return true; }
      try {
        if (req.method === "GET") sendPage(200, selectionView(id, await service.localCandidates(source!)));
        else {
          const { selection, approval } = await localForm(req);
          id = bridgeId(selection.taskId);
          if (approval === null) {
            const plan = await service.planLocal(selection, source!);
            sendPage(200, localPreview(selection, plan, plan.scopeSha256 + "." + signPlan(plan.scopeSha256)));
          } else {
            const proof = /^([a-f0-9]{64})[.]([a-f0-9]{64})$/.exec(approval);
            if (!proof || !tokenMatches(proof[2]!, signPlan(proof[1]!))) throw new BridgeFormError("保存前の確認をやり直してください。", 409);
            await service.saveLocal(selection, source!, proof[1]!);
            res.writeHead(303, { ...baseHeaders, Location: taskPath(id) }); res.end();
          }
        }
      } catch (error) {
        const message = error instanceof BridgeFormError ? error.message : "資料を照合できません。ファイルと入力内容を確認し、保存前の確認をやり直してください。";
        sendPage(error instanceof BridgeFormError ? error.status : 409,
          localPage(id, `<p role="alert">${message}</p><p><a href="${localPath(id)}">資料を選び直す</a></p>`));
      }
      return true;
    }
    if (req.method !== (isMuse || isResume ? "POST" : "GET")) { send(405, "この操作は対応していません。"); return true; }
    if (!valid) { send(400, "タスクIDまたはページを確認してください。"); return true; }
    if (isResume) {
      if (!sameOrigin(req)) { send(403, "同じサイトの資料タスクから操作してください。"); return true; }
      try {
        const form = await readForm(req, 256), manifest = form.get("manifest");
        if ([...form.keys()].join(" ") !== "manifest" || !manifest || !/^[a-f0-9]{64}$/.test(manifest))
          throw new BridgeFormError("タスクの資料の版を確認してください。", 400);
        if ((await service.resume(id!, manifest))?.state !== "INPUTS_READY") throw Error("File Bridge resume is unconfirmed");
        res.writeHead(303, { ...baseHeaders, Location: taskPath(id!) }); res.end();
      } catch (error) {
        const message = error instanceof BridgeFormError ? error.message : "保存を再開できません。現在の資料タスクで保存状況を確認してください。";
        sendPage(error instanceof BridgeFormError ? error.status : 409,
          page(id, null, null, `<span role="alert">${message}</span> <a href="${taskPath(id!)}">保存状況を再表示</a>`));
      }
      return true;
    }
    if (isMuse) {
      if (!sameOrigin(req)) { send(403, "同じサイトの保存画面から操作してください。"); return true; }
      let form: Awaited<ReturnType<typeof museForm>>;
      try { form = await museForm(req); }
      catch (error) { send(error instanceof BridgeFormError ? error.status : 400, error instanceof BridgeFormError ? error.message : "フォームを読み取れません。"); return true; }
      try {
        await museResults!.save(id!, form.manifest, form.raw);
        res.writeHead(303, { ...baseHeaders, Location: taskPath(id!) + "#bridge-muse" }); res.end();
      } catch (error) {
        const message = error instanceof MuseResultInputError ? error.message : "回答を保存できません。タスクの保存状態を確認してください。";
        const data = await service.status(id!).catch(() => null), results = data ? await savedMuse(data.manifest) : undefined;
        if (data && results) sendPage(error instanceof MuseResultInputError ? error.status : 409,
          page(id, data, null, "", undefined, { results, draft: form.raw, error: message }, false, false, planningInput, mobile));
        else send(409, message);
      }
      return true;
    }
    try {
      if (isPage) {
        const data = id ? await service.status(id) : null;
        const catalog = id ? null : await service.catalog(index);
        if(mobile&&catalog&&museResults){
          const answers:Array<{manifest:ArtifactManifest;results:MuseResults}>=[];
          let needsCheck=catalog.truncated;
          for(const entry of catalog.entries){
            if(entry.state==="needs-check"){needsCheck=true;continue;}
            try{
              const stored=await service.status(entry.id);
              if(!stored){needsCheck=true;continue;}
              const results=await savedMuse(stored.manifest);
              if(results?.needsCheck)needsCheck=true;
              if(results?.entries.length)answers.push({manifest:stored.manifest,results});
            }catch{needsCheck=true;}
          }
          sendPage(200,mobileMuseInbox(answers,catalog,needsCheck));return true;
        }
        const receipts = data && readReceipts ? await readReceipts(data.manifest).catch(() => ({ entries: [], needsCheck: true })) : undefined;
        const results = data ? await savedMuse(data.manifest) : undefined;
        const drivePlan = previewDrive ? mobile ? "pc-only" : true : false;
        sendPage(id && !data ? 404 : 200, page(id, data, catalog, id && !data ? "このタスクの保存資料はまだありません。" : "",
          receipts, results ? { results } : undefined, source !== null && !mobile, drivePlan, planningInput, mobile));
      } else {
        const artifact = url.searchParams.get("artifact")!;
        if (!/^artifact-[a-f0-9]{64}$/.test(artifact)) { send(400, "資料IDを確認してください。"); return true; }
        const input = await service.input(id!, artifact, imagePreview, previewManifest ?? undefined);
        if (!input || imagePreview && !isBridgePng(input.path)) { send(404, "照合済みの資料が見つかりません。"); return true; }
        const disposition = imagePreview ? "inline" : "attachment";
        res.writeHead(200, { ...baseHeaders, "Content-Type": imagePreview ? "image/png" : "application/octet-stream", "Content-Length": input.data.length,
          "Content-Disposition": disposition + "; filename*=UTF-8''" + encodeURIComponent(basename(input.path)), "Content-Security-Policy": "sandbox",
          "Cross-Origin-Resource-Policy": "same-origin" });
        res.end(input.data);
      }
    } catch {
      const message = "保存内容を照合できません。ローカルで状態を確認してください。";
      if (isPage) sendPage(409, page(id, null, null, message)); else send(409, message);
    }
    return true;
  };
}
