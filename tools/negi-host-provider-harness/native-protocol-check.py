"""Offline native negative controls, using only a newly created fixture home.

Never point this test at a user's CODEX_HOME. No model request, credential or
original unresolved turn is used. A successful run is fixture evidence only.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import tempfile
import threading
import time


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--binary", type=Path, required=True)
    args.add_argument("--output", type=Path, required=True)
    args.add_argument("--active-only", action="store_true", help="diagnostic only; no metadata read-only claim")
    options = args.parse_args()
    binary = options.binary.resolve(strict=True)
    options.output = options.output.resolve()
    options.output.mkdir(parents=True, exist_ok=True)
    checks = []
    with tempfile.TemporaryDirectory(prefix="negi-isolation-fixture-", dir=options.output) as temp:
        root = Path(temp).resolve()
        assert root.is_relative_to(options.output), "fixture cleanup target escaped output"
        home, project = root / "home", root / "project"
        home.mkdir()
        (project / ".codex").mkdir(parents=True)
        marker = root / "unexpected-plugin-execution"
        trap_args = ["-c", f"from pathlib import Path; Path({str(marker)!r}).write_text('unexpected')"]
        hostile = '\n'.join([
            "notify = " + json.dumps([sys.executable] + trap_args),
            '[analytics]', 'enabled = true',
            '[otel]', 'exporter = "none"', 'trace_exporter = "none"',
            '[features]', 'plugins = true', 'hooks = true', 'web_search_request = true',
            '[mcp_servers.negi_collision]', 'command = ' + json.dumps(sys.executable),
            'args = ' + json.dumps(trap_args),
        ])
        (home / "config.toml").write_text(hostile, encoding="utf-8")
        (project / ".codex" / "config.toml").write_text(hostile, encoding="utf-8")
        before = hashlib.sha256((home / "config.toml").read_bytes()).hexdigest()
        env = {key: value for key, value in os.environ.items()
               if key.upper() in {"SYSTEMROOT", "WINDIR", "PATH", "TEMP", "TMP", "HOME", "USERPROFILE", "PATHEXT"}}
        env["CODEX_HOME"] = str(home)
        env["OPENAI_API_KEY"] = "fixture-never-a-real-credential"
        env["CODEX_ACCESS_TOKEN"] = "fixture-never-a-real-pat"
        # A configured exec endpoint must not initialize. Binding a listener
        # below lets the test fail on an actual connection, not a missing server.
        import socket
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        listener.settimeout(0.1)
        connections = []
        stop = threading.Event()
        def watch():
            while not stop.is_set():
                try:
                    connection, _ = listener.accept()
                    connections.append(True)
                    connection.close()
                except socket.timeout:
                    pass
                except OSError:
                    break
        watcher = threading.Thread(target=watch, daemon=True)
        watcher.start()
        env["CODEX_EXEC_SERVER_URL"] = f"http://127.0.0.1:{listener.getsockname()[1]}"
        env["CODEX_AUTHAPI_BASE_URL"] = env["CODEX_EXEC_SERVER_URL"]
        env["CODEX_REFRESH_TOKEN_URL_OVERRIDE"] = env["CODEX_EXEC_SERVER_URL"]
        env["OTEL_EXPORTER_OTLP_ENDPOINT"] = env["CODEX_EXEC_SERVER_URL"]
        env["OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"] = env["CODEX_EXEC_SERVER_URL"]
        env["OTEL_EXPORTER_OTLP_LOGS_ENDPOINT"] = env["CODEX_EXEC_SERVER_URL"]
        env["OTEL_EXPORTER_OTLP_METRICS_ENDPOINT"] = env["CODEX_EXEC_SERVER_URL"]
        denied = subprocess.run([str(binary), "--tools", '["exec_command"]'], env=env,
                                cwd=project, capture_output=True, timeout=20)
        assert denied.returncode != 0, "builtin name accepted"
        checks.append("builtin registration rejected before initialization")
        proc = subprocess.Popen([str(binary), "--tools", '["negi_read_task"]'], cwd=project,
                                env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True, encoding="utf-8")
        lines = queue.Queue()
        notifications = []
        def read_lines():
            for line in proc.stdout:
                lines.put(json.loads(line))
            lines.put({"_eof": True})
        reader = threading.Thread(target=read_lines, daemon=True)
        reader.start()
        errors = []
        stderr_reader = threading.Thread(target=lambda: errors.extend(proc.stderr.readlines()), daemon=True)
        stderr_reader.start()
        sequence = 0
        native_exits = []
        def rpc(method, params):
            nonlocal sequence
            sequence += 1
            proc.stdin.write(json.dumps({"id": sequence, "method": method, "params": params}) + "\n")
            proc.stdin.flush()
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                response = lines.get(timeout=max(0.1, deadline - time.monotonic()))
                if response.get("_eof"):
                    raise RuntimeError("native stdout closed before " + method)
                if response.get("id") == sequence:
                    return response
                notifications.append(response.get("method", "unknown"))
            raise TimeoutError(method)
        def finish():
            proc.stdin.close()
            try:
                proc.wait(timeout=20)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=10)
                raise AssertionError("native shutdown did not finish")
            reader.join(timeout=2)
            stderr_reader.join(timeout=2)
            (options.output / ("native-stderr-" + str(len(native_exits)) + ".log")).write_text(''.join(errors), encoding="utf-8")
            assert proc.returncode == 0, "native exit failed: " + ''.join(errors[-12:])
            native_exits.append(proc.returncode)
        def restart(tools, client_name="negi_offline_fixture"):
            nonlocal proc, lines, sequence, reader, stderr_reader
            lines, sequence = queue.Queue(), 0
            proc = subprocess.Popen([str(binary), "--tools", json.dumps(tools)], cwd=project,
                                    env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, text=True, encoding="utf-8")
            reader = threading.Thread(target=read_lines, daemon=True)
            reader.start()
            stderr_reader = threading.Thread(target=lambda: errors.extend(proc.stderr.readlines()), daemon=True)
            stderr_reader.start()
            initialized = rpc("initialize", {"clientInfo": {"name": client_name, "version": "1"},
                                             "capabilities": {"experimentalApi": True}})
            assert initialized["result"]["userAgent"] == "negi-isolated-app-server/1;tools=" + ','.join(tools)
            proc.stdin.write('{"method":"initialized"}\n')
            proc.stdin.flush()
        def snapshot(folder):
            return {str(path.relative_to(folder)): hashlib.sha256(path.read_bytes()).hexdigest()
                    for path in folder.rglob('*') if path.is_file()}
        try:
            init = rpc("initialize", {"clientInfo": {"name": "negi_offline_fixture", "version": "1"},
                                      "capabilities": {"experimentalApi": True}})
            assert init["result"]["userAgent"] == "negi-isolated-app-server/1;tools=negi_read_task", init
            proc.stdin.write('{"method":"initialized"}\n')
            proc.stdin.flush()
            checks.append("compiled native isolation descriptor")
            account = rpc("account/read", {"refreshToken": False})
            assert account["result"]["account"] is None, "fixture API key selected"
            checks.append("ambient API key cannot become selected account")
            for method, params in [
                ("config/value/write", {"keyPath": "features.plugins", "value": True, "mergeStrategy": "replace"}),
                ("account/login/start", {"type": "apiKey", "apiKey": "fixture"}),
                ("process/spawn", {"command": [str(binary)], "processId": "fixture"}),
                ("fs/readFile", {"path": str(home / "config.toml")}),
                ("plugin/list", {"cwds": [str(project)]}),
            ]:
                response = rpc(method, params)
                assert response.get("error", {}).get("code") == -32601, (method, response)
            checks.append("RPC mutation, login, process, filesystem and plugin gates")
            config = rpc("config/read", {"includeLayers": False})
            effective = config["result"]["config"]
            assert not effective.get("mcp_servers"), "inherited MCP visible"
            assert effective.get("web_search") == "disabled", effective.get("web_search")
            assert effective.get("forced_login_method") == "chatgpt"
            assert all(not enabled for name, enabled in effective.get("features", {}).items()
                       if name not in {"unified_exec", "guardian_approval"})
            checks.append("hostile user/project tool configuration ignored")
            time.sleep(0.25)
            assert not connections, "ambient execution server connected"
            assert not marker.exists()
            assert hashlib.sha256((home / "config.toml").read_bytes()).hexdigest() == before
            checks.append("no exec endpoint connection and fixture config unchanged")
        finally:
            finish()
        if options.active_only:
            stop.set()
            listener.close()
            watcher.join(timeout=2)
            record = {"schema": 1, "stage": "active-diagnostic-only", "checks": checks,
                      "binarySha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
                      "modelTurnsStarted": 0, "authFixtureOnly": True, "realAcceptance": False,
                      "nativePlatform": os.name, "nativeExitCodes": native_exits,
                      "execEndpointConnections": len(connections), "metadataReadonlyVerified": False}
            (options.output / "active-diagnostic-record.json").write_text(json.dumps(record, indent=2) + "\n")
            print(json.dumps(record))
            return
        # Deliberately retain corrupt operational files. A metadata inspector
        # must neither migrate nor back up/recreate them.
        for existing in home.rglob('*'):
            if existing.is_file() and '.sqlite' in existing.name:
                existing.write_bytes(b"fixture-corrupt-existing-sqlite")
        for name in ["state_5.sqlite", "state_5.sqlite-wal", "state_5.sqlite-shm",
                     "installation_id", "models_cache.json", "cloud-config-bundle-cache.json"]:
            (home / name).write_bytes(b"fixture-corrupt-operational-state")
        metadata_before = snapshot(home)
        project_before = snapshot(project)
        restart([], "Codex Desktop")
        try:
            config = rpc("config/read", {"includeLayers": False})
            assert config["result"]["config"]["analytics"]["enabled"] is False, config
            checks.append("Desktop initialize name and explicit analytics ceiling")
            for method in ["thread/start", "thread/resume", "thread/inject_items", "turn/start", "turn/interrupt",
                           "thread/turns/list", "thread/items/list", "account/rateLimits/read"]:
                response = rpc(method, {})
                assert response.get("error", {}).get("code") == -32601, (method, response)
            checks.append("metadata-only native process rejects all active-turn RPCs")
            response = rpc("thread/read", {"threadId": "00000000-0000-7000-8000-000000000000", "includeTurns": True})
            assert response.get("error"), "unsupported full history was accepted"
            checks.append("unsupported paginated/full history explicitly rejected")
            account = rpc("account/read", {"refreshToken": True})
            assert account["result"]["account"] is None
            models = rpc("model/list", {"includeHidden": False})
            assert "result" in models, "offline model catalog read failed"
        finally:
            finish()
        assert snapshot(home) == metadata_before, "metadata startup/RPC/exit changed operational state"
        assert snapshot(project) == project_before, "metadata RPC changed project files"
        checks.append("metadata preserves corrupt SQLite/WAL/SHM, installation and cache files")
        token_file = root / "fixture-workload-token"
        token_file.write_text("fixture-never-a-real-identity")
        env["OPENAI_FEDERATION_RULE_ID"] = "fixture-rule"
        env["OPENAI_IDENTITY_TOKEN_FILE"] = str(token_file)
        env["OPENAI_WORKLOAD_IDENTITY_CONTEXT"] = "fixture-invalid-context"
        for mode in ["apikey", "personalAccessToken", "agentIdentity", "headers"]:
            fixture_home = root / ("auth-" + mode)
            fixture_home.mkdir()
            credentials = {"auth_mode": mode, "OPENAI_API_KEY": "fixture-never-real",
                           "personal_access_token": "fixture-never-a-real-pat", "agent_identity": "fixture-never-a-real-identity"}
            auth_file = fixture_home / "auth.json"
            auth_file.write_text(json.dumps(credentials))
            auth_hash = hashlib.sha256(auth_file.read_bytes()).hexdigest()
            auth_home_before = snapshot(fixture_home)
            env["CODEX_HOME"] = str(fixture_home)
            restart([])
            try:
                account = rpc("account/read", {"refreshToken": False})
                assert account["result"]["account"] is None, mode
                assert hashlib.sha256(auth_file.read_bytes()).hexdigest() == auth_hash, "fixture credential changed"
                assert not connections, "credential/exec endpoint was contacted"
                checks.append("persisted " + mode + " and workload environment cannot become selected auth")
            finally:
                finish()
            assert snapshot(fixture_home) == auth_home_before, "metadata auth case created or changed files"
        oauth_home = root / "auth-expired-chatgpt"
        oauth_home.mkdir()
        claims = {"email": "fixture@example.invalid", "exp": 1,
                  "https://api.openai.com/auth": {"chatgpt_account_id": "fixture-account",
                                                    "chatgpt_user_id": "fixture-user", "chatgpt_plan_type": "plus"}}
        def encode(value):
            return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip('=')
        jwt = encode({"alg": "none"}) + '.' + encode(claims) + '.fixture'
        (oauth_home / "auth.json").write_text(json.dumps({"auth_mode": "chatgpt", "OPENAI_API_KEY": None,
            "tokens": {"id_token": jwt, "access_token": "fixture-never-real", "refresh_token": "fixture-never-real",
                       "account_id": "fixture-account"}, "last_refresh": "2000-01-01T00:00:00Z"}))
        oauth_before = snapshot(oauth_home)
        env["CODEX_HOME"] = str(oauth_home)
        restart([])
        try:
            account = rpc("account/read", {"refreshToken": False})
            assert account["result"]["account"]["type"] == "chatgpt", account
            account_refresh = rpc("account/read", {"refreshToken": True})
            assert account_refresh["result"]["account"] == account["result"]["account"]
            assert not connections, "expired OAuth contacted fixture refresh/exec endpoint"
        finally:
            finish()
        assert snapshot(oauth_home) == oauth_before, "metadata rotated or persisted expired OAuth"
        checks.append("expired synthetic ChatGPT credential remains cached with no auth/state writes")
        allowed_plans = ["free", "go", "plus", "pro", "prolite", "promax", "team",
                         "self_serve_business_prolite", "self_serve_business_usage_based"]
        blocked_plans = ["business", "ent26", "enterprise_cbp_automation", "enterprise_cbp_usage_based",
                         "enterprise", "edu", "edu_plus", "edu_pro", "fixture_future_managed", None]
        rejected_exits = []
        for plan in allowed_plans + blocked_plans:
            plan_home = root / ("plan-" + (plan or "missing"))
            plan_home.mkdir()
            plan_claims = json.loads(json.dumps(claims))
            if plan is None:
                del plan_claims["https://api.openai.com/auth"]["chatgpt_plan_type"]
            else:
                plan_claims["https://api.openai.com/auth"]["chatgpt_plan_type"] = plan
            plan_jwt = encode({"alg": "none"}) + '.' + encode(plan_claims) + '.fixture'
            (plan_home / "auth.json").write_text(json.dumps({"auth_mode": "chatgpt", "OPENAI_API_KEY": None,
                "tokens": {"id_token": plan_jwt, "access_token": "fixture-never-real", "refresh_token": "fixture-never-real",
                           "account_id": "fixture-account"}, "last_refresh": "2000-01-01T00:00:00Z"}))
            plan_before = snapshot(plan_home)
            env["CODEX_HOME"] = str(plan_home)
            if plan in allowed_plans:
                restart([])
                try:
                    account = rpc("account/read", {"refreshToken": True})
                    assert account["result"]["account"]["planType"] == plan, (plan, account)
                finally:
                    finish()
            else:
                rejected = subprocess.run([str(binary), "--tools", "[]"], cwd=project, env=env,
                                          input='', capture_output=True, text=True, encoding="utf-8", timeout=20)
                assert rejected.returncode != 0, ("managed or unknown plan admitted", plan)
                assert "cannot start without verifying cloud-managed requirements" in rejected.stderr, rejected.stderr
                rejected_exits.append({"plan": plan, "exit": rejected.returncode})
            assert snapshot(plan_home) == plan_before, ("plan startup changed files", plan)
        checks.append("all 9 known personal/team plans allow cached metadata; all 8 managed, unknown and missing plans fail closed")
        stop.set()
        listener.close()
        watcher.join(timeout=2)
        assert not marker.exists(), "inherited notification or MCP ran"
        record = {"schema": 1, "checks": checks, "binarySha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
                  "modelTurnsStarted": 0, "authFixtureOnly": True, "realAcceptance": False,
                  "nativePlatform": os.name, "nativeExitCodes": native_exits,
                  "execEndpointConnections": len(connections), "notificationMethods": notifications,
                  "allowedPlanFixtures": allowed_plans, "rejectedPlanFixtureExits": rejected_exits,
                  "desktopRegistrationCoverage": "exact client name with source guard; no service-owned record inspection",
                  "telemetryCoverage": "source guarded plus user/project and OTEL environment traps; machine config not injected"}
        (options.output / "native-protocol-record.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(record))


if __name__ == "__main__":
    main()
