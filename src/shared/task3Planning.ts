/** Planning transport only: no execution or human acceptance is granted. */
export interface Task3PlanningChoiceView {
  id: string; version: number; role: string; model: string; effort: string; handoffRequired: boolean; imageSupported?: true;
}
export const task3PlanningHoldMessages = {
  "host-held": "サーバーが計画の受付を保留しています。自宅PCで保存状態を確認してください。",
  "storage-held": "保存状態を照合できるまで、計画の受付を保留しています。自宅PCの「保存状態」を確認してください。",
  "runtime-held": "計画用のWindowsランタイムを照合できません。自宅PCでNegi-Teamsのインストール状態を確認してください。",
  "subscription-held": "計画に使うCodexアカウントを確認できません。自宅PCの「Codexのサブスク接続」で接続と利用アカウントを確認してください。",
  busy: "別の計画依頼を確認しています。完了後に状態を更新してください。",
} as const;
export type Task3PlanningHostHold = Exclude<keyof typeof task3PlanningHoldMessages, "busy">;
export interface Task3PlanningCatalog {
  available: boolean;
  unavailableReason: keyof typeof task3PlanningHoldMessages | null;
  projects: { id: string; title: string; choices: Task3PlanningChoiceView[]; latestRequestId: string | null;
    applicationStorage?: "different-volume" }[];
}
export interface Task3PlanningRequest {
  requestId: string; projectId: string; selectionId: string; text: string;
}
export const task3PlanningRequestId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const task3PlanningProjectId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** An empty query opens the Task3 home. A receipt always belongs to a selected project. */
export function task3OverviewQuery(params: URLSearchParams): { projectId: string; requestId?: string } | null | undefined {
  if (!params.size) return null;
  const projectId = params.get("project"), requestId = params.get("request");
  if (!projectId || !task3PlanningProjectId.test(projectId)) return undefined;
  if (params.size === 1) return { projectId };
  if (params.size === 2 && requestId && task3PlanningRequestId.test(requestId)) return { projectId, requestId };
  return undefined;
}
export const task3PlanningSelectionId = /^[0-9a-f]{64}$/;

export type Task3PlanningReusePin = { projectId: string; requestId: string };
export const task3PlanningReuseHeaderName = "x-negi-planning-reuse";
function planningReusePin(projectId?: string | null, requestId?: string | null): Task3PlanningReusePin | null {
  return projectId && task3PlanningProjectId.test(projectId) && requestId && task3PlanningRequestId.test(requestId) ? { projectId, requestId } : null;
}
export function task3PlanningReuseQuery(query: URLSearchParams) {
  return query.size === 2 ? planningReusePin(query.get("project"), query.get("fromRequest")) : null;
}
export function task3PlanningReuseHeader(value: unknown) {
  if (typeof value !== "string") return null;
  const parts = value.split(":");
  return parts.length === 2 ? planningReusePin(parts[0], parts[1]) : null;
}
export function task3PlanningReusePath(pin: Task3PlanningReusePin) {
  return "/planning?" + new URLSearchParams({ project: pin.projectId, fromRequest: pin.requestId });
}
export function task3PlanningReusePhase(phase: string | undefined) {
  return phase === "completed" || phase === "failed" || phase === "interrupted" || phase === "not-sent";
}

export const maxTask3BridgeInputBytes = 8_000;
export const maxTask3BridgeImageBytes = 2 * 1024 * 1024;
export const task3BridgeInputHeaderName = "x-negi-planning-input";
export interface Task3BridgeInputPin { taskId: string; manifestSha256: string; artifactId: string }
export interface Task3BridgeImagePin extends Task3BridgeInputPin { path: string; sha256: string; bytes: number }
function bridgeInputPin(taskId: string | null | undefined, manifestSha256: string | null | undefined, artifactId: string | null | undefined): Task3BridgeInputPin | null {
  return taskId && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(taskId) && manifestSha256 && task3PlanningSelectionId.test(manifestSha256) &&
    artifactId && /^artifact-[a-f0-9]{64}$/.test(artifactId) ? { taskId, manifestSha256, artifactId } : null;
}
export function task3BridgeInputQuery(query: URLSearchParams) {
  return query.size === 3 ? bridgeInputPin(query.get("bridgeTask"), query.get("bridgeManifest"), query.get("artifact")) : null;
}
export function task3BridgeInputHeader(value: unknown) {
  if (typeof value !== "string") return null;
  const parts = value.split(":");
  return parts.length === 3 ? bridgeInputPin(parts[0], parts[1], parts[2]) : null;
}
export function task3BridgeInputPath(pin: Task3BridgeInputPin) {
  return "/planning?" + new URLSearchParams({ bridgeTask: pin.taskId, bridgeManifest: pin.manifestSha256, artifact: pin.artifactId });
}
export function task3BridgeImagePath(pin: Task3BridgeInputPin) {
  return "/api/file-bridge/input?" + new URLSearchParams({ task: pin.taskId, artifact: pin.artifactId, preview: "1", manifest: pin.manifestSha256 });
}

export interface Task3FollowUpPin { taskId: string; reviewSha256: string; archiveSha256?: string; targetConfigurationSha256?: string }
export interface Task3FollowUpContext extends Task3FollowUpPin { projectId: string; prefix: string; targetHead?: string }
export interface Task3ArchiveFollowUp extends Required<Task3FollowUpPin> { targetHead: string }
export function task3FollowUpPin(taskId: unknown, reviewSha256: unknown): Task3FollowUpPin | null {
  return typeof taskId === "string" && task3PlanningRequestId.test(taskId) &&
    typeof reviewSha256 === "string" && task3PlanningSelectionId.test(reviewSha256) ? { taskId, reviewSha256 } : null;
}
export function task3FollowUpQuery(query: URLSearchParams) {
  const pin = task3FollowUpPin(query.get("fromTask"), query.get("review")), archive = query.get("archive");
  if (!pin) return null;
  return query.size === 2 ? pin : query.size === 3 && archive && task3PlanningSelectionId.test(archive) ? { ...pin, archiveSha256: archive } : null;
}
export function task3FollowUpHeader(value: unknown) {
  if (typeof value !== "string") return null;
  const parts = value.split(":");
  const pin = task3FollowUpPin(parts[0], parts[1]);
  if (!pin) return null;
  return parts.length === 2 ? pin : parts.length === 4 && task3PlanningSelectionId.test(parts[2]!) &&
    task3PlanningSelectionId.test(parts[3]!) ? { ...pin, archiveSha256: parts[2]!, targetConfigurationSha256: parts[3]! } : null;
}

export function parseTask3PlanningRequest(value: unknown): Task3PlanningRequest {
  const row = value as Partial<Task3PlanningRequest> | null;
  if (!row || typeof row !== "object" || Array.isArray(row) || Object.keys(row).sort().join() !== "projectId,requestId,selectionId,text" ||
    typeof row.requestId !== "string" || !task3PlanningRequestId.test(row.requestId) ||
    typeof row.projectId !== "string" || !task3PlanningProjectId.test(row.projectId) ||
    typeof row.selectionId !== "string" || !task3PlanningSelectionId.test(row.selectionId) ||
    typeof row.text !== "string" || !row.text.trim() || row.text.includes("\0") || new TextEncoder().encode(row.text).length > 12_000)
    throw Error("Invalid Task3 planning request");
  return { requestId: row.requestId, projectId: row.projectId, selectionId: row.selectionId, text: row.text };
}
export interface Task3PlanningStatus {
  requestId: string; projectId: string;
  phase: "received" | "starting" | "running" | "completed" | "failed" | "interrupted" | "not-sent" | "needs-reconciliation";
  text: string;
  draftIds: string[];
  executionStarted: false;
  noAutomaticRetry: true;
}
