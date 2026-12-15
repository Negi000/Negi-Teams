// 制御MCP 設定 JSON を「絶対パス入り」で生成するスクリプト（master / engineer の両ロール）。
//
// master の cwd は ebi-team 配下ではない（ebi-team.config.json の fixedEbi[].cwd で指定する
// 任意のプロジェクトディレクトリ）。そのため --mcp-config の command/args/cwd は絶対パスである必要がある。
// MCPの実行ファイルは配布物を基準にし、生成した設定はCoreの状態ディレクトリへ書く。
//
// 生成物（同一の control-server.ts を起動するが、EBI_MCP_ROLE でツールセットを出し分ける）:
//   - master-control(.dev).mcp.json   … EBI_MCP_ROLE=master（既定）。配下統括ツール一式。
//   - engineer-control(.dev).mcp.json … EBI_MCP_ROLE=engineer。reply_to_master + 参照系のみ。
//
// engineer config のポイント:
//   - EBI_ID は config に焼かない。engineer の pty 起動時に env で注入し、子の stdio MCP が
//     継承する（→ reply_to_master の from に自分の id が入る）。同一 config を全 engineer で共有可。
//   - engineer は --strict-mcp-config を付けずに --mcp-config で「追加」ロードする想定
//     （index.ts 側の配線）。作業に必要な既存環境を保ちつつ ebi-control を足す。
//
// 使い方:
//   node scripts/gen-master-mcp.mjs           # 本番（dist/server/mcp/control-server.js を node 起動）
//   node scripts/gen-master-mcp.mjs --dev      # 開発（src/mcp/control-server.ts を tsx 起動）
//   EBI_CONTROL_URL=http://127.0.0.1:9999 node scripts/gen-master-mcp.mjs

import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * 制御MCP の中立表現（ControlMcpSpec）→ claude 方言（--mcp-config JSON）の射影は
 * src/server/backends/mcpSpec.ts が唯一の SoT。ここでは同じ純関数を読み込んで使う
 * （claude 用 JSON と codex/gemini 方言の二重管理を作らないため）。
 *
 * .ts の読み込み: Node 22.18+/23+ は型注釈を素で剥がせる。剥がせない古い Node では
 * devDependency の tsx を ESM ローダとして登録してから読み直す。
 */
const root = resolve(__dirname, "..");
export async function generateMasterMcp({ dev = false, outDir = join(root, ".ebi-team"),
  controlUrl = process.env.EBI_CONTROL_URL ?? "http://127.0.0.1:8787", configPath, createOutputDirectory = true } = {}) {
  const builtSpec = join(root, "dist/server/server/backends/mcpSpec.js");
  const mcpSpec = !dev && existsSync(builtSpec) ? builtSpec : join(root, "src/server/backends/mcpSpec.ts");
  const mcpSpecUrl = pathToFileURL(mcpSpec).href;
  let toClaudeMcpConfig;
  try {
    ({ toClaudeMcpConfig } = await import(mcpSpecUrl));
  } catch (err) {
    try {
      const { register } = await import("tsx/esm/api");
      register();
      ({ toClaudeMcpConfig } = await import(mcpSpecUrl));
    } catch {
      throw err;
    }
  }
  const server = dev
    ? { command: "npx", args: ["tsx", join(root, "src/mcp/control-server.ts")] }
    : { command: "node", args: [join(root, "dist/server/mcp/control-server.js")] };

  if (createOutputDirectory) mkdirSync(outDir, { recursive: true });

  /** role 別の mcp config を組み立てて書き出し、パスを返す。 */
  function genConfig(role, fileName) {
    // 中立表現（ControlMcpSpec）。ここから claude 方言へ射影する。
    // EBI_ID は焼かない（engineer は pty env から継承）。role と接続先のみ固定する。
    const spec = {
      name: "ebi-control",
      command: server.command,
      args: server.args,
      cwd: root,
      env: { EBI_CONTROL_URL: controlUrl, EBI_MCP_ROLE: role, ...(configPath ? { EBI_CONFIG_PATH: configPath } : {}) },
    };
    const config = toClaudeMcpConfig(spec);
    const outPath = join(outDir, fileName);
    const pending = join(outDir, ".mcp-" + randomUUID() + ".tmp");
    writeFileSync(pending, JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    try { renameSync(pending, outPath); }
    catch (error) { unlinkSync(pending); throw error; }
    return outPath;
  }

  const masterPath = genConfig("master", dev ? "master-control.dev.mcp.json" : "master-control.mcp.json");
  const engineerPath = genConfig("engineer", dev ? "engineer-control.dev.mcp.json" : "engineer-control.mcp.json");
  return { masterPath, engineerPath };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const dev = process.argv.includes("--dev"), paths = join(root, "dist/server/server/coreStatePaths.js");
  let outDir;
  if (!dev && existsSync(paths)) {
    const { coreStateDirectory, preparePackagedCoreState } = await import(pathToFileURL(paths).href);
    preparePackagedCoreState(root);
    outDir = coreStateDirectory(root);
  }
  const { masterPath, engineerPath } = await generateMasterMcp({ dev, outDir });
  console.log(`生成(master):   ${masterPath}`);
  console.log(`生成(engineer): ${engineerPath}`);
  console.log(`ebi-team.config.json への手書きは不要です:`);
  console.log(`  master / 各役割エビとも、spawn 時にサーバが役割別 --mcp-config を自動付与します`);
  console.log(`  （master は --strict-mcp-config 付きで上記 master 用パスを、dev/本番のファイル名差は`);
  console.log(`   サーバが __dirname から判定して吸収します。EBI_ID は env 継承）。`);
  console.log(`  master args に --mcp-config を手書きすると自動付与は行われません（明示指定が優先）。`);
  console.log(`  過去に手書きしていた場合は削除してください（dev/本番でファイル名が食い違い、claude が`);
  console.log(`  起動即死 → 約15秒で crashloop 停止する事故が実際に起きています）。`);
  console.log(`受信方式は master 定義の "notifySubscribe" で選びます（PTY 注入に固定するなら false）。`);
  console.log(``);
  console.log(`※ master args には --dangerously-load-development-channels を付けないでください。付けると`);
  console.log(`  harness が master セッションを『開発チャンネルをロードする＝バックグラウンドジョブ/サブ`);
  console.log(`  エージェント』扱いにし、master 宛メッセージが黙って全損する既知トラップがあります。ebi-control`);
  console.log(`  の channel 登録が要るのは reply_to_master を『送信する側』の役割エビだけで、それは index.ts が`);
  console.log(`  notify モード時に自動付与します（起動ゲートは agent.ts の自動応答が越える。README / registry.ts 参照）。`);
}
