import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import {
  captureCorrectionBefore,
  readCorrectionBefore,
  readCorrectionBeforeBlob,
  type CorrectionBeforeSnapshot,
} from "../src/server/orchestration/versionedTaskCorrectionSnapshot.ts";
import { canonicalTaskBindingHash } from "../src/server/orchestration/taskModelBinding.ts";
import { captureVersionedGitResult } from "../src/server/orchestration/versionedTaskReview.ts";
import type { VersionedTaskRevisionContext } from "../src/server/orchestration/versionedTaskRevision.ts";

const tempRoots: string[] = [];
const tempBase = "E:\\Negi-Teams\\.qa-temp\\model-correction-restore-20261011";

afterEach(async () => {
  while (tempRoots.length) await rm(tempRoots.pop()!, { recursive: true, force: true });
});

function git(cwd: string, args: string[]) {
  return execFileSync("git", ["--no-replace-objects", "--literal-pathspecs", "-c", "core.fsmonitor=false", ...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  }).trim();
}

function digest(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function fixture(options: { largeBinary?: boolean } = {}) {
  await mkdir(tempBase, { recursive: true });
  const workspace = await mkdtemp(join(tempBase, "snapshot-"));
  tempRoots.push(workspace);
  const checkout = join(workspace, "repo");
  const outputDir = join(workspace, "output");
  await mkdir(checkout, { recursive: true });
  await mkdir(outputDir, { recursive: true });
  git(checkout, ["init", "-q"]);
  git(checkout, ["config", "user.email", "snapshot@example.test"]);
  git(checkout, ["config", "user.name", "Snapshot Test"]);
  git(checkout, ["config", "core.autocrlf", "false"]);

  await writeFile(join(checkout, "binary.dat"), Buffer.from([0, 255, 1, 2, 3]));
  await writeFile(join(checkout, "crlf.txt"), Buffer.from("before-1\r\nbefore-2\r\n"));
  await writeFile(join(checkout, "deleted.txt"), Buffer.from("preserve this deletion\n"));
  await writeFile(join(checkout, "unchanged.txt"), Buffer.from("untouched\n"));
  const largeOriginal = options.largeBinary ? Buffer.alloc(2_100_123, 0x41) : null;
  if (largeOriginal) {
    largeOriginal[0] = 0;
    largeOriginal[largeOriginal.length - 1] = 255;
    await writeFile(join(checkout, "large.bin"), largeOriginal);
  }
  git(checkout, ["add", "-A"]);
  git(checkout, ["commit", "-qm", "initial"]);
  const baseSha = git(checkout, ["rev-parse", "HEAD"]);

  await writeFile(join(checkout, "binary.dat"), Buffer.from([0, 2, 255, 4, 5, 0]));
  await writeFile(join(checkout, "crlf.txt"), Buffer.from("after-1\r\nafter-2\r\n"));
  await rm(join(checkout, "deleted.txt"));
  await writeFile(join(checkout, "new.txt"), Buffer.from("new untracked text\n"));
  if (largeOriginal) {
    const largeCurrent = Buffer.from(largeOriginal);
    largeCurrent[1] = 0x42;
    largeCurrent[largeCurrent.length - 2] = 0x43;
    await writeFile(join(checkout, "large.bin"), largeCurrent);
  }

  const requestId = randomUUID();
  await mkdir(join(outputDir, "model-corrections", requestId), { recursive: true });
  const allowedPaths = ["binary.dat", "crlf.txt", "deleted.txt", "new.txt", "unchanged.txt", ...(largeOriginal ? ["large.bin"] : [])].sort();
  const result = await captureVersionedGitResult(checkout);
  const context = {
    config: {
      checkout,
      outputDir,
      runId: "snapshot-test-run",
      binding: { baseSha, hash: "b".repeat(64) },
    },
    configSha256: "c".repeat(64),
    contract: { scope: { allowedPaths } },
  } as unknown as VersionedTaskRevisionContext;
  return { workspace, checkout, outputDir, requestId, result, context, allowedPaths, largeOriginal };
}

function manifestPath(outputDir: string, requestId: string) {
  return join(outputDir, "model-corrections", requestId, "before-files", "manifest.json");
}

async function rewriteManifest(outputDir: string, requestId: string, value: CorrectionBeforeSnapshot) {
  const path = manifestPath(outputDir, requestId);
  const bytes = Buffer.from(JSON.stringify(value) + "\n");
  await writeFile(path, bytes);
  return `${path}#sha256=${digest(bytes)}`;
}

test("captures and replays exact raw bytes for binary, CRLF, unchanged, deletion, and untracked files", async () => {
  const f = await fixture();
  const reference = await captureCorrectionBefore(f.context, f.requestId, f.result);
  const value = await readCorrectionBefore(f.context, f.requestId, reference, canonicalTaskBindingHash(f.result));
  assert.deepEqual(value.files.map(file => file.path), f.allowedPaths);
  const blobs = new Map<string, Buffer>();
  for (const file of value.files) {
    if (!file.blobRef) {
      assert.equal(file.path, "deleted.txt");
      assert.equal(file.bytes, null);
      continue;
    }
    const at = file.blobRef.lastIndexOf("#sha256=");
    const bytes = await readFile(file.blobRef.slice(0, at));
    assert.equal(digest(bytes), file.blobRef.slice(at + 8));
    assert.equal(bytes.length, file.bytes);
    blobs.set(file.path, bytes);
  }
  assert.deepEqual(blobs.get("binary.dat"), Buffer.from([0, 2, 255, 4, 5, 0]));
  assert.deepEqual(blobs.get("crlf.txt"), Buffer.from("after-1\r\nafter-2\r\n"));
  assert.deepEqual(blobs.get("unchanged.txt"), Buffer.from("untouched\n"));
  assert.deepEqual(blobs.get("new.txt"), Buffer.from("new untracked text\n"));
  assert.equal(value.result.files.some(file => file.path === "deleted.txt" && file.sha256 === null), true);
});

test("reads detached linked-worktree identity with distinct Git and common directories", async () => {
  const f = await fixture(), checkout = join(f.workspace, "linked-repo");
  git(f.checkout, ["worktree", "add", "--quiet", "--detach", checkout, f.context.config.binding.baseSha]);
  await writeFile(join(checkout, "binary.dat"), Buffer.from([1, 0, 255, 2]));
  const context = { ...f.context, config: { ...f.context.config, checkout } };
  const result = await captureVersionedGitResult(checkout);
  const reference = await captureCorrectionBefore(context, f.requestId, result);
  const value = await readCorrectionBefore(context, f.requestId, reference, canonicalTaskBindingHash(result));
  assert.equal(value.target.ref, null);
  assert.equal(value.target.head, f.context.config.binding.baseSha);
  assert.notEqual(value.target.gitDirectory, value.target.commonDirectory);
  assert(value.gitPins.some(pin => pin.path === join(checkout, ".git")));
  const row = value.files.find(file => file.path === "binary.dat")!;
  assert.deepEqual(await readCorrectionBeforeBlob(context, f.requestId, row), Buffer.from([1, 0, 255, 2]));
});

test("default reads reject a tampered blob while manifest-only reads avoid blob IO", async () => {
  const f = await fixture();
  const reference = await captureCorrectionBefore(f.context, f.requestId, f.result);
  const value = await readCorrectionBefore(f.context, f.requestId, reference, canonicalTaskBindingHash(f.result));
  const blob = value.files.find(file => file.path === "binary.dat")!;
  const blobPath = blob.blobRef!.slice(0, blob.blobRef!.lastIndexOf("#sha256="));
  await writeFile(blobPath, Buffer.from("tampered"));
  await assert.rejects(
    readCorrectionBefore(f.context, f.requestId, reference, canonicalTaskBindingHash(f.result)),
    /Correction snapshot: snapshot artifact changed/,
  );
  await assert.doesNotReject(
    readCorrectionBefore(f.context, f.requestId, reference, canonicalTaskBindingHash(f.result), { verifyBlobs: false }),
  );
});

test("round trips and rejects tampering for a tracked blob larger than the generic 2 MB reader bound", async () => {
  const f = await fixture({ largeBinary: true });
  const reference = await captureCorrectionBefore(f.context, f.requestId, f.result);
  const value = await readCorrectionBefore(f.context, f.requestId, reference, canonicalTaskBindingHash(f.result));
  const row = value.files.find(file => file.path === "large.bin")!;
  assert.equal(row.bytes, 2_100_123);
  const bytes = await readCorrectionBeforeBlob(f.context, f.requestId, row);
  assert(bytes);
  assert.equal(bytes.length, 2_100_123);
  assert.equal(bytes[0], 0);
  assert.equal(bytes[1], 0x42);
  assert.equal(bytes.at(-1), 255);
  const blobPath = row.blobRef!.slice(0, row.blobRef!.lastIndexOf("#sha256="));
  await writeFile(blobPath, Buffer.from(f.largeOriginal!));
  const tampered = Buffer.from(f.largeOriginal!);
  tampered[1234] = 0x44;
  await writeFile(blobPath, tampered);
  await assert.rejects(readCorrectionBeforeBlob(f.context, f.requestId, row), /Correction snapshot: snapshot artifact changed/);
});

test("refuses a source mutation detected before snapshot publication", async () => {
  const f = await fixture();
  await writeFile(join(f.checkout, "binary.dat"), Buffer.from([9, 8, 7, 6]));
  await assert.rejects(
    captureCorrectionBefore(f.context, f.requestId, f.result),
    /修正対象の内容が変わっています/,
  );
});

test("rejects malformed schema, file path, Git pin path, and blob alias metadata", async () => {
  const cases: Array<[string, (value: CorrectionBeforeSnapshot, outputDir: string, requestId: string) => void]> = [
    ["schema", value => { (value as unknown as { schema: string }).schema = "negi-model-correction-before/2"; }],
    ["file path", value => { value.files[0].path = "../outside"; }],
    ["Git pin path", value => { value.gitPins[0].path += ".forged"; }],
    ["blob alias", (value, outputDir, requestId) => {
      const file = value.files.find(row => row.blobRef !== null)!;
      const at = file.blobRef!.lastIndexOf("#sha256=");
      const digestValue = file.blobRef!.slice(at + 8);
      const root = join(outputDir, "model-corrections", requestId, "before-files");
      file.blobRef = `${root}/blobs/../blobs/${digestValue}`;
    }],
  ];
  for (const [name, mutate] of cases) {
    const f = await fixture();
    const reference = await captureCorrectionBefore(f.context, f.requestId, f.result);
    const value = await readCorrectionBefore(f.context, f.requestId, reference, canonicalTaskBindingHash(f.result), { verifyBlobs: false });
    mutate(value, f.outputDir, f.requestId);
    const forged = await rewriteManifest(f.outputDir, f.requestId, value);
    await assert.rejects(
      readCorrectionBefore(f.context, f.requestId, forged, canonicalTaskBindingHash(f.result), { verifyBlobs: false }),
      /Correction snapshot:/,
      name,
    );
  }
});
