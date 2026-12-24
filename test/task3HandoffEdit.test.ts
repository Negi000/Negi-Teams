import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdir,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {checkHandoffInput,handoffEdit,handoffPlan,handoffVerification} from "./helpers/task3HandoffEdit.ts";
import {verificationPolicy} from "../src/server/orchestration/task3TransferVerification.ts";

test("handoff plan and fixed check cover exactly the existing trial document",async t=>{
  const repo=await mkdtemp(join(tmpdir(),"negi-plan-"));
  t.after(()=>rm(repo,{recursive:true,force:true}));
  await mkdir(join(repo,"docs"));
  const file=join(repo,"docs/base.txt");
  await writeFile(file,"base\n");
  for(const scope of [["docs/result.txt"],["docs"],["docs/base.txt","other"]])
    await assert.rejects(checkHandoffInput(repo,scope));
  const plan=handoffPlan();
  await checkHandoffInput(repo,plan.allowedPaths);
  const commands=handoffVerification(process.execPath);
  assert.match(verificationPolicy(["runtime available"],commands),/^[a-f0-9]{64}$/);
  const verify=()=>execFileSync(commands[0].program,commands[0].args,{cwd:repo,stdio:"pipe"});
  assert.throws(verify);
  await writeFile(file,handoffEdit.after);
  verify();
  await assert.rejects(checkHandoffInput(repo,plan.allowedPaths));
  await writeFile(file,handoffEdit.after+"extra\n");
  assert.throws(verify);
});
