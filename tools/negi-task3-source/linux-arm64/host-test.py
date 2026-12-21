"""Exercise the patched /3 entrypoint with ephemeral keys in a private tmpfs."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(obj):
    return json.dumps(obj, separators=(",", ":")).encode()


def main(binary):
    os.umask(0o077)
    base = Path("/tmp") / str(uuid.uuid4())
    checkout, runtime, inbox = base / "作業", base / "runtime", base / "inbox"
    for path in (checkout, runtime, inbox):
        path.mkdir(parents=True)
    key = Ed25519PrivateKey.generate()
    public = key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw).hex()
    now = time.time_ns() // 1_000_000
    h = digest(b"fixture")
    shared = dict(claimId=str(uuid.uuid5(uuid.NAMESPACE_URL, "fixture")),
                  configSha256=digest(b"config"), requestSha256=digest(b"request"),
                  accountRef="account-" + h, expiresAtUnixMs=now + 120_000)
    policy = encode(dict(
        shared, schema="negi-task3-native-policy/1", runId="run", projectId="project",
        stepId="step", roleId="dev", assignmentHash=h, roleDefinitionHash=h,
        bindingHash=h, profileHash=h, policyHash=h, providerId="openai",
        adapterId="codex-app-server", adapterVersion="negi-codex-task3.1", model="fixture",
        parameters={}, cwd=str(checkout), filesystem="read-only", network="denied",
        tools=[], instructionsSha256=h, promptSha256=h))
    schema = "negi-task3-signed-startup/1"
    payload = encode(dict(shared, schema=schema, launchId=str(uuid.uuid4()),
                          policySha256=digest(policy), contractSha256=h, contextSha256=h,
                          sourceRef="source-" + h, authorityRef="authority-" + h,
                          notBeforeUnixMs=now))
    signature = key.sign(schema.encode() + b"\n" + payload)
    grant = encode(dict(payload=payload.decode(), signature=signature.hex()))
    policy_path, grant_path = inbox / "policy", inbox / "grant"
    policy_path.write_bytes(policy)
    grant_path.write_bytes(grant)
    options = dict(runtime_home=runtime, checkout=checkout, policy_path=policy_path,
                   policy_sha256=digest(policy), launch_grant_path=grant_path,
                   launch_grant_sha256=digest(grant), issuer_public_key=public)
    invalid = "Task3 startup policy contract invalid"

    def rejected(name, expected=invalid, *, extra_env=None, restrict=True, **changes):
        args = [str(binary)]
        for k, v in (options | changes).items():
            args.extend(["--" + k.replace("_", "-"), str(v)])
        if restrict:
            args = ["/usr/bin/setpriv", "--no-new-privs", *args]
        env = dict(HOME=str(runtime), TMPDIR=str(runtime), PATH="/usr/bin:/bin")
        result = subprocess.run(args, env=env | (extra_env or {}), cwd=base,
                                stdin=subprocess.DEVNULL, capture_output=True, timeout=10)
        if result.returncode != 1 or expected not in result.stderr.decode() or result.stdout:
            raise RuntimeError(f"{name}: {result.returncode} {result.stderr!r}")
        print("ok", name)

    rejected("no sandbox proof", "Task3 Linux sandbox proof unavailable")
    if "NoNewPrivs:\t0" in Path("/proc/self/status").read_text():
        rejected("no privilege restriction", "Task3 Linux requires no_new_privs", restrict=False)
    rejected("credential environment", extra_env={"CODEX_HOME": str(base / "forbidden")})
    rejected("digest mismatch", policy_sha256=h)
    rejected("wrong issuer", "Task3 signed startup contract invalid", issuer_public_key=h)
    other = base / "other"
    other.mkdir()
    rejected("signed checkout mismatch", checkout=other)
    rejected("overlapping roots", checkout=runtime)
    alias = base / "alias"
    alias.symlink_to(inbox)
    rejected("ancestor symlink", "os error 20", policy_path=alias / "policy",
             launch_grant_path=alias / "grant")
    (inbox / "alias").symlink_to(policy_path)
    rejected("leaf symlink", "os error 40", policy_path=inbox / "alias")
    os.link(policy_path, inbox / "duplicate")
    rejected("hard link")
    # Subsequent cases use a fresh policy, with the same signed bytes.
    clean = inbox / "clean"
    clean.write_bytes(policy)
    options["policy_path"] = clean
    rejected("clean control", "Task3 Linux sandbox proof unavailable")
    other.chmod(0o755)
    rejected("public runtime", runtime_home=other,
             extra_env={"HOME": str(other), "TMPDIR": str(other)})
    if list(runtime.iterdir()):
        raise RuntimeError("unexpected runtime writes before admission")
    (runtime / "stale").touch()
    rejected("nonempty runtime")


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve(strict=True))
