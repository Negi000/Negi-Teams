import type { IncomingMessage, ServerResponse } from "node:http";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import type { LocalTaskService } from "./taskService.ts";
import { isReviewRequestId } from "./humanReviewProof.ts";
import { taskPageHtml } from "./taskPage.ts";
import { taskApplicationPageHtml } from "./taskApplicationPage.ts";
import { taskApplicationRecoveryPageHtml } from "./taskApplicationRecoveryPage.ts";
import type { TaskOverview } from "../../shared/workspace.ts";
import { ConfigurationPendingError } from "./projectConfiguration.ts";
import { taskModelCorrectionPageHtml } from "./taskModelCorrectionPage.ts";

function json(res: ServerResponse, code: number, value: unknown) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}
function sameOrigin(req: IncomingMessage): boolean {
  try {
    const origin = typeof req.headers.origin === "string" ? new URL(req.headers.origin) : null;
    return Boolean(origin && ["http:", "https:"].includes(origin.protocol) && origin.host === req.headers.host);
  } catch { return false; }
}
async function body(req: IncomingMessage, limit = 4000): Promise<Record<string, unknown>> {
  if (!req.headers["content-type"]?.startsWith("application/json")) throw new Error("JSON required");
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error("Task request too large");
    chunks.push(Buffer.from(chunk));
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Task object required");
  return value as Record<string, unknown>;
}
export function createTaskHttp(service: LocalTaskService | null, auth: AuthConfig, authoring=false,integrations=false,fileBridge=false) {
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    if (!["/tasks", "/task-correction", "/task-application", "/task-application-recovery", "/api/tasks"].includes(url.pathname) && !url.pathname.startsWith("/api/tasks/")) return false;
    if (!service || !auth.token) { json(res, 503, { error: "Task実行は設定されていません。" }); return true; }
    const cookie = parseCookie(req.headers.cookie, "ebi_auth");
    if (!cookie || !tokenMatches(cookie, auth.token)) {
      if (["/tasks", "/task-correction", "/task-application", "/task-application-recovery"].includes(url.pathname) && req.method === "GET") {
        const run=url.searchParams.get("run"),validRun=run&&(url.pathname === "/tasks" ? /^[a-zA-Z0-9._-]{1,128}$/ : /^[a-zA-Z0-9._-]{1,100}$/).test(run);
        const requestId=url.searchParams.get("requestId");
        const correctionRequest=url.pathname === "/task-correction" && url.searchParams.getAll("requestId").length === 1 &&
          requestId && isReviewRequestId(requestId) && requestId === requestId.toLowerCase();
        const restoreOperationId=url.searchParams.get("restoreOperationId");
        const restoreOperation=correctionRequest && url.searchParams.getAll("restoreOperationId").length === 1 && restoreOperationId &&
          isReviewRequestId(restoreOperationId) && restoreOperationId === restoreOperationId.toLowerCase();
        const destination=validRun?url.pathname+"?run="+run+(correctionRequest?"&requestId="+requestId+(restoreOperation?"&restoreOperationId="+restoreOperationId:""):""):url.pathname;
        res.writeHead(302, { Location: "/login?returnTo="+encodeURIComponent(destination), "Cache-Control": "no-store" }); res.end();
      } else json(res, 401, { error: "ログインしてからTaskを開いてください。" });
      return true;
    }
    if (["/tasks", "/task-correction", "/task-application", "/task-application-recovery"].includes(url.pathname) && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" });
      res.end(url.pathname === "/tasks" ? taskPageHtml(authoring,integrations,fileBridge) : url.pathname === "/task-correction" ? taskModelCorrectionPageHtml() :
        url.pathname === "/task-application" ? taskApplicationPageHtml() : taskApplicationRecoveryPageHtml()); return true;
    }
    if (url.pathname === "/api/tasks/capacity/summary") {
      if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
      try { json(res, 200, await service.capacitySnapshot()); }
      catch { json(res, 503, { error: "実行枠の状態を読み取れません。" }); }
      return true;
    }
    if (url.pathname === "/api/tasks/results/summary") {
      if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
      try { json(res, 200, (await service.resultNotifications()).slice(0, 20)); }
      catch { json(res, 503, { error: "結果通知を読み取れません。Taskの現在の状態を確認してください。" }); }
      return true;
    }
    if (url.pathname === "/api/tasks" && req.method === "GET") {
      if (url.searchParams.get("summary") !== "1") { json(res, 200, service.list()); return true; }
      const items = service.list(), views: TaskOverview[] = [];
      // Keep read/check concurrency bounded even for a full 100-run catalog.
      for (let offset = 0; offset < items.length; offset += 6) {
        views.push(...await Promise.all(items.slice(offset, offset + 6).map(async (item): Promise<TaskOverview> => {
          try {
            const v = await service.snapshot(item.id);
            return { id: v.id, title: v.title, project: v.project, status: v.status, canStart: v.canStart,
              live: v.live, ...("completionPending" in v ? { completionPending: v.completionPending } : {}),
              reviewId: v.reviewId, approvalCount: v.approvals.length,
              resultRevisionCount: v.resultRevisionCount, error: v.error };
          } catch {
            return { ...item, project: null, status: "unknown", canStart: false, live: false, reviewId: null,
              approvalCount: 0, resultRevisionCount: 0, error: "現在の状態を読み取れません。詳細を確認してください。" };
          }
        })));
      }
      json(res, 200, views); return true;
    }
    const restoration = url.pathname.match(/^\/api\/tasks\/([a-zA-Z0-9._-]{1,100})\/model-correction-restore(-preview|-start|-resume|-cancel)?$/);
    if (restoration) {
      try {
        const id = restoration[1], action = restoration[2] ?? "";
        if (["", "-preview"].includes(action)) {
          if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
          const requestId = url.searchParams.get("requestId"), operationId = url.searchParams.get("operationId");
          if ([...url.searchParams.keys()].some(key => !["requestId", "operationId"].includes(key) || url.searchParams.getAll(key).length !== 1) ||
            !isReviewRequestId(requestId) || requestId !== requestId.toLowerCase() ||
            operationId !== null && (!isReviewRequestId(operationId) || operationId !== operationId.toLowerCase()) ||
            action === "-preview" && operationId !== null) throw Error("Restore query invalid");
          json(res, 200, await (action === "-preview" ? service.modelCorrectionRestorePreview(id, requestId) :
            service.modelCorrectionRestoreState(id, requestId, operationId ?? undefined))); return true;
        }
        if (req.method !== "POST") { json(res, 405, { error: "Method not allowed" }); return true; }
        if (!sameOrigin(req)) { json(res, 403, { error: "同じ画面から操作してください。" }); return true; }
        if (url.searchParams.size !== 0) throw Error("Restore action query invalid");
        const input = await body(req), fields = action === "-start" ? ["requestId", "operationId", "previewSha256"] : ["requestId", "operationId"];
        if (Object.keys(input).sort().join() !== fields.sort().join() || !isReviewRequestId(input.requestId) || input.requestId !== input.requestId.toLowerCase() ||
          !isReviewRequestId(input.operationId) || input.operationId !== input.operationId.toLowerCase() ||
          action === "-start" && (typeof input.previewSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.previewSha256))) throw Error("Restore action invalid");
        const result = action === "-start" ? await service.startModelCorrectionRestore(id, input.requestId as string, input.operationId as string, input.previewSha256 as string) :
          action === "-resume" ? await service.resumeModelCorrectionRestore(id, input.requestId as string, input.operationId as string) :
            await service.cancelModelCorrectionRestore(id, input.requestId as string, input.operationId as string);
        json(res, action === "-cancel" ? 200 : 202, result);
      } catch { json(res, 409, { error: "復元操作を確定できませんでした。再送せず、状態を更新して確認してください。" }); }
      return true;
    }
    const correction = url.pathname.match(/^\/api\/tasks\/([a-zA-Z0-9._-]{1,100})\/model-correction(-preview|-adoption-preview|-start|-resume|-stop|-adopt)?$/);
    if (correction) {
      try {
        const id = correction[1], action = correction[2] ?? "";
        if (["", "-preview", "-adoption-preview"].includes(action)) {
          if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
          const requestId = url.searchParams.get("requestId");
          if (action === "-preview" ? url.searchParams.size !== 0 :
            url.searchParams.size > 1 || url.searchParams.size === 1 && (!isReviewRequestId(requestId) || requestId !== requestId.toLowerCase()) ||
            action === "-adoption-preview" && !requestId) throw Error("Correction query invalid");
          json(res, 200, await (action === "-preview" ? service.modelCorrectionPreview(id) : action === "-adoption-preview" ?
            service.modelCorrectionAdoptionPreview(id, requestId!) : service.modelCorrectionState(id, requestId ?? undefined)));
          return true;
        }
        if (req.method !== "POST") { json(res, 405, { error: "Method not allowed" }); return true; }
        if (!sameOrigin(req)) { json(res, 403, { error: "同じ画面から操作してください。" }); return true; }
        if (url.searchParams.size !== 0) throw Error("Correction action query invalid");
        const input = await body(req), fields = action === "-start" ? ["requestId", "sourceSha256"] : action === "-adopt" ? ["requestId", "previewSha256"] : ["requestId"];
        if (Object.keys(input).sort().join() !== fields.sort().join() || !isReviewRequestId(input.requestId) ||
          input.requestId !== input.requestId.toLowerCase() || fields.length === 2 && (typeof input[fields.find(key => key !== "requestId")!] !== "string" ||
            !/^[a-f0-9]{64}$/.test(input[fields.find(key => key !== "requestId")!] as string))) throw Error("Correction action invalid");
        const requestId = input.requestId as string;
        const result = action === "-start" ? await service.startModelCorrection(id, requestId, input.sourceSha256 as string) :
          action === "-resume" ? await service.resumeModelCorrection(id, requestId) : action === "-stop" ? await service.stopModelCorrection(id, requestId) :
            await service.adoptModelCorrection(id, requestId, input.previewSha256 as string);
        json(res, action === "-start" || action === "-resume" ? 202 : 200, result);
      } catch { json(res, 409, { error: "部分修正を確定できませんでした。再送せず、状態を更新して確認してください。" }); }
      return true;
    }
    const match = url.pathname.match(/^\/api\/tasks\/([a-zA-Z0-9._-]+)(?:\/(start|stop|approval|inspect-reconciliation|close-reconciliation|inspect-preflight|close-preflight|revision-candidates|abandon-revision-candidate|revision-publication-repairs|repair-revision-publication|owner-recovery|recover-owner|application-preview|application-publications|recover-application-publication|application-native-recovery-preview|recover-application-native|application-actions|application-action|application-undo-preview|apply-application|undo-application))?$/);
    if (!match) { json(res, 404, { error: "Taskがありません。" }); return true; }
    try {
      if (!match[2] && req.method === "GET") { json(res, 200, await service.snapshot(match[1])); return true; }
      if (match[2] === "application-actions") {
        if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
        if (url.searchParams.size !== 0) throw Error("Application history input invalid");
        json(res, 200, await service.applicationActions(match[1])); return true;
      }
      if (["application-action", "application-undo-preview"].includes(match[2])) {
        if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
        const operationId = url.searchParams.get("operationId");
        if (url.searchParams.size !== 1 || !isReviewRequestId(operationId) || operationId !== operationId.toLowerCase()) throw Error("Application operation invalid");
        json(res, 200, await (match[2] === "application-action" ? service.applicationAction(match[1], operationId) : service.applicationUndoPreview(match[1], operationId))); return true;
      }
      if (match[2] === "application-preview") {
        if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
        if (url.searchParams.size !== 0) throw Error("Application preview query is not accepted");
        json(res, 200, await service.applicationPreview(match[1])); return true;
      }
      if (match[2] === "application-publications") {
        if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
        const offset = url.searchParams.get("offset") ?? "0", catalog = url.searchParams.get("catalogSha256");
        if ([...url.searchParams.keys()].some(key => !["offset", "catalogSha256"].includes(key)) ||
          [...url.searchParams.keys()].some(key => url.searchParams.getAll(key).length !== 1) ||
          !/^(0|[1-9][0-9]?)$/.test(offset) || catalog !== null && !/^[a-f0-9]{64}$/.test(catalog)) throw Error("Application publication page invalid");
        json(res, 200, await service.applicationPublications(match[1], Number(offset), catalog ?? undefined)); return true;
      }
      if(match[2]==="application-native-recovery-preview") {
        if(req.method!=="GET"){json(res,405,{error:"Method not allowed"});return true}
        const operationId=url.searchParams.get("operationId"),kind=url.searchParams.get("kind");
        if([...url.searchParams.keys()].sort().join(",")!=="kind,operationId"||url.searchParams.getAll("operationId").length!==1||url.searchParams.getAll("kind").length!==1||!isReviewRequestId(operationId)||operationId!==operationId.toLowerCase()||!["application","undo"].includes(kind!))throw Error("Native recovery preview input invalid");
        json(res,200,await service.applicationNativeRecoveryPreview(match[1],operationId,kind as "application"|"undo"));return true;
      }
      if (match[2] === "owner-recovery") {
        if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
        if (url.searchParams.size !== 0) throw Error("Owner recovery preview query is not accepted");
        json(res, 200, await service.ownerRecovery(match[1])); return true;
      }
      if (match[2] === "revision-publication-repairs") {
        if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
        const offset = url.searchParams.get("offset") ?? "0", catalogSha256 = url.searchParams.get("catalogSha256");
        if ([...url.searchParams.keys()].some(key => !["offset", "catalogSha256"].includes(key)) ||
          [...url.searchParams.keys()].some(key => url.searchParams.getAll(key).length !== 1) ||
          !/^(0|[1-9][0-9]?)$/.test(offset) || catalogSha256 !== null && !/^[0-9a-f]{64}$/.test(catalogSha256))
          throw Error("Publication repair page identity invalid");
        json(res, 200, await service.revisionPublicationRepairs(match[1], Number(offset), catalogSha256 ?? undefined)); return true;
      }
      if (match[2] === "revision-candidates") {
        if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
        const configSha256 = url.searchParams.get("configSha256"), offset = url.searchParams.get("offset") ?? "0",
          catalogSha256 = url.searchParams.get("catalogSha256");
        if ([...url.searchParams.keys()].some(key => !["configSha256", "offset", "catalogSha256"].includes(key)) ||
          [...url.searchParams.keys()].some(key => url.searchParams.getAll(key).length !== 1) ||
          !configSha256 || !/^[0-9a-f]{64}$/.test(configSha256) || !/^(0|[1-9][0-9]?)$/.test(offset) ||
          catalogSha256 !== null && !/^[0-9a-f]{64}$/.test(catalogSha256)) throw Error("Candidate page identity invalid");
        json(res, 200, await service.revisionCandidates(match[1], configSha256, Number(offset), catalogSha256 ?? undefined)); return true;
      }
      if (req.method !== "POST" || !match[2]) { json(res, 405, { error: "Method not allowed" }); return true; }
      if (!sameOrigin(req)) { json(res, 403, { error: "同じ画面から操作してください。" }); return true; }
      const input = await body(req, match[2] === "abandon-revision-candidate" ? 16_000 : 4000);
      if (["apply-application", "undo-application"].includes(match[2])) {
        if (url.searchParams.size !== 0 || Object.keys(input).sort().join(",") !== "configSha256,operationId,previewSha256" ||
          typeof input.configSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.configSha256) ||
          !isReviewRequestId(input.operationId) || input.operationId !== input.operationId.toLowerCase() ||
          typeof input.previewSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.previewSha256)) throw Error("Application action input invalid");
        json(res, 200, await (match[2] === "apply-application" ? service.applyApplicationRequest(match[1], input.configSha256, input.operationId, input.previewSha256) :
          service.undoApplicationRequest(match[1], input.configSha256, input.operationId, input.previewSha256))); return true;
      }
      if (match[2] === "recover-application-publication"||match[2]==="recover-application-native") {
        if (url.searchParams.size !== 0 || Object.keys(input).sort().join(",") !== "configSha256,kind,operationId,previewSha256" ||
          typeof input.configSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.configSha256) ||
          !isReviewRequestId(input.operationId) || input.operationId !== input.operationId.toLowerCase() ||
          !["application", "undo"].includes(input.kind as string) || typeof input.previewSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.previewSha256))
          throw Error("Application publication input invalid");
        json(res, 200, await (match[2]==="recover-application-native"?service.recoverApplicationNativeRequest(match[1],input.configSha256,input.operationId,input.kind as "application"|"undo",input.previewSha256):service.recoverApplicationPublicationRequest(match[1], input.configSha256, input.operationId,
          input.kind as "application" | "undo", input.previewSha256))); return true;
      }
      if (match[2] === "recover-owner") {
        if (url.searchParams.size !== 0 || Object.keys(input).sort().join(",") !== "configSha256,sourceSha256" ||
          typeof input.configSha256 !== "string" || !/^[0-9a-f]{64}$/.test(input.configSha256) ||
          typeof input.sourceSha256 !== "string" || !/^[0-9a-f]{64}$/.test(input.sourceSha256))
          throw Error("Owner recovery input invalid");
        json(res, 200, await service.recoverOwnerRequest(match[1], input.configSha256, input.sourceSha256)); return true;
      }
      if (match[2] === "repair-revision-publication") {
        if (url.searchParams.size !== 0 || Object.keys(input).sort().join(",") !== "adoptionRequestId,configSha256,previewSha256" ||
          typeof input.configSha256 !== "string" || !/^[0-9a-f]{64}$/.test(input.configSha256) ||
          !isReviewRequestId(input.adoptionRequestId) || input.adoptionRequestId !== input.adoptionRequestId.toLowerCase() ||
          typeof input.previewSha256 !== "string" || !/^[0-9a-f]{64}$/.test(input.previewSha256)) throw Error("Publication repair input invalid");
        json(res, 200, await service.repairRevisionPublicationRequest(match[1], input.configSha256, input.adoptionRequestId, input.previewSha256)); return true;
      }
      if (match[2] === "abandon-revision-candidate") {
        if (url.searchParams.size !== 0 || Object.keys(input).sort().join(",") !== "candidateId,configSha256,reason" ||
          typeof input.configSha256 !== "string" || !/^[0-9a-f]{64}$/.test(input.configSha256) ||
          !isReviewRequestId(input.candidateId) || input.candidateId !== input.candidateId.toLowerCase() ||
          typeof input.reason !== "string" || !input.reason.trim() || input.reason.trim().length > 2000 || input.reason.includes("\0"))
          throw Error("Candidate abandonment input invalid");
        const result = await service.abandonRevisionCandidateRequest(match[1], input.configSha256, input.candidateId, input.reason);
        json(res, 200, { candidateId: result.requestId, status: result.status, revision: result.revision,
          checkAttempt: result.checkAttempt, reason: result.reason }); return true;
      }
      if (!isReviewRequestId(input.requestId) || typeof input.configSha256 !== "string" ||
          !/^[0-9a-f]{64}$/i.test(input.configSha256)) throw new Error("Task identity invalid");
      if(match[2]==="inspect-reconciliation"||match[2]==="inspect-preflight"){
        if(Object.keys(input).length!==2)throw Error("Unexpected Task inspection input");
        json(res,200,await (match[2]==="inspect-preflight"?service.inspectPreflight(match[1],input.configSha256,input.requestId):
          service.inspectReconciliation(match[1],input.configSha256,input.requestId)));return true;
      }
      if(match[2]==="close-reconciliation"||match[2]==="close-preflight"){
        if(Object.keys(input).length!==4||!isReviewRequestId(input.inspectionId)||typeof input.dossierSha256!=="string"||
          !/^[0-9a-f]{64}$/.test(input.dossierSha256))throw Error("Task close input invalid");
        json(res,200,await (match[2]==="close-preflight"?service.closePreflight(match[1],input.configSha256,input.requestId,input.inspectionId,input.dossierSha256):
          service.closeReconciliation(match[1],input.configSha256,input.requestId,input.inspectionId,input.dossierSha256)));return true;
      }
      if (match[2] === "approval" && (typeof input.approvalId !== "string" ||
          typeof input.approvalSha256 !== "string" || !/^[0-9a-f]{64}$/i.test(input.approvalSha256) ||
          !["allow", "deny"].includes(input.decision as string))) throw new Error("Operation approval target invalid");
      const result = match[2] === "start" ? await service.start(match[1], input.configSha256, input.requestId) :
        match[2] === "stop" ? await service.stop(match[1], input.configSha256) :
          await service.decideApproval(match[1], input.configSha256, input.requestId,
            input.approvalId as string, input.approvalSha256 as string, input.decision as "allow" | "deny");
      json(res, 200, result);
    } catch(e) { json(res, 409, { error: e instanceof ConfigurationPendingError?e.message:"操作を確定できませんでした。再実行せず、画面を更新して現在の作業を確認してください。" }); }
    return true;
  };
}
