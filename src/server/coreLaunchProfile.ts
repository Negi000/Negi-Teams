import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export interface CoreLaunchProfile {
  schema: "negi-core-launch/1";
  stateRoot: string;
  setupRoot: string;
  codexConnectionRoot?: string;
  cliUpdateRoot?: string;
  fileBridgeRoot?: string;
  fileBridgeSourceRoot?: string;
  storageMode?: "legacy" | "indexed";
  versionedTasks?: "saved-setup/1";
}
export type CoreLaunchPhase = "storage-maintenance" | "task3";

const identity = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
function localPath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 2048 || /[\0\r\n]/.test(raw) || !isAbsolute(raw) ||
      process.platform === "win32" && (!/^[a-z]:[\\/]/i.test(raw) || raw.slice(2).includes(":"))) {
    throw Error("Core launch profile requires absolute local paths.");
  }
  return resolve(raw);
}
function existingDirectory(raw: unknown): string {
  const path = localPath(raw), info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink() || identity(realpathSync(path)) !== identity(path)) {
    throw Error("Core launch profile requires existing canonical directories.");
  }
  return path;
}
function overlaps(a: string, b: string) {
  const within = (root: string, path: string) => {
    const delta = relative(identity(root), identity(path));
    return !isAbsolute(delta) && delta !== ".." && !delta.startsWith(".." + sep);
  };
  return within(a, b) || within(b, a);
}

/** Read only nonsecret launch choices. Never create/adopt a state or copy auth. */
export function readCoreLaunchProfile(rawPath: string): Readonly<CoreLaunchProfile> {
  const path = localPath(rawPath), before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > 16_384 ||
      identity(realpathSync(path)) !== identity(path)) throw Error("Core launch profile must be one bounded local file.");
  const fd = openSync(path, "r"), buffer = Buffer.alloc(16_385);
  let length = 0;
  try {
    const opened = fstatSync(fd);
    if (opened.dev !== before.dev || opened.ino !== before.ino) throw Error("Core launch profile changed while opening.");
    while (length < buffer.length) {
      const bytes = readSync(fd, buffer, length, buffer.length - length, null);
      if (!bytes) break;
      length += bytes;
    }
    const after = fstatSync(fd), current = lstatSync(path);
    if (length > 16_384 || length !== before.size || after.size !== before.size || after.nlink !== 1 ||
        after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs ||
        current.dev !== before.dev || current.ino !== before.ino || current.isSymbolicLink()) {
      throw Error("Core launch profile changed while reading.");
    }
  } finally { closeSync(fd); }
  let value: unknown;
  try { value = JSON.parse(buffer.subarray(0, length).toString("utf8")); }
  catch { throw Error("Core launch profile JSON is invalid."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Core launch profile is invalid.");
  const data = value as Record<string, unknown>;
  const allowed = new Set(["schema", "stateRoot", "setupRoot", "codexConnectionRoot", "cliUpdateRoot", "fileBridgeRoot", "fileBridgeSourceRoot", "storageMode", "versionedTasks"]);
  if (Object.keys(data).some(key => !allowed.has(key)) || data.schema !== "negi-core-launch/1" ||
      data.storageMode !== undefined && !["legacy", "indexed"].includes(data.storageMode as string) ||
      data.versionedTasks !== undefined && data.versionedTasks !== "saved-setup/1") throw Error("Core launch profile fields are invalid.");
  const result: CoreLaunchProfile = { schema: "negi-core-launch/1", stateRoot: existingDirectory(data.stateRoot),
    setupRoot: existingDirectory(data.setupRoot) };
  if (identity(result.stateRoot) === identity(result.setupRoot)) throw Error("Core state and Task setup need distinct directories.");
  if (data.codexConnectionRoot !== undefined) {
    result.codexConnectionRoot = existingDirectory(data.codexConnectionRoot);
    if (overlaps(result.codexConnectionRoot, result.stateRoot) || overlaps(result.codexConnectionRoot, result.setupRoot)) {
      throw Error("Core launch data must stay separate from Codex connection data.");
    }
  }
  if (data.fileBridgeSourceRoot !== undefined && data.fileBridgeRoot === undefined) {
    throw Error("File Bridge input requires a separate package directory.");
  }
  const dataRoots = [result.stateRoot, result.setupRoot, ...(result.codexConnectionRoot ? [result.codexConnectionRoot] : [])];
  for (const field of ["fileBridgeRoot", "fileBridgeSourceRoot"] as const) {
    if (data[field] === undefined) continue;
    const directory = existingDirectory(data[field]);
    if (dirname(directory) === directory || dataRoots.some(root => overlaps(root, directory))) {
      throw Error("File Bridge directories must stay separate from Core, Task, Codex data and each other.");
    }
    result[field] = directory;
    dataRoots.push(directory);
  }
  if (data.cliUpdateRoot !== undefined) {
    const directory = existingDirectory(data.cliUpdateRoot);
    if (!result.codexConnectionRoot || dirname(directory) === directory || dataRoots.some(root => overlaps(root, directory))) {
      throw Error("Managed CLI storage requires a Codex connection and a separate directory.");
    }
    result.cliUpdateRoot = directory;
  }
  if (data.storageMode !== undefined) result.storageMode = data.storageMode as CoreLaunchProfile["storageMode"];
  if (data.versionedTasks !== undefined) result.versionedTasks = data.versionedTasks as CoreLaunchProfile["versionedTasks"];
  return Object.freeze(result);
}

/** Reject conflicting inherited/.env choices before changing any environment key. */
export function applyCoreLaunchProfile(profile: Readonly<CoreLaunchProfile>, env: NodeJS.ProcessEnv = process.env,
  phase?: CoreLaunchPhase) {
  if (phase !== undefined && phase !== "storage-maintenance" && phase !== "task3") throw Error("Core launch phase is invalid.");
  // A trusted command-line choice applies only to this launch. Keep the saved
  // profile and authentication untouched; inherited conflicts still stop it.
  const selected = phase ? { ...profile, storageMode: "indexed", versionedTasks: "saved-setup/1" } as const : profile;
  const choices: Array<[string, string, boolean]> = [["NEGI_SETUP_ROOT", selected.setupRoot, true]];
  if (selected.codexConnectionRoot !== undefined) choices.push(["NEGI_CODEX_CONNECTION_ROOT", selected.codexConnectionRoot, true]);
  if (selected.cliUpdateRoot !== undefined) {
    if (env.NEGI_CODEX_EXECUTABLE || env.NEGI_CODEX_CANDIDATE) {
      throw Error("Managed CLI storage conflicts with explicit Codex executables.");
    }
    choices.push(["NEGI_CLI_UPDATE_ROOT", selected.cliUpdateRoot, true]);
  }
  if (selected.fileBridgeRoot !== undefined) choices.push(["NEGI_FILE_BRIDGE_ROOT", selected.fileBridgeRoot, true]);
  if (selected.fileBridgeSourceRoot !== undefined) choices.push(["NEGI_FILE_BRIDGE_SOURCE_ROOT", selected.fileBridgeSourceRoot, true]);
  if (selected.storageMode !== undefined) choices.push(["NEGI_STORAGE_MODE", selected.storageMode, false]);
  if (selected.versionedTasks !== undefined) choices.push(["NEGI_VERSIONED_TASKS", selected.versionedTasks, false]);
  if (phase) choices.push(["NEGI_STORAGE_MAINTENANCE", phase === "storage-maintenance" ? "1" : "0", false]);
  for (const [name, value, path] of choices) {
    const prior = env[name];
    if (prior !== undefined && (path ? identity(localPath(prior)) !== identity(value) : prior !== value)) {
      throw Error("Core launch profile conflicts with " + name + ". Check the selected state's .env and inherited environment.");
    }
  }
  for (const [name, value] of choices) env[name] = value;
}
