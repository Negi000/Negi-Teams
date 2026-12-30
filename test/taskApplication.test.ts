import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { link, mkdir, mkdtemp, readFile, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { captureVersionedGitResult, versionedGitReadEnvironment } from "../src/server/orchestration/versionedTaskReview.ts";
import { applicationPathSafe, assertTaskApplicationCapacity, assertTaskApplicationManifestCapacity, captureTaskApplication, captureTask3Application } from "../src/server/orchestration/versionedTaskApplication.ts";
import { canonicalTaskBindingHash } from "../src/server/orchestration/taskModelBinding.ts";
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");

async function fixture(operation: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>, bracketPath = false) {
  const f = await setup(bracketPath);
  try { await operation(f); }
  finally {
    assert.equal(resolve(dirname(f.root)), resolve(tmpdir()));
    assert.match(f.root, /negi-application-/);
    await rm(f.root, { recursive: true, force: true });
  }
}
async function setup(bracketPath = false) {
  const root = await mkdtemp(join(tmpdir(), "negi-application-")), repository = join(root, "repo"), checkout = join(root, "worker");
  await mkdir(join(repository, "src"), { recursive: true });
  const git = (args: string[]) => execFileSync("git", args, { cwd: repository, encoding: "utf8", windowsHide: true }).trim();
  git(["init", "--quiet"]); git(["config", "core.autocrlf", "false"]);
  await writeFile(join(repository, "src/modify.txt"), "before\n"); await writeFile(join(repository, "src/remove.txt"), "remove\n");
  await writeFile(join(repository, ".gitignore"), "ignored/\n");
  await writeFile(join(repository, "unrelated.txt"), "unchanged outside result\n");
  if (bracketPath) await writeFile(join(repository, "src/[id].tsx"), "before bracket\n");
  git(["add", "."]); git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "base"]);
  const head = git(["rev-parse", "HEAD"]);
  git(["worktree", "add", "--quiet", "--detach", checkout, head]);
  await writeFile(join(checkout, "src/modify.txt"), "after\n"); await unlink(join(checkout, "src/remove.txt")); await writeFile(join(checkout, "src/new.txt"), "new\n");
  if (bracketPath) await writeFile(join(checkout, "src/[id].tsx"), "after bracket\n");
  const result = await captureVersionedGitResult(checkout);
  const identity = { runId: "task-" + randomUUID(), configSha256: "1".repeat(64), bindingHash: "2".repeat(64), resultRevision: 0,
    resultRef: join(root, "verified-result.json") + "#sha256=" + "3".repeat(64), reviewId: "review-fixture",
    artifactSha256: "4".repeat(64), acceptanceRef: "user:http-review:" + randomUUID() };
  const input = { repository, checkout, result, identity };
  return { root, repository, checkout, head, git, input };
}

test("application capture binds add/modify/delete, original acceptance, current Git and exact bytes without writing", () => fixture(async f => {
  const before = await Promise.all([readFile(join(f.repository, "src/modify.txt")), readFile(join(f.repository, ".git/index")), readFile(join(f.repository, ".git/HEAD"))]);
  const captured = await captureTaskApplication(f.input);
  assert.deepEqual(captured.manifest.files.map(file => [file.path, file.operation]), [["src/modify.txt", "modify"], ["src/new.txt", "add"], ["src/remove.txt", "delete"]]);
  assert.equal(captured.manifest.files[0].before!.sha256, sha("before\n"));
  assert.equal(captured.manifest.files[0].after!.sha256, sha("after\n"));
  assert.equal(captured.manifest.files[1].before, null); assert.equal(captured.manifest.files[2].after, null);
  assert.equal(captured.manifest.target.head, f.head); assert.equal(captured.manifest.target.originalRefKnown, false);
  assert.equal(captured.manifest.target.repository, f.repository);
  assert.equal(captured.manifest.acceptanceRef, f.input.identity.acceptanceRef);
  assert.match(captured.manifest.pathIdentitySha256, /^[a-f0-9]{64}$/);
  assert.equal(captured.previewSha256, canonicalTaskBindingHash(captured.manifest));
  assert.equal(captured.captured[0].before!.toString(), "before\n"); assert.equal(captured.captured[0].after!.toString(), "after\n");
  assert.deepEqual(await Promise.all([readFile(join(f.repository, "src/modify.txt")), readFile(join(f.repository, ".git/index")), readFile(join(f.repository, ".git/HEAD"))]), before);
  assert.equal(f.git(["status", "--porcelain", "--untracked-files=all"]), "");
  assert.equal((await captureTaskApplication(f.input)).previewSha256, captured.previewSha256);
}));

test("application capture refuses a clean newer HEAD instead of overwriting its contents", () => fixture(async f => {
  await writeFile(join(f.repository, "src/modify.txt"), "newer accepted target content\n"); f.git(["add", "."]);
  f.git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "new target"]);
  await assert.rejects(captureTaskApplication(f.input), /HEADが成果の基準から変わって/);
  assert.equal(await readFile(join(f.repository, "src/modify.txt"), "utf8"), "newer accepted target content\n");
}));

test("application capture treats legal bracket filenames as literal paths", () => fixture(async f => {
  const captured = await captureTaskApplication(f.input);
  const file = captured.manifest.files.find(file => file.path === "src/[id].tsx")!;
  assert.equal(file.operation, "modify"); assert.equal(file.before!.sha256, sha("before bracket\n"));
  assert.equal(file.after!.sha256, sha("after bracket\n"));
  assert.equal(await readFile(join(f.repository, file.path), "utf8"), "before bracket\n");
}, true));

test("application capture holds custom conversion attributes on added files too", () => fixture(async f => {
  await writeFile(join(f.repository, ".git/info/attributes"), "src/new.txt filter=fixture-filter\n");
  await assert.rejects(captureTaskApplication(f.input), /独自の変換を使うファイル/);
  assert.equal(await readFile(join(f.repository, "src/modify.txt"), "utf8"), "before\n");
  assert.equal(await readFile(join(f.repository, ".git/info/attributes"), "utf8"), "src/new.txt filter=fixture-filter\n");
}));

test("application Git reads strip ambient authority overrides and control-plane secrets", () => {
  const env = versionedGitReadEnvironment({ PATH: "fixture-path", SYSTEMROOT: "fixture-system", EBI_AUTH_TOKEN: "private",
    GIT_DIR: "foreign", GIT_INDEX_FILE: "alternate", GIT_WORK_TREE: "foreign", GIT_COMMON_DIR: "foreign",
    GIT_OBJECT_DIRECTORY: "foreign", GIT_ALTERNATE_OBJECT_DIRECTORIES: "foreign", GIT_REPLACE_REF_BASE: "foreign",
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.worktree", GIT_CONFIG_VALUE_0: "foreign", git_config_global: "foreign" });
  assert.deepEqual(env, { PATH: "fixture-path", SYSTEMROOT: "fixture-system", GIT_OPTIONAL_LOCKS: "0" });
});

test("application capture uses the real dirty index despite ambient GIT_INDEX_FILE", () => fixture(async f => {
  const alternate = join(f.root, "alternate-index");
  execFileSync("git", ["read-tree", "HEAD"], { cwd: f.repository, env: { ...process.env, GIT_INDEX_FILE: alternate }, windowsHide: true });
  await writeFile(join(f.repository, "unrelated.txt"), "staged outside edit\n"); f.git(["add", "unrelated.txt"]);
  await writeFile(join(f.repository, "unrelated.txt"), "unchanged outside result\n");
  const index = await readFile(join(f.repository, ".git/index")), previous = process.env.GIT_INDEX_FILE;
  try {
    process.env.GIT_INDEX_FILE = alternate;
    assert.equal(f.git(["status", "--porcelain"]), "");
    assert.deepEqual(await captureVersionedGitResult(f.checkout), f.input.result);
    await assert.rejects(captureTaskApplication(f.input), /反映先に未保存の変更/);
    assert.deepEqual(await readFile(join(f.repository, ".git/index")), index);
    assert.equal(await readFile(join(f.repository, "unrelated.txt"), "utf8"), "unchanged outside result\n");
  } finally { if (previous === undefined) delete process.env.GIT_INDEX_FILE; else process.env.GIT_INDEX_FILE = previous; }
}));

test("current branch and detached state have different application digests even at the same HEAD", () => fixture(async f => {
  const first = await captureTaskApplication(f.input); f.git(["checkout", "--quiet", "-b", "another-target"]);
  const second = await captureTaskApplication(f.input); assert.equal(second.manifest.target.ref, "refs/heads/another-target");
  assert.notEqual(second.previewSha256, first.previewSha256); f.git(["checkout", "--quiet", "--detach"]);
  const third = await captureTaskApplication(f.input); assert.equal(third.manifest.target.ref, null); assert.notEqual(third.previewSha256, second.previewSha256);
}));

for (const change of ["dirty", "untracked", "assume-unchanged", "source-drift", "hardlink"] as const)
  test(`application capture holds ${change} and leaves target edits intact`, () => fixture(async f => {
    if (change === "dirty") await writeFile(join(f.repository, "src/modify.txt"), "user edit\n");
    if (change === "untracked") await writeFile(join(f.repository, "src/new.txt"), "existing user file\n");
    if (change === "assume-unchanged") { f.git(["update-index", "--assume-unchanged", "src/modify.txt"]); await writeFile(join(f.repository, "src/modify.txt"), "hidden user edit\n"); }
    if (change === "source-drift") await writeFile(join(f.checkout, "src/modify.txt"), "unreviewed source\n");
    if (change === "hardlink") await link(join(f.repository, "src/modify.txt"), join(f.root, "other-link.txt"));
    const before = await readFile(join(f.repository, "src/modify.txt"));
    await assert.rejects(captureTaskApplication(f.input)); assert.deepEqual(await readFile(join(f.repository, "src/modify.txt")), before);
  }));

test("application capture rejects target junction parents", { skip: process.platform !== "win32" }, () => fixture(async f => {
  await rename(join(f.repository, "src"), join(f.repository, "original-src"));
  await symlink(join(f.repository, "original-src"), join(f.repository, "src"), "junction");
  await assert.rejects(captureTaskApplication(f.input));
  assert.equal(await readFile(join(f.repository, "original-src/modify.txt"), "utf8"), "before\n");
}));

for (const flag of ["--assume-unchanged", "--skip-worktree"])
  test(`application capture holds outside hidden Git flags ${flag}`, () => fixture(async f => {
    f.git(["update-index", flag, "unrelated.txt"]); await writeFile(join(f.repository, "unrelated.txt"), "hidden outside edit\n");
    assert.equal(f.git(["status", "--porcelain"]), "");
    await assert.rejects(captureTaskApplication(f.input), /変更の確認を省略/);
    assert.equal(await readFile(join(f.repository, "unrelated.txt"), "utf8"), "hidden outside edit\n");
  }));

test("application capture rejects a different repository and Git clean filters", () => fixture(async f => {
  const other = join(f.root, "other-repo");
  execFileSync("git", ["clone", "--quiet", "--no-local", f.repository, other], { windowsHide: true });
  await assert.rejects(captureTaskApplication({ ...f.input, repository: other }), /同じ登録済み/);
  await assert.rejects(captureTask3Application({ ...f.input, repository: other },
    { schema: "negi-prepared-task3-worktree/1" }, { schema: "negi-prepared-task3-worktree-claim/1" }, "0".repeat(64)), /original prepared capability required/);
  // Same-content commits can share HEAD: common-dir still authenticates the repository.
  await writeFile(join(f.repository, ".git/info/attributes"), "src/modify.txt filter=custom\n");
  await assert.rejects(captureTaskApplication(f.input), /独自の変換/);
}));

test("application filename policy rejects unsafe Windows objects and metadata paths", () => {
  for (const path of ["../x", ".git/config", "a/.GIT/HEAD", "C:/x", "x:y", "a\\b", "a/NUL.txt", "COM1", "lpt².txt", "a.", "a ", "x\n", "a/*", "/x"])
    assert.equal(applicationPathSafe(path), false, path);
  assert.equal(applicationPathSafe("src/通常のファイル.ts"), true);
});

test("application capacity closes native pins, parent depth and journal bounds before mutation", () => {
  const target = { ref: "refs/heads/main" };
  assert.doesNotThrow(() => assertTaskApplicationCapacity(target, Array.from({ length: 100 }, (_, i) => `src/file-${i}.txt`)));
  assert.throws(() => assertTaskApplicationCapacity(target, Array.from({ length: 100 }, (_, i) => `dir-${i}/a/b/file.txt`)), /反映と復元の記録/);
  assert.throws(() => assertTaskApplicationCapacity(target, [Array(129).fill("a").join("/")]), /階層が深すぎ/);
  const longParent = Array(12).fill("あ".repeat(200)).join("/");
  assert.throws(() => assertTaskApplicationCapacity(target, Array.from({ length: 100 }, (_, i) => `${longParent}/file-${i}.txt`)), /反映と復元の記録/);
  const escapedParent = Array(3).fill("😀".repeat(100)).join("/");
  assert.throws(() => assertTaskApplicationCapacity(target, Array.from({ length: 100 }, (_, i) => `${escapedParent}/file-${i}.txt`)), /反映と復元の記録/);
});

test("application manifest publication bound holds a private oversized payload", () => fixture(async f => {
  const { manifest } = await captureTaskApplication(f.input);
  assert.throws(() => assertTaskApplicationManifestCapacity({ ...manifest, resultRef: "x".repeat(200_000) }), /反映の固定情報/);
  const longRoot = join("E:\\", ...Array(100).fill("r".repeat(200))), parent = Array(99).fill("p").join("/");
  const deepFiles = Array.from({ length: 10 }, (_, i) => ({ ...manifest.files[0], path: `${parent}/file-${i}.txt` }));
  assert.throws(() => assertTaskApplicationManifestCapacity({ ...manifest, target: { ...manifest.target, repository: longRoot }, files: deepFiles }), /反映後の復元情報/);
  assert.equal(await readFile(join(f.repository, "src/modify.txt"), "utf8"), "before\n");
}));
