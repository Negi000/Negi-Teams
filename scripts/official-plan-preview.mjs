// Admin-only Windows trial. Never opens the formal request store or starts an implementation.
import { mkdir, readFile, writeFile, open, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { AppServerTransport } from "../src/server/master/appServerTransport.ts";
import { WindowsProcessTree, readProcessTreeExitEvidence } from "../src/server/master/windowsProcessTree.ts";
import { cliEnvironment, codexConnectionArgs, codexInitialize, matchesCodexVersion, probeOfficialCli } from "../src/server/backends/officialCli.ts";
import { configuredCodexConnection } from "../src/server/orchestration/codexSubscription.ts";
import { readSavedManagedSubscriptionSelection, assertSavedManagedSubscriptionSelection } from "../src/server/orchestration/codexAccountEnrollment.ts";
import { OfficialTask3Plan, officialPlanPayload, compareOfficialPlan } from "../src/server/orchestration/officialTask3Plan.ts";

const [flag,file,out,...extra] = process.argv.slice(2);
const root = process.env.NEGI_CODEX_CONNECTION_ROOT;
if (process.platform !== "win32" || flag !== "--send-once" || !root ||
    !file || !out || !isAbsolute(file) || !isAbsolute(out) || extra.length)
  throw Error("Windows: npm run plan:preview -- --send-once <absolute-input.json> <new-output-directory>");
const input = JSON.parse(await readFile(file,"utf8"));
if (Object.hasOwn(input,"request")) throw Error("Signed request input requires the planning service");
officialPlanPayload(input);
const saved = await readSavedManagedSubscriptionSelection(root);
if (!saved) throw Error("Saved subscription required");
await mkdir(out);
if (resolve(out) !== await realpath(out)) throw Error("Output alias");
const cwd = join(out,"empty"), trustedRoot = join(out,"job");
await mkdir(cwd);
const sub = await configuredCodexConnection(root);
try {
  const state = await sub.restoreSavedAccount();
  if (!state.selectedAccount?.ready || !state.setupExecutable || !state.models.some(m =>
    m.model === input.model && m.efforts.includes(input.effort))) throw Error("Selected subscription or model unavailable");
  await assertSavedManagedSubscriptionSelection(saved,root);
  const executable = state.setupExecutable;
  const probe = await probeOfficialCli("codex",executable);
  if (!probe.ok || (state.cliSelection && state.cliSelection.version !== probe.version)) throw Error("CLI not verified");
  const result = await sub.withSelectedAccount(async (_account, signal) => {
    const job = await WindowsProcessTree.launch({executable,args:codexConnectionArgs(),
      env:cliEnvironment(executable,join(root,"home"),out),cwd,trustedRoot,signal});
    const child = job.child;
    child.stderr.resume();
    const plan = new OfficialTask3Plan();
    const rpc = new AppServerTransport(child.stdout,child.stdin,{
      onNotification:plan.observe, onClose:plan.reject,
      onServerRequest(id) {plan.reject();rpc.rejectServerRequest(id,-32601,"Unexpected planner request");},
    });
    try {
      const init = codexInitialize();
      init.capabilities.experimentalApi = true; // isolatedDynamicTools and environments
      const hello = await rpc.request("initialize",init);
      if (!matchesCodexVersion(hello?.userAgent,probe.version)) throw Error("CLI changed");
      rpc.notify("initialized",{});
      return await plan.run(rpc,{...input,cwd},async digest=>{
        await assertSavedManagedSubscriptionSelection(saved,root);
        signal.throwIfAborted();
        const marker = await open(join(out,"dispatch.json"),"wx");
        try {
          await marker.writeFile(JSON.stringify({digest,version:probe.version}));
          await marker.sync();
        } finally {await marker.close();}
        signal.throwIfAborted();
      });
    } finally {
      rpc.close();
      child.stdin.end();
      const timer = setTimeout(()=>job.stop().catch(()=>{}),8000);
      try {await job.exited;} finally {clearTimeout(timer);}
      const proof = await readProcessTreeExitEvidence(trustedRoot,job.identity);
      if (!proof || proof.receipt.activeProcesses !== 0 || proof.receipt.rootCode !== 0)
        throw Error("Planner exit unconfirmed");
      await writeFile(join(out,"exit.json"),JSON.stringify({sha256:proof.sha256,identity:job.identity}),{flag:"wx"});
    }
  });
  const path = join(out,"preview.json");
  await writeFile(path,JSON.stringify(result),{flag:"wx"});
  const replay = JSON.parse(await readFile(path,"utf8"));
  if (!isDeepStrictEqual(replay,result)) throw Error("Preview readback failed");
  const marker = JSON.parse(await readFile(join(out,"dispatch.json"),"utf8"));
  if (marker.version !== probe.version) throw Error("Dispatch CLI changed");
  compareOfficialPlan({...input,cwd},marker,replay);
  console.log("Saved diagnostic preview. No execution authority.");
} finally { await sub.stop(); }
