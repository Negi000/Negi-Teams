import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { createHash, randomBytes } from "node:crypto";
import { task3GitLimits, transferTask3Pack } from "../src/server/orchestration/task3GitHost.ts";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile, link } from "node:fs/promises";
import { join, relative, isAbsolute, sep, basename } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { createTask3StandaloneGit, captureTask3StandaloneGit, assertTask3StandaloneGitPinsUnchanged, task3GitBaseTree,
  task3WorktreeChanges, task3WorktreeDelta, createTask3GitWorktree, captureTask3GitWorktree } from "../src/server/orchestration/task3WorktreeGit.ts";

const env = () => {
  const result = { ...process.env }; for (const key of Object.keys(result)) if (key.toUpperCase().startsWith("GIT_")) delete result[key];
  return { ...result, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_OPTIONAL_LOCKS: "0" };
};
const git = (cwd: string, args: string[]) => execFileSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=", "-C", cwd, ...args],
  { cwd, env: env(), windowsHide: true, encoding: "utf8", timeout: 30_000, maxBuffer: 2 * 1024 * 1024 }).trim();
async function fixture(format: "sha1" | "sha256" = "sha1") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "task3-standalone-"))), repository = join(root, "source"), hooksRoot = join(root, "empty-hooks"), checkout = join(root, "worker");
  await mkdir(repository); await mkdir(hooksRoot);
  git(repository, ["init", "--template=" + hooksRoot, "--object-format=" + format]);
  git(repository, ["config", "user.name", "Synthetic snapshot fixture"]); git(repository, ["config", "user.email", "fixture@example.invalid"]);
  await writeFile(join(repository, "past-only.txt"), "synthetic historical marker, excluded from approved snapshot\n");
  git(repository, ["add", "."]); git(repository, ["commit", "-m", "parent"]); const parent = git(repository, ["rev-parse", "HEAD"]);
  git(repository, ["rm", "past-only.txt"]); await writeFile(join(repository, "README.md"), "approved raw base\r\n");
  await mkdir(join(repository, "docs")); await writeFile(join(repository, "docs", "日本語.txt"), "raw utf8\n");
  await writeFile(join(repository, "empty.txt"), "");
  git(repository, ["add", "."]); git(repository, ["commit", "-m", "approved"]); const baseSha = git(repository, ["rev-parse", "HEAD"]);
  git(repository, ["config", "core.hooksPath", join(root, "foreign-hooks")]); git(repository, ["config", "remote.private.url", "https://never-used.example.invalid/private"]);
  const entries = await task3GitBaseTree(repository, baseSha), before = git(repository, ["status", "--short"]);
  const options = { repository, checkout, baseSha, entries, hooksRoot };
  return { root, repository, checkout, baseSha, parent, entries, options, before, close: async () => {
    const parentPath = await realpath(tmpdir()), actual = await realpath(root), child = relative(parentPath, actual);
    assert.ok(child && child !== ".." && !child.startsWith(".." + sep) && !isAbsolute(child) && basename(actual).startsWith("task3-standalone-"));
    await rm(actual, { recursive: true, force: true });
  } };
}

test("small hosts and constrained containers reserve capacity for Navi", () => {
  const gb = 1024 ** 3;
  const small = { fileReads: 2, packThreads: 1 };
  assert.deepEqual(task3GitLimits(8 * gb, 0, 8), small);
  assert.deepEqual(task3GitLimits(32 * gb, 4 * gb, 16), small);
  assert.deepEqual(task3GitLimits(32 * gb, 0, 4), small);
  assert.deepEqual(task3GitLimits(32 * gb, 0, 16), { fileReads: 4, packThreads: 2 });
});

test("bounded Git transfer stops both commands on overflow and streams multi-chunk blobs", { timeout: 30_000 }, async t => {
  const f = await fixture();
  try {
    const payload = randomBytes(2 * 1024 * 1024);
    const oid = execFileSync("git", ["hash-object", "-w", "--stdin"], {
      cwd: f.repository, input: payload, env: env(), windowsHide: true, encoding: "utf8",
    }).trim();
    await mkdir(f.checkout);
    git(f.checkout, ["init", "--template=" + f.options.hooksRoot]);
    const transfer = (limit: number) => transferTask3Pack(f.repository, f.checkout, f.options.hooksRoot, [oid], limit, 10_000);
    await assert.rejects(transfer(1024), /output exceeds bound/);
    assert.throws(() => git(f.checkout, ["cat-file", "-e", oid]));
    const concat = Buffer.concat;
    let largest = 0;
    const spy = t.mock.method(Buffer, "concat", ((...args: Parameters<typeof concat>) => {
      const result = concat(...args);
      largest = Math.max(largest, result.length);
      return result;
    }) as typeof concat);
    try { await transfer(payload.length + 65536); } finally { spy.mock.restore(); }
    assert.ok(largest < payload.length, "must not concatenate the whole Git pack");
    assert.equal(git(f.checkout, ["cat-file", "-s", oid]), String(payload.length));
    git(f.checkout, ["fsck", "--strict", "--no-reflogs"]);
  } finally { await f.close(); }
});

for (const format of ["sha1", "sha256"] as const) test("self-contained " + format + " checkout imports only the approved shallow snapshot and preserves raw files", async t => {
  const f = await fixture(format);
  try {
    await createTask3StandaloneGit(f.options);
    const pins = await captureTask3StandaloneGit(f.repository, f.checkout, f.baseSha);
    assert.equal(git(f.checkout, ["rev-parse", "HEAD"]), f.baseSha);
    assert.equal(git(f.checkout, ["rev-list", "--count", "HEAD"]), "1");
    assert.equal(git(f.checkout, ["rev-parse", "--is-shallow-repository"]), "true");
    assert.equal(git(f.checkout, ["remote"]), ""); assert.equal(git(f.checkout, ["status", "--short"]), "");
    assert.throws(() => git(f.checkout, ["cat-file", "-e", f.parent]));
    assert.equal((await readFile(join(f.checkout, "README.md"))).equals(await readFile(join(f.repository, "README.md"))), true);
    assert.equal(pins.commonDirectory, join(f.checkout, ".git")); assert.equal(pins.gitDirectory, pins.commonDirectory);
    await assertTask3StandaloneGitPinsUnchanged(f.repository, f.checkout, f.baseSha, pins);
    await writeFile(join(f.checkout, "README.md"), "approved raw base\r\nappend\n");
    assert.deepEqual(await task3WorktreeChanges(f.checkout, f.entries, "self-contained-shallow"), ["README.md"]);
    assert.deepEqual((await task3WorktreeDelta(f.checkout, f.entries, "self-contained-shallow")).map(row => row.path), ["README.md"]);
    assert.match(git(f.checkout, ["diff", "--no-ext-diff", "--no-textconv"]), /append/);
    const after = await captureTask3StandaloneGit(f.repository, f.checkout, f.baseSha);
    assert.equal(after.indexSha256, pins.indexSha256);
    await assertTask3StandaloneGitPinsUnchanged(f.repository, f.checkout, f.baseSha, pins);
    assert.equal(git(f.repository, ["status", "--short"]), f.before);
    await assert.rejects(createTask3StandaloneGit(f.options), /already exists/);
  } finally { await f.close(); }
});

for (const state of ["assume-unchanged", "skip-worktree", "intent-to-add", "split-index", "fsmonitor"] as const)
test("snapshot index rejects hidden state: " + state, async () => {
  const f = await fixture();
  try {
    await createTask3StandaloneGit(f.options);
    if (state === "assume-unchanged" || state === "skip-worktree") git(f.checkout, ["update-index", "--" + state, "README.md"]);
    if (state === "intent-to-add") { git(f.checkout, ["update-index", "--force-remove", "empty.txt"]); git(f.checkout, ["add", "-N", "empty.txt"]); }
    if (state === "split-index") git(f.checkout, ["update-index", "--split-index"]);
    if (state === "fsmonitor") {
      const path = join(f.checkout, ".git", "index"), original = await readFile(path), extension = Buffer.alloc(12);
      extension.write("FSMN"); extension.writeUInt32BE(4, 4); extension.writeUInt32BE(2, 8);
      const body = Buffer.concat([original.subarray(0, -20), extension]); await writeFile(path, Buffer.concat([body, createHash("sha1").update(body).digest()]));
    }
    await assert.rejects(captureTask3StandaloneGit(f.repository, f.checkout, f.baseSha), /index|metadata/);
  } finally { await f.close(); }
});

test("snapshot index permits stat-cache refresh and rejects a checksum-preserving foreign tree cache", async () => {
  const f = await fixture();
  try {
    await createTask3StandaloneGit(f.options); const pins = await captureTask3StandaloneGit(f.repository, f.checkout, f.baseSha);
    git(f.checkout, ["update-index", "--refresh"]); await assertTask3StandaloneGitPinsUnchanged(f.repository, f.checkout, f.baseSha, pins);
    const path = join(f.checkout, ".git", "index"), original = await readFile(path), marker = original.indexOf(Buffer.from("TREE"));
    assert.ok(marker > 12); const body = Buffer.from(original.subarray(0, -20)), rootHeader = body.indexOf(10, marker + 8);
    assert.ok(rootHeader > marker); body[rootHeader + 1] = body[rootHeader + 1]! ^ 0x01;
    await writeFile(path, Buffer.concat([body, createHash("sha1").update(body).digest()]));
    await assert.rejects(captureTask3StandaloneGit(f.repository, f.checkout, f.baseSha), /tree cache object/);
  } finally { await f.close(); }
});

for (const grammar of ["header", "extension", "count"] as const) test("snapshot index rejects high-bit " + grammar + " bytes with a valid checksum", async () => {
  const f = await fixture();
  try {
    await createTask3StandaloneGit(f.options);
    const path = join(f.checkout, ".git", "index"), original = await readFile(path), body = Buffer.from(original.subarray(0, -20));
    const marker = body.indexOf(Buffer.from("TREE")); assert.ok(marker > 12);
    const position = grammar === "header" ? 0 : grammar === "extension" ? marker : body.indexOf(0, marker + 8) + 1;
    assert.ok(position >= 0); body[position] = body[position]! | 0x80;
    await writeFile(path, Buffer.concat([body, createHash("sha1").update(body).digest()]));
    await assert.rejects(captureTask3StandaloneGit(f.repository, f.checkout, f.baseSha), /index/);
  } finally { await f.close(); }
});

test("Git stdin failure terminates a child that closes its input and stays alive", { timeout: 15_000 }, async t => {
  const f = await fixture(), originalSpawn = childProcess.spawn; let child: ReturnType<typeof childProcess.spawn> | undefined;
  let outer: ReturnType<typeof setTimeout> | undefined;
  try {
    t.mock.method(childProcess, "spawn", ((command: string, args: string[], options: Parameters<typeof originalSpawn>[2]) => {
      if (command !== "git" || !args.includes("pack-objects")) return originalSpawn(command, args, options!);
      const controlled = originalSpawn(process.execPath, ["-e", "require('node:fs').closeSync(0);process.stdout.write('READY\\n');setInterval(()=>{},1000)"], options!);
      child = controlled;
      const input = controlled.stdin!;
      input.end = (() => {
        controlled.stdout!.once("data", () => input.emit("error", Object.assign(new Error("synthetic closed Git stdin"), { code: "EPIPE" })));
        return input;
      }) as typeof input.end;
      return controlled;
    }) as typeof originalSpawn); syncBuiltinESMExports();
    await assert.rejects(Promise.race([createTask3StandaloneGit(f.options), new Promise<never>((_, reject) => {
      outer = setTimeout(() => reject(Error("Git input failure did not terminate the owned child")), 5000);
    })]), /Git input failed/);
    assert.ok(child); assert.ok(child.exitCode !== null || child.signalCode !== null);
  } finally {
    clearTimeout(outer); if (child && child.exitCode === null && child.signalCode === null) child.kill();
    t.mock.restoreAll(); syncBuiltinESMExports(); await f.close();
  }
});

test("self-contained metadata refuses external configuration before Git can consume it", async () => {
  const f = await fixture();
  try {
    await createTask3StandaloneGit(f.options); const pins = await captureTask3StandaloneGit(f.repository, f.checkout, f.baseSha);
    git(f.checkout, ["config", "include.path", "../outside.config"]);
    await assert.rejects(captureTask3StandaloneGit(f.repository, f.checkout, f.baseSha), /configuration/);
    assert.ok(pins.files.some(row => row.path === join(f.checkout, ".git", "config")));
    git(f.checkout, ["config", "--unset", "include.path"]);
    // Rewriting bytes cannot restore the original physical ownership proof.
    await assert.rejects(assertTask3StandaloneGitPinsUnchanged(f.repository, f.checkout, f.baseSha, pins), /configuration|ownership/);
  } finally { await f.close(); }
});

for (const kind of ["alternates", "hook", "foreign-object", "hardlink"] as const) test("self-contained metadata rejects " + kind, async () => {
  const f = await fixture();
  try {
    await createTask3StandaloneGit(f.options);
    if (kind === "alternates") await writeFile(join(f.checkout, ".git", "objects", "info", "alternates"), join(f.repository, ".git", "objects") + "\n");
    if (kind === "hook") await writeFile(join(f.checkout, ".git", "hooks", "post-checkout"), "synthetic hook, never run");
    if (kind === "foreign-object") await execFileSync("git", ["-C", f.checkout, "hash-object", "-w", "--stdin"],
      { env: env(), input: "foreign synthetic object", windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    if (kind === "hardlink") await link(join(f.checkout, ".git", "index"), join(f.root, "index-alias"));
    await assert.rejects(captureTask3StandaloneGit(f.repository, f.checkout, f.baseSha), /metadata|directory/);
  } finally { await f.close(); }
});

test("linked checkout remains the explicit legacy format", async () => {
  const f = await fixture();
  try {
    await createTask3GitWorktree(f.options); const pins = await captureTask3GitWorktree(f.repository, f.checkout, f.baseSha);
    assert.notEqual(pins.commonDirectory, join(f.checkout, ".git"));
    await assert.rejects(captureTask3StandaloneGit(f.repository, f.checkout, f.baseSha), /directory/);
    assert.deepEqual(await task3WorktreeChanges(f.checkout, f.entries), []);
  } finally { await f.close(); }
});
