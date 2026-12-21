# Task3のLinux ARM64起動前試験

固定したTask3 nativeソースからポリシー、起動署名、実行許可の3モジュールだけをビルドする。
作業先の字句検査だけを対象OSで切り替える。実行許可の署名検証と状態遷移には元の実装を使用する。
試験ごとに鍵を生成し、アカウント、作業先の所有証明、共有枠の証明は合成値を使う。
資格情報、モデル、通常Coreを必要としない。配布用ホストとしては利用できない。

## 再現手順

Linux上でRust 1.95.0、aarch64-unknown-linux-musl標準ライブラリ、GNU patch、
Cargo.lockの依存キャッシュを用意する。x64から実行する場合はQEMUのbinfmt登録またはCargoのrunnerを使用する。
本プロジェクトのWindows機では保存ポリシーの事前確認後、Storage Guardの管理下で実行する。

```sh
# CODEX_RS は9018ファイル版の codex-rs ディレクトリ。OUT は管理された空の書込先。
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_RUSTFLAGS="--sysroot=$ARM_SYSROOT -C linker=$RUST_LLD"
bash tools/negi-task3-source/linux-arm64/check.sh "$CODEX_RS" "$OUT"
```

ARM_SYSROOT は lib/rustlib/aarch64-unknown-linux-musl を含むルート。
使用した rust-std-1.95.0-aarch64-unknown-linux-musl.tar.xz のSHA-256は
`f6710416ed9a7d5cf2a15efa761eb79a1deeb43f9961bbe05cc97bec4ef9064a`。
RUST_LLD はビルド機側のRustに付属する rust-lld の絶対パス。
元ソースのハッシュが異なる場合は停止する。変更を確認するまで固定値を更新しない。

物理パス、リンク、マウント、OSによる隔離、プロセスの所有、永続的な二重実行防止と作業枠返却はこの試験の対象外。
[ロードマップ](../../../docs/ops/task3-portable-execution-p0.ja.md)で実行段階の確認と区別する。
