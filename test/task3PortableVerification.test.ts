import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verifyConfiguredCheckout } from "../src/server/orchestration/checkoutVerification.ts";
import { createTask3StandaloneGit, task3GitBaseTree, task3WorktreeDelta } from "../src/server/orchestration/task3WorktreeGit.ts";

const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

test("Task3 verifies the same edit and raw command output on both hosts", { timeout: 120_000 }, async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "negi-portable-"));
  const repository = join(root, "source"), checkout = join(root, "worker");
  const hooksRoot = join(root, "hooks"), outputDir = join(root, "results");
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.autocrlf=false", "-c", "core.hooksPath=" + hooksRoot,
    ...args], { cwd: repository, windowsHide: true, encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" } }).trim();
  try {
    for (const path of [repository, hooksRoot, outputDir]) await mkdir(path);
    git("init", "--quiet", "--template=" + hooksRoot, "--object-format=sha1");
    await writeFile(join(repository, "example.txt"), "before\n");
    git("add", "example.txt");
    git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
    const baseSha = git("rev-parse", "HEAD"), entries = await task3GitBaseTree(repository, baseSha);
    await createTask3StandaloneGit({ repository, checkout, hooksRoot, baseSha, entries });
    await writeFile(join(checkout, "example.txt"), "after\n");
    const delta = () => task3WorktreeDelta(checkout, entries, "self-contained-shallow");
    const edit = await delta();
    assert.deepEqual(edit.map(row => [row.path, row.after?.sha256]), [["example.txt", sha("after\n")]]);
    const run = async (code: string, name: string) => {
      const result = await verifyConfiguredCheckout({ runId: "portable-check", checkout, outputDir, baseSha,
        allowedPaths: ["example.txt"], requiredVerification: ["content"],
        commands: [{ requirement: "content", program: process.execPath, args: ["-e", code], timeoutMs: 20_000 }] },
        undefined, name);
      const receipt = JSON.parse(await readFile(join(outputDir, name), "utf8"));
      assert.equal(receipt.humanAcceptance, null);
      assert.deepEqual(receipt.changedPaths, ["example.txt"]);
      assert.equal(receipt.baseMatches, true);
      assert.equal(receipt.checks[1].passed, true);
      return { outcome: result.outcome, check: receipt.checks[0] };
    };
    const ok = await run(`if (process.arch !== "${process.arch}" || process.platform !== "${process.platform}") process.exit(2);
      if (require("fs").readFileSync("example.txt","utf8") !== "after\\n") process.exit(1);
      process.stdout.write(Buffer.from([0xff,0,0x80])); process.stderr.write(Buffer.from([0xfe,0x0a]));`, "verification.json");
    assert.equal(ok.outcome, "passed");
    assert.equal(ok.check.outputSha256, sha(Buffer.from([255, 0, 128])));
    assert.equal(ok.check.stderrSha256, sha(Buffer.from([254, 10])));
    const large = await run("process.stdout.write(Buffer.alloc(600000));process.stderr.write(Buffer.alloc(400001))",
      "verification-r1.json");
    assert.equal(large.outcome, "failed");
    assert.equal(large.check.passed, false);
    assert.deepEqual(await delta(), edit);
    assert.equal(git("status", "--porcelain"), "");
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
