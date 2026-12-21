// Shared mechanical verification of a configured checkout. Commands are trusted
// startup configuration; neither browser input nor model output supplies them.
import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { appServerChildEnv } from "../master/appServerProcess.ts";
import { changedGitPaths, pathsOutsideScope } from "./vaultTaskContract.ts";
import type { VerificationCommand } from "./vaultRunConfig.ts";
import { WindowsProcessTree, resolveWindowsCommand } from "../master/windowsProcessTree.ts";
import { TaskExecutionOwner } from "./taskExecutionOwner.ts";

const exec = promisify(execFile);
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
class UncertainProcessTree extends Error {}
// The receipt needs digests, never a second copy of the verification logs.
// Count raw bytes across both pipes, independent of OS and chunk boundaries.
function observeCheck(child: { stdout: Readable; stderr: Readable }, timeoutMs: number,
  terminate: () => void, signal?: AbortSignal) {
  const stdout = createHash("sha256"), stderr = createHash("sha256");
  let bytes = 0, interrupted = false;
  const stop = () => {
    if (interrupted) return;
    interrupted = true;
    terminate();
  };
  const collect = (digest: typeof stdout) => (chunk: Buffer | string) => {
    if (interrupted) return;
    bytes += Buffer.byteLength(chunk);
    if (bytes > 1_000_000) return stop();
    digest.update(chunk);
  };
  child.stdout.on("data", collect(stdout));
  child.stderr.on("data", collect(stderr));
  child.stdout.on("error", stop);
  child.stderr.on("error", stop);
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted) stop();
  return {
    finish(success: boolean) {
      return { passed: success && !interrupted, outputSha256: stdout.digest("hex"), stderrSha256: stderr.digest("hex") };
    },
    close() { clearTimeout(timer); signal?.removeEventListener("abort", stop); },
  };
}

async function linuxCheck(command: VerificationCommand, checkout: string, owner: TaskExecutionOwner,
  index: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const role = `verification-${index}` as const;
  const helper = fileURLToPath(new URL(import.meta.url.endsWith(".ts")
    ? "../../../scripts/negi_linux_verification.py" : "../../../../scripts/negi_linux_verification.py", import.meta.url));
  try {
    await owner.launching(role);
    const child = spawn("/usr/bin/python3", ["-I", "-S", helper, command.program, ...command.args],
      { cwd: checkout, env: appServerChildEnv(), stdio: ["pipe", "pipe", "pipe"] });
    // Never infer termination from a PID disappearing. Only the original
    // supervisor can report that all its adopted descendants have been reaped.
    let deadline: NodeJS.Timeout | undefined;
    const stop = () => {
      child.stdin.end();
      deadline ??= setTimeout(() => child.kill("SIGKILL"), 10_000);
    };
    const closed = new Promise<number | null>(resolve => {
      child.once("error", () => resolve(null));
      child.once("exit", code => {
        // A lost supervisor may leave inherited output pipes open.
        if (code !== 40 && code !== 41) {
          child.stdout.destroy();
          child.stderr.destroy();
          resolve(null);
        }
      });
      child.once("close", resolve);
    });
    child.stdin.on("error", stop);
    const observation = observeCheck(child, command.timeoutMs, stop, signal);
    try {
      if (!child.pid) throw Error("Linux supervisor did not start");
      await owner.started(role, child.pid);
      if (!child.stdin.writableEnded && !signal?.aborted) child.stdin.write("G");
      const code = await closed;
      if (code !== 40 && code !== 41) throw Error("Missing Linux termination receipt");
      await owner.exited(role, child.pid);
      const result = observation.finish(code === 40);
      return result.passed ? result : { passed: false, outputSha256: null, stderrSha256: null };
    } finally {
      observation.close();
      child.stdin.end();
      clearTimeout(deadline);
    }
  } catch {
    throw new UncertainProcessTree("Linux verification process ownership or exit unconfirmed");
  }
}

async function localCheck(command: VerificationCommand, checkout: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const child = spawn(command.program, command.args, {
    cwd: checkout, env: appServerChildEnv(), stdio: ["ignore", "pipe", "pipe"],
  });
  // Direct child only. This is not a process-tree receipt for native admission.
  let failed = false;
  child.on("error", () => { failed = true; });
  const closed = new Promise<number | null>(resolve => child.once("close", resolve));
  const observation = observeCheck(child, command.timeoutMs, () => {
    child.kill("SIGKILL");
    // A descendant can keep inherited pipes open after the direct child exits.
    child.stdout.destroy();
    child.stderr.destroy();
  }, signal);
  try {
    const code = await closed;
    const result = observation.finish(code === 0 && !failed);
    return result.passed ? result : { passed: false, outputSha256: null, stderrSha256: null };
  } finally { observation.close(); }
}

async function containedCheck(command:VerificationCommand,checkout:string,owner:TaskExecutionOwner,index:number,signal?:AbortSignal){
  if(signal?.aborted)return {passed:false,outputSha256:hash(""),stderrSha256:hash("")};
  const role=`verification-${index}` as const,env=appServerChildEnv();
  const executable=await resolveWindowsCommand(command.program,checkout,env);
  await owner.launching(role);
  let tree:WindowsProcessTree|undefined;
  try{tree=await WindowsProcessTree.launch({executable,args:command.args,cwd:checkout,env,trustedRoot:owner.processTreeRoot});
    await owner.started(role,tree.identity.rootPid,tree.identity);
  }catch{try{await tree?.stop()}catch{/* keep an unconfirmed guard */}throw new UncertainProcessTree("Verification process containment startup unconfirmed")}
  const observation = observeCheck(tree.child, command.timeoutMs, () => { void tree.stop().catch(() => {}); }, signal);
  try{const result=await tree.exited;if(!result.receipt)throw new UncertainProcessTree("Verification process tree exit unconfirmed");
    await owner.exited(role,tree.identity.rootPid,result.receipt);
    return observation.finish(result.receipt.rootCode===0);
  }finally{observation.close()}
}
interface CheckoutVerificationOptions {
  runId: string; checkout: string; outputDir: string; baseSha: string;
  allowedPaths: string[]; requiredVerification: string[]; commands: VerificationCommand[];
  processOwner?:TaskExecutionOwner;
  /** Explicit research mode; legacy/write callers still require a diff. */
  taskMode?: "read_only_research" | "integration_resolution";
}
export async function verifyConfiguredCheckout(options:CheckoutVerificationOptions, signal?: AbortSignal, outputName = "verification.json") {
  if (outputName !== "command-verification.json" && !/^verification(?:-r[1-9][0-9]?)?\.json$/.test(outputName)) throw Error("Verification output name invalid");
  // Revision/integration callers have distinct scheduler leases. Each gets an
  // immutable owner epoch; they must not silently reuse the main Task's owner.
  const localOwner=(process.platform==="win32"||process.platform==="linux")&&!options.processOwner?await TaskExecutionOwner.acquire(
    join(options.outputDir,"verification-owners",outputName),options.runId,
    hash(JSON.stringify({runId:options.runId,checkout:options.checkout,baseSha:options.baseSha,
      allowedPaths:options.allowedPaths,requiredVerification:options.requiredVerification,commands:options.commands,
      ...(options.taskMode?{taskMode:options.taskMode}:{})})),
    `${options.runId}:${outputName}:verification`):undefined;
  try{const result=await verifyOwnedCheckout({...options,processOwner:options.processOwner??localOwner},signal,outputName);
    await localOwner?.finish();return result;
  }catch(error){await localOwner?.hold();throw error}
}
async function verifyOwnedCheckout(options:CheckoutVerificationOptions,signal:AbortSignal|undefined,outputName:string){
  const research=options.taskMode==="read_only_research";
  const cleanAtStart=!research||(!changedGitPaths(options.checkout).length&&
    !(await exec("git",["status","--porcelain","--untracked-files=all"],{cwd:options.checkout,windowsHide:true,env:appServerChildEnv()})).stdout.trim());
  const checks = [];
  const commands=[...options.commands,{ requirement: "git diff --check", program: "git", args: ["diff", "--check"], timeoutMs: 30_000 }];
  for (const [index,command] of commands.entries()) {
    try {
      const result = options.processOwner && process.platform === "win32"
        ? await containedCheck(command, options.checkout, options.processOwner, index, signal)
        : options.processOwner && process.platform === "linux"
          ? await linuxCheck(command, options.checkout, options.processOwner, index, signal)
          : await localCheck(command, options.checkout, signal);
      checks.push({ requirement: command.requirement, program: command.program, args: command.args, ...result });
    } catch(error) {
      if(error instanceof UncertainProcessTree)throw error;
      checks.push({ requirement: command.requirement, program: command.program, args: command.args,
        passed: false, outputSha256: null, stderrSha256: null });
    }
  }
  const paths = changedGitPaths(options.checkout), foreign = pathsOutsideScope(paths, options.allowedPaths);
  const head = (await exec("git", ["rev-parse", "HEAD"], { cwd: options.checkout, windowsHide: true, env: appServerChildEnv() })).stdout.trim();
  const baseMatches = head.toLowerCase() === options.baseSha.toLowerCase();
  const cleanAtEnd=!research||(!paths.length&&
    !(await exec("git",["status","--porcelain","--untracked-files=all"],{cwd:options.checkout,windowsHide:true,env:appServerChildEnv()})).stdout.trim());
  const passed = !signal?.aborted && (research ? cleanAtStart&&cleanAtEnd : paths.length > 0) &&
    !foreign.length && baseMatches && checks.every(c => c.passed);
  const bytes = Buffer.from(JSON.stringify({ runId: options.runId, baseSha: options.baseSha,
    baseMatches, changedPaths: paths, outsideScope: foreign, requiredVerification: options.requiredVerification,
    checks, stoppedDuringVerification: signal?.aborted ?? false, mechanicalChecksPassed: passed, humanAcceptance: null,
    ...(research?{taskMode:"read_only_research",cleanAtStart,cleanAtEnd}:{}),
    ...(options.processOwner?{processOwnership:{directory:options.processOwner.root,scope:process.platform==="linux"
      ?"Linux subreaper descendants; external brokers are not contained":"Windows Job membership; external brokers are not contained"}}:{}),
    note: "Command exit status and path scope only; human review must assess the Task acceptance criteria." }, null, 2) + "\n");
  const path = join(options.outputDir, outputName), file = await open(path, "wx");
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
  return { outcome: passed ? "passed" as const : "failed" as const, evidenceRef: `${path}#sha256=${hash(bytes)}` };
}
