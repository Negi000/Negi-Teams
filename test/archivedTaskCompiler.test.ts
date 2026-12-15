import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { ARCHIVED_TASK_COMPILER_NAMES, readArchivedTaskCompilerInventory } from "../src/server/orchestration/archivedTaskCompiler.ts";
import type { ReadOnlyArchive } from "../src/server/orchestration/storageArchiveSession.ts";

const execFile = promisify(execFileCallback);
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + canonical(record[key])).join(",") + "}";
  }
  return JSON.stringify(value);
};

const archiveRoot = "E:\\relocated\\authoring\\runs\\run-compiler";
const compilerRoot = join(archiveRoot, "compiler");
const manifestPath = join(compilerRoot, "manifest.json");

interface Fixture {
  snapshot: ReadOnlyArchive;
  map: Map<string, Buffer>;
  names: string[];
  calls: string[];
  reference: string;
  manifest: Record<string, unknown>;
}

function mappedArchive(manifestBytes: Buffer, modules: Map<string, Buffer>, names = [...ARCHIVED_TASK_COMPILER_NAMES, "manifest.json"]): Fixture {
  const map = new Map<string, Buffer>();
  map.set(manifestPath, Buffer.from(manifestBytes));
  for (const [name, bytes] of modules) map.set(join(compilerRoot, name), Buffer.from(bytes));
  const calls: string[] = [];
  const snapshot = {
    units: [{ id: "setup", logicalRoot: "E:\\relocated" }],
    canExecute: false as const, canApply: false as const, canRollback: false as const,
    assertActive() { /* mapped archive stays active for this fixture */ },
    async readFile(path: string, limit: number) {
      calls.push("readFile:" + path);
      const bytes = map.get(path);
      if (!bytes || bytes.length > limit) throw Error("mapped file missing");
      return Buffer.from(bytes);
    },
    async readArtifact(_root: string, reference: string, limit = 2_000_000) {
      calls.push("readArtifact:" + reference);
      const path = reference.slice(0, reference.lastIndexOf("#sha256="));
      const expected = reference.slice(reference.lastIndexOf("#sha256=") + 8);
      const bytes = map.get(path);
      if (!bytes || bytes.length > limit || hash(bytes) !== expected) throw Error("mapped artifact mismatch");
      return Buffer.from(bytes);
    },
    async names(path: string) {
      calls.push("names:" + path);
      assert.equal(path, compilerRoot);
      return [...names];
    },
    async stat() { return null; },
  } as ReadOnlyArchive;
  const reference = manifestPath + "#sha256=" + hash(manifestBytes);
  return { snapshot, map, names, calls, reference, manifest: JSON.parse(manifestBytes.toString("utf8")) as Record<string, unknown> };
}

function manifestBytes(value: Record<string, unknown>): Buffer {
  return Buffer.from(canonical(value), "utf8");
}

async function realCapturedFixture(): Promise<{ fixture: Fixture; temporary: string }> {
  const temporary = await mkdtemp(join("E:\\Negi-Teams\\.qa-temp", "archived-task-compiler-"));
  const compiler = join(temporary, "compiler");
  await mkdir(compiler);
  // The trusted capture command only reads the fixed source closure and emits
  // the canonical manifest. It does not import, compile, or execute modules.
  await execFile("python", [join(process.cwd(), "scripts", "negi_task_compiler_bundle.py"), "capture", "--directory", compiler],
    { windowsHide: true, maxBuffer: 1_000_000 });
  const originalManifest = JSON.parse((await readFile(join(compiler, "manifest.json"))).toString("utf8")) as Record<string, unknown>;
  const missingSourceRoot = join(temporary, "source-root-that-is-not-present");
  const files = originalManifest.files as Array<Record<string, unknown>>;
  const sentinel = Buffer.from('raise RuntimeError("stored compiler source must never execute")\n', "utf8");
  for (const row of files) {
    row.compileFilename = join(missingSourceRoot, String(row.name));
    row.sha256 = hash(sentinel);
  }
  const bytes = manifestBytes(originalManifest);
  const modules = new Map(ARCHIVED_TASK_COMPILER_NAMES.map(name => [name, sentinel] as const));
  const fixture = mappedArchive(bytes, modules);
  await rm(compiler, { recursive: true, force: true });
  return { fixture, temporary };
}

test("authenticates a captured relocated inventory through mapped bytes without executing stored Python", async () => {
  const { fixture, temporary } = await realCapturedFixture();
  try {
    const inventory = await readArchivedTaskCompilerInventory(fixture.snapshot, archiveRoot, fixture.reference);
    assert.equal(inventory.schema, "negi-archive-task-compiler-inventory/1");
    assert.equal(inventory.mode, "inventory_only");
    assert.equal(inventory.status, "held_unverified");
    assert.equal(inventory.canExecute, false);
    assert.equal(inventory.canApply, false);
    assert.equal(inventory.canRollback, false);
    assert.deepEqual(inventory.files.map(file => file.name), [...ARCHIVED_TASK_COMPILER_NAMES]);
    assert.ok(inventory.files.every(file => file.compileFilename.startsWith(join(temporary, "source-root-that-is-not-present"))));
    assert.equal(inventory.runtime.implementation, "cpython");
    assert.equal(Object.isFrozen(inventory), true);
    assert.equal(Object.isFrozen(inventory.runtime), true);
    assert.equal(Object.isFrozen(inventory.files), true);
    assert.equal(fixture.calls.filter(call => call.startsWith("readArtifact:")).length, 1);
    assert.equal(fixture.calls.filter(call => call.startsWith("readFile:")).length, ARCHIVED_TASK_COMPILER_NAMES.length);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("rejects manifest, runtime, filename, directory and source hash tampering", async () => {
  const { fixture: base, temporary } = await realCapturedFixture();
  try {
    const cases: Array<[string, (value: Record<string, unknown>) => void]> = [
      ["extra manifest field", value => { value.extra = true; }],
      ["runtime shape", value => { (value.runtime as Record<string, unknown>).unexpected = true; }],
      ["runtime version type", value => { (value.runtime as Record<string, unknown>).version = 123; }],
      ["source order", value => { const files = value.files as Array<Record<string, unknown>>; [files[0], files[1]] = [files[1]!, files[0]!]; }],
      ["source root", value => { (value.files as Array<Record<string, unknown>>)[1]!.compileFilename = "E:\\different-source\\negi_knowledge.py"; }],
      ["source traversal", value => { (value.files as Array<Record<string, unknown>>)[0]!.compileFilename = "E:\\source\\..\\negi_context_cache.py"; }],
      ["source NUL", value => { (value.files as Array<Record<string, unknown>>)[0]!.compileFilename = "E:\\source\\negi_context_cache.py\0"; }],
    ];
    for (const [label, mutate] of cases) {
      const value = structuredClone(base.manifest) as Record<string, unknown>;
      mutate(value);
      const bytes = manifestBytes(value);
      const modules = new Map(ARCHIVED_TASK_COMPILER_NAMES.map(name => [name, Buffer.from('sentinel\n')] as const));
      const fixture = mappedArchive(bytes, modules);
      await assert.rejects(readArchivedTaskCompilerInventory(fixture.snapshot, archiveRoot, fixture.reference), error => {
        assert.match(String(error), /Archived Task compiler/);
        return true;
      }, label);
    }

    const wrongNames = mappedArchive(base.map.get(manifestPath)!, new Map(ARCHIVED_TASK_COMPILER_NAMES.map(name => [name, Buffer.from('sentinel\n')] as const)),
      [...ARCHIVED_TASK_COMPILER_NAMES, "manifest.json", "unexpected.py"]);
    await assert.rejects(readArchivedTaskCompilerInventory(wrongNames.snapshot, archiveRoot, wrongNames.reference), /inventory names/);

    const missingNames = mappedArchive(base.map.get(manifestPath)!, new Map(ARCHIVED_TASK_COMPILER_NAMES.map(name => [name, Buffer.from('sentinel\n')] as const)),
      [...ARCHIVED_TASK_COMPILER_NAMES.slice(0, -1), "manifest.json"]);
    await assert.rejects(readArchivedTaskCompilerInventory(missingNames.snapshot, archiveRoot, missingNames.reference), /inventory names/);

    const brokenSource = mappedArchive(base.map.get(manifestPath)!, new Map(ARCHIVED_TASK_COMPILER_NAMES.map(name => [name, Buffer.from('different\n')] as const)));
    await assert.rejects(readArchivedTaskCompilerInventory(brokenSource.snapshot, archiveRoot, brokenSource.reference), /source hash/);
    await assert.rejects(readArchivedTaskCompilerInventory(base.snapshot, archiveRoot,
      join(archiveRoot, "compiler", "..", "manifest.json") + "#sha256=" + base.reference.slice(-64)), /manifest path/);
    await assert.rejects(readArchivedTaskCompilerInventory(base.snapshot, archiveRoot,
      join("E:\\other", "manifest.json") + "#sha256=" + base.reference.slice(-64)), /manifest path/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("rejects noncanonical manifest bytes and preserves the active-session boundary", async () => {
  const { fixture: base, temporary } = await realCapturedFixture();
  try {
    const canonicalBytes = base.map.get(manifestPath)!;
    const noncanonical = Buffer.from(" " + canonicalBytes.toString("utf8"), "utf8");
    const fixture = mappedArchive(noncanonical, new Map(ARCHIVED_TASK_COMPILER_NAMES.map(name => [name, Buffer.from("sentinel\n")] as const)));
    await assert.rejects(readArchivedTaskCompilerInventory(fixture.snapshot, archiveRoot, fixture.reference), /canonical/);

    let active = true;
    const expiring = mappedArchive(canonicalBytes, new Map(ARCHIVED_TASK_COMPILER_NAMES.map(name => [name, Buffer.from("sentinel\n")] as const)));
    const originalAssert = expiring.snapshot.assertActive;
    expiring.snapshot.assertActive = () => {
      originalAssert();
      if (expiring.calls.filter(call => call.startsWith("readFile:")).length >= 1) active = false;
      if (!active) throw Error("Archive read session: reader expired");
    };
    // The fixture deliberately expires after the first compiler source read.
    await assert.rejects(readArchivedTaskCompilerInventory(expiring.snapshot, archiveRoot, expiring.reference), /expired/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("preserves structurally valid future and multiline runtime metadata while semantics stay held", async () => {
  const {fixture:base,temporary}=await realCapturedFixture();
  try{
    const value=structuredClone(base.manifest);
    const runtime=value.runtime as Record<string,unknown>;
    runtime.implementation="future interpreter 名称 ".repeat(8);
    runtime.version="future-interpreter vNext (custom build)\n[original metadata]";
    runtime.cacheTag="future tag 名称 ".repeat(16);runtime.optimize=17;
    const modules=new Map(ARCHIVED_TASK_COMPILER_NAMES.map(name=>[name,base.map.get(join(compilerRoot,name))!]as const));
    const fixture=mappedArchive(manifestBytes(value),modules);
    const inventory=await readArchivedTaskCompilerInventory(fixture.snapshot,archiveRoot,fixture.reference);
    assert.equal(inventory.runtime.version,runtime.version);assert.equal(inventory.runtime.implementation,runtime.implementation);
    assert.equal(inventory.runtime.cacheTag,runtime.cacheTag);assert.equal(inventory.runtime.optimize,runtime.optimize);
    assert.equal(inventory.status,"held_unverified");assert.equal(inventory.canExecute,false);
    assert.equal(Object.isFrozen(ARCHIVED_TASK_COMPILER_NAMES),true);
  }finally{await rm(temporary,{recursive:true,force:true});}
});

test("preserves original compile filename metadata above 4KB within the native manifest bound", async () => {
  const {fixture:base,temporary}=await realCapturedFixture();
  try{
    const value=structuredClone(base.manifest),originalRoot=join("E:\\original-source",...Array(20).fill("a".repeat(220)));
    const files=value.files as Array<Record<string,unknown>>;
    for(const row of files)row.compileFilename=join(originalRoot,String(row.name));
    const bytes=manifestBytes(value);assert.ok(bytes.length<64_000);
    assert.ok(files.every(row=>String(row.compileFilename).length>4_096));
    const modules=new Map(ARCHIVED_TASK_COMPILER_NAMES.map(name=>[name,base.map.get(join(compilerRoot,name))!]as const));
    const fixture=mappedArchive(bytes,modules);
    const inventory=await readArchivedTaskCompilerInventory(fixture.snapshot,archiveRoot,fixture.reference);
    assert.deepEqual(inventory.files.map(row=>row.compileFilename),files.map(row=>row.compileFilename));
    assert.equal(inventory.status,"held_unverified");assert.equal(inventory.canExecute,false);
    assert.equal(inventory.canApply,false);assert.equal(inventory.canRollback,false);
  }finally{await rm(temporary,{recursive:true,force:true});}
});
