#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
src=$(realpath "$1/core/src")
out=$(realpath "$2")
mkdir "$out/check"
cd "$out/check"
cp "$src"/negi_task3{,_startup,_admission}.rs .
sha256sum -c <<'DIGESTS'
b8321a6f90a285ab81d88b2f09bbdd0a130538a14fc7d2dd636c2481956c0ad0  negi_task3.rs
13c1d2d526dd22cc6d98613638fa5367a4395d63b643b0bbe425b570a19e5a2d  negi_task3_startup.rs
ab629ba78d1767cb0fddb82dd7d64cd82554f7f4aa405fbd1367ffc82fa31226  negi_task3_admission.rs
DIGESTS
patch --batch --fuzz=0 -p1 < "$here/linux-cwd.patch"
cp "$here"/{Cargo.toml,Cargo.lock,admission.rs} .
mkdir tmp
export TMPDIR="$PWD/tmp"
cargo test --locked --offline -j 2 --target aarch64-unknown-linux-musl --test admission -- --test-threads=1
