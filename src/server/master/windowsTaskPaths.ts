import { lstat, realpath } from "node:fs/promises";
import { win32 } from "node:path";
import { assertLocalCanonicalPath, pathsOverlap } from "./accountCandidatePaths.ts";
import {
  assertWindowsCredentialPinExpectation,
  type WindowsCredentialPinExpectation,
} from "./credentialHomeBinding.ts";

/**
 * Filesystem identity only. A task-path binding is not an account authority,
 * does not read the credential leaf, and does not execute or register a Task.
 */

const MAX_ANCESTORS = 64;
const MAX_TASK_PATH_BYTES = 8192;
const MAX_VOLUME_SERIAL = 0xffff_ffffn;
const MAX_FILE_INDEX = 0xffff_ffff_ffff_ffffn;
const FILE_ID = /^[a-f0-9]{8}:[a-f0-9]{16}$/;
const TASK_PATH_FIELDS = ["mode", "cwd", "checkout", "output", "evidence"] as const;
const DIRECTORY_PIN_FIELDS = ["path", "fileId"] as const;
const CREDENTIAL_FIELDS = ["mode", "home", "ancestors", "auth"] as const;
const CREDENTIAL_ANCESTOR_FIELDS = ["path", "fileId"] as const;
const CREDENTIAL_AUTH_FIELDS = ["path", "fileId", "sha256", "sizeBytes"] as const;

export interface WindowsTaskDirectoryPin {
  readonly path: string;
  readonly fileId: string;
}

export interface WindowsTaskPathsExpectation {
  readonly mode: "split-task-paths-v1";
  readonly cwd: WindowsTaskDirectoryPin;
  readonly checkout: WindowsTaskDirectoryPin;
  readonly output: WindowsTaskDirectoryPin;
  readonly evidence: WindowsTaskDirectoryPin;
}

export interface WindowsTaskPathsBinding {
  readonly kind: "windows-task-paths-binding";
  readonly taskPaths: WindowsTaskPathsExpectation;
}

type BigIntDirectoryStat = {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mode: bigint;
  readonly isDirectory: () => boolean;
  readonly isSymbolicLink: () => boolean;
};

type DirectoryObservation = Readonly<{
  readonly path: string;
  readonly fileId: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mode: bigint;
}>;

type BindingObservation = {
  readonly credentialPin: WindowsCredentialPinExpectation;
  readonly taskPaths: WindowsTaskPathsExpectation;
  readonly homeChain: readonly DirectoryObservation[];
  readonly taskChains: readonly (readonly DirectoryObservation[])[];
  invalidated: boolean;
};

const bindings = new WeakMap<object, BindingObservation>();

function invalid(): never {
  throw Error("Windows task paths expectation invalid");
}

function invalidBinding(): never {
  throw Error("Windows task paths binding invalid");
}

function captureRecord(value: unknown, expected: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return invalid();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return invalid();
  const keys = Reflect.ownKeys(value);
  if (keys.length !== expected.length || keys.some(key => typeof key !== "string" || !expected.includes(key))) return invalid();
  const captured = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    if (typeof key !== "string") return invalid();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return invalid();
    captured[key] = descriptor.value;
  }
  return captured;
}

function captureArray(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value)) return invalid();
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, "length");
  if (!lengthDescriptor || !("value" in lengthDescriptor) || typeof lengthDescriptor.value !== "number" ||
      !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value < 0 || lengthDescriptor.value > maximum)
    return invalid();
  const length = lengthDescriptor.value;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1 || keys.some(key => typeof key !== "string" || (key !== "length" && !/^\d+$/.test(key))))
    return invalid();
  const result: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return invalid();
    result.push(descriptor.value);
  }
  return result;
}

function captureCredentialPin(value: unknown): WindowsCredentialPinExpectation {
  const row = captureRecord(value, CREDENTIAL_FIELDS);
  const ancestors = captureArray(row.ancestors, MAX_ANCESTORS).map(entry => {
    const ancestor = captureRecord(entry, CREDENTIAL_ANCESTOR_FIELDS);
    return Object.freeze({ path: ancestor.path, fileId: ancestor.fileId });
  });
  const auth = captureRecord(row.auth, CREDENTIAL_AUTH_FIELDS);
  const pin = Object.freeze({
    mode: row.mode,
    home: row.home,
    ancestors: Object.freeze(ancestors),
    auth: Object.freeze({ path: auth.path, fileId: auth.fileId, sha256: auth.sha256, sizeBytes: auth.sizeBytes }),
  }) as WindowsCredentialPinExpectation;
  try {
    assertWindowsCredentialPinExpectation(pin);
  } catch {
    return invalid();
  }
  return pin;
}

function canonicalPath(value: unknown): value is string {
  try {
    assertLocalCanonicalPath(value);
    return true;
  } catch {
    return false;
  }
}

function isDriveRoot(path: string): boolean {
  return win32.dirname(path) === path;
}

function normalizeDirectoryPin(value: unknown): WindowsTaskDirectoryPin {
  const row = captureRecord(value, DIRECTORY_PIN_FIELDS);
  if (!canonicalPath(row.path) || isDriveRoot(row.path) || typeof row.fileId !== "string" || !FILE_ID.test(row.fileId)) return invalid();
  return Object.freeze({ path: row.path, fileId: row.fileId });
}

function taskPathsJsonBytes(value: WindowsTaskPathsExpectation): number {
  return Buffer.byteLength(JSON.stringify({
    mode: value.mode,
    cwd: { path: value.cwd.path, fileId: value.cwd.fileId },
    checkout: { path: value.checkout.path, fileId: value.checkout.fileId },
    output: { path: value.output.path, fileId: value.output.fileId },
    evidence: { path: value.evidence.path, fileId: value.evidence.fileId },
  }), "utf8");
}

function normalizeTaskPaths(value: unknown, credentialPin: WindowsCredentialPinExpectation): WindowsTaskPathsExpectation {
  const row = captureRecord(value, TASK_PATH_FIELDS);
  if (row.mode !== "split-task-paths-v1") return invalid();
  const taskPaths = Object.freeze({
    mode: "split-task-paths-v1" as const,
    cwd: normalizeDirectoryPin(row.cwd),
    checkout: normalizeDirectoryPin(row.checkout),
    output: normalizeDirectoryPin(row.output),
    evidence: normalizeDirectoryPin(row.evidence),
  });
  const paths = [taskPaths.cwd.path, taskPaths.checkout.path, taskPaths.output.path, taskPaths.evidence.path];
  if (taskPaths.cwd.path.length > 259 || taskPaths.checkout.path.length > 2048 || paths.some(path => pathsOverlap(path, credentialPin.home)) ||
      paths.some((left, index) => paths.slice(index + 1).some(right => pathsOverlap(left, right))) ||
      taskPathsJsonBytes(taskPaths) > MAX_TASK_PATH_BYTES) return invalid();
  return taskPaths;
}

/** Pure wire-shape validation. It performs no filesystem or credential read. */
export function assertWindowsTaskPathsExpectation(
  value: unknown,
  credentialPin: WindowsCredentialPinExpectation,
): asserts value is WindowsTaskPathsExpectation {
  try {
    const pin = captureCredentialPin(credentialPin);
    normalizeTaskPaths(value, pin);
  } catch {
    return invalid();
  }
}

function pathIdentity(path: string): string {
  return path.toLowerCase().replace(/\\$/, "");
}

function fileIdFromStat(stat: BigIntDirectoryStat): string {
  if (typeof stat.dev !== "bigint" || typeof stat.ino !== "bigint" || stat.dev < 0n || stat.dev > MAX_VOLUME_SERIAL ||
      stat.ino < 0n || stat.ino > MAX_FILE_INDEX) return invalidBinding();
  return `${stat.dev.toString(16).padStart(8, "0")}:${stat.ino.toString(16).padStart(16, "0")}`;
}

async function observeDirectoryChain(path: string): Promise<readonly DirectoryObservation[]> {
  if (!canonicalPath(path)) return invalidBinding();
  const result: DirectoryObservation[] = [];
  for (let current = path, depth = 0; ; depth += 1) {
    if (depth >= MAX_ANCESTORS) return invalidBinding();
    const stat = await lstat(current, { bigint: true }) as unknown as BigIntDirectoryStat;
    if (!stat.isDirectory() || stat.isSymbolicLink()) return invalidBinding();
    if (pathIdentity(await realpath(current)) !== pathIdentity(current)) return invalidBinding();
    result.push(Object.freeze({ path: current, fileId: fileIdFromStat(stat), dev: stat.dev, ino: stat.ino, mode: stat.mode }));
    const parent = win32.dirname(current);
    if (pathIdentity(parent) === pathIdentity(current)) break;
    current = parent;
  }
  return Object.freeze(result);
}

function sameChain(left: readonly DirectoryObservation[], right: readonly DirectoryObservation[]): boolean {
  return left.length === right.length && left.every((entry, index) => {
    const other = right[index]!;
    return pathIdentity(entry.path) === pathIdentity(other.path) && entry.fileId === other.fileId &&
      entry.dev === other.dev && entry.ino === other.ino && entry.mode === other.mode;
  });
}

function pinMatchesHomeChain(pin: WindowsCredentialPinExpectation, chain: readonly DirectoryObservation[]): boolean {
  return pin.ancestors.length === chain.length && pin.ancestors.every((ancestor, index) => {
    const actual = chain[index]!;
    return pathIdentity(ancestor.path) === pathIdentity(actual.path) && ancestor.fileId === actual.fileId;
  });
}

function chainsOverlap(left: readonly DirectoryObservation[], right: readonly DirectoryObservation[]): boolean {
  const leftLeaf = left[0]!.fileId;
  const rightLeaf = right[0]!.fileId;
  return right.some(entry => entry.fileId === leftLeaf) || left.some(entry => entry.fileId === rightLeaf);
}

function assertPhysicalDisjoint(home: readonly DirectoryObservation[], tasks: readonly (readonly DirectoryObservation[])[]): void {
  if (tasks.some(task => chainsOverlap(home, task)) ||
      tasks.some((left, index) => tasks.slice(index + 1).some(right => chainsOverlap(left, right)))) return invalidBinding();
}

function capturedPathInput(
  cwd: unknown,
  checkout: unknown,
  output: unknown,
  evidence: unknown,
  credentialPin: unknown,
): { readonly paths: readonly [string, string, string, string]; readonly pin: WindowsCredentialPinExpectation } {
  const pin = captureCredentialPin(credentialPin);
  if (!canonicalPath(cwd) || !canonicalPath(checkout) || !canonicalPath(output) || !canonicalPath(evidence) ||
      isDriveRoot(cwd) || cwd.length > 259 || isDriveRoot(checkout) || checkout.length > 2048 || isDriveRoot(output) || isDriveRoot(evidence)) return invalidBinding();
  const paths = [cwd, checkout, output, evidence] as const;
  if (paths.some(path => pathsOverlap(path, pin.home)) ||
      paths.some((left, index) => paths.slice(index + 1).some(right => pathsOverlap(left, right)))) return invalidBinding();
  const placeholder = Object.freeze({
    mode: "split-task-paths-v1" as const,
    cwd: { path: cwd, fileId: "00000000:0000000000000000" },
    checkout: { path: checkout, fileId: "00000000:0000000000000000" },
    output: { path: output, fileId: "00000000:0000000000000000" },
    evidence: { path: evidence, fileId: "00000000:0000000000000000" },
  });
  if (taskPathsJsonBytes(placeholder) > MAX_TASK_PATH_BYTES) return invalidBinding();
  return { paths, pin };
}

function bindingObservation(
  pin: WindowsCredentialPinExpectation,
  taskPaths: WindowsTaskPathsExpectation,
  homeChain: readonly DirectoryObservation[],
  taskChains: readonly (readonly DirectoryObservation[])[],
): BindingObservation {
  if (!pinMatchesHomeChain(pin, homeChain)) return invalidBinding();
  assertPhysicalDisjoint(homeChain, taskChains);
  return { credentialPin: pin, taskPaths, homeChain, taskChains, invalidated: false };
}

export async function captureWindowsTaskPathsBinding(
  cwd: string,
  checkout: string,
  output: string,
  evidence: string,
  credentialPin: WindowsCredentialPinExpectation,
): Promise<WindowsTaskPathsBinding> {
  if (process.platform !== "win32") return invalidBinding();
  // Capture every caller-owned value before the first await. The credential
  // auth leaf is validated as data only and is never opened or hashed here.
  let input: ReturnType<typeof capturedPathInput>;
  try {
    input = capturedPathInput(cwd, checkout, output, evidence, credentialPin);
  } catch {
    return invalidBinding();
  }
  try {
    const homeBefore = await observeDirectoryChain(input.pin.home);
    const taskBefore = await Promise.all(input.paths.map(path => observeDirectoryChain(path)));
    const homeAfter = await observeDirectoryChain(input.pin.home);
    const taskAfter = await Promise.all(input.paths.map(path => observeDirectoryChain(path)));
    if (!sameChain(homeBefore, homeAfter) || taskBefore.some((chain, index) => !sameChain(chain, taskAfter[index]!))) return invalidBinding();
    const taskPaths = normalizeTaskPaths({
      mode: "split-task-paths-v1",
      cwd: { path: input.paths[0], fileId: taskBefore[0]![0]!.fileId },
      checkout: { path: input.paths[1], fileId: taskBefore[1]![0]!.fileId },
      output: { path: input.paths[2], fileId: taskBefore[2]![0]!.fileId },
      evidence: { path: input.paths[3], fileId: taskBefore[3]![0]!.fileId },
    }, input.pin);
    const observation = bindingObservation(input.pin, taskPaths, homeAfter, taskAfter);
    const binding = Object.freeze({ kind: "windows-task-paths-binding" as const, taskPaths });
    bindings.set(binding, observation);
    return binding;
  } catch {
    return invalidBinding();
  }
}

export async function assertWindowsTaskPathsBindingUnchanged(binding: WindowsTaskPathsBinding): Promise<void> {
  if (binding === null || typeof binding !== "object") return invalidBinding();
  const original = bindings.get(binding);
  if (!original || original.invalidated) return invalidBinding();
  try {
    if (binding.kind !== "windows-task-paths-binding" || binding.taskPaths !== original.taskPaths) return invalidBinding();
    const home = await observeDirectoryChain(original.credentialPin.home);
    const tasks = await Promise.all([
      binding.taskPaths.cwd.path,
      binding.taskPaths.checkout.path,
      binding.taskPaths.output.path,
      binding.taskPaths.evidence.path,
    ].map(observeDirectoryChain));
    if (!sameChain(original.homeChain, home) || tasks.length !== original.taskChains.length ||
        tasks.some((chain, index) => !sameChain(chain, original.taskChains[index]!)) ||
        !pinMatchesHomeChain(original.credentialPin, home)) return invalidBinding();
    assertPhysicalDisjoint(home, tasks);
    // A concurrent failed check must never be bypassed by a later completion.
    if (original.invalidated) return invalidBinding();
  } catch {
    original.invalidated = true;
    return invalidBinding();
  }
}
