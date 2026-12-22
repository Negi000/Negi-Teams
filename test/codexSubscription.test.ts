import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CodexSubscriptionConnection } from "../src/server/orchestration/codexSubscription.ts";
import { AppServerRemoteError } from "../src/server/master/appServerTransport.ts";

const dataRoot = "D:\\synthetic-subscription";
const model = { model: "fixture-model", displayName: "Fixture model", defaultReasoningEffort: "low", isDefault: true,
  supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }] };
function fixture(overrides: Record<string, (params: unknown) => unknown | Promise<unknown>> = {}, timeout = 100, executable = "unused") {
  const calls: { method: string; params: unknown }[] = [];
  let notice!: (method: string, params: unknown) => void, stopped = 0, opens = 0;
  const service = new CodexSubscriptionConnection({ executable, dataRoot, smokeTimeoutMs: timeout,
    openTransport: async handlers => {
      notice = handlers.notification; opens++;
      return { transport: { request: async (method, params) => {
        calls.push({ method, params });
        if (overrides[method]) return overrides[method](params);
        if (method === "initialize") return { userAgent: "codex-fixture" };
        if (method === "account/read") return { account: { type: "chatgpt", planType: "plus", email: "must-not-leak@example.invalid" }, requiresOpenaiAuth: true };
        if (method === "model/list") return { data: [model], nextCursor: null };
        if (method === "thread/start") return { thread: { id: "thread-1" }, model: model.model, modelProvider: "openai",
          cwd: join(dataRoot, "smoke"), approvalPolicy: "never", sandbox: { type: "readOnly" } };
        if (method === "turn/start") {
          // Completion before acknowledgement must remain scoped to its turn.
          notice("turn/completed", { threadId: "unrelated", turn: { id: "turn-1", status: "failed", items: [] } });
          notice("turn/completed", { threadId: "thread-1", turn: { id: "other-turn", status: "failed", items: [] } });
          notice("turn/completed", { threadId: "thread-1", turn: { id: "turn-1", status: "completed", items: [{ type: "agentMessage", text: "NEGI_CODEX_OK" }] } });
          return { turn: { id: "turn-1" } };
        }
        throw Error("Unexpected fixture method");
      }, notify: () => {}, close: () => {} }, stop: async () => { stopped++; } };
    } });
  return { service, calls, notice: (method: string, params: unknown) => notice(method, params), opens: () => opens, stopped: () => stopped };
}

test("status is passive; explicit check reports ChatGPT/catalog without identity or credentials", async t => {
  const f = fixture({}, 100, process.execPath); t.after(() => f.service.stop());
  assert.equal(f.service.status().phase, "disconnected"); assert.equal(f.opens(), 0);
  assert.equal(f.service.status().setupExecutable, undefined);
  const status = await f.service.check();
  assert.equal(status.phase, "ready"); assert.equal(status.account, "chatgpt"); assert.equal(status.plan, "plus");
  assert.equal(status.models[0].model, model.model); assert.equal(status.taskExecutionEnabled, false);
  assert.equal(status.setupExecutable, process.execPath);
  const checkedCalls = f.calls.length;
  assert.equal(await f.service.setupModelCatalog(), null, "a connection check is not native account enrollment");
  assert.equal(f.calls.length, checkedCalls, "catalog reads never dispatch another provider operation");
  assert(!JSON.stringify(status).includes("must-not-leak"));
  assert.deepEqual(f.calls.map(c => c.method), ["initialize", "account/read", "model/list"]);
  assert.deepEqual(f.calls[1].params, { refreshToken: false });
  status.models.length = 0; assert.equal(f.service.status().models.length, 1);
  await f.service.stop(); assert.equal(f.service.status().setupExecutable, undefined);
});
test("non-subscription authentication cannot start an inference", async t => {
  const f = fixture({ "account/read": () => ({ account: { type: "apiKey" }, requiresOpenaiAuth: true }) });
  t.after(() => f.service.stop());
  assert.equal((await f.service.check()).account, "other");
  await assert.rejects(f.service.smoke(model.model));
  assert(!f.calls.some(c => c.method === "thread/start" || c.method === "turn/start"));
});
test("browser login is single-flight, binds completion ID, and exposes no tokens", async t => {
  const f = fixture({ "account/read": () => ({ account: null, requiresOpenaiAuth: true }),
    "account/login/start": () => ({ type: "chatgpt", loginId: "login-1", authUrl: "https://auth.openai.com/oauth/authorize?state=fixture" }) });
  t.after(() => f.service.stop());
  assert.equal((await f.service.login()).phase, "login");
  await f.service.login(); assert.equal(f.calls.filter(c => c.method === "account/login/start").length, 1);
  f.notice("account/login/completed", { loginId: "another-login", success: true });
  assert.equal(f.service.status().phase, "login");
  f.notice("account/login/completed", { loginId: "login-1", success: true });
  assert.equal(f.service.status().phase, "disconnected"); assert.equal(f.service.status().login, null);
});
test("a matching early login completion cannot strand the UI in a pending login", async t => {
  let f: ReturnType<typeof fixture>;
  f = fixture({ "account/read": () => ({ account: null, requiresOpenaiAuth: true }),
    "account/login/start": () => { f.notice("account/login/completed", { loginId: "login-early", success: true });
      return { type: "chatgpt", loginId: "login-early", authUrl: "https://auth.openai.com/oauth/authorize?state=fixture" }; } });
  t.after(() => f.service.stop());
  const status = await f.service.login(); assert.equal(status.phase, "disconnected"); assert.equal(status.login, null);
});
test("OAuth links reject nonofficial, credentialed, insecure or alternate-port URLs", async t => {
  for (const authUrl of ["http://auth.openai.com/login", "https://evil.invalid/login", "https://auth.openai.com.evil.invalid/login", "https://user:pass@auth.openai.com/login", "https://auth.openai.com:444/login"]) {
    const f = fixture({ "account/read": () => ({ account: null, requiresOpenaiAuth: true }),
      "account/login/start": () => ({ type: "chatgpt", loginId: "login-1", authUrl }) });
    t.after(() => f.service.stop()); await assert.rejects(f.service.login()); assert.equal(f.service.status().login, null);
  }
});
test("one fixed smoke uses exact returned model/effort, read-only ephemeral cwd, and handles early completion", async t => {
  const f = fixture(); t.after(() => f.service.stop());
  const result = await f.service.smoke(model.model); assert.equal(result.smoke?.outcome, "passed");
  const start = f.calls.find(c => c.method === "thread/start")!.params as Record<string, unknown>;
  assert.equal(start.model, model.model); assert.equal(start.modelProvider, "openai");
  assert.equal(start.ephemeral, true); assert.equal(start.sandbox, "read-only");
  assert.equal(start.cwd, join(dataRoot, "smoke"));
  for (const experimental of ["runtimeWorkspaceRoots", "allowProviderModelFallback", "environments"]) assert(!(experimental in start));
  assert.equal((f.calls.find(c => c.method === "turn/start")!.params as Record<string, unknown>).effort, "low");
  assert.equal(f.calls.filter(c => c.method === "turn/start").length, 1);
});
test("a different smoke directory blocks inference even when the model and policy match", async t => {
  const f = fixture({ "thread/start": () => ({ thread: { id: "thread-1" }, model: model.model, modelProvider: "openai",
    cwd: join(dataRoot, "other"), approvalPolicy: "never", sandbox: { type: "readOnly" } }) });
  t.after(() => f.service.stop());
  assert.equal((await f.service.smoke(model.model)).smoke?.outcome, "failed");
  assert(!f.calls.some(c => c.method === "turn/start"));
});
test("a model/provider/policy mismatch never starts the inference turn", async t => {
  const f = fixture({ "thread/start": () => ({ thread: { id: "thread-1" }, model: "another-model", modelProvider: "openai" }) });
  t.after(() => f.service.stop());
  assert.equal((await f.service.smoke(model.model)).smoke?.outcome, "failed");
  assert(!f.calls.some(c => c.method === "turn/start"));
});
test("known pre-turn rejection permits an explicit fresh check and clears the old diagnostic on success", async t => {
  const overrides = { "thread/start": () => { throw new AppServerRemoteError(-32600, "Experimental API field rejected"); } };
  const f = fixture(overrides); t.after(() => f.service.stop());
  assert.equal((await f.service.smoke(model.model)).smoke?.outcome, "failed");
  assert.equal(f.service.status().diagnostic?.detail, "experimental-field-rejected");
  assert.equal(f.calls.filter(c => c.method === "turn/start").length, 0);
  delete (overrides as Partial<typeof overrides>)["thread/start"];
  await f.service.check();
  assert.equal((await f.service.smoke(model.model)).smoke?.outcome, "passed");
  assert.equal(f.service.status().diagnostic, undefined);
  assert.equal(f.calls.filter(c => c.method === "turn/start").length, 1);
});
test("lost completion remains unknown and cannot silently retry", async t => {
  const f = fixture({ "turn/start": () => ({ turn: { id: "turn-1" } }) }, 10);
  t.after(() => f.service.stop());
  assert.equal((await f.service.smoke(model.model)).smoke?.outcome, "unknown");
  assert.equal(f.stopped(), 1);
  await assert.rejects(f.service.smoke(model.model));
  assert.equal(f.calls.filter(c => c.method === "turn/start").length, 1);
});
test("tool activity or a failed terminal can never count as a successful smoke", async t => {
  let f: ReturnType<typeof fixture>;
  f = fixture({ "turn/start": () => {
    f.notice("item/started", { threadId: "thread-1", item: { type: "commandExecution" } });
    f.notice("turn/completed", { threadId: "thread-1", turn: { id: "turn-1", status: "completed", items: [{ type: "agentMessage", text: "NEGI_CODEX_OK" }] } });
    return { turn: { id: "turn-1" } };
  } }); t.after(() => f.service.stop());
  assert.equal((await f.service.smoke(model.model)).smoke?.outcome, "failed");
});
test("busy requests are rejected and stop cannot be undone by a late check", async () => {
  let resolve!: (value: unknown) => void;
  const f = fixture({ "account/read": () => new Promise(yes => { resolve = yes; }) });
  const checking = f.service.check();
  while (!resolve) await new Promise(yes => setImmediate(yes));
  await assert.rejects(f.service.login()); await f.service.stop();
  resolve({ account: null, requiresOpenaiAuth: true });
  await assert.rejects(checking); assert.equal(f.service.status().phase, "closed"); assert.equal(f.stopped(), 1);
});

test("CLI initialization rejection reports only the stage and code and clears on a new check", async t => {
  let reject = true;
  const f = fixture({ initialize: () => {
    if (reject) throw new AppServerRemoteError(-32602, "private-login-url");
    return { userAgent: "fixture" };
  } });
  t.after(() => f.service.stop());
  await assert.rejects(f.service.check());
  assert.deepEqual(f.service.status().diagnostic, { stage: "cli/initialize", detail: "remote-rejected", remoteCode: -32602 });
  assert(!JSON.stringify(f.service.status()).includes("private-login-url"));
  assert.deepEqual(f.calls.map(c => c.method), ["initialize"]);
  reject = false;
  assert.equal((await f.service.check()).diagnostic, undefined);
});

test("malformed initialization is distinct from a closed CLI transport", async t => {
  for (const detail of ["invalid-response", "transport-closed"]) {
    const f = fixture({ initialize: () => {
      if (detail === "transport-closed") throw Error("private-diagnostic");
      return { email: "private-diagnostic" };
    } });
    t.after(() => f.service.stop());
    await assert.rejects(f.service.check());
    assert.deepEqual(f.service.status().diagnostic, { stage: detail === "invalid-response" ? "cli/response" : "cli/initialize", detail });
    assert(!JSON.stringify(f.service.status()).includes("private-diagnostic"));
    assert.equal(f.stopped(), 1);
  }
});

test("native CLI startup classifies stderr without returning its content", { skip: process.platform === "win32" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-cli-error-"));
  const executable = join(root, "cli");
  const service = new CodexSubscriptionConnection({ executable, dataRoot: join(root, "connection") });
  try {
    await writeFile(executable, "#!/bin/sh\necho 'error: unexpected argument private-login-url' >&2\nexit 2\n", { mode: 0o700 });
    await assert.rejects(service.check());
    assert.deepEqual(service.status().diagnostic, { stage: "cli/initialize", detail: "unsupported-argument" });
    assert(!JSON.stringify(service.status()).includes("private-login-url"));
  } finally {
    await service.stop();
    await rm(root, { recursive: true, force: true });
  }
});

test("native subscription startup omits retry keys rejected by CLI 0.179 and keeps tool restrictions", { skip: process.platform === "win32" }, async () => {
  const root = await mkdtemp(join(tmpdir(), "negi-cli-args-"));
  const executable = join(root, "cli");
  const service = new CodexSubscriptionConnection({ executable, dataRoot: join(root, "connection") });
  try {
    await writeFile(executable, `#!/bin/sh
for arg in "$@"; do
  case "$arg" in model_max_retries=*|model_stream_max_retries=*) exit 1;; esac
done
case "$*" in *'model_provider="openai"'*'web_search="disabled"'*'--disable shell_tool --disable unified_exec --disable apps --disable plugins --disable hooks --disable multi_agent'*) ;; *) exit 2;; esac
read -r init
echo '{"id":1,"result":{"userAgent":"fixture"}}'
read -r initialized
read -r account
echo '{"id":2,"result":{"account":null,"requiresOpenaiAuth":true}}'
read -r end
`, { mode: 0o700 });
    assert.equal((await service.check()).phase, "disconnected");
  } finally {
    await service.stop();
    await rm(root, { recursive: true, force: true });
  }
});
