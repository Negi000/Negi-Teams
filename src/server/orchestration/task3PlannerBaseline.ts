import { execFile } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { promisify } from "node:util";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";

const exec = promisify(execFile);
const normalize = (path: string) => process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);

// The registration selects the checkout. Do not inherit an alternate index,
// working tree, object database or config injected into the host's Git process.
export async function task3PlannerBaseline(repository: string, expected?: string): Promise<string> {
  const fail = () => Error("Task3 planner repository is dirty or base changed");
  if (!isAbsolute(repository)) throw fail();
  const before = await lstat(repository,{bigint:true});
  if (!before.isDirectory() || before.isSymbolicLink() || normalize(await realpath(repository)) !== normalize(repository))
    throw fail();
  const env = Object.fromEntries(Object.entries(withoutControlPlaneEnv()).filter(([key])=>!/^GIT_/i.test(key)));
  const git = async (...args: string[]) => (await exec("git",["--no-optional-locks","-c","core.fsmonitor=false",...args],
    {cwd:repository,windowsHide:true,timeout:10_000,maxBuffer:1_000_000,env})).stdout.trimEnd();
  if (normalize(await git("rev-parse","--show-toplevel")) !== normalize(repository)) throw fail();
  const base = await git("rev-parse","--verify","HEAD^{commit}");
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base) || (expected !== undefined && expected !== base) ||
      await git("status","--porcelain","--untracked-files=all","--ignore-submodules=none") ||
      await git("rev-parse","--verify","HEAD^{commit}") !== base) throw fail();
  const after = await lstat(repository,{bigint:true});
  if (after.dev !== before.dev || after.ino !== before.ino || normalize(await realpath(repository)) !== normalize(repository))
    throw fail();
  return base;
}
