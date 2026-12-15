import assert from "node:assert/strict";
import test from "node:test";
import { join, resolve } from "node:path";
import { assertApplicationInspectionParents } from "../src/server/orchestration/taskApplicationUndoPreview.ts";
import type { TaskApplicationInspection } from "../src/server/orchestration/taskApplicationInspectionNative.ts";
const repository = resolve("E:/Negi-Teams/.qa-temp/parent-inspection-fixture");
function fixture() {
  const parents = [{ path: join(repository, "nested"), dev: "1", ino: "2" }, { path: repository, dev: "1", ino: "1" }];
  const postimage = { files: [{ path: "nested/file.txt", parents: structuredClone(parents) }] };
  const inspection = { state: { repository }, parents: structuredClone(parents) } as TaskApplicationInspection;
  return { postimage, inspection };
}
test("undo inspection compares the complete ancestor chain to signed terminal identities", () => {
  const f = fixture(); assert.equal(assertApplicationInspectionParents(f.postimage, f.inspection).size, 2);
  f.inspection.parents[0].ino = "999";
  assert.throws(() => assertApplicationInspectionParents(f.postimage, f.inspection), /signed terminal/);
});
test("undo inspection rejects missing, duplicate, reordered, or root-only signed parents", () => {
  const missing = fixture(); missing.inspection.parents.shift();
  assert.throws(() => assertApplicationInspectionParents(missing.postimage, missing.inspection), /missing/);
  const duplicate = fixture(); duplicate.inspection.parents.push(structuredClone(duplicate.inspection.parents[0]));
  assert.throws(() => assertApplicationInspectionParents(duplicate.postimage, duplicate.inspection), /duplicate/);
  const reversed = fixture(); reversed.postimage.files[0].parents.reverse();
  assert.throws(() => assertApplicationInspectionParents(reversed.postimage, reversed.inspection), /signed terminal/);
  const rootOnly = fixture(); rootOnly.postimage.files[0].parents.shift();
  assert.throws(() => assertApplicationInspectionParents(rootOnly.postimage, rootOnly.inspection), /signed terminal/);
});
