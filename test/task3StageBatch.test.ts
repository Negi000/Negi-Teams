import { test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { batchHistoricalStage, withStageBatch } from "../src/server/orchestration/task3StageBatch.ts";
import type { MasterInventoryLatestStage } from "../src/server/orchestration/masterConversationInventory.ts";

const row = (id: string): MasterInventoryLatestStage => ({
  head: { seq: Number(id), sha256: "a".repeat(64) }, state: "clean", artifactCount: 1, missing: [], latest: null,
});

test("stage audits share only one owner and ticket in one pass, preserving each reader context",async()=>{
  const context=new AsyncLocalStorage<string>();
  const groups:string[][]=[];
  const read=(key:string,id:string)=>context.run(id,()=>batchHistoricalStage(key,id,async opening=>{
    assert.equal(context.getStore(),id);
    assert.deepEqual(opening,row(id));
    return id;
  },async(ids,inspect)=>{
    groups.push(ids);
    await inspect(ids.map(row));
    return {opening:ids.map(row),closing:ids.map(row)};
  }));
  assert.equal(read("A","1"),undefined);
  for(let pass=0;pass<2;pass++){
    const result=await withStageBatch(()=>Promise.all([read("A","1"),read("B","2"),read("A","3"),read("A","4")]));
    assert.deepEqual(result.map(item=>item?.value),["1","2","3","4"]);
  }
  assert.deepEqual(groups,[["1","3","4"],["2"],["1","3","4"],["2"]]);
});

test("stage audit drains peers on inspection failure and rejects every reader on closing failure",async()=>{
  for(const failEarly of [true,false]){
    let drained=false;
    const results=await withStageBatch(()=>Promise.allSettled(["1","2"].map(id=>
      batchHistoricalStage("A",id,async()=>{
        if(id==="1"&&failEarly)throw Error("inspection");
        await new Promise(resolve=>setImmediate(resolve));
        drained=true;
      },async(ids,inspect)=>{
        await inspect(ids.map(row));
        throw Error("closing");
      })!)));
    assert.ok(drained);
    for(const result of results){
      assert.equal(result.status,"rejected");
      assert.equal(result.reason.message,failEarly?"inspection":"closing");
    }
  }
});
