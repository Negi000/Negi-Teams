// Object evidence is a prerequisite for undo, never an undo authorization.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import type { TaskApplicationManifest } from "../../shared/taskApplication.ts";

/** Neutral native declaration. Its bytes describe a file transaction, not
 * human acceptance or a destination application. Existing accepted manifests
 * are structurally compatible without changing their receipt rules. */
export interface NativeApplicationManifest {
  target: TaskApplicationManifest["target"];
  files: Array<{ path: string; operation: "add" | "modify" | "delete";
    before: { sha256: string; bytes: number } | null;
    after: { sha256: string; bytes: number } | null }>;
}

export interface TaskApplicationObject {
  dev: string; ino: string; links: "1"; creation: string; write: string;
  attributes: number; bytes: number; sha256: string;
  security: { information: 7; bytes: number; sha256: string };
  streams: Array<{ name: string; bytes: number; sha256: string }>;
}
export interface TaskApplicationObjectState {
  schema: "negi-task-application-object-state/1";
  operationId: string; phase: "before" | "applied" | "rolled_back"; repository: string;
  files: Array<{ path: string; location: "target" | "backup" | null; backupName: string | null; object: TaskApplicationObject | null }>;
}
export const TASK_APPLICATION_OBJECT_STATE_LIMIT = 2_000_000;
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const fields = (value: unknown, keys: string[]) => Boolean(value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).sort().join() === [...keys].sort().join());
const same = (left: unknown, right: unknown) => canonicalTaskBindingJson(left) === canonicalTaskBindingJson(right);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task application object: " + reason); }
function uint64(value: unknown): value is string {
  return typeof value === "string" && /^(?:0|[1-9][0-9]{0,19})$/u.test(value) && BigInt(value) <= 18_446_744_073_709_551_615n;
}
const size = (value: unknown, max: number) => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= max;
export function applicationObjectStateLeaf(phase: TaskApplicationObjectState["phase"]) {
  return { before: "object-before.json", applied: "object-applied.json", rolled_back: "object-rolled-back.json" }[phase];
}
export function assertApplicationObjectRef(root: string, reference: unknown, phase: TaskApplicationObjectState["phase"]): asserts reference is string {
  check(typeof reference === "string", "state reference missing");
  const match = /^(.*)#sha256=([a-f0-9]{64})$/u.exec(reference);
  check(match && match[1] === join(root, applicationObjectStateLeaf(phase)), "state reference path differs");
}
export function applicationDeleteBackupName(operationId: string, index: number, path: string, gitStorage = false) {
  const prefix = gitStorage ? "negi-retained-original-" : "application-backup-";
  return `${prefix}${operationId}-${index + 1}-${createHash("sha256").update(path).digest("hex").slice(0, 16)}.bin`;
}

export function validateApplicationObjectState(manifest: NativeApplicationManifest, operationId: string,
  phase: TaskApplicationObjectState["phase"], value: unknown): asserts value is TaskApplicationObjectState {
  check(fields(value, ["schema", "operationId", "phase", "repository", "files"]), "state fields differ");
  const state = value as TaskApplicationObjectState;
  check(state.schema === "negi-task-application-object-state/1" && state.operationId === operationId && state.phase === phase &&
    state.repository === manifest.target.repository && Array.isArray(state.files) && state.files.length === manifest.files.length &&
    state.files.length > 0 && state.files.length <= 100 && Buffer.byteLength(JSON.stringify(state)) <= TASK_APPLICATION_OBJECT_STATE_LIMIT,
    "state scope differs");
  let streamCount = 0, streamBytes = 0, gitStorage: boolean | undefined;
  for (const [index, file] of state.files.entries()) {
    const declared = manifest.files[index];
    const absent = phase === "applied" ? false : declared.operation === "add";
    const backup = phase === "applied" && declared.operation === "delete";
    const expected = phase === "applied" && !backup ? declared.after : declared.before;
    check(fields(file, ["path", "location", "backupName", "object"]) && file.path === declared.path &&
      file.location === (absent ? null : backup ? "backup" : "target"), "file location differs");
    if (backup) {
      const git = file.backupName === applicationDeleteBackupName(operationId, index, declared.path, true);
      check((git || file.backupName === applicationDeleteBackupName(operationId, index, declared.path)) &&
        (gitStorage === undefined || gitStorage === git), "delete backup name or layout differs");
      gitStorage = git;
    } else check(file.backupName === null, "unexpected backup name");
    if (absent) { check(file.object === null && expected === null, "absent object differs"); continue; }
    const object = file.object;
    check(expected && fields(object, ["dev", "ino", "links", "creation", "write", "attributes", "bytes", "sha256", "security", "streams"]),
      "object fields differ");
    check(object && uint64(object.dev) && uint64(object.ino) && object.ino !== "0" && object.links === "1" && uint64(object.creation) &&
      uint64(object.write) && size(object.attributes, 0xffff_ffff) && !(object.attributes & (0x10 | 0x400)) &&
      object.bytes === expected.bytes && object.sha256 === expected.sha256 && sha(object.sha256), "object identity or bytes differ");
    check(fields(object.security, ["information", "bytes", "sha256"]) && object.security.information === 7 &&
      size(object.security.bytes, 65_536) && object.security.bytes >= 20 && sha(object.security.sha256), "security evidence differs");
    check(Array.isArray(object.streams) && object.streams.length <= 64, "stream count differs");
    const names = new Set<string>(); let previous: string | null = null;
    for (const stream of object.streams) {
      check(fields(stream, ["name", "bytes", "sha256"]) && typeof stream.name === "string" && stream.name.length <= 255 &&
        /^:[^:\\/\u0000-\u001f\u007f]+:\$DATA$/u.test(stream.name) && size(stream.bytes, 10_000_000) && sha(stream.sha256), "stream evidence differs");
      const key = stream.name.normalize("NFC").toLowerCase();
      check(!names.has(key) && (previous === null || Buffer.compare(Buffer.from(previous), Buffer.from(stream.name)) < 0), "stream order or uniqueness differs");
      names.add(key); previous = stream.name; streamCount++; streamBytes += stream.bytes;
      check(streamCount <= 256 && streamBytes <= 20_000_000, "stream bundle exceeds bound");
    }
  }
}

/** Both snapshots are reachable through signed intent/result references.
 * The terminal object must also agree with the ordinary postimage and journal.
 * This checks preserved owner/group/DACL and named data streams; SACL is outside
 * this schema's authority and is not silently inferred from the DACL. */
export function validateApplicationObjectPair(manifest: NativeApplicationManifest, operationId: string,
  before: TaskApplicationObjectState, terminal: TaskApplicationObjectState, postimage: any, journal: Buffer) {
  validateApplicationObjectState(manifest, operationId, "before", before);
  check(terminal.phase === "applied" || terminal.phase === "rolled_back", "terminal phase differs");
  validateApplicationObjectState(manifest, operationId, terminal.phase, terminal);
  const identities = new Map<string, unknown>();
  for (const row of journal.toString("utf8").trimEnd().split("\n").map(line => JSON.parse(line))) {
    if (row.phase === "apply-done" || row.phase === "rollback-done") identities.set(row.path, row.identity);
  }
  for (const [index, file] of terminal.files.entries()) {
    const original = before.files[index].object, current = file.object, declared = manifest.files[index], visible = postimage.files[index];
    const projection = file.location === "target" && current ?
      { dev: current.dev, ino: current.ino, bytes: current.bytes, sha256: current.sha256 } : null;
    check(visible?.path === file.path && same(visible.info, projection), "postimage object differs");
    if (current && identities.has(file.path)) check(same({ dev: current.dev, ino: current.ino }, identities.get(file.path)), "journal object differs");
    if (!original || !current) continue;
    const stable = (object: TaskApplicationObject) => ({ dev: object.dev, ino: object.ino, links: object.links, creation: object.creation,
      attributes: object.attributes, security: object.security, streams: object.streams });
    check(same(stable(original), stable(current)) && (declared.operation !== "delete" || original.write === current.write),
      "original object metadata differs");
  }
}
