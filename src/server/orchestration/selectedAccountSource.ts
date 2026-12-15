import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, open, realpath, type FileHandle } from "node:fs/promises";
import { removeOwnedWindowsRun } from "../master/windowsOwnedRunCleanup.ts";
import { dirname, join, resolve } from "node:path";
import {
  assertCredentialHomeBindingUnchanged,
  captureCredentialHomeBinding,
  type CredentialHomeBinding,
} from "../master/credentialHomeBinding.ts";
import {
  isProtectedAccountReferenceAuthority,
  type ProtectedAccountReferenceAuthority,
} from "./protectedAccountReference.ts";

const SOURCE_SCHEMA = "negi-selected-account-source/1" as const;
const RUN_SCHEMA = "negi-selected-account-run/1" as const;
const REFERENCE_VERSION = "protected-account-v1" as const;
const MAX_PATH_BYTES = 4096;
const MAX_EXCLUDED_ROOTS = 64;
const MAX_SELECTION_BYTES = 8192;
const MAX_DIRECTORY_DEPTH = 64;
const MAX_CHECKOUT_DIRECTORY_DEPTH = 128;
// The contained launcher also caps ancestry at 64. Reserve runs/run/cwd (or
// out) before exposing readiness so preparation cannot exceed that boundary.
const RUN_DIRECTORY_DEPTH = 3;
const MAX_RUN_ATTEMPTS = 16;
const REGULAR_MODE = 0o100000n;
const DIRECTORY_MODE = 0o040000n;
const MODE_MASK = 0o170000n;
const SOURCE_FAILURE = "Selected account source unavailable";
const RUN_FAILURE = "Selected account run unavailable";
const SOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ACCOUNT_REF_PATTERN = /^account-[a-f0-9]{64}$/;
const SOURCE_REF_PATTERN = /^source-[a-f0-9]{64}$/;

export interface SelectedAccountSource {
  readonly schema: typeof SOURCE_SCHEMA;
  readonly sourceRef: string;
  readonly sourceId: string;
  readonly version: number;
  readonly accountRef: string;
  readonly authorityRef: string;
  readonly referenceVersion: typeof REFERENCE_VERSION;
  assertUnchanged(): Promise<void>;
}

export interface PreparedSelectedAccountRun {
  readonly schema: typeof RUN_SCHEMA;
  readonly sourceRef: string;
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

type FileIdentity = Readonly<{
  readonly path: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mode: bigint;
  readonly size: bigint;
  readonly nlink: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
}>;

type DirectoryIdentity = Readonly<{
  readonly path: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mode: bigint;
}>;

type DirectoryCapture = Readonly<{
  readonly canonicalPath: string;
  readonly chain: readonly DirectoryIdentity[];
}>;

type SelectionData = Readonly<{
  readonly schema: typeof SOURCE_SCHEMA;
  readonly sourceId: string;
  readonly version: number;
  readonly referenceVersion: typeof REFERENCE_VERSION;
  readonly authorityRef: string;
  readonly accountRef: string;
}>;

type SelectionObservation = Readonly<{
  readonly identity: FileIdentity;
  readonly sha256: string;
  readonly data: SelectionData;
}>;

type SourceLayout = Readonly<{
  readonly root: DirectoryCapture;
  readonly home: DirectoryCapture;
  readonly runs: DirectoryCapture;
  readonly selection: SelectionObservation;
  readonly excluded: readonly DirectoryCapture[];
}>;

type SourceState = {
  readonly authority: ProtectedAccountReferenceAuthority;
  readonly root: string;
  readonly home: string;
  readonly runs: string;
  readonly excludedRoots: readonly string[];
  readonly layout: SourceLayout;
  readonly binding: CredentialHomeBinding;
  readonly sourceRef: string;
  readonly source: SelectedAccountSource;
  invalid: boolean;
};

type PreparedRunState = Readonly<{
  readonly source: SelectedAccountSource;
  readonly namespace: string;
  readonly paths: Readonly<{
    readonly taskCwd: string;
    readonly codexHome: string;
    readonly runRoot: string;
  }>;
  readonly home: CredentialHomeBinding;
  readonly directory: DirectoryCapture;
}>;

const originalSources = new WeakSet<object>();
const sourceStates = new WeakMap<object, SourceState>();
const preparedRuns = new WeakMap<object, PreparedRunState>();
const releasedRuns = new WeakSet<object>();
const releaseOperations = new WeakMap<object, Promise<void>>();

export function isSelectedAccountSource(value: unknown): value is SelectedAccountSource {
  return value !== null && typeof value === "object" && originalSources.has(value) && sourceStates.has(value);
}

export function selectedAccountSourceUsesAuthority(source: SelectedAccountSource, authority: ProtectedAccountReferenceAuthority): boolean {
  const state = sourceStates.get(source);
  return state !== undefined && !state.invalid && state.authority === authority;
}

function sourceError(): never {
  throw Error(SOURCE_FAILURE);
}

function runError(): never {
  throw Error(RUN_FAILURE);
}

function pathKey(value: string): string {
  const normalized = resolve(value);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function samePath(left: string, right: string): boolean {
  return pathKey(left) === pathKey(right);
}

function pathIsSameOrChild(parent: string, child: string): boolean {
  const parentKey = pathKey(parent);
  const childKey = pathKey(child);
  if (parentKey === childKey) return true;
  const separator = process.platform === "win32" ? "\\" : "/";
  return childKey.startsWith(parentKey.endsWith(separator) ? parentKey : `${parentKey}${separator}`);
}

function pathsOverlap(left: string, right: string): boolean {
  return pathIsSameOrChild(left, right) || pathIsSameOrChild(right, left);
}

function canonicalInputPath(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || Buffer.byteLength(value, "utf8") > MAX_PATH_BYTES ||
      Buffer.from(value, "utf8").toString("utf8") !== value || /[\u0000-\u001f\u007f]/.test(value)) sourceError();
  if (process.platform === "win32") {
    if (!/^[A-Za-z]:\\/.test(value) || value.includes("/") || value.startsWith("\\\\") || value.includes("\\\\") ||
        value.length > 3 && value.endsWith("\\")) sourceError();
    const parts = value.slice(3).split("\\");
    if (parts.some(part => part.length === 0 || part === "." || part === ".." || part.endsWith(".") || part.endsWith(" ") ||
        part.includes(":") || /[<>"|?*]/.test(part) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part))) sourceError();
  } else if (!value.startsWith("/") || value.length > 1 && value.endsWith("/")) sourceError();
  const normalized = resolve(value);
  if (pathKey(normalized) !== pathKey(value)) sourceError();
  return normalized;
}

function sameFileIdentity(left: FileIdentity, right: FileIdentity): boolean {
  return samePath(left.path, right.path) && left.dev === right.dev && left.ino === right.ino && left.mode === right.mode &&
    left.size === right.size && left.nlink === right.nlink && left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
}

function fileIdentity(path: string, stat: BigIntFileStat): FileIdentity {
  return Object.freeze({ path, dev: stat.dev, ino: stat.ino, mode: stat.mode, size: stat.size, nlink: stat.nlink,
    mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs });
}

function sameDirectoryIdentity(left: DirectoryIdentity, right: DirectoryIdentity): boolean {
  return samePath(left.path, right.path) && left.dev === right.dev && left.ino === right.ino && left.mode === right.mode;
}

function sameDirectoryChain(left: readonly DirectoryIdentity[], right: readonly DirectoryIdentity[]): boolean {
  return left.length === right.length && left.every((entry, index) => sameDirectoryIdentity(entry, right[index]!));
}

function samePhysicalDirectoryIdentity(left: DirectoryIdentity, right: DirectoryIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.mode === right.mode;
}

function physicalPathsOverlap(left: DirectoryCapture, right: DirectoryCapture): boolean {
  const descendantOf = (child: DirectoryCapture, parent: DirectoryCapture): boolean => {
    if (child.chain.length < parent.chain.length) return false;
    const offset = child.chain.length - parent.chain.length;
    return parent.chain.every((entry, index) => samePhysicalDirectoryIdentity(entry, child.chain[offset + index]!));
  };
  return descendantOf(left, right) || descendantOf(right, left);
}

function sameDirectoryCapture(left: DirectoryCapture, right: DirectoryCapture): boolean {
  return samePath(left.canonicalPath, right.canonicalPath) && sameDirectoryChain(left.chain, right.chain);
}

function assertDirectoryStat(stat: BigIntFileStat): void {
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & MODE_MASK) !== DIRECTORY_MODE) sourceError();
}

function assertSelectionStat(stat: BigIntFileStat): void {
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & MODE_MASK) !== REGULAR_MODE || stat.nlink !== 1n ||
      stat.size > BigInt(MAX_SELECTION_BYTES)) sourceError();
}

async function captureDirectoryChain(path: string, maxDepth = MAX_DIRECTORY_DEPTH): Promise<DirectoryCapture> {
  const chain: DirectoryIdentity[] = [];
  let canonicalPath: string | undefined;
  for (let current = path, depth = 0; ; depth += 1) {
    if (depth >= maxDepth) sourceError();
    const stat = await lstat(current, { bigint: true }) as unknown as BigIntFileStat;
    assertDirectoryStat(stat);
    const physical = await realpath(current);
    if (!samePath(physical, current)) sourceError();
    canonicalPath ??= physical;
    chain.push(Object.freeze({ path: current, dev: stat.dev, ino: stat.ino, mode: stat.mode }));
    const parent = dirname(current);
    if (samePath(parent, current)) return Object.freeze({ canonicalPath, chain: Object.freeze(chain) });
    current = parent;
  }
}

function assertPhysicalDescendant(child: DirectoryCapture, parent: DirectoryCapture): void {
  if (child.chain.length <= parent.chain.length) sourceError();
  const offset = child.chain.length - parent.chain.length;
  if (!sameDirectoryChain(child.chain.slice(offset), parent.chain)) sourceError();
}

function ownKeys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Reflect.ownKeys(value);
  return keys.length === expected.length && keys.every(key => typeof key === "string" && expected.includes(key));
}

function parseSelection(bytes: Buffer, authorityRef: string): SelectionData {
  let parsed: unknown;
  try {
    const text = bytes.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(bytes)) sourceError();
    parsed = JSON.parse(text) as unknown;
  } catch {
    sourceError();
  }
  const expected = ["schema", "sourceId", "version", "referenceVersion", "authorityRef", "accountRef"] as const;
  if (!ownKeys(parsed, expected) || parsed.schema !== SOURCE_SCHEMA || typeof parsed.sourceId !== "string" ||
      !SOURCE_ID_PATTERN.test(parsed.sourceId) || typeof parsed.version !== "number" ||
      !Number.isSafeInteger(parsed.version) || parsed.version <= 0 || parsed.referenceVersion !== REFERENCE_VERSION ||
      parsed.authorityRef !== authorityRef || typeof parsed.accountRef !== "string" ||
      !ACCOUNT_REF_PATTERN.test(parsed.accountRef)) sourceError();
  return Object.freeze({ schema: SOURCE_SCHEMA, sourceId: parsed.sourceId, version: parsed.version,
    referenceVersion: REFERENCE_VERSION, authorityRef, accountRef: parsed.accountRef });
}

async function readSelection(path: string, authorityRef: string, expected?: FileIdentity): Promise<SelectionObservation> {
  const before = await lstat(path, { bigint: true }) as unknown as BigIntFileStat;
  assertSelectionStat(before);
  const initial = fileIdentity(path, before);
  if (expected && !sameFileIdentity(initial, expected)) sourceError();
  if (!samePath(await realpath(path), path)) sourceError();
  let handle: FileHandle | null = null;
  try {
    handle = await open(path, "r");
    const fdBefore = await handle.stat({ bigint: true }) as unknown as BigIntFileStat;
    assertSelectionStat(fdBefore);
    if (!sameFileIdentity(fileIdentity(path, fdBefore), initial)) sourceError();
    const bytes = Buffer.alloc(MAX_SELECTION_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const result = await handle.read(bytes, length, bytes.length - length, null);
      if (result.bytesRead <= 0) break;
      length += result.bytesRead;
    }
    if (length > MAX_SELECTION_BYTES || length !== Number(initial.size)) sourceError();
    const fdAfter = await handle.stat({ bigint: true }) as unknown as BigIntFileStat;
    const pathAfter = await lstat(path, { bigint: true }) as unknown as BigIntFileStat;
    assertSelectionStat(fdAfter);
    assertSelectionStat(pathAfter);
    const fdIdentity = fileIdentity(path, fdAfter);
    const pathIdentity = fileIdentity(path, pathAfter);
    if (!sameFileIdentity(fdIdentity, initial) || !sameFileIdentity(pathIdentity, initial) ||
        !samePath(await realpath(path), path)) sourceError();
    const payload = bytes.subarray(0, length);
    const data = parseSelection(payload, authorityRef);
    return Object.freeze({ identity: initial, sha256: createHash("sha256").update(payload).digest("hex"), data });
  } finally {
    if (handle !== null) await handle.close();
  }
}

async function captureLayout(root: string, excludedRoots: readonly string[], authorityRef: string,
  expected?: SourceLayout): Promise<SourceLayout> {
  const rootCapture = await captureDirectoryChain(root);
  if (rootCapture.chain.length + RUN_DIRECTORY_DEPTH > MAX_DIRECTORY_DEPTH) sourceError();
  if (!samePath(rootCapture.canonicalPath, root)) sourceError();
  const home = join(root, "home");
  const runs = join(root, "runs");
  const homeCapture = await captureDirectoryChain(home);
  const runsCapture = await captureDirectoryChain(runs);
  assertPhysicalDescendant(homeCapture, rootCapture);
  assertPhysicalDescendant(runsCapture, rootCapture);
  const selection = await readSelection(join(root, "selection.json"), authorityRef, expected?.selection.identity);
  const excluded = Object.freeze(await Promise.all(excludedRoots.map(path => captureDirectoryChain(path))));
  const layout = Object.freeze({ root: rootCapture, home: homeCapture, runs: runsCapture, selection, excluded });
  if (expected) assertSameLayout(layout, expected);
  return layout;
}

function assertSameLayout(left: SourceLayout, right: SourceLayout): void {
  if (!sameDirectoryCapture(left.root, right.root) || !sameDirectoryCapture(left.home, right.home) ||
      !sameDirectoryCapture(left.runs, right.runs) || !sameFileIdentity(left.selection.identity, right.selection.identity) ||
      left.selection.sha256 !== right.selection.sha256 || JSON.stringify(left.selection.data) !== JSON.stringify(right.selection.data) ||
      left.excluded.length !== right.excluded.length || left.excluded.some((capture, index) => !sameDirectoryCapture(capture, right.excluded[index]!))) sourceError();
}

function layoutInventory(layout: SourceLayout, binding: CredentialHomeBinding): string {
  const directory = (capture: DirectoryCapture) => capture.chain.map(entry => [entry.path, entry.dev.toString(), entry.ino.toString(), entry.mode.toString()]);
  const selection = layout.selection;
  return JSON.stringify({
    root: directory(layout.root), home: directory(layout.home), runs: directory(layout.runs), excluded: layout.excluded.map(directory),
    selection: { identity: [selection.identity.dev.toString(), selection.identity.ino.toString(), selection.identity.mode.toString(),
      selection.identity.size.toString(), selection.identity.nlink.toString(), selection.identity.mtimeNs.toString(), selection.identity.ctimeNs.toString()],
      sha256: selection.sha256, data: selection.data },
    binding: binding.credentialPin,
  });
}

function stateFor(value: unknown): SourceState {
  if (value === null || typeof value !== "object" || !originalSources.has(value)) return sourceError();
  const state = sourceStates.get(value);
  if (!state || state.invalid) return sourceError();
  return state;
}

async function captureCheckoutDirectory(path: string): Promise<DirectoryCapture> {
  try {
    return await captureDirectoryChain(path, MAX_CHECKOUT_DIRECTORY_DEPTH);
  } catch {
    return sourceError();
  }
}

async function captureSourceDirectory(path: string): Promise<DirectoryCapture> {
  try {
    return await captureDirectoryChain(path);
  } catch {
    return sourceError();
  }
}

/**
 * Checks a caller-supplied checkout against the private selected-source namespace.
 * The source and its roots stay private; this assertion returns no paths.
 */
export async function assertSelectedSourceCheckoutDisjoint(
  source: SelectedAccountSource,
  checkout: string,
): Promise<void> {
  if (arguments.length !== 2) return sourceError();
  const state = stateFor(source);
  await source.assertUnchanged();
  let failure: unknown;
  try {
    const checkoutPath = canonicalInputPath(checkout);
    const [rootCapture, checkoutCapture] = await Promise.all([
      captureSourceDirectory(state.root),
      captureCheckoutDirectory(checkoutPath),
    ]);
    if (pathsOverlap(rootCapture.canonicalPath, checkoutCapture.canonicalPath) ||
        physicalPathsOverlap(rootCapture, checkoutCapture))
      sourceError();
  } catch (error) {
    failure = error;
  }
  await source.assertUnchanged();
  if (failure !== undefined) throw failure;
}

async function assertStable(state: SourceState): Promise<void> {
  await state.authority.assertUnchanged();
  const first = await captureLayout(state.root, state.excludedRoots, state.authority.authorityRef, state.layout);
  await assertCredentialHomeBindingUnchanged(state.binding, state.root, [state.runs]);
  const second = await captureLayout(state.root, state.excludedRoots, state.authority.authorityRef, first);
  await state.authority.assertUnchanged();
  assertSameLayout(second, state.layout);
}

async function assertUnchangedFor(owner: unknown): Promise<void> {
  const state = stateFor(owner);
  try {
    await assertStable(state);
    if (state.invalid) sourceError();
  } catch {
    state.invalid = true;
    sourceError();
  }
}

function validateOpenInput(input: unknown): {
  readonly root: string;
  readonly authority: ProtectedAccountReferenceAuthority;
  readonly excludedRoots: readonly string[];
} {
  if (input === null || typeof input !== "object" || Array.isArray(input)) sourceError();
  const keys = Reflect.ownKeys(input);
  if (keys.length !== 3 || !keys.every(key => typeof key === "string" && ["root", "authority", "excludedRoots"].includes(key))) sourceError();
  const record = input as Record<string, unknown>;
  const root = canonicalInputPath(record.root);
  if (!isProtectedAccountReferenceAuthority(record.authority)) sourceError();
  if (!Array.isArray(record.excludedRoots) || record.excludedRoots.length > MAX_EXCLUDED_ROOTS) sourceError();
  const excludedRoots = Object.freeze(record.excludedRoots.map(canonicalInputPath));
  if (excludedRoots.some(path => pathsOverlap(root, path))) sourceError();
  return Object.freeze({ root, authority: record.authority, excludedRoots });
}

async function openSource(input: unknown): Promise<SelectedAccountSource> {
  const options = validateOpenInput(input);
  const authority = options.authority;
  await authority.assertUnchanged();
  const layout = await captureLayout(options.root, options.excludedRoots, authority.authorityRef);
  const home = join(options.root, "home");
  const runs = join(options.root, "runs");
  const binding = await captureCredentialHomeBinding(home, options.root, [runs]);
  const stableLayout = await captureLayout(options.root, options.excludedRoots, authority.authorityRef, layout);
  await assertCredentialHomeBindingUnchanged(binding, options.root, [runs]);
  await authority.assertUnchanged();
  const inventoryHash = createHash("sha256").update(layoutInventory(stableLayout, binding)).digest("hex");
  const derived = await authority.derive("negi-selected-source", inventoryHash);
  if (!ACCOUNT_REF_PATTERN.test(derived)) sourceError();
  const sourceRef = `source-${derived.slice("account-".length)}`;
  if (!SOURCE_REF_PATTERN.test(sourceRef)) sourceError();
  const finalLayout = await captureLayout(options.root, options.excludedRoots, authority.authorityRef, stableLayout);
  await assertCredentialHomeBindingUnchanged(binding, options.root, [runs]);
  await authority.assertUnchanged();
  const sourceState = {} as SourceState;
  let source!: SelectedAccountSource;
  source = Object.freeze({
    schema: SOURCE_SCHEMA,
    sourceRef,
    sourceId: finalLayout.selection.data.sourceId,
    version: finalLayout.selection.data.version,
    accountRef: finalLayout.selection.data.accountRef,
    authorityRef: authority.authorityRef,
    referenceVersion: REFERENCE_VERSION,
    assertUnchanged(this: SelectedAccountSource) {
      return assertUnchangedFor(this);
    },
  });
  Object.assign(sourceState, { authority, root: options.root, home, runs, excludedRoots: options.excludedRoots,
    layout: finalLayout, binding, sourceRef, source, invalid: false });
  originalSources.add(source);
  sourceStates.set(source, sourceState);
  return source;
}

export async function openSelectedAccountSource(input: {
  root: string;
  authority: ProtectedAccountReferenceAuthority;
  excludedRoots: readonly string[];
}): Promise<SelectedAccountSource> {
  try {
    return await openSource(input);
  } catch (error) {
    if (error instanceof Error && error.message === SOURCE_FAILURE) throw error;
    throw Error(SOURCE_FAILURE);
  }
}

function preparedStateFor(value: unknown, allowReleased = false): PreparedRunState {
  if (value === null || typeof value !== "object") return runError();
  const state = preparedRuns.get(value);
  if (!state || !allowReleased && releasedRuns.has(value)) return runError();
  return state;
}

async function removeOwnedRun(directory: DirectoryCapture, sourceState: SourceState): Promise<void> {
  const runs = await captureDirectoryChain(sourceState.runs), root = await captureDirectoryChain(sourceState.root);
  if (!sameDirectoryCapture(runs, sourceState.layout.runs) || !sameDirectoryCapture(root, sourceState.layout.root)) runError();
  const target = directory.canonicalPath;
  // Final absolute target and physical identity must still be this capability's
  // exclusive direct child. Never delete a replacement, alias or source root.
  if (!samePath(dirname(target), runs.canonicalPath) || !/^run-[a-f0-9]{32}$/.test(target.slice(dirname(target).length + 1))) runError();
  const current = await captureDirectoryChain(target);
  if (!sameDirectoryCapture(current, directory)) runError();
  assertPhysicalDescendant(current, runs); assertPhysicalDescendant(current, root);
  await removeOwnedWindowsRun(target, current.chain);
}

/** Owner calls only after no launch or confirmed empty Job. Native uncertainty
 * retains its directory; ordinary JSON or a cloned capability cannot delete it. */
export async function releasePreparedSelectedAccountRun(run: PreparedSelectedAccountRun): Promise<void> {
  const state = preparedStateFor(run, true);
  const prior = releaseOperations.get(run); if (prior) return prior;
  if (releasedRuns.has(run)) return;
  const sourceState = sourceStates.get(state.source)!;
  const operation = (async () => {
    try { await removeOwnedRun(state.directory, sourceState); releasedRuns.add(run); }
    catch { sourceState.invalid = true; runError(); }
  })();
  releaseOperations.set(run, operation); return operation;
}

async function createRun(source: SelectedAccountSource): Promise<PreparedSelectedAccountRun> {
  const sourceState = stateFor(source);
  await source.assertUnchanged();
  const runParent = sourceState.runs;
  let runDirectory: string | undefined;
  for (let attempt = 0; attempt < MAX_RUN_ATTEMPTS; attempt += 1) {
    const name = `run-${randomBytes(16).toString("hex")}`;
    const candidate = join(runParent, name);
    try {
      await mkdir(candidate, { recursive: false, mode: 0o700 });
      runDirectory = candidate;
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  if (!runDirectory) throw Error(RUN_FAILURE);
  let runCapture:DirectoryCapture;
  try { runCapture = await captureDirectoryChain(runDirectory); }
  catch { sourceState.invalid = true; runError(); }
  try {
  const taskCwd = join(runDirectory, "cwd");
  const out = join(runDirectory, "out");
  await mkdir(taskCwd, { recursive: false, mode: 0o700 });
  await mkdir(out, { recursive: false, mode: 0o700 });
  const cwdCapture = await captureDirectoryChain(taskCwd);
  const outCapture = await captureDirectoryChain(out);
  const rootCapture = await captureDirectoryChain(sourceState.root);
  assertPhysicalDescendant(runCapture, rootCapture);
  assertPhysicalDescendant(cwdCapture, rootCapture);
  assertPhysicalDescendant(outCapture, rootCapture);
  const home = await captureCredentialHomeBinding(sourceState.home, sourceState.root, [out, taskCwd]);
  await source.assertUnchanged();
  const paths = Object.freeze({ taskCwd, codexHome: sourceState.home, runRoot: out });
  const prepared = Object.freeze({ schema: RUN_SCHEMA, sourceRef: source.sourceRef });
  preparedRuns.set(prepared, Object.freeze({ source, namespace: sourceState.root, paths, home, directory: runCapture }));
  return prepared;
  } catch (error) {
    try { await removeOwnedRun(runCapture, sourceState); } catch { sourceState.invalid = true; }
    throw error;
  }
}

export async function prepareSelectedAccountRun(source: SelectedAccountSource): Promise<PreparedSelectedAccountRun> {
  try {
    if (!isSelectedAccountSource(source)) sourceError();
    return await createRun(source);
  } catch (error) {
    if (error instanceof Error && error.message === RUN_FAILURE) throw error;
    throw Error(RUN_FAILURE);
  }
}

/** Task3's new generated run must remain on D. Check the original source before
 * allocating any directory; never move/adopt its credential home or use an override. */
export async function prepareSelectedAccountTask3Run(source: SelectedAccountSource): Promise<PreparedSelectedAccountRun> {
  const state = stateFor(source);
  if (arguments.length !== 1 || process.platform !== "win32" || !/^D:\\/i.test(state.root))
    throw Error("Task3 selected source requires an existing D namespace");
  await source.assertUnchanged();
  return prepareSelectedAccountRun(source);
}

export function readPreparedSelectedAccountRun(run: PreparedSelectedAccountRun): Readonly<{
  readonly source: SelectedAccountSource;
  readonly namespace: string;
  readonly paths: Readonly<{
    readonly taskCwd: string;
    readonly codexHome: string;
    readonly runRoot: string;
  }>;
  readonly home: CredentialHomeBinding;
}> {
  const state = preparedStateFor(run);
  return Object.freeze({ source: state.source, namespace: state.namespace, paths: state.paths, home: state.home });
}
