import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalTaskBindingHash } from "../src/server/orchestration/taskModelBinding.ts";
import { parseExecutionAssignment } from "../src/server/orchestration/executionAssignment.ts";
import { createTypedExecutionProfile } from "../src/server/orchestration/providerExecutionContract.ts";
import { createExecutionSettings } from "../src/server/orchestration/executionSettings.ts";
import { createSourcedExecutionAssignment, parseSourcedExecutionAssignment, assertSourcedAssignmentSavedSettings } from "../src/server/orchestration/sourcedExecutionAssignment.ts";
import { createProviderInvocation, createProviderTurnInvocation, parseProviderInvocation } from "../src/server/orchestration/providerInvocation.ts";
import { sourcedAssignmentFixture, sourcedRef } from "./helpers/sourcedExecutionAssignmentFixture.ts";
const rehash = <T extends { hash: string }>(value: T): T => { const { hash: ignored, ...body } = value; return { ...body, hash: canonicalTaskBindingHash(body) }; };

test("complete saved settings source distinguishes assignments and provider requests even when configuration hashes coincide", () => {
  const f = sourcedAssignmentFixture(), first = f.sourced;
  assert.deepEqual(parseSourcedExecutionAssignment(JSON.parse(JSON.stringify(first))), first);
  assertSourcedAssignmentSavedSettings(first, f.saved);
  const other = createSourcedExecutionAssignment(f.input, { ...f.saved, source: { ...f.source, previewSha256: "b".repeat(64) } });
  assert.equal(first.configuration.hash, other.configuration.hash); assert.notEqual(first.hash, other.hash);
  assert.throws(() => assertSourcedAssignmentSavedSettings(other, f.saved), /complete publication source/);
  const { schema: ignoredSchema, hash: ignoredHash, parameterSchema: ignoredParameters, parameters: ignoredValues, ...scope } = f.request;
  const request = createProviderInvocation({ ...scope, binding: first }), changed = createProviderInvocation({ ...scope, binding: other });
  assert.notEqual(request.hash, changed.hash); assert.deepEqual(parseProviderInvocation(JSON.parse(JSON.stringify(request))), request);
  assert.equal(createProviderTurnInvocation(request, "worker-thread").binding.hash, first.hash);
  assert.throws(() => parseExecutionAssignment(first), /fields invalid/);
  assert.deepEqual(parseExecutionAssignment(f.assignment), f.assignment);
});

test("Task overrides select only complete profiles in the original snapshot and leave saved defaults and old assignments intact", () => {
  const f = sourcedAssignmentFixture(), bytes = JSON.stringify(f.settings);
  const profile = createTypedExecutionProfile({ id: "task-selected-model", version: 1, adapterId: f.profile.adapterId,
    adapterVersion: f.profile.adapterVersion, providerId: f.profile.providerId, accountRef: f.profile.accountRef, model: f.profile.model,
    parameters: { effort: "low" }, requiredInputModalities: ["text"], requiredCapabilities: ["interrupt"] }, f.catalog);
  const { schema: ignoredSchema, state: ignoredState, hash: ignoredHash, ...body } = f.settings;
  const settings = createExecutionSettings({ ...body, profiles: [...body.profiles, profile] }), saved = { settings, source: { ...f.source, settingsHash: settings.hash } };
  const override = { role: sourcedRef(f.role), profile: sourcedRef(profile) }, changed = createSourcedExecutionAssignment(
    { ...f.input, planner: { ...f.input.planner, profileHash: profile.hash } }, saved, [override]);
  assert.equal(changed.roles[0].binding.scope.kind, "task"); assert.deepEqual(changed.roles[0].binding.profile.parameters, { effort: "low" });
  assert.deepEqual(changed.taskOverrides, [override]); assertSourcedAssignmentSavedSettings(changed, saved);
  assert.equal(JSON.stringify(f.settings), bytes); assert.equal(f.sourced.roles[0].binding.profile.hash, f.profile.hash);
  assert.throws(() => createSourcedExecutionAssignment(f.input, f.saved, [override]), /original snapshot/);
  assert.throws(() => createSourcedExecutionAssignment(f.input, saved, [override, override]), /duplicate Task override/);
  const unrecorded = rehash({ ...changed, taskOverrides: [] }); assert.throws(() => parseSourcedExecutionAssignment(unrecorded), /unrecorded/);
});

test("a later Task configuration can retain an older exact settings source while future or altered same-version sources are held", () => {
  const f = sourcedAssignmentFixture(), newer = createSourcedExecutionAssignment({ ...f.input, configuration: { version: 2, hash: "c".repeat(64) } }, f.saved);
  assert.equal(newer.settingsSource.configuration.version, 1); assertSourcedAssignmentSavedSettings(newer, f.saved);
  assert.throws(() => createSourcedExecutionAssignment(f.input, { ...f.saved, source: { ...f.source, configuration: { version: 2, hash: "c".repeat(64) } } }), /newer/);
  assert.throws(() => createSourcedExecutionAssignment(f.input, { ...f.saved, source: { ...f.source, configuration: { version: 1, hash: "c".repeat(64) } } }), /same revision/);
  const swapped = rehash({ ...f.sourced, settingsSource: { ...f.source, settingsHash: "d".repeat(64) } });
  assert.throws(() => assertSourcedAssignmentSavedSettings(swapped, f.saved), /complete publication source/);
});

test("unknown source/assignment fields, nondata input and changed saved choices are rejected before provider invocation", () => {
  const f = sourcedAssignmentFixture();
  assert.throws(() => parseSourcedExecutionAssignment({ ...f.sourced, settingsSource: { ...f.source, extra: true } }), /fields invalid/);
  assert.throws(() => parseSourcedExecutionAssignment({ ...f.sourced, extra: true }), /fields invalid/);
  let called = false; const getter = { ...f.sourced }; Object.defineProperty(getter, "settingsSource", { enumerable: true, get() { called = true; return f.source; } });
  assert.throws(() => parseSourcedExecutionAssignment(getter)); assert.equal(called, false);
  const changed = rehash({ ...f.sourced, policy: { ...f.sourced.policy, hash: "e".repeat(64) } });
  assert.throws(() => parseSourcedExecutionAssignment(changed), /hash differs/);
});
