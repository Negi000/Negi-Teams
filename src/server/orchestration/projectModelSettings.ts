// Human model choices publish configuration, never provider turns or old pins.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { parseModelRegistry, registerExecutionProfile, setRoleBinding,
  type ModelRegistry, type ProviderCatalog, type RoleBinding } from "./modelRegistry.ts";
import { resolveTaskRolePin, type TaskRole } from "./taskModelBinding.ts";
import type { ProjectConfiguration } from "./projectConfiguration.ts";

type Scope = { kind: "global" } | { kind: "project"; projectId: string };
export type CoordinatorConstraint = { state: "none" } | { state: "held" } |
  { state: "registered"; model: string; effort: string; providerId: string };
export function assertCoordinatorConstraint(configuration: ProjectConfiguration, constraint: CoordinatorConstraint | null) {
  if (!constraint || constraint.state === "none") return;
  if (constraint.state === "held") throw Error("Resident model authority requires reconciliation");
  for (const project of configuration.projects) {
    const registry = configuration.schema === "negi-project-configuration/2" ? configuration.modelRegistry : null;
    const binding = registry?.bindings.find(b => b.role === "coordinator" && b.scope.kind === "project" && b.scope.projectId === project.id) ??
      registry?.bindings.find(b => b.role === "coordinator" && b.scope.kind === "global");
    const profile = binding ? savedRoleProfile(registry!, "coordinator", project.id) : null;
    const model = profile?.model ?? project.preview.settings.astra.model, effort = profile?.effort ?? project.preview.settings.astra.effort;
    if (model !== constraint.model || effort !== constraint.effort || profile && profile.providerId !== constraint.providerId)
      throw Error("Resident coordinator switch requires explicit conversation handoff");
  }
}
export interface ProjectModelSelection {
  scope: Scope; role: TaskRole;
  choice: { kind: "catalog"; catalogHash: string; model: string; effort: string } |
    { kind: "profile"; profileId: string; profileVersion: number; profileHash: string } |
    { kind: "inherit" };
}
function object(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).sort().join() !== [...fields].sort().join()) throw Error("Model selection fields invalid");
  return value as Record<string, unknown>;
}
function supported(profile: { adapterId: string; adapterVersion: string; providerId: string; effort: string | null }) {
  if (profile.adapterId !== "codex-app-server" || profile.adapterVersion !== "negi-codex-adapter.1" ||
    profile.providerId !== "openai" || profile.effort === null) throw Error("Model selection adapter unavailable");
}
// Restoring an authenticated registry pin publishes settings only. This must
// work after provider discovery fails; startup and new Tasks still revalidate
// live account/capabilities before any turn. No offline new profile is allowed.
function savedRoleProfile(registry: ModelRegistry, role: TaskRole, projectId: string, override?: Pick<RoleBinding,"profileId"|"profileVersion"|"profileHash">) {
  const binding = override ?? registry.bindings.find(b => b.role === role && b.scope.kind === "project" && b.scope.projectId === projectId) ??
    registry.bindings.find(b => b.role === role && b.scope.kind === "global");
  const profile = binding && registry.profiles.find(p => p.id === binding.profileId && p.version === binding.profileVersion && p.hash === binding.profileHash);
  if (!profile || profile.capabilityEvidence.accountIdentity !== "verified" ||
    !profile.requiredInputModalities.includes("text") || !profile.capabilityEvidence.inputModalities.includes("text") ||
    !profile.capabilityEvidence.efforts.includes(profile.effort!) ||
    (role === "coordinator" ? ["thread-inspection", "thread-resume"] : ["workspace-write"]).some(capability =>
      !profile.capabilityEvidence.executionCapabilities.includes(capability as "thread-inspection" | "thread-resume" | "workspace-write")))
    throw Error("Saved verified role profile required");
  supported(profile); return profile;
}
export function selectProjectModel(registry: ModelRegistry, raw: unknown, catalogs: readonly ProviderCatalog[], projectIds: readonly string[]) {
  const row = object(raw, ["scope", "role", "choice"]), scopeValue = row.scope as Record<string, unknown>;
  const scope = scopeValue?.kind === "global" ? object(scopeValue, ["kind"]) : object(scopeValue, ["kind", "projectId"]);
  if (scope.kind !== "global" && (scope.kind !== "project" || !projectIds.includes(scope.projectId as string)) ||
    row.role !== "coordinator" && row.role !== "implementer" || !projectIds.length) throw Error("Model selection scope or role invalid");
  const selection = structuredClone(raw) as ProjectModelSelection;
  selection.scope = scope.kind === "global" ? { kind: "global" } : { kind: "project", projectId: scope.projectId as string };
  const role = selection.role;
  const projectId = selection.scope.kind === "project" ? selection.scope.projectId : projectIds[0]!;
  const previous = parseModelRegistry(registry); let next = previous;
  const choice = selection.choice;
  if (choice?.kind === "inherit") {
    object(choice, ["kind"]);
    if (selection.scope.kind !== "project") throw Error("Global role cannot inherit");
    next = parseModelRegistry({ ...previous, bindings: previous.bindings.filter(b =>
      !(b.role === role && b.scope.kind === "project" && b.scope.projectId === projectId)) });
    savedRoleProfile(next, role, projectId);
  } else {
    let pin: Pick<RoleBinding, "profileId" | "profileVersion" | "profileHash">;
    if (choice?.kind === "catalog") {
      object(choice, ["kind", "catalogHash", "model", "effort"]);
      if (typeof choice.catalogHash !== "string" || !/^[0-9a-f]{64}$/.test(choice.catalogHash)) throw Error("Catalog selection invalid");
      const matches = catalogs.filter(c => c.hash === choice.catalogHash);
      if (matches.length !== 1 || matches[0]!.accountIdentity !== "verified") throw Error("Current verified catalog required");
      const catalog = matches[0]!; supported({ ...catalog, effort: choice.effort });
      const id = `${role}-${createHash("sha256").update(JSON.stringify(selection.scope)).digest("hex").slice(0, 20)}`;
      const input = { id, version: Math.max(0, ...previous.profiles.filter(p => p.id === id).map(p => p.version)) + 1,
        adapterId: catalog.adapterId, adapterVersion: catalog.adapterVersion, providerId: catalog.providerId,
        accountRef: catalog.accountRef, model: choice.model, effort: choice.effort, requiredInputModalities: ["text"] };
      const reusable = [...previous.profiles].reverse().find(p => p.id === id && p.adapterId === input.adapterId &&
        p.adapterVersion === input.adapterVersion && p.providerId === input.providerId && p.accountRef === input.accountRef &&
        p.model === input.model && p.effort === input.effort && isDeepStrictEqual(p.requiredInputModalities, input.requiredInputModalities));
      // A changed capability must append a new pin, even for the same model.
      let reuse = reusable;
      if (reuse) try { supported(resolveTaskRolePin(previous, catalogs, { role, projectId,
        override: { profileId: reuse.id, profileVersion: reuse.version, profileHash: reuse.hash } }).profile); } catch { reuse = undefined; }
      next = reuse ? previous : registerExecutionProfile(previous, input, catalogs);
      const profile = reuse ?? next.profiles.find(p => p.id === id && p.version === input.version)!;
      pin = { profileId: profile.id, profileVersion: profile.version, profileHash: profile.hash };
    } else {
      object(choice, ["kind", "profileId", "profileVersion", "profileHash"]);
      if (choice.kind !== "profile") throw Error("Model selection choice invalid");
      pin = { profileId: choice.profileId, profileVersion: choice.profileVersion, profileHash: choice.profileHash };
    }
    next = setRoleBinding(next, { scope: selection.scope, role, ...pin }, projectIds);
    if (choice.kind === "catalog") supported(resolveTaskRolePin(next, catalogs, { role, projectId, override: pin }).profile);
    else savedRoleProfile(next, role, projectId, pin);
  }
  if (role === "coordinator") {
    const profiles = projectIds.map(id => savedRoleProfile(next, role, id));
    if (profiles.some(p => p.hash !== profiles[0]!.hash)) throw Error("Active projects require the same resident coordinator profile");
  }
  return { registry: next, selection };
}

function selected(configuration: ProjectConfiguration | null) {
  if (!configuration || configuration.schema !== "negi-project-configuration/2") return [];
  return configuration.projects.map(project => ({ projectId: project.id, title: project.preview.settings.title,
    roles: Object.fromEntries((["coordinator", "implementer"] as const).map(role => {
      const binding = configuration.modelRegistry.bindings.find(b => b.role === role && b.scope.kind === "project" && b.scope.projectId === project.id) ??
        configuration.modelRegistry.bindings.find(b => b.role === role && b.scope.kind === "global");
      const profile = binding && configuration.modelRegistry.profiles.find(p => p.id === binding.profileId &&
        p.version === binding.profileVersion && p.hash === binding.profileHash);
      return [role, profile ? { source: binding!.scope.kind, profile } : null];
    })) }));
}
/** Current saved choices, boot choices and live admission are separate facts. */
export function projectModelRuntime(current: ProjectConfiguration, boot: ProjectConfiguration | null,
  host: { active: boolean; versionedModels?: boolean }, catalogs: readonly ProviderCatalog[]) {
  let status: "unavailable" | "restart-required" | "ready" = "unavailable";
  if (boot && current.hash !== boot.hash) status = "restart-required";
  else if (boot?.schema === "negi-project-configuration/2" && host.active && host.versionedModels) {
    try {
      for (const project of boot.projects) for (const role of ["coordinator", "implementer"] as const)
        supported(resolveTaskRolePin(boot.modelRegistry, catalogs, { role, projectId: project.id }).profile);
      const coordinators = selected(boot).map(p => p.roles.coordinator?.profile.hash);
      if (coordinators.some(hash => !hash || hash !== coordinators[0])) throw Error("Resident profiles differ");
      status = "ready";
    } catch { /* Saved settings alone are not live execution evidence. */ }
  }
  return { schema: "negi-project-model-runtime/1" as const, status, bootConfigurationHash: boot?.hash ?? null,
    loaded: selected(boot), selected: selected(current), existingTasks: "fixed-at-confirmation" as const,
    reason: status === "ready" ? "この版の担当モデルを統括と新しいTaskに使用します。既存Taskは確定時の条件を保持します。" :
      status === "restart-required" ? "保存した担当設定は再起動待ちです。新しいTaskの開始を保留し、既存Taskの条件を保持します。" :
      "担当設定の実行適用を確認できません。保存した設定、V2起動とモデルの接続状態を確認してください。" };
}
