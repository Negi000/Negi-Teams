# Task3のLinux ARM64起動前試験

固定したTask3 nativeソースの専用エントリーポイントとポリシー、起動署名、実行許可の3モジュールをビルドする。
Linuxでは host.patch と linux.rs で起動処理を分離する。引数の解析、ポリシーと起動署名の照合には元の実装を使用する。
試験ごとに鍵を生成し、アカウント、作業先の所有証明、共有枠の証明は合成値を使う。
資格情報、モデル、通常Coreを必要としない。配布用ホストとしては利用できない。

## 再現手順

Linux上でRust 1.95.0、aarch64-unknown-linux-musl標準ライブラリ、GNU patch、
Cargo.lockの依存キャッシュを用意する。x64から実行する場合はQEMUのbinfmt登録またはCargoのrunnerを使用する。
別プロセス試験にはLinuxのユーザー・マウント・ネットワーク名前空間、util-linux、Python 3.10とcryptographyを使う。
x64上での別プロセス起動にはARM64のbinfmt登録が必要。
本プロジェクトのWindows機では保存ポリシーの事前確認後、Storage Guardの管理下で実行する。

```sh
# CODEX_RS は9018ファイル版の codex-rs ディレクトリ。OUT は管理された空の書込先。
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_RUSTFLAGS="--sysroot=$ARM_SYSROOT -C linker=$RUST_LLD"
bash tools/negi-task3-source/linux-arm64/check.sh "$CODEX_RS" "$OUT"
bash tools/negi-task3-source/linux-arm64/host-test.sh "$OUT"
```

ARM_SYSROOT は lib/rustlib/aarch64-unknown-linux-musl を含むルート。
使用した rust-std-1.95.0-aarch64-unknown-linux-musl.tar.xz のSHA-256は
`f6710416ed9a7d5cf2a15efa761eb79a1deeb43f9961bbe05cc97bec4ef9064a`。
RUST_LLD はビルド機側のRustに付属する rust-lld の絶対パス。
元ソースのハッシュが異なる場合は停止する。変更を確認するまで固定値を更新しない。

## 認証前の停止条件

Linuxの試験用ホストはHOMEとTMPDIRに空の実行先、PATHに /usr/bin:/bin のみを受け付ける。
CODEX_HOMEを含む追加変数を拒否する。作業先、実行先、署名ファイルの親は別々の非公開ディレクトリとする。
各パスをリンク追跡なしで開き、ファイル記述子で保持する。起動署名の確認後、作業先文字列とディレクトリのデバイス・inodeを再照合する。
権限昇格を抑止するno_new_privsが設定されていても、隔離の証明は未実装のため必ず停止する。
このバイナリに認証・プロバイダー・ツールの実行処理はリンクしない。

host-test.sh は試験専用の名前空間で /tmp に1 MiBのtmpfsをマウントする。終了時に名前空間ごと解放される。
試験環境の隔離を配布用ホストの隔離証明には使わない。マウント経由の別名、作業先の所有権と共有枠の照合、
実プロセスの停止、永続的な二重実行防止と作業枠返却は未検証。
[ロードマップ](../../../docs/ops/task3-portable-execution-p0.ja.md)で実行段階の確認と区別する。
