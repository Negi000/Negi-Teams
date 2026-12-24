// Both ends of the physical handoff trial edit the same existing file.
// The ordinary authoring fixture instead asks for a new docs/result.txt.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {join} from "node:path";

export const handoffEdit = {
  path: "docs/base.txt", before: "base\n", after: "base\nNegi Teams handoff trial\n",
} as const;

export function handoffPlan() {
  return {
    title: "引き継ぎ試験の追記", objective: "既存の docs/base.txt に試験用の1行を追記する",
    inScope: ["docs/base.txt に Negi Teams handoff trial を1行追記"],
    outOfScope: ["他のファイルの変更、新規作成、公開"], allowedPaths: [handoffEdit.path],
    invariants: ["元の1行を保持する"], acceptance: ["追記後の全文が指定の2行と一致する"],
    implementationPlan: ["既存文書を確認", "指定の1行を追記", "変更後の全文を照合"],
  };
}

export async function checkHandoffInput(repo: string, allowedPaths: readonly string[]) {
  assert.deepEqual(allowedPaths, [handoffEdit.path], "handoff trial requires the exact edit target");
  assert.equal(await readFile(join(repo, handoffEdit.path), "utf8"), handoffEdit.before);
}

export function handoffVerification(program: string) {
  return [{requirement:"runtime available", program, timeoutMs:10000, args:["-e",
    "require('node:assert/strict').equal(require('node:fs').readFileSync('docs/base.txt','utf8'),"+
      JSON.stringify(handoffEdit.after)+")"]}];
}
