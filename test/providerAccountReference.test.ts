import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { renameSync, writeFileSync } from "node:fs";
import { link, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";

test("account references are stable local keyed pseudonyms, scoped by provider, with no new stored identity",async()=>{
  const root=await mkdtemp(join(tmpdir(),"negi-account-reference-"));
  try{
    const first=await HumanReviewProofStore.open(join(root,"first")),second=await HumanReviewProofStore.open(join(root,"second"));
    const before=await readFile(join(first.root,"server-signing-key")),id="private-backend-account-id";
    const ref=await first.accountReference("openai",id);
    assert.match(ref,/^account-[0-9a-f]{64}$/);
    assert.equal(ref,await (await HumanReviewProofStore.openExisting(first.root)).accountReference("openai",id));
    assert.notEqual(ref,await second.accountReference("openai",id));
    assert.notEqual(ref,await first.accountReference("another-provider",id));
    assert.notEqual(ref,await first.accountReference("openai",id+"-other"));
    assert.notEqual(ref,"account-"+createHash("sha256").update(id).digest("hex"));
    assert.deepEqual(await readdir(first.root),["server-signing-key"]);
    assert.deepEqual(await readFile(join(first.root,"server-signing-key")),before);
    assert.equal(ref.includes(id),false);
  }finally{await rm(root,{recursive:true,force:true})}
});

test("account references reject malformed identities and changed or multiply linked local keys",async()=>{
  const root=await mkdtemp(join(tmpdir(),"negi-account-reference-"));
  try{
    const store=await HumanReviewProofStore.open(root),key=join(root,"server-signing-key"),original=await readFile(key);
    for(const id of ["","has space","line\nbreak","x".repeat(513)])await assert.rejects(store.accountReference("openai",id),/identity invalid/);
    await assert.rejects(store.accountReference("provider/invalid","id"),/identity invalid/);
    await writeFile(key,Buffer.alloc(32));await assert.rejects(store.accountReference("openai","id"),/key changed/);
    await writeFile(key,original);await link(key,join(root,"key-alias"));
    await assert.rejects(store.accountReference("openai","id"),/file identity invalid/);
  }finally{await rm(root,{recursive:true,force:true})}
});

test("externally protected proof stores keep account derivation separate from approval signatures",async()=>{
  const root=await mkdtemp(join(tmpdir(),"negi-account-reference-"));
  try{
    const protection={secret:"server-owned-test-secret-long-enough"};
    const store=await HumanReviewProofStore.open(root,24000,protection),ref=await store.accountReference("openai","id");
    assert.equal(ref,await (await HumanReviewProofStore.openExisting(root,24000,protection)).accountReference("openai","id"));
    assert.notEqual(ref,await (await HumanReviewProofStore.openExisting(root)).accountReference("openai","id"));
    assert.deepEqual(await readdir(root),["server-signing-key"]);
  }finally{await rm(root,{recursive:true,force:true})}
});

test("account derivation rejects key replacement after the first verified read",async t=>{
  const root=await mkdtemp(join(tmpdir(),"negi-account-reference-"));
  try{
    const store=await HumanReviewProofStore.open(root),key=join(root,"server-signing-key");
    const prototype=Object.getPrototypeOf(createHmac("sha256",Buffer.alloc(32))),digest=prototype.digest;
    let replaced=false;
    t.mock.method(prototype,"digest",function(this:unknown,...args:unknown[]){
      const result=Reflect.apply(digest,this,args);
      if(!replaced){replaced=true;renameSync(key,join(root,"previous-key"));writeFileSync(key,Buffer.alloc(32,9))}
      return result;
    });
    await assert.rejects(store.accountReference("openai","private-id"),/file identity invalid|key changed/);
    assert.equal(replaced,true);
  }finally{t.mock.restoreAll();await rm(root,{recursive:true,force:true})}
});
