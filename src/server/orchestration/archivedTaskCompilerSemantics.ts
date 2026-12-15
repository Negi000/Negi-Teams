// Pure interpretation of an authenticated original inventory and its raw notes.
// No retained execution, current authority, filesystem or provider access.
import { createHash } from "node:crypto";
import { ARCHIVED_TASK_COMPILER_NAMES, type ArchivedTaskCompilerInventory } from "./archivedTaskCompiler.ts";
import { ARCHIVED_NOTE_POLICY, archivedTaskNoteSemantics, type ArchivedNoteSemanticsInput } from "./archivedTaskNoteSemantics.ts";
import { ARCHIVED_KNOWLEDGE_POLICY, type archivedTaskKnowledgeSelection } from "./archivedTaskKnowledge.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { parseVaultNoteBytes, pythonCasefold, pythonLexicalCompare, pythonStrip, renderVaultContextPack,
  UnsupportedVaultNoteError, type ParsedVaultNote } from "./vaultNoteBytes.ts";

export const ARCHIVED_COMPILER_POLICY = Object.freeze({ id: "negi-archive-compiler-selection/1", maxChars: 14_000,
  files: Object.freeze({
    "negi_context_cache.py": "142095efeef5b0e28b72643401075e7fc8984838e001d24da7bdb79c1d955723",
    "negi_knowledge.py": ARCHIVED_KNOWLEDGE_POLICY.knowledgeSha256,
    "negi_recover_writer.py": "8c329091d17254155780729659a40198a6979785b723a11a3b85f73339c01069",
    "negi_task_authoring_v2.py": ARCHIVED_KNOWLEDGE_POLICY.authoringSha256,
    "negi_task_contract.py": ARCHIVED_NOTE_POLICY.contractSha256,
    "negi_vault.py": ARCHIVED_NOTE_POLICY.vaultSha256,
  }) });
export const ARCHIVED_COMPILER_BUDGET = Object.freeze({ maxRenders: 129, maxRenderedBytes: 32_000_000 });
export interface ArchivedCompilerSemanticsInput extends ArchivedNoteSemanticsInput {
  knowledge: ReturnType<typeof archivedTaskKnowledgeSelection> | null;
}
const capabilities = Object.freeze({ canExecute: false as const, canAccept: false as const,
  canApply: false as const, canRollback: false as const });
const hash = (raw: Buffer | string) => createHash("sha256").update(raw).digest("hex");
const same = (a: unknown, b: unknown) => canonicalTaskBindingJson(a) === canonicalTaskBindingJson(b);
const rowKey = (row: { id: string; path: string; sha256: string }) => JSON.stringify([row.id, row.path, row.sha256]);
const idKey = (note: ParsedVaultNote) => pythonCasefold(note.id);
function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Archived Task compiler: " + reason); }
function held<S extends string>(status: S, reason: string, missingOriginalRows: readonly string[] = []) {
  return Object.freeze({ ...capabilities, status, policy: ARCHIVED_COMPILER_POLICY.id, reason,
    missingOriginalRows: Object.freeze([...missingOriginalRows]) });
}
export function supportsArchivedTaskCompilerPolicy(compiler: ArchivedTaskCompilerInventory | null) {
  return compiler?.runtime.implementation === "cpython" && compiler.runtime.cacheTag === "cpython-312" &&
    /^3\.12\./.test(compiler.runtime.version) && compiler.runtime.optimize === 0 &&
    compiler.files.length === ARCHIVED_TASK_COMPILER_NAMES.length && ARCHIVED_TASK_COMPILER_NAMES.every(name =>
      compiler.files.filter(row => row.name === name && row.sha256 === ARCHIVED_COMPILER_POLICY.files[name]).length === 1);
}
/** Python str.split() uses str.isspace(), including U+001C..001F and excluding
 * U+FEFF. Use the fixed native strip predicate, not JavaScript's ICU/\s rules. */
function queryWords(query: string) {
  const words: string[] = []; let word = "";
  for (const character of query) {
    if (!pythonStrip(character)) { if (word) { words.push(pythonCasefold(word)); word = ""; } }
    else word += character;
  }
  if (word) words.push(pythonCasefold(word));
  return words;
}
function eligible(note: ParsedVaultNote, project: string) {
  const p = note.properties;
  return p.status === "active" && !["85_Derived", "90_Archive"].includes(note.path.split("/")[0]!) &&
    p.sensitivity !== "private" && (p.project === project || p.scope === "global");
}
function managed(note: ParsedVaultNote) {
  return /^NT-LESSON-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(note.id) ||
    String(note.properties.approval_ref ?? "").startsWith("user:http-knowledge:") ||
    note.properties.source_refs.some(ref => ref.startsWith("negi-knowledge:"));
}
class CompilerProofBudget extends Error {}

/** The enclosing reader authenticates signatures, manifest, inventory epoch and
 * raw references. This proves the original stage's required closure and exact
 * candidate/ranking/render budget decisions. Local-reference target existence,
 * planner and ledger/Review authority remain separate; no operations are granted. */
export function archivedTaskCompilerSemantics(input: ArchivedCompilerSemanticsInput) {
  if (!supportsArchivedTaskCompilerPolicy(input.compiler))
    return held("held_unknown_compiler_policy", "retained source/runtime is not a reviewed compiler policy");
  if (!input.inventory) return held("held_compiler_inventory_missing", "original candidate inventory is absent");
  try { return knownCompilerSemantics(input); }
  catch (error) {
    if (error instanceof CompilerProofBudget) return held("held_compiler_proof_budget", error.message);
    if (error instanceof UnsupportedVaultNoteError) return held("held_compiler_note_representation", error.message);
    throw error;
  }
}
function knownCompilerSemantics(input: ArchivedCompilerSemanticsInput) {
  const noteProof = archivedTaskNoteSemantics(input);
  if (noteProof.status !== "authenticated_note_contract_context")
    return held("held_compiler_note_semantics", noteProof.status);
  if (noteProof.inventoryStatus !== "authenticated_raw_metadata")
    return held("held_compiler_original_bytes", "original universe bytes are incomplete", noteProof.missingOriginalRows);
  const inventory = input.inventory!, task = inventory.task, proof = input.knowledge;
  check(task.id === input.source.vaultId && task.project === input.source.project && task.taskClass === input.taskClass &&
    task.taskClass === "code" && task.role === "sol" && task.query === input.source.objective && task.allowPrivate === false &&
    task.excludeOptionalTasks === true && same(task.requiredIds, [pythonCasefold(task.id)]) &&
    typeof task.historicalKnowledge === "boolean", "original stage options differ");
  const hasAuthority = inventory.bindings.knowledgeProofRef !== null;
  if (hasAuthority && proof?.status !== "authenticated_historical_selection")
    return held("held_compiler_knowledge", "original selected Knowledge authority is not authenticated");
  const knowledge = proof?.status === "authenticated_historical_selection" ? proof : null;
  check(hasAuthority === (inventory.bindings.knowledgeSelectionRef !== null) &&
    (!task.historicalKnowledge || hasAuthority), "original historical authority/options differ");
  if (hasAuthority) check(knowledge && knowledge.proofRef === inventory.bindings.knowledgeProofRef &&
    inventory.bindings.knowledgeSelectionRef!.endsWith("#sha256=" + knowledge.selectionSha256) &&
    same(knowledge.contextIds, inventory.contextSources.map(row => row.id)), "original Knowledge pin differs");
  const parsed = new Map(input.notes.map(row => [rowKey(row), parseVaultNoteBytes(row.bytes, row.path)]));
  const universe = (rows: typeof inventory.effectiveRows) => {
    const notes = new Map(rows.map(row => [pythonCasefold(row.id), parsed.get(rowKey(row))!]));
    check(notes.size === rows.length && [...notes.values()].every(Boolean), "universe identity differs");
    for (const row of rows) check(row.eligible === eligible(notes.get(pythonCasefold(row.id))!, task.project), "raw eligibility differs");
    return notes;
  };
  const current = universe(inventory.currentRows), notes = universe(inventory.effectiveRows);
  const selectedLessons = new Map((knowledge?.lessons ?? []).map(row => [pythonCasefold(row.id), row]));
  const expected = new Map(current);
  if (task.historicalKnowledge) {
    for (const [key, note] of expected) if (note.properties.kind === "Lesson") expected.delete(key);
    for (const [key, row] of selectedLessons) {
      const note = parsed.get(rowKey(row)); check(note && note.properties.kind === "Lesson" && !expected.has(key), "historical Lesson overlay differs");
      expected.set(key, note);
    }
  }
  const own = notes.get(pythonCasefold(task.id)); check(own, "original Task overlay missing");
  const before = expected.get(idKey(own));
  check(!before || rowKey(before) === rowKey(own), "original Task overlay conflicts with current universe");
  expected.set(idKey(own), own);
  const identities = (values: Map<string, ParsedVaultNote>) => [...values.entries()].sort(([a], [b]) => pythonLexicalCompare(a, b))
    .map(([key, note]) => [key, rowKey(note)]);
  check(same(identities(expected), identities(notes)), "effective universe differs from original Task/Knowledge overlay");
  // Selected activation is sufficient for a pinned compile: unselected managed
  // Lessons are skipped before applicability and never supply a required row.
  // Do not invent their historical permissions from the current archive journal.
  function applies(note: ParsedVaultNote): boolean | null {
    const p = note.properties;
    if (p.kind !== "Lesson") return true;
    if (p.status === "active" && managed(note)) {
      if (!hasAuthority) return false;
      const row = selectedLessons.get(idKey(note));
      if (!row) return null;
      check(rowKey(row) === rowKey(note), "selected Lesson identity differs");
    }
    if (!p.task_classes.length) return true;
    if (!p.task_classes.includes(task.taskClass)) return false;
    if (task.historicalKnowledge) return true;
    return p.source_versions.every(ref => {
      const match = /^([^@]+)@([^:]+):(.+)$/.exec(ref); check(match, "Lesson source version invalid");
      const source = notes.get(pythonCasefold(match[1]!));
      return !!source && eligible(source, task.project) && source.properties.version === match[2] && source.sha256 === match[3];
    });
  }
  for (const row of inventory.effectiveRows) {
    const value = applies(notes.get(pythonCasefold(row.id))!);
    if (value !== null) check(row.lessonApplies === value, "raw Lesson applicability differs");
  }
  function closure(seeds: Iterable<string>) {
    const result = new Set<string>(), pending = [...seeds];
    while (pending.length) {
      const key = pending.pop()!; if (result.has(key)) continue;
      const note = notes.get(key);
      check(note && eligible(note, task.project) && applies(note) === true, "required/dependency note is missing, forbidden or inapplicable");
      result.add(key); pending.push(...note.properties.depends_on.map(pythonCasefold));
    }
    return result;
  }
  const declaredRequired = [...notes.values()].filter(note => note.properties.status === "active" && note.properties.required &&
    (note.properties.project === task.project || note.properties.scope === "global"));
  const sourceClosure = closure([...declaredRequired.map(idKey), pythonCasefold(task.id)]);
  const sourceRows = [...sourceClosure].sort(pythonLexicalCompare).map(key => { const note = notes.get(key)!;
    return { id: note.id, kind: note.properties.kind, version: note.version, sha256: note.sha256, path: note.path }; });
  check(same(sourceRows, input.source.sourceNotes) && same(sourceRows, inventory.closure), "raw required source closure differs");
  const packRequired = declaredRequired.filter(note => !["85_Derived", "90_Archive"].includes(note.path.split("/")[0]!));
  check(!packRequired.some(note => note.properties.sensitivity === "private"), "required private note is forbidden");
  let mandatory = closure([...packRequired.map(idKey), ...task.requiredIds]), selected = new Set(mandatory);
  let renders = 0, renderedBytes = 0;
  const render = (values: Set<string>, required: Set<string>) => {
    if (++renders > ARCHIVED_COMPILER_BUDGET.maxRenders) throw new CompilerProofBudget("compiler rendering count exceeds bound");
    const text = renderVaultContextPack([...values].map(key => notes.get(key)!), [...required],
      { project: task.project, role: "sol", query: task.query, taskClass: task.taskClass });
    renderedBytes += Buffer.byteLength(text);
    if (renderedBytes > ARCHIVED_COMPILER_BUDGET.maxRenderedBytes) throw new CompilerProofBudget("compiler total rendering bytes exceed bound");
    return text;
  };
  let pack = render(selected, mandatory);
  check([...pack].length <= ARCHIVED_COMPILER_POLICY.maxChars, "required pack exceeds original character bound");
  const words = queryWords(task.query);
  const ranked = [...notes.values()].filter(note => eligible(note, task.project)).map(note => {
    const p = note.properties, title = pythonCasefold(String(p.title ?? ""));
    const metadata = pythonCasefold([String(p.summary ?? ""), ...p.tags].join(" ")), body = pythonCasefold(note.body);
    const score = words.reduce((total, word) => total + (title.includes(word) ? 5 : 0) + (metadata.includes(word) ? 3 : 0) +
      (body.includes(word) ? 1 : 0), 0);
    return { note, score };
  }).filter(row => row.score > 0).sort((a, b) => b.score - a.score || pythonLexicalCompare(a.note.id, b.note.id));
  const rankedIds = new Set(ranked.map(row => idKey(row.note)));
  ranked.push(...[...notes.values()].filter(note => !rankedIds.has(idKey(note)) && eligible(note, task.project) &&
    note.properties.kind === "Lesson" && note.properties.task_classes.includes(task.taskClass))
    .sort((a, b) => pythonLexicalCompare(a.id, b.id)).map(note => ({ note, score: 0 })));
  const pinned = hasAuthority ? new Set(knowledge!.contextIds.map(pythonCasefold)) : null;
  for (const { note } of ranked) {
    const key = idKey(note), p = note.properties;
    if (selected.has(key) || pinned && !pinned.has(key) || p.kind === "Task" || p.roles.length && !p.roles.includes("sol")) continue;
    check(applies(note) !== null, "candidate Knowledge permission is not authenticated");
    if (!applies(note)) continue;
    const group = closure([key]), trialSelected = new Set([...selected, ...group]);
    const trialMandatory = new Set([...mandatory, ...[...group].filter(value => value !== key)]);
    const trial = render(trialSelected, trialMandatory);
    if ([...trial].length <= ARCHIVED_COMPILER_POLICY.maxChars) { selected = trialSelected; mandatory = trialMandatory; pack = trial; }
  }
  check(Buffer.from(pack).equals(input.context), "original candidate/ranking/budget decisions differ from saved context");
  return Object.freeze({ ...capabilities, status: "authenticated_compiler_selection" as const, policy: ARCHIVED_COMPILER_POLICY.id,
    scope: "original_stage_required_closure_and_context" as const, maxChars: ARCHIVED_COMPILER_POLICY.maxChars,
    contextSha256: hash(input.context), universeNotes: notes.size, renders, renderedBytes,
    knowledgeCoverage: hasAuthority ? "original_selected_lessons" as const : "unmanaged_only" as const,
    pinned: pinned !== null, sourceIds: Object.freeze(sourceRows.map(row => row.id)),
    selectedIds: Object.freeze(inventory.contextSources.map(row => String(row.id))),
    mandatoryIds: Object.freeze([...mandatory].map(key => notes.get(key)!.id).sort(pythonLexicalCompare)) });
}
