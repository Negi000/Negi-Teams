import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTROL_PLANE_ENV, withoutControlPlaneEnv } from "../src/server/controlPlaneEnv.ts";
import { execFileSync } from "node:child_process";
import { appServerChildEnv } from "../src/server/master/appServerProcess.ts";
test("all authority keys and case aliases are removed without changing provider or worker environment", () => {
  const required = { PATH: "system", EBI_ID: "worker", OPENAI_API_KEY: "caller-owned", NEGI_JOB_TOKEN: "internal-job" };
  const input:NodeJS.ProcessEnv = { ...required, ...Object.fromEntries(CONTROL_PLANE_ENV.flatMap(key => [[key, "private"], [key.toLowerCase(), "private"]])) };
  assert.deepEqual(withoutControlPlaneEnv(input), required);
  assert.equal(input.NEGI_POLICY_SIGNING_SECRET, "private");
});

test("model child cannot inherit restore archive location or digest through case aliases", () => {
  const input = { ...process.env, NEGI_RESTORE_ARCHIVE: "E:/private/archive", negi_restore_sha256: "a".repeat(64), NEGI_JOB_TOKEN: "owned-fixture" };
  const observation = JSON.parse(execFileSync(process.execPath, ["-e", String.raw`
    const leakedKeys = Object.keys(process.env).filter(key => ["NEGI_RESTORE_ARCHIVE", "NEGI_RESTORE_SHA256"].includes(key.toUpperCase()));
    process.stdout.write(JSON.stringify({ leakedKeys, jobToken: process.env.NEGI_JOB_TOKEN }));
  `], { env: appServerChildEnv(input), windowsHide: true, encoding: "utf8" }));
  assert.deepEqual(observation, { leakedKeys: [], jobToken: "owned-fixture" });
  assert.equal(input.NEGI_RESTORE_ARCHIVE, "E:/private/archive");
  assert.equal(input.negi_restore_sha256, "a".repeat(64));
});

test("model child cannot inherit protected account root or secret through case aliases", () => {
  const input={...process.env,negi_account_reference_root:"E:/synthetic-protected-root",NEGI_ACCOUNT_REFERENCE_SECRET:"synthetic-protection-value",negi_account_source_root:"E:/synthetic-source"};
  const leakedKeys=JSON.parse(execFileSync(process.execPath,["-e",String.raw`
    process.stdout.write(JSON.stringify(Object.keys(process.env).filter(key=>["NEGI_ACCOUNT_REFERENCE_ROOT","NEGI_ACCOUNT_REFERENCE_SECRET","NEGI_ACCOUNT_SOURCE_ROOT"].includes(key.toUpperCase()))));
  `],{env:appServerChildEnv(input),windowsHide:true,encoding:"utf8"}));
  assert.deepEqual(leakedKeys,[]);
});
