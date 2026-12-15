import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalTaskBindingHash,
  createFinalizedRunBinding,
  parseFinalizedRunBinding,
  resolveTaskRolePin,
  verifyTaskRolePin,
  assertTaskRolePinTrustedCatalog,
  type FinalizedRunBinding,
} from "../src/server/orchestration/taskModelBinding.ts";
import {
  emptyModelRegistry,
  parseModelRegistry,
  providerCatalog,
  registerExecutionProfile,
  setRoleBinding,
  type ExecutionProfileInput,
  type ModelRegistry,
  type ProviderCatalog,
} from "../src/server/orchestration/modelRegistry.ts";

const accountRef = "account-" + "a".repeat(64);
const models = [{ model: "fixture/model", efforts: ["medium"], inputModalities: ["text"] }];
const catalog = (): ProviderCatalog => providerCatalog({ adapterId: "fixture", adapterVersion: "1", providerId: "fixture-provider",
  accountRef, accountIdentity: "verified", observedAt: "2026-10-09T00:00:00.000Z", models,
  executionCapabilities: ["thread-inspection", "thread-resume", "workspace-write"] });
const profileInput = (id: string, version = 1): ExecutionProfileInput => ({ id, version, adapterId: "fixture", adapterVersion: "1",
  providerId: "fixture-provider", accountRef, model: "fixture/model", effort: "medium", requiredInputModalities: ["text"] });
function profile(registry: ModelRegistry, id: string, version = 1, catalogs = [catalog()]): ModelRegistry {
  return registerExecutionProfile(registry, profileInput(id, version), catalogs);
}
function binding(registry: ModelRegistry, role: "coordinator" | "implementer", profileId: string,
  scope: { kind: "global" } | { kind: "project"; projectId: string } = { kind: "global" }): ModelRegistry {
  const selected = registry.profiles.find(candidate => candidate.id === profileId)!;
  return setRoleBinding(registry, { scope, role, profileId: selected.id, profileVersion: selected.version, profileHash: selected.hash }, ["project-a"]);
}
function registryWithBoth(): ModelRegistry {
  let registry = profile(emptyModelRegistry(), "base");
  registry = binding(registry, "coordinator", "base");
  registry = binding(registry, "implementer", "base");
  return registry;
}
function planner(coordinatorProfileHash: string) {
  return { masterId: "master", threadId: "thread-1", turnId: "turn-1", callId: "call-1",
    workId: "master-123e4567-e89b-12d3-a456-426614174000" as const, settingsSha256: "1".repeat(64),
    turnRequestSha256: "2".repeat(64), profileHash: coordinatorProfileHash };
}
function finalized(registry = registryWithBoth()): FinalizedRunBinding {
  const coordinator = resolveTaskRolePin(registry, [catalog()], { role: "coordinator", projectId: "project-a" });
  const implementer = resolveTaskRolePin(registry, [catalog()], { role: "implementer", projectId: "project-a" });
  return createFinalizedRunBinding({ runId: "run-1", projectId: "project-a", taskClass: "code",
    permissionPolicy: { id: "code-default", sha256: "3".repeat(64) }, configuration: { version: 1, hash: "4".repeat(64) },
    roles: { coordinator, implementer }, contractSha256: "5".repeat(64), contextSha256: "6".repeat(64), baseSha: "7".repeat(40),
    planner: planner(coordinator.profile.hash) });
}

test("same verified model may pin both required Task roles", () => {
  const run = finalized();
  assert.equal(run.roles.coordinator.profile.hash, run.roles.implementer.profile.hash);
  assert.equal(run.roles.coordinator.profile.model, "fixture/model");
  assert.equal(run.roles.implementer.profile.model, "fixture/model");
  assert.equal(run.roles.coordinator.selectionSource, "global");
  assert.equal(run.roles.implementer.selectionSource, "global");
});

test("Task override wins over project and global binding, with distinct canonical binding digests", () => {
  let registry = profile(emptyModelRegistry(), "global");
  registry = binding(registry, "implementer", "global");
  registry = profile(registry, "project");
  registry = binding(registry, "implementer", "project", { kind: "project", projectId: "project-a" });
  registry = profile(registry, "task");
  const globalPin = resolveTaskRolePin(registry, [catalog()], { role: "implementer", projectId: "project-b" });
  const projectPin = resolveTaskRolePin(registry, [catalog()], { role: "implementer", projectId: "project-a" });
  const taskProfile = registry.profiles.find(candidate => candidate.id === "task")!;
  const taskPin = resolveTaskRolePin(registry, [catalog()], { role: "implementer", projectId: "project-a",
    override: { profileId: taskProfile.id, profileVersion: taskProfile.version, profileHash: taskProfile.hash } });
  assert.equal(globalPin.profile.id, "global");
  assert.equal(projectPin.profile.id, "project");
  assert.equal(taskPin.profile.id, "task");
  assert.equal(taskPin.selectionSource, "task");
  assert.notEqual(globalPin.bindingHash, projectPin.bindingHash);
  assert.notEqual(projectPin.bindingHash, taskPin.bindingHash);
  assert.equal(verifyTaskRolePin(taskPin, registry, [catalog()], "project-a"), true);
  assert.equal(verifyTaskRolePin(globalPin, registry, [catalog()], "project-a"), false);
  assert.equal(verifyTaskRolePin(globalPin, registry, [catalog()], "project-b"), true);
  assert.equal(verifyTaskRolePin(projectPin, registry, [catalog()], "project-a"), true);
  assert.equal(verifyTaskRolePin({...taskPin,bindingHash:"0".repeat(64)}, registry, [catalog()], "project-a"), false);
});

test("resolved pins and finalized runs retain immutable snapshots after registry revision", () => {
  const first = registryWithBoth();
  const pin = resolveTaskRolePin(first, [catalog()], { role: "implementer", projectId: "project-a" });
  const run = finalized(first);
  const next = profile(first, "base", 2);
  assert.equal(pin.profile.version, 1);
  assert.equal(run.roles.implementer.profile.version, 1);
  assert.equal(next.profiles.some(candidate => candidate.version === 2), true);
  pin.profile.requiredInputModalities.push("text");
  assert.equal(run.roles.implementer.profile.requiredInputModalities.length, 1);
  assert.equal(first.profiles.find(candidate => candidate.id === "base")!.version, 1);
});

test("version two profile pins parse and execute while complete registries still require contiguous history", () => {
  let next = profile(registryWithBoth(), "base", 2);
  const selected = next.profiles.find(candidate => candidate.version === 2)!;
  for (const role of ["coordinator", "implementer"] as const) next = setRoleBinding(next, { scope: { kind: "global" }, role,
    profileId: selected.id, profileVersion: selected.version, profileHash: selected.hash }, ["project-a"]);
  const run = finalized(next);
  assert.equal(run.roles.coordinator.profile.version, 2); assert.equal(run.roles.implementer.profile.version, 2);
  assert.deepEqual(parseFinalizedRunBinding(run), run);
  assert.equal(verifyTaskRolePin(run.roles.implementer, next, [catalog()], "project-a"), true);
  assert.deepEqual(assertTaskRolePinTrustedCatalog(run.roles.coordinator, [catalog()]), run.roles.coordinator);
  assert.deepEqual(assertTaskRolePinTrustedCatalog(run.roles.implementer, [catalog()]), run.roles.implementer);
  assert.throws(() => parseModelRegistry({ ...next, profiles: [selected] }), /history has a gap/);
});

test("canonical parsing ignores object key order but rejects top-level or nested hash and unknown-field changes", () => {
  const run = finalized();
  const reordered = JSON.parse(JSON.stringify(run, (key, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).reverse());
  }));
  assert.deepEqual(parseFinalizedRunBinding(reordered), run);
  assert.throws(() => parseFinalizedRunBinding({ ...run, extra: true }), /fields invalid/);
  assert.throws(() => parseFinalizedRunBinding({ ...run, hash: "0".repeat(64) }), /hash differs/);
  const forgedProfile = structuredClone(run);
  forgedProfile.roles.implementer.profile.model = "fixture/forged";
  assert.throws(() => parseFinalizedRunBinding(forgedProfile), /hash differs|Execution profile hash differs|capability evidence differs|unavailable/);
  const forgedPlanner = structuredClone(run);
  forgedPlanner.planner.profileHash = "f".repeat(64);
  const { schema: _schema, hash: _hash, ...forgedPlannerInput } = forgedPlanner;
  assert.throws(() => createFinalizedRunBinding(forgedPlannerInput), /Planner profile/);
  assert.equal(canonicalTaskBindingHash({ b: 1, a: 2 }), canonicalTaskBindingHash({ a: 2, b: 1 }));
});

test("route-only, wrong account, missing capability, resident binding and injected permissions are denied", () => {
  const routeOnly = providerCatalog({ ...catalog(), accountIdentity: "route-only" });
  let routeRegistry = registerExecutionProfile(emptyModelRegistry(), profileInput("route"), [routeOnly]);
  routeRegistry = binding(routeRegistry, "implementer", "route");
  assert.throws(() => resolveTaskRolePin(routeRegistry, [routeOnly], { role: "implementer", projectId: "project-a" }), /verified account/);

  const wrongAccount = providerCatalog({ ...catalog(), accountRef: "account-" + "b".repeat(64) });
  assert.throws(() => resolveTaskRolePin(registryWithBoth(), [wrongAccount], { role: "implementer", projectId: "project-a" }), /no unique trusted catalog/);

  const noWrite = providerCatalog({ ...catalog(), executionCapabilities: ["thread-inspection", "thread-resume"] });
  let noWriteRegistry = registerExecutionProfile(emptyModelRegistry(), profileInput("read-only"), [noWrite]);
  noWriteRegistry = binding(noWriteRegistry, "implementer", "read-only");
  assert.throws(() => resolveTaskRolePin(noWriteRegistry, [noWrite], { role: "implementer", projectId: "project-a" }), /cannot enforce/);

  let residentRegistry = profile(emptyModelRegistry(), "resident");
  residentRegistry = parseModelRegistry({ ...residentRegistry, bindings: [{ scope: { kind: "resident", residentId: "master" }, role: "coordinator",
    profileId: "resident", profileVersion: 1, profileHash: residentRegistry.profiles[0].hash }] });
  assert.throws(() => resolveTaskRolePin(residentRegistry, [catalog()], { role: "coordinator", projectId: "project-a" }), /Resident/);

  assert.throws(() => createFinalizedRunBinding({ ...finalized(), roles: { ...finalized().roles,
    implementer: { ...finalized().roles.implementer, permissions: ["write"] } as never } }), /fields invalid/);
});

test("role, profile, planner, account, modality and hash mismatches are denied", () => {
  const run = finalized();
  const wrongRole = structuredClone(run);
  wrongRole.roles.coordinator.role = "implementer";
  assert.throws(() => parseFinalizedRunBinding(wrongRole), /role invalid|hash differs/);
  const wrongPlanner = structuredClone(run);
  wrongPlanner.planner.profileHash = "f".repeat(64);
  assert.throws(() => parseFinalizedRunBinding(wrongPlanner), /Planner profile/);
  const wrongWork = structuredClone(run);
  wrongWork.planner.workId = "master-not-a-uuid";
  assert.throws(() => parseFinalizedRunBinding(wrongWork), /workId/);
  const wrongBase = structuredClone(run);
  wrongBase.baseSha = "A".repeat(40);
  assert.throws(() => parseFinalizedRunBinding(wrongBase), /baseSha/);
  const wrongCatalog = providerCatalog({ ...catalog(), models: [{ model: "fixture/model", efforts: ["high"], inputModalities: ["text"] }] });
  assert.equal(verifyTaskRolePin(run.roles.implementer, registryWithBoth(), [wrongCatalog], "project-a"), false);
});
