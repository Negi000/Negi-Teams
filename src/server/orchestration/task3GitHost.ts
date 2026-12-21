// Local Git execution for Task3. No OS-specific shell or caller-selected executable.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { availableParallelism, devNull, totalmem } from "node:os";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { masterStorageChildEnv } from "./masterStorageGuard.ts";

// Reserve CPU for Core and Navi on small hosts. A cgroup may be smaller than the machine.
export function task3GitLimits(memory: number, constrained: number, cpus: number) {
  const small = Math.min(memory, constrained || Infinity) <= 8 * 1024 ** 3 || cpus <= 4;
  return Object.freeze({ fileReads: small ? 2 : 4, packThreads: small ? 1 : 2 });
}
export const task3HostLimits = task3GitLimits(totalmem(), process.constrainedMemory(), availableParallelism());

function gitEnvironment(readHostConfig = false): NodeJS.ProcessEnv {
  const env = { ...masterStorageChildEnv() };
  for (const name of Object.keys(env)) if (name.toUpperCase().startsWith("GIT_")) delete env[name];
  if (!readHostConfig) {
    env.GIT_CONFIG_NOSYSTEM = "1";
    // Git for Windows rejects the Node device path for the null device.
    env.GIT_CONFIG_GLOBAL = process.platform === "win32" ? "NUL" : devNull;
  }
  env.GIT_OPTIONAL_LOCKS = "0";
  env.GIT_NO_LAZY_FETCH = "1";
  env.GIT_TERMINAL_PROMPT = "0";
  return env;
}

function gitArguments(cwd: string, args: readonly string[], hooksRoot?: string): string[] {
  // Older Git treats the string "false" as a hook path. Empty disables both forms.
  const result = [
    "--no-replace-objects", "--literal-pathspecs", "--no-optional-locks",
    "-c", "core.fsmonitor=",
    "-c", "core.sparseCheckout=false",
    "-c", "index.sparse=false",
    "-c", "submodule.recurse=false",
    "-c", "protocol.allow=never",
    "-c", "gc.auto=0",
    "-c", "maintenance.auto=false",
  ];
  if (hooksRoot !== undefined) result.push("-c", "core.hooksPath=" + hooksRoot);
  result.push("-C", cwd, ...args);
  return result;
}

export function spawnTask3Git(cwd: string, args: readonly string[], hooksRoot?: string, readHostConfig = false) {
  if (readHostConfig && !(args[0] === "config" && args.includes("--get-regexp")))
    throw Error("Task3 Git: host Git config is query-only");
  return spawn("git", gitArguments(cwd, args, hooksRoot), {
    cwd, env: gitEnvironment(readHostConfig), windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
}

// Keep the approved snapshot in transit under pipe backpressure. No temporary
// pack file, whole-pack Buffer.concat, or unbounded stdout/stderr capture.
export async function transferTask3Pack(repository: string, destination: string, hooksRoot: string,
  ids: readonly string[], maxBytes: number, timeoutMs: number): Promise<void> {
  const children: ChildProcessWithoutNullStreams[] = [];
  const closed: Promise<void>[] = [];
  let failure: Error | undefined;
  function fail(message: string) {
    if (failure) return;
    failure = Error("Task3 Git: " + message);
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  }
  function start(cwd: string, args: string[]) {
    const child = spawnTask3Git(cwd, args, hooksRoot);
    children.push(child);
    const name = args[0];
    child.on("error", () => fail("could not start " + name));
    child.stdin.on("error", () => fail("Git input failed"));
    let diagnostics = 0;
    child.stderr.on("error", () => fail(name + " error pipe failed"));
    child.stderr.on("data", (chunk: Buffer) => {
      diagnostics += chunk.length;
      if (diagnostics > 64 * 1024) fail(name + " error output exceeds bound");
    });
    closed.push(new Promise<void>(resolve => child.once("close", code => {
      if (code !== 0) fail(name + " failed");
      resolve();
    })));
    return child;
  }
  const timer = setTimeout(() => fail("pack transfer timed out"), timeoutMs);
  try {
    const threads = "--threads=" + task3HostLimits.packThreads;
    const source = start(repository, ["pack-objects", "--stdout", "--no-reuse-delta", "--no-reuse-object",
      "--window=0", "--depth=0", threads]);
    const sink = start(destination, ["index-pack", "--stdin", "--no-rev-index", threads]);
    let output = 0, bytes = 0;
    sink.stdout.on("error", () => fail("index-pack output failed"));
    sink.stdout.on("data", (chunk: Buffer) => {
      output += chunk.length;
      if (output > 64 * 1024) fail("index-pack output exceeds bound");
    });
    const bound = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          fail("Git output exceeds bound");
          done(failure);
        } else done(null, chunk);
      },
    });
    const transfer = pipeline(source.stdout, bound, sink.stdin).catch(() => fail("pack transfer failed"));
    source.stdin.end(ids.join("\n") + "\n");
    await transfer;
  } catch {
    fail("could not transfer Git pack");
  } finally {
    await Promise.all(closed);
    clearTimeout(timer);
  }
  if (failure) throw failure;
}
