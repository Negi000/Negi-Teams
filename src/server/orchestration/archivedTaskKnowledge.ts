// Interpret the original signed Knowledge selection. No current journal,
// retained-code execution, filesystem access or operation authority.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { decodeHumanReviewReceipt, type HumanReviewReceipt } from "./humanReviewProof.ts";
import type { ArchivedTaskCompilerInventory } from "./archivedTaskCompiler.ts";
import { supportsArchivedTaskNotePolicy } from "./archivedTaskNoteSemantics.ts";
import { parseVaultNoteBytes, pythonCasefold, type ParsedVaultNote } from "./vaultNoteBytes.ts";
import { vaultTaskSourcePath } from "./vaultTaskSourceEvidence.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";

export const ARCHIVED_KNOWLEDGE_POLICY = Object.freeze({
  id: "negi-archive-historical-knowledge-selection/1",
  knowledgeSha256: "76eea021917340f7d083d2fce643788a6d0212cedaca8dea5190908ffa3919d8",
  authoringSha256: "39e7e652ed3d73622fa57e52f3d0ee180d23d1c4376571aeb7aea4e1d44c138a",
});
export interface ArchivedKnowledgeContextSource { id: string; kind: string; path: string; sha256: string }
export interface ArchivedTaskKnowledgeInput {
  compiler: ArchivedTaskCompilerInventory | null;
  selection: Buffer | null;
  key: Buffer | null;
  proofRef: string | undefined;
  proofRoot: string;
  vaultRoot: string;
  project: string;
  requestId: string;
  taskId: string;
  taskClass: string;
  contextSources: ReadonlyArray<ArchivedKnowledgeContextSource>;
}
const sha = /^[0-9a-f]{64}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
function check(value: unknown, reason: string): asserts value {
  if (!value) throw Error("Archived Task Knowledge: " + reason);
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string");
}
function hasIsolatedSurrogate(text: string) {
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(++at);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
    } else if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
}
function validJsonStrings(value: unknown): boolean {
  if (typeof value === "string") return !hasIsolatedSurrogate(value);
  if (Array.isArray(value)) return value.every(validJsonStrings);
  if (object(value)) return Object.entries(value).every(([key, child]) => !hasIsolatedSurrogate(key) && validJsonStrings(child));
  return value === null || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value);
}
/** Windows Python normcase uses the original OS's LCMapStringEx rules.
 * Those rules are not retained by the archive. Exact characters and ASCII
 * case differences are stable; non-ASCII case-equivalence stays unproven. */
function originalVaultPathMatch(left: string, right: string): boolean | null {
  if (process.platform !== "win32") return left === right;
  const ascii = (path: string) => path.replaceAll("/", "\\").replace(/[A-Z]/g, char => String.fromCharCode(char.charCodeAt(0) + 32));
  const a = ascii(left), b = ascii(right);
  if (a === b) return true;
  return /[^\x00-\x7f]/.test(a + b) ? null : false;
}
function eligible(note: ParsedVaultNote, project: string) {
  return note.properties.status === "active" && note.properties.sensitivity !== "private" &&
    (note.properties.project === project || note.properties.scope === "global");
}
function managed(note: ParsedVaultNote) {
  return /^NT-LESSON-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(note.id) ||
    String(note.properties.approval_ref ?? "").startsWith("user:http-knowledge:") ||
    (note.properties.source_refs as string[]).some(ref => ref.startsWith("negi-knowledge:"));
}
export function supportsArchivedTaskKnowledgePolicy(compiler: ArchivedTaskCompilerInventory | null) {
  return supportsArchivedTaskNotePolicy(compiler) &&
    compiler!.files.some(row => row.name === "negi_knowledge.py" && row.sha256 === ARCHIVED_KNOWLEDGE_POLICY.knowledgeSha256) &&
    compiler!.files.some(row => row.name === "negi_task_authoring_v2.py" && row.sha256 === ARCHIVED_KNOWLEDGE_POLICY.authoringSha256);
}
type Event = { receipt: HumanReviewReceipt; note: ParsedVaultNote };
const capabilities = Object.freeze({ mode: "archive_only" as const, canExecute: false as const,
  canAccept: false as const, canApply: false as const, canRollback: false as const });

/** The caller authenticates the enclosing Task approval/artifact and context.
 * This proves historical activation and pinned selection, not original optional
 * ranking, full compiler semantics, current dispatch eligibility or new writes. */
export function archivedTaskKnowledgeSelection(input: ArchivedTaskKnowledgeInput) {
  if (!input.selection) return Object.freeze({ ...capabilities, status: "held_knowledge_selection_missing" as const });
  if (!supportsArchivedTaskKnowledgePolicy(input.compiler))
    return Object.freeze({ ...capabilities, status: "held_unknown_knowledge_policy" as const });
  check(input.selection.length <= 400_000 && Buffer.from(input.selection.toString("utf8"), "utf8").equals(input.selection),
    "selection bytes or bound invalid");
  check(Buffer.isBuffer(input.key) && input.key.length === 32 &&
    input.proofRef === `${join(input.proofRoot, "server-signing-key")}#sha256=${hash(input.key)}`, "original key identity differs");
  const selection: unknown = JSON.parse(input.selection.toString("utf8"));
  check(object(selection) && Object.keys(selection).sort().join() === "contextIds,lessons,project,proofRef,receipts,requestId,schema,taskId" &&
    validJsonStrings(selection) && selection.schema === "negi-task-knowledge-selection/1" && selection.project === input.project &&
    selection.requestId === input.requestId && selection.taskId === input.taskId && selection.proofRef === input.proofRef,
    "selection scope differs");
  check(strings(selection.contextIds) && selection.contextIds.length >= 1 && selection.contextIds.length <= 200 &&
    selection.contextIds.every(id => /^[A-Za-z0-9._-]{1,100}$/.test(id)) &&
    new Set(selection.contextIds.map(pythonCasefold)).size === selection.contextIds.length, "context IDs invalid");
  check(Array.isArray(selection.lessons) && selection.lessons.length <= 200, "lesson inventory invalid");
  const lessons = new Map<string, ParsedVaultNote>();
  for (const row of selection.lessons) {
    check(object(row) && Object.keys(row).sort().join() === "content,id,path" && typeof row.id === "string" &&
      vaultTaskSourcePath(row.path) && row.path.startsWith("40_Lessons/") && row.path.endsWith(".md") &&
      typeof row.content === "string" && Buffer.byteLength(row.content) <= 2_000_000, "lesson row invalid");
    const note = parseVaultNoteBytes(Buffer.from(row.content), row.path), id = pythonCasefold(note.id);
    check(note.id === row.id && note.properties.kind === "Lesson" && eligible(note, input.project) && !lessons.has(id) &&
      selection.contextIds.some(contextId => pythonCasefold(contextId) === id), "lesson state, scope or identity differs");
    lessons.set(id, note);
  }
  check(Array.isArray(selection.receipts) && selection.receipts.length <= 1000, "receipt inventory exceeds bound");
  const receiptIds = new Set<string>(), events = new Map<string, Event[]>();
  for (const envelope of selection.receipts) {
    check(object(envelope) && object(envelope.receipt) && typeof envelope.receipt.id === "string" &&
      uuid.test(envelope.receipt.id) && !receiptIds.has(envelope.receipt.id), "receipt identity invalid or duplicate");
    const bytes = Buffer.from(JSON.stringify(envelope));
    check(bytes.length <= 24_000, "receipt exceeds original bound");
    const receipt = decodeHumanReviewReceipt(envelope.receipt.id, bytes, input.key), data = receipt.data;
    check(receipt.action === "operation" && typeof receipt.caseId === "string" && typeof receipt.runId === "string" &&
      object(data) && data.domain === "knowledge" &&
      ["vaultRoot", "noteId", "notePath", "project", "op", "content", "fields", "origin", "previousSha256"].every(field => typeof data[field] === "string"),
      "receipt domain or original Vault differs");
    const rootMatches = originalVaultPathMatch(data.vaultRoot!, input.vaultRoot);
    if (rootMatches === null) return Object.freeze({ ...capabilities, status: "held_knowledge_path_policy" as const,
      reason: "original Windows non-ASCII path case rules were not retained" });
    check(rootMatches, "receipt original Vault differs");
    check(object(JSON.parse(data.fields!)) && object(JSON.parse(data.origin!)) &&
      /^40_Lessons\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/.test(data.notePath!), "receipt fields, origin or path invalid");
    const note = parseVaultNoteBytes(Buffer.from(data.content!), data.notePath!);
    const status: Record<string, string> = { candidate: "candidate", revise: "candidate", activate: "active", deprecate: "deprecated" };
    check(Object.hasOwn(status, data.op!) && note.properties.status === status[data.op!] && note.properties.kind === "Lesson" &&
      note.properties.scope === "project" && note.properties.sensitivity === "local" && note.id === data.noteId &&
      note.properties.project === data.project && note.sha256 === receipt.artifactSha256 && sha.test(receipt.artifactSha256) &&
      receipt.caseId === "knowledge:" + note.id && sha.test(data.previousSha256!) &&
      (note.properties.source_refs as string[]).includes("negi-knowledge:" + note.id) &&
      (note.properties.source_versions as string[]).length > 0 && (note.properties.task_classes as string[]).length > 0 &&
      (note.properties.status !== "active" || note.properties.approval_ref === "user:http-knowledge:" + receipt.id),
      "receipt content or activation differs");
    receiptIds.add(receipt.id);
    const id = pythonCasefold(note.id), chain = events.get(id) ?? [];
    chain.push({ receipt, note }); events.set(id, chain);
  }
  for (const chain of events.values()) {
    chain.sort((a, b) => a.note.version - b.note.version);
    for (let at = 0; at < chain.length; at++) {
      const event = chain[at]!, data = event.receipt.data;
      check(event.note.version === at + 1, "version prefix missing or duplicate");
      if (!at) { check(data.op === "candidate" && data.previousSha256 === "0".repeat(64), "candidate origin invalid"); continue; }
      const previous = chain[at - 1]!, before = previous.note.properties, after = event.note.properties;
      check(data.previousSha256 === previous.note.sha256 && event.note.path === previous.note.path &&
        after.project === before.project && before.status !== "deprecated" && data.op !== "candidate" &&
        (data.op !== "activate" || before.status === "candidate") && same(after.source_versions, before.source_versions) &&
        same(after.source_refs, before.source_refs) && data.origin === previous.receipt.data.origin &&
        event.receipt.runId === previous.receipt.runId, "history transition differs");
      if (data.op === "activate" || data.op === "deprecate")
        check(event.note.body === previous.note.body && data.fields === previous.receipt.data.fields &&
          same(after.task_classes, before.task_classes), "status change altered advice");
    }
  }
  const managedIds = [...lessons.entries()].filter(([, note]) => managed(note)).map(([id]) => id).sort();
  check(same([...events.keys()].sort(), managedIds), "approval chains differ from selected managed Lessons");
  for (const [id, note] of lessons) {
    const latest = events.get(id)?.at(-1);
    check(latest ? latest.receipt.data.op === "activate" && latest.note.sha256 === note.sha256 && latest.note.path === note.path &&
      latest.note.properties.status === "active" : !managed(note), "original activation does not allow selected Lesson");
    const classes = note.properties.task_classes as string[];
    check(!classes.length || classes.includes(input.taskClass), "Lesson task classification differs");
  }
  check(same(selection.contextIds, input.contextSources.map(row => row.id)), "pinned context order differs");
  const contextLessons = input.contextSources.filter(row => row.kind === "Lesson");
  check(contextLessons.length === lessons.size && contextLessons.every(row => {
    const note = lessons.get(pythonCasefold(row.id));
    return note?.id === row.id && note.path === row.path && note.sha256 === row.sha256;
  }), "context Lesson set or original bytes differ");
  return Object.freeze({ ...capabilities, schema: "negi-archived-task-knowledge/1" as const,
    status: "authenticated_historical_selection" as const, policy: ARCHIVED_KNOWLEDGE_POLICY.id,
    selectionSha256: hash(input.selection), proofRef: input.proofRef, selectionStatus: "pinned_context" as const,
    applicability: "original_activation_and_task_class" as const,
    contextIds: Object.freeze([...selection.contextIds]),
    lessons: Object.freeze([...lessons.values()].map(note => Object.freeze({ id: note.id, path: note.path, sha256: note.sha256,
      managed: managed(note), approvalRef: note.properties.approval_ref ?? null }))),
    receiptIds: Object.freeze([...receiptIds]),
  });
}
