"""System-layer telemetry fixture, against a separate test entry binary.

No protected configuration or real credentials are used. The entry changes only
LoaderOverrides.system_config_path; production binary identity is not claimed.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import queue
import socket
import subprocess
import tempfile
import threading
import time


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    binary, output = args.binary.resolve(strict=True), args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    records = []
    with tempfile.TemporaryDirectory(prefix="negi-telemetry-fixture-", dir=output) as temporary:
        root = Path(temporary).resolve()
        assert root.is_relative_to(output)
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        listener.settimeout(0.1)
        endpoint = f"http://127.0.0.1:{listener.getsockname()[1]}"
        connections, stop = [], threading.Event()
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
        try:
            for mode in ["default", "http", "grpc"]:
                folder = root / mode
                home, project = folder / "home", folder / "project"
                home.mkdir(parents=True)
                project.mkdir()
                config = folder / "fixture-system.toml"
                text = ''
                if mode != "default":
                    exporter = "otlp-http" if mode == "http" else "otlp-grpc"
                    protocol = ', protocol = "binary"' if mode == "http" else ''
                    target = '{ ' + exporter + ' = { endpoint = "' + endpoint + '"' + protocol + ' } }'
                    text = '[analytics]\nenabled = true\n[otel]\n' + '\n'.join(
                        key + ' = ' + target for key in ["exporter", "trace_exporter", "metrics_exporter"]) + '\n'
                config.write_text(text, encoding="utf-8")
                def encode(value):
                    return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip('=')
                claims = {"email": "fixture@example.invalid", "exp": 1,
                          "https://api.openai.com/auth": {"chatgpt_account_id": "fixture", "chatgpt_plan_type": "plus"}}
                jwt = encode({"alg": "none"}) + '.' + encode(claims) + '.fixture'
                (home / "auth.json").write_text(json.dumps({"auth_mode": "chatgpt", "OPENAI_API_KEY": None,
                    "tokens": {"id_token": jwt, "access_token": "fixture-never-real", "refresh_token": "fixture-never-real", "account_id": "fixture"},
                    "last_refresh": "2000-01-01T00:00:00Z"}))
                for name in ["state_5.sqlite", "state_5.sqlite-wal", "state_5.sqlite-shm", "installation_id"]:
                    (home / name).write_bytes(b"fixture-corrupt-must-not-migrate")
                def snapshot():
                    return {str(path.relative_to(folder)): hashlib.sha256(path.read_bytes()).hexdigest()
                            for path in folder.rglob('*') if path.is_file()}
                before = snapshot()
                env = {key: value for key, value in os.environ.items()
                       if key.upper() in {"SYSTEMROOT", "WINDIR", "PATH", "TEMP", "TMP", "PATHEXT"}}
                env.update(CODEX_HOME=str(home), HOME=str(home), USERPROFILE=str(home), OTEL_EXPORTER_OTLP_ENDPOINT=endpoint)
                proc = subprocess.Popen([str(binary), "--tools", "[]", "--fixture-system-config", str(config)],
                                        cwd=project, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                        text=True, encoding="utf-8")
                responses, errors = queue.Queue(), []
                def read():
                    for line in proc.stdout:
                        responses.put(json.loads(line))
                    responses.put({"_eof": True})
                reader = threading.Thread(target=read, daemon=True)
                error_reader = threading.Thread(target=lambda: errors.extend(proc.stderr.readlines()), daemon=True)
                reader.start(); error_reader.start()
                sequence = 0
                def rpc(method, params):
                    nonlocal sequence
                    sequence += 1
                    proc.stdin.write(json.dumps({"id": sequence, "method": method, "params": params}) + "\n")
                    proc.stdin.flush()
                    deadline = time.monotonic() + 30
                    while time.monotonic() < deadline:
                        response = responses.get(timeout=max(0.1, deadline - time.monotonic()))
                        assert not response.get("_eof"), ''.join(errors)
                        if response.get("id") == sequence:
                            return response
                    raise TimeoutError(method)
                try:
                    initialized = rpc("initialize", {"clientInfo": {"name": "Codex Desktop", "version": "fixture"}})
                    assert initialized["result"]["userAgent"] == "negi-isolated-app-server/1;tools="
                    proc.stdin.write('{"method":"initialized"}\n'); proc.stdin.flush()
                    for _ in range(2):
                        result = rpc("config/read", {"includeLayers": True})
                        assert result["result"]["config"]["analytics"]["enabled"] is False, result
                        if mode != "default":
                            assert endpoint in json.dumps(result["result"]), "injected system layer was not actually loaded"
                    assert rpc("config/value/write", {"keyPath": "analytics.enabled", "value": True, "mergeStrategy": "replace"})["error"]["code"] == -32601
                    assert rpc("account/read", {"refreshToken": True})["result"]["account"]["type"] == "chatgpt"
                    time.sleep(0.5)
                finally:
                    proc.stdin.close()
                    try:
                        proc.wait(timeout=20)
                    except subprocess.TimeoutExpired:
                        proc.kill(); proc.wait(timeout=10)
                        raise AssertionError("fixture failed natural shutdown")
                    reader.join(timeout=2); error_reader.join(timeout=2)
                    (output / (mode + "-stderr.log")).write_text(''.join(errors), encoding="utf-8")
                assert proc.returncode == 0, ''.join(errors)
                assert snapshot() == before, "system-layer metadata fixture changed operational files"
                assert not connections, "OTLP endpoint connected"
                records.append({"mode": mode, "exit": proc.returncode, "filesUnchanged": True, "endpointConnections": 0})
        finally:
            stop.set(); listener.close(); watcher.join(timeout=2)
        result = {"schema": 1, "status": "separate-entry-system-layer-fixture", "binarySha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
                  "records": records, "modelTurnsStarted": 0, "realAccountUsed": False, "realAcceptance": False,
                  "productionBinaryVerifiedByThisTest": False, "analyticsQueueProof": "source disabled-constructor review; canonical external analytics endpoint not trapped"}
        (output / "telemetry-layer-record.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(result))


if __name__ == "__main__":
    main()
