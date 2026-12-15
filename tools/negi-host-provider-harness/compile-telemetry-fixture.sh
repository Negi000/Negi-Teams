#!/bin/sh
set -eu
export PATH=/cache/cargo/bin:$PATH
cd /cache/source-check
sha256sum --check /out/changed-source.sha256 > /out/telemetry-fixture-source-check.log
cp /out/metadata-layer-fixture.rs codex-rs/app-server/src/bin/negi_metadata_layer_fixture.rs
cd codex-rs
cargo xwin build --locked --profile dev-small -p codex-app-server --bin negi_metadata_layer_fixture --target x86_64-pc-windows-msvc > /out/telemetry-fixture-build.log 2>&1
cp /cache/target/x86_64-pc-windows-msvc/dev-small/negi_metadata_layer_fixture.exe /out/negi-metadata-layer-fixture.exe
tail -8 /out/telemetry-fixture-build.log
