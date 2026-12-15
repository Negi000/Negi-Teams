import { lstatSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

let packaged: { release: string; state: string; dotenv: string; config: string; pinWorkspace: boolean } | undefined;
const identity = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
const local = (path: string) => isAbsolute(path) && (process.platform !== "win32" ||
  /^[a-z]:[\\/]/i.test(path) && !path.slice(2).includes(":"));

function within(root: string, candidate: string) {
  const path = relative(identity(root), identity(candidate));
  return !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep);
}

function info(path: string) {
  try { return lstatSync(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}

function assertCanonicalDirectory(path: string) {
  if (!info(path)?.isDirectory() || identity(realpathSync(path)) !== identity(path)) {
    throw Error("Core state needs a canonical local directory.");
  }
}

/** Set once by the compiled launcher before any configuration or server imports. */
export function preparePackagedCoreState(applicationRoot: string, pinnedStateRoot?: string, pinWorkspace = false) {
  const release = resolve(applicationRoot), manifest = info(join(release, "core-release.json"));
  if (!manifest) {
    if (pinnedStateRoot !== undefined) throw Error("A pinned Core state requires a packaged release.");
    return;
  }
  if (!manifest.isFile() || manifest.nlink !== 1) throw Error("Core release manifest must be a local file.");
  assertCanonicalDirectory(release);
  const explicit = pinnedStateRoot ?? process.env.NEGI_CORE_STATE_ROOT;
  if (explicit !== undefined && !local(explicit)) {
    throw Error(`${pinnedStateRoot === undefined ? "NEGI_CORE_STATE_ROOT" : "--state-root"} must be an absolute local path.`);
  }
  const state = resolve(explicit ?? release + ".state");
  if (within(release, state) || within(state, release)) throw Error("Core state and the release must be separate directories.");
  const legacy = join(release, ".ebi-team");
  if (explicit === undefined && info(legacy)) {
    assertCanonicalDirectory(legacy);
    if (readdirSync(legacy).some(name => name !== "account-cleanup")) {
      throw Error("Legacy Core state is present. Preserve it in a separate directory and set NEGI_CORE_STATE_ROOT.");
    }
  }
  assertCanonicalDirectory(dirname(state));
  if (pinnedStateRoot === undefined) {
    try { mkdirSync(state, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  assertCanonicalDirectory(state);
  const configuration = (name: string) => {
    const original = join(process.cwd(), name);
    return pinnedStateRoot === undefined && info(original) ? original : join(state, name);
  };
  packaged = { release, state, dotenv: configuration(".env"), config: configuration("ebi-team.config.json"), pinWorkspace };
}

export function coreStateDirectory(base = process.cwd()) {
  return packaged?.state ?? join(base, ".ebi-team");
}

export function coreConfigurationPath(name: ".env" | "ebi-team.config.json") {
  return (name === ".env" ? packaged?.dotenv : packaged?.config) ?? join(process.cwd(), name);
}

/** Reject aliases and explicit paths that could modify the installed payload. */
export function coreOutputPath(path: string) {
  if (!packaged) return path;
  const target = resolve(path);
  if (!local(target)) throw Error("Core output needs a local volume.");
  if (within(packaged.release, target) || within(target, packaged.release)) throw Error("Core output must stay outside the release.");
  for (let current = target; ; current = dirname(current)) {
    const entry = info(current);
    if (!entry) {
      if (dirname(current) === current) throw Error("Core output needs a local volume.");
      continue;
    }
    if (!(entry.isDirectory() || current === target && entry.isFile() && entry.nlink === 1) ||
        identity(realpathSync(current)) !== identity(current)) throw Error("Core output path must be local and canonical.");
    break;
  }
  return path;
}

export function coreDefaultWorkspace() {
  const cwd = process.cwd();
  if (!packaged || !packaged.pinWorkspace && !within(packaged.release, cwd)) return cwd;
  const workspace = join(packaged.state, "workspace");
  try { mkdirSync(workspace, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  assertCanonicalDirectory(workspace);
  return workspace;
}
