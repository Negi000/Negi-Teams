import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { withoutControlPlaneEnv } from "../src/server/controlPlaneEnv.ts";
import { CompilerReadPairCleanupHeldError, withCompilerReadPair } from "../src/server/orchestration/taskCompilerReadPair.ts";
import { stageTaskContract, withTaskContractReadPair } from "../src/server/orchestration/taskContractStaging.ts";

const exec = promisify(execFile), script = resolve("scripts/negi_task_compiler_bundle.py");
async function fixture(historical = false) {
  const setup = `import importlib.util,json,sys\nfrom pathlib import Path\nsys.stdout.reconfigure(encoding='utf-8')
spec=importlib.util.spec_from_file_location('owned_fixture',sys.argv[1])
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
f=m.CompilerBundleTest();f.setUp();f.temporary._finalizer.detach()
if sys.argv[2]=='historical':
    path=f.sources/'negi_vault.py';path.write_bytes(path.read_bytes()+b'\\n# historical compiler variant\\n')
    f.ref=m.bundle.capture(f.root/'historical',f.sources)
(f.vault/'80_Tasks'/(m.TASK+'.md')).write_bytes(f.content.read_bytes())
print(json.dumps({'root':str(f.root),'vault':str(f.vault),'content':str(f.content),'spec':str(f.spec),'reference':f.ref,'requestId':m.REQUEST},ensure_ascii=False))`;
  const result = await exec("python", ["-I", "-B", "-c", setup, resolve("test/negi_task_compiler_bundle_test.py"), historical ? "historical" : "current"],
    { windowsHide: true, timeout: 25_000, maxBuffer: 64_000, env: withoutControlPlaneEnv() });
  const f = JSON.parse(result.stdout) as { root: string; vault: string; content: string; spec: string; reference: string; requestId: string };
  return { ...f, args: ["stage", "--manifest-ref", f.reference, "--vault", f.vault, "--content", f.content,
    "--project", "fixture", "--request-id", f.requestId, "--published"] };
}
async function fakeWorker(f: Awaited<ReturnType<typeof fixture>>, mode: string) {
  const file = join(f.root, "worker.py"), pids = join(f.root, "pids.jsonl"), requests = join(f.root, "requests.jsonl");
  const source = `import json,os,subprocess,sys,time\nfrom pathlib import Path
sys.stdout.reconfigure(encoding='utf-8');sys.stderr.reconfigure(encoding='utf-8')
mode=${JSON.stringify(mode)}
with Path(${JSON.stringify(pids)}).open('a') as out:out.write(str(os.getpid())+'\\n')
nonce=sys.argv[sys.argv.index('--nonce')+1];schema='negi-task-compiler-read-pair/1'
def emit(value):print(json.dumps(value,ensure_ascii=False,separators=(',',':')),flush=True)
emit({'schema':schema,'nonce':'wrong' if mode=='wrong-ready' else nonce,'ready':True})
for index in (1,2):
    line=sys.stdin.buffer.readline()
    if not line:sys.exit(0)
    request=json.loads(line)
    with Path(${JSON.stringify(requests)}).open('a') as out:out.write(str(request['id'])+'\\n')
    if mode=='timeout':time.sleep(60)
    if mode=='no-newline':sys.stdout.buffer.write(b'x'*501025);sys.stdout.buffer.flush();time.sleep(60)
    if mode=='stderr':sys.stderr.write('日本語の検証エラー\\n');sys.stderr.flush();sys.exit(2)
    emit({'schema':schema,'nonce':nonce,'id':99 if mode=='wrong-second' and index==2 else request['id'],'value':{'stage':index}})
if mode=='extra-output':print('unexpected trailing output',flush=True)
if mode=='exit-error':sys.exit(2)
sys.stdin.buffer.read()
if mode=='hang-close':time.sleep(60)
if mode=='held-pipes':
    child=subprocess.Popen([sys.executable,'-I','-c','import time;time.sleep(60)'],stdout=sys.stdout,stderr=sys.stderr)
    Path(${JSON.stringify(join(f.root, "descendant.pid"))}).write_text(str(child.pid))
`;
  await writeFile(file, source);
  return { file, pids, requests };
}
async function assertStopped(path: string) {
  let bytes: string;
  try { bytes = await readFile(path, "utf8"); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  for (const line of bytes.trim().split("\n")) {
    const pid = Number(line);
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "owned compiler must already be terminal when the pair settles");
  }
}

test("compiler pair rereads actual published bytes and matches ordinary staging", async () => {
  const f = await fixture(), retained = { compilerManifestRef: f.reference, current: false, published: true };
  const expected = await stageTaskContract(f.vault, f.content, "fixture", f.requestId, retained);
  const result = await withTaskContractReadPair(f.vault, f.content, "fixture", f.requestId, retained, async read => {
    assert.deepEqual(await read(), expected); return read();
  });
  assert.deepEqual(result, expected);
  await withTaskContractReadPair(f.vault, f.content, "fixture", f.requestId, retained, async read => {
    const before = await read(); await writeFile(f.spec, (await readFile(f.spec, "utf8")) + "\nCurrent source changed.\n");
    const after = await read(); assert.notDeepEqual(after.source, before.source);
  });
});

test("compiler pair refuses changed manifest between its two actual stages without fallback", async () => {
  const f = await fixture(); let fresh = 0;
  await assert.rejects(withCompilerReadPair({ script, args: f.args, limit: 500_000, fresh: async () => { fresh++; throw Error("unexpected fallback"); } }, async read => {
    await read(f.args); await writeFile(f.reference.split("#sha256=")[0]!, "{}"); await read(f.args);
  }), /manifest hash differs/);
  assert.equal(fresh, 0);
});

test("unsupported historical compiler chooses fresh children before worker dispatch", async () => {
  const f = await fixture(true), fake = await fakeWorker(f, "normal"); let fresh = 0;
  await withCompilerReadPair({ script: fake.file, args: f.args, limit: 500_000, fresh: async args => {
    fresh++; return JSON.parse((await exec("python", ["-I", script, ...args], {
      windowsHide: true, timeout: 25_000, maxBuffer: 500_000, env: withoutControlPlaneEnv(),
    })).stdout);
  } }, async read => { assert.deepEqual(await read(f.args), await read(f.args)); });
  assert.equal(fresh, 2); await assert.rejects(readFile(fake.pids), { code: "ENOENT" });
});

test("compiler pair ends each process and expires its callback before the next authentication", async () => {
  const f = await fixture(), fake = await fakeWorker(f, "normal");
  let expired!: (args: string[]) => Promise<unknown>;
  const options = { script: fake.file, args: f.args, limit: 500_000, fresh: async () => { throw Error("unexpected fallback"); } };
  for (let index = 0; index < 2; index++) {
    assert.deepEqual(await withCompilerReadPair(options, async read => { expired = read; await read(f.args); return read(f.args); }), { stage: 2 });
    await assertStopped(fake.pids); await assert.rejects(expired(f.args), /expired/);
  }
  const pids = (await readFile(fake.pids, "utf8")).trim().split("\n");
  assert.equal(pids.length, 2); assert.notEqual(pids[0], pids[1]);
});

for (const mode of ["wrong-ready", "wrong-second", "extra-output", "exit-error", "no-newline", "stderr", "hang-close", "timeout"] as const) {
  test(`compiler pair rejects ${mode} without retry or replacement`, { timeout: 40_000 }, async () => {
    const f = await fixture(), fake = await fakeWorker(f, mode); let fresh = 0, returned = false;
    const expected = mode === "stderr" ? /日本語の検証エラー/ : /Retained compiler read pair/;
    await assert.rejects(withCompilerReadPair({ script: fake.file, args: f.args, limit: 500_000,
      fresh: async () => { fresh++; throw Error("unexpected fallback"); } }, async read => {
      await read(f.args); await read(f.args); return "candidate";
    }).then(value => { returned = true; return value; }), expected);
    assert.equal(returned, false); assert.equal(fresh, 0); await assertStopped(fake.pids);
    assert.equal((await readFile(fake.pids, "utf8")).trim().split("\n").length, 1);
  });
}

for (const misuse of ["third", "different arguments", "concurrent"] as const) {
  test(`compiler pair poisons caught ${misuse} calls`, async () => {
    const f = await fixture(), fake = await fakeWorker(f, "normal");
    await assert.rejects(withCompilerReadPair({ script: fake.file, args: f.args, limit: 500_000,
      fresh: async () => { throw Error("unexpected fallback"); } }, async read => {
      if (misuse === "concurrent") await Promise.allSettled([read(f.args), read(f.args)]);
      else {
        await read(f.args);
        if (misuse === "third") { await read(f.args); await assert.rejects(read(f.args), /count/); }
        else await assert.rejects(read([...f.args, "--current"]), /arguments/);
      }
      return "caught failure cannot authenticate";
    }), /Retained compiler read pair/);
    await assertStopped(fake.pids);
  });
}

test("unconfirmed inherited pipes quarantine pending dispatch until actual terminal evidence", { timeout: 30_000 }, async () => {
  const f = await fixture(), fake = await fakeWorker(f, "held-pipes"); let held: CompilerReadPairCleanupHeldError | undefined;
  const options = { script: fake.file, args: f.args, limit: 500_000, fresh: async () => { throw Error("unexpected fallback"); } };
  let resume!: () => void, fresh = 0;
  const paused = new Promise<void>(resolve => { resume = resolve; });
  const delayed = await Promise.all([fixture(), fixture(true)]);
  const workers = await Promise.all(delayed.map(item => fakeWorker(item, "normal")));
  const pending = delayed.map((item, index) => {
    let admit!: () => void;
    const admitted = new Promise<void>(resolve => { admit = resolve; });
    const outcome = withCompilerReadPair({ script: workers[index]!.file, args: item.args, limit: 500_000,
      fresh: async () => { fresh++; return {}; } }, async read => {
      admit(); await paused;
      await assert.rejects(read(item.args), /cleanup remains held/);
      await assert.rejects(read(item.args), /cleanup remains held/);
      return "caught admission failure cannot authenticate";
    });
    void outcome.catch(() => {});
    return { admitted, outcome };
  });
  try {
    await Promise.all(pending.map(item => item.admitted));
    await assert.rejects(withCompilerReadPair(options, async read => { await read(f.args); await read(f.args); }), error => {
      assert.ok(error instanceof CompilerReadPairCleanupHeldError); held = error; return true;
    });
    resume();
    for (const item of pending) await assert.rejects(item.outcome, /cleanup remains held/);
    for (const worker of workers) await assert.rejects(readFile(worker.pids), { code: "ENOENT" });
    assert.equal(fresh, 0, "a fresh fallback admitted before quarantine must also refuse dispatch");
    await assert.rejects(withCompilerReadPair(options, async read => { await read(f.args); await read(f.args); }), /cleanup remains held/);
    assert.equal((await readFile(fake.pids, "utf8")).trim().split("\n").length, 1, "quarantine must not spawn a replacement");
  } finally {
    resume();
    await Promise.allSettled(pending.map(item => item.outcome));
    let pid: number | undefined;
    try { pid = Number(await readFile(join(f.root, "descendant.pid"), "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (pid !== undefined) {
      assert.ok(Number.isSafeInteger(pid) && pid > 0 && pid !== process.pid);
      try { process.kill(pid); } catch (error) { assert.equal((error as NodeJS.ErrnoException).code, "ESRCH"); }
    }
    await held?.terminal; await assertStopped(fake.pids);
  }
  const next = delayed[0]!, worker = workers[0]!;
  await withCompilerReadPair({ script: worker.file, args: next.args, limit: 500_000,
    fresh: async () => { throw Error("unexpected fallback"); } }, async read => { await read(next.args); await read(next.args); });
  await assertStopped(worker.pids);
});
