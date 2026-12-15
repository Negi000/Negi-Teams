import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, unlink, utimes, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { HumanReviewProofStore } from "../src/server/orchestration/humanReviewProof.ts";
import { captureTaskApplication } from "../src/server/orchestration/versionedTaskApplication.ts";
import { captureVersionedGitResult, versionedGitReadEnvironment } from "../src/server/orchestration/versionedTaskReview.ts";
import { executeTaskApplication } from "../src/server/orchestration/taskApplicationExecution.ts";
import { applicationOperationIds, applicationPhaseId, applicationPinnedFile, observeApplication, readApplicationIntent } from "../src/server/orchestration/taskApplicationStore.ts";
import { taskApplicationVolumeHold, withTaskApplicationNativeCheckpoint, withTaskApplicationNativeEvidence, type TaskApplicationNativeInput, type TaskApplicationNativeEvidenceControl,
  type TaskApplicationNativeEvidenceResult } from "../src/server/orchestration/taskApplicationNative.ts";
import { applicationNativeCompletionExpectation } from "../src/server/orchestration/taskApplicationCompletionEvidence.ts";
import { reconcileTaskApplicationRelease } from "../src/server/orchestration/taskApplicationReleaseRecovery.ts";
import {recoverTaskApplicationNative} from "../src/server/orchestration/taskApplicationNativeRecovery.ts";
import {withTaskApplicationRecoveryNative} from "../src/server/orchestration/taskApplicationRecoveryNative.ts";
import {recoveryPhaseId} from "../src/server/orchestration/taskApplicationRecoveryEvidence.ts";
import {inspectTaskApplicationNativeRecovery} from "../src/server/orchestration/taskApplicationRecoveryPreview.ts";
import { taskApplicationPublicationPage, recoverTaskApplicationPublication,taskApplicationNativeRecoveryPreview,recoverTaskApplicationNativeRequest } from "../src/server/orchestration/taskApplicationPublicationService.ts";
import { applicationObjectStateLeaf, applicationDeleteBackupName } from "../src/server/orchestration/taskApplicationObjectEvidence.ts";
import { captureApplicationUndoPreview } from "../src/server/orchestration/taskApplicationUndoPreview.ts";
import { confirmTaskApplicationUndo, executeTaskApplicationUndo } from "../src/server/orchestration/taskApplicationUndoExecution.ts";
import { applicationUndoPhaseId, observeApplicationUndo } from "../src/server/orchestration/taskApplicationUndoStore.ts";
import { WindowsProcessTree, processTreeExitEvidencePath, readProcessTreeExitEvidence } from "../src/server/master/windowsProcessTree.ts";
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

test("the signed checkpoint path allows a separate state volume with colocated Git metadata", () => {
  assert.equal(taskApplicationVolumeHold(1n, 1n, 1n, 2n, true), null);
  assert.equal(taskApplicationVolumeHold(1n, 1n, 1n, 2n, false), "state-volume");
  assert.equal(taskApplicationVolumeHold(1n, 2n, 1n, 2n, true), "git-volume");
  assert.equal(taskApplicationVolumeHold(1n, 1n, 2n, 1n, true), "git-volume");
  assert.equal(taskApplicationVolumeHold(1n, 1n, 1n, 1n, false), null);
  assert.equal(taskApplicationVolumeHold(1n, 2n, 2n, 1n, true), null);
  assert.equal(taskApplicationVolumeHold(1n, 2n, 2n, 1n, false), "git-volume");
  assert.equal(taskApplicationVolumeHold(1n, 2n, 2n, 3n, true), "git-volume");
});

test("a real different state volume rejects the legacy non-checkpoint writer before invoking its callback",
  { skip: process.platform !== "win32" }, t => fixture(async f => {
    // The other volume is observed read-only. All fixture output stays in TEMP.
    const stateRoot = resolve(process.cwd());
    const [state, target] = await Promise.all([stateRoot, f.repository].map(path => lstat(path, { bigint: true })));
    if (state.dev === target.dev) { t.skip("TEMP and the source checkout are on the same Windows volume"); return; }
    const { repository, gitDirectory, commonDirectory } = f.options.capture.manifest.target;
    for (const file of [{ path: "new.txt", before: null, after: "YQ==" }, { path: "a.txt", before: "YQ==", after: null }]) {
      const input = { operationId: randomUUID(), repository, gitDirectory, commonDirectory, stateRoot, gitPins: [], files: [file] };
      await assert.rejects(withTaskApplicationNativeEvidence(input, async () => assert.fail("legacy cross-volume rename opened a writer")),
        /same-volume storage/);
    }
    assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "before\n");
    await assert.rejects(lstat(join(f.repository, "new.txt")), /ENOENT/);
  }));

async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>, mixed = false, retainHeld = false) {
  const f = await setup(mixed); let completed = false;
  try { await run(f); completed = true; } finally {
    assert.equal(resolve(dirname(f.root)), resolve(tmpdir())); assert.match(f.root, /negi-app-exec-/);
    if (completed && !retainHeld) await rm(f.root, { recursive: true, force: true });
    else console.log(completed ? "Preserved held fixture:" : "Preserved failed fixture:", f.root);
  }
}

function simulateSeparateStateVolume(trace: string, volumeMode: "state" | "git" | "both" = "state") {
  const spawn = childProcess.spawn;
  // Change only the device comparison in synthetic helper processes. Real
  // Windows handles, path identities and operations still use the D: fixture.
  childProcess.spawn = ((command: string, args: string[], options: object) => {
    const bootstrap = command === "python" && args?.[2] === "-c" ? args[3] : undefined;
    const phase = bootstrap?.includes("inspection_application_snapshot") ? "inspect" :
      bootstrap?.includes("negi_undo_application_snapshot") ? "undo" :
      bootstrap?.includes("recovery_application_snapshot") ? "recover" :
      bootstrap?.includes("source snapshot fingerprint invalid") ? "apply" : null;
    if (!phase) return spawn(command, args, options);
    const prefix = String.raw`import builtins
_qa_trace_path = ${JSON.stringify(trace.replaceAll("\\", "/"))}
_qa_phase = ${JSON.stringify(phase)}
_qa_volume_mode = ${JSON.stringify(volumeMode)}
_qa_compile = builtins.compile
def _qa_compile_source(source, filename, *args, **kwargs):
    if filename.endswith("negi_task_application.py"):
        needle = '    if repository != git or repository != common:'
        assert source.count(needle) == 1
        injected = (("    storage = repository + 1\n" if _qa_volume_mode == "state" else
                     "    git = common = repository + 1\n" + ("    storage = repository + 2\n" if _qa_volume_mode == "both" else ""))
                    + f"    with open({_qa_trace_path!r}, 'a', encoding='utf-8') as _qa_trace:\n"
                    f"        _qa_trace.write({_qa_phase!r} + '\\n')\n")
        source = source.replace(needle, injected + needle)
    return _qa_compile(source, filename, *args, **kwargs)
builtins.compile = _qa_compile_source
`;
    return spawn(command, [...args.slice(0, 3), prefix + bootstrap], options);
  }) as typeof childProcess.spawn;
  syncBuiltinESMExports();
  return () => {
    childProcess.spawn = spawn;
    syncBuiltinESMExports();
  };
}
async function setup(mixed = false) {
  const root = await mkdtemp(join(tmpdir(), "negi-app-exec-")), repository = join(root, "repo"), checkout = join(root, "worker");
  await mkdir(repository); const git = (args: string[]) => execFileSync("git", args, { cwd: repository, encoding: "utf8", windowsHide: true }).trim();
  git(["init", "--quiet"]); git(["config", "core.autocrlf", "false"]);
  await writeFile(join(repository, "a.txt"), "before\n");
  if (mixed) {
    await writeFile(join(repository, "delete.bin"), Buffer.from([1, 3, 0, 255]));
    await writeFile(join(repository, "delete.bin:fixture-stream"), "original alternate stream\n");
  }
  git(["add", "."]); git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "base"]);
  git(["worktree", "add", "--quiet", "--detach", checkout, git(["rev-parse", "HEAD"])]);
  await writeFile(join(checkout, "a.txt"), "after\n");
  if (mixed) {
    await unlink(join(checkout, "delete.bin"));
    await mkdir(join(checkout, "nested")); await writeFile(join(checkout, "nested/add.txt"), "added\n");
  }
  const deletedIdentity = mixed ? await lstat(join(repository, "delete.bin"), { bigint: true }) : null;
  const result = await captureVersionedGitResult(checkout), identity = { runId: "task-" + randomUUID(), configSha256: "a".repeat(64), bindingHash: "b".repeat(64),
    resultRevision: 0, resultRef: "fixture-result#sha256=" + "c".repeat(64), reviewId: "review-fixture", artifactSha256: "d".repeat(64), acceptanceRef: "user:http-review:" + randomUUID() };
  const capture = await captureTaskApplication({ repository, checkout, result, identity });
  const proofs = await HumanReviewProofStore.open(join(root, "proofs")), operationId = randomUUID(), order: string[] = [];
  const options = { proofs, operationId, checkout, capture, configSha256: identity.configSha256, previewSha256: capture.previewSha256, commands: [],
    recapture: async () => { order.push("recapture"); return captureTaskApplication({ repository, checkout, result, identity }); },
    assertSource: async () => { order.push("source"); assert.deepEqual(await captureVersionedGitResult(checkout), result); } };
  // This fake isolates host publication ordering. Dedicated native tests cover
  // real handle exclusion and mutations; no claim of native safety here.
  const native = async <T>(input: TaskApplicationNativeInput, run: (control: TaskApplicationNativeEvidenceControl) => Promise<T>) => {
    order.push("acquire"); let journalRef = "", step = 0, terminal: TaskApplicationNativeEvidenceResult | null = null;
    const schema = "negi-task-application-native-journal/1";
    const journal: unknown[] = [{ schema, phase: "acquired", operationId, files: input.files.length }];
    const saveObjects = async (phase: "before" | "applied" | "rolled_back") => {
      const files = [];
      for (const file of input.files) {
        const bytes = file[phase === "applied" ? "after" : "before"];
        const stat = bytes === null ? null : await lstat(join(repository, file.path), { bigint: true });
        // Synthetic metadata isolates signature/publication order. The native
        // integration below supplies real Windows metadata and stream evidence.
        files.push({ path: file.path, location: stat ? "target" : null, backupName: null, object: stat ? {
          dev: String(stat.dev), ino: String(stat.ino), links: "1", creation: "1", write: "1", attributes: 128,
          bytes: Buffer.from(bytes!, "base64").length, sha256: hash(Buffer.from(bytes!, "base64")),
          security: { information: 7, bytes: 20, sha256: hash("fixture security") }, streams: [] } : null });
      }
      return applicationPinnedFile(input.stateRoot, applicationObjectStateLeaf(phase), Buffer.from(JSON.stringify({
        schema: "negi-task-application-object-state/1", operationId, phase, repository, files }) + "\n"));
    };
    const originalObjectStateRef = await saveObjects("before");
    const mutate = async (side: "before" | "after") => {
      for (const file of input.files) {
        const declaration = capture.manifest.files.find(f => f.path === file.path)!;
        const prefix = side === "after" ? "apply" : "rollback", currentStep = ++step;
        journal.push({ schema, phase: prefix + "-start", step: currentStep, path: file.path, operation: declaration.operation,
          beforeSha256: declaration.before?.sha256 ?? null, afterSha256: declaration.after?.sha256 ?? null });
        const path = join(repository, file.path);
        if (file[side] === null) await unlink(path); else await writeFile(path, Buffer.from(file[side], "base64"));
        const stat = await lstat(path, { bigint: true });
        journal.push({ schema, phase: prefix + "-done", step: currentStep, path: file.path, operation: declaration.operation,
          identity: { dev: String(stat.dev), ino: String(stat.ino) }, sha256: declaration[side]!.sha256 });
      }
    };
    const saveJournal = async (outcome: "applied" | "rolled_back") => {
      journal.push({ schema, phase: "outcome", operationId, outcome });
      return applicationPinnedFile(input.stateRoot, `native-${outcome}.json`, Buffer.from(journal.map(row => JSON.stringify(row)).join("\n") + "\n"));
    };
    return run({ originalObjectStateRef, assertHeld: () => {}, apply: async () => {
      order.push("apply"); assert.ok(await readApplicationIntent(proofs, identity.runId, operationId));
      assert.equal((await proofs.readTaskApplicationReceiptById(applicationPhaseId(operationId, "intent")))!.receipt.action, "intent");
      await mutate("after"); journalRef = await saveJournal("applied");
      return terminal = { outcome: "applied", journalRef, objectStateRef: await saveObjects("applied") };
    }, rollback: async () => {
      order.push("rollback"); await mutate("before"); journalRef = await saveJournal("rolled_back");
      return terminal = { outcome: "rolled_back", journalRef, objectStateRef: await saveObjects("rolled_back") };
    }, finish: async onFinished => {
      order.push("finish"); assert.ok(await proofs.readTaskApplicationReceiptById(applicationPhaseId(operationId, "result")));
      assert.equal(await proofs.readTaskApplicationReceiptById(applicationPhaseId(operationId, "released")), null);
      assert.ok(terminal);
      const expected = applicationNativeCompletionExpectation(input, terminal);
      // Synthetic completion tests host publication only. Actual native close
      // and frame provenance are exercised by the fresh-process cases below.
      if (onFinished) await onFinished({ schema: "negi-task-application-native-completion/1", ...expected,
        finishedFrameSha256: hash(JSON.stringify({ schema: expected.nativeSchema, phase: "finished", operationId, journalRef })),
        stdoutSha256: hash("fixture frames"), stdoutBytes: 14, parent: { pid: process.pid, startToken: "1" }, childPid: process.pid + 1, exitCode: 0 });
    } });
  };
  // Host-order fixtures still use an actual signed Windows Job exit. Empty or
  // invented verification evidence must not become a released result.
  const verifyCode = async (code: number) => {
    order.push("verify"); const trustedRoot = join(proofs.root, "target-applications", identity.runId, operationId, "verification-jobs");
    await mkdir(trustedRoot);
    const tree = await WindowsProcessTree.launch({ executable: process.execPath, args: ["-e", `process.exit(${code})`], cwd: repository, env: versionedGitReadEnvironment(), trustedRoot });
    const exited = await tree.exited; assert.ok(exited.receipt && !exited.error);
    const proof = await readProcessTreeExitEvidence(trustedRoot, tree.identity); assert.ok(proof);
    return { outcome: code === 0 ? "passed" as const : "failed" as const, checks: [{ requirement: "fixture fixed check", passed: code === 0,
      outputSha256: hash(""), stderrSha256: hash(""), exitRef: `${processTreeExitEvidencePath(trustedRoot, tree.identity)}#sha256=${proof.sha256}`, identity: tree.identity }] };
  };
  const verify = () => verifyCode(0), verifyFailed = () => verifyCode(7);
  return { root, repository, checkout, proofs, operationId, identity, options, native, verify, verifyFailed, order, deletedIdentity };
}

for(const recoveryMode of ["apply","separate-volume","separate-volume-undo","git-volume","git-volume-undo","rolled-back","undo","cleanup-ack-loss","barrier-ack-loss","barrier-ack-drift","plan-only-loss","intent-before-release","pre-intent-orphan","slow-authorization","ready-mismatch","live-parent","git-identity","target-drift","guard-tamper","terminal-loss","ui-apply","ui-undo","ui-resume","ui-observe","ui-barrier","ui-drift","ui-capture-mismatch","ui-authorization-loss","ui-phase-ready-loss","ui-phase-receipt-loss","ui-evidence-pin"] as const)
test(`terminal native recovery ${recoveryMode} uses a dead original host without replay`,{skip:process.platform!=="win32"},()=>fixture(async f=>{
 const url=(leaf:string)=>JSON.stringify(new URL("../src/server/orchestration/"+leaf,import.meta.url).href);
 const externalGit=recoveryMode.startsWith("git-volume"), separate=recoveryMode.startsWith("separate-volume")||externalGit,
  isUndo=recoveryMode==="undo"||recoveryMode==="ui-undo"||recoveryMode==="separate-volume-undo"||recoveryMode==="git-volume-undo";
 const initialHost=`import {HumanReviewProofStore} from ${url("humanReviewProof.ts")};
  import {captureTaskApplication} from ${url("versionedTaskApplication.ts")};
  import {captureVersionedGitResult} from ${url("versionedTaskReview.ts")};
  import {executeTaskApplication} from ${url("taskApplicationExecution.ts")};
  import {recoverTaskApplicationNative} from ${url("taskApplicationNativeRecovery.ts")};
  import {WindowsProcessTree,processTreeExitEvidencePath,readProcessTreeExitEvidence} from ${JSON.stringify(new URL("../src/server/master/windowsProcessTree.ts",import.meta.url).href)};
  import {versionedGitReadEnvironment} from ${url("versionedTaskReview.ts")};
  import {mkdir} from 'node:fs/promises';import {join} from 'node:path';import {createHash} from 'node:crypto';
  import {withTaskApplicationNativeCheckpoint,withTaskApplicationNativeUndoCheckpoint} from ${url("taskApplicationNative.ts")};
  import {captureApplicationUndoPreview} from ${url("taskApplicationUndoPreview.ts")};
  import {confirmTaskApplicationUndo,executeTaskApplicationUndo} from ${url("taskApplicationUndoExecution.ts")};
  ${separate?`import childProcess from "node:child_process";import {syncBuiltinESMExports} from "node:module";
  (${simulateSeparateStateVolume.toString()})(${JSON.stringify(join(f.root,"original-volume.txt"))},${JSON.stringify(externalGit ? "git" : "state")});`:""}
  const fixture=${JSON.stringify({proofRoot:f.proofs.root,repository:f.repository,checkout:f.checkout,identity:f.identity,operationId:f.operationId})};
  const proofs=await HumanReviewProofStore.openExisting(fixture.proofRoot),mode=${JSON.stringify(recoveryMode)},result=await captureVersionedGitResult(fixture.checkout);
  const recapture=()=>captureTaskApplication({repository:fixture.repository,checkout:fixture.checkout,result,identity:fixture.identity});
  const capture=await recapture(),options={proofs,operationId:fixture.operationId,checkout:fixture.checkout,capture,
   configSha256:fixture.identity.configSha256,previewSha256:capture.previewSha256,recapture,assertSource:async()=>{},
   commands:mode==='rolled-back'?[{requirement:'fixture known failure',program:process.execPath,args:['-e','process.exit(7)'],timeoutMs:30000}]:[]};
  const lost=()=>{throw Error('fixture native finish unobserved')};
  const failedVerify=async(repository,root)=>{
   const trustedRoot=join(root,'verification-jobs');await mkdir(trustedRoot);
   const tree=await WindowsProcessTree.launch({executable:process.execPath,args:['-e','process.exit(7)'],cwd:repository,env:versionedGitReadEnvironment(),trustedRoot});
   const exited=await tree.exited,proof=await readProcessTreeExitEvidence(trustedRoot,tree.identity);if(!proof||exited.error)throw Error('fixture check exit unconfirmed');
   const sha=createHash('sha256').update('').digest('hex');return {outcome:'failed',checks:[{requirement:'fixture fixed failing check',passed:false,outputSha256:sha,stderrSha256:sha,identity:tree.identity,
    exitRef:processTreeExitEvidencePath(trustedRoot,tree.identity)+'#sha256='+proof.sha256}]};
  };
  if(${isUndo}) {
   await executeTaskApplication(options);const preview=await captureApplicationUndoPreview(proofs,fixture.identity.runId,fixture.operationId);
   if(preview.status!=='ready')throw Error('fixture undo not ready');
   const undo={proofs,runId:fixture.identity.runId,operationId:fixture.operationId,confirmationId:${JSON.stringify(randomUUID())},previewSha256:preview.previewSha256};
   await confirmTaskApplicationUndo(undo);
   try{await executeTaskApplicationUndo(undo,{native:(input,data,run)=>withTaskApplicationNativeUndoCheckpoint(input,data,c=>run({...c,finish:async()=>lost()}))});throw Error('missing fault')}
   catch(e){if(!String(e).includes('finish unobserved'))throw e}
  } else {
   try{await executeTaskApplication(options,{native:(input,run)=>withTaskApplicationNativeCheckpoint(input,c=>run({...c,finish:async()=>lost()})),...(mode==='rolled-back'?{verify:failedVerify}:{})});throw Error('missing fault')}
   catch(e){if(!String(e).includes('finish unobserved'))throw e}
  }
  if(mode==='live-parent') {
   try{await recoverTaskApplicationNative(proofs,fixture.identity.runId,fixture.operationId,'application');throw Error('live recovery accepted')}
   catch(e){if(!String(e).includes('exact process live'))throw e}
  }
  console.log('original terminal result retained');`;
 execFileSync(process.execPath,["--import","tsx","--input-type=module","-e",initialHost],{cwd:fileURLToPath(new URL("..",import.meta.url)),windowsHide:true,encoding:"utf8",timeout:60_000});
 const kind=isUndo?"undo":"application",opRoot=join(f.proofs.root,"target-applications",f.identity.runId,f.operationId),root=kind==="undo"?join(opRoot,"undo"):opRoot;
 const result=kind==="undo"?await f.proofs.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(f.operationId,"result")):await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId,"result"));assert.ok(result);
 const refs=Object.entries(result.receipt.data).filter(([k])=>["journalRef","verificationRef","objectStateRef","postimageRef","quarantineRef"].includes(k)).map(([,v])=>v);
 const preserved=await Promise.all(refs.map(ref=>readFile(ref.split("#sha256=")[0]))),guard=join(root,"application.guard.json"),common=f.options.capture.manifest.target.commonDirectory;
 const lock=join(common,"negi-task-application.lock"),barrier=join(common,`negi-task-application-recovery-${f.operationId}.lock`);
 const before=await readFile(join(f.repository,"a.txt"));assert.ok(await lstat(guard));assert.ok(await lstat(lock));
 assert.equal(kind==="undo"?(await observeApplicationUndo(f.proofs,f.identity.runId,f.operationId)).status:(await observeApplication(f.proofs,f.identity.runId,f.operationId)).status,"held");
 // Prove original helper exited before requesting cleanup; no process kill.
 const cp=JSON.parse(await readFile(join(root,"native-ready.json"),"utf8")),old=JSON.parse(cp.readyFrame);
 if(recoveryMode==="rolled-back") {
  const p=old.lease.pins.find((p:any)=>p.kind==="git"&&p.path.endsWith("\\index")),s=await lstat(p.path,{bigint:true});
  console.log("Rolled-back Git index before recovery:",JSON.stringify({ready:p.identity,current:{dev:String(s.dev),ino:String(s.ino)}}));
 }
 execFileSync("python",["-I","-B","-c",`import ctypes,time,sys
k=ctypes.WinDLL('kernel32',use_last_error=True);k.OpenProcess.restype=ctypes.c_void_p
k.GetExitCodeProcess.argtypes=[ctypes.c_void_p,ctypes.POINTER(ctypes.c_ulong)];k.CloseHandle.argtypes=[ctypes.c_void_p]
for pid in [${old.lease.pid},${old.helper.pid}]:
 for attempt in range(100):
  h=k.OpenProcess(0x1000,False,pid)
  if not h:break
  code=ctypes.c_ulong();ok=k.GetExitCodeProcess(h,ctypes.byref(code));k.CloseHandle(h)
  if ok and code.value!=259:break
  time.sleep(.03)
 else:sys.exit(1)`],{windowsHide:true,timeout:10_000});
 if(recoveryMode==="git-identity") {
  const index=join(f.options.capture.manifest.target.gitDirectory,"index"),bytes=await readFile(index);await unlink(index);await writeFile(index,bytes);
 }
 if(recoveryMode==="target-drift")await writeFile(join(f.repository,"a.txt"),"foreign content\n");
 if(recoveryMode==="guard-tamper")await writeFile(guard,"{}\n");
 if(recoveryMode==="terminal-loss")await unlink(result.receipt.data.postimageRef.split("#sha256=")[0]);
 const rejected=["git-identity","target-drift","guard-tamper","terminal-loss"].includes(recoveryMode);
 if(rejected) {
  await assert.rejects(recoverTaskApplicationNative(f.proofs,f.identity.runId,f.operationId,kind),recoveryMode==="git-identity"?/original Git object/:recoveryMode==="target-drift"?/terminal object|pinned file changed/:recoveryMode==="guard-tamper"?/protection bytes/:/ENOENT/);
  assert.ok(await lstat(guard));assert.ok(await lstat(lock));
  assert.equal(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId,"released")),null);
  return;
 }
 let faulted=false;
 const native:typeof withTaskApplicationRecoveryNative=async(packet,authorize,authorization,phaseEvidence)=>{
  if(!faulted&&recoveryMode==="plan-only-loss"){faulted=true;throw Error("fixture plan ACK lost")}
  const completed=await withTaskApplicationRecoveryNative(packet,async(...args)=>{
   if(recoveryMode==="slow-authorization"&&packet.mode==="cleanup")await new Promise(resolveDelay=>setTimeout(resolveDelay,61_000));
   if(recoveryMode==="pre-intent-orphan")throw Error("fixture orphan before intent");
   if(packet.mode==="barrier-release")assert.ok(await (kind==="undo"?f.proofs.readTaskApplicationUndoReceiptById(recoveryPhaseId(kind,f.operationId,"native-recovery-finish")):f.proofs.readTaskApplicationReceiptById(recoveryPhaseId(kind,f.operationId,"native-recovery-finish"))));
   const ref=await authorize(...args);
   if(!faulted&&["intent-before-release","ui-resume","ui-phase-ready-loss","ui-phase-receipt-loss","ui-evidence-pin"].includes(recoveryMode)&&packet.mode==="cleanup"){faulted=true;throw Error("fixture intent ACK lost")}
   return ref;
  },authorization,phaseEvidence);
  if(!faulted&&recoveryMode==="ready-mismatch"&&packet.mode==="cleanup") {
   faulted=true;const ready=JSON.parse(completed.readyFrame);ready.helper.startToken=String(BigInt(ready.helper.startToken)+1n);
   const readyFrame=JSON.stringify(ready)+"\n",finish=JSON.parse(completed.finishedFrame);finish.readyFrameSha256=hash(readyFrame);
   const finishedFrame=JSON.stringify(finish)+"\n";return {...completed,readyFrame,finishedFrame,stdoutSha256:hash(readyFrame+finishedFrame),stdoutBytes:Buffer.byteLength(readyFrame+finishedFrame)};
  }
  if(!faulted&&((recoveryMode==="cleanup-ack-loss"||recoveryMode==="ui-observe")&&packet.mode==="cleanup"||(recoveryMode==="barrier-ack-loss"||recoveryMode==="barrier-ack-drift"||recoveryMode==="ui-barrier")&&packet.mode==="barrier-release")) {
   faulted=true;throw Error("fixture recovery ACK lost");
  }
  return completed;
 };
 if(recoveryMode.startsWith("ui-")) {
  if(["ui-resume","ui-observe","ui-barrier","ui-authorization-loss","ui-phase-ready-loss","ui-phase-receipt-loss","ui-evidence-pin"].includes(recoveryMode))await assert.rejects(recoverTaskApplicationNative(f.proofs,f.identity.runId,f.operationId,kind,{native:recoveryMode==="ui-authorization-loss"?async(...args)=>{await withTaskApplicationRecoveryNative(...args);throw Error("fixture recovery ACK lost")}:native}),/ACK lost/);
  const listing=await taskApplicationPublicationPage(f.proofs,f.identity,true,0,undefined,true);
  assert.equal(listing.schema,"negi-task-application-publication-page/2");assert.ok(listing.nativeRecoveryEnabled);assert.equal(listing.entries.find(e=>e.kind===kind)!.status,"held");
  const rootBefore=await readdir(root),proofBefore=await readdir(f.proofs.root);
  const preview=await taskApplicationNativeRecoveryPreview(f.proofs,f.identity,f.operationId,kind,true);
  assert.equal(preview.entry.status,"native_recoverable");assert.ok(preview.entry.previewSha256);
  assert.deepEqual(await readdir(root),rootBefore);assert.deepEqual(await readdir(f.proofs.root),proofBefore);
  assert.doesNotMatch(JSON.stringify(preview),/repository|stateRoot|evidenceRef|packetSha256|captureSha256|startToken|sources/);
  assert.equal((await taskApplicationNativeRecoveryPreview(f.proofs,f.identity,f.operationId,kind,true)).entry.previewSha256,preview.entry.previewSha256);
  await assert.rejects(recoverTaskApplicationNativeRequest(f.proofs,f.identity,f.operationId,kind,"e".repeat(64)),/fresh native inspection/);
  assert.deepEqual(await readdir(root),rootBefore);
  if(recoveryMode==="ui-capture-mismatch") {
   const selected=await inspectTaskApplicationNativeRecovery(f.proofs,f.identity,f.operationId,kind);
   // Keep packet bytes and original authority exact. Only the acquired native
   // capture differs from the selected preview; no callback/deletion may run.
   await assert.rejects(recoverTaskApplicationNative(f.proofs,f.identity.runId,f.operationId,kind,{authorization:{schema:"negi-task-application-recovery-authorization/1",previewSha256:preview.entry.previewSha256,
    inspection:{...selected.inspection,captureSha256:"e".repeat(64)}}}),/fresh inspection differs|helper closed/);
   assert.ok(await lstat(guard));assert.ok(await lstat(lock));await assert.rejects(lstat(barrier),/ENOENT/);
   await assert.rejects(lstat(join(root,"native-recovery.journal.jsonl")),/ENOENT/);
   assert.equal(await f.proofs.readTaskApplicationReceiptById(recoveryPhaseId(kind,f.operationId,"native-recovery-intent")),null);return;
  }
  if(recoveryMode==="ui-drift") {
   await writeFile(join(f.repository,"a.txt"),"foreign after UI preview\n");
   await assert.rejects(recoverTaskApplicationNativeRequest(f.proofs,f.identity,f.operationId,kind,preview.entry.previewSha256));
   assert.ok(await lstat(guard));assert.ok(await lstat(lock));await assert.rejects(lstat(barrier),/ENOENT/);
   assert.equal((await taskApplicationNativeRecoveryPreview(f.proofs,f.identity,f.operationId,kind,true)).entry.status,"held");return;
  }
  if(["ui-phase-ready-loss","ui-phase-receipt-loss","ui-evidence-pin"].includes(recoveryMode)) {
   const selected=await inspectTaskApplicationNativeRecovery(f.proofs,f.identity,f.operationId,kind);
   const injected:typeof withTaskApplicationRecoveryNative=(packet,authorize,authorization,evidence)=>withTaskApplicationRecoveryNative(packet,async(...args)=>{
    const approval=await authorize(...args);
    // The automatic second helper releases the barrier from the signed cleanup
    // finish. The injected human-phase check belongs to the first helper only.
    if(recoveryMode==="ui-evidence-pin"&&packet.mode==="barrier-release")return approval;
    assert.ok(typeof approval!=="string"&&approval.authorizationRef&&approval.phaseEvidence);
    // The bridge has finished its trusted reads, but has not sent release.
    assert.ok(await lstat(guard));assert.ok(await lstat(lock));assert.ok(await lstat(barrier));
    if(recoveryMode==="ui-evidence-pin") {
     for(const path of [join(f.proofs.root,"server-signing-key"),join(root,"native-recovery-plan.json"),join(root,"native-recovery-ready.json")])
      await assert.rejects(unlink(path),/EPERM|EACCES|EBUSY/);
    } else {
     const id=/^task-application:([^#]+)/.exec(approval.authorizationRef)![1];
     const path=recoveryMode==="ui-phase-receipt-loss"?join(f.proofs.root,`task-application-${id}.json`):approval.phaseEvidence.files.find(ref=>ref.includes("native-recovery-authorization-ready-"))!.split("#sha256=")[0];
     await unlink(path);
    }
    return approval;
   },authorization,evidence);
   const action=()=>recoverTaskApplicationNative(f.proofs,f.identity.runId,f.operationId,kind,{native:injected,authorization:{schema:"negi-task-application-recovery-authorization/1",previewSha256:preview.entry.previewSha256,inspection:selected.inspection}});
   if(recoveryMode!=="ui-evidence-pin") {
    await assert.rejects(action(),/helper closed/);
    assert.ok(await lstat(guard));assert.ok(await lstat(lock));assert.ok(await lstat(barrier));
    assert.equal(await f.proofs.readTaskApplicationReceiptById(recoveryPhaseId(kind,f.operationId,"native-recovery-finish")),null);return;
   }
   await action();
   assert.equal((await observeApplication(f.proofs,f.identity.runId,f.operationId)).status,"applied");return;
  }
  const saved=await recoverTaskApplicationNativeRequest(f.proofs,f.identity,f.operationId,kind,preview.entry.previewSha256);
  assert.equal(saved.entry.status,"saved");assert.deepEqual(await readFile(join(f.repository,"a.txt")),before);
  assert.deepEqual(await Promise.all(refs.map(ref=>readFile(ref.split("#sha256=")[0]))),preserved);
  await assert.rejects(lstat(guard),/ENOENT/);await assert.rejects(lstat(lock),/ENOENT/);await assert.rejects(lstat(barrier),/ENOENT/);
  assert.equal((await taskApplicationNativeRecoveryPreview(f.proofs,f.identity,f.operationId,kind,true)).entry.status,"saved");
  const finish=kind==="undo"?await f.proofs.readTaskApplicationUndoReceiptById(recoveryPhaseId(kind,f.operationId,"native-recovery-finish")):await f.proofs.readTaskApplicationReceiptById(recoveryPhaseId(kind,f.operationId,"native-recovery-finish"));assert.ok(finish);
  if(recoveryMode!=="ui-barrier") {
   const completion=JSON.parse(await readFile(finish.receipt.data.completionRef.split("#sha256=")[0],"utf8"));
   assert.equal(JSON.parse(completion.readyFrame).schema,"negi-task-application-native-recovery-ready/2");assert.equal(JSON.parse(completion.finishedFrame).schema,"negi-task-application-native-recovery-finish/2");
   if(recoveryMode==="ui-authorization-loss") {
    const authorizationRef=JSON.parse(completion.finishedFrame).authorizationRef,id=/^task-application:([^#]+)/.exec(authorizationRef)![1];
    const signed=await f.proofs.readTaskApplicationReceiptById(id);assert.ok(signed);
    await unlink(signed.receipt.data.readyRef.split("#sha256=")[0]);
    assert.equal((await observeApplication(f.proofs,f.identity.runId,f.operationId)).status,"held");
    assert.equal((await taskApplicationNativeRecoveryPreview(f.proofs,f.identity,f.operationId,kind,true)).entry.status,"held");
   }
  } else {
   const released=await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId,"released"));assert.ok(released);
   const completion=JSON.parse(await readFile(released.receipt.data.recoveryReleaseRef.split("#sha256=")[0],"utf8"));
   assert.equal(JSON.parse(completion.readyFrame).schema,"negi-task-application-native-recovery-ready/2");
   assert.equal(JSON.parse(completion.finishedFrame).schema,"negi-task-application-native-recovery-finish/2");
  }
  if(recoveryMode==="ui-resume") {
   // Original application recovery used a phase-specific /2 authorization.
   // Reopen its entire chain while recovering a later undo in another host.
   const host=`import {HumanReviewProofStore} from ${url("humanReviewProof.ts")};
    import {captureApplicationUndoPreview} from ${url("taskApplicationUndoPreview.ts")};
    import {confirmTaskApplicationUndo,executeTaskApplicationUndo} from ${url("taskApplicationUndoExecution.ts")};
    import {withTaskApplicationNativeUndoCheckpoint} from ${url("taskApplicationNative.ts")};
    const proofs=await HumanReviewProofStore.openExisting(${JSON.stringify(f.proofs.root)}),runId=${JSON.stringify(f.identity.runId)},operationId=${JSON.stringify(f.operationId)};
    const preview=await captureApplicationUndoPreview(proofs,runId,operationId);if(preview.status!=='ready')throw Error('recovered original undo unavailable');
    const request={proofs,runId,operationId,confirmationId:${JSON.stringify(randomUUID())},previewSha256:preview.previewSha256};await confirmTaskApplicationUndo(request);
    try{await executeTaskApplicationUndo(request,{native:(input,data,run)=>withTaskApplicationNativeUndoCheckpoint(input,data,c=>run({...c,finish:async()=>{throw Error('fixture undo finish unobserved')}}))});throw Error('fault missing')}
    catch(e){if(!String(e).includes('finish unobserved'))throw e}`;
   execFileSync(process.execPath,["--import","tsx","--input-type=module","-e",host],{cwd:fileURLToPath(new URL("..",import.meta.url)),windowsHide:true,encoding:"utf8",timeout:60_000});
   const undoPreview=await taskApplicationNativeRecoveryPreview(f.proofs,f.identity,f.operationId,"undo",true);
   assert.equal(undoPreview.entry.status,"native_recoverable");assert.ok(undoPreview.entry.previewSha256);
   const undone=await recoverTaskApplicationNativeRequest(f.proofs,f.identity,f.operationId,"undo",undoPreview.entry.previewSha256);
   assert.equal(undone.entry.status,"saved");assert.equal(undone.entry.outcome,"rolled_back");
  }
  return;
 }
 if(recoveryMode==="pre-intent-orphan") {
  await assert.rejects(recoverTaskApplicationNative(f.proofs,f.identity.runId,f.operationId,kind,{native}),/orphan/);
  assert.ok(await lstat(guard));assert.ok(await lstat(lock));assert.ok(await lstat(barrier));
  assert.equal(await f.proofs.readTaskApplicationReceiptById(recoveryPhaseId(kind,f.operationId,"native-recovery-intent")),null);
  await assert.rejects(recoverTaskApplicationNative(f.proofs,f.identity.runId,f.operationId,kind),/path unexpectedly exists/);
  assert.ok(await lstat(guard));assert.ok(await lstat(lock));assert.ok(await lstat(barrier));return;
 }
 if(recoveryMode.includes("ack-loss")||recoveryMode==="barrier-ack-drift"||recoveryMode==="ready-mismatch"||recoveryMode==="plan-only-loss"||recoveryMode==="intent-before-release") {
  await assert.rejects(recoverTaskApplicationNative(f.proofs,f.identity.runId,f.operationId,kind,{native}),recoveryMode==="ready-mismatch"?/signed cleanup ready/:/ACK lost/);
  if(recoveryMode==="plan-only-loss"||recoveryMode==="intent-before-release"){assert.ok(await lstat(guard));assert.ok(await lstat(lock))}
  else {await assert.rejects(lstat(guard),/ENOENT/);await assert.rejects(lstat(lock),/ENOENT/)}
  if(recoveryMode==="cleanup-ack-loss"||recoveryMode==="ready-mismatch"||recoveryMode==="intent-before-release")assert.ok(await lstat(barrier));else await assert.rejects(lstat(barrier),/ENOENT/);
  assert.equal((await observeApplication(f.proofs,f.identity.runId,f.operationId)).status,"held");
  if(recoveryMode==="barrier-ack-drift") {
   await writeFile(join(f.repository,"a.txt"),"foreign change after released barrier\n");
   await assert.rejects(recoverTaskApplicationNative(f.proofs,f.identity.runId,f.operationId,kind),/terminal object/);
   assert.equal((await observeApplication(f.proofs,f.identity.runId,f.operationId)).status,"held");
   assert.equal(await readFile(join(f.repository,"a.txt"),"utf8"),"foreign change after released barrier\n");return;
  }
 }
 const trace=join(f.root,"recovery-volumes.txt");
 const restore=separate?simulateSeparateStateVolume(trace,externalGit?"git":"state"):undefined;
 let saved: Awaited<ReturnType<typeof recoverTaskApplicationNative>>;
 try { saved=await recoverTaskApplicationNative(f.proofs,f.identity.runId,f.operationId,kind,{native}); }
 finally { restore?.(); }
 if(separate)
  assert.deepEqual((await readFile(trace,"utf8")).trim().split(/\r?\n/),["recover","recover"]);
 assert.equal(saved.status,kind==="undo"||recoveryMode==="rolled-back"?"rolled_back":"applied");
 assert.equal(saved.resultRef,result.evidenceRef);assert.deepEqual(await readFile(join(f.repository,"a.txt")),before);
 assert.deepEqual(await Promise.all(refs.map(ref=>readFile(ref.split("#sha256=")[0]))),preserved);
 await assert.rejects(lstat(guard),/ENOENT/);await assert.rejects(lstat(lock),/ENOENT/);await assert.rejects(lstat(barrier),/ENOENT/);
 const again=await recoverTaskApplicationNative(f.proofs,f.identity.runId,f.operationId,kind,{native:async()=>{throw Error("must not replay completed recovery")}});
 assert.deepEqual(again,saved);
 if(recoveryMode==="apply") {
  const released=await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId,"released"));assert.ok(released);
  await writeFile(released.receipt.data.recoveryReleaseRef.split("#sha256=")[0],"{}\n");
  assert.equal((await observeApplication(f.proofs,f.identity.runId,f.operationId)).status,"held");
 }
},true,["barrier-ack-drift","pre-intent-orphan","git-identity","target-drift","guard-tamper","terminal-loss","ui-drift","ui-capture-mismatch","ui-authorization-loss","ui-phase-ready-loss","ui-phase-receipt-loss"].includes(recoveryMode)));

for (const volumeMode of ["state", "git"] as const)
test(`native mixed application and undo retain exact added and deleted objects with a simulated separate ${volumeMode} volume`,
  { skip: process.platform !== "win32" }, () => fixture(async f => {
    const trace = join(f.root, "volume-policy.txt"), target = join(f.repository, "a.txt");
    const before = await lstat(target, { bigint: true });
    const common = f.options.capture.manifest.target.commonDirectory, files = f.options.capture.manifest.files;
    const deleteIndex = files.findIndex(file => file.operation === "delete"), addedIndex = files.findIndex(file => file.operation === "add");
    const gitStorage = volumeMode === "state", stateRoot = join(f.proofs.root, "target-applications", f.identity.runId, f.operationId);
    const backup = join(gitStorage ? common : stateRoot, applicationDeleteBackupName(f.operationId, deleteIndex, "delete.bin", gitStorage));
    const quarantine = gitStorage ? join(common, `negi-retained-undo-${f.operationId}-${addedIndex + 1}.bin`) : join(stateRoot, "undo", `undo-added-${addedIndex + 1}.bin`);
    const restore = simulateSeparateStateVolume(trace, volumeMode);
    try {
      const outcome = await executeTaskApplication({ ...f.options, commands: [{ requirement: "fixture accepted bytes",
        program: process.execPath, args: ["-e", "require('node:assert/strict').equal(require('node:fs').readFileSync('a.txt','utf8'),'after\\n')"],
        timeoutMs: 30_000 }] });
      assert.equal(outcome.status, "applied");
      assert.equal((await lstat(backup, { bigint: true })).ino, f.deletedIdentity!.ino);
      assert.equal(await readFile(backup + ":fixture-stream", "utf8"), "original alternate stream\n");
      await assert.rejects(lstat(join(f.repository, "delete.bin")), /ENOENT/);
      const added = await lstat(join(f.repository, "nested/add.txt"), { bigint: true });
      const applied = await lstat(target, { bigint: true });
      assert.equal(applied.ino, before.ino);
      const proofs = await HumanReviewProofStore.openExisting(f.proofs.root);
      const preview = await captureApplicationUndoPreview(proofs, f.identity.runId, f.operationId);
      assert.equal(preview.status, "ready");
      assert.ok(preview.previewSha256);
      const options = { proofs, runId: f.identity.runId, operationId: f.operationId,
        confirmationId: randomUUID(), previewSha256: preview.previewSha256 };
      await confirmTaskApplicationUndo(options);
      assert.equal((await executeTaskApplicationUndo(options)).status, "rolled_back");
      const restored = await lstat(target, { bigint: true });
      assert.equal(restored.ino, before.ino);
      assert.equal(restored.mtimeNs, before.mtimeNs);
      assert.equal(await readFile(target, "utf8"), "before\n");
      await assert.rejects(lstat(backup), /ENOENT/);
      assert.equal((await lstat(join(f.repository, "delete.bin"), { bigint: true })).ino, f.deletedIdentity!.ino);
      assert.equal(await readFile(join(f.repository, "delete.bin:fixture-stream"), "utf8"), "original alternate stream\n");
      await assert.rejects(lstat(join(f.repository, "nested/add.txt")), /ENOENT/);
      assert.equal((await lstat(quarantine, { bigint: true })).ino, added.ino);
      const phases = (await readFile(trace, "utf8")).trim().split(/\r?\n/);
      assert.deepEqual(new Set(phases), new Set(["apply", "inspect", "undo"]));
    } finally {
      restore();
    }
  }, true));

test("external Git checkpoint restores original bytes and identities after a known failed check",
  { skip: process.platform !== "win32" }, () => fixture(async f => {
    const target = join(f.repository, "a.txt"), before = await lstat(target, { bigint: true });
    const restore = simulateSeparateStateVolume(join(f.root, "rollback-volumes.txt"), "git");
    try {
      const outcome = await executeTaskApplication({ ...f.options, commands: [{ requirement: "fixture known failure",
        program: process.execPath, args: ["-e", "process.exit(7)"], timeoutMs: 30_000 }] });
      assert.equal(outcome.status, "rolled_back");
      const after = await lstat(target, { bigint: true });
      assert.equal(after.ino, before.ino);
      assert.equal(await readFile(target, "utf8"), "before\n");
      assert.equal((await lstat(join(f.repository, "delete.bin"), { bigint: true })).ino, f.deletedIdentity!.ino);
      assert.equal(await readFile(join(f.repository, "delete.bin:fixture-stream"), "utf8"), "original alternate stream\n");
      await assert.rejects(lstat(join(f.repository, "nested/add.txt")), /ENOENT/);
    } finally { restore(); }
  }, true));

test("external Git metadata refuses legacy writers and a checkpoint with remote state before mutation",
  { skip: process.platform !== "win32" }, () => fixture(async f => {
    const target = f.options.capture.manifest.target;
    for (const [index, volumeMode] of ["git", "both"].entries()) {
      const stateRoot = join(f.root, "rejected-state-" + index); await mkdir(stateRoot);
      const input = { operationId: randomUUID(), repository: f.repository, gitDirectory: target.gitDirectory,
        commonDirectory: target.commonDirectory, stateRoot, gitPins: [], files: [{ path: "a.txt",
          before: Buffer.from("before\n").toString("base64"), after: Buffer.from("after\n").toString("base64") }] };
      const restore = simulateSeparateStateVolume(join(f.root, "reject-volumes-" + index + ".txt"), volumeMode as "git" | "both");
      try {
        await assert.rejects((index === 0 ? withTaskApplicationNativeEvidence : withTaskApplicationNativeCheckpoint)(input,
          async () => assert.fail("unsupported layout acquired mutation authority")), /native application helper closed|native application preparation/i);
        assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "before\n");
        await assert.rejects(lstat(join(stateRoot, "application.guard.json")), /ENOENT/);
        await assert.rejects(lstat(join(target.commonDirectory, "negi-task-application.lock")), /ENOENT/);
      } finally { restore(); }
    }
  }));

test("native application early helper exit rejects without an unhandled pipe error or mutation",
  { skip: process.platform !== "win32" }, () => fixture(async f => {
    const target = f.options.capture.manifest.target, stateRoot = join(f.root, "early-exit-state"); await mkdir(stateRoot);
    const input = { operationId: randomUUID(), repository: f.repository, gitDirectory: target.gitDirectory,
      commonDirectory: target.commonDirectory, stateRoot, gitPins: [], files: [{ path: "a.txt",
        before: Buffer.from("before\n").toString("base64"), after: Buffer.from("after\n").toString("base64") }] };
    const spawn = childProcess.spawn; let exit: Promise<number | null> | undefined;
    childProcess.spawn = ((command, args, options) => {
      if (command !== "python") return spawn(command, args, options);
      const child = spawn(process.execPath, ["-e", "process.exit(7)"], options);
      exit = new Promise(resolveExit => child.once("close", resolveExit)); return child;
    }) as typeof childProcess.spawn;
    syncBuiltinESMExports();
    try {
      await assert.rejects(withTaskApplicationNativeCheckpoint(input,
        async () => assert.fail("exited helper acquired mutation authority")), /EPIPE|EOF|helper closed/i);
      assert.ok(exit); assert.equal(await exit, 7);
      assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "before\n");
      await assert.rejects(lstat(join(stateRoot, "application.guard.json")), /ENOENT/);
    } finally { childProcess.spawn = spawn; syncBuiltinESMExports(); }
  }));

test("a Git escrow filename collision holds the whole application before any target changes",
  { skip: process.platform !== "win32" }, () => fixture(async f => {
    const manifest = f.options.capture.manifest, index = manifest.files.findIndex(file => file.operation === "delete");
    const collision = join(manifest.target.commonDirectory, applicationDeleteBackupName(f.operationId, index, "delete.bin", true));
    await writeFile(collision, "foreign file\n", { flag: "wx" });
    const restore = simulateSeparateStateVolume(join(f.root, "collision-volume.txt"));
    try { await assert.rejects(executeTaskApplication(f.options), /native application helper closed|native application preparation/i); }
    finally { restore(); }
    assert.equal(await readFile(collision, "utf8"), "foreign file\n");
    assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "before\n");
    assert.equal((await lstat(join(f.repository, "delete.bin"), { bigint: true })).ino, f.deletedIdentity!.ino);
    await assert.rejects(lstat(join(f.repository, "nested/add.txt")), /ENOENT/);
    await assert.rejects(lstat(join(manifest.target.commonDirectory, "negi-task-application.lock")), /ENOENT/);
  }, true));

test("publication recovery preview is read-only, rejects stale scope and saves once from original signed authority", () => fixture(async f => {
  const native = async <T>(input: TaskApplicationNativeInput, run: (control: TaskApplicationNativeEvidenceControl) => Promise<T>) =>
    f.native(input, control => run({ ...control, finish: async onFinished => { await control.finish(onFinished); throw Error("fixture ACK loss"); } }));
  await assert.rejects(executeTaskApplication(f.options, { native, verify: f.verify }), /ACK loss/);
  const before = [...f.order], target = await readFile(join(f.repository, "a.txt")), identity = f.identity;
  const page = await taskApplicationPublicationPage(f.proofs, identity, true);
  assert.equal(page.status, "ready"); assert.equal(page.entries.length, 1);
  const entry = page.entries[0]; assert.equal(entry.status, "recoverable"); assert.ok(entry.previewSha256);
  assert.equal(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "released")), null);
  assert.doesNotMatch(JSON.stringify(page), /evidenceRef|resultRef|journalRef|repository|stateRoot|nativeFinishRef/);
  assert.equal((await taskApplicationPublicationPage(f.proofs, identity, false)).status, "unavailable");
  assert.equal((await taskApplicationPublicationPage(f.proofs, { ...identity, configSha256: "f".repeat(64) }, true)).entries[0].status, "held");
  assert.equal((await taskApplicationPublicationPage(f.proofs, { ...identity, bindingHash: "f".repeat(64) }, true)).entries[0].status, "held");
  await assert.rejects(recoverTaskApplicationPublication(f.proofs, identity, f.operationId, "application", "0".repeat(64)), /fresh preview/);
  await assert.rejects(recoverTaskApplicationPublication(f.proofs, identity, f.operationId, "undo", entry.previewSha256), /fresh preview/);
  const reopened = await HumanReviewProofStore.openExisting(f.proofs.root);
  const [first, concurrent] = await Promise.all([recoverTaskApplicationPublication(reopened, identity, f.operationId, "application", entry.previewSha256),
    recoverTaskApplicationPublication(f.proofs, identity, f.operationId, "application", entry.previewSha256)]);
  assert.equal(first.entry.status, "saved"); assert.equal(concurrent.entry.status, "saved");
  assert.equal((await recoverTaskApplicationPublication(reopened, identity, f.operationId, "application", entry.previewSha256)).entry.status, "saved");
  assert.equal((await taskApplicationPublicationPage(reopened, identity, true)).entries[0].canRecover, false);
  assert.deepEqual(f.order, before); assert.deepEqual(await readFile(join(f.repository, "a.txt")), target);
  const finished = await reopened.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "native-finish")); assert.ok(finished);
  await writeFile(finished.receipt.data.completionRef.split("#sha256=")[0], "{}\n");
  assert.equal((await taskApplicationPublicationPage(reopened, identity, true)).entries[0].status, "held");
}));

test("publication recovery keeps missing finish held and binds application and undo membership across pages", () => fixture(async f => {
  const native = async <T>(input: TaskApplicationNativeInput, run: (control: TaskApplicationNativeEvidenceControl) => Promise<T>) =>
    f.native(input, control => run({ ...control, finish: async () => { throw Error("finish unobserved"); } }));
  await assert.rejects(executeTaskApplication(f.options, { native, verify: f.verify }), /unobserved/);
  const before = [...f.order], page = await taskApplicationPublicationPage(f.proofs, f.identity, true);
  assert.equal(page.entries[0].status, "held"); assert.equal(page.entries[0].previewSha256, null);
  await assert.rejects(recoverTaskApplicationPublication(f.proofs, f.identity, f.operationId, "application", "a".repeat(64)), /fresh preview/);
  await mkdir(join(f.proofs.root, "target-applications", f.identity.runId, f.operationId, "undo"));
  assert.equal((await taskApplicationPublicationPage(f.proofs, f.identity, true, 0, page.catalogSha256!)).status, "held");
  const withUndo = await taskApplicationPublicationPage(f.proofs, f.identity, true);
  assert.notEqual(withUndo.catalogSha256, page.catalogSha256); assert.equal(withUndo.entries.length, 2);
  assert.equal(withUndo.entries[1].kind, "undo"); assert.equal(withUndo.entries[1].status, "held");
  for (let i = 0; i < 10; i++) await mkdir(join(f.proofs.root, "target-applications", f.identity.runId, randomUUID()));
  const first = await taskApplicationPublicationPage(f.proofs, f.identity, true);
  assert.equal(first.nextOffset, 10);
  assert.equal((await taskApplicationPublicationPage(f.proofs, f.identity, true, 10)).status, "held");
  const second = await taskApplicationPublicationPage(f.proofs, f.identity, true, 10, first.catalogSha256!);
  assert.equal(second.status, "ready"); assert.equal(second.nextOffset, null); assert.ok(second.entries.length <= 2);
  assert.equal(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "released")), null);
  assert.deepEqual(f.order, before);
}));

test("application host persists separate confirmation and backups before mutation, result before release", () => fixture(async f => {
  const outcome = await executeTaskApplication(f.options, { native: f.native, verify: f.verify });
  assert.equal(outcome.status, "applied"); assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "after\n");
  assert.ok(f.order.indexOf("recapture") < f.order.indexOf("apply")); assert.ok(f.order.indexOf("verify") < f.order.indexOf("finish"));
  const before = [...f.order]; assert.equal((await executeTaskApplication(f.options, { native: f.native, verify: f.verify })).status, "applied");
  assert.deepEqual(f.order, before); const reopened = await HumanReviewProofStore.openExisting(f.proofs.root);
  assert.equal((await observeApplication(reopened, f.identity.runId, f.operationId)).status, "applied");
}));

test("a known failed check restores the preimage before signing and releasing", () => fixture(async f => {
  const outcome = await executeTaskApplication(f.options, { native: f.native, verify: f.verifyFailed });
  assert.equal(outcome.status, "rolled_back"); assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "before\n");
  assert.ok(f.order.indexOf("verify") < f.order.indexOf("rollback")); assert.ok(f.order.indexOf("rollback") < f.order.indexOf("finish"));
}));

test("a failed verification with foreign edits restores owned bytes and holds the repository", () => fixture(async f => {
  await assert.rejects(executeTaskApplication(f.options, { native: f.native, verify: async () => {
    await writeFile(join(f.repository, "foreign.txt"), "verification side effect\n"); return f.verifyFailed();
  } }), /未保存の変更|復元後/);
  assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "before\n");
  assert.equal(await readFile(join(f.repository, "foreign.txt"), "utf8"), "verification side effect\n");
  assert.ok(f.order.includes("rollback")); assert.ok(!f.order.includes("finish"));
  assert.equal(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "result")), null);
}));

test("an unknown verification exit holds evidence without restore, release, or request replay", () => fixture(async f => {
  await assert.rejects(executeTaskApplication(f.options, { native: f.native, verify: async () => { throw Error("exit unconfirmed"); } }), /exit unconfirmed/);
  assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "after\n"); assert.ok(!f.order.includes("rollback") && !f.order.includes("finish"));
  const before = [...f.order]; assert.equal((await executeTaskApplication(f.options, { native: f.native, verify: f.verify })).status, "held");
  assert.deepEqual(f.order, before);
}));

test("source drift under the acquired guard prevents intent and all mutations", () => fixture(async f => {
  await assert.rejects(executeTaskApplication({ ...f.options, recapture: async () => ({ ...f.options.capture, previewSha256: "f".repeat(64) }) }, { native: f.native, verify: f.verify }), /changed under native guard/);
  assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "before\n"); assert.ok(!f.order.includes("apply"));
  assert.equal(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "intent")), null);
}));

test("invalid fixed verification holds before a reservation, intent or mutation", () => fixture(async f => {
  const command = { requirement: "fixture check", program: process.execPath, args: ["-e", "process.exit(0)"], timeoutMs: 30_000 };
  for (const commands of [[{ ...command, timeoutMs: 0 }], [{ ...command, args: ["invalid\0argument"] }],
    [{ ...command, requirement: "x".repeat(1001) }], [{ ...command, program: " " }]]) {
    await assert.rejects(executeTaskApplication({ ...f.options, commands }, { native: f.native, verify: f.verify }), /fixed verification commands invalid/);
  }
  assert.deepEqual(f.order, []); assert.deepEqual(await applicationOperationIds(f.proofs, f.identity.runId), []);
  assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "before\n");
}));

test("lost release acknowledgement preserves the signed result but observes held and never replays", () => fixture(async f => {
  const native = async <T>(input: TaskApplicationNativeInput, run: (control: TaskApplicationNativeEvidenceControl) => Promise<T>) =>
    f.native(input, control => run({ ...control, finish: async onFinished => { await control.finish(onFinished); throw Error("release acknowledgement lost"); } }));
  await assert.rejects(executeTaskApplication(f.options, { native, verify: f.verify }), /acknowledgement lost/);
  assert.ok(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "result")));
  const before = [...f.order]; assert.equal((await executeTaskApplication(f.options, { native, verify: f.verify })).status, "applied"); assert.deepEqual(f.order, before);
  assert.ok(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "native-finish")));
  const reopened = await HumanReviewProofStore.openExisting(f.proofs.root);
  assert.equal((await reconcileTaskApplicationRelease(reopened, f.identity.runId, f.operationId)).status, "applied");
  assert.equal((await reconcileTaskApplicationRelease(reopened, f.identity.runId, f.operationId)).status, "applied");
  assert.deepEqual(f.order, before);
}));

test("result alone cannot repair release when native finish was never observed", () => fixture(async f => {
  const native = async <T>(input: TaskApplicationNativeInput, run: (control: TaskApplicationNativeEvidenceControl) => Promise<T>) =>
    f.native(input, control => run({ ...control, finish: async () => { throw Error("native finish unobserved"); } }));
  await assert.rejects(executeTaskApplication(f.options, { native, verify: f.verify }), /unobserved/);
  assert.ok(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "result")));
  const before = [...f.order]; assert.equal((await reconcileTaskApplicationRelease(f.proofs, f.identity.runId, f.operationId)).status, "held");
  assert.deepEqual(f.order, before);
  assert.equal(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "native-finish")), null);
  assert.equal(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "released")), null);
}));

for (const missing of ["native-signature", "verification-exit"] as const) test(`release reconciliation keeps ${missing} missing evidence held without replay`, () => fixture(async f => {
  const native = async <T>(input: TaskApplicationNativeInput, run: (control: TaskApplicationNativeEvidenceControl) => Promise<T>) =>
    f.native(input, control => run({ ...control, finish: async onFinished => {
      await control.finish(onFinished); throw Error("fixture release acknowledgement lost"); } }));
  await assert.rejects(executeTaskApplication(f.options, { native, verify: f.verify }), /acknowledgement lost/);
  const finished = await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "native-finish")); assert.ok(finished);
  const completion = await readFile(finished.receipt.data.completionRef.split("#sha256=")[0]);
  if (missing === "native-signature") await unlink(join(f.proofs.root, `task-application-${finished.receipt.id}.json`));
  else {
    const result = await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "result")); assert.ok(result);
    const verification = JSON.parse(await readFile(result.receipt.data.verificationRef.split("#sha256=")[0], "utf8"));
    await unlink(verification.checks[0].exitRef.split("#sha256=")[0]);
  }
  const before = [...f.order], target = await readFile(join(f.repository, "a.txt"));
  const reopened = await HumanReviewProofStore.openExisting(f.proofs.root);
  assert.equal((await reconcileTaskApplicationRelease(reopened, f.identity.runId, f.operationId)).status, "held");
  assert.equal(await reopened.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "released")), null);
  assert.deepEqual(await readFile(finished.receipt.data.completionRef.split("#sha256=")[0]), completion);
  assert.deepEqual(await readFile(join(f.repository, "a.txt")), target); assert.deepEqual(f.order, before);
}));

test("another unresolved operation blocks a new UUID without creating a second writer", () => fixture(async f => {
  await assert.rejects(executeTaskApplication(f.options, { native: f.native, verify: async () => { throw Error("unknown"); } }));
  const before = [...f.order], prior = await readdir(join(f.proofs.root, "target-applications", f.identity.runId));
  await assert.rejects(executeTaskApplication({ ...f.options, operationId: randomUUID() }, { native: f.native, verify: f.verify }), /earlier application is unresolved/);
  assert.deepEqual(f.order, before); assert.deepEqual(await readdir(join(f.proofs.root, "target-applications", f.identity.runId)), prior);
}));

for (const mode of ["apply", "apply-ack-loss", "failed-check", "undo", "undo-ack-loss", "undo-preview-change", "undo-plan-loss", "undo-plan-tamper"] as const) test(`native host ${mode === "apply-ack-loss" ? "application release reconciliation reopens signed native completion in a fresh process" : mode === "undo" ? "explicit undo reopens signed authority and restores original objects" : mode === "undo-ack-loss" ? "explicit undo holds a lost release acknowledgement without replay" : mode === "undo-preview-change" ? "explicit undo rejects target drift after human confirmation before acquisition" : mode.startsWith("undo-plan-") ? "explicit undo rejects signed plan " + mode.slice(10) + " before binding or rollback" : "integration " + (mode === "failed-check" ? "restores after a fixed check fails" : "applies and verifies")}`,
  { skip: process.platform !== "win32" }, () => fixture(async f => {
    const knownFailure = mode === "failed-check";
    assert.equal(f.options.capture.manifest.files.length, 3);
    if (mode === "apply-ack-loss") {
      const native = async <T>(input: TaskApplicationNativeInput, run: (control: TaskApplicationNativeEvidenceControl) => Promise<T>) =>
        withTaskApplicationNativeCheckpoint(input, control => run({ ...control, finish: async onFinished => {
          await control.finish(onFinished); throw Error("fixture application release acknowledgement lost"); } }));
      await assert.rejects(executeTaskApplication(f.options, { native }), /acknowledgement lost/);
      assert.equal((await observeApplication(f.proofs, f.identity.runId, f.operationId)).status, "held");
      const result = await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "result")); assert.ok(result);
      const nativeFinish = await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "native-finish")); assert.ok(nativeFinish);
      const completionPath = nativeFinish.receipt.data.completionRef.split("#sha256=")[0];
      const preserved = await Promise.all([result.receipt.data.journalRef, result.receipt.data.verificationRef, result.receipt.data.postimageRef,
        nativeFinish.receipt.data.completionRef].map(ref => readFile(ref.split("#sha256=")[0])));
      const beforeTarget = await readFile(join(f.repository, "a.txt"));
      const retryOptions = { operationId: f.options.operationId, previewSha256: f.options.previewSha256, configSha256: f.options.configSha256,
        checkout: f.options.checkout, capture: f.options.capture, commands: f.options.commands };
      const recoveryHost = `import { HumanReviewProofStore } from ${JSON.stringify(new URL("../src/server/orchestration/humanReviewProof.ts", import.meta.url).href)};
        import { executeTaskApplication } from ${JSON.stringify(new URL("../src/server/orchestration/taskApplicationExecution.ts", import.meta.url).href)};
        import { taskApplicationPublicationPage,recoverTaskApplicationPublication } from ${JSON.stringify(new URL("../src/server/orchestration/taskApplicationPublicationService.ts", import.meta.url).href)};
        const [root]=process.argv.slice(1);const proofs=await HumanReviewProofStore.openExisting(root);
        const identity=${JSON.stringify(f.identity)},page=await taskApplicationPublicationPage(proofs,identity,true),entry=page.entries.find(e=>e.kind==='application');
        if(entry?.status!=='recoverable')throw Error('original publication preview unavailable');
        if((await recoverTaskApplicationPublication(proofs,identity,entry.operationId,entry.kind,entry.previewSha256)).entry.status!=='saved')throw Error('publication not saved');
        console.log(JSON.stringify(await executeTaskApplication({...${JSON.stringify(retryOptions)},proofs,
          recapture:async()=>{throw Error('must not recapture for replay')},assertSource:async()=>{throw Error('must not write for replay')}},
          {native:async()=>{throw Error('must not start native for replay')},verify:async()=>{throw Error('must not rerun verification')}})));`;
      const recovered = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", recoveryHost,
        f.proofs.root, f.identity.runId, f.operationId], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", windowsHide: true, timeout: 60_000 }));
      assert.equal(recovered.status, "applied"); assert.equal(recovered.resultRef, result.evidenceRef);
      assert.deepEqual(await readFile(join(f.repository, "a.txt")), beforeTarget);
      assert.deepEqual(await Promise.all([result.receipt.data.journalRef, result.receipt.data.verificationRef, result.receipt.data.postimageRef,
        nativeFinish.receipt.data.completionRef].map(ref => readFile(ref.split("#sha256=")[0]))), preserved);
      assert.equal((await executeTaskApplication(f.options, { native: async () => { throw Error("must not replay recovered application"); } })).status, "applied");
      assert.equal((await reconcileTaskApplicationRelease(f.proofs, f.identity.runId, f.operationId)).status, "applied");
      // New releases retain their completion link: altering that artifact must
      // make ordinary observation held, even after a valid recovered release.
      await writeFile(completionPath, "{}\n");
      assert.equal((await observeApplication(f.proofs, f.identity.runId, f.operationId)).status, "held");
      assert.equal((await reconcileTaskApplicationRelease(f.proofs, f.identity.runId, f.operationId)).status, "held");
      assert.deepEqual(await readFile(join(f.repository, "a.txt")), beforeTarget);
      return;
    }
    const outcome = await executeTaskApplication({ ...f.options, commands: [{ requirement: "fixture exact accepted bytes",
      program: process.execPath, args: ["-e", knownFailure ? "process.exit(7)" :
        "const a=require('node:assert/strict'),f=require('node:fs');a.equal(f.readFileSync('a.txt','utf8'),'after\\n');a.equal(f.readFileSync('nested/add.txt','utf8'),'added\\n');a.equal(f.existsSync('delete.bin'),false)"], timeoutMs: 30_000 }] });
    assert.equal(outcome.status, knownFailure ? "rolled_back" : "applied");
    assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), knownFailure ? "before\n" : "after\n");
    if (knownFailure) {
      const restored = await lstat(join(f.repository, "delete.bin"), { bigint: true });
      assert.equal(restored.dev, f.deletedIdentity!.dev); assert.equal(restored.ino, f.deletedIdentity!.ino);
      assert.deepEqual(await readFile(join(f.repository, "delete.bin")), Buffer.from([1, 3, 0, 255]));
      assert.equal(await readFile(join(f.repository, "delete.bin:fixture-stream"), "utf8"), "original alternate stream\n");
      await assert.rejects(lstat(join(f.repository, "nested")), /ENOENT/);
    } else {
      await assert.rejects(lstat(join(f.repository, "delete.bin")), /ENOENT/);
      assert.equal(await readFile(join(f.repository, "nested/add.txt"), "utf8"), "added\n");
    }
    const result = await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "result"));
    assert.ok(result); const ref = result.receipt.data.verificationRef;
    const verification = JSON.parse(await readFile(ref.slice(0, ref.lastIndexOf("#sha256=")), "utf8"));
    assert.equal(verification.checks.length, 2); assert.ok(verification.checks.every((c: { identity: { schema: string } }) => c.identity.schema === "negi-windows-job/2"));
    assert.equal(await f.proofs.readTaskApplicationReceiptById(applicationPhaseId(f.operationId, "intent")) !== null, true);
    const reopened = await HumanReviewProofStore.openExisting(f.proofs.root);
    if (knownFailure) {
      assert.equal((await captureApplicationUndoPreview(reopened, f.identity.runId, f.operationId)).status, "unavailable");
    } else {
      const freshHost = `import { HumanReviewProofStore } from ${JSON.stringify(new URL("../src/server/orchestration/humanReviewProof.ts", import.meta.url).href)};
        import { captureApplicationUndoPreview } from ${JSON.stringify(new URL("../src/server/orchestration/taskApplicationUndoPreview.ts", import.meta.url).href)};
        const [root,runId,operationId]=process.argv.slice(1);
        console.log(JSON.stringify(await captureApplicationUndoPreview(await HumanReviewProofStore.openExisting(root),runId,operationId)));`;
      const fresh = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", freshHost, f.proofs.root, f.identity.runId, f.operationId],
        { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", windowsHide: true, timeout: 60_000 }));
      assert.equal(fresh.status, "ready"); assert.equal(fresh.canRollback, false); assert.equal(fresh.plan.removeDirectories, false);
      assert.match(fresh.previewSha256, /^[a-f0-9]{64}$/);
      const samePreview = await captureApplicationUndoPreview(reopened, f.identity.runId, f.operationId);
      assert.equal(samePreview.previewSha256, fresh.previewSha256);
      const intent = await readApplicationIntent(reopened, f.identity.runId, f.operationId); assert.ok(intent);
      const index = intent.manifest.files.findIndex(file => file.operation === "delete");
      const backup = join(intent.root, applicationDeleteBackupName(f.operationId, index, "delete.bin"));
      if (mode === "apply") {
        await writeFile(backup + ":foreign-undo-stream", "keep foreign ADS\n");
        const drift = await captureApplicationUndoPreview(reopened, f.identity.runId, f.operationId);
        assert.equal(drift.status, "held"); assert.equal(drift.canRollback, false); assert.equal(drift.previewSha256, null);
        assert.equal(await readFile(backup + ":foreign-undo-stream", "utf8"), "keep foreign ADS\n");
        assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "after\n");
        return;
      }
      const undoPreview = await captureApplicationUndoPreview(reopened, f.identity.runId, f.operationId);
      assert.equal(undoPreview.previewSha256, fresh.previewSha256);
      const confirmationId = randomUUID();
      const undoOptions = { proofs: reopened, runId: f.identity.runId, operationId: f.operationId, confirmationId, previewSha256: undoPreview.previewSha256! };
      await assert.rejects(executeTaskApplicationUndo(undoOptions), /human undo confirmation/);
      const originalRefs = ["manifestRef", "bundleRef"].map(key => intent.receipt.data[key]);
      const originalBytes = await Promise.all(originalRefs.map(reference => readFile(reference.slice(0, reference.lastIndexOf("#sha256=")))));
      await confirmTaskApplicationUndo(undoOptions);
      if (mode === "undo-preview-change") {
        await utimes(join(f.repository, "a.txt"), new Date(), new Date(1));
        await assert.rejects(executeTaskApplicationUndo(undoOptions, { native: async () => { throw Error("must not acquire a changed target"); } }), /preview changed/);
        await assert.rejects(lstat(join(intent.root, "undo")), /ENOENT/);
        assert.equal(await reopened.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(f.operationId, "intent")), null);
        assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "after\n");
        assert.equal((await lstat(join(f.repository, "a.txt"))).mtimeMs, 1);
        assert.equal(await readFile(backup + ":fixture-stream", "utf8"), "original alternate stream\n");
        return;
      }
      const undoHost = `import { HumanReviewProofStore } from ${JSON.stringify(new URL("../src/server/orchestration/humanReviewProof.ts", import.meta.url).href)};
        import {unlink,writeFile} from 'node:fs/promises';
        import { executeTaskApplicationUndo } from ${JSON.stringify(new URL("../src/server/orchestration/taskApplicationUndoExecution.ts", import.meta.url).href)};
        import { withTaskApplicationNativeUndoCheckpoint } from ${JSON.stringify(new URL("../src/server/orchestration/taskApplicationNative.ts", import.meta.url).href)};
        import { observeApplicationUndo } from ${JSON.stringify(new URL("../src/server/orchestration/taskApplicationUndoStore.ts", import.meta.url).href)};
        const [root,runId,operationId,confirmationId,previewSha256,mode]=process.argv.slice(1);
        const proofs=await HumanReviewProofStore.openExisting(root);
        let bindCalls=0,rollbackCalls=0,finishCalls=0;
        if(mode.startsWith('undo-plan-')) {
          const create=proofs.createTaskApplicationUndoReceipt.bind(proofs);
          proofs.createTaskApplicationUndoReceipt=async(...args)=>{
            const signed=await create(...args);
            if(args[0].action==='intent') {
              const path=signed.receipt.data.planRef.split('#sha256=')[0];
              if(mode==='undo-plan-loss')await unlink(path);else await writeFile(path,'{}\\n');
            }
            return signed;
          };
        }
        let result;
        try { result=await executeTaskApplicationUndo({proofs,runId,operationId,confirmationId,previewSha256},mode==='undo-ack-loss'?{
          native:(input,undo,run)=>withTaskApplicationNativeUndoCheckpoint(input,undo,control=>run({...control,finish:async(onFinished)=>{
            await control.finish(onFinished);throw Error('fixture undo release acknowledgement lost');}}))}:mode.startsWith('undo-plan-')?{
          native:(input,undo,run)=>withTaskApplicationNativeUndoCheckpoint(input,undo,control=>run({...control,
            bindIntent:async(...args)=>{bindCalls++;return control.bindIntent(...args);},
            rollback:async()=>{rollbackCalls++;return control.rollback();},
            finish:async(...args)=>{finishCalls++;return control.finish(...args);}}))}:{}); }
        catch(error) { if(mode.startsWith('undo-plan-')) {
            if(!/ENOENT|application artifact changed/.test(String(error)))throw error;
          } else if(mode!=='undo-ack-loss'||!String(error).includes('acknowledgement lost'))throw error;
          result=await observeApplicationUndo(proofs,runId,operationId); }
        console.log(JSON.stringify(mode.startsWith('undo-plan-')?{...result,bindCalls,rollbackCalls,finishCalls}:result));`;
      const undone = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", undoHost, f.proofs.root,
        f.identity.runId, f.operationId, confirmationId, undoOptions.previewSha256, mode],
        { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", windowsHide: true, timeout: 60_000 }));
      if (mode.startsWith("undo-plan-")) {
        assert.equal(undone.status, "held");
        assert.equal(undone.bindCalls, 0); assert.equal(undone.rollbackCalls, 0); assert.equal(undone.finishCalls, 0);
        assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "after\n");
        assert.equal(await readFile(join(f.repository, "nested/add.txt"), "utf8"), "added\n");
        await assert.rejects(lstat(join(f.repository, "delete.bin")), /ENOENT/);
        assert.equal(await readFile(backup + ":fixture-stream", "utf8"), "original alternate stream\n");
        const undoRoot = join(intent.root, "undo");
        assert.ok(await lstat(join(undoRoot, "application.guard.json")));
        const rows = (await readFile(join(undoRoot, "application.journal.jsonl"), "utf8")).trimEnd().split("\n").map(row => JSON.parse(row));
        assert.deepEqual(rows.map(row => row.phase), ["acquired", "undo-bound"]);
        assert.ok(await reopened.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(f.operationId, "native-ready")));
        assert.ok(await reopened.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(f.operationId, "intent")));
        assert.equal(await reopened.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(f.operationId, "result")), null);
        assert.equal(await reopened.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(f.operationId, "released")), null);
        assert.deepEqual(await Promise.all(originalRefs.map(reference => readFile(reference.slice(0, reference.lastIndexOf("#sha256="))))), originalBytes);
        return;
      }
      const expectedUndoStatus = mode === "undo-ack-loss" ? "held" : "rolled_back";
      assert.equal(undone.status, expectedUndoStatus); assert.equal(undone.canRollback, false);
      assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "before\n");
      assert.deepEqual(await readFile(join(f.repository, "delete.bin")), Buffer.from([1, 3, 0, 255]));
      assert.equal(await readFile(join(f.repository, "delete.bin:fixture-stream"), "utf8"), "original alternate stream\n");
      assert.equal((await lstat(join(f.repository, "delete.bin"), { bigint: true })).ino, f.deletedIdentity!.ino);
      await assert.rejects(lstat(join(f.repository, "nested/add.txt")), /ENOENT/);
      assert.ok((await lstat(join(f.repository, "nested"))).isDirectory());
      const undoRoot = join(intent.root, "undo");
      const quarantine = JSON.parse(await readFile(join(undoRoot, "undo-quarantine.json"), "utf8"));
      assert.equal(quarantine.files.length, 1);
      assert.equal(await readFile(join(undoRoot, quarantine.files[0].name), "utf8"), "added\n");
      assert.equal((await observeApplicationUndo(reopened, f.identity.runId, f.operationId)).status, expectedUndoStatus);
      if (mode !== "undo-ack-loss") assert.equal((await executeTaskApplicationUndo(undoOptions, { native: async () => { throw Error("must not replay undo"); } })).status, expectedUndoStatus);
      assert.equal(await reopened.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(f.operationId, "released")) !== null, mode !== "undo-ack-loss");
      assert.ok(await reopened.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(f.operationId, "result")));
      assert.deepEqual(await Promise.all(originalRefs.map(reference => readFile(reference.slice(0, reference.lastIndexOf("#sha256="))))), originalBytes);
      if (mode === "undo-ack-loss") {
        const signedUndo = await reopened.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(f.operationId, "result")); assert.ok(signedUndo);
        const nativeFinish = await reopened.readTaskApplicationUndoReceiptById(applicationUndoPhaseId(f.operationId, "native-finish")); assert.ok(nativeFinish);
        const refs = [signedUndo.receipt.data.journalRef, signedUndo.receipt.data.objectStateRef, signedUndo.receipt.data.postimageRef,
          signedUndo.receipt.data.quarantineRef, nativeFinish.receipt.data.completionRef];
        const preserved = await Promise.all(refs.map(ref => readFile(ref.split("#sha256=")[0])));
        const recoveryHost = `import { HumanReviewProofStore } from ${JSON.stringify(new URL("../src/server/orchestration/humanReviewProof.ts", import.meta.url).href)};
          import { executeTaskApplicationUndo } from ${JSON.stringify(new URL("../src/server/orchestration/taskApplicationUndoExecution.ts", import.meta.url).href)};
          import { taskApplicationPublicationPage,recoverTaskApplicationPublication } from ${JSON.stringify(new URL("../src/server/orchestration/taskApplicationPublicationService.ts", import.meta.url).href)};
          const [root,runId,operationId,confirmationId,previewSha256]=process.argv.slice(1);const proofs=await HumanReviewProofStore.openExisting(root);
          const identity=${JSON.stringify(f.identity)},page=await taskApplicationPublicationPage(proofs,identity,true),entry=page.entries.find(e=>e.kind==='undo');
          if(entry?.status!=='recoverable')throw Error('original undo publication preview unavailable');
          const publication=await recoverTaskApplicationPublication(proofs,identity,operationId,'undo',entry.previewSha256);
          const repeated=await recoverTaskApplicationPublication(proofs,identity,operationId,'undo',entry.previewSha256);
          if(publication.entry.status!=='saved'||repeated.entry.status!=='saved')throw Error('undo publication not saved');
          const options={proofs,runId,operationId,confirmationId,previewSha256},dependencies={native:async()=>{throw Error('must not replay undo')}};
          const first=await executeTaskApplicationUndo(options,dependencies);const second=await executeTaskApplicationUndo(options,dependencies);
          console.log(JSON.stringify({first,second}));`;
        const recovered = JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", recoveryHost,
          f.proofs.root, f.identity.runId, f.operationId, confirmationId, undoOptions.previewSha256], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", windowsHide: true, timeout: 60_000 }));
        assert.equal(recovered.first.status, "rolled_back"); assert.deepEqual(recovered.second, recovered.first);
        assert.equal(recovered.first.resultRef, signedUndo.evidenceRef);
        assert.deepEqual(await Promise.all(refs.map(ref => readFile(ref.split("#sha256=")[0]))), preserved);
        assert.equal((await executeTaskApplicationUndo(undoOptions, { native: async () => { throw Error("must not replay recovered undo"); } })).status, "rolled_back");
        assert.equal(await readFile(join(f.repository, "a.txt"), "utf8"), "before\n");
        assert.equal(await readFile(join(undoRoot, quarantine.files[0].name), "utf8"), "added\n");
      }
    }
  }, true, mode.startsWith("undo-plan-")));
