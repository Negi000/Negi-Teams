import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { officialVersion, probeOfficialCli, selectCodexConnection } from "../src/server/backends/officialCli.ts";
import { CodexSubscriptionConnection } from "../src/server/orchestration/codexSubscription.ts";
import { withoutControlPlaneEnv } from "../src/server/controlPlaneEnv.ts";

test("version formats are provider specific and fail closed", () => {
  assert.equal(officialVersion("claude", "2.0.3 (Claude Code)"), "2.0.3");
  assert.equal(officialVersion("gemini", "0.58.0\r\n"), "0.58.0");
  assert.equal(officialVersion("codex", "codex-cli 0.179.0"), "0.179.0");
  for (const line of ["0.179.0", "codex-cli 0.179.0-beta", "codex-cli 00.179.0", "codex-cli 0.179.0\nsecret"])
    assert.equal(officialVersion("codex", line), undefined);
  assert.deepEqual(withoutControlPlaneEnv({ negi_codex_candidate: "secret" }), {});
});

const unix = { skip: process.platform === "win32" };
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "negi-selection-"));
  const dataRoot = join(root, "connection");
  const log = join(root, "log");
  async function cli(name: string, version: string, reply = version, live = reply) {
    const path = join(root, name);
    await writeFile(path, `#!${process.execPath}
const live = process.env.CODEX_HOME === ${JSON.stringify(join(dataRoot,"home"))};
if (process.env.OPENAI_API_KEY || process.env.NEGI_CODEX_CANDIDATE) process.exit(2);
const log = method => require('node:fs').appendFileSync(${JSON.stringify(log)}, ["${name}",live?"live":"probe",method].join(" ")+"\\n");
if (process.argv[2] === "--version") { console.log("codex-cli ${version}"); process.exit(0); }
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const { method, id } = JSON.parse(line);
  log(method);
  if(method==="initialized") return;
  const result = method==="initialize" ? {userAgent:"negi_teams_connection/"+(live?"${live}":"${reply}")} :
    method==="account/read" ? {account:{type:"chatgpt"},requiresOpenaiAuth:true} :
    {data:[{model:"future-model",supportedReasoningEfforts:[{reasoningEffort:"high"}],defaultReasoningEffort:"high"}],nextCursor:null};
  console.log(JSON.stringify({id,result}));
});`, { mode: 0o700 });
    return path;
  }
  const baseline = await cli("base", "0.9.9");
  return { dataRoot, baseline, cli, calls: () => readFile(log, "utf8"), close: () => rm(root, {recursive:true,force:true}) };
}

test("new compatible CLI uses the same handshake, never probes a managed account", unix, async () => {
  const f = await fixture();
  const candidate = await f.cli("new", "0.10.0");
  const service = new CodexSubscriptionConnection({ executable:f.baseline, candidateExecutable:candidate, dataRoot:f.dataRoot });
  try {
    assert.equal(service.status().cliSelection, undefined);
    await assert.rejects(f.calls(), { code: "ENOENT" });
    const status = await service.check();
    assert.deepEqual(status.cliSelection, { version:"0.10.0", decision:"upgrade" });
    assert.equal(status.setupExecutable, candidate);
    assert.equal(status.models[0].model, "future-model");
    assert.equal(status.taskExecutionEnabled, false);
    assert.equal(await f.calls(), ["base probe initialize","base probe initialized","new probe initialize","new probe initialized",
      "new live initialize","new live initialized","new live account/read","new live model/list",""].join("\n"));
  } finally { await service.stop(); await f.close(); }
});

test("unusable updates fall back only before account access", unix, async () => {
  const f = await fixture();
  try {
    for (const [name, version] of [["older","0.9.8"], ["equal","0.9.9"], ["major","1.0.0"], ["beta","0.10.0-beta"]]) {
      const choice = await selectCodexConnection(f.baseline, await f.cli(name, version));
      assert.equal(choice.executable, f.baseline);
      assert.ok(!(await f.calls()).includes(name+" probe"));
    }
    const broken = await f.cli("broken","0.11.0","0.12.0");
    assert.deepEqual(await selectCodexConnection(f.baseline, broken), { executable:f.baseline, version:"0.9.9",decision:"initialize" });
    await assert.rejects(selectCodexConnection(broken, f.baseline), /baseline/);
    assert.deepEqual(await probeOfficialCli("codex","relative"),{ok:false,reason:"executable"});
    assert.ok(!(await f.calls()).includes("account/read"));
  } finally { await f.close(); }
});

test("live handshake drift never opens another executable or reads the account", unix, async () => {
  const f = await fixture();
  const service = new CodexSubscriptionConnection({ executable:f.baseline, dataRoot:f.dataRoot,
    candidateExecutable:await f.cli("drift","0.10.0","0.10.0","0.11.0") });
  try {
    await assert.rejects(service.check());
    assert.equal(service.status().diagnostic?.detail,"invalid-response");
    assert.doesNotMatch(await f.calls(), /base live|account\/read|turn\/start/);
  } finally { await service.stop(); await f.close(); }
});

test("Claude and Gemini probes only report version and receive a disposable home", unix, async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-version-"));
  try {
    for (const [id, output] of [["claude","2.1.0 (Claude Code)"], ["gemini","2.1.0"]] as const) {
      const path = join(root, id);
      await writeFile(path, `#!/bin/sh
[ "$#" = 1 ] && [ "$1" = "--version" ] && [ "$HOME" = "$CODEX_HOME" ] || exit 2
echo "$HOME" > "${root}/observed"
echo "${output}"
`, {mode:0o700});
      assert.deepEqual(await probeOfficialCli(id, path), { ok:true, level:"version", version:"2.1.0" });
      const home = (await readFile(join(root,"observed"),"utf8")).trim();
      assert.ok(home && home !== process.env.HOME);
      await assert.rejects(readFile(home), {code:"ENOENT"});
    }
  } finally { await rm(root, {recursive:true,force:true}); }
});

test("a candidate rejection uses only the working baseline for account and model reads", unix, async () => {
  const f = await fixture();
  const service = new CodexSubscriptionConnection({ executable:f.baseline, dataRoot:f.dataRoot,
    candidateExecutable:await f.cli("broken","0.10.0","0.11.0") });
  try {
    const status = await service.check();
    assert.deepEqual(status.cliSelection, { version:"0.9.9", decision:"initialize" });
    assert.equal(status.setupExecutable, f.baseline);
    assert.equal(status.phase, "ready");
    const calls = await f.calls();
    assert.match(calls, /base live account\/read\nbase live model\/list/);
    assert.doesNotMatch(calls, /broken live|probe account|turn\/start/);
  } finally { await service.stop(); await f.close(); }
});

test("Codex preflight separates handshake drift, refusal and abnormal exit without exposing provider text", unix, async () => {
  const f=await fixture();
  try {
    const path=await f.cli("diagnostic","0.180.0","0.179.0");
    assert.deepEqual(await probeOfficialCli("codex",path),{ok:false,reason:"initialize",detail:"version-mismatch"});
    for(const [mode,detail] of [["reject","initialize-rejected"],["exit","abnormal-exit"],["request","unexpected-request"]] as const){
      const line=mode==="reject"?{id:1,error:{code:-1,message:"private provider message"}}:
        mode==="request"?{id:1,method:"foreign",params:{}}:{id:1,result:{userAgent:"negi_teams_connection/0.180.0"}};
      await writeFile(path,`#!${process.execPath}
if(process.argv[2]==="--version"){console.log("codex-cli 0.180.0");process.exit(0)}
process.stdin.once("data",()=>console.log(${JSON.stringify(JSON.stringify(line))}));
process.stdin.on("end",()=>process.exitCode=1);
`);
      assert.deepEqual(await probeOfficialCli("codex",path),{ok:false,reason:"initialize",detail});
    }
  } finally { await f.close(); }
});

test("a slow Codex startup can finish one handshake without a second launch or account access", unix, async () => {
  const f = await fixture();
  try {
    const path = await f.cli("slow","0.180.0");
    const code = await readFile(path,"utf8");
    await writeFile(path,code.replace('console.log(JSON.stringify({id,result}));','setTimeout(()=>console.log(JSON.stringify({id,result})),5100);'));
    assert.deepEqual(await probeOfficialCli("codex",path),{ok:true,version:"0.180.0",level:"initialize"});
    assert.equal(await f.calls(),"slow probe initialize\nslow probe initialized\n");
  } finally { await f.close(); }
});
