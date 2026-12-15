import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  parseVaultNoteBytes,
  pythonCasefold,
  pythonPositiveInteger,
  pythonLexicalCompare,
  pythonStrip,
  renderVaultContextPack,
  type ParsedVaultNote,
} from "../src/server/orchestration/vaultNoteBytes.ts";

interface PythonOracleCommand { file: string; args: string[] }
function resolvePython312():PythonOracleCommand|null {
  const configured=process.env.NEGI_TEST_PYTHON_312;
  const candidates:PythonOracleCommand[]=configured?[{file:configured,args:[]}]:[
    ...(process.platform==="win32"?[{file:"py",args:["-3.12"]}]:[]),
    {file:"python3.12",args:[]},{file:"python",args:[]},{file:"python3",args:[]},
  ];
  for(const candidate of candidates){
    try{
      const runtime=JSON.parse(execFileSync(candidate.file,[...candidate.args,"-c",
        "import json,sys,unicodedata; print(json.dumps([sys.implementation.name,sys.implementation.cache_tag,list(sys.version_info[:2]),unicodedata.unidata_version]))"],
      {encoding:"utf8",windowsHide:true,timeout:5000,stdio:["ignore","pipe","ignore"]}));
      if(runtime[0]==="cpython"&&runtime[1]==="cpython-312"&&runtime[2]?.join(".")==="3.12"&&runtime[3]==="15.0.0")return candidate;
    }catch { /* Automatic discovery may be absent; an explicit invalid setting fails below. */ }
  }
  if(configured)throw Error("NEGI_TEST_PYTHON_312 must name CPython 3.12 with Unicode 15");
  return null;
}
const PYTHON=resolvePython312();
const oracleRequired={skip:PYTHON===null?"CPython 3.12 unavailable; set NEGI_TEST_PYTHON_312 for native parity":false};
const PYTHON_ORACLE = String.raw`
import base64, json, sys
from pathlib import Path
import scripts.negi_vault as v

payload = json.loads(sys.stdin.read())
parsed = []
notes = {}
for item in payload["notes"]:
    raw = base64.b64decode(item["bytes"])
    note = v.parse_note(raw, Path(item["path"]), item["path"])
    parsed.append({"id": note.id, "properties": note.properties, "body": note.body,
                   "sha256": note.sha256, "path": note.relative})
    notes[note.id.casefold()] = note
selected = {note.id.casefold() for note in notes.values()}
mandatory = {item.casefold() for item in payload["mandatory"]}
pack = v._render_pack(notes, selected, mandatory, payload["project"], payload["role"],
                       payload["query"], payload["taskClass"])
print(json.dumps({"notes": parsed, "pack": pack}, ensure_ascii=False))
`;

function sha256(raw: Buffer): string {
  return createHash("sha256").update(raw).digest("hex");
}

function noteBytes(frontmatter: string, body: string): Buffer {
  return Buffer.from(`\uFEFF---\r\n${frontmatter.replace(/\n/g, "\r\n")}\r\n---\r\n${body}`, "utf8");
}

function unicodeLineNoteBytes(frontmatter: string, separators: string[], body: string): Buffer {
  const lines = frontmatter.split("\n");
  let text = "\uFEFF---" + separators[0];
  for (let index = 0; index < lines.length; index += 1) {
    text += lines[index];
    if (index + 1 < lines.length) text += separators[index % separators.length]!;
  }
  text += separators[1 % separators.length]! + "---" + separators[2 % separators.length]! + body;
  return Buffer.from(text, "utf8");
}

function nativeOracle(payload: {
  notes: Array<{ path: string; bytes: Buffer }>;
  mandatory: string[];
  project: string;
  role: "astra" | "sol" | "luna";
  query: string;
  taskClass: string | null;
}): { notes: Array<Record<string, unknown>>; pack: string } {
  const encoded = JSON.stringify({
    ...payload,
    notes: payload.notes.map((item) => ({ path: item.path, bytes: item.bytes.toString("base64") })),
  });
  assert.ok(PYTHON,"CPython 3.12 oracle unavailable");
  const output = execFileSync(PYTHON.file, [...PYTHON.args,"-c", PYTHON_ORACLE], {
    cwd: process.cwd(), input: encoded, encoding: "utf8", windowsHide: true, maxBuffer: 2_000_000,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  return JSON.parse(output) as { notes: Array<Record<string, unknown>>; pack: string };
}

function nativeRejects(bytes: Buffer, path = "80_Tasks/bad.md"): boolean {
  assert.ok(PYTHON,"CPython 3.12 oracle unavailable");
  try {
    execFileSync(PYTHON.file, [...PYTHON.args,"-c", "import sys; from pathlib import Path; import scripts.negi_vault as v; v.parse_note(sys.stdin.buffer.read(), Path('" + path + "'), '" + path + "')"], {
      cwd: process.cwd(), input: bytes, windowsHide: true, stdio: ["pipe", "ignore", "ignore"],
      env:{...process.env,PYTHONINTMAXSTRDIGITS:"4300",PYTHONIOENCODING:"utf-8"},
    });
    return false;
  } catch {
    return true;
  }
}

function jsRejects(bytes: Buffer, path = "80_Tasks/bad.md"): boolean {
  try {
    parseVaultNoteBytes(bytes, path);
    return false;
  } catch {
    return true;
  }
}

test("parses BOM, Python whitespace, CRLF body, Unicode version, and renders byte-parity pack", oracleRequired, () => {
  const task = noteBytes([
    "# comments and list continuation",
    "id: Task-001",
    "kind: Task",
    "project: demo",
    "scope: project",
    "status: active",
    "version: ٢",
    "updated: 2024-W09-4",
    "sensitivity: local",
    "source_refs:",
    "  - guide.md",
    "depends_on:",
    "  - Dep-001",
    "roles:",
    "  - sol",
    "summary: true",
    "approval_ref: 'user:human'",
    "task_class: build.release",
  ].join("\n"), "  task body\r\nsecond line\r\n");
  const taskParsed = parseVaultNoteBytes(task, "80_Tasks/task.md");
  assert.equal(taskParsed.id, "Task-001");
  assert.equal(taskParsed.version, 2);
  assert.equal(taskParsed.properties.version, "٢");
  assert.equal(taskParsed.body, "  task body\r\nsecond line\r\n");
  assert.equal(taskParsed.sha256, sha256(task));

  const policy = noteBytes([
    "id: Policy-001",
    "kind: Policy",
    "project: demo",
    "scope: project",
    "status: active",
    "version: 10",
    "updated: 20240229",
    "sensitivity: local",
    "source_refs:",
    "  - policy.md",
    "summary: true",
  ].join("\n"), "policy body");
  const lesson = noteBytes([
    "id: Lesson-001",
    "kind: Lesson",
    "project: demo",
    "scope: project",
    "status: active",
    "version: 1",
    "updated: 2024-02-29",
    "sensitivity: local",
    "source_refs:",
    "  - lesson.md",
    "task_classes:",
    "  - build.release",
    `source_versions:\n  - Task-001@2:${sha256(task)}`,
  ].join("\n"), " lesson body ");
  const parsedLesson = parseVaultNoteBytes(lesson, "40_Lessons/lesson.md");
  assert.deepEqual(parsedLesson.properties.task_classes, ["build.release"]);
  assert.equal(parsedLesson.properties.source_versions[0], `Task-001@2:${sha256(task)}`);

  const oracle = nativeOracle({
    notes: [
      { path: "80_Tasks/task.md", bytes: task },
      { path: "50_Policies/policy.md", bytes: policy },
      { path: "40_Lessons/lesson.md", bytes: lesson },
    ],
    mandatory: ["Task-001"], project: "demo", role: "sol", query: "release", taskClass: "build.release",
  });
  const parsed: ParsedVaultNote[] = [task, policy, lesson].map((bytes, index) =>
    parseVaultNoteBytes(bytes, ["80_Tasks/task.md", "50_Policies/policy.md", "40_Lessons/lesson.md"][index]!));
  assert.deepEqual(parsed.map((note) => ({ id: note.id, properties: note.properties, body: note.body, sha256: note.sha256, path: note.path })), oracle.notes);
  const rendered = renderVaultContextPack(parsed, ["Task-001"], {
    project: "demo", role: "sol", query: "release", taskClass: "build.release",
  });
  assert.equal(rendered, oracle.pack);
  assert.match(rendered, /version=٢/);
  assert.match(rendered, /estimated_tokens=\d+/);
});

test("matches native rejection for malformed, duplicate, unsupported, and oversized notes", oracleRequired, () => {
  const valid = [
    "id: Task-001", "kind: Task", "project: demo", "scope: project", "status: active", "version: 1",
    "updated: 2024-02-29", "sensitivity: local", "source_refs:", "  - guide.md",
  ].join("\n");
  const cases = [
    "id: Task-001\nkind: Task\nid: Task-002\nproject: demo\nscope: project\nstatus: active\nversion: 1\nupdated: 2024-02-29\nsensitivity: local\nsource_refs:\n  - guide.md",
    valid.replace("source_refs:", "unknown: x\nsource_refs:"),
    valid.replace("source_refs:\n  - guide.md", "source_refs: []\n  - guide.md"),
    valid.replace("updated: 2024-02-29", "updated: 2024/02/29"),
    valid.replace("status: active", "status: active\nrequired: true"),
    valid.replace("source_refs:\n  - guide.md", "source_refs:\n  - guide.md\n  - guide.md"),
  ];
  for (const frontmatter of cases) {
    const bytes = noteBytes(frontmatter, "body");
    assert.equal(jsRejects(bytes), true, frontmatter);
    assert.equal(nativeRejects(bytes), true, frontmatter);
  }
  const invalidUtf8 = Buffer.from([0x2d, 0x2d, 0x2d, 0x0a, 0xc3, 0x28]);
  assert.equal(jsRejects(invalidUtf8), true);
  assert.equal(nativeRejects(invalidUtf8), true);
  const doubleBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), noteBytes(valid, "body")]);
  assert.equal(jsRejects(doubleBom), true);
  assert.equal(nativeRejects(doubleBom), true);
  // The native parser also checks absolute local references against its
  // current filesystem. The pure byte parser intentionally leaves that gate
  // to the caller, so this is the one expected acceptance difference.
  const missingLocalReference = noteBytes(valid.replace("guide.md", "C:\\missing\\guide.md"), "body");
  assert.equal(jsRejects(missingLocalReference), false);
  assert.equal(nativeRejects(missingLocalReference), true);
  const separators = ["\u2028", "\u2029", "\u0085"];
  const unicodeLines = unicodeLineNoteBytes(valid, separators, `body${separators[0]}tail`);
  const unicodeParsed = parseVaultNoteBytes(unicodeLines, "80_Tasks/unicode-lines.md");
  const unicodeOracle = nativeOracle({
    notes: [{ path: "80_Tasks/unicode-lines.md", bytes: unicodeLines }],
    mandatory: ["Task-001"], project: "demo", role: "sol", query: "unicode", taskClass: null,
  });
  assert.deepEqual({ id: unicodeParsed.id, properties: unicodeParsed.properties, body: unicodeParsed.body,
    sha256: unicodeParsed.sha256, path: unicodeParsed.path }, unicodeOracle.notes[0]);
  assert.equal(renderVaultContextPack([unicodeParsed], ["Task-001"], {
    project: "demo", role: "sol", query: "unicode", taskClass: null,
  }), unicodeOracle.pack);
  for(const updated of ["2024-W09","2024W09"]){
    const bytes=noteBytes(valid.replace("updated: 2024-02-29",`updated: ${updated}`),"body");
    const path="80_Tasks/week.md",parsed=parseVaultNoteBytes(bytes,path);
    const oracle=nativeOracle({notes:[{path,bytes}],mandatory:["Task-001"],project:"demo",role:"sol",query:"week",taskClass:null});
    assert.deepEqual(parsed.properties,oracle.notes[0]!.properties);
    assert.equal(renderVaultContextPack([parsed],["Task-001"],{project:"demo",role:"sol",query:"week",taskClass:null}),oracle.pack);
  }
  const malayalam=noteBytes(valid.replace("version: 1","version: ൧"),"body");
  const malayalamParsed=parseVaultNoteBytes(malayalam,"80_Tasks/malayalam.md");
  const malayalamOracle=nativeOracle({notes:[{path:"80_Tasks/malayalam.md",bytes:malayalam}],mandatory:["Task-001"],project:"demo",role:"sol",query:"digits",taskClass:null});
  assert.deepEqual(malayalamParsed.properties,malayalamOracle.notes[0]!.properties);
  assert.equal(malayalamParsed.version,1);
  for(const zeros of [640,4300]){
    const long=noteBytes(valid.replace("version: 1",`version: ${"0".repeat(zeros)}1`),"body");
    assert.throws(()=>parseVaultNoteBytes(long,"80_Tasks/long-version.md"),/640/);
    assert.equal(nativeRejects(long),zeros>=4300);
  }
  const oversized = Buffer.alloc(2_000_001, 0x61);
  assert.equal(jsRejects(oversized), true);
  assert.equal(nativeRejects(oversized), true);
});

test("exposes Python whitespace, casefold, and positive integer semantics", () => {
  assert.equal(pythonStrip("\u001c  value \u001d"), "value");
  assert.equal(pythonStrip("\uFEFFvalue\uFEFF"), "\uFEFFvalue\uFEFF");
  assert.equal(pythonCasefold("Straße ς ﬁ"), "strasse σ fi");
  // These characters gained host lower-case mappings after Python's Unicode 15.
  assert.equal(pythonCasefold("\u1C89\uA7CB\u{10D50}\u{16EA0}"), "\u1C89\uA7CB\u{10D50}\u{16EA0}");
  assert.equal(pythonPositiveInteger("١٢"), 12);
  assert.equal(pythonPositiveInteger("൧"),1);
  assert.deepEqual(["\u{10000}","\uE000"].sort(pythonLexicalCompare),["\uE000","\u{10000}"]);
  assert.throws(() => pythonPositiveInteger("0"));
  assert.throws(() => pythonPositiveInteger("90071992547409920"), /safe|範囲/);
  const note = parseVaultNoteBytes(noteBytes([
    "id: Task-001", "kind: Task", "project: demo", "scope: project", "status: active", "version: 1",
    "updated: 2024-02-29", "sensitivity: local", "source_refs:", "  - guide.md",
  ].join("\n"), "body"), "80_Tasks/surrogate.md");
  assert.throws(() => renderVaultContextPack([note], ["Task-001"], {
    project: "demo", role: "sol", query: "\uD800", taskClass: null,
  }), /孤立サロゲート/);
  if(PYTHON)assert.throws(() => nativeOracle({
    notes: [{ path: "80_Tasks/surrogate.md", bytes: noteBytes([
      "id: Task-001", "kind: Task", "project: demo", "scope: project", "status: active", "version: 1",
      "updated: 2024-02-29", "sensitivity: local", "source_refs:", "  - guide.md",
    ].join("\n"), "body") }],
    mandatory: ["Task-001"], project: "demo", role: "sol", query: "\uD800", taskClass: null,
  }));
});
