import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { TASK_APPLICATION_NATIVE_LOCK_LEAF, withTaskApplicationNative, withTaskApplicationNativeEvidence, withTaskApplicationNativeCheckpoint,
  type TaskApplicationNativeInput } from "../src/server/orchestration/taskApplicationNative.ts";
import { withTaskApplicationInspection } from "../src/server/orchestration/taskApplicationInspectionNative.ts";
import type { TaskApplicationManifest } from "../src/shared/taskApplication.ts";
import { applicationNativeCompletionExpectation, validateApplicationNativeCompletion } from "../src/server/orchestration/taskApplicationCompletionEvidence.ts";
import { validateNativeReadyCheckpoint, validateNativeIntentBinding, assertCompletionReadyLink } from "../src/server/orchestration/taskApplicationCheckpoint.ts";
import { saveNativeReadyCheckpoint, readNativeReadyCheckpoint } from "../src/server/orchestration/taskApplicationCheckpoint.ts";
import {HumanReviewProofStore} from "../src/server/orchestration/humanReviewProof.ts";
import {reserveApplication,applicationPhaseId,observeApplication} from "../src/server/orchestration/taskApplicationStore.ts";

const qaRoot = "E:\\Negi-Teams\\.qa-temp";
const b64 = (value: Buffer | string) => Buffer.from(value).toString("base64");
const gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };

test("native signed checkpoint gates mutation and binds exact ready prefix once", {skip:process.platform!=="win32"}, async () => {
  const f=await setupFixture(); let finished=false;
  try {
    const input=await f.input([{path:"src/modify.txt",before:Buffer.from("before\n"),after:Buffer.from("after\n")}]);
    await withTaskApplicationNativeCheckpoint(input,async control=>{
      const cp=validateNativeReadyCheckpoint(control.checkpoint,input,control.originalObjectStateRef),ready=JSON.parse(cp.readyFrame);
      assert.notEqual(ready.helper.pid,process.pid); assert.match(ready.helper.startToken,/^[1-9][0-9]+$/);
      assert.equal(ready.lease.pid,process.pid);
      const journal=await readFile(join(input.stateRoot,"application.journal.jsonl"));
      assert.equal(ready.lease.pins.find((p:any)=>p.kind==="journal").sha256,createHash("sha256").update(journal).digest("hex"));
      await assert.rejects(control.apply(),/Signed intent must be bound/);
      assert.equal(await readFile(f.file("src/modify.txt"),"utf8"),"before\n");
      const readyRef="task-application:"+randomUUID()+"#sha256="+"a".repeat(64),intentRef="task-application:"+randomUUID()+"#sha256="+"b".repeat(64);
      await control.bindIntent(readyRef,intentRef);
      await assert.rejects(control.bindIntent(readyRef,intentRef),/cannot be retried/);
      const applied=await control.apply(); assert.equal(applied.outcome,"applied");
      const terminal=await readFile(join(input.stateRoot,"application.journal.jsonl"));
      validateNativeIntentBinding(terminal,cp,readyRef,intentRef);
      assert.throws(()=>validateNativeIntentBinding(terminal,cp,readyRef,intentRef.replace(/b/g,"c")),/binding differs/);
      await control.finish(async completion=>{
        validateApplicationNativeCompletion(completion,applicationNativeCompletionExpectation(input,applied,undefined,cp.sources,cp.nativeSchema));
        assertCompletionReadyLink(cp,completion);
      });
    }); finished=true;
  } finally {if(finished)await f.cleanup();}
});

test("native signed checkpoint ready-only crash rejects raw helper mutation and retains held authority",{skip:process.platform!=="win32"},async()=>{
  const f=await setupFixture(),proofs=await HumanReviewProofStore.open(join(f.root,"proofs")),runId="task-ready-only";
  const input=await f.input([{path:"src/modify.txt",before:Buffer.from("before\n"),after:Buffer.from("after\n")}]);
  input.stateRoot=(await reserveApplication(proofs,runId,input.operationId)).root;
  const scope={kind:"application" as const,root:input.stateRoot,runId,operationId:input.operationId,configSha256:"a".repeat(64),bindingHash:"b".repeat(64)};
  const original=childProcess.spawn;let helper:any=null;
  childProcess.spawn=((...args:any[])=>{const child=(original as any)(...args);helper??=child;return child;}) as typeof childProcess.spawn;syncBuiltinESMExports();
  try {
    await assert.rejects(withTaskApplicationNativeCheckpoint(input,async control=>{
      const signed=await saveNativeReadyCheckpoint(proofs,scope,control.checkpoint,applicationPhaseId(input.operationId,"native-ready"),input,control.originalObjectStateRef);
      assert.equal(await proofs.readTaskApplicationReceiptById(applicationPhaseId(input.operationId,"intent")),null);
      const exit=new Promise<number|null>(resolveExit=>helper.once("close",resolveExit));
      // Bypass the TS gate to exercise the fixed Python protocol independently.
      helper.stdin.write(JSON.stringify({schema:control.checkpoint.nativeSchema,action:"apply"})+"\n");
      assert.equal(await exit,1);
      assert.equal(await readFile(f.file("src/modify.txt"),"utf8"),"before\n");
      await readNativeReadyCheckpoint(proofs,scope,signed.evidenceRef,applicationPhaseId(input.operationId,"native-ready"),input,control.originalObjectStateRef);
      assert.equal((await observeApplication(proofs,runId,input.operationId)).status,"held");
      assert.ok(await lstat(join(input.stateRoot,"application.guard.json")));
      throw Error("fixture ready-only helper exited held");
    }),/fixture ready-only helper exited held/);
    console.log(JSON.stringify({retainedReadyOnlyFixture:f.root,helperExit:1,targetMutations:0}));
  } finally {childProcess.spawn=original;syncBuiltinESMExports();}
});

interface Fixture {
  root: string;
  repository: string;
  stateRoot: string;
  gitDirectory: string;
  commonDirectory: string;
  file: (path: string) => string;
  input: (files: Array<{ path: string; before: Buffer | null; after: Buffer | null }>, state?: string) => Promise<TaskApplicationNativeInput>;
  cleanup(): Promise<void>;
}

async function setupFixture(): Promise<Fixture> {
  await mkdir(qaRoot, { recursive: true });
  const root = await mkdtemp(join(qaRoot, "task-application-native-"));
  const repository = join(root, "repo"), stateRoot = join(root, "state");
  await mkdir(repository, { recursive: true });
  await mkdir(stateRoot, { recursive: true });
  const git = (args: string[]) => execFileSync("git", args, { cwd: repository, env: gitEnv, windowsHide: true, encoding: "utf8" }).trim();
  git(["init", "--quiet"]); git(["config", "user.email", "native@example.invalid"]); git(["config", "user.name", "Native Fixture"]);
  await mkdir(join(repository, "src"), { recursive: true });
  await writeFile(join(repository, "src", "modify.txt"), "before\n");
  await writeFile(join(repository, "src", "delete.txt"), Buffer.from([0, 1, 2, 255]));
  git(["add", "."]); git(["commit", "--quiet", "-m", "fixture"]);
  const gitDirectory = resolve(git(["rev-parse", "--path-format=absolute", "--git-dir"]));
  const commonDirectory = resolve(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  const file = (path: string) => join(repository, ...path.split("/"));
  const input = async (files: Array<{ path: string; before: Buffer | null; after: Buffer | null }>, state = stateRoot): Promise<TaskApplicationNativeInput> => {
    const candidates = [
      gitDirectory,
      commonDirectory,
      join(repository, ".git"),
      join(gitDirectory, "HEAD"),
      join(gitDirectory, "index"),
      join(commonDirectory, "config"),
      join(commonDirectory, "packed-refs"),
      join(commonDirectory, "info", "attributes"),
      join(commonDirectory, git(["symbolic-ref", "--quiet", "HEAD"])),
    ];
    const seen = new Set<string>();
    const gitPins: Array<{ path: string; bytes: string | null }> = [];
    for (const path of candidates) {
      const key = resolve(path).toLowerCase(); if (seen.has(key)) continue; seen.add(key);
      try {
        const info = await lstat(path, { bigint: true });
        gitPins.push({ path: resolve(path), bytes: info.isDirectory() ? null : b64(await readFile(path)) });
      } catch (error) {
        assert.equal((error as NodeJS.ErrnoException).code, "ENOENT");
        gitPins.push({ path: resolve(path), bytes: null });
      }
    }
    return {
      operationId: randomUUID(), repository: resolve(repository), gitDirectory: resolve(gitDirectory), commonDirectory: resolve(commonDirectory), stateRoot: resolve(state),
      gitPins, files: files.map(value => ({ path: value.path, before: value.before === null ? null : b64(value.before), after: value.after === null ? null : b64(value.after) })),
    };
  };
  return { root, repository, stateRoot, gitDirectory, commonDirectory, file, input, cleanup: () => rm(root, { recursive: true, force: true }) };
}

async function withFixture(run: (fixture: Fixture) => Promise<void>, options: { preserve?: boolean } = {}) {
  if (process.platform !== "win32") return;
  const fixture = await setupFixture();
  let completed = false;
  try { await run(fixture); completed = true; }
  finally {
    assert.equal(resolve(fixture.root).toLowerCase().startsWith(resolve(qaRoot).toLowerCase()), true);
    if (completed && !options.preserve) await fixture.cleanup();
    else console.log("Preserved failed native fixture:", fixture.root);
  }
}

function readGit(repository: string, args: string[]) {
  return execFileSync("git", ["--no-replace-objects", ...args], { cwd: repository, env: gitEnv, windowsHide: true, encoding: "utf8" }).trim();
}

function powershell(command: string) {
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, encoding: "utf8" }).trim();
}

function quotedPowerShellPath(path: string) {
  return `'${path.replace(/'/g, "''")}'`;
}

function acl(path: string) {
  return execFileSync("icacls", [path], { windowsHide: true, encoding: "utf8" }).replace(/\r\n/g, "\n").trim();
}

const WIN_GENERIC_WRITE = 0x40000000;
const WIN_DELETE = 0x00010000;
const WIN_SHARE_READ = 0x00000001;
const WIN_FILE_FLAG_BACKUP_SEMANTICS = 0x02000000;
const nativeOpenCode = [
  "import ctypes,sys",
  "from ctypes import wintypes",
  "k=ctypes.WinDLL('kernel32',use_last_error=True)",
  "k.CreateFileW.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,wintypes.LPVOID,wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE]",
  "k.CreateFileW.restype=wintypes.HANDLE",
  "k.CloseHandle.argtypes=[wintypes.HANDLE];k.CloseHandle.restype=wintypes.BOOL",
  "h=k.CreateFileW(sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),None,3,int(sys.argv[4]),None)",
  "bad=wintypes.HANDLE(-1).value",
  "if h==bad: raise SystemExit(ctypes.get_last_error())",
  "k.CloseHandle(h)",
].join("\n");

function nativeOpenStatus(path: string, access: number, flags = 0): number {
  try {
    execFileSync("python", ["-c", nativeOpenCode, path, String(access), String(WIN_SHARE_READ), String(flags)], {
      windowsHide: true,
      encoding: "utf8",
    });
    return 0;
  } catch (error) {
    return Number((error as NodeJS.ErrnoException & { status?: number }).status ?? -1);
  }
}

function assertForeignOpenBlocked(path: string, directory = false) {
  const flags = directory ? WIN_FILE_FLAG_BACKUP_SEMANTICS : 0;
  assert.equal(nativeOpenStatus(path, WIN_GENERIC_WRITE, flags), 32, `foreign write open unexpectedly succeeded: ${path}`);
  assert.equal(nativeOpenStatus(path, WIN_DELETE, flags), 32, `foreign delete open unexpectedly succeeded: ${path}`);
}

async function readObjectState(reference: string) {
  return JSON.parse((await readFile(reference.slice(0, reference.lastIndexOf("#sha256=")), "utf8"))) as {
    schema: string; operationId: string; phase: string; repository: string;
    files: Array<{ path: string; location: string | null; backupName: string | null; object: any }>;
  };
}

async function appliedInspectionFixture(fixture: Fixture) {
  const input = await fixture.input([
    { path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("inspected\n") },
    { path: "src/delete.txt", before: Buffer.from([0, 1, 2, 255]), after: null },
    { path: "nested/new.txt", before: null, after: Buffer.from("added\n") },
  ]);
  let state: any;
  await withTaskApplicationNativeEvidence(input, async control => {
    const result = await control.apply(); assert.equal(result.outcome, "applied");
    state = await readObjectState(result.objectStateRef!); await control.finish();
  });
  const content = (encoded: string | null) => encoded === null ? null : { bytes: Buffer.from(encoded, "base64").length,
    sha256: createHash("sha256").update(Buffer.from(encoded, "base64")).digest("hex"), mode: "100644" };
  const manifest: TaskApplicationManifest = { schema: "negi-task-application-capture/1", runId: "fixture-inspection", configSha256: "a".repeat(64),
    bindingHash: "b".repeat(64), resultRevision: 0, resultRef: "fixture", reviewId: "fixture", artifactSha256: "c".repeat(64), acceptanceRef: "fixture",
    pathIdentitySha256: "d".repeat(64), target: { repository: input.repository, gitDirectory: input.gitDirectory, commonDirectory: input.commonDirectory,
      head: readGit(input.repository, ["rev-parse", "HEAD"]), ref: readGit(input.repository, ["symbolic-ref", "HEAD"]), originalRefKnown: false,
      identitySha256: "e".repeat(64), gitStateSha256: "f".repeat(64) },
    files: input.files.map(file => ({ path: file.path, operation: file.before === null ? "add" : file.after === null ? "delete" : "modify",
      before: file.before === null ? null : { ...content(file.before)!, blob: "1".repeat(40) }, after: content(file.after) })) };
  return { manifest, stateRoot: input.stateRoot, state, gitPins: input.gitPins.filter(pin => pin.bytes !== null) };
}

test("fresh read-only inspection pins applied targets and original backups without creating evidence", async () => withFixture(async fixture => {
  const input = await appliedInspectionFixture(fixture);
  const beforeEntries = (await readdir(input.stateRoot)).sort();
  const backup = join(input.stateRoot, input.state.files[1].backupName);
  const capture = await withTaskApplicationInspection(input, async current => {
    assert.deepEqual(current.state, input.state);
    assertForeignOpenBlocked(fixture.file("src/modify.txt"));
    assertForeignOpenBlocked(backup);
    readGit(fixture.repository, ["status", "--porcelain=v1"]);
    return current;
  });
  assert.match(capture.captureSha256, /^[a-f0-9]{64}$/);
  assert.ok(capture.parents.some(parent => parent.path === fixture.repository));
  assert.deepEqual((await readdir(input.stateRoot)).sort(), beforeEntries);
  assert.equal(await readFile(fixture.file("src/modify.txt"), "utf8"), "inspected\n");
  assert.deepEqual(await readFile(backup), Buffer.from([0, 1, 2, 255]));
  await assert.rejects(lstat(join(input.stateRoot, "application.guard.json")), /ENOENT/);
  await assert.rejects(lstat(join(fixture.commonDirectory, TASK_APPLICATION_NATIVE_LOCK_LEAF)), /ENOENT/);
}));

test("fresh read-only inspection rejects backup ADS drift and metadata drift before finish", async () => withFixture(async fixture => {
  const input = await appliedInspectionFixture(fixture);
  await assert.rejects(withTaskApplicationInspection(input, async () => {
    powershell(`(Get-Item -Force -LiteralPath ${quotedPowerShellPath(fixture.file("src/modify.txt"))}).Attributes = [IO.FileAttributes]::ReadOnly`);
  }), /inspection|exit|closed/i);
  powershell(`(Get-Item -Force -LiteralPath ${quotedPowerShellPath(fixture.file("src/modify.txt"))}).Attributes = [IO.FileAttributes]::Archive`);
  const backup = join(input.stateRoot, input.state.files[1].backupName);
  powershell(`Set-Content -LiteralPath ${quotedPowerShellPath(backup)} -Stream foreign-inspection -Value preserve-foreign -NoNewline`);
  let entered = false;
  await assert.rejects(withTaskApplicationInspection(input, async () => { entered = true; }), /inspection|exit|closed/i);
  assert.equal(entered, false);
  assert.equal(powershell(`Get-Content -LiteralPath ${quotedPowerShellPath(backup)} -Stream foreign-inspection -Raw`), "preserve-foreign");
  assert.equal(await readFile(fixture.file("src/modify.txt"), "utf8"), "inspected\n");
}));

test("native writer applies modify/add/delete and rolls back exact bytes", async () => withFixture(async fixture => {
  const input = await fixture.input([
    { path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("after\n") },
    { path: "src/delete.txt", before: Buffer.from([0, 1, 2, 255]), after: null },
    { path: "nested/deep/add.bin", before: null, after: Buffer.from([9, 8, 7, 0]) },
  ]);
  const result = await withTaskApplicationNative(input, async control => {
    const applied = await control.apply();
    assert.equal(applied.outcome, "applied");
    assert.equal((await lstat(join(fixture.commonDirectory, TASK_APPLICATION_NATIVE_LOCK_LEAF))).isFile(), true);
    assert.equal((await lstat(join(input.stateRoot, "application.guard.json"))).isFile(), true);
    assert.equal((await readFile(fixture.file("src/modify.txt"))).toString(), "after\n");
    assert.deepEqual(await readFile(fixture.file("nested/deep/add.bin")), Buffer.from([9, 8, 7, 0]));
    await assert.rejects(readFile(fixture.file("src/delete.txt")), /ENOENT|not found/i);
    assert.equal(readGit(fixture.repository, ["rev-parse", "--show-toplevel"]).replace(/\//g, "\\").toLowerCase(), resolve(fixture.repository).toLowerCase());
    readGit(fixture.repository, ["status", "--porcelain=v1"]);
    readGit(fixture.repository, ["diff", "--check"]);
    assert.equal((await readFile(fixture.file("src/modify.txt"))).toString(), "after\n");
    const rolledBack = await control.rollback();
    assert.equal(rolledBack.outcome, "rolled_back");
    assert.equal(rolledBack.journalRef.split("#sha256=")[0].toLowerCase(), applied.journalRef.split("#sha256=")[0].toLowerCase());
    assert.equal(readGit(fixture.repository, ["rev-parse", "--show-toplevel"]).replace(/\//g, "\\").toLowerCase(), resolve(fixture.repository).toLowerCase());
    readGit(fixture.repository, ["status", "--porcelain=v1"]);
    readGit(fixture.repository, ["diff", "--check"]);
    assert.equal((await readFile(fixture.file("src/modify.txt"))).toString(), "before\n");
    await control.finish();
    return rolledBack;
  });
  await assert.rejects(lstat(join(fixture.commonDirectory, TASK_APPLICATION_NATIVE_LOCK_LEAF)), /ENOENT|not found/i);
  await assert.rejects(lstat(join(input.stateRoot, "application.guard.json")), /ENOENT|not found/i);
  assert.equal(result.outcome, "rolled_back");
  assert.equal((await readFile(fixture.file("src/modify.txt"))).toString(), "before\n");
  assert.deepEqual(await readFile(fixture.file("src/delete.txt")), Buffer.from([0, 1, 2, 255]));
  await assert.rejects(readFile(fixture.file("nested/deep/add.bin")), /ENOENT|not found/i);
  await assert.rejects(lstat(fixture.file("nested")), /ENOENT|not found/i);
}));

test("native evidence captures mixed object state and preserves ADS metadata through rollback", async () => withFixture(async fixture => {
  const deletePath = fixture.file("src/delete.txt");
  powershell(`Set-Content -LiteralPath ${quotedPowerShellPath(deletePath)} -Stream application-native-evidence -Value preserved-ads -NoNewline`);
  powershell(`(Get-Item -Force -LiteralPath ${quotedPowerShellPath(deletePath)}).Attributes = [IO.FileAttributes]::Hidden -bor [IO.FileAttributes]::Archive`);
  const before = await lstat(deletePath, { bigint: true });
  const beforeAcl = acl(deletePath);
  const input = await fixture.input([
    { path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("after\n") },
    { path: "src/delete.txt", before: Buffer.from([0, 1, 2, 255]), after: null },
    { path: "evidence/new.bin", before: null, after: Buffer.from([7, 6, 5, 4]) },
  ], join(fixture.root, "state-evidence-mixed"));
  await mkdir(input.stateRoot, { recursive: true });
  let beforeRef = "";
  await withTaskApplicationNativeEvidence(input, async control => {
    beforeRef = control.originalObjectStateRef;
    const beforeState = await readObjectState(beforeRef);
    assert.equal(beforeState.schema, "negi-task-application-object-state/1");
    assert.equal(beforeState.phase, "before");
    assert.equal(beforeState.files[0].location, "target");
    assert.equal(beforeState.files[1].object.streams.some(stream => stream.name.includes("application-native-evidence")), true);
    assert.equal(beforeState.files[2].location, null);
    const applied = await control.apply();
    assert.equal(applied.outcome, "applied");
    assert.ok(applied.objectStateRef);
    const appliedState = await readObjectState(applied.objectStateRef!);
    assert.equal(appliedState.phase, "applied");
    assert.equal(appliedState.files[1].location, "backup");
    assert.equal(appliedState.files[2].location, "target");
    assert.ok(appliedState.files[1].backupName);
    const rolledBack = await control.rollback();
    assert.equal(rolledBack.outcome, "rolled_back");
    assert.ok(rolledBack.objectStateRef);
    const rolledBackState = await readObjectState(rolledBack.objectStateRef!);
    assert.equal(rolledBackState.phase, "rolled_back");
    assert.equal(rolledBackState.files[1].location, "target");
    assert.equal(rolledBackState.files[2].location, null);
    await control.finish();
  });
  assert.ok(beforeRef.endsWith("object-before.json#sha256=" + beforeRef.split("#sha256=")[1]));
  const after = await lstat(deletePath, { bigint: true });
  assert.equal(after.dev, before.dev);
  assert.equal(after.ino, before.ino);
  assert.equal(after.mtimeNs, before.mtimeNs);
  assert.equal(after.birthtimeNs, before.birthtimeNs);
  assert.equal(acl(deletePath), beforeAcl);
  assert.equal(powershell(`Get-Content -LiteralPath ${quotedPowerShellPath(deletePath)} -Stream application-native-evidence -Raw`), "preserved-ads");
  await assert.rejects(readFile(fixture.file("evidence/new.bin")), /ENOENT|not found/i);
}));

test("native evidence finish holds on metadata drift before release", async () => withFixture(async fixture => {
  const targetPath = fixture.file("src/modify.txt");
  const input = await fixture.input([{ path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("evidence\n") }], join(fixture.root, "state-evidence-drift"));
  await mkdir(input.stateRoot, { recursive: true });
  await assert.rejects(withTaskApplicationNativeEvidence(input, async control => {
    const applied = await control.apply();
    assert.equal(applied.outcome, "applied");
    powershell(`(Get-Item -Force -LiteralPath ${quotedPowerShellPath(targetPath)}).Attributes = [IO.FileAttributes]::ReadOnly`);
    await assert.rejects(control.finish(), /finish|held|native/i);
  }), /finish|held|native/i);
  assert.equal((await lstat(join(input.stateRoot, "application.guard.json"))).isFile(), true);
  assert.equal((await lstat(join(fixture.commonDirectory, TASK_APPLICATION_NATIVE_LOCK_LEAF))).isFile(), true);
}, { preserve: true }));

test("native evidence rejects Archive-free targets before mutation", async () => withFixture(async fixture => {
  const targetPath = fixture.file("src/delete.txt");
  powershell(`(Get-Item -Force -LiteralPath ${quotedPowerShellPath(targetPath)}).Attributes = [IO.FileAttributes]::Hidden`);
  const input = await fixture.input([
    { path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("after\n") },
    { path: "src/delete.txt", before: Buffer.from([0, 1, 2, 255]), after: null },
  ], join(fixture.root, "state-archive-preflight"));
  await mkdir(input.stateRoot, { recursive: true });
  let called = false;
  await assert.rejects(withTaskApplicationNativeEvidence(input, async () => { called = true; }), /ARCHIVE|acquisition|native|held/i);
  assert.equal(called, false);
  assert.equal(powershell(`([int](Get-Item -Force -LiteralPath ${quotedPowerShellPath(targetPath)}).Attributes -band 32) -ne 0`), "False");
  assert.deepEqual(await readFile(targetPath), Buffer.from([0, 1, 2, 255]));
  assert.equal(await readFile(fixture.file("src/modify.txt"), "utf8"), "before\n");
  assert.deepEqual(await readdir(input.stateRoot), []);
  await assert.rejects(lstat(join(fixture.commonDirectory, TASK_APPLICATION_NATIVE_LOCK_LEAF)), /ENOENT|not found/i);
}));

test("native completion callback runs once after actual finish and callback failure cannot replay the child", async () => withFixture(async fixture => {
  const input = await fixture.input([{ path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("after\n") }]);
  let called = 0;
  await assert.rejects(withTaskApplicationNativeEvidence(input, async control => {
    const applied = await control.apply();
    await control.finish(async completion => {
      called++;
      validateApplicationNativeCompletion(completion, applicationNativeCompletionExpectation(input, applied));
      assert.equal(completion.parent.pid, process.pid);
      assert.equal(completion.exitCode, 0); assert.ok(completion.stdoutBytes > 0);
      assert.throws(() => control.assertHeld(), /no longer held/);
      await assert.rejects(control.finish(), /no longer held/);
      await assert.rejects(lstat(join(input.stateRoot, "application.guard.json")), /ENOENT/);
      await assert.rejects(lstat(join(input.commonDirectory, TASK_APPLICATION_NATIVE_LOCK_LEAF)), /ENOENT/);
      throw Error("fixture completion publication lost");
    });
  }), /publication lost/);
  assert.equal(called, 1);
  assert.equal(await readFile(fixture.file("src/modify.txt"), "utf8"), "after\n");
}));

test("native completion rejects stdout failure after the finished frame even when the helper exits zero", async () => withFixture(async fixture => {
  const input = await fixture.input([{ path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("after\n") }]);
  const originalSpawn = childProcess.spawn; let called = 0, injected = false;
  childProcess.spawn = ((...args: Parameters<typeof childProcess.spawn>) => {
    const child = originalSpawn(...args);
    let output = "";
    child.stdout?.on("data", chunk => {
      output += String(chunk);
      if (!injected && /"phase"\s*:\s*"finished"/.test(output)) {
        injected = true;
        // Deliver the complete frame normally, then inject a fatal channel
        // observation before the bridge can durably publish completion.
        queueMicrotask(() => child.stdout!.emit("error", Error("fixture stdout failure after finish")));
      }
    });
    return child;
  }) as typeof childProcess.spawn;
  syncBuiltinESMExports();
  try {
    await assert.rejects(withTaskApplicationNativeEvidence(input, async control => {
      await control.apply();
      await control.finish(async () => { called++; });
    }), /fixture stdout failure/);
    assert.equal(injected, true); assert.equal(called, 0);
    assert.equal(await readFile(fixture.file("src/modify.txt"), "utf8"), "after\n");
  } finally { childProcess.spawn = originalSpawn; syncBuiltinESMExports(); }
}, { preserve: true }));

test("native delete rollback preserves the original object metadata", async () => withFixture(async fixture => {
  const targetPath = fixture.file("src/delete.txt");
  const principal = execFileSync("whoami", [], { windowsHide: true, encoding: "utf8" }).trim();
  powershell(`Set-Content -LiteralPath ${quotedPowerShellPath(targetPath)} -Stream application-native-test -Value preserved-ads -NoNewline`);
  powershell(`(Get-Item -Force -LiteralPath ${quotedPowerShellPath(targetPath)}).Attributes = [IO.FileAttributes]::Hidden -bor [IO.FileAttributes]::Archive`);
  execFileSync("icacls", [targetPath, "/inheritance:r", "/grant:r", `${principal}:F`], { windowsHide: true, encoding: "utf8" });
  const beforeIdentity = await lstat(targetPath, { bigint: true });
  const beforeModified = beforeIdentity.mtimeNs;
  const beforeCreated = beforeIdentity.birthtimeNs;
  const beforeAcl = acl(targetPath);
  const beforeAttributes = powershell(`(Get-Item -Force -LiteralPath ${quotedPowerShellPath(targetPath)}).Attributes.ToString()`);
  const beforeAds = powershell(`Get-Content -LiteralPath ${quotedPowerShellPath(targetPath)} -Stream application-native-test -Raw`);
  const input = await fixture.input([{ path: "src/delete.txt", before: Buffer.from([0, 1, 2, 255]), after: null }], join(fixture.root, "state-delete-metadata"));
  await mkdir(input.stateRoot, { recursive: true });
  await withTaskApplicationNative(input, async control => {
    const applied = await control.apply();
    assert.equal(applied.outcome, "applied");
    await assert.rejects(lstat(targetPath), /ENOENT|not found/i);
    const rolledBack = await control.rollback();
    assert.equal(rolledBack.outcome, "rolled_back");
    await control.finish();
  });
  const afterIdentity = await lstat(targetPath, { bigint: true });
  assert.equal(afterIdentity.dev, beforeIdentity.dev);
  assert.equal(afterIdentity.ino, beforeIdentity.ino);
  assert.equal(afterIdentity.mtimeNs, beforeModified);
  assert.equal(afterIdentity.birthtimeNs, beforeCreated);
  assert.equal(acl(targetPath), beforeAcl);
  assert.equal(powershell(`(Get-Item -Force -LiteralPath ${quotedPowerShellPath(targetPath)}).Attributes.ToString()`), beforeAttributes);
  assert.equal(powershell(`Get-Content -LiteralPath ${quotedPowerShellPath(targetPath)} -Stream application-native-test -Raw`), beforeAds);
}));

test("native applied delete retains the exact backup after finish", async () => withFixture(async fixture => {
  const targetPath = fixture.file("src/delete.txt");
  const beforeIdentity = await lstat(targetPath, { bigint: true });
  const input = await fixture.input([{ path: "src/delete.txt", before: Buffer.from([0, 1, 2, 255]), after: null }], join(fixture.root, "state-delete-finish"));
  await mkdir(input.stateRoot, { recursive: true });
  await withTaskApplicationNative(input, async control => {
    const applied = await control.apply();
    assert.equal(applied.outcome, "applied");
    assert.ok((await readdir(input.stateRoot)).some(name => name.startsWith("application-backup-")));
    await control.finish();
  });
  await assert.rejects(lstat(targetPath), /ENOENT|not found/i);
  const backups = (await readdir(input.stateRoot)).filter(name => name.startsWith("application-backup-"));
  assert.equal(backups.length, 1);
  const backupPath = join(input.stateRoot, backups[0]);
  const afterIdentity = await lstat(backupPath, { bigint: true });
  assert.equal(afterIdentity.dev, beforeIdentity.dev);
  assert.equal(afterIdentity.ino, beforeIdentity.ino);
  assert.deepEqual(await readFile(backupPath), Buffer.from([0, 1, 2, 255]));
  assert.ok((await readdir(input.stateRoot)).includes("application.journal.jsonl"));
  await assert.rejects(lstat(join(input.stateRoot, "application.guard.json")), /ENOENT|not found/i);
}));

test("native control permits rollback only after an applied outcome", async () => withFixture(async fixture => {
  const input = await fixture.input([
    { path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("applied\n") },
  ], join(fixture.root, "state-applied-rollback"));
  await mkdir(input.stateRoot, { recursive: true });
  await withTaskApplicationNative(input, async control => {
    await assert.rejects(control.rollback(), /applied outcome/i);
    const applied = await control.apply();
    assert.equal(applied.outcome, "applied");
    const rolledBack = await control.rollback();
    assert.equal(rolledBack.outcome, "rolled_back");
    await control.finish();
  });
  assert.equal((await readFile(fixture.file("src/modify.txt"))).toString(), "before\n");
}));

test("native writer preserves a CREATE_NEW collider and rejects an existing Git lock", async () => withFixture(async fixture => {
  await writeFile(fixture.file("nested.txt"), "foreign\n");
  const collision = await fixture.input([{ path: "nested.txt", before: null, after: Buffer.from("writer\n") }], join(fixture.root, "state-collision"));
  await mkdir(collision.stateRoot, { recursive: true });
  await assert.rejects(withTaskApplicationNative(collision, async control => { await control.apply(); await control.finish(); }), /held|collider|acquisition|native/i);
  assert.equal((await readFile(fixture.file("nested.txt"))).toString(), "foreign\n");

  await writeFile(join(fixture.gitDirectory, "index.lock"), "foreign lock\n");
  const locked = await fixture.input([{ path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("blocked\n") }], join(fixture.root, "state-git-lock"));
  await mkdir(locked.stateRoot, { recursive: true });
  await assert.rejects(withTaskApplicationNative(locked, async control => { await control.apply(); await control.finish(); }), /held|lock|acquisition|native/i);
  assert.equal((await readFile(fixture.file("src/modify.txt"))).toString(), "before\n");

  await rm(join(fixture.gitDirectory, "index.lock"));
  const currentRef = execFileSync("git", ["symbolic-ref", "--quiet", "HEAD"], { cwd: fixture.repository, env: gitEnv, encoding: "utf8" }).trim();
  const nestedLock = join(fixture.commonDirectory, currentRef + ".lock");
  await mkdir(join(fixture.commonDirectory, currentRef.split("/").slice(0, -1).join("/")), { recursive: true });
  await writeFile(nestedLock, "foreign ref lock\n");
  const nestedLocked = await fixture.input([{ path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("blocked-ref\n") }], join(fixture.root, "state-git-ref-lock"));
  await mkdir(nestedLocked.stateRoot, { recursive: true });
  try {
    await assert.rejects(withTaskApplicationNative(nestedLocked, async control => { await control.apply(); await control.finish(); }), /held|lock|acquisition|native/i);
    assert.equal((await readFile(nestedLock)).toString(), "foreign ref lock\n");
  } finally {
    await rm(nestedLock, { force: true });
  }
}));

test("native writer rejects foreign target and Git metadata drift before mutation", async () => withFixture(async fixture => {
  const targetState = join(fixture.root, "state-target-drift");
  await mkdir(targetState, { recursive: true });
  const target = await fixture.input([{ path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("writer\n") }], targetState);
  await writeFile(fixture.file("src/modify.txt"), "foreign\n");
  await assert.rejects(withTaskApplicationNative(target, async control => { await control.apply(); await control.finish(); }), /held|preimage|acquisition|native/i);
  assert.equal((await readFile(fixture.file("src/modify.txt"))).toString(), "foreign\n");

  const headPath = join(fixture.gitDirectory, "HEAD");
  const originalHead = await readFile(headPath);
  const gitState = join(fixture.root, "state-git-drift");
  await mkdir(gitState, { recursive: true });
  const metadata = await fixture.input([{ path: "src/modify.txt", before: Buffer.from("foreign\n"), after: Buffer.from("writer\n") }], gitState);
  await writeFile(headPath, Buffer.concat([originalHead, Buffer.from("foreign-metadata\n")]));
  try {
    await assert.rejects(withTaskApplicationNative(metadata, async control => { await control.apply(); await control.finish(); }), /held|Git|pin|acquisition|native/i);
  } finally {
    await writeFile(headPath, originalHead);
  }
  assert.equal((await readFile(fixture.file("src/modify.txt"))).toString(), "foreign\n");
}));

test("native read pins block foreign writes and deletes while Git and Node reads succeed", async () => withFixture(async fixture => {
  const targetPath = fixture.file("src/modify.txt");
  const headPath = join(fixture.gitDirectory, "HEAD");
  const indexPath = join(fixture.gitDirectory, "index");
  const input = await fixture.input([
    { path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("after\n") },
  ], join(fixture.root, "state-exclusive"));
  await mkdir(input.stateRoot, { recursive: true });
  const directories = [fixture.repository, fixture.file("src"), fixture.gitDirectory, input.stateRoot];
  const assertReads = async (expected: string) => {
    assert.equal((await readFile(targetPath)).toString(), expected);
    assert.ok((await readFile(headPath)).length > 0);
    assert.ok((await readFile(indexPath)).length > 0);
    readGit(fixture.repository, ["rev-parse", "--show-toplevel"]);
    readGit(fixture.repository, ["status", "--porcelain=v1"]);
    readGit(fixture.repository, ["diff", "--check"]);
  };
  await withTaskApplicationNative(input, async control => {
    assertForeignOpenBlocked(targetPath);
    assertForeignOpenBlocked(headPath);
    assertForeignOpenBlocked(indexPath);
    for (const directory of directories) assertForeignOpenBlocked(directory, true);
    await assertReads("before\n");

    const applied = await control.apply();
    assert.equal(applied.outcome, "applied");
    assertForeignOpenBlocked(targetPath);
    assertForeignOpenBlocked(headPath);
    assertForeignOpenBlocked(indexPath);
    for (const directory of directories) assertForeignOpenBlocked(directory, true);
    await assertReads("after\n");

    const rolledBack = await control.rollback();
    assert.equal(rolledBack.outcome, "rolled_back");
    assertForeignOpenBlocked(targetPath);
    assertForeignOpenBlocked(headPath);
    assertForeignOpenBlocked(indexPath);
    for (const directory of directories) assertForeignOpenBlocked(directory, true);
    await assertReads("before\n");
    await control.finish();
  });
}));

test("native finish holds when a deleted target gets a foreign collider", async () => withFixture(async fixture => {
  const targetPath = fixture.file("src/delete.txt");
  const input = await fixture.input([
    { path: "src/delete.txt", before: Buffer.from([0, 1, 2, 255]), after: null },
  ], join(fixture.root, "state-finish-collider"));
  await mkdir(input.stateRoot, { recursive: true });
  await assert.rejects(withTaskApplicationNative(input, async control => {
    const applied = await control.apply();
    assert.equal(applied.outcome, "applied");
    await writeFile(targetPath, "foreign collider\n");
    await assert.rejects(control.finish(), /finish|held|native/i);
  }), /finish|held|native/i);
  assert.equal((await readFile(targetPath)).toString(), "foreign collider\n");
  assert.equal((await lstat(join(input.stateRoot, "application.guard.json"))).isFile(), true);
  assert.equal((await lstat(join(fixture.commonDirectory, TASK_APPLICATION_NATIVE_LOCK_LEAF))).isFile(), true);
}, { preserve: true }));

test("native finish holds when an absent Git pin gets a foreign file", async () => withFixture(async fixture => {
  const packedRefs = join(fixture.commonDirectory, "packed-refs");
  const input = await fixture.input([
    { path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("after\n") },
  ], join(fixture.root, "state-git-null-collider"));
  await mkdir(input.stateRoot, { recursive: true });
  await assert.rejects(withTaskApplicationNative(input, async control => {
    const applied = await control.apply();
    assert.equal(applied.outcome, "applied");
    await writeFile(packedRefs, "foreign packed refs\n");
    await assert.rejects(control.finish(), /finish|held|native/i);
  }), /finish|held|native/i);
  assert.equal((await readFile(packedRefs)).toString(), "foreign packed refs\n");
  assert.equal((await lstat(join(input.stateRoot, "application.guard.json"))).isFile(), true);
  assert.equal((await lstat(join(fixture.commonDirectory, TASK_APPLICATION_NATIVE_LOCK_LEAF))).isFile(), true);
}, { preserve: true }));

test("native bridge rejects noncanonical unknown bytes before starting a helper", async () => withFixture(async fixture => {
  const input = await fixture.input([{ path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("writer\n") }]);
  input.files[0].after = "%not-base64%";
  await assert.rejects(withTaskApplicationNative(input, async control => { await control.apply(); await control.finish(); }), /base64/i);
  assert.equal((await readFile(fixture.file("src/modify.txt"))).toString(), "before\n");
}));

test("native writer rejects simultaneous acquisition through the common Git lock", async () => withFixture(async fixture => {
  const first = await fixture.input([{ path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("first\n") }], join(fixture.root, "state-first"));
  const second = await fixture.input([{ path: "src/modify.txt", before: Buffer.from("before\n"), after: Buffer.from("second\n") }], join(fixture.root, "state-second"));
  await mkdir(first.stateRoot, { recursive: true }); await mkdir(second.stateRoot, { recursive: true });
  let release!: () => void; const held = new Promise<void>(resolveRelease => { release = resolveRelease; });
  await withTaskApplicationNative(first, async control => {
    const applied = await control.apply(); assert.equal(applied.outcome, "applied");
    await assert.rejects(withTaskApplicationNative(second, async inner => { await inner.apply(); await inner.finish(); }), /held|lock|acquisition|native/i);
    release(); await held;
    await control.rollback(); await control.finish();
  });
}));
