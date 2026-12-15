import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir,readFile,rm,writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setup,git } from "./helpers/taskAuthoringFixture.ts";
import { LocalTaskService } from "../src/server/orchestration/taskService.ts";
import { LocalReviewService,ReviewDecisionBusyError } from "../src/server/orchestration/reviewService.ts";
import { LocalIntegrationReviewService } from "../src/server/orchestration/integrationReviewService.ts";
import { LocalIntegrationExecutionService } from "../src/server/orchestration/integrationExecution.ts";
import { MasterConversationInventory } from "../src/server/orchestration/masterConversationInventory.ts";
import { RuntimeJournalInventory } from "../src/server/orchestration/runtimeJournalInventory.ts";
import { masterStorageTicket } from "../src/server/orchestration/masterStorageGuard.ts";
import type { TaskResultSource } from "../src/server/orchestration/taskResults.ts";

function gate(){let resolve!:()=>void;const promise=new Promise<void>(accept=>resolve=accept);return{promise,resolve};}
const windows={skip:process.platform!=="win32"};
async function fixture(run:(f:Awaited<ReturnType<typeof setup>>,tasks:LocalTaskService,reviews:LocalReviewService,inventory:RuntimeJournalInventory,
  registration:{root:string;turnRoot:string;schedulerPath:string})=>Promise<void>){
  const f=await setup();let tasks:LocalTaskService|undefined;
  try{
    await f.tasks.close();
    const registration={root:join(f.catalog.stateRoot,"master-conversations"),turnRoot:join(f.catalog.stateRoot,"master-turns"),schedulerPath:f.config.schedulerPath};
    await mkdir(registration.turnRoot);
    await f.tasks.masterConversationAuthority("native-master").assertIdle(f.repo);
    const stage=new MasterConversationInventory({root:registration.root,masterId:"native-master",recoveryContext:registration});
    await stage.initialize();
    const inventory=new RuntimeJournalInventory(registration),preview=await inventory.previewBaseline();
    await inventory.adoptBaseline({decisionId:randomUUID(),expectedProofSha256:preview.proofSha256});
    tasks=await LocalTaskService.open(f.catalog,f.runtime,{storage:"indexed"});
    const reviews=await LocalReviewService.open({storageRoot:join(f.root,"reviews"),writableRoots:[f.repo],cases:[]});
    await tasks.connectReviews(reviews);
    await run(f,tasks,reviews,inventory,registration);
    assert.deepEqual(f.calls(),{astra:0,sol:0});
    assert.equal((await inventory.audit()).state,"clean");
  }finally{await tasks?.close();await f.close();}
}

test("indexed background publication takes native storage before source; a concurrent Master waits and then succeeds",windows,async()=>fixture(async(f,tasks,reviews,inventory,registration)=>{
  const entered=gate(),release=gate();let foregroundEntered=false;
  const observer=tasks as unknown as {resultSource:(id:string)=>Promise<unknown>;publishResult:(id:string)=>Promise<void>};
  const original=observer.resultSource.bind(tasks);let first=true;
  observer.resultSource=async id=>{if(first){first=false;assert.ok(masterStorageTicket(registration.root));entered.resolve();await release.promise;}return original(id);};
  const background=tasks.resultNotifications();await entered.promise;
  const foreground=tasks.masterTurnAdmission("native-master",{resident:true}).withStorage!(async()=>{
    foregroundEntered=true;await observer.publishResult(f.config.runId);
    return tasks.prepareResultContext("native-master","same-thread","explicit new input");
  });
  const completed=Promise.all([background,foreground]);
  try{await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(foregroundEntered,false);}
  finally{release.resolve();}
  assert.deepEqual(await completed,[[],null]);assert.equal(foregroundEntered,true);
  assert.equal(masterStorageTicket(registration.root),undefined);
  await reviews.withResultSource(()=>reviews.withResultSource(async()=>assert.ok(masterStorageTicket(registration.root))));
}));

test("indexed browser notification restoration reads saved history without reconciling Task sources", windows, async () => fixture(async (f, tasks, _reviews, _inventory, registration) => {
  const configSha256 = tasks.dispatchCatalog().find(run => run.id === f.config.runId)!.configSha256;
  const source: TaskResultSource = { core: { runId: f.config.runId, title: "Saved result", project: "fixture", taskId: "NT-TASK-FIXTURE",
    version: 1, configSha256, status: "blocked", verificationOutcome: null, acceptedBy: null, reviewId: null, reason: null, origin: { kind: "browser" } },
    sourceSha256: "a".repeat(64), facts: { resultRevision: 0, artifactSha256: null } };
  const observer = tasks as unknown as { resultSource: (id: string) => Promise<TaskResultSource | null> };
  let reads = 0;
  observer.resultSource = async () => { reads++; assert.ok(masterStorageTicket(registration.root)); return source; };
  const recovered = await tasks.resultNotifications(); assert.equal(recovered.length, 1); assert.ok(reads >= 2);
  const resultLog = join(f.catalog.stateRoot, "task-results", "results.jsonl");
  const before = await readFile(resultLog); const initialReads = reads;
  observer.resultSource = async () => { reads++; throw Error("current source intentionally unavailable"); };
  assert.deepEqual(await tasks.resultNotificationSnapshot(), recovered); assert.equal(reads, initialReads);
  assert.deepEqual(await readFile(resultLog), before);
  // The display snapshot does not replace fresh reconciliation for a new turn.
  await assert.rejects(tasks.resultNotifications()); assert.equal(reads, initialReads + 1);
  assert.deepEqual(await readFile(resultLog), before);
}));

test("indexed distinct source gates reenter an active ancestor while an unrelated operation remains excluded", windows, async () => fixture(async (f, tasks, reviews, inventory, registration) => {
  const source = await LocalReviewService.open({ storageRoot: join(f.root, "other-reviews"), writableRoots: [], cases: [] });
  source.bindResultSourceStorage(registration, operation => inventory.withStorage(operation));
  const entered = gate(), release = gate(); let competing = false;
  const publication = reviews.withResultSource(async () => {
    const owner = JSON.parse(await readFile(join(f.root, "reviews", "result-source.lock"), "utf8"));
    await source.withResultSource(() => reviews.withResultSource(async () => {
      assert.ok(masterStorageTicket(registration.root));
      assert.equal(JSON.parse(await readFile(join(f.root, "reviews", "result-source.lock"), "utf8")).id, owner.id);
      entered.resolve(); await release.promise;
    }));
  });
  await entered.promise;
  const sibling = reviews.withResultSource(async () => { competing = true; assert.ok(masterStorageTicket(registration.root)); });
  try { await new Promise<void>(resolve => setImmediate(resolve)); assert.equal(competing, false); }
  finally { release.resolve(); }
  await Promise.all([publication, sibling]); assert.equal(competing, true);
}));

test("indexed integration decisions acquire native storage before decision lock and nested scheduler access", windows, async () => fixture(async (f, tasks, reviews, inventory, registration) => {
  const service = await LocalIntegrationExecutionService.open(f.authoring, tasks, reviews), id = "integration-" + randomUUID();
  const directory = join(f.root, "authoring", "integrations", id); await mkdir(directory);
  const observer = service as unknown as { withDecision<T>(setup: { id: string }, operation: () => Promise<T>): Promise<T> };
  const entered = gate(), release = gate(); let stopEntered = false;
  try {
    const publication = inventory.withStorage(async () => {
      entered.resolve(); await release.promise;
      return observer.withDecision({ id }, async () => {
        assert.ok(masterStorageTicket(registration.root));
        await tasks.registeredScheduler(f.config.schedulerPath).read(); return "published";
      });
    });
    await entered.promise;
    const stop = observer.withDecision({ id }, async () => {
      stopEntered = true; assert.ok(masterStorageTicket(registration.root));
      await tasks.registeredScheduler(f.config.schedulerPath).read(); return "stop observed";
    });
    await new Promise<void>(resolve => setImmediate(resolve)); assert.equal(stopEntered, false);
    await assert.rejects(readFile(join(directory, "decision.lock")), { code: "ENOENT" });
    release.resolve(); assert.deepEqual(await Promise.all([publication, stop]), ["published", "stop observed"]);
    assert.equal(stopEntered, true);
  } finally { release.resolve(); await service.close(); }
}));

test("indexed foreground preparation leaves background publication outside the source gate until native storage releases",windows,async()=>fixture(async(f,tasks,reviews,inventory,registration)=>{
  const entered=gate(),release=gate();let backgroundEntered=false;
  const observer=tasks as unknown as {resultSource:(id:string)=>Promise<unknown>;publishResult:(id:string)=>Promise<void>};
  const original=observer.resultSource.bind(tasks);
  observer.resultSource=async id=>{assert.ok(masterStorageTicket(registration.root));backgroundEntered=true;return original(id);};
  const foreground=tasks.masterTurnAdmission("native-master",{resident:true}).withStorage!(async()=>{
    assert.ok(masterStorageTicket(registration.root));entered.resolve();await release.promise;
    // Nested source/current-check calls retain both owning scopes.
    return reviews.withResultSource(()=>reviews.withResultSource(async()=>{
      await tasks.registeredScheduler(f.config.schedulerPath).read();return "foreground completed";
    }));
  });
  await entered.promise;const background=observer.publishResult(f.config.runId),completed=Promise.all([foreground,background]);
  try{await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(backgroundEntered,false);}
  finally{release.resolve();}
  assert.equal((await completed)[0],"foreground completed");assert.equal(backgroundEntered,true);
}));

test("native source binding rejects a different registration and an orphan source owner still fails closed and releases storage",windows,async()=>fixture(async(f,tasks,reviews,inventory,registration)=>{
  // Same registration must preserve the first guard, even after use.
  await reviews.withResultSource(async()=>{});
  reviews.bindResultSourceStorage(registration,async()=>{throw Error("Replacement must not run");});
  await reviews.withResultSource(async()=>assert.ok(masterStorageTicket(registration.root)));
  for(const field of ["root","turnRoot","schedulerPath"] as const)
    assert.throws(()=>reviews.bindResultSourceStorage({...registration,[field]:registration[field]+"-other"},operation=>operation()),/cannot change/);
  for(const field of ["root","turnRoot","schedulerPath"] as const)
    assert.throws(()=>reviews.assertResultSourceStorage({...registration,[field]:registration[field].toUpperCase()}),/must share/);
  const path=join(f.root,"reviews","result-source.lock"),owner=JSON.stringify({schema:"negi-result-source-owner/1",id:randomUUID(),pid:0,acquiredAt:new Date().toISOString()})+"\n";
  await writeFile(path,owner,{flag:"wx"});
  try{
    await assert.rejects(reviews.withResultSource(async()=>{throw Error("Orphan owner must exclude the action");}),ReviewDecisionBusyError);
    assert.equal(await readFile(path,"utf8"),owner);
    await inventory.withStorage(async()=>assert.ok(masterStorageTicket(registration.root)));
  }finally{await rm(path);}
}));

test("legacy review keeps its source guard and refuses late native binding; native guard errors retain their identity",async()=>{
  const f=await setup();
  try{
    const registration={root:join(f.root,"native"),turnRoot:join(f.root,"turns"),schedulerPath:f.config.schedulerPath};
    const legacy=await LocalReviewService.open({storageRoot:join(f.root,"legacy-review"),writableRoots:[f.repo],cases:[]});
    assert.equal(await legacy.withResultSource(async()=>"legacy source"),"legacy source");
    legacy.assertResultSourceStorage(null);
    assert.throws(()=>legacy.assertResultSourceStorage(undefined as never),/requires explicit/);
    assert.throws(()=>legacy.bindResultSourceStorage(registration,operation=>operation()),/cannot change/);
    const guarded=await LocalReviewService.open({storageRoot:join(f.root,"guarded-review"),writableRoots:[f.repo],cases:[]}),error=Error("native guard unavailable");
    guarded.bindResultSourceStorage(registration,async()=>{throw error});
    await assert.rejects(guarded.withResultSource(async()=>{throw Error("Must not enter source");}),value=>value===error);
  }finally{await f.close();}
});

test("indexed integration rejects a foreign native root sharing the review store before reading or registering sources",windows,async()=>fixture(async(f,tasks,reviews,inventory,registration)=>{
  await fixture(async(other,otherTasks,otherReviews,otherInventory,otherRegistration)=>{
    assert.notEqual(registration.root,otherRegistration.root);
    const sharedReview=await LocalReviewService.open({storageRoot:join(f.root,"reviews"),writableRoots:[other.repo],cases:[]});
    // The existing source authority is immutable. Use a separately opened
    // participant for the foreign registration sharing this physical root.
    const foreignTasks=await LocalTaskService.open(other.catalog,other.runtime,{storage:"indexed"});
    try {
    await foreignTasks.connectReviews(sharedReview);
    assert.deepEqual(foreignTasks.resultSourceStorageRegistration(),otherRegistration);
    const foreign=await foreignTasks.integrationSource(other.config.runId,false),local=await tasks.integrationSource(f.config.runId,false);
    assert.ok(Object.isFrozen(foreign.resultStorage));
    const foreignHead=(await otherInventory.audit()).head,localHead=(await inventory.audit()).head;
    let reads=0;
    const guarded={...foreign,readState:async()=>{reads++;throw Error("Foreign source must not be read")},
      readManifest:async()=>{reads++;throw Error("Foreign manifest must not be read")},
      readCurrent:async()=>{reads++;throw Error("Foreign pair must not be read")}};
    const scheduler=foreignTasks.registeredScheduler(other.config.schedulerPath);
    const options={id:"mixed-registration",title:"Rejected integration",checkout:other.repo,baseSha:git(other.repo,["rev-parse","HEAD"]),
      outputDir:other.config.outputDir,evidenceSha256:"0".repeat(64),limits:"Synthetic only",sources:[guarded,guarded],scheduler};
    await assert.rejects(LocalIntegrationReviewService.register([options],reviews),/must share the review result storage registration/);
    for(const field of ["root","turnRoot","schedulerPath"] as const){
      const changed={...local,resultStorage:{...registration,[field]:registration[field]+"-different"}};
      await assert.rejects(LocalIntegrationReviewService.register([{...options,sources:[changed,changed]}],reviews),/must share the review result storage registration/);
    }
    await assert.rejects(LocalIntegrationReviewService.register([{...options,sources:[local,local],scheduler}],reviews),/Integration scheduler must share/);
    await assert.rejects(LocalIntegrationReviewService.register([{...options,sources:[{...local,resultStorage:null},local]}],reviews),/must share the review result storage registration/);
    await assert.rejects(LocalIntegrationReviewService.register([{...options,sources:[{...local,resultStorage:undefined as never},local]}],reviews),/requires explicit/);
    const taskCatalog=join(other.root,"mixed-task-catalog.json"),reviewCatalog=join(other.root,"shared-review-catalog.json");
    await writeFile(taskCatalog,JSON.stringify(other.catalog));
    await writeFile(reviewCatalog,JSON.stringify({storageRoot:join(f.root,"reviews"),writableRoots:[other.repo],cases:[]}));
    await assert.rejects(LocalIntegrationReviewService.open({integrations:[{...options,taskCatalog,reviewCatalog,
      sourceRunIds:["synthetic-one","synthetic-two"]}]},reviews,undefined,{storage:"indexed"}),/must share the review result storage registration/);
    assert.equal(reads,0);assert.deepEqual(reviews.list(),[]);assert.deepEqual(sharedReview.list(),[]);
    assert.deepEqual((await inventory.audit()).head,localHead);assert.deepEqual((await otherInventory.audit()).head,foreignHead);
    await inventory.withStorage(async()=>assert.ok(masterStorageTicket(registration.root)));
    await otherInventory.withStorage(async()=>assert.ok(masterStorageTicket(otherRegistration.root)));
    } finally { await foreignTasks.close(); }
  });
}));
