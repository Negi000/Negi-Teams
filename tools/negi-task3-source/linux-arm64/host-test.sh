#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# The mount vanishes with this private user/mount/network namespace.
exec unshare -Urnm --propagation private bash -ec '
    mount -t tmpfs -o size=1m,mode=700,nosuid,nodev,noexec tmpfs /tmp
    exec python3 -B "$1/host-test.py" "$2/check/target/aarch64-unknown-linux-musl/debug/task3-host"
' bash "$here" "$(realpath "$1")"
