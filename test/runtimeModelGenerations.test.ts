import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ModelGenerationHeldError,
  RuntimeModelGenerations,
} from "../src/server/orchestration/runtimeModelGenerations.ts";
import {
  emptyModelRegistry,
  registerExecutionProfile,
  savedSetupCodexCatalog,
  setRoleBinding,
  type ModelRegistry,
  type ProviderCatalog,
} from "../src/server/orchestration/modelRegistry.ts";
import type { ProjectConfiguration } from "../src/server/orchestration/projectConfiguration.ts";
import { configurationRevision } from "../src/server/orchestration/savedProjectConfigurationEvidence.ts";
import type { ModelGenerationTurnScope } from "../src/server/orchestration/runtimeModelGenerations.ts";
import { ExecutionSchedulingGate } from "../src/server/orchestration/executionScheduling.ts";

type VersionedConfiguration = Extract<ProjectConfiguration, { schema: "negi-project-configuration/2" }>;
type AdmissionOperation<T> = (current: ProjectConfiguration, history: ProjectConfiguration[]) => Promise<T>;

const PROJECT = "project-a";
const FOREIGN_PROJECT = "project-b";
const ACCOUNT = "account-" + "a".repeat(64);
const MODEL_A = "future/model-a";
const MODEL_B = "future/model-b";
const OBSERVED_AT = "2026-10-10T00:00:00.000Z";

const allCatalog = (): ProviderCatalog => savedSetupCodexCatalog([
  { model: MODEL_A, efforts: ["medium"], inputModalities: ["text"] },
  { model: MODEL_B, efforts: ["medium"], inputModalities: ["text"] },
], OBSERVED_AT, ACCOUNT);

const profileInput = (id: string, model: string, catalog: ProviderCatalog) => ({
  id,
  version: 1,
  adapterId: catalog.adapterId,
  adapterVersion: catalog.adapterVersion,
  providerId: catalog.providerId,
  accountRef: catalog.accountRef,
  model,
  effort: "medium",
  requiredInputModalities: ["text"],
});

function registry(coordinatorId = "coordinator-a", implementerId = "implementer-a"): ModelRegistry {
  const catalog = allCatalog();
  let next = emptyModelRegistry();
  for (const [id, model] of [
    ["coordinator-a", MODEL_A],
    ["coordinator-b", MODEL_B],
    ["implementer-a", MODEL_A],
    ["implementer-b", MODEL_B],
  ] as const) {
    next = registerExecutionProfile(next, profileInput(id, model, catalog), [catalog]);
  }
  const coordinator = next.profiles.find(profile => profile.id === coordinatorId)!;
  const implementer = next.profiles.find(profile => profile.id === implementerId)!;
  next = setRoleBinding(next, { scope: { kind: "global" }, role: "coordinator", profileId: coordinator.id,
    profileVersion: coordinator.version, profileHash: coordinator.hash }, [PROJECT]);
  return setRoleBinding(next, { scope: { kind: "global" }, role: "implementer", profileId: implementer.id,
    profileVersion: implementer.version, profileHash: implementer.hash }, [PROJECT]);
}

function projects(ids: readonly string[]) {
  // The broker only consumes project ids. The revision helper hashes this
  // shape, so keeping the fixture small makes each test's intent explicit.
  return ids.map(id => ({ id, executionId: id, preview: {} })) as never;
}

function revision(version: number, modelRegistry: ModelRegistry, projectIds: readonly string[] = [PROJECT], previousHash = "0".repeat(64)) {
  return configurationRevision(version, previousHash, projects(projectIds), modelRegistry) as VersionedConfiguration;
}

class SerializedAdmission {
  current: ProjectConfiguration;
  history: ProjectConfiguration[];
  calls = 0;
  private tail: Promise<void> = Promise.resolve();

  constructor(current: ProjectConfiguration, history: ProjectConfiguration[]) {
    this.current = structuredClone(current);
    this.history = structuredClone(history);
  }

  admitWithHistory<T>(configurationHash: string, operation: AdmissionOperation<T>): Promise<T> {
    const run = this.tail.then(async () => {
      this.calls++;
      const current = structuredClone(this.current);
      if (current.hash !== configurationHash) throw Error("configuration hash is no longer current");
      return operation(current, structuredClone(this.history));
    });
    // Every caller gets a fair place in the queue, including rejected calls.
    this.tail = run.then(() => undefined, () => undefined);
    return run;
  }
}

function fixture() {
  const catalog = allCatalog();
  const registryA = registry("coordinator-a", "implementer-a");
  const registryB = registry("coordinator-a", "implementer-b");
  const a = revision(1, registryA);
  const b = revision(2, registryB, [PROJECT], a.hash);
  const coordinatorHash = registryA.profiles.find(profile => profile.id === "coordinator-a")!.hash;
  return { catalog, registryA, registryB, a, b, coordinatorHash };
}

function broker(boot: VersionedConfiguration, admission: SerializedAdmission,
  coordinatorHash: string, catalogs: () => readonly ProviderCatalog[] = () => [allCatalog()]) {
  return new RuntimeModelGenerations({ configuration: admission, boot, coordinatorHash, catalogs });
}

function assertHeld(error: unknown, reason: ModelGenerationHeldError["reason"]) {
  assert.ok(error instanceof ModelGenerationHeldError);
  assert.equal(error.reason, reason);
}

test("a turn reuses only its own live generation lease and rejects released or nested scope", async () => {
  const { a, b, coordinatorHash } = fixture(), admission = new SerializedAdmission(a, [a, b]);
  const generations = broker(a, admission, coordinatorHash);
  let scope!: ModelGenerationTurnScope, callbacks = 0, late!: () => Promise<void>, releaseLate!: () => void;
  const lateGate = new Promise<void>(resolve => { releaseLate = resolve; });
  let inherited!: Promise<void>;
  await generations.withCurrentTurn(async admitted => {
    scope = admitted;
    await generations.admitCurrent(async () => { callbacks++; });
    await admitted.run(() => generations.admitTask({ version: a.version, hash: a.hash }, PROJECT, async () => { callbacks++; }));
    await assert.rejects(generations.activate(b.hash), /cannot borrow a running turn/);
    await assert.rejects(generations.withCurrentTurn(async () => {}), /nested turn/);
    late = () => admitted.run(() => generations.admitCurrent(async () => { callbacks++; }));
    inherited = lateGate.then(() => generations.admitCurrent(async () => { callbacks++; }));
    void inherited.catch(() => {});
    assert.equal(admission.calls, 1);
  });
  assert.equal(callbacks, 2);
  await assert.rejects(async () => scope.run(async () => { callbacks++; }), /no longer admitted/);
  await assert.rejects(async () => late(), /no longer admitted/);
  releaseLate(); await assert.rejects(inherited, /no longer admitted/);
  assert.equal(callbacks, 2); assert.equal(admission.calls, 1);
});

test("a terminal callback cannot release its generation while an accepted host tool is saving", async () => {
  const { a, b, coordinatorHash } = fixture(), admission = new SerializedAdmission(a, [a, b]);
  const generations = broker(a, admission, coordinatorHash);
  let started!: () => void, finish!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; }), gate = new Promise<void>(resolve => { finish = resolve; });
  let tool!: Promise<string>, released = false;
  const turn = generations.withCurrentTurn(async scope => {
    tool = scope.run(async () => { started(); await gate; return generations.admitCurrent(async () => generations.activeHash); });
    await entered;
    // Simulate a provider result loss; the accepted tool is still running.
    return "provider-terminal";
  }).then(value => { released = true; return value; });
  await entered; await new Promise(resolve => setImmediate(resolve));
  assert.equal(released, false); assert.equal(admission.calls, 1);
  finish(); assert.equal(await tool, a.hash); assert.equal(await turn, "provider-terminal"); assert.equal(released, true);
});

test("scheduler release defers a queued Task until fresh admission outside the completed turn context", async () => {
  const { a, b, coordinatorHash } = fixture(), admission = new SerializedAdmission(a, [a, b]);
  const generations = broker(a, admission, coordinatorHash);
  let resolve!: () => void, decline!: (error: unknown) => void, ran = false, delayed!: () => void;
  const queued = new Promise<void>((accept, reject) => { resolve = accept; decline = reject; });
  const failure = Error("provider failed after releasing capacity");
  await assert.rejects(generations.withCurrentTurn(async () => {
    const pump = () => {
      void generations.admitTask({version:a.version,hash:a.hash},PROJECT,async () => { ran = true; }).then(resolve,decline);
    };
    generations.deferAfterTurn(pump);
    delayed = () => generations.deferAfterTurn(pump);
    assert.equal(ran,false); assert.equal(admission.calls,1);
    throw failure;
  }), error => error===failure);
  await queued; assert.equal(ran,true); assert.equal(admission.calls,2);
  // An old detached release notification is also a new admission, never a
  // borrow of the closed ALS scope.
  delayed(); await new Promise(resolve=>setImmediate(resolve)); assert.equal(admission.calls,3);
});

test("unknown native release never starts queued work and unawaited borrowers are drained", async () => {
  const { a, coordinatorHash } = fixture();
  let finish!:()=>void, entered!:()=>void, pump=0, released=false;
  const gate=new Promise<void>(resolve=>{finish=resolve;}),inside=new Promise<void>(resolve=>{entered=resolve;});
  const releaseFailure=Error("native release unknown");
  const generations=new RuntimeModelGenerations({boot:a,coordinatorHash,catalogs:()=>[allCatalog()],configuration:{
    async admitWithHistory(_hash,run){await run(structuredClone(a),[structuredClone(a)]);released=true;throw releaseFailure;}
  }});
  const turn=generations.withCurrentTurn(async()=>{
    generations.deferAfterTurn(()=>{pump++;});
    void generations.admitCurrent(async()=>{entered();await gate;});
  });
  await inside;await new Promise(resolve=>setImmediate(resolve));assert.equal(released,false);assert.equal(pump,0);
  finish();await assert.rejects(turn,error=>error===releaseFailure);assert.equal(released,true);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(pump,0);
});

test("outside scheduler hints wait through acquire and release without inheriting a closed turn scope", async () => {
  const { a, coordinatorHash } = fixture(); let acquire!: () => void, release!: () => void, entered!: () => void, calls = 0, wakes = 0;
  const acquireGate = new Promise<void>(resolve => { acquire = resolve; }), releaseGate = new Promise<void>(resolve => { release = resolve; });
  const terminal = new Promise<void>(resolve => { entered = resolve; });
  const generations = new RuntimeModelGenerations({ boot: a, coordinatorHash, catalogs: () => [allCatalog()], configuration: {
    async admitWithHistory(_hash, run) { calls++; await acquireGate; const value = await run(a, [a]); entered(); await releaseGate; return value; }
  } });
  const pump = () => { wakes++; }; let oldScope!: ModelGenerationTurnScope;
  const turn = generations.withCurrentTurn(async scope => { oldScope = scope; return "completed"; });
  const beforeAcquire = generations.deferAfterTurn(pump); assert.equal(wakes, 0); acquire(); await terminal;
  assert.equal(generations.deferAfterTurn(pump), beforeAcquire, "same wake remains coalesced after callback completion");
  await new Promise(resolve => setImmediate(resolve)); assert.equal(wakes, 0);
  assert.throws(() => oldScope.run(async () => {}), /no longer admitted/);
  release(); assert.equal(await turn, "completed"); assert.equal(await beforeAcquire, "invoked"); assert.equal(wakes, 1); assert.equal(calls, 1);
});

for (const callbackFails of [false, true]) test(`release failure acknowledges a hold even when callback ${callbackFails ? "throws the identical error" : "succeeds"}`, async () => {
  const { a, coordinatorHash } = fixture(); const failure = Error("owned release unknown"); let callbacks = 0, calls = 0;
  const generations = new RuntimeModelGenerations({ boot: a, coordinatorHash, catalogs: () => [allCatalog()], configuration: {
    async admitWithHistory(_hash, run) { calls++; await run(a, [a]); throw failure; }
  } });
  let result!: Promise<"invoked" | "held">;
  await assert.rejects(generations.withCurrentTurn(async () => {
    result = generations.deferAfterTurn(() => { callbacks++; }); if (callbackFails) throw failure; return "completed";
  }), error => error === failure);
  assert.equal(await result, "held"); assert.equal(callbacks, 0); assert.equal(calls, 1);
  const view = generations.inspect(a); assert.equal(view.holdReason, "settings-release-unconfirmed"); assert.equal(view.canActivate, false);
  assert.deepEqual(generations.active(), { version: a.version, hash: a.hash });
  assert.equal(await generations.deferAfterTurn(() => { callbacks++; }), "held");
  await assert.rejects(generations.withCurrentTurn(async () => { callbacks++; }), /再起動/);
  await assert.rejects(generations.admitCurrent(async () => { callbacks++; }), /再起動/);
  await assert.rejects(generations.admitTask({ version: a.version, hash: a.hash }, PROJECT, async () => { callbacks++; }), /再起動/);
  await assert.rejects(generations.activate(a.hash), /再起動/); assert.equal(calls, 1); assert.equal(callbacks, 0);
});

test("a successful release preserves callback error identity and isolates a failed host display wake", async () => {
  const { a, coordinatorHash } = fixture(), admission = new SerializedAdmission(a, [a]), generations = broker(a, admission, coordinatorHash);
  const failure = Error("owned callback failure"); let healthy = 0, bad!: Promise<"invoked" | "held">, good!: Promise<"invoked" | "held">;
  await assert.rejects(generations.withCurrentTurn(async () => {
    bad = generations.deferAfterTurn(() => { throw Error("owned observer failure"); });
    good = generations.deferAfterTurn(() => { healthy++; }); throw failure;
  }), error => error === failure);
  assert.equal(await bad, "held"); assert.equal(await good, "invoked"); assert.equal(healthy, 1); assert.equal(generations.inspect(a).status, "active");
});

test("an acquire rejection settles waiting hints as held without claiming that a generation became active", async () => {
  const { a, coordinatorHash } = fixture(); let rejectAcquire!: () => void, callbacks = 0;
  const failedAcquire = new Promise<void>((_resolve, reject) => { rejectAcquire = () => reject(Error("owned acquire denied")); });
  const generations = new RuntimeModelGenerations({ boot: a, coordinatorHash, catalogs: () => [allCatalog()], configuration: {
    async admitWithHistory() { await failedAcquire; throw Error("unreachable"); }
  } });
  const consumer = new ExecutionSchedulingGate(); consumer.bind(operation => generations.deferAfterTurn(operation));
  const turn = generations.withCurrentTurn(async () => { callbacks++; });
  const acknowledgement = consumer.schedule(() => { callbacks++; }); rejectAcquire();
  await assert.rejects(turn, /owned acquire denied/); assert.equal(await acknowledgement, "held");
  assert.equal(callbacks, 0); assert.equal(consumer.held, true); assert.equal(generations.inspect(a).status, "active");
  assert.deepEqual(generations.active(), { version: a.version, hash: a.hash });
});

test("a wake that starts another turn defers the remaining flush entries until that turn releases", async () => {
  const { a, coordinatorHash } = fixture(), admission = new SerializedAdmission(a, [a]), generations = broker(a, admission, coordinatorHash);
  let release!: () => void, entered!: () => void, second = 0, nested!: Promise<void>;
  const gate = new Promise<void>(resolve => { release = resolve; }), inside = new Promise<void>(resolve => { entered = resolve; });
  const first = generations.deferAfterTurn(() => { nested = generations.withCurrentTurn(async () => { entered(); await gate; }); });
  const later = generations.deferAfterTurn(() => { second++; });
  await inside; assert.equal(await first, "invoked"); assert.equal(second, 0);
  release(); await nested; assert.equal(await later, "invoked"); assert.equal(second, 1);
});

test("active generation is an immutable pointer and inspect reports the saved generation", () => {
  const { a, coordinatorHash } = fixture();
  const admission = new SerializedAdmission(a, [a]);
  const generations = broker(a, admission, coordinatorHash);

  const pointer = generations.active();
  pointer.version = 999;
  pointer.hash = "0".repeat(64);
  assert.deepEqual(generations.active(), { version: a.version, hash: a.hash });
  assert.equal(generations.activeHash, a.hash);

  const state = generations.inspect(a);
  assert.equal(state.status, "active");
  assert.equal(state.canActivate, false);
  assert.equal(state.saved?.hash, a.hash);
  assert.equal(state.holdReason, null);
});

test("compatible implementer generation activates and restores an older signed revision", async () => {
  const { a, b, coordinatorHash } = fixture();
  const admission = new SerializedAdmission(b, [a, b]);
  const generations = broker(a, admission, coordinatorHash);

  const pending = generations.inspect(b);
  assert.equal(pending.status, "pending");
  assert.equal(pending.canActivate, true);

  const activated = await generations.activate(b.hash);
  assert.deepEqual(activated.active, { version: b.version, hash: b.hash });
  assert.equal(generations.activeHash, b.hash);

  admission.current = a;
  const restored = await generations.activate(a.hash);
  assert.deepEqual(restored.active, { version: a.version, hash: a.hash });
  assert.equal(generations.activeHash, a.hash);
  assert.deepEqual(admission.history, [a, b], "activation does not rewrite signed history");
});

test("stale activation hashes are rejected without moving the active pointer", async () => {
  const { a, b, coordinatorHash } = fixture();
  const admission = new SerializedAdmission(b, [a, b]);
  const generations = broker(a, admission, coordinatorHash);

  await assert.rejects(generations.activate(a.hash));
  assert.equal(generations.activeHash, a.hash);
});

test("coordinator changes and project changes stay held until their required lifecycle", async () => {
  const { a, registryA, coordinatorHash } = fixture();
  const changedCoordinator = revision(2, registry("coordinator-b", "implementer-a"), [PROJECT], a.hash);
  const changedProjects = revision(2, registryA, [FOREIGN_PROJECT], a.hash);

  const coordinatorAdmission = new SerializedAdmission(changedCoordinator, [a, changedCoordinator]);
  const coordinatorGeneration = broker(a, coordinatorAdmission, coordinatorHash);
  const coordinatorState = coordinatorGeneration.inspect(changedCoordinator);
  assert.equal(coordinatorState.status, "held");
  assert.equal(coordinatorState.holdReason, "coordinator-handoff-required");
  await assert.rejects(coordinatorGeneration.activate(changedCoordinator.hash), error => {
    assertHeld(error, "coordinator-handoff-required");
    return true;
  });
  assert.equal(coordinatorGeneration.activeHash, a.hash);

  const projectAdmission = new SerializedAdmission(changedProjects, [a, changedProjects]);
  const projectGeneration = broker(a, projectAdmission, coordinatorHash);
  const projectState = projectGeneration.inspect(changedProjects);
  assert.equal(projectState.status, "held");
  assert.equal(projectState.holdReason, "project-settings-require-restart");
  await assert.rejects(projectGeneration.activate(changedProjects.hash), error => {
    assertHeld(error, "project-settings-require-restart");
    return true;
  });
  assert.equal(projectGeneration.activeHash, a.hash);
});

test("catalog absence and a missing selected model hold activation", async () => {
  const { a, b, coordinatorHash } = fixture();
  const noCatalogAdmission = new SerializedAdmission(b, [a, b]);
  const noCatalog = broker(a, noCatalogAdmission, coordinatorHash, () => []);
  assert.equal(noCatalog.inspect(b).holdReason, "catalog-unavailable");
  await assert.rejects(noCatalog.activate(b.hash), error => {
    assertHeld(error, "catalog-unavailable");
    return true;
  });

  const onlyA = savedSetupCodexCatalog([
    { model: MODEL_A, efforts: ["medium"], inputModalities: ["text"] },
  ], OBSERVED_AT, ACCOUNT);
  const missingModelAdmission = new SerializedAdmission(b, [a, b]);
  const missingModel = broker(a, missingModelAdmission, coordinatorHash, () => [onlyA]);
  assert.equal(missingModel.inspect(b).status, "held");
  assert.equal(missingModel.inspect(b).holdReason, "profile-unavailable");
  await assert.rejects(missingModel.activate(b.hash), error => {
    assertHeld(error, "profile-unavailable");
    return true;
  });
});

test("an old Task generation remains admissible after a compatible generation is active", async () => {
  const { a, b, coordinatorHash } = fixture();
  const admission = new SerializedAdmission(b, [a, b]);
  const generations = broker(a, admission, coordinatorHash);
  await generations.activate(b.hash);

  let operations = 0;
  const result = await generations.admitTask({ version: a.version, hash: a.hash }, PROJECT, async () => {
    operations++;
    return "admitted-old-task";
  });
  assert.equal(result, "admitted-old-task");
  assert.equal(operations, 1);
});

test("Task admission rejects unknown history pins, foreign project pins and inactive projects before operation", async () => {
  const { a, b, coordinatorHash } = fixture();
  const admission = new SerializedAdmission(b, [a, b]);
  const generations = broker(a, admission, coordinatorHash);
  await generations.activate(b.hash);
  admission.history = [b];
  let operations = 0;

  await assert.rejects(generations.admitTask({ version: a.version, hash: a.hash }, PROJECT, async () => {
    operations++;
  }), /original signed Task generation missing/);
  assert.equal(operations, 0);

  const oldProjectRevision = revision(1, a.modelRegistry, [FOREIGN_PROJECT]);
  const inactiveAdmission = new SerializedAdmission(b, [oldProjectRevision, b]);
  const inactiveGeneration = broker(b, inactiveAdmission, coordinatorHash);
  await assert.rejects(inactiveGeneration.admitTask({ version: oldProjectRevision.version, hash: oldProjectRevision.hash },
    PROJECT, async () => {
      operations++;
    }), /original signed Task generation missing/);
  assert.equal(operations, 0);

  await assert.rejects(inactiveGeneration.admitTask({ version: oldProjectRevision.version, hash: oldProjectRevision.hash },
    FOREIGN_PROJECT, async () => {
      operations++;
    }), /Task project is no longer active/);
  assert.equal(operations, 0);
});

test("invalid inputs and captured revision mismatches do not run operations", async () => {
  const { a, b, coordinatorHash } = fixture();
  const admission = new SerializedAdmission(a, [a, b]);
  const generations = broker(a, admission, coordinatorHash);
  const callsBeforeInvalidHash = admission.calls;

  await assert.rejects(generations.activate("not-a-sha256"), /saved revision required/);
  assert.equal(admission.calls, callsBeforeInvalidHash, "format validation precedes admission");

  admission.current = b;
  let operations = 0;
  await assert.rejects(generations.admitCurrent(async () => {
    operations++;
  }), /configuration hash is no longer current|active signed revision differs/);
  assert.equal(operations, 0);
  assert.equal(generations.activeHash, a.hash);
});

test("activation waits behind a captured admission lease and cannot publish early", async () => {
  const { a, b, coordinatorHash } = fixture();
  const admission = new SerializedAdmission(a, [a, b]);
  const generations = broker(a, admission, coordinatorHash);
  let release!: () => void;
  let started!: () => void;
  const startedPromise = new Promise<void>(resolve => { started = resolve; });
  const releasePromise = new Promise<void>(resolve => { release = resolve; });

  const operation = generations.admitCurrent(async () => {
    started();
    await releasePromise;
    return "lease-complete";
  });
  await startedPromise;

  const activation = generations.activate(b.hash).then(
    () => ({ ok: true as const }),
    error => ({ ok: false as const, error }),
  );
  await Promise.resolve();
  assert.equal(generations.activeHash, a.hash, "queued activation cannot move the pointer");

  release();
  assert.equal(await operation, "lease-complete");
  const outcome = await activation;
  assert.equal(outcome.ok, false);
  assert.equal(generations.activeHash, a.hash);
});
