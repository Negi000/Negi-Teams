import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { observeSchedulerRepair } from "../src/server/orchestration/runtimeSchedulerRepair.ts";

// A framed-transport fixture only. Native signed-index/semantic recovery is
// exercised separately in runtimeJournalInventory.test.ts.
const producer = `import json,sys,hashlib
request=json.loads(sys.stdin.buffer.readline())
raw=b"x"*8000128
digest=hashlib.sha256(raw).hexdigest()
head={"seq":1,"sha256":"a"*64}
def emit(value):sys.stdout.buffer.write((json.dumps(value,separators=(',',':'))+'\\n').encode())
emit({"schema":"negi-runtime-scheduler-repair/1","phase":"source","context":request["context"],"head":head,
 "schedulerSha256":digest,"schedulerBytes":len(raw),"schedulerPresent":True,"observedBytes":0,
 "observedSha256":hashlib.sha256(b'').hexdigest(),"observedPresent":False,"parentIdentity":[1,2,3],"fileIdentity":None})
for at in range(0,len(raw),65536):sys.stdout.buffer.write(raw[at:at+65536])
sys.stdout.buffer.flush()
ack=sys.stdin.buffer.readline();sys.stdin.buffer.read()
if not ack:sys.exit(2)
assert json.loads(ack)=={"schema":"negi-runtime-scheduler-repair/1","phase":"validated","head":head,"schedulerSha256":digest,"schedulerBytes":len(raw)}
emit({"schema":"negi-runtime-result/1","action":"repairScheduler","head":head,"state":"clean","missing":[],
 "schedulerSha256":digest,"schedulerBytes":len(raw),"schedulerPresent":True,"artifactCount":0})
sys.stdout.buffer.flush()
`;
const context = { turnRoot: "E:\\fixture\\turns", schedulerPath: "E:\\fixture\\scheduler.jsonl" };
function run(validate: (raw: Buffer) => Promise<void>, code = producer, options: Parameters<typeof observeSchedulerRepair>[4] = {}) {
  const child = spawn("python", ["-B", "-c", code], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  return observeSchedulerRepair(child, JSON.stringify({ context }) + "\n", context, validate, options);
}

const inspectionProducer = producer
  .replace('"fileIdentity":None}', '"fileIdentity":None,"authorityIdentity":{"database":[1,2,4],"key":[1,2,5],"registration":[1,2,6],"markers":[None,None],"authoritySha256":"c"*64}}')
  .replace('"phase":"validated"', '"phase":"inspected"')
  .replace('"action":"repairScheduler"', '"action":"inspectScheduler"')
  .replace('"state":"clean","missing":[]', '"state":"pending","missing":["scheduler"]');

test("inspection requires pinned authority and semantic replay, returns no event or native identity, and rejects stale observation before validation", async () => {
  let calls = 0, view: import("../src/shared/schedulerPrefixRecovery.ts").SchedulerPrefixInspection | undefined;
  const result = await run(async raw => { calls++; assert.equal(raw.length, 8_000_128); }, inspectionProducer,
    { mode: "inspect", onInspection: value => { view = value; } });
  assert.equal(result.state, "pending"); assert.equal(calls, 1); assert.equal(view!.missingBytes, 8_000_128);
  assert.equal(view!.status, "repairable"); assert.match(view!.previewSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(view!).sort(), ["schema", "previewSha256", "head", "expectedBytes", "observedBytes", "missingBytes", "status", "modelTurnStarted", "checksRerun"].sort());
  assert.equal(view!.modelTurnStarted, false); assert.equal(view!.checksRerun, false);
  await assert.rejects(run(async () => { calls++; }, producer, { mode: "inspect" }), /authority pins unavailable/);
  const repair = inspectionProducer.replace('"phase":"inspected"', '"phase":"validated"')
    .replace('"action":"inspectScheduler"', '"action":"repairScheduler"').replace('"state":"pending","missing":["scheduler"]', '"state":"clean","missing":[]');
  await assert.rejects(run(async () => { calls++; }, repair, { mode: "repair", expectedPreviewSha256: "d".repeat(64) }), /observation changed/);
  assert.equal(calls, 1);
  await assert.rejects(run(async () => { throw Error("fixture proof denied"); }, inspectionProducer, { mode: "inspect" }), /fixture proof denied/);
});
test("binary source above the ordinary 8MB JSON output limit is framed without JSON/base64 expansion", async () => {
  let count = 0;
  const result = await run(async raw => { count++; assert.equal(raw.length, 8_000_128); assert.equal(raw[0], 120); assert.equal(raw.at(-1), 120); });
  assert.equal(count, 1); assert.equal(result.schedulerBytes, 8_000_128);
});
test("failed semantic proof or mutated expected bytes closes without acknowledgement", async () => {
  await assert.rejects(run(async () => { throw Error("fixture proof denied"); }), /fixture proof denied/);
  await assert.rejects(run(async raw => { raw[0] = 0; }), /expected bytes changed/);
});
test("mismatched source digest or final original head holds the protocol", async () => {
  let calls = 0;
  await assert.rejects(run(async () => { calls++; }, producer.replace('digest=hashlib.sha256(raw).hexdigest()', 'digest="b"*64')), /source digest differs/);
  assert.equal(calls, 0);
  await assert.rejects(run(async () => {}, producer.replace('emit({"schema":"negi-runtime-result/1"', 'head={"seq":2,"sha256":"b"*64}\nemit({"schema":"negi-runtime-result/1"')), /result differs/);
});
