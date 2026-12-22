// Run through npm with a private, host-owned absolute directory outside workspaces.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { probeOfficialCli } from "../src/server/backends/officialCli.ts";
import { managedEntry, stableVersion } from "../src/server/backends/managedCli.ts";
const [root, ...flags] = process.argv.slice(2);
const watch = flags.includes("--watch");
const names = {codex:"@openai/codex",claude:"@anthropic-ai/claude-code",gemini:"@google/gemini-cli"};
const selected = flags.filter(f => f !== "--watch");
if (!selected.length) selected.push(...Object.keys(names));
if (!root || !isAbsolute(root) || !isAbsolute(process.env.npm_execpath ?? "") ||
    !selected.every(id => Object.hasOwn(names,id))) throw Error("npm run cli:update -- <absolute-directory> [codex claude gemini] [--watch]");
await mkdir(root,{recursive:true,mode:0o700});
if (await realpath(root) !== resolve(root)) throw Error("CLI store must be a real directory");
const exec = promisify(execFile);
async function npm(cwd,...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|SystemRoot|WINDIR|TEMP|TMP|TMPDIR|HTTPS?_PROXY|NO_PROXY|NODE_EXTRA_CA_CERTS)$/i.test(key)));
  const { stdout } = await exec(process.execPath,[process.env.npm_execpath,...args,
    "--registry=https://registry.npmjs.org/", "--ignore-scripts","--no-audit","--no-fund","--fetch-retries=1"],
    {cwd,env:{...env,HOME:root,USERPROFILE:root,npm_config_cache:join(root,"cache")},timeout:300000,windowsHide:true});
  return stdout.trim();
}
async function update(id) {
  const version = await npm(root,"view",names[id]+"@latest","version");
  if (!stableVersion(version)) throw Error("invalid release");
  const dir = join(root,id+"-"+version);
  const path = managedEntry(root,id,version);
  const pointer = join(root,id+".version");
  const old = await readFile(pointer,"utf8").catch(e=>{if(e.code!=="ENOENT")throw e;return ""});
  if (old && (!stableVersion(old) || old.split(".")[0] !== version.split(".")[0] ||
      old.localeCompare(version,"en",{numeric:true}) > 0)) throw Error("update policy");
  const stage = await mkdtemp(join(root,".stage-"));
  try {
    if (!await realpath(dir).then(()=>true,e=>{if(e.code==="ENOENT")return false;throw e})) {
      const pkg = id==="claude" ? names[id]+"-"+process.platform+"-"+process.arch : names[id];
      await writeFile(join(stage,"package.json"),'{"private":true}');
      await npm(stage,"install","--no-bin-links","--save-exact",pkg+"@"+version);
      await rename(stage,dir);
    }
    if (await realpath(path) !== path) throw Error("release path");
    const probe = await probeOfficialCli(id,path);
    if (!probe.ok || probe.version !== version) throw Error("probe failed");
    if (old!==version) {
      const temp = join(root,"."+id+"-"+process.pid+".tmp");
      await writeFile(temp,version,{flag:"wx",mode:0o600});
      await rename(temp,pointer);
    }
    console.log(JSON.stringify({id,version,level:probe.level,changed:old!==version}));
  } finally { await rm(stage,{recursive:true,force:true}); }
}
do {
  for(const id of selected) {
    try { await update(id); }
    catch (error) {
      console.error(JSON.stringify({id,failed:true,code:error.code??"check",keptPrevious:true}));
      if(!watch) process.exitCode=1;
    }
  }
  if(watch) await delay(24*60*60*1000);
} while(watch);
