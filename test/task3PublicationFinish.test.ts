import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { finishPublishedCheckout } from "../src/server/orchestration/task3PublicationFinish.ts";

async function fixture(t: TestContext) {
  const repository = await realpath(await mkdtemp(join(tmpdir(), "task3-finish-")));
  t.after(() => rm(repository, { recursive: true, force: true }));
  const file = (path: string) => join(repository, path);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repository, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-b", "work");
  git("config", "user.name", "Example");
  git("config", "user.email", "example@example.invalid");
  git("config", "core.autocrlf", "false");
  await writeFile(file("edit.txt"), "before\n");
  await writeFile(file("other.txt"), "original\n");
  await writeFile(file("delete.txt"), "remove\n");
  git("add", ".");
  git("commit", "-m", "base");
  const base = git("rev-parse", "HEAD");
  await writeFile(file("edit.txt"), "after\n");
  await writeFile(file("added.txt"), "new\n");
  await unlink(file("delete.txt"));
  git("add", "-A");
  const commit = git("commit-tree", git("write-tree"), "-p", base, "-m", "verified change");
  git("update-ref", "refs/heads/negi/task-1", commit);
  git("read-tree", base);
  return { file, git, input: { repository, base, commit, ref: "refs/heads/work", fresh() {} } };
}

test("finishing advances the local branch and index to the published commit without writing work files", async t => {
  const { file, git, input } = await fixture(t);
  const before = await lstat(file("edit.txt"), { bigint: true });
  await finishPublishedCheckout(input);
  assert.equal(git("symbolic-ref", "HEAD"), input.ref);
  assert.equal(git("rev-parse", "HEAD"), input.commit);
  assert.equal(git("rev-parse", "negi/task-1"), input.commit);
  assert.equal(git("status", "--porcelain"), "");
  const after = await lstat(file("edit.txt"), { bigint: true });
  assert.equal(after.ino, before.ino);
  assert.equal(after.mtimeNs, before.mtimeNs);
  assert.equal(await readFile(file("added.txt"), "utf8"), "new\n");
  await assert.rejects(lstat(file("delete.txt")), { code: "ENOENT" });
  await assert.rejects(finishPublishedCheckout(input));
});

test("finishing refuses a different branch, another index owner, ongoing Git operations and foreign edits", async t => {
  const { file, git, input } = await fixture(t);
  const index = file(".git/index"), lock = index + ".lock";
  const refuse = async (options = input) => {
    const before = await readFile(index);
    await assert.rejects(finishPublishedCheckout(options));
    assert.equal(git("rev-parse", "HEAD"), input.base);
    assert.deepEqual(await readFile(index), before);
  };
  await refuse({ ...input, ref: "refs/heads/other" });
  await refuse({ ...input, commit: input.base });
  await writeFile(lock, "busy");
  await refuse();
  assert.equal(await readFile(lock, "utf8"), "busy");
  await unlink(lock);
  await mkdir(file(".git/rebase-merge"));
  await refuse();
  await rm(file(".git/rebase-merge"), { recursive: true });
  await writeFile(file("extra.txt"), "user\n");
  await refuse();
  await unlink(file("extra.txt"));
  await writeFile(file("other.txt"), "user\n");
  await refuse();
  assert.equal(await readFile(file("other.txt"), "utf8"), "user\n");
  await writeFile(file("other.txt"), "original\n");
  git("add", "edit.txt");
  await refuse();
  await assert.rejects(lstat(lock), { code: "ENOENT" });
});

test("finishing does not overwrite a concurrent branch change", async t => {
  const { file, git, input } = await fixture(t);
  const before = await readFile(file(".git/index"));
  const other = git("commit-tree", git("write-tree"), "-p", input.base, "-m", "other work");
  let count = 0;
  await assert.rejects(finishPublishedCheckout({ ...input, fresh() {
    if (++count === 2) git("update-ref", input.ref, other, input.base);
  } }));
  assert.equal(git("rev-parse", "HEAD"), other);
  assert.deepEqual(await readFile(file(".git/index")), before);
  await assert.rejects(lstat(file(".git/index.lock")), { code: "ENOENT" });
});
