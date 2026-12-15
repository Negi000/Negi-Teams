import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { material3BootScript, negiPageStart } from "../../shared/material3.ts";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import { bridgeId } from "./fileBridge.ts";
import type { DotsVerdict, FileBridgeDotsResults } from "./fileBridgeDotsResults.ts";
import { task3DotsIdPattern } from "./task3DotsReview.ts";

const path = "/dots-reviews";
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };
const bootHash = createHash("sha256").update(material3BootScript).digest("base64");
const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const labels: Record<DotsVerdict, string> = { accepted: "受入推奨", changes_requested: "修正を希望", needs_human_decision: "Ownerの判断が必要", insufficient_evidence: "証拠が不足" };

function page(taskId: string, result: Awaited<ReturnType<FileBridgeDotsResults["overview"]>>) {
  const id = encodeURIComponent(taskId);
  return negiPageStart("Dotsのレビュー記録", "review") + `<style>
    .dots-record{margin:16px 0;padding:clamp(14px,4vw,26px);overflow-wrap:anywhere;min-width:0}
    .dots-note{white-space:pre-wrap;overflow-wrap:anywhere}.dots-refs{padding-left:1.25rem}
    </style><h1>Dotsのレビュー記録</h1><p>タスク ${escape(taskId)}</p>
    <p>依頼した版と返答の履歴を確認できます。Ownerによる成果の受入と反映はTask画面で行います。</p>
    <p><a href="/file-bridge?task=${id}">File Bridgeの資料</a>${task3DotsIdPattern.test(taskId) ? ` · <a href="/task-plans/v3?id=${id}">Task3の実行と受入</a>` : ""}</p>
    ${result.needsCheck ? "<p role=\"status\">確認が必要なレビュー記録があります。</p>" : ""}
    <section class="dots-record md-surface-tonal" aria-labelledby="dots-requests">
      <h2 id="dots-requests">レビュー依頼の状況</h2>
      <p><a href="${path}?task=${id}">最新の状態を確認</a></p>
      ${result.requests.length ? `<ul class="dots-refs">${result.requests.map(request => `<li>
        <strong>${request.status === "REVIEW_RECORDED" ? "返答あり" : request.status === "REVIEW_PENDING" ? "Dotsの返答待ち" : "記録の確認が必要"}</strong>
        <code>${request.status}</code> · 依頼日時 <time datetime="${request.recorded_at}">${request.recorded_at}</time>
        ${request.response ? `<a href="#dots-result-${request.response.id}">${labels[request.response.verdict]}の詳細</a>` : ""}
        <details><summary>依頼した版</summary><p>パッケージ SHA-256 <code>${request.package_sha256}</code></p></details>
      </li>`).join("")}</ul>` : `<p>${result.needsCheck ? "レビュー依頼の有無を確認できません。" : "保存されたレビュー依頼はありません。"}</p>`}
      ${result.requests.some(request => request.status === "REVIEW_PENDING") ? "<p>依頼はローカルに保存済みです。Dotsでの受信は別に確認してください。</p>" : ""}
    </section>
    ${result.entries.length ? result.entries.map(entry => `<section class="dots-record md-surface-tonal" aria-labelledby="dots-result-${entry.id}">
      <h2 id="dots-result-${entry.id}">${labels[entry.submission.verdict]}</h2>
      <p><time datetime="${escape(entry.recorded_at)}">${escape(entry.recorded_at)}</time> · ローカルMCPから提出</p>
      <p class="dots-note">${escape(entry.submission.summary)}</p>
      ${entry.submission.issues.length ? `<h3>指摘</h3><ul class="dots-refs">${entry.submission.issues.map(item => `<li class="dots-note">${escape(item)}</li>`).join("")}</ul>` : ""}
      <details><summary>対象の版と証拠</summary><dl><dt>パッケージ SHA-256</dt><dd><code>${entry.package_sha256}</code></dd>
      ${entry.anchors.review_sha256 ? `<dt>Task3レビュー SHA-256</dt><dd><code>${entry.anchors.review_sha256}</code></dd>` : ""}
      ${entry.anchors.manifest_sha256 ? `<dt>資料manifest SHA-256</dt><dd><code>${entry.anchors.manifest_sha256}</code></dd>` : ""}</dl>
      <ul class="dots-refs">${entry.submission.evidence_refs.map(ref => `<li><code>${escape(ref)}</code></li>`).join("")}</ul></details></section>`).join("") : "<p>保存されたレビュー結果はありません。</p>"}</main></div></body></html>`;
}

export function createDotsReviewResultsHttp(store: Pick<FileBridgeDotsResults, "overview"> | null, auth: AuthConfig) {
  return async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    if (!store || url.pathname !== path) return false;
    const send = (status: number, text: string) => { res.writeHead(status, { ...headers, "Content-Type": "text/plain; charset=utf-8" }); res.end(text); };
    let id: string | null = null;
    try { if ([...url.searchParams.keys()].join() === "task") id = bridgeId(url.searchParams.get("task")); } catch { /* Invalid IDs have no data access. */ }
    const cookie = parseCookie(req.headers.cookie, "ebi_auth");
    if (!auth.token || !cookie || !tokenMatches(cookie, auth.token)) {
      if (req.method === "GET" && id) {
        res.writeHead(302, { ...headers, Location: `/login?returnTo=${encodeURIComponent(`${path}?task=${id}`)}` }); res.end();
      } else send(401, "ログインしてください。");
      return true;
    }
    if (req.method !== "GET") { send(405, "この画面は読み取り専用です。"); return true; }
    if (!id) { send(400, "タスクIDを確認してください。"); return true; }
    const result = await store.overview(id).catch(() => ({ entries: [], requests: [], needsCheck: true }));
    res.writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'sha256-${bootHash}'; frame-ancestors 'none'; base-uri 'none'` });
    res.end(page(id, result));
    return true;
  };
}
