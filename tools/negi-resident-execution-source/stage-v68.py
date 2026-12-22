"""Stage source deltas for offline review only. Never build or install a runtime."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent
PATCHES = {
    "provider-v68.patch": [
        "codex-rs/model-provider/src/provider.rs",
        "codex-rs/model-provider/src/provider_tests.rs",
        "codex-rs/model-provider/src/request_setup.rs",
        "codex-rs/model-provider/src/models_endpoint.rs",
        "codex-rs/core/src/client.rs",
    ],
    "http-v68.patch": [
        "codex-rs/http-client/src/client_builder.rs",
        "codex-rs/http-client/src/client_builder_tests.rs",
    ],
    "dispatch-v68.patch": [
        "codex-rs/app-server/src/message_processor.rs",
        "codex-rs/http-client/src/client.rs",
    ],
    "account-v68.patch": [
        "codex-rs/app-server/src/request_processors/account_processor.rs",
        "codex-rs/app-server-protocol/src/protocol/v2/account.rs",
        "codex-rs/http-client/src/lib.rs",
    ],
    "routing-v68.patch": [
        "codex-rs/app-server/src/request_processors/account_processor/workspace_routing.rs",
        "codex-rs/app-server/src/request_processors/account_processor/workspace_routing_tests.rs",
    ],
    "manager-v68.patch": ["codex-rs/login/src/auth/manager.rs"],
    "storage-v68.patch": [
        "codex-rs/login/src/auth/storage.rs",
        "codex-rs/login/src/auth/storage_commit.rs",
    ],
    "catalog-v68.patch": ["codex-rs/app-server/src/model_catalog.rs"],
    "auth-v68.patch": [
        "codex-rs/login/src/server.rs",
        "codex-rs/model-provider/src/auth.rs",
        "codex-rs/model-provider/src/auth_tests.rs",
    ],
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None


def merge(paths):
    if not paths["base"].exists() and not paths["upstream"].exists():
        return paths["resident"].read_bytes(), 0
    result = subprocess.run(
        ["git", "merge-file", "-p", "-L", "v67", "-L", "base", "-L", "0.179.0",
         paths["resident"], paths["base"], paths["upstream"]],
        stdout=subprocess.PIPE,
    )
    if not 0 <= result.returncode < 127:
        raise RuntimeError(f"merge failed for {paths['resident'].name}")
    return result.stdout, result.returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sources = ("base", "resident", "upstream")
    for name in (*sources, "output"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    pins = json.loads((HERE / "inputs-v68.json").read_text())
    inputs = {}
    for name, hashes in pins.items():
        paths = {key: getattr(args, key) / name for key in sources}
        for key, path in paths.items():
            if digest(path) != hashes[key]:
                raise ValueError(f"Unexpected {key} source: {name}")
        inputs[name] = paths

    output = args.output.resolve()
    output.mkdir()
    conflicts = {}
    results = {}
    review = output / "review"
    for patch, names in PATCHES.items():
        for name in names:
            candidate = review / name
            candidate.parent.mkdir(parents=True, exist_ok=True)
            candidate.write_bytes(inputs[name]["upstream"].read_bytes())
        subprocess.run(["git", "-c", "core.autocrlf=false", "apply", HERE / patch],
                       cwd=review, check=True)
        for name in names:
            results[name] = digest(review / name)
            if not results[name] or results[name] == pins[name]["upstream"]:
                raise RuntimeError(f"{patch} did not update {name}")
    for name, paths in inputs.items():
        if name in results:
            continue
        data, count = merge(paths)
        if count:
            conflicts[name] = count
        candidate = output / ("conflicts" if count else "review") / name
        candidate.parent.mkdir(parents=True, exist_ok=True)
        candidate.write_bytes(data)
        results[name] = digest(candidate)
    report = {"conflicts": conflicts, "sha256": results}
    (output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(f"{len(results)} inputs, {len(conflicts)} files with {sum(conflicts.values())} conflicts")
    return 2 if conflicts else 0


if __name__ == "__main__":
    raise SystemExit(main())
