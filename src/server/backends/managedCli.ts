import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import type { BackendId } from "./types.ts";

export function stableVersion(value: string) {
  return /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value);
}

// Construct the path from a version, never a command line or path in the pointer.
export function managedEntry(root: string, id: BackendId, version: string) {
  if (!isAbsolute(root) || !stableVersion(version)) throw Error("Invalid CLI release");
  const modules = join(root, id + "-" + version, "node_modules");
  const { platform, arch } = process;
  const suffix = platform === "win32" ? ".exe" : "";
  if (id === "gemini") return join(modules, "@google/gemini-cli/bundle/gemini.js");
  if (id === "claude") return join(modules, "@anthropic-ai", "claude-code-" + platform + "-" + arch, "claude" + suffix);
  const target = platform === "win32" ? "pc-windows-msvc" : platform === "linux" ? "unknown-linux-musl" : "apple-darwin";
  if (!["win32","linux","darwin"].includes(platform) || !["arm64","x64"].includes(arch)) throw Error("Unsupported host");
  return join(modules, "@openai", "codex-" + platform + "-" + arch, "vendor",
    (arch === "arm64" ? "aarch64-" : "x86_64-") + target, "bin", "codex" + suffix);
}

export async function managedCodex(root: string) {
  if (!isAbsolute(root) || await realpath(root) !== resolve(root)) throw Error("Invalid CLI store");
  const version = await readFile(join(root,"codex.version"),"utf8");
  const executable = managedEntry(root,"codex",version);
  if (await realpath(executable) !== executable) throw Error("Unexpected CLI alias");
  return {version,executable};
}
