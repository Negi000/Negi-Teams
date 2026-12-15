import type { IncomingMessage, ServerResponse } from "node:http";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import type { VersionedTaskAuthoring, TaskImplementerOverride } from "./versionedTaskAuthoring.ts";
import { versionedTaskPlanPageHtml } from "./versionedTaskPlanPage.ts";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const API_ROOT = "/api/task-plans/v2";
const PAGE_PATH = "/task-plans/v2";
const MAX_PREVIEW_BODY = 512;
const MAX_CONFIRM_BODY = 1024;

type VersionedTaskAuthoringHttpService = Pick<VersionedTaskAuthoring, "review" | "confirm" | "status" | "models">;
type Row = Record<string, unknown>;

class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(value));
}

function html(res: ServerResponse, value: string): void {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  res.end(value);
}

function isRow(value: unknown): value is Row {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isV2Route(pathname: string): boolean {
  return pathname === PAGE_PATH || pathname === API_ROOT || pathname.startsWith(API_ROOT + "/");
}

function pageId(url: URL): string | null {
  const keys = [...url.searchParams.keys()];
  const id = url.searchParams.get("id");
  return keys.length === 1 && keys[0] === "id" && id !== null && UUID.test(id) ? id : null;
}

function apiTarget(url: URL): { id: string; action: "preview" | "confirm" | "status" | "models" } | null {
  if (url.search) return null;
  const match = url.pathname.match(/^\/api\/task-plans\/v2\/([^/]+)\/(preview|confirm|status|models)$/);
  if (!match || !UUID.test(match[1]!)) return null;
  return { id: match[1]!, action: match[2] as "preview" | "confirm" | "status" | "models" };
}

function loginReturn(id: string): string {
  return `${PAGE_PATH}?id=${encodeURIComponent(id)}`;
}

function sameOrigin(req: IncomingMessage): boolean {
  if (typeof req.headers.origin !== "string" || typeof req.headers.host !== "string") return false;
  try {
    const origin = new URL(req.headers.origin);
    return ["http:", "https:"].includes(origin.protocol) && origin.host === req.headers.host;
  } catch {
    return false;
  }
}

function authenticated(req: IncomingMessage, auth: AuthConfig): boolean {
  const cookie = parseCookie(req.headers.cookie, "ebi_auth");
  return Boolean(auth.token && cookie && tokenMatches(cookie, auth.token));
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > limit) throw new RequestError(413, "Request body too large");
      chunks.push(bytes);
    }
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, "Request body could not be read");
  }
  return Buffer.concat(chunks);
}

function jsonContentType(req: IncomingMessage): boolean {
  return typeof req.headers["content-type"] === "string" &&
    req.headers["content-type"]!.toLowerCase().startsWith("application/json");
}

async function readPreviewBody(req: IncomingMessage): Promise<TaskImplementerOverride | null | undefined> {
  const bytes = await readBody(req, MAX_PREVIEW_BODY);
  if (bytes.length === 0 && !req.headers["content-type"]) return;
  if (!jsonContentType(req)) throw new RequestError(415, "JSON required");
  let value: unknown;
  try { value = JSON.parse(bytes.toString("utf8")) as unknown; }
  catch { throw new RequestError(400, "Preview body invalid"); }
  if (isRow(value) && Object.keys(value).length === 0) return;
  if (!isRow(value) || Object.keys(value).join() !== "implementerOverride") throw new RequestError(400, "Preview body invalid");
  if (value.implementerOverride === null) return null;
  const pin = value.implementerOverride;
  if (!isRow(pin) || Object.keys(pin).sort().join() !== "profileHash,profileId,profileVersion" ||
    typeof pin.profileId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(pin.profileId) ||
    !Number.isSafeInteger(pin.profileVersion) || Number(pin.profileVersion) < 1 || Number(pin.profileVersion) > 100000 ||
    typeof pin.profileHash !== "string" || !SHA256.test(pin.profileHash)) throw new RequestError(400, "Preview body invalid");
  return { profileId: pin.profileId, profileVersion: Number(pin.profileVersion), profileHash: pin.profileHash };
}

async function readConfirmBody(req: IncomingMessage): Promise<string> {
  if (!jsonContentType(req)) throw new RequestError(415, "JSON required");
  const bytes = await readBody(req, MAX_CONFIRM_BODY);
  let value: unknown;
  try { value = JSON.parse(bytes.toString("utf8")) as unknown; }
  catch { throw new RequestError(400, "Confirmation body invalid"); }
  if (!isRow(value) || Object.keys(value).length !== 1 || Object.keys(value)[0] !== "expectedPreviewSha256" ||
      typeof value.expectedPreviewSha256 !== "string" || !SHA256.test(value.expectedPreviewSha256))
    throw new RequestError(400, "Confirmation body invalid");
  return value.expectedPreviewSha256;
}

function text(value: unknown, maximum = 4096): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum && !value.includes("\0") ? value : null;
}

function requiredText(value: unknown, maximum = 4096): string {
  const result = text(value, maximum);
  if (result === null) throw new Error("review text invalid");
  return result;
}

function textList(value: unknown, maximum = 100): string[] {
  if (!Array.isArray(value) || value.length > maximum) throw new Error("review list invalid");
  return value.map(item => requiredText(item));
}

function positiveInteger(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) throw new Error("review number invalid");
  return Number(value);
}

function modelPin(value: unknown) {
  if (!isRow(value) || !isRow(value.profile) || !["project", "task", "global"].includes(String(value.selectionSource)))
    throw new Error("review model pin invalid");
  const model = requiredText(value.profile.model, 200);
  const effort = value.profile.effort === null ? null : requiredText(value.profile.effort, 100);
  const profileId = requiredText(value.profile.id, 100);
  const profileVersion = positiveInteger(value.profile.version);
  const source = value.selectionSource === "project" ? "プロジェクト指定" :
    value.selectionSource === "task" ? "今回のTask指定" : "全体の既定";
  return { model, effort, source, profileId, profileVersion };
}
function selectionPin(value: unknown): TaskImplementerOverride {
  if (!isRow(value) || typeof value.profileHash !== "string" || !SHA256.test(value.profileHash)) throw Error("model selection invalid");
  return { profileId: requiredText(value.profileId, 100), profileVersion: positiveInteger(value.profileVersion), profileHash: value.profileHash };
}
function modelsProjection(id: string, raw: unknown) {
  if (!isRow(raw) || !Array.isArray(raw.choices) || raw.choices.length > 1000 || typeof raw.mutable !== "boolean") throw Error("model inventory invalid");
  return { schema: "negi-task-authoring-models/1", draftId: id, mutable: raw.mutable,
    selected: raw.selected === null ? null : selectionPin(raw.selected),
    defaultModel: requiredText(raw.defaultModel, 200), defaultEffort: raw.defaultEffort === null ? null : requiredText(raw.defaultEffort, 100),
    choices: raw.choices.map(choice => {
      if (!isRow(choice)) throw Error("model choice invalid");
      return { ...selectionPin(choice), model: requiredText(choice.model, 200), effort: choice.effort === null ? null : requiredText(choice.effort, 100) };
    }) };
}

/**
 * Keep the browser projection limited to the human decision surface. The
 * authority's paths, artifact references, account references and hashes are
 * deliberately not copied into this response. The preview digest is retained
 * only because the explicit confirmation request must bind to it.
 */
function reviewProjection(id: string, raw: unknown): Row {
  if (!isRow(raw) || raw.draftId !== id || typeof raw.previewSha256 !== "string" || !SHA256.test(raw.previewSha256))
    throw new Error("review projection invalid");
  if (!isRow(raw.contract) || !isRow(raw.contract.scope) || !isRow(raw.contract.limits) ||
      !isRow(raw.proposal) || !isRow(raw.proposal.task)) throw new Error("review contract missing");
  const contract = raw.contract, proposal = raw.proposal.task, scope = contract.scope as Row;
  const title = requiredText(raw.title), project = requiredText(contract.project), objective = requiredText(contract.objective);
  const inScope = textList(scope.in), outOfScope = textList(scope.out), allowedPaths = textList(scope.allowedPaths);
  const verification = textList(contract.verification), plan = textList(proposal.implementationPlan, 20);
  const acceptance = textList(contract.acceptance), invariants = textList(contract.invariants), escalation = textList(contract.escalation);
  const rawLimits = contract.limits as Row;
  const limits = { maxAttempts: positiveInteger(rawLimits.maxAttempts), timeLimitMinutes: positiveInteger(rawLimits.timeLimitMinutes) };
  if (!Array.isArray(contract.sourceNotes) || contract.sourceNotes.length > 100) throw new Error("review sources invalid");
  const references = contract.sourceNotes.map(source => {
    if (!isRow(source)) throw new Error("review source invalid");
    return { id: requiredText(source.id, 160), kind: requiredText(source.kind, 100), version: positiveInteger(source.version) };
  });
  const binding = isRow(raw.binding) ? raw.binding : {};
  const roles = isRow(binding.roles) ? binding.roles : {};
  return {
    schema: "negi-task-authoring-preview/2",
    draftId: id,
    title,
    target: { project, objective },
    scope: { in: inScope, out: outOfScope, allowedPaths },
    pins: {
      coordinator: modelPin(roles.coordinator),
      implementer: modelPin(roles.implementer),
    },
    verification,
    acceptance, invariants, escalation, limits, references,
    plan,
    previewSha256: raw.previewSha256,
  };
}

function confirmationProjection(id: string, raw: unknown): Row {
  if (!isRow(raw)) throw new Error("confirmation result invalid");
  const config = isRow(raw.config) ? raw.config : {};
  const candidate = text(config.runId, 160);
  const runId = candidate && (candidate === `task-${id}` || /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(candidate)) ? candidate : null;
  const registered = raw.registered === true;
  return {
    schema: "negi-task-authoring-confirmation/2",
    status: registered ? "registered" : raw.status === "confirmation_pending" ? "confirmation_pending" : "prepared",
    registered,
    executionStarted: raw.executionStarted === true,
    ...(registered && runId ? { runId } : {}),
  };
}

/** Authenticated V2 draft review and confirmation leaf for normal startup. */
export function createVersionedTaskAuthoringHttp(
  service: VersionedTaskAuthoringHttpService | null,
  auth: AuthConfig,
) {
  const confirming = new Set<string>();
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    if (!isV2Route(url.pathname)) return false;
    if (!service || !auth.token) {
      json(res, 503, { error: "V2 Taskの確認機能は設定されていません。" });
      return true;
    }
    const isPage = url.pathname === PAGE_PATH;
    const target = apiTarget(url);
    if (!authenticated(req, auth)) {
      if (isPage && req.method === "GET") {
        const id = pageId(url);
        const returnTo = id ? loginReturn(id) : PAGE_PATH;
        res.writeHead(302, {
          Location: "/login?returnTo=" + encodeURIComponent(returnTo),
          "Cache-Control": "no-store",
        });
        res.end();
      } else json(res, 401, { error: "ログインしてから契約を確認してください。" });
      return true;
    }
    if (isPage) {
      if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
      const id = pageId(url);
      if (!id) { json(res, 400, { error: "契約案のIDを指定してください。" }); return true; }
      html(res, versionedTaskPlanPageHtml(id));
      return true;
    }
    if (!target) {
      json(res, 404, { error: "V2の契約案がありません。" });
      return true;
    }
    if (target.action === "status") {
      if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
      try { json(res, 200, confirmationProjection(target.id, await service.status(target.id))); }
      catch { json(res, 409, { error: "元の登録状態を照合できませんでした。Task一覧で状態を確認してください。" }); }
      return true;
    }
    if (target.action === "models") {
      if (req.method !== "GET") { json(res, 405, { error: "Method not allowed" }); return true; }
      try { json(res, 200, modelsProjection(target.id, await service.models(target.id))); }
      catch { json(res, 409, { error: "この契約案の担当候補を確認できませんでした。保存状態を確認してください。" }); }
      return true;
    }
    if (req.method !== "POST") { json(res, 405, { error: "Method not allowed" }); return true; }
    if (!sameOrigin(req)) {
      json(res, 403, { error: "同じ画面から操作してください。" });
      return true;
    }
    try {
      if (target.action === "preview") {
        const override = await readPreviewBody(req);
        const projection = reviewProjection(target.id, await service.review(target.id, override));
        json(res, 200, projection);
        return true;
      }
      const expectedPreviewSha256 = await readConfirmBody(req);
      if (confirming.has(target.id)) {
        json(res, 409, { error: "確認処理が進行中です。状態を更新してから再確認してください。" });
        return true;
      }
      confirming.add(target.id);
      try {
        const result = await service.confirm(target.id, expectedPreviewSha256);
        json(res, 200, confirmationProjection(target.id, result));
      } finally {
        confirming.delete(target.id);
      }
    } catch (error) {
      if (error instanceof RequestError) {
        json(res, error.status, { error: error.status === 413 ? "送信内容が大きすぎます。" : error.status === 415 ? "JSON形式で送信してください。" : "送信内容を確認してください。" });
      } else if (target.action === "preview") {
        json(res, 409, { error: "契約案を確認できませんでした。保存された案を確認して、もう一度お試しください。" });
      } else {
        json(res, 409, { error: "契約案の現在の版を確認できません。『契約を確認』をもう一度実行してください。" });
      }
    }
    return true;
  };
}

export const createVersionedTaskPlanHttp = createVersionedTaskAuthoringHttp;
