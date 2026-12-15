import { createHash, createHmac, randomUUID } from "node:crypto";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { withMasterStorageGuard } from "./masterStorageGuard.ts";
import { publishProtectedTaskProof } from "./proofPublicationNative.ts";
import { parseTaskProviderAdmissionEvidence, parseTaskProviderAdmissionEvidenceContext, assertTaskProviderAdmissionEvidenceContext,
  type TaskProviderAdmissionEvidenceContext } from "./taskProviderAdmission.ts";
import { createTaskProviderAdmissionReceipt, encodeSignedTaskProviderAdmissionReceipt, decodeSignedTaskProviderAdmissionReceipt,
  parseTaskProviderAdmissionReceiptReference, taskProviderAdmissionReceiptReference, isTaskProviderAdmissionPublicationId,
  TASK_PROVIDER_ADMISSION_RECEIPT_LIMIT, type TaskProviderAdmissionReceipt } from "./taskProviderAdmissionReceipt.ts";

const AUTHORITY_SCHEMA = "negi-protected-account-authority/1" as const;
const REFERENCE_VERSION = "protected-account-v1" as const;
const KEY_NAME = "server-signing-key";
const MAX_PATH_BYTES = 4096;
const MAX_EXCLUDED_ROOTS = 64;
const KEY_BYTES = 32n;
const KEY_READ_LIMIT = 33;
const REGULAR_MODE = 0o100000n;
const DIRECTORY_MODE = 0o040000n;
const MODE_MASK = 0o170000n;

export interface ProtectedAccountReferenceAuthority {
  readonly schema: typeof AUTHORITY_SCHEMA;
  readonly authorityRef: string;
  readonly referenceVersion: typeof REFERENCE_VERSION;
  derive(providerId: string, opaqueId: string): Promise<string>;
  assertUnchanged(): Promise<void>;
}

type BigIntFileStat = {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mode: bigint;
  readonly size: bigint;
  readonly nlink: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
};

type DirectoryIdentity = Readonly<{
  path: string;
  dev: bigint;
  ino: bigint;
  mode: bigint;
}>;

type KeyIdentity = Readonly<{
  path: string;
  dev: bigint;
  ino: bigint;
  mode: bigint;
  size: bigint;
  nlink: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
}>;

type KeyRead = Readonly<{
  identity: KeyIdentity;
  sha256: string;
  bytes: Buffer;
}>;

type DirectoryCapture = Readonly<{
  canonicalPath: string;
  chain: readonly DirectoryIdentity[];
}>;

type AuthorityState = {
  readonly root: string;
  readonly keyPath: string;
  readonly excludedRoots: readonly string[];
  readonly rootChain: readonly DirectoryIdentity[];
  readonly excludedChains: readonly (readonly DirectoryIdentity[])[];
  readonly protectedKey: Buffer;
  readonly key: Omit<KeyRead, "bytes">;
  readonly authorityRef: string;
  invalid: boolean;
};

const originalAuthorities = new WeakSet<object>();
const states = new WeakMap<object, AuthorityState>();

export function isProtectedAccountReferenceAuthority(value: unknown): value is ProtectedAccountReferenceAuthority {
  return value !== null && typeof value === "object" && originalAuthorities.has(value) && states.has(value);
}

function reject(reason: string): never {
  throw Error(`Protected account authority ${reason}`);
}

function invalidState(): never {
  return reject("is invalid");
}

function pathKey(value: string): string {
  const normalized = resolve(value);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function pathIsSameOrChild(parent: string, child: string): boolean {
  const parentKey = pathKey(parent), childKey = pathKey(child);
  if (parentKey === childKey) return true;
  const separator = process.platform === "win32" ? "\\" : "/";
  return childKey.startsWith(parentKey.endsWith(separator) ? parentKey : parentKey + separator);
}

function pathsOverlap(first: string, second: string): boolean {
  return pathIsSameOrChild(first, second) || pathIsSameOrChild(second, first);
}

function canonicalInputPath(value: unknown): string {
  if (typeof value !== "string" || !value.length || Buffer.byteLength(value, "utf8") > MAX_PATH_BYTES ||
      Buffer.from(value, "utf8").toString("utf8") !== value || /[\u0000-\u001f\u007f]/.test(value))
    return reject("root path invalid");
  if (process.platform === "win32") {
    if (!/^[A-Za-z]:\\/.test(value) || value.includes("/") || value.startsWith("\\\\") || value.includes("\\\\") ||
        value.length > 3 && value.endsWith("\\")) return reject("root path invalid");
    const parts = value.slice(3).split("\\");
    if (parts.some(part => part === "." || part === ".." || part.endsWith(".") || part.endsWith(" ") ||
        part.includes(":") || /[<>"|?*]/.test(part) ||
        /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part))) return reject("root path invalid");
  } else if (!value.startsWith("/") || value.length > 1 && value.endsWith("/")) {
    return reject("root path invalid");
  }
  const normalized = resolve(value);
  const sameSpelling = process.platform === "win32" ? normalized.toLowerCase() === value.toLowerCase() : normalized === value;
  if (!sameSpelling) return reject("root path must be canonical");
  return normalized;
}

function sameDirectoryIdentity(first: DirectoryIdentity, second: DirectoryIdentity): boolean {
  return pathKey(first.path) === pathKey(second.path) && first.dev === second.dev && first.ino === second.ino &&
    first.mode === second.mode;
}

function sameKeyIdentity(first: KeyIdentity, second: KeyIdentity): boolean {
  return pathKey(first.path) === pathKey(second.path) && first.dev === second.dev && first.ino === second.ino &&
    first.mode === second.mode && first.size === second.size && first.nlink === second.nlink &&
    first.mtimeNs === second.mtimeNs && first.ctimeNs === second.ctimeNs;
}

function sameChain(first: readonly DirectoryIdentity[], second: readonly DirectoryIdentity[]): boolean {
  return first.length === second.length && first.every((row, index) => sameDirectoryIdentity(row, second[index]!));
}

function samePhysicalDirectoryIdentity(first: DirectoryIdentity, second: DirectoryIdentity): boolean {
  return first.dev === second.dev && first.ino === second.ino && first.mode === second.mode;
}

function physicalPathsOverlap(first: DirectoryCapture, second: DirectoryCapture): boolean {
  const descendantOf = (child: DirectoryCapture, parent: DirectoryCapture): boolean => {
    if (child.chain.length < parent.chain.length) return false;
    const offset = child.chain.length - parent.chain.length;
    return parent.chain.every((entry, index) => samePhysicalDirectoryIdentity(entry, child.chain[offset + index]!));
  };
  return descendantOf(first, second) || descendantOf(second, first);
}

function assertDirectoryStat(info: BigIntFileStat): void {
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & MODE_MASK) !== DIRECTORY_MODE)
    reject("directory identity invalid");
}

async function captureDirectoryChain(path: string): Promise<DirectoryCapture> {
  const chain: DirectoryIdentity[] = [];
  let canonicalPath: string | undefined;
  for (let current = path, depth = 0;; depth++) {
    if (depth >= 128) reject("directory ancestry too deep");
    const info = await lstat(current, { bigint: true }) as unknown as BigIntFileStat;
    assertDirectoryStat(info);
    const resolved = await realpath(current);
    if (pathKey(resolved) !== pathKey(current)) reject("directory alias rejected");
    canonicalPath ??= resolved;
    chain.push(Object.freeze({ path: current, dev: info.dev, ino: info.ino, mode: info.mode }));
    const parent = dirname(current);
    if (parent === current) return Object.freeze({ canonicalPath: canonicalPath!, chain: Object.freeze(chain) });
    current = parent;
  }
}

function keyIdentity(path: string, info: BigIntFileStat): KeyIdentity {
  return Object.freeze({ path, dev: info.dev, ino: info.ino, mode: info.mode, size: info.size, nlink: info.nlink,
    mtimeNs: info.mtimeNs, ctimeNs: info.ctimeNs });
}

function assertKeyStat(info: BigIntFileStat): void {
  if (!info.isFile() || info.isSymbolicLink() || (info.mode & MODE_MASK) !== REGULAR_MODE || info.nlink !== 1n ||
      info.size !== KEY_BYTES) reject("signing key invalid");
}

async function readExistingKey(path: string, expected?: KeyIdentity): Promise<KeyRead> {
  const before = await lstat(path, { bigint: true }) as unknown as BigIntFileStat;
  assertKeyStat(before);
  const initial = keyIdentity(path, before);
  if (expected && !sameKeyIdentity(initial, expected)) reject("signing key changed");
  const beforeResolved = await realpath(path);
  if (pathKey(beforeResolved) !== pathKey(path)) reject("signing key alias rejected");
  const file = await open(path, "r");
  try {
    const fdBefore = await file.stat({ bigint: true }) as unknown as BigIntFileStat;
    assertKeyStat(fdBefore);
    if (!sameKeyIdentity(keyIdentity(path, fdBefore), initial)) reject("signing key changed");
    const buffer = Buffer.allocUnsafe(KEY_READ_LIMIT);
    const read = await file.read(buffer, 0, KEY_READ_LIMIT, 0);
    if (read.bytesRead !== Number(KEY_BYTES)) reject("signing key read bound exceeded");
    const fdAfter = await file.stat({ bigint: true }) as unknown as BigIntFileStat;
    const after = await lstat(path, { bigint: true }) as unknown as BigIntFileStat;
    assertKeyStat(fdAfter);
    assertKeyStat(after);
    const afterResolved = await realpath(path);
    if (!sameKeyIdentity(keyIdentity(path, fdAfter), initial) || !sameKeyIdentity(keyIdentity(path, after), initial) ||
        pathKey(afterResolved) !== pathKey(path)) reject("signing key changed while reading");
    const bytes = Buffer.from(buffer.subarray(0, Number(KEY_BYTES)));
    return Object.freeze({ identity: initial, sha256: createHash("sha256").update(bytes).digest("hex"), bytes });
  } finally {
    await file.close();
  }
}

function secretBytes(secret: unknown): Buffer {
  if (typeof secret !== "string" || /[\u0000-\u001f\u007f]/.test(secret)) return reject("secret invalid");
  const bytes = Buffer.from(secret, "utf8");
  if (bytes.length < 32 || bytes.length > 4096 || bytes.toString("utf8") !== secret) return reject("secret invalid");
  return bytes;
}

function validateAccountIdentity(providerId: unknown, opaqueId: unknown): asserts providerId is string {
  if (typeof providerId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(providerId) ||
      typeof opaqueId !== "string" || opaqueId.length < 1 || opaqueId.length > 512 || /[\s\u0000-\u001f\u007f]/.test(opaqueId))
    reject("provider account identity invalid");
}

function stateFor(value: unknown): AuthorityState {
  if (!isProtectedAccountReferenceAuthority(value))
    reject("is not the original authority");
  const state = states.get(value);
  if (!state) return invalidState();
  return state;
}

async function captureCheckoutDirectory(path: string): Promise<DirectoryCapture> {
  try {
    return await captureDirectoryChain(path);
  } catch {
    return reject("checkout invalid");
  }
}

async function captureProtectedDirectory(path: string): Promise<DirectoryCapture> {
  try {
    return await captureDirectoryChain(path);
  } catch {
    return reject("protected directory unavailable");
  }
}

/**
 * Checks a caller-supplied checkout against the private authority namespace.
 * The authority and its root stay private; this assertion returns no paths.
 */
export async function assertProtectedAccountCheckoutDisjoint(
  authority: ProtectedAccountReferenceAuthority,
  checkout: string,
): Promise<void> {
  if (arguments.length !== 2) return reject("checkout assertion arguments invalid");
  const state = stateFor(authority);
  await authority.assertUnchanged();
  let failure: unknown;
  try {
    const checkoutPath = canonicalInputPath(checkout);
    const [rootCapture, checkoutCapture] = await Promise.all([
      captureProtectedDirectory(state.root),
      captureCheckoutDirectory(checkoutPath),
    ]);
    if (pathsOverlap(rootCapture.canonicalPath, checkoutCapture.canonicalPath) ||
        physicalPathsOverlap(rootCapture, checkoutCapture))
      reject("checkout overlaps protected namespace");
  } catch (error) {
    failure = error;
  }
  await authority.assertUnchanged();
  if (failure !== undefined) throw failure;
}

async function captureAndCompare(state: AuthorityState): Promise<void> {
  if (state.invalid) return invalidState();
  const rootCapture = await captureDirectoryChain(state.root);
  if (pathKey(rootCapture.canonicalPath) !== pathKey(state.root) || !sameChain(rootCapture.chain, state.rootChain))
    reject("directory identity changed");
  for (let index = 0; index < state.excludedRoots.length; index++) {
    const excluded = await captureDirectoryChain(state.excludedRoots[index]!);
    if (pathKey(excluded.canonicalPath) !== pathKey(state.excludedRoots[index]!) ||
        !sameChain(excluded.chain, state.excludedChains[index]!)) reject("excluded directory identity changed");
  }
  const key = await readExistingKey(state.keyPath, state.key.identity);
  try { if (key.sha256 !== state.key.sha256) reject("signing key changed"); }
  finally { key.bytes.fill(0); }
  if (state.invalid) return invalidState();
}

async function deriveFor(owner: unknown, providerId: string, opaqueId: string): Promise<string> {
  const state = stateFor(owner);
  if (state.invalid) return invalidState();
  validateAccountIdentity(providerId, opaqueId);
  try {
    await captureAndCompare(state);
    const reference = "account-" + createHmac("sha256", state.protectedKey)
      .update("negi-provider-account/1\0").update(JSON.stringify([providerId, opaqueId])).digest("hex");
    await captureAndCompare(state);
    if (state.invalid) return invalidState();
    return reference;
  } catch {
    state.invalid = true;
    return invalidState();
  }
}

async function assertUnchangedFor(owner: unknown): Promise<void> {
  const state = stateFor(owner);
  if (state.invalid) return invalidState();
  try {
    await captureAndCompare(state);
    if (state.invalid) return invalidState();
  } catch {
    state.invalid = true;
    return invalidState();
  }
}

async function admissionBytes(state: AuthorityState, id: string): Promise<Buffer | null> {
  const path = join(state.root, `task-account-admission-${id}.json`);
  let before: BigIntFileStat;
  try { before = await lstat(path, { bigint: true }) as unknown as BigIntFileStat; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  const valid = (info: BigIntFileStat) => info.isFile() && !info.isSymbolicLink() && (info.mode & MODE_MASK) === REGULAR_MODE &&
    info.nlink === 1n && info.size > 0n && info.size <= BigInt(TASK_PROVIDER_ADMISSION_RECEIPT_LIMIT);
  if (!valid(before) || pathKey(await realpath(path)) !== pathKey(path)) reject("admission record unsafe");
  const identity = keyIdentity(path, before), file = await open(path, "r");
  try {
    const first = await file.stat({ bigint: true }) as unknown as BigIntFileStat;
    if (!valid(first) || !sameKeyIdentity(identity, keyIdentity(path, first))) reject("admission record replaced");
    const buffer = Buffer.alloc(TASK_PROVIDER_ADMISSION_RECEIPT_LIMIT + 1), read = await file.read(buffer, 0, buffer.length, 0);
    const last = await file.stat({ bigint: true }) as unknown as BigIntFileStat;
    const named = await lstat(path, { bigint: true }) as unknown as BigIntFileStat;
    if (read.bytesRead !== Number(before.size) || !valid(last) || !valid(named) ||
        !sameKeyIdentity(identity, keyIdentity(path, last)) || !sameKeyIdentity(identity, keyIdentity(path, named)) ||
        pathKey(await realpath(path)) !== pathKey(path)) reject("admission record changed during reading");
    return Buffer.from(buffer.subarray(0, read.bytesRead));
  } finally { await file.close(); }
}
function admissionContextFor(state: AuthorityState, input: TaskProviderAdmissionEvidenceContext) {
  const context = parseTaskProviderAdmissionEvidenceContext(input);
  if (context.selection.authorityRef !== state.authorityRef || context.selection.referenceVersion !== REFERENCE_VERSION)
    reject("admission issuer differs");
  return context;
}
async function readAdmissionFor(state: AuthorityState, reference: string, expected: TaskProviderAdmissionEvidenceContext) {
  const ref = parseTaskProviderAdmissionReceiptReference(reference), bytes = await admissionBytes(state, ref.id);
  if (!bytes) reject("admission record missing");
  return decodeAccountAdmission(state, bytes, reference, expected);
}
// Legacy generic Task-proof writers cannot authenticate these account-authority
// records even if a host accidentally selects the same disk root and base key.
function accountAdmissionKey(state: AuthorityState): Buffer {
  return createHmac("sha256", state.protectedKey).update("negi-protected-account-admission/1\0").digest();
}
function decodeAccountAdmission(state: AuthorityState, bytes: Buffer, reference: string, expected: TaskProviderAdmissionEvidenceContext) {
  const key = accountAdmissionKey(state);
  try { return decodeSignedTaskProviderAdmissionReceipt(bytes, key, reference, expected); }
  finally { key.fill(0); }
}
/** Signed data only. The original same-child result and live dispatch remain
 * necessary for admission; no receipt can recreate either capability. */
export async function readProtectedAccountAdmissionReceipt(authority: ProtectedAccountReferenceAuthority, reference: string,
  expected: TaskProviderAdmissionEvidenceContext): Promise<TaskProviderAdmissionReceipt> {
  if (arguments.length !== 3) reject("admission read arguments invalid");
  const state = stateFor(authority), context = admissionContextFor(state, expected);
  if (state.invalid) return invalidState();
  try {
    await captureAndCompare(state);
    const receipt = await readAdmissionFor(state, reference, context);
    await captureAndCompare(state);
    if (state.invalid) return invalidState();
    return receipt;
  } catch { state.invalid = true; return reject("admission read unavailable"); }
}
/** The selected account authority owns this separate protected namespace and
 * signing domain. Historical Task-approval keys are never migrated or reused. */
export async function publishProtectedAccountAdmissionReceipt(authority: ProtectedAccountReferenceAuthority, input: unknown,
  expected: TaskProviderAdmissionEvidenceContext, publicationId: string): Promise<Readonly<{ receipt: TaskProviderAdmissionReceipt; evidenceRef: string }>> {
  if (arguments.length !== 4) reject("admission publication arguments invalid");
  const state = stateFor(authority), context = admissionContextFor(state, expected), evidence = parseTaskProviderAdmissionEvidence(input);
  if (state.invalid) return invalidState();
  if (!isTaskProviderAdmissionPublicationId(publicationId)) reject("admission publication identity invalid");
  assertTaskProviderAdmissionEvidenceContext(evidence, context);
  try {
    return await withMasterStorageGuard(state.root, async () => {
      await captureAndCompare(state);
      const prior = async () => {
        const bytes = await admissionBytes(state, publicationId);
        if (!bytes) return null;
        const evidenceRef = taskProviderAdmissionReceiptReference(publicationId, bytes);
        const receipt = decodeAccountAdmission(state, bytes, evidenceRef, context);
        if (!isDeepStrictEqual(receipt.evidence, evidence)) reject("admission publication identity owns different evidence");
        return Object.freeze({ receipt, evidenceRef });
      };
      const existing = await prior();
      if (existing) { await captureAndCompare(state); return existing; }
      await captureAndCompare(state);
      const receipt = createTaskProviderAdmissionReceipt(evidence, publicationId, new Date().toISOString());
      const signingKey = accountAdmissionKey(state);
      let bytes: Buffer;
      try { bytes = encodeSignedTaskProviderAdmissionReceipt(receipt, signingKey); }
      finally { signingKey.fill(0); }
      const final = `task-account-admission-${publicationId}.json`, pending = `${final}.pending-${randomUUID()}`;
      const file = await open(join(state.root, pending), "wx", 0o600);
      try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
      await captureAndCompare(state);
      await publishProtectedTaskProof(state.root, pending, final, bytes);
      await captureAndCompare(state);
      const saved = await prior();
      if (!saved) reject("admission publication missing after commit");
      await captureAndCompare(state);
      return saved;
    });
  } catch { state.invalid = true; return reject("admission publication unavailable"); }
}

function authorityReference(secret: Buffer, root: string, rootChain: readonly DirectoryIdentity[], key: KeyRead): string {
  const rootIdentity = rootChain.map(row => [row.dev.toString(), row.ino.toString(), row.mode.toString()]);
  const identity = JSON.stringify([REFERENCE_VERSION, root, rootIdentity, key.identity.dev.toString(), key.identity.ino.toString(),
    key.identity.mode.toString(), key.identity.size.toString(), key.identity.nlink.toString(), key.identity.mtimeNs.toString(),
    key.identity.ctimeNs.toString(), key.sha256]);
  return "authority-" + createHmac("sha256", secret).update(AUTHORITY_SCHEMA + "\0").update(identity).digest("hex");
}

export async function openProtectedAccountReferenceAuthority(input: {
  root: string;
  secret: string;
  excludedRoots: readonly string[];
}): Promise<ProtectedAccountReferenceAuthority> {
  if (input === null || typeof input !== "object" || Array.isArray(input) || Reflect.ownKeys(input).length !== 3 ||
      !Reflect.ownKeys(input).every(key => typeof key === "string" && ["root", "secret", "excludedRoots"].includes(key)))
    return reject("options invalid");
  const rootInput = canonicalInputPath(input.root);
  const secret = secretBytes(input.secret);
  if (!Array.isArray(input.excludedRoots) || input.excludedRoots.length > MAX_EXCLUDED_ROOTS)
    return reject("excluded roots invalid");
  const excludedInputs = input.excludedRoots.map(canonicalInputPath);
  if (excludedInputs.some(path => pathsOverlap(rootInput, path)))
    return reject("excluded roots overlap");

  const rootCapture = await captureDirectoryChain(rootInput);
  const root = rootCapture.canonicalPath;
  const excludedCaptures: DirectoryCapture[] = [];
  for (const path of excludedInputs) excludedCaptures.push(await captureDirectoryChain(path));
  const excludedRoots = excludedCaptures.map(capture => capture.canonicalPath);
  if (excludedRoots.some(path => pathsOverlap(root, path)))
    return reject("excluded roots overlap");

  const keyPath = join(root, KEY_NAME);
  const key = await readExistingKey(keyPath);
  const protectedKey = createHmac("sha256", secret).update("negi-policy-proofs/1\0").update(key.bytes).digest();
  key.bytes.fill(0);
  const rootAfter = await captureDirectoryChain(root);
  if (pathKey(rootAfter.canonicalPath) !== pathKey(root) || !sameChain(rootAfter.chain, rootCapture.chain))
    return reject("directory identity changed");
  const authorityRef = authorityReference(secret, root, rootCapture.chain, key);
  const state: AuthorityState = {
    root,
    keyPath,
    excludedRoots: Object.freeze(excludedRoots),
    rootChain: rootCapture.chain,
    excludedChains: Object.freeze(excludedCaptures.map(capture => capture.chain)),
    protectedKey,
    key: { identity: key.identity, sha256: key.sha256 },
    authorityRef,
    invalid: false,
  };
  await captureAndCompare(state);
  let authority!: ProtectedAccountReferenceAuthority;
  authority = Object.freeze({
    schema: AUTHORITY_SCHEMA,
    authorityRef,
    referenceVersion: REFERENCE_VERSION,
    derive(this: ProtectedAccountReferenceAuthority, providerId: string, opaqueId: string) {
      return deriveFor(this, providerId, opaqueId);
    },
    assertUnchanged(this: ProtectedAccountReferenceAuthority) {
      return assertUnchangedFor(this);
    },
  });
  originalAuthorities.add(authority);
  states.set(authority, state);
  return authority;
}
