import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, lstat, readdir, realpath, rename, unlink } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { task3PlannerBaseline } from "./task3PlannerBaseline.ts";
import { VERSIONED_GIT_READ_OPTIONS, versionedGitReadEnvironment } from "./versionedTaskReview.ts";

const exec = promisify(execFile);
const operations = new Set(["MERGE_HEAD", "AUTO_MERGE", "SQUASH_MSG", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD", "BISECT_START",
  "rebase-apply", "rebase-merge", "sequencer", "HEAD.lock", "index.lock.lock"]);
function check(value: unknown): asserts value {
  if (!value) throw Error("Published checkout changed or busy");
}

// The caller has authenticated the application and the published commit.
// Only the current branch and its index may move. Never check out files.
export async function finishPublishedCheckout({ repository, base, commit, ref, fresh }: {
  repository: string; base: string; commit: string; ref: string; fresh: () => void;
}): Promise<void> {
  check(/^[0-9a-f]{40}$/.test(base) && /^[0-9a-f]{40}$/.test(commit) && ref.startsWith("refs/heads/"));
  const env = versionedGitReadEnvironment();
  const git = async (args: string[], index?: string) => (await exec("git", [
    ...VERSIONED_GIT_READ_OPTIONS, "-c", "core.hooksPath=/dev/null", ...args,
  ], { cwd: repository, env: index ? { ...env, GIT_INDEX_FILE: index } : env,
    encoding: "utf8", windowsHide: true, timeout: 15000 })).stdout.trimEnd();
  const [top, gitDir] = (await git(["rev-parse", "--show-toplevel", "--absolute-git-dir"])).split(/\r?\n/);
  check(top && gitDir && isAbsolute(repository) && !relative(repository, top) && !relative(repository, await realpath(repository)));
  const dir = resolve(gitDir);
  const index = join(dir, "index"), lock = index + ".lock";
  check(!relative(dir, await realpath(dir)) && (await lstat(index)).isFile());
  check(await git(["rev-list", "-1", "--parents", commit]) === commit + " " + base);
  fresh();
  // COPYFILE_EXCL never steals a Git writer's lock. read-tree replaces our
  // private copy via index.lock.lock, leaving the live index intact until CAS.
  await copyFile(index, lock, constants.COPYFILE_EXCL);
  let installed = false;
  try {
    const status = async (file?: string) => (await git(["status", "--porcelain=v1", "-z", "--no-renames",
      "--untracked-files=all", "--ignore-submodules=none"], file)).split("\0").filter(Boolean);
    check((await status()).every(row => /^(?: [MD]|\?\?) /.test(row)));
    check((await git(["ls-files", "-v", "-z"])).split("\0").every(row => !row || row.startsWith("H ")));
    await git(["read-tree", "--no-sparse-checkout", commit], lock);
    const changes = await status(lock);
    check(changes.length && changes.every(row => /^[AMD]  /.test(row)));
    check(!(await readdir(dir)).some(entry => operations.has(entry)));
    check(await git(["symbolic-ref", "--no-recurse", "HEAD"]) === ref);
    fresh();
    const move = ["update-ref", "--no-deref", "-m", "Finish published Teams task", ref];
    await git([...move, commit, base]);
    try {
      await rename(lock, index);
      installed = true;
    } catch (error) {
      // The original index is still in place. Never rewind a concurrent update.
      await git([...move, base, commit]);
      throw error;
    }
  } finally {
    if (!installed) await unlink(lock);
  }
  await task3PlannerBaseline(repository, commit);
}
