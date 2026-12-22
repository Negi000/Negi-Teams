import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { AppServerTransport } from "../src/server/master/appServerTransport.ts";
import { WindowsProcessTree, readProcessTreeExitEvidence } from "../src/server/master/windowsProcessTree.ts";

const executable = process.env.NEGI_TEST_CODEX_CLI;
const windows = process.platform === "win32";
async function until(check) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await delay(50);
  }
  assert.fail("Timed out waiting for " + check);
}

// Opt in with an absolute official CLI path. No subscription or real inference.
test("Codex CLI recovers after a forced stop during a loopback Responses turn", {
  skip: !executable, timeout: 150_000,
}, async () => {
  assert.ok(isAbsolute(executable));
  const root = await mkdtemp(join(tmpdir(), "negi-cli-"));
  const home = join(root, "home"), cwd = join(root, "work"), trustedRoot = join(root, "proof");
  const posts = [];
  let disconnected = false;
  const server = createServer(async (req, res) => {
    if (req.url !== "/v1/responses" || req.method !== "POST" || req.headers.authorization) {
      res.writeHead(403).end();
      return;
    }
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) body += chunk;
    posts.push(["FIRST_81", "SECOND_72"].filter(tag => body.includes(tag)));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const event = (type, data) => res.write("event: " + type + "\ndata: " + JSON.stringify({ type, ...data }) + "\n\n");
    event("response.created", { response: { id: "resp_" + posts.length } });
    if (posts.length === 1) {
      res.once("close", () => { disconnected = true; });
      return;
    }
    event("response.output_item.done", { item: { type: "message", id: "msg_ok", role: "assistant",
      content: [{ type: "output_text", text: "RECOVERED_57" }] } });
    event("response.completed", { response: { id: "resp_2", status: "completed" } });
    res.end();
  });
  try {
    await Promise.all([home, cwd].map(path => mkdir(path)));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    await writeFile(join(home, "config.toml"), `model = "mock-model"
model_provider = "mock_provider"
cli_auth_credentials_store = "file"
web_search = "disabled"
[model_providers.mock_provider]
name = "Loopback"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
`);
    const env = { HOME: home, USERPROFILE: home, CODEX_HOME: home, TEMP: root, TMP: root,
      APPDATA: home, LOCALAPPDATA: home, OTEL_SDK_DISABLED: "true", RUST_LOG: "off",
      PATH: [dirname(executable), windows ? join(process.env.SystemRoot, "System32") : "/usr/bin"].join(delimiter),
      SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR };
    const args = ["app-server", "--listen", "stdio://",
      ...["shell_tool","unified_exec","apps","plugins","hooks","multi_agent"].flatMap(f => ["--disable", f])];
    let prior;
    for (const tag of ["FIRST_81", "SECOND_72"]) {
      const first = tag === "FIRST_81";
      const tree = windows ? await WindowsProcessTree.launch({ executable, args, cwd, env, trustedRoot }) : null;
      const child = tree?.child ?? spawn(executable, args, { cwd, env });
      const closed = once(child, "close");
      child.stderr.resume();
      let terminal, reply, stopped = false;
      const rpc = new AppServerTransport(child.stdout, child.stdin, {
        onNotification(method, p) {
          if (method === "turn/completed") terminal = p.turn;
          if (method === "item/completed" && p.item.type === "agentMessage") reply = p.item.text;
        },
      });
      try {
        const init = await rpc.request("initialize", { clientInfo: { name: "negi_recovery", version: "1.0.0" } });
        assert.equal(typeof init.userAgent, "string");
        const version = /^negi_recovery\/(\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.+-]+)?)(?: |$)/.exec(init.userAgent);
        assert.ok(version);
        console.log(tag, version[1]);
        rpc.notify("initialized", {});
        const thread = await rpc.request("thread/start", { cwd, model: "mock-model", modelProvider: "mock_provider",
          ephemeral: true, sandbox: "read-only", approvalPolicy: "never", config: { mcp_servers: {} } });
        assert.equal(thread.modelProvider, "mock_provider");
        assert.equal(thread.sandbox.type, "readOnly");
        assert.ok(thread.thread.id && thread.thread.id !== prior);
        prior = thread.thread.id;
        assert.equal(posts.length, first ? 0 : 1);
        const { turn } = await rpc.request("turn/start", { threadId: prior,
          input: [{ type: "text", text: tag, text_elements: [] }] });
        assert.ok(turn.id);
        if (first) {
          await until(() => posts.length === 1);
          assert.equal(terminal, undefined);
          assert.equal(disconnected, false);
          if (tree) await tree.stop(15_000);
          else child.kill("SIGKILL");
          await closed;
          stopped = true;
          await until(() => disconnected);
          assert.equal(terminal, undefined);
        } else {
          await until(() => terminal);
          assert.equal(terminal.id, turn.id);
          assert.equal(terminal.status, "completed");
          assert.equal(reply, "RECOVERED_57");
          child.stdin.end();
          await until(() => child.exitCode !== null);
          await closed;
          stopped = true;
        }
        if (tree) {
          await tree.exited;
          const proof = await readProcessTreeExitEvidence(trustedRoot, tree.identity);
          assert.ok(proof);
          console.log(tag, proof.receipt.rootCode, proof.receipt.activeProcesses, proof.sha256);
          assert.equal(proof.receipt.activeProcesses, 0);
          assert.equal(proof.receipt.rootCode, first ? 143 : 0);
        }
      } finally {
        rpc.close();
        if (!stopped) {
          if (tree) await tree.stop();
          else child.kill("SIGKILL");
          await closed;
        }
      }
    }
    assert.deepEqual(posts, [["FIRST_81"], ["SECOND_72"]]);
  } finally {
    server.close();
    server.closeAllConnections();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
