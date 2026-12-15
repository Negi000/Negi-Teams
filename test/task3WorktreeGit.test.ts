import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, link, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { readTask3ContinuationHead, task3GitBaseTree, task3WorktreeChanges, task3WorktreeDelta, createTask3GitWorktree, captureTask3GitWorktree,
  assertTask3GitWorktreePinsUnchanged } from "../src/server/orchestration/task3WorktreeGit.ts";
import { masterStorageChildEnv } from "../src/server/orchestration/masterStorageGuard.ts";
import { completeTask3CheckoutPreview } from "../src/server/orchestration/task3CheckoutPreview.ts";

function gitEnvironment(): NodeJS.ProcessEnv {
  return { ...masterStorageChildEnv(), GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_OPTIONAL_LOCKS: "0" };
}

function gitArgs(repository: string, args: readonly string[]): string[] {
  return ["--no-replace-objects", "--literal-pathspecs", "--no-optional-locks", "-c", "core.fsmonitor=false",
    "-c", "protocol.allow=never", "-C", repository, ...args];
}

function gitText(repository: string, args: readonly string[]): string {
  return execFileSync("git", gitArgs(repository, args), { cwd: repository, env: gitEnvironment(), encoding: "utf8",
    windowsHide: true, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 });
}

function gitBytes(repository: string, args: readonly string[], input?: Buffer): Buffer {
  return execFileSync("git", gitArgs(repository, args), { cwd: repository, env: gitEnvironment(), encoding: "buffer",
    input, windowsHide: true, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }) as Buffer;
}

async function makeRepository(parent: string, name: string): Promise<string> {
  const repository = join(parent, name);
  await mkdir(repository);
  gitText(repository, ["init", "--initial-branch=main"]);
  gitText(repository, ["config", "--local", "user.name", "task3 worktree fixture"]);
  gitText(repository, ["config", "--local", "user.email", "task3-worktree@example.invalid"]);
  return repository;
}

async function cleanup(root: string): Promise<void> {
  const expectedParent = await realpath(tmpdir()), actual = await realpath(root), child = relative(expectedParent, actual);
  assert.ok(isAbsolute(expectedParent) && isAbsolute(actual));
  assert.ok(child && child !== ".." && !child.startsWith(".." + sep) && !isAbsolute(child));
  assert.ok(basename(actual).startsWith("task3-worktree-git-"));
  await rm(actual, { recursive: true, force: true });
}

function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

function sentinelCommand(path: string): string {
  const encoded = Buffer.from(path, "utf8").toString("base64");
  const code = "require('node:fs').writeFileSync(Buffer.from('" + encoded + "','base64').toString(),'ran')";
  return shellQuote(process.execPath) + " -e " + shellQuote(code);
}

async function makeCommittedFixture(repository: string, fileName: string, bytes: Buffer): Promise<string> {
  await writeFile(join(repository, fileName), bytes);
  await writeFile(join(repository, ".gitattributes"), "*.bin filter=hostile\n");
  await writeFile(join(repository, ".gitignore"), "*.ignored\n");
  gitText(repository, ["add", "--", ".gitattributes", ".gitignore", fileName]);
  gitText(repository, ["commit", "--no-gpg-sign", "-m", "base"]);
  return gitText(repository, ["rev-parse", "HEAD"]).trim();
}

test("expanded checkout text keeps exact large preimages and postimages and rejects later changes", { timeout: 180_000 }, async () => {
  const temporary = await mkdtemp(join(await realpath(tmpdir()), "task3-worktree-git-"));
  try {
    const repository = await makeRepository(temporary, "source"), before = "元の本文\n".repeat(3_000), after = before + "追加\n";
    const baseSha = await makeCommittedFixture(repository, "README.md", Buffer.from(before));
    const checkout = join(temporary, "checkout"), hooksRoot = join(temporary, "empty-hooks"); await mkdir(hooksRoot);
    const entries = await task3GitBaseTree(repository, baseSha);
    await createTask3GitWorktree({ repository, checkout, baseSha, entries, hooksRoot });
    await writeFile(join(checkout, "README.md"), after);
    const delta = await task3WorktreeDelta(checkout, entries), original = [{ path: "README.md", before: null, after: null }];
    const preview = await completeTask3CheckoutPreview(repository, checkout, delta, original);
    assert.deepEqual(preview, [{ path: "README.md", before, after }]);
    assert.deepEqual(original, [{ path: "README.md", before: null, after: null }]);
    await writeFile(join(checkout, "README.md"), after + "tamper");
    await assert.rejects(completeTask3CheckoutPreview(repository, checkout, delta, original), /review worktree file changed/);
  } finally { await cleanup(temporary); }
});

test("expanded checkout text retains binary, UTF8, file, aggregate and JSON bounds", { timeout: 180_000 }, async () => {
  const temporary = await mkdtemp(join(await realpath(tmpdir()), "task3-worktree-git-"));
  try {
    const repository = await makeRepository(temporary, "source");
    const baseSha = await makeCommittedFixture(repository, "base.txt", Buffer.from("base\n"));
    const checkout = join(temporary, "checkout"), hooksRoot = join(temporary, "empty-hooks"); await mkdir(hooksRoot);
    const entries = await task3GitBaseTree(repository, baseSha);
    await createTask3GitWorktree({ repository, checkout, baseSha, entries, hooksRoot });
    for (const [name, bytes] of [["binary", Buffer.from([0, 1])], ["invalid", Buffer.from([0xff])],
      ["oversize", Buffer.alloc(75_001, 65)], ["escaped", Buffer.alloc(70_000, 1)]] as const) {
      await writeFile(join(checkout, name), bytes);
      const delta = (await task3WorktreeDelta(checkout, entries)).filter(file => file.path === name);
      assert.deepEqual(await completeTask3CheckoutPreview(repository, checkout, delta, [{ path: name, before: null, after: null }]),
        [{ path: name, before: null, after: null }]);
    }
    for (const name of ["a", "b", "c"]) await writeFile(join(checkout, name), "A".repeat(60_000));
    const delta = (await task3WorktreeDelta(checkout, entries)).filter(file => ["a", "b", "c"].includes(file.path));
    const preview = await completeTask3CheckoutPreview(repository, checkout, delta, delta.map(file => ({ path: file.path, before: null, after: null })));
    assert.equal(preview.filter(file => file.after !== null).length, 2);
    assert.equal(preview[2]?.after, null);
    const emptyNames = Array.from({ length: 10 }, (_, index) => "z-empty-" + index);
    for (const name of emptyNames) await writeFile(join(checkout, name), "");
    const emptyDelta = (await task3WorktreeDelta(checkout, entries)).filter(file => emptyNames.includes(file.path));
    const emptyPreview = await completeTask3CheckoutPreview(repository, checkout, emptyDelta,
      emptyDelta.map(file => ({ path: file.path, before: null, after: null })));
    assert.equal(emptyPreview.filter(file => file.after === "").length, 8, "zero-byte files still consume the operation budget");
  } finally { await cleanup(temporary); }
});

test("continuation checks a clean descendant and refuses hidden index state and executable filters", async () => {
  const temporary = await mkdtemp(join(await realpath(tmpdir()), "task3-worktree-git-"));
  try {
    const repository = await makeRepository(temporary, "source");
    const original = await makeCommittedFixture(repository, "raw.bin", Buffer.from("base"));
    gitText(repository, ["commit", "--allow-empty", "--no-gpg-sign", "-m", "new head"]);
    const head = gitText(repository, ["rev-parse", "HEAD"]).trim();
    assert.equal(await readTask3ContinuationHead(repository, original), head);
    const clone = join(temporary, "clone");
    execFileSync("git", ["clone", "--local", "--no-hardlinks", repository, clone], { cwd: temporary, windowsHide: true, stdio: "pipe" });
    assert.equal(await readTask3ContinuationHead(clone, original), head);
    gitText(repository, ["update-index", "--assume-unchanged", "--", "raw.bin"]);
    await assert.rejects(readTask3ContinuationHead(repository, original), /unsupported index entries/);
    gitText(repository, ["update-index", "--no-assume-unchanged", "--", "raw.bin"]);
    const marker = join(temporary, "continuation-filter-ran");
    gitText(repository, ["config", "--local", "filter.hostile.clean", sentinelCommand(marker)]);
    await writeFile(join(repository, "raw.bin"), "edited");
    await assert.rejects(readTask3ContinuationHead(repository, original), /executable filters/);
    await assert.rejects(readFile(marker), { code: "ENOENT" });
    assert.equal(await readFile(join(repository, "raw.bin"), "utf8"), "edited");
  } finally { await cleanup(temporary); }
});

test("Task3 worktree is materialized from raw base blobs without touching source state or invoking filters and hooks", { timeout: 180_000 }, async () => {
  const temporary = await mkdtemp(join(await realpath(tmpdir()), "task3-worktree-git-"));
  try {
    const repository = await makeRepository(temporary, "source");
    const baseBytes = Buffer.from([0, 0xff, 0x0d, 0x0a, 0x80, 0x41, 0]);
    const baseSha = await makeCommittedFixture(repository, "raw.bin", baseBytes);
    const checkout = join(temporary, "checkout"), hooksRoot = join(temporary, "empty-hooks");
    const maliciousHooks = join(temporary, "malicious-hooks");
    await mkdir(hooksRoot); await mkdir(maliciousHooks);
    const filterSentinel = join(temporary, "filter-ran"), hookSentinel = join(temporary, "hook-ran");
    const command = sentinelCommand(filterSentinel);
    gitText(repository, ["config", "--local", "filter.hostile.smudge", command]);
    gitText(repository, ["config", "--local", "core.hooksPath", maliciousHooks]);
    const hookPath = join(maliciousHooks, "post-checkout");
    await writeFile(hookPath, "#!/bin/sh\n" + sentinelCommand(hookSentinel) + "\n");
    await chmod(hookPath, 0o755);

    await writeFile(join(repository, "raw.bin"), Buffer.from("dirty source working file"));
    await writeFile(join(repository, "staged.txt"), Buffer.from("staged source addition"));
    gitText(repository, ["add", "--", "staged.txt"]);
    await writeFile(join(repository, "private.ignored"), Buffer.from("source ignored file"));
    const sourceBefore = {
      head: gitText(repository, ["rev-parse", "HEAD"]).trim(),
      index: gitBytes(repository, ["ls-files", "--stage", "-z"]),
      status: gitBytes(repository, ["status", "--porcelain=v1", "--ignored", "-z"]),
      raw: await readFile(join(repository, "raw.bin")),
      staged: await readFile(join(repository, "staged.txt")),
      ignored: await readFile(join(repository, "private.ignored")),
    };

    const entries = await task3GitBaseTree(repository, baseSha);
    assert.deepEqual(entries.map(entry => entry.path), [".gitattributes", ".gitignore", "raw.bin"]);
    const blobSha = entries.find(entry => entry.path === "raw.bin")!.oid;
    await assert.rejects(task3GitBaseTree(repository, blobSha), /Git command failed/);
    await assert.rejects(task3GitBaseTree(repository, "0".repeat(baseSha.length)), /Git command failed/);
    gitText(repository, ["tag", "--no-sign", "-a", "fixture-alias", "-m", "fixture", baseSha]);
    const tagSha = gitText(repository, ["rev-parse", "refs/tags/fixture-alias"]).trim();
    await assert.rejects(task3GitBaseTree(repository, tagSha), /not the supplied full commit/);
    const nestedSource = join(repository, "nested-source");
    await mkdir(nestedSource);
    await assert.rejects(task3GitBaseTree(nestedSource, baseSha), /top-level differs/);
    await createTask3GitWorktree({ repository, checkout, baseSha, entries, hooksRoot });

    const sourceAfter = {
      head: gitText(repository, ["rev-parse", "HEAD"]).trim(),
      index: gitBytes(repository, ["ls-files", "--stage", "-z"]),
      status: gitBytes(repository, ["status", "--porcelain=v1", "--ignored", "-z"]),
      raw: await readFile(join(repository, "raw.bin")),
      staged: await readFile(join(repository, "staged.txt")),
      ignored: await readFile(join(repository, "private.ignored")),
    };
    assert.deepEqual(sourceAfter, sourceBefore);
    assert.deepEqual(await readFile(join(checkout, "raw.bin")), baseBytes);
    await assert.rejects(readFile(join(checkout, "staged.txt")), { code: "ENOENT" });
    await assert.rejects(readFile(join(checkout, "private.ignored")), { code: "ENOENT" });
    await assert.rejects(readFile(filterSentinel), { code: "ENOENT" });
    await assert.rejects(readFile(hookSentinel), { code: "ENOENT" });
    assert.deepEqual(await task3WorktreeChanges(checkout, entries), []);

    const captured = await captureTask3GitWorktree(repository, checkout, baseSha);
    const sourceCommon = await realpath(gitText(repository, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim());
    assert.equal(captured.commonDirectory, sourceCommon);
    assert.equal(captured.gitDirectory, join(sourceCommon, "worktrees", basename(captured.gitDirectory)));
    assert.ok(captured.directories.some(row => row.path === checkout && row.identity.length > 0));
    assert.deepEqual(captured.files.map(row => basename(row.path)).sort(), [".git", "HEAD", "commondir", "gitdir"].sort());
    assert.equal((await readFile(join(captured.gitDirectory, "HEAD"), "utf8")).trim(), baseSha);
    assert.equal((await readdir(hooksRoot)).length, 0);

    await writeFile(join(checkout, "raw.bin"), Buffer.from("changed in the prepared checkout"));
    await rm(join(checkout, ".gitattributes"));
    await writeFile(join(checkout, "review.ignored"), Buffer.from("ignored addition is still visible"));
    const additions = ["batch-z.txt", "batch-a.txt", "batch-q.txt", "batch-b.txt", "nested/record.txt"];
    await mkdir(join(checkout, "nested"));
    for (const path of additions) await writeFile(join(checkout, path), path + "\n");
    const expectedChanges = [".gitattributes", "raw.bin", "review.ignored", ...additions].sort();
    assert.deepEqual(await task3WorktreeChanges(checkout, entries), expectedChanges);
    const delta = await task3WorktreeDelta(checkout, entries);
    assert.deepEqual(delta.map(file => file.path), expectedChanges);
    assert.equal(delta[0]?.after, null);
    assert.ok(delta.slice(1).every(file => /^[0-9a-f]{64}$/.test(file.after?.sha256 ?? "")));
    await assertTask3GitWorktreePinsUnchanged(repository, checkout, baseSha, captured);
    await assert.rejects(assertTask3GitWorktreePinsUnchanged(hooksRoot, checkout, baseSha, captured), /Git command failed.*not a git repository/i);
    await link(join(checkout, "review.ignored"), join(checkout, "hardlink.ignored"));
    await assert.rejects(task3WorktreeChanges(checkout, entries), /link|special/i);
    await rm(join(checkout, "hardlink.ignored"));
    assert.deepEqual(await task3WorktreeChanges(checkout, entries), expectedChanges);
    await writeFile(join(captured.gitDirectory, "HEAD"), "ref: refs/heads/main\n");
    await assert.rejects(assertTask3GitWorktreePinsUnchanged(repository, checkout, baseSha, captured), /metadata pin changed/i);
  } finally { await cleanup(temporary); }
});

test("Task3 base tree rejects symlink modes and Windows path aliases", { timeout: 120_000 }, async () => {
  const temporary = await mkdtemp(join(await realpath(tmpdir()), "task3-worktree-git-"));
  try {
    const symlinkRepository = await makeRepository(temporary, "symlink-mode");
    await makeCommittedFixture(symlinkRepository, "blob.txt", Buffer.from("blob\n"));
    const blob = gitText(symlinkRepository, ["rev-parse", "HEAD:blob.txt"]).trim();
    gitText(symlinkRepository, ["update-index", "--add", "--cacheinfo", "120000," + blob + ",symlink-entry"]);
    gitText(symlinkRepository, ["commit", "--no-gpg-sign", "-m", "unsafe symlink mode"]);
    const symlinkCommit = gitText(symlinkRepository, ["rev-parse", "HEAD"]).trim();
    await assert.rejects(task3GitBaseTree(symlinkRepository, symlinkCommit), /unsupported mode|unsupported tree mode/i);

    const gitlinkRepository = await makeRepository(temporary, "gitlink-mode");
    const gitlinkTarget = await makeCommittedFixture(gitlinkRepository, "blob.txt", Buffer.from("blob\n"));
    gitText(gitlinkRepository, ["update-index", "--add", "--cacheinfo", "160000," + gitlinkTarget + ",nested-module"]);
    gitText(gitlinkRepository, ["commit", "--no-gpg-sign", "-m", "unsafe gitlink mode"]);
    const gitlinkCommit = gitText(gitlinkRepository, ["rev-parse", "HEAD"]).trim();
    await assert.rejects(task3GitBaseTree(gitlinkRepository, gitlinkCommit), /unsupported mode|unsupported tree mode/i);

    const pathRepository = await makeRepository(temporary, "unsafe-path");
    await makeCommittedFixture(pathRepository, "blob.txt", Buffer.from("blob\n"));
    const pathBlob = gitText(pathRepository, ["rev-parse", "HEAD:blob.txt"]).trim();
    // Build cross-platform tree objects directly: Windows update-index rejects
    // these names before the product can inspect the approved commit tree.
    for (const names of [["bad:stream"], ["NUL.txt"], ["Alias.txt", "alias.txt"]]) {
      const treeBytes = Buffer.concat(names.map(name => Buffer.concat([
        Buffer.from("100644 " + name + "\0", "utf8"), Buffer.from(pathBlob, "hex"),
      ])));
      const tree = gitBytes(pathRepository, ["hash-object", "-w", "-t", "tree", "--stdin"], treeBytes).toString("ascii").trim();
      const pathCommit = gitText(pathRepository, ["commit-tree", tree, "-m", "unsafe path fixture"]).trim();
      await assert.rejects(task3GitBaseTree(pathRepository, pathCommit), /unsafe character|reserved on Windows|case|alias|collid/i);
    }
  } finally { await cleanup(temporary); }
});
