import assert from 'node:assert/strict';
import {test} from 'node:test';
import {registeredTask3WorkflowFixture} from './helpers/task3WorkflowFixture.ts';
import {task3SharedSchedulerFixture} from './helpers/task3SharedSchedulerFixture.ts';
import {Task3StepScheduler,readOriginalTask3StepClaim} from '../src/server/orchestration/task3StepScheduling.ts';
import {Task3WorkflowService} from '../src/server/orchestration/task3WorkflowService.ts';
import {task3ScheduledWork,task3SchedulerEvent} from '../src/server/orchestration/task3SchedulerWork.ts';
for(const mode of ['request-mutation','configuration-mutation','concurrent-close'] as const)test('original shared-claim observation rejects '+mode+' across the asynchronous ledger read',{timeout:600000},async()=>{
 const f=await registeredTask3WorkflowFixture('native-startup');const {scheduler}=await task3SharedSchedulerFixture(f);const admission=new Task3StepScheduler(f.authority,scheduler);
 let closing: Promise<void> | null=null,dispatched=0;const marker=Error('expected poisoned observation');
 const service=new Task3WorkflowService(f.authority,{assertSupported:async()=>{},close:async()=>{},execute:async(request,_signal,dispatch)=>{
  dispatched++;assert.ok(dispatch.admission);
  await assert.rejects(readOriginalTask3StepClaim({...dispatch.admission},f.config,request),/original matching/);
  const mutableRequest=structuredClone(request),mutableConfig=structuredClone(f.config),originalRead=admission.scheduler.read.bind(admission.scheduler);
  let armed=true;
  admission.scheduler.read=async()=>{
   const result=await originalRead();
   if(armed){armed=false;if(mode==='request-mutation')mutableRequest.predecessors.push({stepId:'foreign',outcomeSha256:'a'.repeat(64),outputs:[]});
    else if(mode==='configuration-mutation')mutableConfig.runId='changed-during-read';
    else{closing=admission.close();void closing.catch(()=>{});}}
   return result;
  };
  await assert.rejects(readOriginalTask3StepClaim(dispatch.admission,mutableConfig,mutableRequest));
  await assert.rejects(readOriginalTask3StepClaim(dispatch.admission,f.config,request),/original matching|invalid/);
  throw marker;
 }},()=>{},admission);
 try{await assert.rejects(service.run(f.id),error=>error===marker);assert.equal(dispatched,1);if(closing)await assert.rejects(closing,/unresolved/);}
 finally{await assert.rejects(service.close(),/unresolved/);await f.brain.stop();await f.tasks.close();}
});

test('local inspection cannot use a shared claim that closed before the final ledger read', {timeout:600000}, async () => {
  const fixture = await registeredTask3WorkflowFixture('native-startup');
  const {scheduler} = await task3SharedSchedulerFixture(fixture);
  const admission = new Task3StepScheduler(fixture.authority, scheduler);
  const marker = Error('claim closed during inspection');
  const service = new Task3WorkflowService(fixture.authority, {
    assertSupported: async () => {}, close: async () => {}, execute: async (request, _signal, dispatch) => {
      assert.ok(dispatch.admission);
      const work = task3ScheduledWork(fixture.config, request.stepId);
      await assert.rejects(readOriginalTask3StepClaim(dispatch.admission, fixture.config, request, async () => {
        await admission.scheduler.append(task3SchedulerEvent(work, 'task3-unknown-' + work.id, new Date().toISOString(), {
          type: 'unknown', workId: work.id, reason: 'Original result requires reconciliation',
        }));
      }), /original shared claim changed/);
      await assert.rejects(readOriginalTask3StepClaim(dispatch.admission, fixture.config, request), /original matching/);
      throw marker;
    },
  }, () => {}, admission);
  try {
    await assert.rejects(service.run(fixture.id), error => error === marker);
    const retained = (await admission.scheduler.read()).state?.entries.find(entry => entry.work.id.startsWith('task3-'));
    assert.equal(retained?.status, 'needs_reconciliation');
  } finally {
    await assert.rejects(service.close(), /unresolved/);
    await fixture.close();
  }
});
