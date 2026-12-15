import { createHash } from "node:crypto";
import { lstat, open, realpath, type FileHandle } from "node:fs/promises";
import { win32 } from "node:path";

const MAX_PATH_TEXT = 4096;
const MAX_ANCESTORS = 64;
const MAX_AUTH_BYTES = 1024 * 1024;
const MAX_VOLUME_SERIAL = 0xffff_ffffn;
const MAX_FILE_INDEX = 0xffff_ffff_ffff_ffffn;
const FILE_ID_PATTERN = /^[a-f0-9]{8}:[a-f0-9]{16}$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;

export interface WindowsCredentialDirectoryPin {
  readonly path: string;
  readonly fileId: string;
}

export interface WindowsCredentialPinExpectation {
  readonly mode: "file-auth-readonly-v1";
  readonly home: string;
  readonly ancestors: readonly WindowsCredentialDirectoryPin[];
  readonly auth: Readonly<{
    readonly path: string;
    readonly fileId: string;
    readonly sha256: string;
    readonly sizeBytes: number;
  }>;
}

export type CredentialHomeBinding = Readonly<{
  readonly home: string;
  readonly credentialPin: WindowsCredentialPinExpectation;
}>;

type BigIntStats = {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mode: bigint;
  readonly size: bigint;
  readonly nlink: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly isDirectory: () => boolean;
  readonly isFile: () => boolean;
  readonly isSymbolicLink: () => boolean;
};

type DirectoryObservation = Readonly<{
  readonly path: string;
  readonly fileId: string;
  readonly mode: string;
}>;

type AuthObservation = Readonly<{
  readonly path: string;
  readonly fileId: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly nlink: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
}>;

type OutputObservation = Readonly<{
  readonly path: string;
  readonly ancestry: readonly DirectoryObservation[];
}>;

type BindingObservation = Readonly<{
  readonly home: string;
  readonly namespace: string;
  readonly namespaceAncestry: readonly DirectoryObservation[];
  readonly homeAncestry: readonly DirectoryObservation[];
  readonly outputs: readonly OutputObservation[];
  readonly auth: AuthObservation;
}>;

const bindings = new WeakMap<object, BindingObservation>();

function ownKeys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Reflect.ownKeys(value);
  return keys.length === expected.length && keys.every(key => typeof key === "string" && expected.includes(key));
}

function validText(value: unknown, maxLength = MAX_PATH_TEXT): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength &&
    Buffer.from(value, "utf8").toString("utf8") === value && !/[\u0000-\u001f\u007f]/.test(value);
}

function isReservedWindowsName(component: string): boolean {
  const base = component.split(".", 1)[0]!.toUpperCase();
  return base === "CON" || base === "PRN" || base === "AUX" || base === "NUL" ||
    /^COM[1-9]$/.test(base) || /^LPT[1-9]$/.test(base);
}

function canonicalLocalWindowsPath(value: unknown): value is string {
  if (!validText(value) || !win32.isAbsolute(value) || !/^[A-Za-z]:\\/.test(value)) return false;
  if (value.includes("/") || value.startsWith("\\\\") || value.includes("\\\\")) return false;
  if (win32.normalize(value) !== value) return false;
  const remainder = value.slice(3);
  if (remainder.length === 0) return true;
  const components = remainder.split("\\");
  return components.every(component => component.length > 0 && component !== "." && component !== ".." &&
    !/[<>:"|?*]/.test(component) && !/[. ]$/.test(component) && !isReservedWindowsName(component));
}

function pathIdentity(value: string): string {
  let normalized = value.replace(/\//g, "\\");
  if (/^\\\\\?\\UNC\\/i.test(normalized)) normalized = "\\\\" + normalized.slice(8);
  else if (/^\\\\\?\\/i.test(normalized)) normalized = normalized.slice(4);
  if (normalized.length > 3) normalized = normalized.replace(/\\+$/, "");
  return normalized.toLowerCase();
}

function samePath(left: string, right: string): boolean {
  return pathIdentity(left) === pathIdentity(right);
}

function isStrictlyInside(child: string, parent: string): boolean {
  const childIdentity = pathIdentity(child);
  const parentIdentity = pathIdentity(parent);
  return childIdentity !== parentIdentity && childIdentity.startsWith(parentIdentity.endsWith("\\") ? parentIdentity : `${parentIdentity}\\`);
}

function overlaps(left: string, right: string): boolean {
  return samePath(left, right) || isStrictlyInside(left, right) || isStrictlyInside(right, left);
}

function exactFileId(value: unknown): value is string {
  return typeof value === "string" && FILE_ID_PATTERN.test(value);
}

function exactSha256(value: unknown): value is string {
  return typeof value === "string" && SHA256_PATTERN.test(value);
}

function validSize(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= MAX_AUTH_BYTES;
}

function boundedBigInt(value: unknown, maximum: bigint): bigint {
  if (typeof value !== "bigint" || value < 0n || value > maximum) throw Error("Windows file identity out of range");
  return value;
}

function fileIdFromStats(stat: BigIntStats): string {
  const volumeSerial = boundedBigInt(stat.dev, MAX_VOLUME_SERIAL);
  const fileIndex = boundedBigInt(stat.ino, MAX_FILE_INDEX);
  return `${volumeSerial.toString(16).padStart(8, "0")}:${fileIndex.toString(16).padStart(16, "0")}`;
}

function isDirectoryStat(stat: BigIntStats): boolean {
  return stat.isDirectory() && !stat.isSymbolicLink();
}

function isAuthStat(stat: BigIntStats): boolean {
  return stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1n &&
    stat.size >= 1n && stat.size <= BigInt(MAX_AUTH_BYTES);
}

function sameDirectoryObservation(left: DirectoryObservation, right: DirectoryObservation): boolean {
  return samePath(left.path, right.path) && left.fileId === right.fileId && left.mode === right.mode;
}

function sameDirectoryAncestry(left: readonly DirectoryObservation[], right: readonly DirectoryObservation[]): boolean {
  return left.length === right.length && left.every((entry, index) => sameDirectoryObservation(entry, right[index]!));
}

function sameAuthObservation(left: AuthObservation, right: AuthObservation): boolean {
  return samePath(left.path, right.path) && left.fileId === right.fileId && left.sha256 === right.sha256 &&
    left.sizeBytes === right.sizeBytes && left.dev === right.dev && left.ino === right.ino &&
    left.size === right.size && left.nlink === right.nlink && left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs;
}

function sameBindingObservation(left: BindingObservation, right: BindingObservation): boolean {
  return samePath(left.home, right.home) && samePath(left.namespace, right.namespace) &&
    sameDirectoryAncestry(left.namespaceAncestry, right.namespaceAncestry) &&
    sameDirectoryAncestry(left.homeAncestry, right.homeAncestry) &&
    left.outputs.length === right.outputs.length &&
    left.outputs.every((entry, index) => samePath(entry.path, right.outputs[index]!.path) &&
      sameDirectoryAncestry(entry.ancestry, right.outputs[index]!.ancestry)) &&
    sameAuthObservation(left.auth, right.auth);
}

async function observeDirectoryAncestry(path: string): Promise<readonly DirectoryObservation[]> {
  const observations: DirectoryObservation[] = [];
  let current = path;
  for (let depth = 0; ; depth += 1) {
    if (depth >= MAX_ANCESTORS) throw Error("Windows credential directory ancestry too deep");
    const stat = await lstat(current, { bigint: true }) as unknown as BigIntStats;
    if (!isDirectoryStat(stat)) throw Error("Windows credential directory is not a regular directory");
    if (!samePath(await realpath(current), current)) throw Error("Windows credential directory alias rejected");
    observations.push(Object.freeze({ path: current, fileId: fileIdFromStats(stat), mode: stat.mode.toString(16) }));
    const parent = win32.dirname(current);
    if (samePath(parent, current)) break;
    current = parent;
  }
  return Object.freeze(observations);
}

function sameFileFingerprint(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size &&
    left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
}

async function readAuthObservation(home: string): Promise<AuthObservation> {
  const path = win32.join(home, "auth.json");
  const pathBefore = await lstat(path, { bigint: true }) as unknown as BigIntStats;
  if (!isAuthStat(pathBefore)) throw Error("Windows credential file is not a regular single-link file");
  const fileId = fileIdFromStats(pathBefore);
  let handle: FileHandle | null = null;
  try {
    handle = await open(path, "r");
    const fdBefore = await handle.stat({ bigint: true }) as unknown as BigIntStats;
    if (!isAuthStat(fdBefore) || !sameFileFingerprint(pathBefore, fdBefore) || fileIdFromStats(fdBefore) !== fileId)
      throw Error("Windows credential file changed while opening");
    const hash = createHash("sha256");
    let remaining = Number(pathBefore.size);
    const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, remaining));
    while (remaining > 0) {
      const result = await handle.read(chunk, 0, Math.min(chunk.length, remaining), null);
      if (result.bytesRead <= 0) throw Error("Windows credential file ended during bounded read");
      hash.update(chunk.subarray(0, result.bytesRead));
      remaining -= result.bytesRead;
    }
    const fdAfter = await handle.stat({ bigint: true }) as unknown as BigIntStats;
    const pathAfter = await lstat(path, { bigint: true }) as unknown as BigIntStats;
    if (!isAuthStat(fdAfter) || !isAuthStat(pathAfter) || !sameFileFingerprint(fdBefore, fdAfter) ||
        !sameFileFingerprint(pathBefore, pathAfter) || fileIdFromStats(pathAfter) !== fileId)
      throw Error("Windows credential file changed during bounded read");
    return Object.freeze({ path, fileId, sha256: hash.digest("hex"), sizeBytes: Number(pathBefore.size),
      dev: pathBefore.dev, ino: pathBefore.ino, size: pathBefore.size, nlink: pathBefore.nlink,
      mtimeNs: pathBefore.mtimeNs, ctimeNs: pathBefore.ctimeNs });
  } finally {
    if (handle !== null) await handle.close();
  }
}

async function captureObservation(home: string, namespace: string, outputs: readonly string[]): Promise<BindingObservation> {
  if (process.platform !== "win32" || !canonicalLocalWindowsPath(home) || !canonicalLocalWindowsPath(namespace) ||
      !Array.isArray(outputs) || outputs.some(path => !canonicalLocalWindowsPath(path)) ||
      !isStrictlyInside(home, namespace) || outputs.some(path => !isStrictlyInside(path, namespace)) ||
      outputs.some(path => overlaps(home, path))) throw Error("Windows credential home binding scope invalid");
  const namespaceAncestryBefore = await observeDirectoryAncestry(namespace);
  const homeAncestryBefore = await observeDirectoryAncestry(home);
  const outputAncestryBefore = await Promise.all(outputs.map(async path => Object.freeze({
    path, ancestry: await observeDirectoryAncestry(path),
  })));
  const auth = await readAuthObservation(home);
  const homeAncestryAfter = await observeDirectoryAncestry(home);
  const namespaceAncestryAfter = await observeDirectoryAncestry(namespace);
  const outputAncestryAfter = await Promise.all(outputs.map(async path => Object.freeze({
    path, ancestry: await observeDirectoryAncestry(path),
  })));
  if (!sameDirectoryAncestry(namespaceAncestryBefore, namespaceAncestryAfter) ||
      !sameDirectoryAncestry(homeAncestryBefore, homeAncestryAfter) ||
      outputAncestryBefore.length !== outputAncestryAfter.length ||
      outputAncestryBefore.some((entry, index) => !samePath(entry.path, outputAncestryAfter[index]!.path) ||
        !sameDirectoryAncestry(entry.ancestry, outputAncestryAfter[index]!.ancestry)))
    throw Error("Windows credential directory ancestry changed while binding");
  return Object.freeze({ home, namespace, namespaceAncestry: namespaceAncestryAfter, homeAncestry: homeAncestryAfter,
    outputs: Object.freeze(outputAncestryAfter), auth });
}

function pinFromObservation(observation: BindingObservation): WindowsCredentialPinExpectation {
  const ancestors = Object.freeze(observation.homeAncestry.map(entry => Object.freeze({
    path: entry.path, fileId: entry.fileId,
  })));
  return Object.freeze({ mode: "file-auth-readonly-v1", home: observation.home, ancestors,
    auth: Object.freeze({ path: observation.auth.path, fileId: observation.auth.fileId,
      sha256: observation.auth.sha256, sizeBytes: observation.auth.sizeBytes }) });
}

/** Pure wire-shape validation. It performs no filesystem or credential read. */
export function assertWindowsCredentialPinExpectation(value: unknown): asserts value is WindowsCredentialPinExpectation {
  if (!ownKeys(value, ["mode", "home", "ancestors", "auth"]) || value.mode !== "file-auth-readonly-v1" ||
      !canonicalLocalWindowsPath(value.home) || !Array.isArray(value.ancestors) ||
      value.ancestors.length < 1 || value.ancestors.length > MAX_ANCESTORS ||
      !ownKeys(value.auth, ["path", "fileId", "sha256", "sizeBytes"]) ||
      !canonicalLocalWindowsPath(value.auth.path) || !exactFileId(value.auth.fileId) ||
      !exactSha256(value.auth.sha256) || !validSize(value.auth.sizeBytes) ||
      !samePath(value.auth.path, win32.join(value.home, "auth.json")))
    throw Error("Windows credential pin expectation invalid");
  const seen = new Set<string>();
  let expected = value.home;
  for (const ancestor of value.ancestors) {
    if (!ownKeys(ancestor, ["path", "fileId"]) || !canonicalLocalWindowsPath(ancestor.path) ||
        !exactFileId(ancestor.fileId) || !samePath(ancestor.path, expected) || seen.has(pathIdentity(ancestor.path)))
      throw Error("Windows credential ancestor pin invalid");
    seen.add(pathIdentity(ancestor.path));
    expected = win32.dirname(expected);
  }
  if (!samePath(value.ancestors.at(-1)!.path, win32.dirname(value.ancestors.at(-1)!.path)))
    throw Error("Windows credential ancestor pin does not reach the drive root");
}

export async function captureCredentialHomeBinding(home: string, namespace: string, outputs: readonly string[]): Promise<CredentialHomeBinding> {
  const observation = await captureObservation(home, namespace, outputs);
  const credentialPin = pinFromObservation(observation);
  const binding = Object.freeze({ home: observation.home, credentialPin });
  bindings.set(binding, observation);
  return binding;
}

export async function assertCredentialHomeBindingUnchanged(binding: CredentialHomeBinding, namespace: string, outputs: readonly string[]): Promise<void> {
  if (typeof binding !== "object" || binding === null || !bindings.has(binding))
    throw Error("Windows credential home binding is not an original binding");
  const original = bindings.get(binding)!;
  const observed = await captureObservation(original.home, namespace, outputs);
  if (!sameBindingObservation(original, observed)) throw Error("Windows credential home mapping changed during inspection");
}
