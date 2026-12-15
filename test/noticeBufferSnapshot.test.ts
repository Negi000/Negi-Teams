import assert from "node:assert/strict";
import { test } from "node:test";
import { NoticeBuffer } from "../src/server/noticeBuffer.ts";

test("replay snapshots cannot rewrite retained notice text, identity or time", () => {
  const buffer = new NoticeBuffer(2);
  buffer.push("master", "起動を保留しました", 100);
  const snapshot = buffer.list();
  snapshot[0]!.id = "changed"; snapshot[0]!.text = "changed"; snapshot[0]!.ts = 999;
  snapshot.push({ id:"extra", text:"extra", ts:200 });
  assert.deepEqual(buffer.list(), [{ id:"master", text:"起動を保留しました", ts:100 }]);
  assert.equal(buffer.size, 1);
});

test("two replay consumers receive independent records", () => {
  const buffer = new NoticeBuffer(); buffer.push("worker", "検証が完了しました", 200);
  const first = buffer.list(), second = buffer.list();
  assert.notEqual(first, second); assert.notEqual(first[0], second[0]);
  second[0]!.text = "consumer edit";
  assert.equal(first[0]!.text, "検証が完了しました");
});

test("snapshots preserve chronological eviction and disabled storage", () => {
  const buffer = new NoticeBuffer(2);
  for (const ts of [1,2,3]) buffer.push("master", String(ts), ts);
  assert.deepEqual(buffer.list(), [{id:"master",text:"2",ts:2},{id:"master",text:"3",ts:3}]);
  assert.equal(buffer.size, 2);
  const disabled = new NoticeBuffer(0); disabled.push("master", "ignored", 10);
  assert.deepEqual(disabled.list(), []); assert.equal(disabled.size, 0);
});
