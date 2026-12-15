import { fileURLToPath } from "node:url";
import { previewCoreFirstRun, applyCoreFirstRun } from "../dist/server/server/coreFirstRun.js";

const usage = "node scripts/prepare-core.mjs --state-root ABSOLUTE_NEW_DIRECTORY --setup-root ABSOLUTE_NEW_DIRECTORY --profile ABSOLUTE_NEW_JSON [--codex-connection-root EXISTING_DIRECTORY] [--port 8787] [--apply PREVIEW_SHA256]";
try {
  const values = new Map(), allowed = new Set(["--state-root", "--setup-root", "--profile", "--codex-connection-root", "--port", "--apply"]);
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--help") { console.log(usage); process.exit(0); }
  for (let i = 0; i < args.length; i += 2) {
    if (!allowed.has(args[i]) || values.has(args[i]) || !args[i + 1] || args[i + 1].startsWith("--")) throw Error("Invalid or repeated preparation option. " + usage);
    values.set(args[i], args[i + 1]);
  }
  if (!["--state-root", "--setup-root", "--profile"].every(key => values.has(key))) throw Error(usage);
  const conflicts = ["EBI_AUTH_TOKEN", "EBI_CONFIG_PATH", "EBI_DEFAULT_CWD", "EBI_HOST", "EBI_PORT", "EBI_CONTROL_URL",
    "NEGI_CORE_STATE_ROOT", "NEGI_SETUP_ROOT", "NEGI_STORAGE_MODE", "NEGI_VERSIONED_TASKS", "NEGI_CODEX_CONNECTION_ROOT"]
    .filter(key => process.env[key] !== undefined);
  if (conflicts.length) throw Error("Inherited launch settings must be cleared before preparing a new Core: " + conflicts.join(", "));
  const options = { releaseRoot: fileURLToPath(new URL("../", import.meta.url)), stateRoot: values.get("--state-root"),
    setupRoot: values.get("--setup-root"), profilePath: values.get("--profile"),
    ...(values.has("--codex-connection-root") ? { codexConnectionRoot: values.get("--codex-connection-root") } : {}),
    ...(values.has("--port") ? { port: /^[1-9][0-9]{0,4}$/.test(values.get("--port")) ? Number(values.get("--port")) : NaN } : {}) };
  const result = values.has("--apply") ? await applyCoreFirstRun(options, values.get("--apply")) : await previewCoreFirstRun(options);
  console.log(JSON.stringify(result, null, 2));
} catch (error) { console.error(error instanceof Error ? error.message : "Core preparation failed."); process.exitCode = 1; }
