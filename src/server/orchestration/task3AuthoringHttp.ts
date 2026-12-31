import { PublicationConflict } from "./task3TransferPublish.ts";
import { localPlanningOperator } from "./developmentIntake.ts";
import { EditOccupied } from "./workContinuity.ts";
import type { DevelopmentExecution } from "./developmentExecution.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import { task3OverviewQuery } from "../../shared/task3Planning.ts";
import { task3OperationView } from "../../shared/task3Operation.ts";
import type { Task3Authoring } from "./task3Authoring.ts";
import type { Task3DecisionAdvisory, Task3DecisionObserver } from "./task3DecisionShadow.ts";
import type { Task3ExecutionHost, Task3ExecutionView } from "./task3ExecutionHost.ts";
import { task3OverviewBody, task3OverviewFirstPaint, task3OverviewPageHtml, task3RecordedResultHtml, type Task3NavigationShortcut } from "./task3OverviewPage.ts";
import { task3PlanPageHtml } from "./task3PlanPage.ts";
import type { Task3PlanningService } from "./task3PlanningService.ts";
import { projectCompanionState, type Task3ProjectSnapshot } from "./task3ProjectSpace.ts";
import { task3WorkReturnCspHash } from "./task3WorkReturn.ts";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
type Service = Pick<Task3Authoring, "status" | "previewPreparation" | "confirmPreparation" | "previewApproval" | "confirm" | "register"> &
  Partial<Pick<Task3Authoring, "detail" | "projectRecord">>;
const actions = { "prepare-preview": "previewPreparation", "prepare-confirm": "confirmPreparation",
  "approval-preview": "previewApproval", confirm: "confirm", register: "register" } as const;
const resultActions = { start: "start", stop: "stop", reconcile: "reconcile", verify: "verify", accept: "accept", "apply-preview": "previewApplication",
  apply: "apply", "undo-preview": "previewUndo", undo: "undo" } as const;
function json(res: ServerResponse, status: number, value: unknown, filename?: string) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    ...(filename ? { "Content-Disposition": `attachment; filename="${filename}"` } : {}) });
  res.end(JSON.stringify(value));
}
function sameOrigin(req: IncomingMessage) {
  try { const origin = new URL(String(req.headers.origin)); return ["http:", "https:"].includes(origin.protocol) && origin.host === req.headers.host; } catch { return false; }
}
class RequestError extends Error { constructor(readonly status: number) { super("Invalid Task3 request"); } }
async function requestBody(req: IncomingMessage, keys: string[]) {
  if (typeof req.headers["content-type"] !== "string" || !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"])) throw new RequestError(415);
  let size = 0; const chunks: Buffer[] = [];
  for await (const chunk of req) { const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += bytes.length; if (size > 512) throw new RequestError(413); chunks.push(bytes); }
  let row: Record<string, unknown>;
  try { row = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new RequestError(400); }
  if (!row || typeof row !== "object" || Array.isArray(row) || Object.keys(row).sort().join() !== keys.join() ||
    keys.includes("expectedHash") && (typeof row.expectedHash !== "string" || !/^[0-9a-f]{64}$/.test(row.expectedHash))) throw new RequestError(400);
  return row;
}
async function body(req: IncomingMessage, hash: boolean) {
  const row = await requestBody(req, hash ? ["expectedHash"] : []);
  return hash ? row.expectedHash as string : "";
}
/** Dedicated authenticated HTTP surface. Browser data can select only approved IDs
 * and displayed decision digest, never paths, policy, profiles or receipts. */
export function createTask3AuthoringHttp(service: Service | null, auth: AuthConfig,
  execution: (Pick<Task3ExecutionHost, "status" | typeof resultActions[keyof typeof resultActions]> &
    Partial<Pick<Task3ExecutionHost, "pause" | "activity" | "liveOutput" | "readOnly" | "currentOperation" |
      "previewApplicationRecovery" | "confirmApplicationRecovery" | "publishLocal">>) | null = null,
  dotsReviews = false, fileBridge = false, observeDecision?: Task3DecisionObserver,
  planningOverview?: Task3PlanningService["overview"], development?: DevelopmentExecution) {
  const activity = new Map<string, { writing: boolean; generation: number; readers: number }>();
  // Only navigation and the time of its last observation survive a request.
  // A historical status never supplies the current view or a write decision.
  const shortcuts = new Map<string, Task3NavigationShortcut>();
  let writeGeneration = 0;
  const remember = (project: string, shortcut: Task3NavigationShortcut) => {
    if (!UUID.test(shortcut.id) || !UUID.test(shortcut.requestId)) return;
    const prior = shortcuts.get(project);
    if (!shortcut.lastCheck && prior?.id === shortcut.id && prior.requestId === shortcut.requestId)
      shortcut.lastCheck = prior.lastCheck;
    shortcuts.delete(project);
    if (shortcuts.size >= 20) shortcuts.delete(shortcuts.keys().next().value!);
    shortcuts.set(project, shortcut);
  };
  const withDecision = (view: Task3ExecutionView) => {
    if (!observeDecision) return view;
    let decisionShadow: Task3DecisionAdvisory;
    try { decisionShadow = observeDecision(view); }
    catch { decisionShadow = { status: "held" }; }
    return { ...view, decisionShadow };
  };
  const stateFor = (id: string) => {
    let state = activity.get(id);
    if (!state) { state = { writing: false, generation: 0, readers: 0 }; activity.set(id, state); }
    return state;
  };
  const release = (id: string, state: ReturnType<typeof stateFor>) => {
    if (!state.writing && !state.readers && activity.get(id) === state) activity.delete(id);
  };
  const observations = new Map<string, Promise<Task3ProjectSnapshot | null>>();
  function observeTask(id: string, independent = false): Promise<Task3ProjectSnapshot | null> {
    // Never wait on another request's storage lease from inside a turn audit.
    const reading = !independent && observations.get(id);
    if (reading) return reading;
    if (!service?.detail || !execution) return Promise.resolve(null);
    const state = stateFor(id);
    if (state.writing) return Promise.resolve(null);
    state.readers++;
    const generation = state.generation;
    const pending = service.detail(id, (taskId, display) => execution.status(taskId, display, false)).then(detail =>
      !state.writing && state.generation === generation && detail.contract.id === id
        ? { ...detail, observedAt: new Date().toISOString() } : null
    ).catch(() => null).finally(() => {
      if (!independent) observations.delete(id);
      state.readers--;
      release(id, state);
    });
    if (!independent) observations.set(id, pending);
    return pending;
  }
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    if (planningOverview && req.method === "GET" && url.pathname === "/" && !url.search) {
      res.writeHead(302, { Location: "/task-plans/v3", "Cache-Control": "no-store" }); res.end(); return true;
    }
    const page = url.pathname === "/task-plans/v3", root = "/api/task-plans/v3";
    if (!page && url.pathname !== root && !url.pathname.startsWith(root + "/")) return false;
    const id = page && [...url.searchParams.keys()].length === 1 && url.searchParams.has("id") ? url.searchParams.get("id") : null;
    const selection = page ? task3OverviewQuery(url.searchParams) : undefined;
    const cookie = parseCookie(req.headers.cookie, "ebi_auth");
    if (!auth.token || !cookie || !tokenMatches(cookie, auth.token)) {
      if (page && req.method === "GET" && (selection !== undefined || id && UUID.test(id))) {
        res.writeHead(302, { Location: "/login?returnTo=" + encodeURIComponent(url.pathname + url.search), "Cache-Control": "no-store" }); res.end();
      } else json(res, 401, { error: "ログインしてください。" }); return true;
    }
    if (req.method === "POST") writeGeneration++;
    if (page) {
      if (req.method !== "GET") json(res, 405, { error: "この操作は対応していません。" });
      else if (selection !== undefined) {
        const mobileHome=req.headers["x-negi-mobile-task-view"]==="1"&&!selection;
        const headers = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src ${task3WorkReturnCspHash}; base-uri 'none'; frame-ancestors 'none'; form-action 'none'` };
        let streamed = false;
        let lookahead: { id: string; requestId: string; generation: number; snapshot: Task3ProjectSnapshot | null } | undefined;
        let projectRead: Parameters<Task3PlanningService["overview"]>[3];
        let indexResult: Awaited<ReturnType<Task3PlanningService["overview"]>> | undefined;
        if (planningOverview && (mobileHome || selection && !selection.requestId)) {
          const index = await planningOverview().catch(() => undefined);
          if (res.destroyed) return true;
          if (index && mobileHome && !index.recent.length) indexResult = { ...index, tasks: [] };
          if (index && selection && !index.projects.some(row => row.id === selection.projectId)) indexResult = index;
          const first = !indexResult && index && task3OverviewFirstPaint(index, selection?.projectId, fileBridge, shortcuts);
          if (first) {
            res.writeHead(200, headers);
            res.write(first);
            streamed = true;
            const recent = selection && index?.recent.find(row => row.projectId === selection.projectId);
            const prior = recent && shortcuts.get(recent.projectId);
            const previousId = prior && prior.requestId === recent.requestId ? prior.id : undefined;
            let candidate: string | undefined;
            if (recent && service?.projectRecord) {
              const generation = writeGeneration;
              const record = await service.projectRecord(recent.projectId, recent.requestId).catch(() => null);
              if (res.destroyed) return true;
              if (record && record.projectId === recent.projectId && record.requestId === recent.requestId && UUID.test(record.id) &&
                  generation === writeGeneration && !activity.get(record.id)?.writing) {
                res.write(task3RecordedResultHtml(record, previousId === record.id));
                candidate = record.id;
              }
            }
            if (candidate && recent) {
              const id = candidate, generation = writeGeneration;
              projectRead = { id, projectId: recent.projectId, requestId: recent.requestId, read: async () => {
                if (res.destroyed || generation !== writeGeneration) return false;
                const snapshot = await observeTask(id, true);
                lookahead = { id, requestId: recent.requestId, generation, snapshot };
                return Boolean(snapshot?.execution);
              } };
            }
          }
        }
        const overview = indexResult ?? await planningOverview?.(selection?.projectId, selection?.requestId, mobileHome, projectRead).catch(() => undefined);
        if (res.destroyed) return true;
        const operation = execution?.currentOperation?.();
        let projectSnapshot: Task3ProjectSnapshot | null = null;
        const projectTask = selection && !selection.requestId && overview?.selected?.receipt?.drafts.find(task => UUID.test(task.id));
        const receipt = overview?.selected?.receipt;
        if (projectTask && receipt && selection && selection.projectId === overview?.selected?.projectId)
          remember(selection.projectId, { ...projectTask, requestId: receipt.requestId });
        if (mobileHome && overview) {
          for (const recent of overview.recent) {
            const task = overview.tasks?.find(item => item.projectId === recent.projectId && item.at === recent.at);
            if (task) remember(recent.projectId, { id: task.id, title: task.title, requestId: recent.requestId });
          }
        }
        if (projectTask && receipt && selection) {
          const observation = lookahead?.id === projectTask.id && lookahead.requestId === receipt.requestId &&
            lookahead.generation === writeGeneration ? lookahead.snapshot : await observeTask(projectTask.id);
          const source = observation?.contract.planningReceipt;
          if (observation && source?.projectId === selection.projectId && source.requestId === receipt.requestId &&
              (!observation.execution || observation.execution.id === projectTask.id && observation.execution.configSha256 === observation.contract.configSha256)) {
            projectSnapshot = observation;
            const state = projectCompanionState(observation);
            if (state.key !== "unknown") remember(selection.projectId, { ...projectTask, requestId: receipt.requestId,
              lastCheck: { at: observation.observedAt, label: state.label } });
          }
        }
        const status = overview && selection && !overview.selected ? 404 : 200;
        const result = task3OverviewPageHtml(selection, overview, operation, fileBridge, req.headers["x-negi-mobile-task-view"] !== "1",execution?.readOnly===true, projectSnapshot);
        if (!streamed) res.writeHead(status, headers);
        res.end(streamed ? task3OverviewBody(result) : result);
      }
      else if (!id || !UUID.test(id)) json(res, 400, { error: "契約案のIDを指定してください。" });
      else {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" });
        // The journal and checkout review can take seconds. Publish the saved
        // contract first; the page still checks the execution ID and digest.
        res.end(task3PlanPageHtml(id, dotsReviews, fileBridge, req.headers["x-negi-mobile-task-view"] === "1"));
      }
      return true;
    }
    const target = /^\/api\/task-plans\/v3\/([^/]+)\/(status|detail|operation|prepare-preview|prepare-confirm|approval-preview|confirm|register|execution|activity|live-output|trial-evidence|start-preview|step-preview|pause|start|stop|reconcile|verify|accept|apply-preview|apply|undo-preview|undo|publication|application-recovery-preview|application-recovery-confirm)$/.exec(url.pathname);
    if (!target || !UUID.test(target[1]!) || url.search && target[2] !== "activity") { json(res, 404, { error: "契約案がありません。" }); return true; }
    const operation = target[2]!, draftId = target[1]!;
    if (operation === "operation") {
      if (req.method !== "GET") { json(res, 405, { error: "この操作は対応していません。" }); return true; }
      try { json(res, 200, task3OperationView(draftId, execution?.currentOperation?.())); }
      catch { json(res, 503, { error: "現在の工程を取得できません。" }); }
      return true;
    }
    if (!service) { json(res, 503, { error: "新形式の契約確認は保留中です。保存状態を確認してください。" }); return true; }
    if (operation === "publication") {
      if (req.method !== "POST") { json(res, 405, {}); return true; }
      if (!sameOrigin(req) || !localPlanningOperator(req) || req.headers["x-negi-mobile-task-view"] === "1") {
        json(res, 403, {}); return true;
      }
      if (!development || !execution?.publishLocal || execution.readOnly) { json(res, 503, {}); return true; }
      try {
        const { operation: action, expectedHash } = await requestBody(req, ["expectedHash", "operation"]);
        if (action !== "publication" && action !== "commit" && action !== "remote" && action !== "push" && action !== "finish")
          throw new RequestError(400);
        const view = await service.status(draftId);
        if (view.id !== draftId) throw new RequestError(409);
        const pin = await development.publication(view);
        json(res, 200, await execution.publishLocal(pin, action, expectedHash as string));
      } catch (error) {
        if (error instanceof PublicationConflict) json(res, 409, {code:"publication-held", error:error.message});
        else json(res, error instanceof RequestError ? error.status : 409, { error: "反映結果と専用ブランチを照合してください。" });
      }
      return true;
    }
    if (operation === "application-recovery-preview" || operation === "application-recovery-confirm") {
      if (req.method !== "POST") { json(res, 405, { error: "この操作は対応していません。" }); return true; }
      if (!sameOrigin(req)) { json(res, 403, { error: "同じ画面から操作してください。" }); return true; }
      if (!execution?.previewApplicationRecovery || !execution.confirmApplicationRecovery) {
        json(res, 503, { error: "反映と取り消しの復旧は保留中です。" }); return true;
      }
      const preview = operation === "application-recovery-preview";
      try {
        const { kind, mode, expectedHash } = await requestBody(req, preview ? ["expectedHash", "kind"] : ["expectedHash", "kind", "mode"]);
        if ((kind !== "application" && kind !== "undo") || (!preview && mode !== "publication" && mode !== "native")) throw new RequestError(400);
        json(res, 200, preview ? await execution.previewApplicationRecovery(draftId, kind, expectedHash as string) :
          await execution.confirmApplicationRecovery(draftId, kind, mode as "publication" | "native", expectedHash as string));
      } catch (error) {
        json(res, error instanceof RequestError ? error.status : 409, { error: "復旧の結果を確認できません。状態を更新して照合してください。" });
      }
      return true;
    }
    if (operation === "trial-evidence") {
      if (req.method !== "GET") { json(res, 405, { error: "この操作は対応していません。" }); return true; }
      if (!execution) { json(res, 503, { error: "実行記録の確認は保留中です。" }); return true; }
      try {
        const { id, configSha256, review, application } = await execution.status(draftId);
        if (!review || id !== draftId) throw new Error("Task3 trial evidence unavailable");
        const { projectId, baseCommit, verificationSha256, outcome, verifiedAt, acceptedAt } = review.record;
        json(res, 200, {
          schema: "negi-task3-trial-evidence/1", taskId: id, projectId, baseCommit, configSha256,
          observedAt: new Date().toISOString(), reviewSha256: review.reviewSha256, changedFileCount: review.files.length,
          verification: { sha256: verificationSha256, outcome, recordedAt: verifiedAt, totalChecks: review.checks.length,
            passedChecks: review.checks.filter(check => check.passed).length },
          reviewAcceptanceRecordedAt: acceptedAt,
          application: application ? { operationId: application.operationId, status: application.application.status,
            holdReason: application.application.holdReason, undoStatus: application.undo.status } : null,
          pilot: { workClassification: "unclassified", ownerAcceptance: "unconfirmed" },
        }, `negi-task3-trial-${id}.json`);
      } catch { json(res, 409, { error: "固定検証の記録を確認できません。Taskの状態を更新してください。" }); }
      return true;
    }
    if (operation === "live-output") {
      if (req.method !== "GET") { json(res, 405, { error: "この操作は対応していません。" }); return true; }
      try { json(res, 200, execution?.liveOutput?.(draftId) ?? { id: draftId, status: "disabled" }); }
      catch { json(res, 409, { error: "実行中の出力を確認できません。" }); }
      return true;
    }
    if (operation === "activity") {
      if (req.method !== "GET") { json(res, 405, { error: "この操作は対応していません。" }); return true; }
      const step = url.searchParams.get("step");
      if (url.search && (url.searchParams.size !== 1 || !step || step.length > 256 || /[\x00-\x1f\x7f]/.test(step))) {
        json(res, 400, { error: "工程を指定してください。" }); return true;
      }
      if (!execution?.activity) { json(res, 503, { error: "実行記録の確認は保留中です。" }); return true; }
      try { json(res, 200, await execution.activity(draftId, step ?? undefined)); }
      catch { json(res, 409, { error: "署名済みの実行記録を確認できません。時間をおいて再取得してください。" }); }
      return true;
    }
    if (operation === "execution" || operation === "start-preview" || operation === "step-preview" || operation === "pause" || Object.hasOwn(resultActions, operation)) {
      if (req.method !== (operation === "execution" ? "GET" : "POST")) {
        json(res, 405, { error: "この操作は対応していません。" }); return true;
      }
      if (operation !== "execution" && !sameOrigin(req)) { json(res, 403, { error: "同じ画面から操作してください。" }); return true; }
      if (!execution) { json(res, 503, { error: "Task実行を開始できる接続がありません。" }); return true; }
      if (operation !== "execution" && execution.readOnly) { json(res, 503, { error: "Codex接続を利用できないため、結果の変更は保留中です。" }); return true; }
      try {
        if (operation === "execution") {
          json(res, 200, withDecision(await execution.status(draftId)));
        } else {
          const expected = await body(req, true);
          if(!development && (operation==="start-preview"||operation==="start") &&
            (await service.status(draftId)).officialReceiptSha256)throw Error("Official start gate unavailable");
          if (operation === "pause") {
            if (!execution.pause) throw Error("Pause unavailable");
            json(res,202,execution.pause(draftId,expected));
          } else if (operation === "start-preview" || operation==="step-preview") {
            if(operation==="step-preview" && !development)throw Error("Formal approval required");
            const saved = await execution.status(draftId, undefined, false);
            if (saved.id !== draftId || !saved.canStart || saved.configSha256 !== expected)
              throw Error("Task is not startable");
            json(res,200,development ? await development.preview(await service.status(draftId),expected,operation==="step-preview") : {formal:false});
          } else if (operation === "start" && development) {
            const approval = await development.authorize(await service.status(draftId),expected);
            json(res,202,await execution.start(draftId,approval.config,approval.consume,approval.singleStep));
          } else {
            const method = resultActions[operation as keyof typeof resultActions];
            json(res, method === "start" || method === "stop" || method === "verify" ? 202 : 200, await execution[method](draftId, expected));
          }
        }
      } catch (error) {
        if(error instanceof EditOccupied)json(res,409,{code:"scope-occupied",conflict:error.conflict});
        else json(res, error instanceof RequestError ? error.status : 409, { error: "元のTaskと実行状態を照合してください。" });
      }
      return true;
    }
    if (operation === "status" || operation === "detail") {
      if (req.method !== "GET") { json(res, 405, { error: "この操作は対応していません。" }); return true; }
      if (operation === "detail" && (!service.detail || !execution)) {
        json(res, 404, { error: "契約案の一括取得は利用できません。" }); return true;
      }
      const state = stateFor(draftId);
      if (state.writing) { json(res, 409, { error: "確認処理中です。完了後に状態を更新してください。" }); return true; }
      state.readers++; const generation = state.generation;
      try {
        const detail = operation === "detail" ? await service.detail!(draftId, execution!.status.bind(execution)) : null;
        const result = detail ?? await service.status(draftId);
        if (state.writing || state.generation !== generation) json(res, 409, { error: "確認中に保存状態が変わりました。処理の完了後に状態を更新してください。" });
        else json(res, 200, detail?.execution ? { ...detail, execution: withDecision(detail.execution) } : result);
      } catch { json(res, 409, { error: "元の契約案と保存状態を照合できません。記録を保持して確認してください。" }); }
      finally { state.readers--; release(draftId, state); }
      return true;
    }
    if (req.method !== "POST") { json(res, 405, { error: "この操作は対応していません。" }); return true; }
    if (!sameOrigin(req)) { json(res, 403, { error: "同じ画面から操作してください。" }); return true; }
    const state = stateFor(draftId);
    if (state.writing) { json(res, 409, { error: "確認処理中です。状態を更新してください。" }); return true; }
    state.writing = true; state.generation++;
    try {
      const method = actions[operation as keyof typeof actions], needsHash = !operation.endsWith("preview"), expected = await body(req, needsHash);
      json(res, 200, await service[method](draftId, expected));
    } catch (error) {
      const status = error instanceof RequestError ? error.status : 409;
      json(res, status, { error: status === 413 ? "送信内容が大きすぎます。" : status === 415 ? "JSON形式で送信してください。" : status === 400 ? "送信内容を確認してください。" : "保存結果を確認できません。同じ操作を再送せず、状態を更新してください。" });
    } finally { state.writing = false; release(draftId, state); }
    return true;
  };
}
