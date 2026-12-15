import { createHash, createHmac, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { material3BootScript, negiPageStart } from "../../shared/material3.ts";
import { task3FileBridgeFormBytes, task3FileBridgeObjectiveBytes, task3FileBridgePath, task3FileBridgeTask } from "../../shared/task3FileBridge.ts";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import { Task3BridgeCapacityError, type TransferService, type Task3BridgeSelection } from "./fileBridge.ts";
import { task3DotsFileId, type Task3DotsEvidence, type Task3DotsSource } from "./task3DotsReview.ts";

type Bridge = Pick<TransferService, "task3Candidates" | "planTask3" | "saveTask3">;
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const hash = /^[a-f0-9]{64}$/;
const boot = createHash("sha256").update(material3BootScript).digest("base64");
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" };
const taskPath = (id: string) => task3FileBridgePath + "?task=" + id;
const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escape(value)}">`;
const start = (id: string, body: string) => negiPageStart("Task3の成果を資料化", "task") + `<style>.task3-bridge{max-width:900px}.task3-bridge p,.task3-bridge li,.task3-bridge code{overflow-wrap:anywhere}.task3-bridge textarea{box-sizing:border-box;width:100%;min-height:112px;font:inherit}.task3-bridge pre{white-space:pre-wrap;overflow-wrap:anywhere}.task3-bridge li{margin:16px 0}.task3-bridge label{display:block}</style>
  <div class="task3-bridge"><h1>Task3の成果を資料化</h1><p><a href="/task-plans/v3?id=${id}">元のTaskへ戻る</a></p>
  <p>照合済みの成果から、Museへ渡す資料を選びます。保存先はローカルとMock Driveです。実Driveへの送信は別に確認・承認します。</p>${body}</div></main></div></body></html>`;
const lineage = (e: Task3DotsEvidence) => `<details><summary>元Taskとレビューの出典</summary><p>元Task <code>${escape(e.taskId)}</code><br>設定SHA-256 <code>${escape(e.configSha256)}</code><br>レビューSHA-256 <code>${escape(e.reviewSha256)}</code></p></details>`;
function fields(e: Task3DotsEvidence, selection?: Task3BridgeSelection) {
  return hidden("config", e.configSha256) + hidden("review", e.reviewSha256) + (selection ?
    hidden("objective", selection.objective) + selection.fileIds.map(id => hidden("file", id)).join("") : "");
}
class FormError extends Error { constructor(readonly status: number) { super("Task3 bridge form invalid"); } }
async function form(req: IncomingMessage) {
  if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers["content-type"] ?? "")) throw new FormError(415);
  if (Number(req.headers["content-length"]) > task3FileBridgeFormBytes) throw new FormError(413);
  const parts: Buffer[] = []; let size = 0;
  for await (const part of req.iterator({ destroyOnReturn: false })) { const bytes = Buffer.from(part); if ((size += bytes.length) > task3FileBridgeFormBytes) throw new FormError(413); parts.push(bytes); }
  let params: URLSearchParams;
  try { const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)); decodeURIComponent(raw); params = new URLSearchParams(raw); }
  catch { throw new FormError(400); }
  if ([...params.keys()].some(key => !["config", "review", "objective", "file", "approval"].includes(key)) ||
    ["config", "review", "objective"].some(key => params.getAll(key).length !== 1) || params.getAll("approval").length > 1) throw new FormError(400);
  const config = params.get("config")!, review = params.get("review")!, objective = params.get("objective")!, fileIds = params.getAll("file"), approval = params.get("approval");
  if (!hash.test(config) || !hash.test(review) || !objective.trim() || Buffer.byteLength(objective) > task3FileBridgeObjectiveBytes ||
    fileIds.length < 1 || fileIds.length > 10 || new Set(fileIds).size !== fileIds.length || !fileIds.every(id => hash.test(id)) ||
    approval !== null && !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(approval)) throw new FormError(400);
  return { config, review, selection: { objective, fileIds }, approval };
}

/** Original signed-review source only. HTTP supplies IDs and pinned digests,
 * never checkout paths, raw result bytes or an alternate provider. */
export function createTask3FileBridgeHttp(bridge: Bridge | null, source: Task3DotsSource | null, auth: AuthConfig) {
  const key = randomBytes(32), sign = (scope: string) => createHmac("sha256", key).update("negi-task3-file-bridge-preview/1\0").update(scope).digest("hex");
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    if (url.pathname !== task3FileBridgePath || !bridge || !source) return false;
    const id = url.searchParams.size === 1 && task3FileBridgeTask(url.searchParams.get("task")) ? url.searchParams.get("task")! : null;
    const text = (status: number, message: string) => { res.writeHead(status, { ...headers, "Content-Type": "text/plain; charset=utf-8" }); res.end(message); };
    const page = (status: number, content: string) => { res.writeHead(status, { ...headers, "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'sha256-${boot}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` }); res.end(start(id!, content)); };
    const cookie = parseCookie(req.headers.cookie, "ebi_auth");
    if (!auth.token || !cookie || !tokenMatches(cookie, auth.token)) {
      if (req.method === "GET" && id) { res.writeHead(302, { ...headers, Location: "/login?returnTo=" + encodeURIComponent(taskPath(id)) }); res.end(); }
      else text(401, "ログインしてください。");
      return true;
    }
    if (!id) { text(400, "Task3のIDを確認してください。"); return true; }
    if (req.method !== "GET" && req.method !== "POST") { text(405, "この操作は対応していません。"); return true; }
    if (req.method === "POST") {
      try { const supplied = req.headers.origin, origin = new URL(supplied ?? ""); if (origin.origin !== supplied ||
        !["http:", "https:"].includes(origin.protocol) || origin.host !== req.headers.host) throw Error(); }
      catch { text(403, "同じ画面から操作してください。"); return true; }
    }
    try {
      const submitted = req.method === "POST" ? await form(req) : null;
      const e = await source(id, submitted?.config, submitted?.review);
      if (e.taskId !== id || submitted && (e.configSha256 !== submitted.config || e.reviewSha256 !== submitted.review)) throw Error("Original review differs");
      if (!submitted) {
        const available = bridge.task3Candidates(e);
        page(200, lineage(e) + `<form method="post" action="${taskPath(id)}">${fields(e)}<h2>資料に含める成果</h2>
          <ul>${available.map(file => `<li>${file.available ? `<label><input type="checkbox" name="file" value="${file.id}"> ${escape(file.path)} · ${file.bytes} B</label><details><summary>SHA-256を確認</summary><code>${file.sha256}</code></details>` :
            `${escape(file.path)} <span>（保護対象・非テキスト・完全な成果未取得のため選択不可）</span>`}</li>`).join("")}</ul>
          <label for="task3-bridge-objective">調査の依頼内容</label><textarea id="task3-bridge-objective" name="objective" maxlength="${task3FileBridgeObjectiveBytes}" required>選択した成果を独立に解析し、根拠と未解決項目を報告してください。</textarea>
          <button type="submit" class="md-primary"${available.some(file => file.available) ? "" : " disabled"}>資料の内容を確認</button></form>`);
      } else if (!submitted.approval) {
        const plan = await bridge.planTask3(e, submitted.selection);
        const selected = submitted.selection.fileIds.map(id => ({ path: e.files.find(file => task3DotsFileId(file.path) === id)!.path,
          artifact: plan.manifest.artifacts.find(file => file.source_path === "task3/" + id + ".txt")! }));
        page(200, lineage(e) + `<h2>保存内容の確認</h2><p>選択した成果 ${selected.length}件を資料にします。</p>
          <p>元のファイル名・入力SHA-256・レビューの出典を依頼書に固定します。元Taskの受入や反映は行いません。</p>
          <ul>${selected.map(file => `<li><strong>${escape(file.path)}</strong> · ${file.artifact.bytes} B<details><summary>資料名とSHA-256を確認</summary><p>${file.artifact.source_path}<br><code>${file.artifact.sha256}</code></p></details></li>`).join("")}</ul>
          <details><summary>依頼書と出典を確認</summary><pre>${escape(plan.instructions)}</pre></details>
          <form method="post" action="${taskPath(id)}">${fields(e, submitted.selection)}${hidden("approval", plan.scopeSha256 + "." + sign(plan.scopeSha256))}
          <button type="submit" class="md-primary">この成果を資料として保存</button></form><p><a href="${taskPath(id)}">選び直す</a></p>`);
      } else {
        const [scope, proof] = submitted.approval.split(".");
        if (!scope || !proof || !tokenMatches(proof, sign(scope))) throw Error("Preview confirmation unavailable");
        const saved = await bridge.saveTask3(e, submitted.selection, scope);
        if (!saved) throw Error("Saved package unavailable");
        page(200, lineage(e) + `<h2>資料を保存しました</h2><p>照合済み成果の固定snapshotをLocal/Mock Driveへ保存しました。実Driveには送信していません。</p>
          <p><a class="md-button md-primary" href="/file-bridge?task=${saved.manifest.task_id}">保存済み資料を開く</a></p>`);
      }
    } catch (error) {
      const message = error instanceof Task3BridgeCapacityError ? error.message : "成果と確認内容を照合できませんでした。元のレビューと資料の保存状況を確認してください。自動再送はしていません。";
      page(error instanceof FormError ? error.status : 409, `<p role="alert">${escape(message)}</p><p><a href="${taskPath(id)}">成果を読み直す</a></p>`);
    }
    return true;
  };
}
