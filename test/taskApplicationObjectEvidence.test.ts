import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { applicationDeleteBackupName, assertApplicationObjectRef, validateApplicationObjectPair, validateApplicationObjectState,
  type TaskApplicationObject, type TaskApplicationObjectState } from "../src/server/orchestration/taskApplicationObjectEvidence.ts";
import type { TaskApplicationManifest } from "../src/shared/taskApplication.ts";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function fixture() {
  const operationId = randomUUID(), repository = resolve(tmpdir(), "object-evidence-contract");
  const bytes = (text: string) => ({ sha256: hash(text), bytes: Buffer.byteLength(text), mode: "100644" });
  const manifest = { target: { repository }, files: [
    { path: "modify.txt", operation: "modify", before: { ...bytes("old"), blob: "a".repeat(40) }, after: bytes("new") },
    { path: "delete.txt", operation: "delete", before: { ...bytes("gone"), blob: "b".repeat(40) }, after: null },
    { path: "nested/add.txt", operation: "add", before: null, after: bytes("added") },
  ] } as TaskApplicationManifest;
  const object = (index: number, side: "before" | "after"): TaskApplicationObject => ({ dev: "10", ino: String(index + 1), links: "1",
    creation: "12345", write: "23456", attributes: 32, ...manifest.files[index][side]!,
    security: { information: 7, bytes: 96, sha256: hash("owner group dacl") },
    streams: [{ name: ":fixture:$DATA", bytes: 3, sha256: hash("ads") }] });
  const cleanObject = (index: number, side: "before" | "after") => {
    const { mode: _m, blob: _b, ...rest } = object(index, side) as TaskApplicationObject & { mode: string; blob?: string };
    return rest;
  };
  const before: TaskApplicationObjectState = { schema: "negi-task-application-object-state/1", operationId, repository, phase: "before",
    files: manifest.files.map((file, i) => ({ path: file.path, location: file.before ? "target" : null, backupName: null,
      object: file.before ? cleanObject(i, "before") : null })) };
  const terminal: TaskApplicationObjectState = { ...structuredClone(before), phase: "applied",
    files: manifest.files.map((file, i) => ({ path: file.path, location: file.operation === "delete" ? "backup" : "target",
      backupName: file.operation === "delete" ? applicationDeleteBackupName(operationId, i, file.path) : null,
      object: cleanObject(i, file.operation === "delete" ? "before" : "after") })) };
  const postimage = { files: terminal.files.map(file => ({ path: file.path, info: file.location === "target" ?
    { dev: file.object!.dev, ino: file.object!.ino, bytes: file.object!.bytes, sha256: file.object!.sha256 } : null })) };
  const journal = Buffer.from(terminal.files.map(file => JSON.stringify({ phase: "apply-done", path: file.path,
    identity: { dev: file.object!.dev, ino: file.object!.ino } })).join("\n") + "\n");
  return { manifest, operationId, before, terminal, postimage, journal, repository };
}

test("mixed object evidence binds original deletes, surviving objects, journal identity and visible postimage", () => {
  const f = fixture();
  validateApplicationObjectPair(f.manifest, f.operationId, f.before, f.terminal, f.postimage, f.journal);
  const modified = structuredClone(f.terminal); modified.files[0].object!.write = "99999";
  validateApplicationObjectPair(f.manifest, f.operationId, f.before, modified, f.postimage, f.journal);
});

test("equal primary bytes do not authorize changed owner/DACL, ADS, attributes, birthtime or replacement objects", () => {
  const f = fixture();
  for (const alter of [
    (o: TaskApplicationObject) => { o.security.sha256 = hash("foreign ACL"); },
    (o: TaskApplicationObject) => { o.streams[0].sha256 = hash("foreign stream"); },
    (o: TaskApplicationObject) => { o.attributes = 2; },
    (o: TaskApplicationObject) => { o.creation = "77777"; },
    (o: TaskApplicationObject) => { o.ino = "999"; },
    (o: TaskApplicationObject) => { o.write = "55555"; },
  ]) {
    const terminal = structuredClone(f.terminal); alter(terminal.files[1].object!);
    assert.throws(() => validateApplicationObjectPair(f.manifest, f.operationId, f.before, terminal, f.postimage, f.journal),
      /original object metadata|journal object/);
  }
});

test("object state rejects wrong location, backup name, hardlinks, SACL authority, stream aliases and oversize data", () => {
  const f = fixture();
  const rejects = (change: (state: TaskApplicationObjectState) => void) => {
    const state = structuredClone(f.terminal); change(state);
    assert.throws(() => validateApplicationObjectState(f.manifest, f.operationId, "applied", state));
  };
  rejects(s => { s.files[1].location = "target"; });
  rejects(s => { s.files[1].backupName = "foreign.bin"; });
  rejects(s => { (s.files[0].object as any).links = "2"; });
  rejects(s => { (s.files[0].object as any).security.information = 15; });
  rejects(s => { s.files[0].object!.streams.push({ ...s.files[0].object!.streams[0], name: ":FIXTURE:$DATA" }); });
  rejects(s => { s.files[0].object!.streams[0].bytes = 10_000_001; });
  rejects(s => { s.files[0].object!.streams[0].name = "::$DATA"; });
  rejects(s => { s.files[0].object!.streams[0].name = ":../foreign:$DATA"; });
  rejects(s => { s.files[0].object!.creation = "18446744073709551616"; });
  rejects(s => { s.files[0].object!.attributes |= 0x400; });
});

test("a well-formed native object cannot be substituted for a different postimage or journal", () => {
  const f = fixture(), postimage = structuredClone(f.postimage);
  postimage.files[0].info!.ino = "777";
  assert.throws(() => validateApplicationObjectPair(f.manifest, f.operationId, f.before, f.terminal, postimage, f.journal), /postimage object/);
  const journal = Buffer.from(f.journal.toString().replace('"ino":"2"', '"ino":"888"'));
  assert.throws(() => validateApplicationObjectPair(f.manifest, f.operationId, f.before, f.terminal, f.postimage, journal), /journal object/);
});

test("state references are exact phase leaves, never a backup, sibling operation or path traversal", () => {
  const root = resolve(tmpdir(), "object-reference-contract"), suffix = "#sha256=" + hash("fixture");
  assertApplicationObjectRef(root, join(root, "object-before.json") + suffix, "before");
  for (const path of [join(root, "object-applied.json"), join(root, "before-0.bin"), join(root, "../other/object-before.json")]) {
    assert.throws(() => assertApplicationObjectRef(root, path + suffix, "before"), /state reference path/);
  }
  assert.throws(() => assertApplicationObjectRef(root, root + "/child/../object-before.json" + suffix, "before"), /state reference path/);
});
