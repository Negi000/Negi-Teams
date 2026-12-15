import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import {
  captureVersionedGitResult,
  VERSIONED_GIT_READ_OPTIONS,
  versionedGitReadEnvironment,
} from "../src/server/orchestration/versionedTaskReview.ts";

const PATCH_ARGS = ["diff", "--no-ext-diff", "--no-textconv", "--binary", "--no-renames", "HEAD"];
const PATCH_LIMIT = 160_000;
const env = versionedGitReadEnvironment();
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function gitText(repository: string, args: string[], maxBuffer = 8_000_000) {
  return execFileSync("git", [...VERSIONED_GIT_READ_OPTIONS, ...args], {
    cwd: repository,
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 30_000,
    maxBuffer,
  });
}

function gitBytes(repository: string, args: string[], input?: Buffer) {
  return execFileSync("git", [...VERSIONED_GIT_READ_OPTIONS, ...args], {
    cwd: repository,
    env,
    encoding: "buffer",
    windowsHide: true,
    timeout: 30_000,
    maxBuffer: 8_000_000,
    input,
  }) as Buffer;
}

function rawPatch(repository: string) {
  return gitText(repository, PATCH_ARGS, PATCH_LIMIT);
}

function assertDefaultPatchOverLimit(repository: string) {
  let failure: unknown;
  try { rawPatch(repository); }
  catch (error) { failure = error; }
  assert.ok(failure, "the default text diff must exceed the bounded reader");
  assert.equal((failure as NodeJS.ErrnoException).code, "ENOBUFS");
}

async function createRepository(fileName: string, bytes: Buffer, attributes?: string) {
  const repository = await mkdtemp(join(tmpdir(), "negi-git-patch-"));
  gitText(repository, ["init", "--initial-branch", "main"]);
  gitText(repository, ["config", "user.name", "versioned-git-patch-test"]);
  gitText(repository, ["config", "user.email", "versioned-git-patch-test@example.invalid"]);
  gitText(repository, ["config", "core.autocrlf", "false"]);
  await writeFile(join(repository, fileName), bytes);
  if (attributes !== undefined) await writeFile(join(repository, ".gitattributes"), attributes);
  gitText(repository, ["add", "--", ...(attributes === undefined ? [fileName] : [".gitattributes", fileName])]);
  gitText(repository, ["commit", "--no-gpg-sign", "--no-verify", "-m", "base"]);
  return repository;
}

function repositoryState(repository: string) {
  return {
    head: gitText(repository, ["rev-parse", "HEAD"]).trim(),
    index: gitBytes(repository, ["ls-files", "--stage", "-z"]),
    config: gitBytes(repository, ["config", "--local", "--null", "--list"]),
    status: gitBytes(repository, ["status", "--porcelain=v1", "-z"]),
  };
}

function assertRepositoryStateEqual(before: ReturnType<typeof repositoryState>, after: ReturnType<typeof repositoryState>) {
  assert.equal(after.head, before.head);
  assert.deepEqual(after.index, before.index);
  assert.deepEqual(after.config, before.config);
  assert.deepEqual(after.status, before.status);
}

async function removeRepository(repository: string) {
  const temporaryRoot = resolve(await realpath(tmpdir()));
  const resolvedRepository = resolve(await realpath(repository));
  const child = relative(temporaryRoot, resolvedRepository);
  assert.ok(isAbsolute(temporaryRoot) && isAbsolute(resolvedRepository));
  assert.ok(child && !child.startsWith("..") && !isAbsolute(child));
  assert.equal(child.split(sep).length, 1);
  assert.ok(basename(resolvedRepository).startsWith("negi-git-patch-"));
  await rm(resolvedRepository, { recursive: true, force: true });
}

test("bounded Git capture keeps a normal patch byte-for-byte and leaves repository state unchanged", async () => {
  const repository = await createRepository("small.txt", Buffer.from("before\n"));
  try {
    await writeFile(join(repository, "small.txt"), "after\n");
    const before = repositoryState(repository);
    const expected = rawPatch(repository);
    const result = await captureVersionedGitResult(repository);
    assert.equal(result.patch, expected);
    assert.ok(Buffer.byteLength(result.patch) <= PATCH_LIMIT);
    assert.deepEqual(result.files.map(file => file.path), ["small.txt"]);
    assert.equal(result.files[0]?.sha256, hash(Buffer.from("after\n")));
    assert.equal(result.files[0]?.newText, null);
    assertRepositoryStateEqual(before, repositoryState(repository));
  } finally { await removeRepository(repository); }
});

test("six concurrent bounded Git captures preserve independent exact results and repository state", async () => {
  const bytes = Buffer.alloc(2_100_000, 0xff);
  const repository = await createRepository("large.bin", bytes);
  try {
    await rm(join(repository, "large.bin"));
    await writeFile(join(repository, "new.txt"), "untracked result\n");
    const before = repositoryState(repository), expected = await captureVersionedGitResult(repository);
    const results = await Promise.all(Array.from({ length: 6 }, () => captureVersionedGitResult(repository)));
    assert.match(expected.patch, /GIT binary patch/);
    assert.ok(Buffer.byteLength(expected.patch) <= PATCH_LIMIT);
    for (const result of results) {
      assert.deepEqual(result, expected);
      assert.notEqual(result, expected); assert.notEqual(result.files, expected.files);
    }
    assert.deepEqual(expected.files, [{ path: "large.bin", sha256: null, newText: null },
      { path: "new.txt", sha256: hash(Buffer.from("untracked result\n")), newText: "untracked result\n" }]);
    assertRepositoryStateEqual(before, repositoryState(repository));
  } finally { await removeRepository(repository); }
});

test("bounded Git capture records a complete large all-FF deletion as a reversible binary patch", async () => {
  const bytes = Buffer.alloc(2_100_000, 0xff);
  const repository = await createRepository("large.bin", bytes);
  try {
    await rm(join(repository, "large.bin"));
    const before = repositoryState(repository);
    assertDefaultPatchOverLimit(repository);
    const result = await captureVersionedGitResult(repository);
    assert.ok(Buffer.byteLength(result.patch) <= PATCH_LIMIT);
    assert.match(result.patch, /GIT binary patch/);
    assert.deepEqual(result.files, [{ path: "large.bin", sha256: null, newText: null }]);
    assertRepositoryStateEqual(before, repositoryState(repository));

    gitBytes(repository, ["apply", "--reverse", "--binary"], Buffer.from(result.patch, "utf8"));
    assert.deepEqual(await readFile(join(repository, "large.bin")), bytes);
    assert.equal(repositoryState(repository).head, before.head);
    assert.deepEqual(repositoryState(repository).index, before.index);
    assert.deepEqual(repositoryState(repository).config, before.config);
  } finally { await removeRepository(repository); }
});

test("bounded Git capture keeps a small tracked code section readable beside a binary fallback section", async () => {
  const largeBytes = Buffer.alloc(2_100_000, 0xff);
  const codeBefore = Buffer.from("export const value = 1;\n"), codeAfter = Buffer.from("export const value = 2;\n");
  const repository = await createRepository("large.bin", largeBytes);
  try {
    await writeFile(join(repository, "code.ts"), codeBefore);
    gitText(repository, ["add", "--", "code.ts"]);
    gitText(repository, ["commit", "--no-gpg-sign", "--no-verify", "-m", "add code"]);
    await rm(join(repository, "large.bin"));
    await writeFile(join(repository, "code.ts"), codeAfter);
    const before = repositoryState(repository);
    assertDefaultPatchOverLimit(repository);
    const expectedCodeSection = gitText(repository, [...PATCH_ARGS, "--", "code.ts"]);
    const result = await captureVersionedGitResult(repository);
    const codeOffset = result.patch.indexOf(expectedCodeSection);
    assert.ok(codeOffset >= 0);
    assert.ok(codeOffset === 0 || codeOffset + expectedCodeSection.length === result.patch.length);
    assert.ok(Buffer.byteLength(result.patch) <= PATCH_LIMIT);
    assert.match(result.patch, /GIT binary patch/);
    assertRepositoryStateEqual(before, repositoryState(repository));

    gitBytes(repository, ["apply", "--reverse", "--binary"], Buffer.from(result.patch, "utf8"));
    assert.deepEqual(await readFile(join(repository, "large.bin")), largeBytes);
    assert.deepEqual(await readFile(join(repository, "code.ts")), codeBefore);
    assert.equal(repositoryState(repository).head, before.head);
    assert.deepEqual(repositoryState(repository).index, before.index);
    assert.deepEqual(repositoryState(repository).config, before.config);
  } finally { await removeRepository(repository); }
});

test("bounded Git capture rejects an incompressible binary patch at the output bound without editing the checkout", async () => {
  const original = randomBytes(240_000), replacement = randomBytes(240_000);
  const repository = await createRepository("random.bin", original);
  try {
    await writeFile(join(repository, "random.bin"), replacement);
    const before = repositoryState(repository);
    assertDefaultPatchOverLimit(repository);
    await assert.rejects(captureVersionedGitResult(repository), /ENOBUFS|ERR_CHILD_PROCESS_STDIO_MAXBUFFER|exceeds bound/);
    assert.deepEqual(await readFile(join(repository, "random.bin")), replacement);
    assertRepositoryStateEqual(before, repositoryState(repository));
  } finally { await removeRepository(repository); }
});

test("bounded Git capture preserves explicit text attributes and rejects their oversized patch", async () => {
  const original = Buffer.alloc(220_000, 0xff), replacement = Buffer.alloc(220_000, 0xfe);
  const repository = await createRepository("text.bin", original, "text.bin diff\n");
  try {
    await writeFile(join(repository, "text.bin"), replacement);
    const before = repositoryState(repository);
    assertDefaultPatchOverLimit(repository);
    await assert.rejects(captureVersionedGitResult(repository), /ENOBUFS|ERR_CHILD_PROCESS_STDIO_MAXBUFFER|exceeds bound/);
    assert.deepEqual(await readFile(join(repository, "text.bin")), replacement);
    assertRepositoryStateEqual(before, repositoryState(repository));
  } finally { await removeRepository(repository); }
});

test("bounded Git capture rejects a large valid UTF-8 text replacement instead of treating it as binary", async () => {
  const original = Buffer.from("A".repeat(90_000) + "\n"), replacement = Buffer.from("B".repeat(90_000) + "\n");
  const repository = await createRepository("large.txt", original);
  try {
    await writeFile(join(repository, "large.txt"), replacement);
    const before = repositoryState(repository);
    assertDefaultPatchOverLimit(repository);
    await assert.rejects(captureVersionedGitResult(repository), /Git binary fallback requires binary content/);
    assert.deepEqual(await readFile(join(repository, "large.txt")), replacement);
    assertRepositoryStateEqual(before, repositoryState(repository));
  } finally { await removeRepository(repository); }
});

test("bounded Git capture rejects an oversized valid UTF-8 text deletion instead of treating it as binary", async () => {
  const original = Buffer.from(("A".repeat(90_000) + "\n").repeat(2));
  const repository = await createRepository("large.txt", original);
  try {
    await rm(join(repository, "large.txt"));
    const before = repositoryState(repository);
    assertDefaultPatchOverLimit(repository);
    await assert.rejects(captureVersionedGitResult(repository), /Git binary fallback requires binary content/);
    await assert.rejects(readFile(join(repository, "large.txt")), { code: "ENOENT" });
    assertRepositoryStateEqual(before, repositoryState(repository));
  } finally { await removeRepository(repository); }
});

test("bounded Git capture rejects an aggregate of individually bounded text sections", async () => {
  const fileNames = Array.from({ length: 24 }, (_, index) => `small-${String(index).padStart(2, "0")}.txt`);
  const original = Buffer.from("A".repeat(7_000) + "\n"), replacement = Buffer.from("B".repeat(7_000) + "\n");
  const repository = await createRepository("seed.txt", Buffer.from("seed\n"));
  try {
    for (const fileName of fileNames) await writeFile(join(repository, fileName), original);
    gitText(repository, ["add", "--", "."]);
    gitText(repository, ["commit", "--no-gpg-sign", "--no-verify", "-m", "add text files"]);
    for (const fileName of fileNames) await writeFile(join(repository, fileName), replacement);
    const before = repositoryState(repository);
    assertDefaultPatchOverLimit(repository);
    await assert.rejects(captureVersionedGitResult(repository), /ENOBUFS|ERR_CHILD_PROCESS_STDIO_MAXBUFFER|exceeds bound/);
    for (const fileName of fileNames) assert.deepEqual(await readFile(join(repository, fileName)), replacement);
    assertRepositoryStateEqual(before, repositoryState(repository));
  } finally { await removeRepository(repository); }
});
