import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { CodexAppServerClient, observeActiveDynamicCall, type CodexDynamicCallAuthority, type CodexApprovalRequest, type CodexDynamicToolCall, type CodexDynamicToolResult, type CodexDynamicToolLimits } from "../src/server/master/appServerClient.ts";
import { researchThreadConfig } from "../src/server/master/researchToolPolicy.ts";
import type { ProviderMetadataSnapshot } from "../src/server/master/providerMetadataSnapshot.ts";
import { assertSnapshotMetadata, parseMetadataSnapshot } from "../src/server/master/providerMetadataSnapshot.ts";
import { tinyBridgePng } from "./helpers/fileBridgePng.ts";

test("inline PNG is a separate App Server input and cannot be sent to a text-only model", async () => {
  const png = tinyBridgePng();
  for (const imageSupported of [false, true]) {
    const f = fakeServer(request => {
      if (request.method === "thread/start") return versionedTaskStartResponse();
      if (request.method === "model/list" && imageSupported) return { data: [{ model: "gpt-6-astra", supportedReasoningEfforts: [
        { reasoningEffort: "medium", description: "" }], inputModalities: ["text", "image"] }], nextCursor: null };
      return basic(request);
    });
    try {
      await f.client.initialize(); await f.client.discoverModels(); await f.client.startThread(versionedTaskOptions);
      assert.equal(f.client.supportsImageInput(), imageSupported);
      if (imageSupported) {
        await f.client.startTurn("Review this screenshot", "medium", png);
        const turn = f.messages.find(message => message.method === "turn/start");
        assert.deepEqual(turn?.params, { threadId: "thread-a", input: [{ type: "text", text: "Review this screenshot", text_elements: [] },
          { type: "image", url: "data:image/png;base64," + png.toString("base64") }], effort: "medium" });
      } else {
        await assert.rejects(f.client.startTurn("Review this screenshot", "medium", png), /PNG input is unavailable/);
        assert.equal(f.messages.some(message => message.method === "turn/start"), false);
      }
    } finally { f.client.close(); }
  }
});

test("host connection seam reuses codec lifecycle without creating a stream transport", async () => {
  let connections = 0, handlers: Parameters<Parameters<typeof CodexAppServerClient.fromConnection>[0]>[0];
  const methods: string[] = [], notices: string[] = [];
  const client = CodexAppServerClient.fromConnection(value => {
    connections++; handlers = value;
    return {
      async request(method, params) {
        methods.push(method);
        if (method === "thread/start") return versionedTaskStartResponse();
        return basic({ method, params });
      },
      notify(method) { notices.push(method); }, respond() {}, rejectServerRequest() {},
      close(reason) { handlers.onClose(reason ?? Error("owned fixture closed")); }, pendingCount: 0,
    };
  });
  try {
    assert.equal(connections, 1);
    await client.initialize(); await client.initialize(); await client.discoverModels();
    await client.startThread(versionedTaskOptions);
    const turn = await client.startTurn("owned codec fixture", "medium");
    handlers!.onNotification("item/completed", { threadId: "thread-a", turnId: turn, item: { type: "agentMessage", phase: "final_answer", text: "complete" } });
    handlers!.onNotification("turn/completed", { threadId: "thread-a", turn: { id: turn, status: "completed" } });
    const result = await client.waitForTurn(turn, 1000);
    assert.equal(result.status, "completed"); assert.equal(result.finalText, "complete");
    assert.deepEqual(await client.waitForTurnOperations(turn, 1000), result);
    assert.deepEqual(methods, ["initialize", "model/list", "thread/start", "turn/start"]);
    assert.deepEqual(notices, ["initialized"]);
  } finally { client.close(); }
});

test("host connection seam delivers disconnect to pending codec waits", async () => {
  let handlers: Parameters<Parameters<typeof CodexAppServerClient.fromConnection>[0]>[0];
  const client = CodexAppServerClient.fromConnection(value => {
    handlers = value;
    return { async request(method, params) { return method === "thread/start" ? versionedTaskStartResponse() : basic({ method, params }); },
      notify() {}, respond() {}, rejectServerRequest() {}, close(reason) { handlers.onClose(reason ?? Error("closed")); }, pendingCount: 0 };
  });
  try {
    await client.initialize(); await client.discoverModels(); await client.startThread(versionedTaskOptions);
    const turn = await client.startTurn("owned disconnect fixture", "medium"), waiting = client.waitForTurn(turn, 1000);
    handlers!.onClose(Error("owned disconnect"));
    await assert.rejects(waiting, /owned disconnect/); assert.equal(client.dispatchBlocked, true);
  } finally { client.close(); }
});

function fakeServer(handle: (request: Record<string, unknown>) => unknown,
                    options: ConstructorParameters<typeof CodexAppServerClient>[2] = {}) {
  const toClient = new PassThrough();
  const fromClient = new PassThrough();
  const messages: Record<string, unknown>[] = [];
  let buffer = "";
  fromClient.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const message = JSON.parse(buffer.slice(0, newline)) as Record<string, unknown>;
      buffer = buffer.slice(newline + 1);
      messages.push(message);
      if (message.id !== undefined && message.method) {
        const result = handle(message);
        if (result !== undefined) toClient.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\n");
      }
    }
  });
  const client = new CodexAppServerClient(toClient, fromClient, options);
  const notify = (method: string, params: unknown) =>
    toClient.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  return { client, messages, notify, toClient };
}

function basic(request: Record<string, unknown>): unknown {
  switch (request.method) {
    case "initialize": return { userAgent: "codex-test", codexHome: "C:/test", platformFamily: "windows", platformOs: "windows" };
    case "model/list": return { data: [{ model: "gpt-6-astra", supportedReasoningEfforts: [
      { reasoningEffort: "medium", description: "" }], inputModalities: ["text"] }], nextCursor: null };
    case "thread/start": return { thread: { id: "thread-a" }, model: "gpt-6-astra", modelProvider: "openai" };
    case "thread/resume": return { thread: { id: "thread-a" }, model: "gpt-6-astra", modelProvider: "openai" };
    case "turn/start": return { turn: { id: "turn-a", status: "inProgress" } };
    case "turn/interrupt": return {};
    default: throw new Error(`unexpected request: ${request.method}`);
  }
}

test("resident dynamic call capability pins observed settings and expires after callback settlement", async () => {
  const cwd = "E:/repo", thread = { id: "thread-a", cwd, model: "gpt-6-astra", modelProvider: "openai",
    reasoningEffort: "medium", ephemeral: false, status: { type: "idle" }, turns: [] };
  let capability: CodexDynamicCallAuthority | undefined, acceptedCall: CodexDynamicToolCall | undefined, invocations = 0;
  const f = fakeServer(request => {
    if (request.method === "thread/start") return { thread, cwd, model: thread.model, modelProvider: "openai", reasoningEffort: "medium",
      approvalPolicy: "on-request", approvalsReviewer: "user", sandbox: { type: "readOnly", networkAccess: false } };
    if (request.method === "thread/inject_items") return {};
    if (request.method === "thread/read") return { thread };
    if (request.method === "thread/turns/list") return { data: [], nextCursor: null };
    return basic(request);
  }, { onDynamicToolCall: async (call, authority) => {
    invocations++; capability = authority; acceptedCall = call;
    const observed = observeActiveDynamicCall(authority, call);
    assert.equal(observed.model, "gpt-6-astra"); assert.equal(observed.providerId, "openai"); assert.equal(observed.effort, "medium");
    assert.throws(() => observeActiveDynamicCall(authority, { ...call, arguments: { changed: true } }), /no matching live/);
    assert.throws(() => observeActiveDynamicCall(authority, { ...call, callId: "invented" }), /no matching live/);
    return { success: true, text: "saved" };
  } });
  try {
    await f.client.initialize(); await f.client.discoverModels();
    await f.client.startThread({ cwd, model: thread.model, sandbox: "read-only", resident: { effort: "medium" },
      dynamicTools: [{ type: "function", name: "propose", description: "Propose", inputSchema: {} }] });
    await assert.rejects(f.client.startTurn("wrong effort", null), /Resident turn effort differs/);
    await f.client.startTurn("explicit input", "medium");
    const request = { method: "item/tool/call", params: { threadId: "thread-a", turnId: "turn-a", callId: "call", tool: "propose", arguments: { plan: "bounded" } } };
    f.toClient.write(JSON.stringify({ id: "rpc-a", ...request }) + "\n");
    f.toClient.write(JSON.stringify({ id: "rpc-b", ...request }) + "\n");
    for (let i = 0; i < 50 && !f.messages.some(message => message.id === "rpc-b"); i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.messages.filter(message => ["rpc-a", "rpc-b"].includes(String(message.id))).length, 2);
    assert.equal(invocations, 1);
    assert.ok(capability && acceptedCall);
    assert.throws(() => observeActiveDynamicCall(capability!, acceptedCall!), /no matching live|no longer active/);
  } finally { f.client.close(); }
});

const versionedTaskOptions={cwd:"E:/repo",model:"gpt-6-astra",sandbox:"workspace-write" as const,
  task:{providerId:"openai",effort:null as string|null}};
function versionedTaskStartResponse():Record<string,unknown>{
  return {cwd:"E:/repo",model:"gpt-6-astra",modelProvider:"openai",approvalPolicy:"on-request",approvalsReviewer:"user",
    sandbox:{type:"workspaceWrite",networkAccess:false,excludeTmpdirEnvVar:true,excludeSlashTmp:true,writableRoots:["E:/repo"]},
    thread:{id:"thread-a",model:"gpt-6-astra",modelProvider:"openai",cwd:"E:/repo",ephemeral:false,turns:[]}};
}

test("versioned Task thread pins provider, checkout, write sandbox, approvals, and empty history",async()=>{
  const mismatches:Array<[string,(response:Record<string,unknown>)=>void]>=[
    ["result model",response=>{response.model="gpt-6-sol"}],
    ["thread model",response=>{(response.thread as Record<string,unknown>).model="gpt-6-sol"}],
    ["result provider",response=>{response.modelProvider="other"}],
    ["thread provider",response=>{(response.thread as Record<string,unknown>).modelProvider="other"}],
    ["result cwd",response=>{response.cwd="E:/other"}],
    ["thread cwd",response=>{(response.thread as Record<string,unknown>).cwd="E:/other"}],
    ["sandbox type",response=>{(response.sandbox as Record<string,unknown>).type="readOnly"}],
    ["sandbox network",response=>{(response.sandbox as Record<string,unknown>).networkAccess=true}],
    ["tmpdir exclusion",response=>{(response.sandbox as Record<string,unknown>).excludeTmpdirEnvVar=false}],
    ["slash tmp exclusion",response=>{(response.sandbox as Record<string,unknown>).excludeSlashTmp=false}],
    ["writable root",response=>{(response.sandbox as Record<string,unknown>).writableRoots=["E:/other"]}],
    ["approval policy",response=>{response.approvalPolicy="never"}],
    ["approval reviewer",response=>{response.approvalsReviewer="system"}],
    ["ephemeral",response=>{(response.thread as Record<string,unknown>).ephemeral=true}],
    ["turn history",response=>{(response.thread as Record<string,unknown>).turns=[{id:"old-turn"}]}],
  ];
  for(const [label,mutate] of mismatches){
    const f=fakeServer(request=>request.method==="thread/start"?(()=>{const response=versionedTaskStartResponse();mutate(response);return response})():basic(request));
    try{
      await f.client.initialize();await f.client.discoverModels();
      await assert.rejects(f.client.startThread(versionedTaskOptions),/different effective settings/,label);
      assert.equal(f.messages.filter(message=>message.method==="thread/start").length,1,label);
      assert.equal(f.client.currentThread,null,label);
    }finally{f.client.close()}
  }
});

test("versioned Task stores only observed effort and omits nullable effort from thread RPC",async()=>{
  const unknown=fakeServer(request=>request.method==="thread/start"?versionedTaskStartResponse():basic(request));
  try{
    await unknown.client.initialize();await unknown.client.discoverModels();
    const identity=await unknown.client.startThread(versionedTaskOptions);
    assert.equal(identity.observedEffort,null);
    const unknownParams=unknown.messages.find(message=>message.method==="thread/start")!.params as Record<string,unknown>;
    const unknownConfig=unknownParams.config as Record<string,unknown>;
    assert.equal(unknownParams.cwd,"E:/repo");assert.equal(unknownParams.model,"gpt-6-astra");
    assert.equal(unknownParams.modelProvider,"openai");assert.equal(unknownParams.sandbox,"workspace-write");
    assert.equal(unknownParams.approvalPolicy,"on-request");assert.equal(unknownParams.approvalsReviewer,"user");
    assert.equal(Object.hasOwn(unknownConfig,"model_reasoning_effort"),false);
    assert.deepEqual(unknownConfig.sandbox_workspace_write,{network_access:false,exclude_tmpdir_env_var:true,exclude_slash_tmp:true});
  }finally{unknown.client.close()}

  const observed=fakeServer(request=>{
    if(request.method!=="thread/start")return basic(request);
    const response=versionedTaskStartResponse();response.reasoningEffort="medium";
    response.thread={...(response.thread as Record<string,unknown>),reasoningEffort:"medium"};return response;
  });
  try{
    await observed.client.initialize();await observed.client.discoverModels();
    const identity=await observed.client.startThread(versionedTaskOptions);
    assert.equal(identity.observedEffort,"medium");
    const params=observed.messages.find(message=>message.method==="thread/start")!.params as Record<string,unknown>;
    assert.equal(Object.hasOwn(params.config as Record<string,unknown>,"model_reasoning_effort"),false);
  }finally{observed.client.close()}
});

test("versioned Task rejects an explicit effort mismatch from the provider",async()=>{
  const f=fakeServer(request=>{
    if(request.method!=="thread/start")return basic(request);
    const response=versionedTaskStartResponse();response.reasoningEffort="low";
    response.thread={...(response.thread as Record<string,unknown>),reasoningEffort:"low"};return response;
  });
  try{
    await f.client.initialize();await f.client.discoverModels();
    await assert.rejects(f.client.startThread({...versionedTaskOptions,task:{providerId:"openai",effort:"medium"}}),/different effective settings/);
    const params=f.messages.find(message=>message.method==="thread/start")!.params as Record<string,unknown>;
    assert.equal((params.config as Record<string,unknown>).model_reasoning_effort,"medium");
    assert.equal(f.client.currentThread,null);
  }finally{f.client.close()}
});

test("versioned Task holds explicit effort when effective response omits or nulls it", async()=>{
  for(const missing of [undefined,null]) {
    const f=fakeServer(request=>{
      if(request.method!=="thread/start")return basic(request);
      const response=versionedTaskStartResponse(); response.reasoningEffort=missing;
      (response.thread as Record<string,unknown>).reasoningEffort=missing;return response;
    });
    try {
      await f.client.initialize();await f.client.discoverModels();
      await assert.rejects(f.client.startThread({...versionedTaskOptions,task:{providerId:"openai",effort:"medium"}}),/different effective settings/);
      await assert.rejects(f.client.startTurn("must not dispatch","medium"));
      assert.equal(f.messages.filter(message=>message.method==="turn/start").length,0);
    }finally{f.client.close()}
  }
});

test("versioned Task refuses conflicting root and thread effort observations", async()=>{
  for(const rootEffort of [null,"low"]) {
    const f=fakeServer(request=>{
      if(request.method!=="thread/start")return basic(request);
      const response=versionedTaskStartResponse();response.reasoningEffort=rootEffort;
      (response.thread as Record<string,unknown>).reasoningEffort="medium";return response;
    });
    try{await f.client.initialize();await f.client.discoverModels();
      await assert.rejects(f.client.startThread({...versionedTaskOptions,task:{providerId:"openai",effort:"medium"}}),/different effective settings/);
    }finally{f.client.close()}
  }
});

test("research native dispatch remains held even with clean metadata and a conforming provider reply",async()=>{
  const options={cwd:"E:/repo",model:"gpt-6-astra",sandbox:"read-only" as const,readOnlyContract:true as const};
  for(const response of [{approvalPolicy:"never",sandbox:{type:"readOnly",networkAccess:false}},
    {approvalPolicy:"on-request",sandbox:{type:"readOnly",networkAccess:false}},
    {approvalPolicy:"never",sandbox:{type:"workspaceWrite",networkAccess:false}},
    {approvalPolicy:"never",sandbox:{type:"readOnly",networkAccess:true}},{}]){
    const f=fakeServer(request=>request.method==="config/read"?{config:researchThreadConfig(),origins:{},layers:null}:
      request.method==="mcpServerStatus/list"?{data:[],nextCursor:null}:
      request.method==="thread/start"?{...basic(request) as object,...response}:basic(request));
    try{
      await f.client.initialize();await f.client.discoverModels();
      await f.client.assertResearchToolAuthority(options.cwd);
      const before=f.messages.length;
      await assert.rejects(f.client.startThread(options),/process-local MCP policy is not enforced/);
      assert.equal(f.messages.length,before);
      assert.equal(f.messages.some(m=>m.method==="thread/start"||m.method==="turn/start"),false);
      assert.equal(f.client.currentThread,null);
    }finally{f.client.close()}
  }
  const f=fakeServer(basic);
  try{
    await f.client.initialize();await f.client.discoverModels();
    await assert.rejects(f.client.startThread({...options,sandbox:"workspace-write"}),/must be read-only/);
    await assert.rejects(f.client.startThread({...options,dynamicTools:[{type:"function",name:"unexpected",description:"Unexpected",inputSchema:{type:"object"}}]}),/must be read-only/);
    assert.equal(f.messages.some(m=>m.method==="thread/start"),false);
  }finally{f.client.close()}
});

test("research metadata inspection rejects inherited external tool config, partial inventory and late changes",async()=>{
  const clean=researchThreadConfig(),options={cwd:"E:/repo",model:"gpt-6-astra",sandbox:"read-only" as const,readOnlyContract:true as const};
  const configs=[{}, {...clean,mcp_servers:{unsafe:{command:"must-not-start"}}}, {...clean,web_search:"live"},
    {...clean,features:{...clean.features,plugins:true}},{...clean,features:{}}];
  for(const config of configs){
    const f=fakeServer(request=>request.method==="config/read"?{config}:basic(request));
    try{await f.client.initialize();await f.client.discoverModels();await assert.rejects(f.client.assertResearchToolAuthority(options.cwd),/external tool authority/);
      assert.equal(f.messages.some(m=>m.method==="mcpServerStatus/list"||m.method==="thread/start"||m.method==="turn/start"),false);
    }finally{f.client.close()}
  }
  for(const inventory of [{data:[{name:"unexpected"}],nextCursor:null},{data:[],nextCursor:"more"},{data:[]}]){
    const f=fakeServer(request=>request.method==="config/read"?{config:clean}:request.method==="mcpServerStatus/list"?inventory:basic(request));
    try{await f.client.initialize();await f.client.discoverModels();await assert.rejects(f.client.assertResearchToolAuthority(options.cwd),/inventory is not empty/);
      assert.equal(f.messages.some(m=>m.method==="thread/start"||m.method==="turn/start"),false);
    }finally{f.client.close()}
  }
  let changed=false;
  const f=fakeServer(request=>request.method==="config/read"?{config:changed?{...clean,mcp_servers:{late:{command:"must-not-start"}}}:clean}:
    request.method==="mcpServerStatus/list"?{data:[],nextCursor:null}:
    request.method==="thread/start"?{...basic(request) as object,approvalPolicy:"never",sandbox:{type:"readOnly",networkAccess:false}}:basic(request));
  try{await f.client.initialize();await f.client.discoverModels();await f.client.assertResearchToolAuthority(options.cwd);changed=true;
    await assert.rejects(f.client.assertResearchToolAuthority(options.cwd),/external tool authority/);
    await assert.rejects(f.client.startThread(options),/process-local MCP policy/);
    assert.equal(f.messages.some(m=>m.method==="thread/start"),false);
    assert.equal(f.messages.some(m=>m.method==="turn/start"),false);
  }finally{f.client.close()}
});

const taskTool = { type: "function" as const, name: "negi_dispatch_task", description: "Fixed Task dispatch",
  inputSchema: { type: "object", additionalProperties: false } };
async function dynamicFixture(handler: (call: CodexDynamicToolCall) => Promise<CodexDynamicToolResult>,
                              limits?: Record<string, CodexDynamicToolLimits>) {
  const f = fakeServer(basic, { onDynamicToolCall: handler });
  await f.client.initialize(); await f.client.discoverModels();
  await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only", dynamicTools: [taskTool], dynamicToolLimits: limits });
  await f.client.startTurn("delegate fixed Task", "medium");
  const call = (id: string, overrides: Record<string, unknown> = {}) => f.toClient.write(JSON.stringify({
    jsonrpc: "2.0", id, method: "item/tool/call", params: { threadId: "thread-a", turnId: "turn-a",
      callId: "call-a", namespace: null, tool: taskTool.name, arguments: { run_id: "task-a" }, ...overrides } }) + "\n");
  return { ...f, call };
}
const microtasks = () => new Promise<void>(resolve => setImmediate(resolve));

test("provider completion keeps accepted host tools pending and prevents another turn", async () => {
  let calls = 0, release!: (result: CodexDynamicToolResult) => void;
  const pending = new Promise<CodexDynamicToolResult>(resolve => { release = resolve; });
  const f = await dynamicFixture(async () => { calls++; return pending; });
  try {
    f.call("tool-first"); f.call("tool-duplicate"); await microtasks();
    assert.equal(calls, 1); assert.equal(f.client.pendingDynamicTools, 1);
    f.notify("item/completed", { threadId: "thread-a", turnId: "turn-a",
      item: { type: "agentMessage", phase: "final_answer", text: "provider answer" } });
    f.notify("turn/completed", { threadId: "thread-a", turn: { id: "turn-a", status: "completed" } });
    assert.equal((await f.client.waitForTurn("turn-a", 100)).status, "completed");
    let settled = false;
    const drain = f.client.waitForTurnOperations("turn-a", 1000).then(result => { settled = true; return result; });
    await microtasks(); assert.equal(settled, false);
    await assert.rejects(f.client.startTurn("must stay unsent", "medium"), /turn cannot start/);
    assert.equal(f.messages.filter(message => message.method === "turn/start").length, 1);
    f.call("late-tool", { callId: "late" });
    assert.equal((f.messages.at(-1)!.error as Record<string, unknown>).code, -32602);
    release({ success: true, text: "durably saved" });
    assert.equal((await drain).finalText, "provider answer");
    assert.equal(f.client.pendingDynamicTools, 0); assert.equal(f.client.dispatchBlocked, false);
    for (const id of ["tool-first", "tool-duplicate"])
      assert.equal((f.messages.find(message => message.id === id)!.result as Record<string, unknown>).success, true);
  } finally { release({ success: false, text: "cleanup" }); f.client.close(); }
});

test("host tool timeout retains uncertainty after the handler eventually finishes", async () => {
  let release!: (result: CodexDynamicToolResult) => void;
  const pending = new Promise<CodexDynamicToolResult>(resolve => { release = resolve; });
  const f = await dynamicFixture(async () => pending);
  try {
    f.call("tool"); await microtasks();
    f.notify("turn/completed", { threadId: "thread-a", turn: { id: "turn-a", status: "interrupted" } });
    await assert.rejects(f.client.waitForTurnOperations("turn-a", 10), /side effects need reconciliation/);
    assert.equal(f.client.pendingDynamicTools, 1); assert.equal(f.client.dispatchBlocked, true);
    release({ success: true, text: "late completion" }); await microtasks();
    assert.equal(f.client.pendingDynamicTools, 0); assert.equal(f.client.dispatchBlocked, true);
    await assert.rejects(f.client.startTurn("no replay", "medium"), /turn cannot start/);
    await assert.rejects(f.client.waitForTurnOperations("turn-a", 100), /known terminal identity/);
  } finally { release({ success: false, text: "cleanup" }); f.client.close(); }
});

test("every distinct accepted tool must settle, even if one has already completed", async () => {
  const releases = new Map<string, (result: CodexDynamicToolResult) => void>();
  const f = await dynamicFixture(async call => new Promise(resolve => { releases.set(call.callId, resolve); }));
  try {
    f.call("first", { callId: "first" }); f.call("second", { callId: "second" }); await microtasks();
    assert.equal(f.client.pendingDynamicTools, 2);
    f.notify("turn/completed", { threadId: "thread-a", turn: { id: "turn-a", status: "failed" } });
    let settled = false;
    const drain = f.client.waitForTurnOperations("turn-a", 1000).then(result => { settled = true; return result; });
    releases.get("first")!({ success: true, text: "first saved" }); await microtasks();
    assert.equal(f.client.pendingDynamicTools, 1); assert.equal(settled, false);
    await assert.rejects(f.client.startTurn("still unsent", "medium"), /turn cannot start/);
    releases.get("second")!({ success: true, text: "second saved" });
    assert.equal((await drain).status, "failed"); assert.equal(f.client.pendingDynamicTools, 0);
  } finally { for (const release of releases.values()) release({ success: false, text: "cleanup" }); f.client.close(); }
});

test("provider loss or changed terminal evidence during host settlement cannot release a turn", async () => {
  for (const fault of ["close", "status", "answer"] as const) {
    let release!: (result: CodexDynamicToolResult) => void;
    const pending = new Promise<CodexDynamicToolResult>(resolve => { release = resolve; });
    const f = await dynamicFixture(async () => pending);
    try {
      f.call("tool"); await microtasks();
      f.notify("item/completed", { threadId: "thread-a", turnId: "turn-a",
        item: { type: "agentMessage", phase: "final_answer", text: "first" } });
      f.notify("turn/completed", { threadId: "thread-a", turn: { id: "turn-a", status: "completed" } });
      const drain = f.client.waitForTurnOperations("turn-a", 1000);
      if (fault === "close") f.client.close();
      else if (fault === "status") f.notify("turn/completed", { threadId: "thread-a", turn: { id: "turn-a", status: "failed" } });
      else f.notify("item/completed", { threadId: "thread-a", turnId: "turn-a",
        item: { type: "agentMessage", phase: "final_answer", text: "changed" } });
      release({ success: true, text: "finished" });
      await assert.rejects(drain, /changed during settlement/, fault);
      assert.equal(f.client.dispatchBlocked, true, fault);
      assert.equal(f.messages.filter(message => message.method === "turn/start").length, 1);
    } finally { release({ success: false, text: "cleanup" }); f.client.close(); }
  }
});

test("host-owned native limits admit bounded Japanese plans and project context without exposing limits to the provider", async () => {
  let calls = 0;
  let resultText = "仕様".repeat(7000);
  const limits = { [taskTool.name]: { argumentBytes: 50_000, resultBytes: 64_000 } };
  const f = await dynamicFixture(async () => { calls++; return { success: true, text: resultText }; }, limits);
  try {
    limits[taskTool.name].argumentBytes = 64_000; // Host input is copied at registration.
    const start = f.messages.find(m => m.method === "thread/start")!.params as Record<string, unknown>;
    assert.deepEqual(start.dynamicTools, [taskTool]); assert.equal(start.dynamicToolLimits, undefined);
    f.call("japanese-plan", { arguments: { plan: "仕様".repeat(4000) } });
    f.call("duplicate-plan", { arguments: { plan: "仕様".repeat(4000) } });
    await microtasks(); assert.equal(calls, 1);
    const result = f.messages.find(m => m.id === "japanese-plan")!.result as { success: boolean; contentItems: Array<{text: string}> };
    assert.equal(result.success, true); assert.equal(Buffer.byteLength(result.contentItems[0].text), 42_000);
    f.call("over-host-limit", { callId: "too-large", arguments: { plan: "仕様".repeat(9000) } });
    assert.equal((f.messages.at(-1)!.error as Record<string, unknown>).code, -32602); assert.equal(calls, 1);
    f.call("foreign-large", { tool: "unregistered", arguments: { plan: "仕様".repeat(4000) } });
    assert.equal((f.messages.at(-1)!.error as Record<string, unknown>).code, -32602);
    resultText = "x".repeat(64_001);
    f.call("over-result-limit", { callId: "large-result", arguments: {} }); await microtasks();
    assert.equal((f.messages.find(m => m.id === "over-result-limit")!.result as Record<string, unknown>).success, false);
    assert.equal(calls, 2);
  } finally { f.client.close(); }
});

test("unregistered or unbounded native limit overrides fail before starting a provider thread", async () => {
  const inherited = Object.assign(Object.create({ argumentBytes: 64_000, resultBytes: 64_000 }), { a: 1, b: 2 });
  for (const limits of [{ unregistered: { argumentBytes: 50_000, resultBytes: 64_000 } },
    { [taskTool.name]: { argumentBytes: 64_001, resultBytes: 24_000 } },
    { [taskTool.name]: { argumentBytes: 8000, resultBytes: 0 } }, { [taskTool.name]: inherited }]) {
    const f = fakeServer(basic, {onDynamicToolCall: async () => ({ success: true, text: "ok" })});
    try {
      await f.client.initialize(); await f.client.discoverModels();
      await assert.rejects(f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only",
        dynamicTools: [taskTool], dynamicToolLimits: limits }), /limits invalid/);
      assert.equal(f.messages.some(m => m.method === "thread/start"), false);
    } finally { f.client.close(); }
  }
});

test("prototype names and inherited limit entries retain default native bounds", async () => {
  for (const name of ["__proto__", taskTool.name]) {
    let calls = 0;
    const f = fakeServer(basic, { onDynamicToolCall: async () => { calls++; return { success: true, text: "x".repeat(24_001) }; } });
    try {
      await f.client.initialize(); await f.client.discoverModels();
      await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only",
        dynamicTools: [{ ...taskTool, name }],
        dynamicToolLimits: Object.create({ [name]: { argumentBytes: 64_000, resultBytes: 64_000 } }) });
      await f.client.startTurn("test bounds", "medium");
      const call = (id: string, args: unknown) => f.toClient.write(JSON.stringify({ jsonrpc: "2.0", id,
        method: "item/tool/call", params: { threadId: "thread-a", turnId: "turn-a", callId: id, tool: name, arguments: args } }) + "\n");
      call("oversized", "x".repeat(8001));
      assert.equal((f.messages.at(-1)!.error as Record<string, unknown>).code, -32602); assert.equal(calls, 0);
      call("default-result", {}); await microtasks(); assert.equal(calls, 1);
      assert.equal((f.messages.find(m => m.id === "default-result")!.result as Record<string, unknown>).success, false);
    } finally { f.client.close(); }
  }
});

test("registered native tool opts into the protocol and coalesces duplicate calls without repeating dispatch", async () => {
  let calls = 0, release!: (result: CodexDynamicToolResult) => void;
  const result = new Promise<CodexDynamicToolResult>(resolve => { release = resolve; });
  const f = await dynamicFixture(async call => { calls++; assert.equal(call.callId, "call-a"); return result; });
  try {
    assert.deepEqual((f.messages[0].params as Record<string, unknown>).capabilities, { experimentalApi: true });
    assert.deepEqual((f.messages.find(m => m.method === "thread/start")!.params as Record<string, unknown>).dynamicTools, [taskTool]);
    f.call("tool-1"); f.call("tool-2");
    await microtasks(); assert.equal(calls, 1);
    f.call("tool-changed", { arguments: { run_id: "task-b" } });
    assert.equal((f.messages.at(-1)!.error as Record<string, unknown>).code, -32602);
    release({ success: true, text: "queued" }); await microtasks();
    for (const id of ["tool-1", "tool-2"]) assert.deepEqual(f.messages.find(m => m.id === id)?.result,
      { contentItems: [{ type: "inputText", text: "queued" }], success: true });
    f.call("tool-3"); await microtasks(); assert.equal(calls, 1);
  } finally { f.client.close(); }
});

test("foreign, stale, unregistered and oversized native calls cannot reach the Task service", async () => {
  let calls = 0;
  const f = await dynamicFixture(async () => { calls++; return { success: true, text: "ok" }; });
  try {
    for (const [index, overrides] of [{ threadId: "other" }, { turnId: "other" }, { namespace: "other" },
      { tool: "negi_accept_task" }, { callId: "" }, { arguments: "x".repeat(8001) }].entries()) {
      f.call(`invalid-${index}`, overrides);
      assert.equal((f.messages.at(-1)!.error as Record<string, unknown>).code, -32602);
    }
    f.call("before-completion");
    // Turn completion in the same input batch prevents the deferred mutation.
    f.notify("turn/completed", { threadId: "thread-a", turn: { id: "turn-a", status: "completed" } });
    await microtasks(); assert.equal(calls, 0);
    assert.equal((f.messages.find(m => m.id === "before-completion")!.result as Record<string, unknown>).success, false);
    f.call("after-completion"); assert.equal((f.messages.at(-1)!.error as Record<string, unknown>).code, -32602);
  } finally { f.client.close(); }
});

test("native handler failure or oversized result is returned once without provider details or automatic rerun", async () => {
  for (const failure of ["throw", "oversized"]) {
    let calls = 0;
    const f = await dynamicFixture(async () => {
      calls++; if (failure === "throw") throw new Error("private provider detail");
      return { success: true, text: "x".repeat(24001) };
    });
    try {
      f.call("failure"); await microtasks(); f.call("failure-repeat"); await microtasks();
      assert.equal(calls, 1);
      const result = f.messages.find(m => m.id === "failure")!.result as { success: boolean; contentItems: Array<{ text: string }> };
      assert.equal(result.success, false); assert.match(result.contentItems[0].text, /再委任せず/);
      assert.equal(JSON.stringify(result).includes("private provider detail"), false);
    } finally { f.client.close(); }
  }
});

test("worker clients cannot register planner tools and unsupported native calls are rejected", async () => {
  const f = fakeServer(basic);
  try {
    await f.client.initialize(); await f.client.discoverModels();
    await assert.rejects(f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only",
      dynamicTools: [taskTool] }), /registry invalid/);
    assert.equal(f.messages.some(m => m.method === "thread/start"), false);
    f.toClient.write(JSON.stringify({ jsonrpc: "2.0", id: "worker-tool", method: "item/tool/call",
      params: { threadId: "thread-a", turnId: "turn-a", callId: "call-a", tool: taskTool.name, arguments: {} } }) + "\n");
    assert.equal((f.messages.at(-1)!.error as Record<string, unknown>).code, -32602);
  } finally { f.client.close(); }
});

test("provider disconnect after Task dispatch does not replay the operation", async () => {
  let calls = 0, release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const f = await dynamicFixture(async () => { calls++; await waiting; return { success: true, text: "queued" }; });
  f.call("disconnect"); await microtasks(); assert.equal(calls, 1);
  f.client.close(); release(); await microtasks(); assert.equal(calls, 1);
});

test("initialize, discover capability, start exact model and observe one turn", async () => {
  const f = fakeServer(basic);
  await f.client.initialize();
  assert.equal(f.messages[0].method, "initialize");
  assert.equal(f.messages[1].method, "initialized");
  const models = await f.client.discoverModels();
  assert.deepEqual(models[0].efforts, ["medium"]);
  const identity = await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "workspace-write" });
  assert.equal(identity.rerouted, false);
  const started = f.messages.find((x) => x.method === "thread/start")!;
  assert.equal((started.params as Record<string, unknown>).approvalPolicy, "on-request");
  await assert.rejects(f.client.startTurn("work", "ultra"), /effort not supported/);
  const turnId = await f.client.startTurn("work", "medium");
  assert.equal(turnId, "turn-a");
  const start = f.messages.find((x) => x.method === "turn/start")!;
  assert.deepEqual((start.params as Record<string, unknown>).input,
    [{ type: "text", text: "work", text_elements: [] }]);
  f.notify("thread/tokenUsage/updated", { threadId: "thread-a", turnId,
    tokenUsage: { total: { inputTokens: 900 }, last: { inputTokens: 120, outputTokens: 15,
      cachedInputTokens: 80, reasoningOutputTokens: 5 }, modelContextWindow: 200000 } });
  f.notify("item/completed", { threadId: "thread-a", turnId,
    item: { type: "agentMessage", phase: "final_answer", text: "planned" } });
  f.notify("turn/completed", { threadId: "thread-a", turn: { id: turnId, status: "completed" } });
  assert.equal(f.client.activeTurn, null);
  assert.equal((await f.client.waitForTurn(turnId, 100)).status, "completed");
  assert.deepEqual(f.client.getObservation(turnId), { turnId, status: "completed",
    finalText: "planned", contextInputTokens: 120, contextWindow: 200000,
    lastUsage: { inputTokens: 120, outputTokens: 15, cachedInputTokens: 80,
      reasoningOutputTokens: 5 } });
  f.client.close();
});

test("account mode inspection retains the billing path without returning personal account fields", async () => {
  const f = fakeServer((request) => request.method === "account/read" ? {
    account: { type: "chatgpt", email: "private@example.invalid", planType: "pro" }, requiresOpenaiAuth: true,
  } : basic(request));
  await f.client.initialize();
  assert.deepEqual(await f.client.readAccountMode(), { type: "chatgpt", requiresOpenaiAuth: true });
  assert.deepEqual(f.messages.find((message) => message.method === "account/read")?.params, { refreshToken: false });
  f.client.close();
  const malformed = fakeServer((request) => request.method === "account/read" ? { requiresOpenaiAuth: true } : basic(request));
  await malformed.client.initialize();
  await assert.rejects(malformed.client.readAccountMode(), /schema mismatch/);
  malformed.client.close();
});

const pseudonym=async(id:string)=>"account-"+createHmac("sha256",Buffer.alloc(32,1)).update(id).digest("hex");
test("native planner consumes one backend identity and fences later source changes", async () => {
  const descriptor = "negi-resident-master-app-server/3;planner-fixture", home = "D:\\planner-test", id = "private-planner-account";
  const reference = await pseudonym(id);
  let current = true, derivations = 0;
  const f = fakeServer(request => {
    if (request.method === "initialize") return { userAgent: descriptor, codexHome: home, platformFamily: "windows", platformOs: "windows" };
    assert.equal(request.method, "account/identity/read");
    const nonce = (request.params as { nonce: string }).nonce;
    assert.match(nonce, /^[a-f0-9]{64}$/);
    return { version: 1, nonce, accountId: id, backendVerified: true, credentialRefreshPerformed: false };
  }, { nativePlanner: { descriptor, home, accountRef: reference, async assertAccount() { assert.ok(current); } } });
  try {
    await f.client.initialize();
    const read = () => f.client.readChatgptAccountReference(async opaque => { derivations++; return pseudonym(opaque); });
    assert.deepEqual(await Promise.all([read(), read()]), [reference, reference]);
    current = false; await assert.rejects(read(), /identity unavailable/);
    assert.equal(derivations, 1);
    assert.equal(f.messages.filter(request => request.method === "account/identity/read").length, 1);
  } finally { f.client.close(); }
});

test("account identity exports only a keyed reference and never uses email, plan or quota as identity",async()=>{
  const notices:unknown[]=[],id="private-account-id";
  const f=fakeServer(request=>request.method==="account/read"?{account:{type:"chatgpt",email:"private@example.invalid",planType:"pro"},requiresOpenaiAuth:true}:
    request.method==="account/rateLimits/read"?{accountId:id,rateLimits:{privateQuota:123}}:basic(request),
    {onNotice:(method,params)=>notices.push({method,params})});
  try{
    await f.client.initialize();const reference=await f.client.readChatgptAccountReference(pseudonym);
    assert.equal(reference,await pseudonym(id));assert.equal(JSON.stringify(reference).includes(id),false);
    assert.deepEqual(f.messages.find(m=>m.method==="account/rateLimits/read")!.params,{supportsLunaReserve:false,excludeResetCreditDetails:true});
    f.notify("account/updated",{email:"private@example.invalid",accountId:id});
    assert.deepEqual(notices,[{method:"account/metadata",params:{redacted:true}}]);
    assert.equal(f.messages.some(m=>m.method==="thread/start"||m.method==="turn/start"),false);
  }finally{f.client.close()}
});

test("account identity absence stays unverified; malformed, API and unhashed identities cannot be returned",async()=>{
  for(const id of [undefined,null,"","has space","line\nbreak","x".repeat(513),123]){
    let hashed=0;const f=fakeServer(request=>request.method==="account/read"?{account:{type:"chatgpt",email:"same@example.invalid"},requiresOpenaiAuth:true}:
      request.method==="account/rateLimits/read"?{accountId:id}:basic(request));
    try{
      await f.client.initialize();const call=()=>f.client.readChatgptAccountReference(async value=>{hashed++;return pseudonym(value)});
      if(id===null||id===undefined)assert.equal(await call(),null);else await assert.rejects(call(),/^Error: App Server account identity unavailable$/);
      assert.equal(hashed,0);
    }finally{f.client.close()}
  }
  for(const api of [false,true]){
    const f=fakeServer(request=>request.method==="account/read"?{account:{type:api?"apiKey":"chatgpt"},requiresOpenaiAuth:true}:
      request.method==="account/rateLimits/read"?{accountId:"private-id"}:basic(request));
    try{await f.client.initialize();await assert.rejects(f.client.readChatgptAccountReference(async id=>id),/identity unavailable/);
      if(api)assert.equal(f.messages.some(m=>m.method==="account/rateLimits/read"),false);
    }finally{f.client.close()}
  }
});

test("timed-out account metadata never retries and late replies cannot expose identity through diagnostics",async()=>{
  const notices:unknown[]=[];
  const f=fakeServer(request=>request.method==="account/read"?{account:{type:"chatgpt"},requiresOpenaiAuth:true}:
    request.method==="account/rateLimits/read"?undefined:basic(request),{transportTimeoutMs:20,onNotice:(method,params)=>notices.push({method,params})});
  try{
    await f.client.initialize();await assert.rejects(f.client.readChatgptAccountReference(pseudonym),/^Error: App Server account identity unavailable$/);
    const reads=f.messages.filter(m=>m.method==="account/rateLimits/read");assert.equal(reads.length,1);
    f.toClient.write(JSON.stringify({jsonrpc:"2.0",id:reads[0].id,result:{accountId:"private-late-id",email:"private@example.invalid"}})+"\n");
    assert.deepEqual(notices,[{method:"unknown/message",params:{code:"unmatched-or-malformed-message"}}]);
  }finally{f.client.close()}
});

test("account RPC and pseudonymizer errors cannot expose personal fields in startup errors",async()=>{
  for(const stage of ["mode","identity","pseudonym"]){
    const privateText="private@example.invalid/private-backend-id";
    const f=fakeServer(request=>{
      if(request.method==="account/read"||request.method==="account/rateLimits/read"){
        if(stage==="mode"&&request.method==="account/read"||stage==="identity"&&request.method==="account/rateLimits/read"){
          queueMicrotask(()=>f.toClient.write(JSON.stringify({id:request.id,error:{code:-32000,message:privateText}})+"\n"));return undefined;
        }
        return request.method==="account/read"?{account:{type:"chatgpt"},requiresOpenaiAuth:true}:{accountId:"private-backend-id"};
      }
      return basic(request);
    });
    try{
      await f.client.initialize();
      const call=stage==="mode"?()=>f.client.readAccountMode():()=>f.client.readChatgptAccountReference(async()=>{throw Error(privateText)});
      await assert.rejects(call(),error=>error instanceof Error&&!error.message.includes("private")&&error.message.startsWith("App Server account"));
    }finally{f.client.close()}
  }
});

test("a foreign or unscoped notification cannot complete the active turn", async () => {
  const f = fakeServer(basic);
  await f.client.initialize();
  await f.client.discoverModels();
  await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  const turnId = await f.client.startTurn("plan", "medium");
  f.notify("turn/completed", { threadId: "thread-other", turn: { id: turnId, status: "completed" } });
  f.notify("turn/completed", { turn: { id: turnId, status: "completed" } });
  assert.equal(f.client.activeTurn, turnId);
  assert.equal(f.client.getObservation(turnId)?.status, "inProgress");
  f.notify("turn/completed", { threadId: "thread-a", turn: { id: turnId, status: "completed" } });
  assert.equal((await f.client.waitForTurn(turnId, 100)).status, "completed");
  f.client.close();
});

test("text turn is rejected when the account catalog lacks text input", async () => {
  const f = fakeServer((request) => request.method === "model/list"
    ? { data: [{ model: "gpt-6-astra", supportedReasoningEfforts: [
      { reasoningEffort: "medium", description: "" }], inputModalities: ["image"] }], nextCursor: null }
    : basic(request));
  await f.client.initialize();
  await f.client.discoverModels();
  await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  await assert.rejects(f.client.startTurn("plan", "medium"), /text input/);
  assert.equal(f.messages.filter((x) => x.method === "turn/start").length, 0);
  f.client.close();
});

test("concurrent turn/start calls cannot dispatch a second turn before the first is acknowledged", async () => {
  const f = fakeServer((request) => request.method === "turn/start" ? undefined : basic(request));
  await f.client.initialize();
  await f.client.discoverModels();
  await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  const pending = f.client.startTurn("first", "medium");
  await assert.rejects(f.client.startTurn("second", "medium"), /turn cannot start/);
  const dispatched = f.messages.filter((message) => message.method === "turn/start");
  assert.equal(dispatched.length, 1);
  f.toClient.write(JSON.stringify({ jsonrpc: "2.0", id: dispatched[0]!.id,
    result: { turn: { id: "turn-a", status: "inProgress" } } }) + "\n");
  assert.equal(await pending, "turn-a");
  f.client.close();
});

test("concurrent thread/start calls cannot create an untracked second thread", async () => {
  const f = fakeServer((request) => request.method === "thread/start" ? undefined : basic(request));
  await f.client.initialize();
  await f.client.discoverModels();
  const options = { cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" as const };
  const pending = f.client.startThread(options);
  await assert.rejects(f.client.startThread(options), /thread already started, uncertain/);
  const dispatched = f.messages.filter((message) => message.method === "thread/start");
  assert.equal(dispatched.length, 1);
  f.toClient.write(JSON.stringify({ jsonrpc: "2.0", id: dispatched[0]!.id,
    result: { thread: { id: "thread-a" }, model: "gpt-6-astra", modelProvider: "openai" } }) + "\n");
  assert.equal((await pending).threadId, "thread-a");
  f.client.close();
});

test("unknown or unsolicited same-thread turns block further dispatch for reconciliation", async () => {
  const unknown = fakeServer(basic);
  await unknown.client.initialize();
  await unknown.client.discoverModels();
  await unknown.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  const turnId = await unknown.client.startTurn("plan", "medium");
  unknown.notify("turn/completed", { threadId: "thread-a",
    turn: { id: turnId, status: "futureStatus" } });
  assert.equal(unknown.client.dispatchBlocked, true);
  assert.equal((await unknown.client.waitForTurn(turnId, 100)).status, "unknown");
  await assert.rejects(unknown.client.startTurn("next", "medium"), /turn cannot start/);
  unknown.client.close();

  const unsolicited = fakeServer(basic);
  await unsolicited.client.initialize();
  await unsolicited.client.discoverModels();
  await unsolicited.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  unsolicited.notify("turn/started", { threadId: "thread-a",
    turn: { id: "external-turn", status: "inProgress" } });
  assert.equal(unsolicited.client.dispatchBlocked, true);
  assert.equal(unsolicited.client.activeTurn, "external-turn");
  await assert.rejects(unsolicited.client.startTurn("next", "medium"), /turn cannot start/);
  unsolicited.client.close();

  const unsolicitedItem = fakeServer(basic);
  await unsolicitedItem.client.initialize();
  await unsolicitedItem.client.discoverModels();
  await unsolicitedItem.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  unsolicitedItem.notify("item/completed", { threadId: "thread-a", turnId: "external-turn",
    item: { type: "agentMessage", phase: "final_answer", text: "external work" } });
  unsolicitedItem.notify("turn/completed", { threadId: "thread-a",
    turn: { id: "external-turn", status: "completed" } });
  assert.equal(unsolicitedItem.client.dispatchBlocked, true);
  await assert.rejects(unsolicitedItem.client.startTurn("next", "medium"), /turn cannot start/);
  unsolicitedItem.client.close();
});

test("rerouted model and uncertain start are never silently dispatched", async () => {
  const reroute = fakeServer((request) => request.method === "thread/start"
    ? { thread: { id: "thread-a" }, model: "gpt-6-sol", modelProvider: "openai" } : basic(request));
  await reroute.client.initialize();
  await reroute.client.discoverModels();
  const identity = await reroute.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  assert.equal(identity.rerouted, true);
  await assert.rejects(reroute.client.startTurn("plan", "medium"), /cannot start/);
  reroute.client.close();

  const timeout = fakeServer((request) => request.method === "thread/start" ? undefined : basic(request),
    { transportTimeoutMs: 10 });
  await timeout.client.initialize();
  await timeout.client.discoverModels();
  await assert.rejects(timeout.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra",
    sandbox: "read-only" }), /outcome unknown/);
  assert.equal(timeout.client.dispatchBlocked, true);
  await assert.rejects(timeout.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra",
    sandbox: "read-only" }), /uncertain/);
  assert.equal(timeout.messages.filter((x) => x.method === "thread/start").length, 1);
  timeout.client.close();
});

test("approval binds the live thread, turn, item and target; resume needs reconciliation", async () => {
  let approval: CodexApprovalRequest | undefined;
  let now = 1000;
  const f = fakeServer(basic, { now: () => now, approvalTtlMs: 1000,
    onApproval: (value) => { approval = value; } });
  await f.client.initialize();
  await f.client.discoverModels();
  await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "workspace-write" });
  await f.client.startTurn("work", "medium");
  f.toClient.write(JSON.stringify({ jsonrpc: "2.0", id: "approve-1",
    method: "item/commandExecution/requestApproval", params: {
      threadId: "thread-a", turnId: "turn-a", itemId: "item-1", command: "echo hello",
    startedAtMs: now, kind: "command", environmentId: null,
    } }) + "\n");
  assert.equal(approval?.target, "echo hello");
  assert.throws(() => f.client.answerApproval({ ...approval!, target: "echo other" }, true), /mismatched/);
  const firstApproval = approval!;
  f.client.answerApproval(firstApproval, false);
  assert.deepEqual(f.messages.at(-1), { jsonrpc: "2.0", id: "approve-1", result: { decision: "decline" } });
  f.toClient.write(JSON.stringify({ jsonrpc: "2.0", id: "approve-2",
    method: "item/fileChange/requestApproval", params: { threadId: "thread-a", turnId: "turn-a",
      itemId: "item-2", grantRoot: "E:/repo", startedAtMs: now } }) + "\n");
  now = 3000;
  assert.throws(() => f.client.answerApproval(firstApproval, true), /stale|mismatched/);
  assert.throws(() => f.client.answerApproval(f.client.pendingApprovals[0], true), /expired/);
  f.client.close();

  const resumed = fakeServer(basic);
  await resumed.client.initialize();
  await resumed.client.discoverModels();
  await resumed.client.resumeThread("thread-a", "gpt-6-astra");
  assert.equal(resumed.client.dispatchBlocked, true);
  await assert.rejects(resumed.client.startTurn("continue", "medium"), /cannot start/);
  resumed.client.markReconciled("thread-a", null, "local:provider-read-and-diff-reviewed");
  assert.equal(resumed.client.dispatchBlocked, false);
  resumed.client.close();
});

test("read-only provider inspection pages to an exact turn without unblocking dispatch", async () => {
  const f = fakeServer((request) => {
    if (request.method === "thread/read") return { thread: { id: "thread-a" } };
    if (request.method === "thread/turns/list") {
      const cursor = (request.params as Record<string, unknown>).cursor;
      return cursor === null
        ? { data: [{ id: "newer", status: "completed" }], nextCursor: "page-2" }
        : { data: [{ id: "target", status: "failed" }], nextCursor: null };
    }
    return basic(request);
  }, { now: () => 1234 });
  await f.client.initialize();
  await f.client.discoverModels();
  await f.client.resumeThread("thread-a", "gpt-6-astra");
  const inspection = await f.client.inspectProviderTurn("thread-a", "target");
  assert.deepEqual(inspection, { threadId: "thread-a", turnId: "target", found: true,
    status: "failed", pagesRead: 2, completeSearch: true, observedAtMs: 1234,
    source: "thread/turns/list" });
  assert.equal(f.client.dispatchBlocked, true);
  await assert.rejects(f.client.startTurn("retry", "medium"), /cannot start/);
  assert.deepEqual((f.messages.find((x) => x.method === "thread/read")?.params as Record<string, unknown>),
    { threadId: "thread-a", includeTurns: false });
  const pages = f.messages.filter((x) => x.method === "thread/turns/list");
  assert.equal(pages.length, 2);
  assert.equal((pages[0].params as Record<string, unknown>).itemsView, "notLoaded");
  assert.equal(f.messages.filter((x) => x.method === "turn/start").length, 0);
  f.client.close();
});

test("managed provider inspection pins the registered checkout and provider before reading turns",async()=>{
  for(const thread of [{id:"thread-a",cwd:"E:/other",modelProvider:"openai"},
    {id:"thread-a",cwd:"E:/repo",modelProvider:"other"},{id:"thread-a",cwd:"E:\\repo",modelProvider:"openai"}]){
    const f=fakeServer(request=>request.method==="thread/read"?{thread}:request.method==="thread/turns/list"?
      {data:[{id:"target",status:"interrupted"}],nextCursor:null}:basic(request));
    try{await f.client.initialize();if(thread.modelProvider==="openai"&&thread.cwd==="E:\\repo"){
      assert.equal((await f.client.inspectProviderTurn("thread-a","target",20,{cwd:process.platform==="win32"?"E:/repo":"E:\\repo",modelProvider:"openai"})).status,"interrupted");
    }else{await assert.rejects(f.client.inspectProviderTurn("thread-a","target",20,{cwd:"E:/repo",modelProvider:"openai"}),/checkout or provider/);
      assert.equal(f.messages.some(m=>m.method==="thread/turns/list"),false)}
      assert.equal(f.messages.some(m=>["thread/start","thread/resume","turn/start"].includes(String(m.method))),false);
    }finally{f.client.close()}
  }
});

test("provider inspection rejects a model mismatch before reading any turn inventory", async () => {
  const f = fakeServer(request => request.method === "thread/read" ?
    { thread: { id: "thread-a", cwd: process.cwd(), modelProvider: "openai", model: "foreign-model" } } : basic(request));
  try {
    await f.client.initialize();
    await assert.rejects(f.client.inspectProviderTurn("thread-a", "target", 20,
      { cwd: process.cwd(), modelProvider: "openai", model: "saved-model" }), /checkout or provider/);
    assert.equal(f.messages.some(m => ["thread/turns/list", "thread/items/list", "thread/start", "thread/resume", "turn/start"].includes(String(m.method))), false);
  } finally { f.client.close(); }
});

test("provider inspection bounds unknown outcomes and rejects mismatched metadata", async () => {
  const endless = fakeServer((request) => {
    if (request.method === "thread/read") return { thread: { id: "thread-a" } };
    if (request.method === "thread/turns/list") return { data: [], nextCursor: "more" };
    return basic(request);
  }, { now: () => 5678 });
  await endless.client.initialize();
  await endless.client.discoverModels();
  await endless.client.resumeThread("thread-a", "gpt-6-astra");
  assert.deepEqual(await endless.client.inspectProviderTurn("thread-a", "target", 1), {
    threadId: "thread-a", turnId: "target", found: false, status: null,
    pagesRead: 1, completeSearch: false, observedAtMs: 5678,
    source: "thread/turns/list",
  });
  assert.equal(endless.client.dispatchBlocked, true);
  await assert.rejects(endless.client.inspectProviderTurn("thread-a", "target", 3), /cursor repeated/);
  assert.equal(endless.client.dispatchBlocked, true);
  endless.client.close();

  const mismatch = fakeServer((request) => request.method === "thread/read"
    ? { thread: { id: "other-thread" } } : basic(request));
  await mismatch.client.initialize();
  await mismatch.client.discoverModels();
  await mismatch.client.resumeThread("thread-a", "gpt-6-astra");
  await assert.rejects(mismatch.client.inspectProviderTurn("thread-a", "target"), /identity mismatch/);
  assert.equal(mismatch.messages.filter((x) => x.method === "thread/turns/list").length, 0);
  assert.equal(mismatch.client.dispatchBlocked, true);
  mismatch.client.close();

  const absent = fakeServer((request) => {
    if (request.method === "thread/read") return { thread: { id: "thread-a" } };
    if (request.method === "thread/turns/list") return { data: [], nextCursor: null };
    return basic(request);
  }, { now: () => 9876 });
  await absent.client.initialize();
  await absent.client.discoverModels();
  await absent.client.resumeThread("thread-a", "gpt-6-astra");
  assert.deepEqual(await absent.client.inspectProviderTurn("thread-a", "missing"), {
    threadId: "thread-a", turnId: "missing", found: false, status: null,
    pagesRead: 1, completeSearch: true, observedAtMs: 9876,
    source: "thread/turns/list",
  });
  assert.equal(absent.client.dispatchBlocked, true);
  absent.client.close();
});

test("exact-turn process inspection holds executable, unknown, incomplete and changing histories",async()=>{
  for(const mode of ["passive","passive-pages","command","unknown","foreign","changing","endless","duplicate","cursor-repeat"]){
    let lists=0;
    const f=fakeServer(request=>{
      if(request.method==="thread/read")return{thread:{id:"thread-a",cwd:"E:/repo",modelProvider:"openai"}};
      if(request.method==="thread/turns/list")return{data:[{id:"target",status:mode==="changing"&&lists++>0?"inProgress":"interrupted"}],nextCursor:null};
      if(request.method==="thread/items/list"){const params=request.params as {cursor:string|null};
        return{data:[{turnId:mode==="foreign"?"other":"target",item:{id:mode==="duplicate"?"same":mode==="cursor-repeat"?String(Math.random()):params.cursor??"item",type:mode==="command"?"commandExecution":mode==="unknown"?"newTool":"agentMessage"}}],
          nextCursor:mode==="endless"?String(Number(params.cursor??0)+1):["duplicate","cursor-repeat"].includes(mode)?"repeat":mode==="passive-pages"&&!params.cursor?"second":null};}
      return basic(request);
    });
    try{await f.client.initialize();if(["foreign","duplicate","cursor-repeat"].includes(mode)){
      await assert.rejects(f.client.inspectProviderTurnProcessSafety("thread-a","target",{cwd:"E:/repo",modelProvider:"openai"}),/another turn|duplicated an item|cursor repeated/);
    }else{const result=await f.client.inspectProviderTurnProcessSafety("thread-a","target",{cwd:"E:/repo",modelProvider:"openai"});
      assert.equal(result.processSafety.noExecutableItems,["passive","passive-pages"].includes(mode));if(mode==="passive-pages")assert.equal(result.processSafety.pagesRead,2);if(["changing","endless"].includes(mode))assert.equal(result.processSafety.complete,false);
      assert.ok(result.processSafety.pagesRead<=20);}
      assert.equal(f.messages.some(m=>["thread/start","thread/resume","turn/start","turn/interrupt"].includes(String(m.method))),false);
    }finally{f.client.close()}
  }
});
test("exact-turn item closing inventory rejects additions and replacements at a stable terminal status", async () => {
  for (const mode of ["added-after-list", "replaced", "inserted-between-pages"] as const) {
    let reads = 0;
    const f = fakeServer(request => {
      if (request.method === "thread/read") return { thread: { id: "thread-a", cwd: process.cwd(), modelProvider: "openai", model: "saved-model" } };
      if (request.method === "thread/turns/list") return { data: [{ id: "target", status: "interrupted" }], nextCursor: null };
      if (request.method === "thread/items/list") {
        reads++;
        const params = request.params as { cursor: string | null };
        if (mode === "inserted-between-pages") {
          return { data: [{ turnId: "target", item: { id: !params.cursor && reads > 2 ? "inserted" : params.cursor ?? "first", type: "agentMessage" } }], nextCursor: params.cursor ? null : "second" };
        }
        const data = [{ turnId: "target", item: { id: "first", type: reads > 1 && mode === "replaced" ? "mcpToolCall" : "agentMessage" } }];
        if (reads > 1 && mode === "added-after-list") data.push({ turnId: "target", item: { id: "late-executable", type: "commandExecution" } });
        return { data, nextCursor: null };
      }
      return basic(request);
    });
    try {
      await f.client.initialize();
      const result = await f.client.inspectProviderTurnProcessSafety("thread-a", "target", { cwd: process.cwd(), modelProvider: "openai", model: "saved-model" });
      assert.equal(result.status, "interrupted"); assert.equal(result.processSafety.complete, false);
      assert.equal(result.processSafety.noExecutableItems, false); assert.ok(reads >= 2);
      assert.equal(f.messages.some(m => ["thread/start", "thread/resume", "turn/start"].includes(String(m.method))), false);
    } finally { f.client.close(); }
  }
});

test("provider checkout case identity follows the host filesystem",async()=>{
  const f=fakeServer(request=>request.method==="thread/read"?{thread:{id:"thread-a",cwd:"/srv/Repo",modelProvider:"openai"}}:
    request.method==="thread/turns/list"?{data:[{id:"target",status:"interrupted"}],nextCursor:null}:basic(request));
  try{await f.client.initialize();const operation=f.client.inspectProviderTurn("thread-a","target",20,{cwd:"/srv/repo",modelProvider:"openai"});
    if(process.platform==="win32")assert.equal((await operation).status,"interrupted");else await assert.rejects(operation,/checkout or provider/);
  }finally{f.client.close()}
});

test("missing approval handler and foreign turn requests fail closed", async () => {
  const f = fakeServer(basic);
  await f.client.initialize();
  await f.client.discoverModels();
  await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  await f.client.startTurn("plan", "medium");
  f.toClient.write(JSON.stringify({ jsonrpc: "2.0", id: 91,
    method: "item/fileChange/requestApproval", params: {
      threadId: "thread-a", turnId: "turn-a", itemId: "item-1", startedAtMs: 1000,
    } }) + "\n");
  assert.deepEqual(f.messages.at(-1), { jsonrpc: "2.0", id: 91,
    result: { decision: "decline" } });
  f.toClient.write(JSON.stringify({ jsonrpc: "2.0", id: 92,
    method: "item/commandExecution/requestApproval", params: {
      threadId: "foreign", turnId: "turn-a", itemId: "item-2", command: "echo hi",
    } }) + "\n");
  assert.deepEqual(f.messages.at(-1), { jsonrpc: "2.0", id: 92,
    error: { code: -32602, message: "Approval identity mismatch" } });
  assert.equal(f.client.pendingApprovals.length, 0);
  f.client.close();
});

test("turn wait handles notification race, timeout and disconnect without retry", async () => {
  const done = fakeServer(basic);
  await done.client.initialize();
  await done.client.discoverModels();
  await done.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  const turnId = await done.client.startTurn("plan", "medium");
  const waiting = done.client.waitForTurn(turnId, 100);
  done.notify("turn/completed", { threadId: "thread-a", turn: { id: turnId, status: "completed" } });
  assert.equal((await waiting).status, "completed");
  done.client.close();

  const timeout = fakeServer(basic);
  await timeout.client.initialize();
  await timeout.client.discoverModels();
  await timeout.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  const timedTurn = await timeout.client.startTurn("plan", "medium");
  await assert.rejects(timeout.client.waitForTurn(timedTurn, 10), /outcome unknown/);
  assert.equal(timeout.client.dispatchBlocked, true);
  await assert.rejects(timeout.client.startTurn("retry", "medium"), /cannot start/);
  timeout.client.close();

  const disconnected = fakeServer(basic);
  await disconnected.client.initialize();
  await disconnected.client.discoverModels();
  await disconnected.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  const lostTurn = await disconnected.client.startTurn("plan", "medium");
  const lost = disconnected.client.waitForTurn(lostTurn, 100);
  disconnected.toClient.end();
  await assert.rejects(lost, /stream ended/);
  assert.equal(disconnected.client.dispatchBlocked, true);
});

test("unanswered approval expires as a decline", async () => {
  const f = fakeServer(basic, { approvalTtlMs: 10, onApproval: () => {} });
  await f.client.initialize();
  await f.client.discoverModels();
  await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  await f.client.startTurn("plan", "medium");
  f.toClient.write(JSON.stringify({ jsonrpc: "2.0", id: "p-timeout",
    method: "item/fileChange/requestApproval", params: {
      threadId: "thread-a", turnId: "turn-a", itemId: "item-3", startedAtMs: 1000,
    } }) + "\n");
  assert.equal(f.client.pendingApprovals.length, 1);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(f.client.pendingApprovals.length, 0);
  assert.deepEqual(f.messages.at(-1), { jsonrpc: "2.0", id: "p-timeout",
    result: { decision: "decline" } });
  f.client.close();
});

test("a completed turn invalidates its unanswered approval", async () => {
  let approval: CodexApprovalRequest | undefined;
  const f = fakeServer(basic, { onApproval: (value) => { approval = value; } });
  await f.client.initialize();
  await f.client.discoverModels();
  await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  await f.client.startTurn("plan", "medium");
  f.toClient.write(JSON.stringify({ jsonrpc: "2.0", id: "p-turn",
    method: "item/fileChange/requestApproval", params: {
      threadId: "thread-a", turnId: "turn-a", itemId: "item-4", startedAtMs: 1000,
    } }) + "\n");
  assert.equal(f.client.pendingApprovals.length, 1);
  f.notify("turn/completed", { threadId: "thread-a", turn: { id: "turn-a", status: "interrupted" } });
  assert.equal(f.client.pendingApprovals.length, 0);
  assert.deepEqual(f.messages.at(-1), { jsonrpc: "2.0", id: "p-turn",
    result: { decision: "decline" } });
  assert.throws(() => f.client.answerApproval(approval!, true), /stale or mismatched/);
  f.client.close();
});

test("a mid-turn model reroute blocks acceptance and further dispatch", async () => {
  const f = fakeServer(basic);
  await f.client.initialize();
  await f.client.discoverModels();
  await f.client.startThread({ cwd: "E:/repo", model: "gpt-6-astra", sandbox: "read-only" });
  const turnId = await f.client.startTurn("plan", "medium");
  const completed = f.client.waitForTurn(turnId, 100);
  f.notify("model/rerouted", { threadId: "thread-a", turnId,
    fromModel: "gpt-6-astra", toModel: "gpt-6-sol", reason: "unavailable" });
  await assert.rejects(completed, /rerouted/);
  f.notify("turn/completed", { threadId: "thread-a", turn: { id: turnId, status: "completed" } });
  assert.equal(f.client.currentThread?.resolvedModel, "gpt-6-sol");
  assert.equal(f.client.dispatchBlocked, true);
  await assert.rejects(f.client.startTurn("continue", "medium"), /cannot start/);
  f.client.close();
});


test("SQLite-free metadata inventories cannot certify the current rollout after revert", async () => {
  for (const [agent, currentSelectionVerified] of [
    ["negi-isolated-app-server/1;tools=", false],
    ["negi-isolated-app-server/2;tools=;history=unproven", false],
    ["negi-isolated-app-server/1;tools=negi_read_task", true],
    ["codex-test", true],
  ] as const) {
    const f = fakeServer(request => {
      if (request.method === "initialize") return { userAgent: agent };
      if (request.method === "thread/read") return { thread: { id: "thread-a", cwd: process.cwd(), modelProvider: "openai" } };
      if (request.method === "thread/turns/list") return { data: [{ id: "target", status: "completed" }], nextCursor: null };
      if (request.method === "thread/items/list") return { data: [{ turnId: "target", item: { id: "passive", type: "agentMessage" } }], nextCursor: null };
      return basic(request);
    });
    try {
      await f.client.initialize();
      const before = f.client.dispatchBlocked;
      const result = await f.client.inspectProviderTurnProcessSafety("thread-a", "target", { cwd: process.cwd(), modelProvider: "openai" });
      assert.equal(result.status, "completed"); assert.equal(result.processSafety.inventoryComplete, true);
      assert.equal(result.processSafety.currentSelectionVerified, currentSelectionVerified);
      assert.equal(result.processSafety.complete, currentSelectionVerified);
      assert.equal(result.processSafety.noExecutableItems, currentSelectionVerified);
      assert.equal(result.processSafety.itemCount, 1); assert.equal(f.client.dispatchBlocked, before);
      assert.equal(f.messages.some(message => ["thread/start", "thread/resume", "turn/start", "turn/interrupt"].includes(String(message.method))), false);
    } finally { f.client.close(); }
  }
});

const snapshotDescriptor = "negi-isolated-app-server/2;tools=;metadata=current-selection-v1";
function metadataProof(changes: Partial<ProviderMetadataSnapshot> = {}): ProviderMetadataSnapshot {
  const rolloutId = "01a13600-1111-7222-8333-444444444444";
  const proof: ProviderMetadataSnapshot = { version: 1, threadId: "thread-a", rolloutId,
    selectedPath: `${process.cwd()}/rollout-2026-10-14T00-00-00-${rolloutId}.jsonl`, archived: false,
    rootsRevision: "a".repeat(64), rowMetadataRevision: "", selectionGeneration: "b".repeat(64),
    historyRevision: null, modelProvider: "openai", model: "saved-model", reasoningEffort: "medium",
    cwd: process.cwd(), nameOverride: "current title", ...changes };
  proof.rowMetadataRevision = createHash("sha256").update("negi-metadata-row-v1\0").update(JSON.stringify([
    proof.modelProvider, proof.model, proof.reasoningEffort, proof.cwd, proof.nameOverride,
  ])).digest("hex");
  return proof;
}
function metadataThread(proof: ProviderMetadataSnapshot) {
  return { id: proof.threadId, path: proof.selectedPath, cwd: proof.cwd, modelProvider: proof.modelProvider,
    model: proof.model, reasoningEffort: proof.reasoningEffort, name: proof.nameOverride };
}

test("metadata v2 accepts canonical revert and compressed paths with Windows native prefixes", () => {
  const physical = "01a13600-1111-7222-8333-444444444444", logical = "01a13600-5555-7666-8777-888888888888";
  for (const suffix of [".jsonl", ".jsonl.zst"]) {
    const proof = metadataProof({ selectedPath: `${process.cwd()}/rollout-2026-10-14T00-00-00-${logical}_${physical}${suffix}` });
    parseMetadataSnapshot(proof, "thread-a", false); assertSnapshotMetadata(proof, metadataThread(proof));
    if (process.platform === "win32") {
      const native = metadataProof({ cwd: "\\\\?\\E:\\fixture", selectedPath: `\\\\?\\E:\\fixture\\rollout-2026-10-14T00-00-00-${logical}_${physical}${suffix}` });
      const thread = { ...metadataThread(native), cwd: "E:\\fixture", path: `E:\\fixture\\rollout-2026-10-14T00-00-00-${logical}_${physical}${suffix}` };
      parseMetadataSnapshot(native, "thread-a", false); assertSnapshotMetadata(native, thread);
    }
  }
  const empty = metadataProof({ model: "", reasoningEffort: null, nameOverride: null });
  parseMetadataSnapshot(empty, "thread-a", false); assertSnapshotMetadata(empty, metadataThread(empty));
});

test("metadata v2 binds every empty page while leaving unattested reconciliation held", async () => {
  for (const mode of ["empty-items", "passive", "paged", "empty-turns"] as const) {
    const proof = metadataProof(), history = { ...proof, historyRevision: "c".repeat(64) };
    const f = fakeServer(request => {
      if (request.method === "initialize") return { userAgent: snapshotDescriptor };
      if (request.method === "thread/read") return { thread: metadataThread(proof), metadataSnapshot: proof };
      if (request.method === "thread/turns/list") return { data: mode === "empty-turns" ? [] : [{ id: "target", status: "completed" }], nextCursor: null, metadataSnapshot: history };
      if (request.method === "thread/items/list") {
        const cursor = (request.params as { cursor: string | null }).cursor;
        return { data: mode === "empty-items" ? [] : [{ turnId: "target", item: { id: cursor ?? "first", type: "agentMessage" } }],
          nextCursor: mode === "paged" && cursor === null ? "second" : null, metadataSnapshot: history };
      }
      return basic(request);
    });
    try {
      await f.client.initialize();
      const result = await f.client.inspectProviderTurnProcessSafety("thread-a", "target", {
        cwd: process.cwd(), modelProvider: "openai", model: "saved-model", reasoningEffort: "medium",
      });
      assert.equal(result.processSafety.inventoryComplete, mode !== "empty-turns");
      assert.equal(result.processSafety.metadataSnapshotConsistent, mode !== "empty-turns");
      assert.equal(result.processSafety.currentSelectionVerified, false);
      assert.equal(result.processSafety.complete, false); assert.equal(result.processSafety.noExecutableItems, false);
      assert.equal(result.metadataSnapshot?.historyRevision, history.historyRevision);
      assert.equal(f.messages.some(message => ["thread/start", "thread/resume", "turn/start", "turn/interrupt"].includes(String(message.method))), false);
    } finally { f.client.close(); }
  }
});

test("metadata v2 rejects missing, malformed and row-mismatched proofs before consuming histories", async () => {
  for (const mode of ["missing", "extra-key", "unknown-version", "bad-digest", "relative-path", "physical-id",
    "thread-id", "header-history", "model", "effort", "cwd", "name", "selected-path", "expected-effort"] as const) {
    const proof = metadataProof(), raw: Record<string, unknown> = { ...proof };
    const thread = metadataThread(proof);
    if (mode === "extra-key") raw.extra = true;
    if (mode === "unknown-version") raw.version = 2;
    if (mode === "bad-digest") raw.rowMetadataRevision = "0".repeat(64);
    if (mode === "relative-path") raw.selectedPath = "relative.jsonl";
    if (mode === "physical-id") raw.rolloutId = "01a13600-5555-7666-8777-888888888888";
    if (mode === "thread-id") raw.threadId = "foreign";
    if (mode === "header-history") raw.historyRevision = "c".repeat(64);
    if (mode === "model") thread.model = "foreign-model";
    if (mode === "effort") thread.reasoningEffort = "low";
    if (mode === "cwd") thread.cwd = `${process.cwd()}/foreign`;
    if (mode === "name") thread.name = "old title";
    if (mode === "selected-path") thread.path = `${process.cwd()}/foreign.jsonl`;
    const f = fakeServer(request => {
      if (request.method === "initialize") return { userAgent: snapshotDescriptor };
      if (request.method === "thread/read") return { thread, ...(mode === "missing" ? {} : { metadataSnapshot: raw }) };
      return basic(request);
    });
    try {
      await f.client.initialize();
      await assert.rejects(f.client.inspectProviderTurnProcessSafety("thread-a", "target", {
        cwd: process.cwd(), modelProvider: "openai", model: "saved-model", reasoningEffort: mode === "expected-effort" ? "high" : "medium",
      }), /snapshot|checkout or provider/);
      assert.equal(f.messages.some(message => message.method === "thread/turns/list"), false);
    } finally { f.client.close(); }
  }
});

test("metadata v2 rejects changed generations and history revisions across the whole RPC chain", async () => {
  for (const mode of ["turn-source", "turn-history", "item-source", "item-history", "empty-item-missing",
    "closing-source", "root-identity", "row-metadata", "aba"] as const) {
    const proof = metadataProof(), history = { ...proof, historyRevision: "c".repeat(64) };
    let threadReads = 0, turns = 0, items = 0;
    const f = fakeServer(request => {
      if (request.method === "initialize") return { userAgent: snapshotDescriptor };
      if (request.method === "thread/read") {
        threadReads++;
        const selected = mode === "closing-source" && threadReads > 1 ? { ...proof, selectionGeneration: "d".repeat(64) } : proof;
        return { thread: metadataThread(selected), metadataSnapshot: selected };
      }
      if (request.method === "thread/turns/list") {
        turns++;
        const selected = { ...history };
        if (mode === "turn-source" || mode === "aba" && turns === 1) selected.selectionGeneration = "d".repeat(64);
        if (mode === "turn-history" && turns > 1) selected.historyRevision = "d".repeat(64);
        return { data: [{ id: "target", status: "completed" }], nextCursor: null, metadataSnapshot: selected };
      }
      if (request.method === "thread/items/list") {
        items++; let selected = { ...history };
        if (mode === "item-source") selected.selectionGeneration = "d".repeat(64);
        if (mode === "item-history" && items > 1) selected.historyRevision = "d".repeat(64);
        if (mode === "root-identity") selected.rootsRevision = "d".repeat(64);
        if (mode === "row-metadata") selected = metadataProof({ historyRevision: history.historyRevision, model: "changed-model" });
        return { data: [], nextCursor: null, ...(mode === "empty-item-missing" ? {} : { metadataSnapshot: selected }) };
      }
      return basic(request);
    });
    try {
      await f.client.initialize();
      await assert.rejects(f.client.inspectProviderTurnProcessSafety("thread-a", "target", {
        cwd: process.cwd(), modelProvider: "openai", model: "saved-model",
      }), /snapshot|history revision/);
      assert.equal(f.messages.some(message => ["thread/start", "thread/resume", "turn/start", "turn/interrupt"].includes(String(message.method))), false);
    } finally { f.client.close(); }
  }
});
