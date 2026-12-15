import assert from "node:assert/strict";
import { test } from "node:test";
import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { ResidentDiagnosticProtocol } from "../src/server/master/residentDiagnosticProtocol.ts";
import { RESIDENT_DIAGNOSTIC_PROFILE as profile, residentExportIdentityMatches } from "../src/server/master/residentDiagnosticArtifact.ts";
import { inspectResidentMasterDiagnostic, isResidentMasterDiagnostic } from "../src/server/master/residentMasterDiagnostic.ts";

const home = "C:\\owned-fixture\\home", requestCwd = home + "\\request-cwd-must-stay-absent";
// Full config captured from accepted V53 stdio, before any V54 source change.
// Source stdout SHA-256: 9e82fcb942ddfd1d12de2bf6a12b9a85ba8962c2b0e334b1a287216396dbc1d2.
// Config only: no HOME, hostname, installation ID, or authentication material.
const capturedV53Config = {
  "model": null,
  "review_model": null,
  "model_context_window": null,
  "model_auto_compact_token_limit": null,
  "model_auto_compact_token_limit_scope": null,
  "model_provider": "openai",
  "approval_policy": "on-request",
  "approvals_reviewer": null,
  "sandbox_mode": "read-only",
  "sandbox_workspace_write": null,
  "forced_chatgpt_workspace_id": null,
  "forced_login_method": "chatgpt",
  "web_search": "disabled",
  "tools": null,
  "instructions": null,
  "developer_instructions": null,
  "compact_prompt": null,
  "model_reasoning_effort": null,
  "model_reasoning_summary": null,
  "model_verbosity": null,
  "service_tier": null,
  "analytics": {
    "enabled": false
  },
  "apps": null,
  "browser_use": null,
  "computer_use": null,
  "desktop": null,
  "features": {
    "agent_message_board": false,
    "analytics_plan_history": false,
    "api_key_cyber_access_programs": false,
    "api_key_model_discovery": false,
    "apply_patch_freeform": false,
    "apply_patch_preserve_line_endings": false,
    "apply_patch_streaming_events": false,
    "apps": false,
    "apps_mcp_path_override": false,
    "artifact": false,
    "auth_elicitation": false,
    "background_paginated_rollout_migration": false,
    "bedrock_setup_wizard": false,
    "browser_annotation_api": false,
    "browser_use": false,
    "browser_use_external": false,
    "browser_use_full_cdp_access": false,
    "chronicle": false,
    "cli_daybreak": false,
    "code_mode": false,
    "code_mode_buffered_exec": false,
    "code_mode_host": false,
    "code_mode_interrupt": false,
    "code_mode_only": false,
    "code_mode_only_strict_3p_tools": false,
    "code_mode_prewarm": false,
    "code_mode_tool_search": false,
    "codex_apps_mcp_2026_07_28": false,
    "codex_git_commit": false,
    "collaboration_modes": false,
    "compaction_image_budget": false,
    "computer_use": false,
    "concurrent_reasoning_summaries": false,
    "content_item_kinds": false,
    "context_management": false,
    "current_time_reminder": false,
    "cwd_relative_turn_diffs": false,
    "daemon_auto_start": false,
    "default_mode_request_user_input": false,
    "defer_mailbox_preemption": false,
    "deferred_executor": false,
    "deferred_tool_world_state": false,
    "elevated_windows_sandbox": false,
    "enable_fanout": false,
    "enable_mcp_apps": false,
    "enable_request_compression": false,
    "exec_permission_approvals": false,
    "executed_tool_call_metadata": false,
    "executor_capability_discovery": false,
    "experimental_windows_sandbox": false,
    "external_agent_memory_import": false,
    "external_migration": false,
    "fast_mode": false,
    "goals": false,
    "guardian_approval": false,
    "guardian_conversation_history_tools": false,
    "guardian_enhanced_node_repl_transcripts": false,
    "guardian_ext": false,
    "guardian_node_repl_transcript_images": false,
    "guardian_reuse_parent_compaction": false,
    "guardian_root_handoff_context": false,
    "guardianv2": false,
    "guardianv2.thread_context": false,
    "guardianv2_decisions_comparison": false,
    "hooks": false,
    "image_detail_original": false,
    "image_generation": false,
    "image_resize_notice": false,
    "in_app_browser": false,
    "in_app_chat": false,
    "in_app_dictation": false,
    "in_app_local_automation": false,
    "in_app_updates": false,
    "in_app_voice": false,
    "incremental_tools": false,
    "instant_interrupt": false,
    "item_ids": false,
    "js_repl": false,
    "js_repl_tools_only": false,
    "local_thread_store_compression": false,
    "local_thread_store_shared_compression": false,
    "login_shell_package_path": false,
    "mcp_2026_07_28": false,
    "mcp_oauth_refresh_coordination": false,
    "memories": false,
    "mentions_v2": false,
    "model_catalog_in_context": false,
    "multi_agent": false,
    "multi_agent_mode": false,
    "multi_agent_v2": false,
    "multi_agent_v2_dynamic_tools": false,
    "network_proxy": false,
    "non_prefixed_mcp_tool_names": false,
    "nonfatal_clock_read_errors": false,
    "omit_app_server_notification_media": false,
    "personality": false,
    "plugin_hooks": false,
    "plugin_sharing": false,
    "plugins": false,
    "powershell_shell_version": false,
    "prefer_mxc": false,
    "prevent_idle_sleep": false,
    "psp": false,
    "realtime_conversation": false,
    "reasoning_effort_override": false,
    "recommended_plugins": false,
    "remote_compaction_v2": false,
    "remote_control": false,
    "remote_models": false,
    "remote_plugin": false,
    "request_permissions_tool": false,
    "request_rule": false,
    "resize_all_images": false,
    "respect_system_proxy": false,
    "responses_websockets": false,
    "responses_websockets_v2": false,
    "retain_client_developer_messages": false,
    "rollout_budget": false,
    "runtime_metrics": false,
    "search_tool": false,
    "secret_auth_storage": false,
    "send_async_message": false,
    "send_message_to_user_async": false,
    "shell_snapshot": false,
    "shell_snapshot_v2": false,
    "shell_tool": false,
    "shell_zsh_fork": false,
    "skill_env_var_dependency_prompt": false,
    "skill_mcp_dependency_install": false,
    "skill_search": false,
    "skip_host_skill_discovery": false,
    "sleep_tool": false,
    "sqlite": false,
    "stable_environment_tools": false,
    "standalone_web_search": false,
    "steer": false,
    "step_model_switching": false,
    "system_proxy_fallback": false,
    "terminal_resize_reflow": false,
    "terminal_visualization_instructions": false,
    "token_budget": false,
    "tool_call_mcp_elicitation": false,
    "tool_search": false,
    "tool_search_always_defer_mcp_tools": false,
    "tool_suggest": false,
    "transcript_v2": false,
    "tui_app_server": false,
    "ultrafast_mode": false,
    "unavailable_dummy_tools": false,
    "unbounded_connection_retries": false,
    "undo": false,
    "unified_exec": false,
    "unified_exec_tty": false,
    "unified_exec_zsh_fork": false,
    "unified_image_budget": false,
    "use_agent_identity": false,
    "use_legacy_landlock": false,
    "use_linux_sandbox_bwrap": false,
    "use_xaa": false,
    "view_image": false,
    "web_search_cached": false,
    "web_search_request": false,
    "windows_sandbox_service": false,
    "workspace_dependencies": false,
    "workspace_owner_usage_nudge": false,
    "worktrees": false,
    "write_stdin_approval": false
  },
  "otel": {
    "exporter": "none",
    "metrics_exporter": "none",
    "trace_exporter": "none"
  },
  "allow_login_shell": false,
  "cli_auth_credentials_store": "file"
};
const config = () => structuredClone(capturedV53Config);
type Message = { id?: number; method: string; params?: { includeLayers?: boolean; cwd?: string } };
const passiveNotice = () => ({ method: "remoteControl/status/changed", params: { environmentId: null, installationId: "11111111-2222-3333-4444-555555555555", serverName: "owned-fixture", status: "disabled" }, emittedAtMs: 1792186008208 });
function fixture(change?: (message: Message, response: Record<string, unknown>) => unknown, renew?: () => Promise<void>, notice: unknown = passiveNotice()) {
  const readable = new PassThrough(), writable = new PassThrough(), messages: Message[] = [];
  let buffer = "", renewals = 0;
  writable.on("data", chunk => {
    buffer += chunk.toString(); let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const message = JSON.parse(buffer.slice(0, end)) as Message; buffer = buffer.slice(end + 1); messages.push(message);
      if (message.id === undefined) {
        if (message.method === "initialized" && notice !== null) {
          for (const item of Array.isArray(notice) ? notice : [notice]) readable.write(JSON.stringify(item) + "\n");
        }
        continue;
      }
      assert.ok(["initialize", "config/read"].includes(message.method), "No account/model/thread/turn/tool request is allowed");
      const result = message.method === "initialize" ? { userAgent: profile.descriptor, codexHome: home, platformFamily: "windows", platformOs: "windows" } :
        { config: config(), origins: {}, ...(message.params?.includeLayers ? { layers: [] } : {}) };
      const response: Record<string, unknown> = { id: message.id, result };
      const altered = change ? change(message, response) : response;
      if (altered !== undefined) readable.write(Buffer.isBuffer(altered) || typeof altered === "string" ? altered : JSON.stringify(altered) + "\n");
    }
  });
  const protocol = new ResidentDiagnosticProtocol(readable, writable, home, requestCwd, async () => { renewals++; await renew?.(); });
  const finish = async () => { protocol.beginShutdown(); writable.end(); readable.end(); await setImmediate(); protocol.assertShutdown(); protocol.dispose(); };
  return { protocol, readable, writable, messages, finish, renewals: () => renewals,
    dispose: () => { protocol.dispose(); readable.destroy(); writable.destroy(); } };
}

test("resident diagnostic uses only fixed initialize/config reads and owns EOF", async () => {
  const f = fixture();
  try {
    const result = await f.protocol.inspect();
    assert.deepEqual(result, { projectionVerified: true, configReads: 2, processJobAttested: false });
    assert.equal(isResidentMasterDiagnostic(result), false);
    assert.ok(!JSON.stringify(result).includes("owned-fixture") && !JSON.stringify(result).includes("11111111-2222-3333-4444-555555555555"));
    assert.deepEqual(f.messages.map(m => m.method), ["initialize", "initialized", "config/read", "config/read"]);
    assert.deepEqual(f.messages.filter(m => m.method === "config/read").map(m => m.params), [{ includeLayers: false, cwd: requestCwd }, { includeLayers: true, cwd: requestCwd }]);
    assert.equal(f.renewals(), 6);
    await assert.rejects(f.protocol.inspect(), /already consumed/); await f.finish();
  } finally { f.dispose(); }
});

for (const [name, alter] of [
  ["wrong descriptor", (r: Record<string, unknown>) => { (r.result as Record<string, unknown>).userAgent = "wrong"; }],
  ["wrong private home", (r: Record<string, unknown>) => { (r.result as Record<string, unknown>).codexHome = "C:\\Users\\other"; }],
  ["wrong platform", (r: Record<string, unknown>) => { (r.result as Record<string, unknown>).platformOs = "linux"; }],
  ["wrong JSON-RPC version", (r: Record<string, unknown>) => { r.jsonrpc = "1.0"; }],
  ["unexpected response id", (r: Record<string, unknown>) => { r.id = 17; }],
  ["ambiguous result and error", (r: Record<string, unknown>) => { r.error = { code: -1, message: "bad" }; }],
] as const) {
  test("resident diagnostic rejects " + name, async () => {
    const f = fixture((_m, response) => { alter(response); return response; });
    try { await assert.rejects(f.protocol.inspect()); assert.equal(f.messages.length, 1); }
    finally { f.dispose(); }
  });
}

for (const [name, alter] of [
  ["raw origins", (v: Record<string, unknown>) => { v.origins = { model: "private path" }; }],
  ["raw layers", (v: Record<string, unknown>) => { v.layers = [{ config: "private source" }]; }],
  ["write sandbox", (v: Record<string, unknown>) => { (v.config as Record<string, unknown>).sandbox_mode = "workspace-write"; }],
  ["model configuration", (v: Record<string, unknown>) => { (v.config as Record<string, unknown>).model = "unexpected-model"; }],
  ["enabled feature", (v: Record<string, unknown>) => { (v.config as Record<string, unknown>).features = { unified_exec: true }; }],
  ["telemetry exporter", (v: Record<string, unknown>) => { (v.config as Record<string, unknown>).otel = { exporter: "otlp", trace_exporter: "none", metrics_exporter: "none" }; }],
] as const) {
  test("resident diagnostic rejects " + name, async () => {
    const f = fixture((m, response) => { if (m.method === "config/read") alter(response.result as Record<string, unknown>); return response; });
    try { await assert.rejects(f.protocol.inspect()); assert.equal(f.messages.filter(m => m.method === "config/read").length, 1); }
    finally { f.dispose(); }
  });
}

test("resident diagnostic stops before sending after fresh identity is revoked", async () => {
  let renewals = 0;
  const f = fixture(undefined, async () => { if (++renewals === 3) throw Error("root identity changed"); });
  try { await assert.rejects(f.protocol.inspect(), /root identity changed/); assert.deepEqual(f.messages.map(m => m.method), ["initialize", "initialized"]); }
  finally { f.dispose(); }
});

for (const [name, wire] of [
  ["forbidden server request", JSON.stringify({ id: "server", method: "item/commandExecution/requestApproval", params: {} }) + "\n"],
  ["unsolicited notification", JSON.stringify({ method: "turn/started", params: {} }) + "\n"],
  ["malformed JSON", "{bad\n"],
  ["invalid UTF-8", Buffer.from([0xff, 10])],
  ["oversized frame", "x".repeat(262145) + "\n"],
] as const) {
  test("resident diagnostic closes on " + name, async () => {
    const f = fixture(() => wire);
    try { await assert.rejects(f.protocol.inspect()); assert.equal(f.messages.length, 1); }
    finally { f.dispose(); }
  });
}

test("resident diagnostic disconnect fails once without resend", async () => {
  let f: ReturnType<typeof fixture>;
  f = fixture(() => { queueMicrotask(() => f.readable.end()); return undefined; });
  try { await assert.rejects(f.protocol.inspect(), /stream ended/); assert.equal(f.messages.length, 1); }
  finally { f.dispose(); }
});

for (const [name, tail] of [["incomplete frame", '{"id":'], ["late duplicate response", '{"id":3,"result":{}}\n']] as const) {
  test("resident diagnostic rejects " + name + " during EOF shutdown", async () => {
    const f = fixture();
    try {
      await f.protocol.inspect(); f.protocol.beginShutdown(); f.writable.end(); f.readable.write(tail); f.readable.end(); await setImmediate();
      assert.throws(() => f.protocol.assertShutdown());
    } finally { f.dispose(); }
  });
}

test("resident factory rejects caller overrides and aborted admission without launching", async () => {
  await assert.rejects(inspectResidentMasterDiagnostic({ executable: "bad" } as never), /Unsupported/);
  await assert.rejects(inspectResidentMasterDiagnostic({ args: ["thread/start"] } as never), /Unsupported/);
  await assert.rejects(inspectResidentMasterDiagnostic({ env: process.env } as never), /Unsupported/);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(inspectResidentMasterDiagnostic({ signal: abort.signal }), /cancelled/);
  assert.equal(isResidentMasterDiagnostic({ schema: "negi-resident-master-diagnostic/1", processJobAttested: true }), false);
});

test("resident diagnostic retains stream errors after requested EOF", async () => {
  const f = fixture();
  try {
    await f.protocol.inspect(); f.protocol.beginShutdown(); f.writable.end(); f.readable.end(); await setImmediate();
    f.readable.emit("error", Error("late pipe failure"));
    assert.throws(() => f.protocol.assertShutdown(), /late pipe failure/);
  } finally { f.dispose(); }
});

for (const [name, includeLayers, alter] of [
  ["explicit null unrequested layers", false, (v: Record<string, unknown>) => { v.layers = null; }],
  ["unsolicited empty layers", false, (v: Record<string, unknown>) => { v.layers = []; }],
  ["missing requested layers", true, (v: Record<string, unknown>) => { delete v.layers; }],
  ["null requested layers", true, (v: Record<string, unknown>) => { v.layers = null; }],
  ["unknown projection field", false, (v: Record<string, unknown>) => { v.extra = null; }],
  ["missing origins", false, (v: Record<string, unknown>) => { delete v.origins; }],
  ["array origins", false, (v: Record<string, unknown>) => { v.origins = []; }],
  ["empty feature registry", false, (v: Record<string, unknown>) => { (v.config as Record<string, unknown>).features = {}; }],
  ["unknown disabled feature", false, (v: Record<string, unknown>) => { ((v.config as Record<string, unknown>).features as Record<string, unknown>).unknown_fixture_feature = false; }],
  ["missing disabled feature", false, (v: Record<string, unknown>) => { delete ((v.config as Record<string, unknown>).features as Record<string, unknown>).unified_exec; }],
  ["unknown config field", false, (v: Record<string, unknown>) => { (v.config as Record<string, unknown>).extra = null; }],
  ["extra analytics field", false, (v: Record<string, unknown>) => { ((v.config as Record<string, unknown>).analytics as Record<string, unknown>).extra = false; }],
  ["extra telemetry field", false, (v: Record<string, unknown>) => { ((v.config as Record<string, unknown>).otel as Record<string, unknown>).extra = "none"; }],
  ["different login method", false, (v: Record<string, unknown>) => { (v.config as Record<string, unknown>).forced_login_method = "api"; }],
  ["different model provider", false, (v: Record<string, unknown>) => { (v.config as Record<string, unknown>).model_provider = "other"; }],
  ["different approval policy", false, (v: Record<string, unknown>) => { (v.config as Record<string, unknown>).approval_policy = "never"; }],
] as const) {
  test("resident exact projection rejects " + name, async () => {
    const f = fixture((m, response) => { if (m.method === "config/read" && m.params?.includeLayers === includeLayers) alter(response.result as Record<string, unknown>); return response; });
    try { await assert.rejects(f.protocol.inspect()); assert.equal(f.messages.filter(m => m.method === "config/read").length, includeLayers ? 2 : 1); }
    finally { f.dispose(); }
  });
}

test("resident captured projection accepts different JSON object key ordering", async () => {
  const f = fixture((m, response) => {
    if (m.method === "config/read") {
      const value = response.result as Record<string, unknown>, cfg = value.config as Record<string, unknown>;
      cfg.features = Object.fromEntries(Object.entries(cfg.features as Record<string, unknown>).reverse());
      cfg.otel = Object.fromEntries(Object.entries(cfg.otel as Record<string, unknown>).reverse());
      value.config = Object.fromEntries(Object.entries(cfg).reverse());
      response.result = Object.fromEntries(Object.entries(value).reverse());
    }
    return response;
  });
  try { await f.protocol.inspect(); await f.finish(); }
  finally { f.dispose(); }
});

const bridge = () => ({ schema: "negi-windows-portable-file-identity/1", root: "D:\\NegiTeamsBuild\\resident-stdio-native-output-v53-20261017-a1",
  pythonVolumeSerial64: "8264199898658099177", windowsVolumeSerial32: "2958413801", fileId64: "281474982634077", fileId128Hex: "5d625a00000001000000000000000000",
  sourceCompiledInventorySha256: profile.inventorySha256, bothWindowsApisObservedOnSameDirectoryHandle: true });
test("resident identity bridges exact decimal Windows API IDs without JS rounding", () => {
  assert.equal(residentExportIdentityMatches({ dev: 2958413801n, ino: 281474982634077n }, bridge(), bridge().root), true);
  assert.notEqual(BigInt(Number(bridge().pythonVolumeSerial64)), BigInt(bridge().pythonVolumeSerial64));
});
for (const [name, mutate] of [
  ["rounded numeric volume", (v: Record<string, unknown>) => { v.pythonVolumeSerial64 = Number(v.pythonVolumeSerial64); }],
  ["wrong portable volume", (v: Record<string, unknown>) => { v.windowsVolumeSerial32 = "1"; }],
  ["wrong file index", (v: Record<string, unknown>) => { v.fileId64 = "1"; }],
  ["out-of-range volume", (v: Record<string, unknown>) => { v.windowsVolumeSerial32 = "4294967296"; }],
  ["different 128-bit ID", (v: Record<string, unknown>) => { v.fileId128Hex = "00000000000000000000000000000001"; }],
  ["different inventory provenance", (v: Record<string, unknown>) => { v.sourceCompiledInventorySha256 = "0".repeat(64); }],
] as const) {
  test("resident identity rejects " + name, () => {
    const value = bridge(); mutate(value);
    assert.equal(residentExportIdentityMatches({ dev: 2958413801n, ino: 281474982634077n }, value, bridge().root), false);
  });
}

for (const [name, mutate] of [
  ["enabled remote status", (v: Record<string, unknown>) => { (v.params as Record<string, unknown>).status = "enabled"; }],
  ["linked remote environment", (v: Record<string, unknown>) => { (v.params as Record<string, unknown>).environmentId = "linked-environment"; }],
  ["extra remote metadata", (v: Record<string, unknown>) => { (v.params as Record<string, unknown>).token = "fixture-secret"; }],
  ["invalid installation ID", (v: Record<string, unknown>) => { (v.params as Record<string, unknown>).installationId = "bad"; }],
  ["unsafe host label", (v: Record<string, unknown>) => { (v.params as Record<string, unknown>).serverName = "bad\nlabel"; }],
  ["server request disguised as notice", (v: Record<string, unknown>) => { v.id = 2; }],
] as const) {
  test("resident diagnostic rejects " + name, async () => {
    const notice = passiveNotice(); mutate(notice);
    const f = fixture(undefined, undefined, notice);
    try { await assert.rejects(f.protocol.inspect()); assert.equal(f.messages.filter(m => m.method === "config/read").length, 0); }
    finally { f.dispose(); }
  });
}
test("resident diagnostic rejects duplicate disabled notices", async () => {
  const f = fixture(undefined, undefined, [passiveNotice(), passiveNotice()]);
  try { await assert.rejects(f.protocol.inspect()); assert.equal(f.messages.filter(m => m.method === "config/read").length, 0); }
  finally { f.dispose(); }
});
test("resident diagnostic also supports no passive notice", async () => {
  const f = fixture(undefined, undefined, null);
  try { await f.protocol.inspect(); await f.finish(); }
  finally { f.dispose(); }
});

for (const [name, mutate] of [
  ["missing timestamp", (v: Record<string, unknown>) => { delete v.emittedAtMs; }],
  ["string timestamp", (v: Record<string, unknown>) => { v.emittedAtMs = "1792186008208"; }],
  ["fractional timestamp", (v: Record<string, unknown>) => { v.emittedAtMs = 0.5; }],
  ["negative timestamp", (v: Record<string, unknown>) => { v.emittedAtMs = -1; }],
  ["zero timestamp", (v: Record<string, unknown>) => { v.emittedAtMs = 0; }],
  ["unsafe integer timestamp", (v: Record<string, unknown>) => { v.emittedAtMs = Number.MAX_SAFE_INTEGER + 1; }],
  ["unknown envelope field", (v: Record<string, unknown>) => { v.extra = "unexpected"; }],
] as const) {
  test("resident diagnostic rejects " + name, async () => {
    const notice = passiveNotice(); mutate(notice);
    const f = fixture(undefined, undefined, notice);
    try { await assert.rejects(f.protocol.inspect()); assert.equal(f.messages.filter(m => m.method === "config/read").length, 0); }
    finally { f.dispose(); }
  });
}
