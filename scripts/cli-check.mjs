import { probeOfficialCli, selectCodexConnection } from "../src/server/backends/officialCli.ts";
import { ALL_BACKEND_IDS } from "../src/server/backends/types.ts";
const [provider, baseline, candidate, ...extra] = process.argv.slice(2);
if (!ALL_BACKEND_IDS.includes(provider) || !baseline || extra.length || (candidate && provider !== "codex")) {
  console.error("npm run cli:check -- <codex|claude|gemini> <absolute-path> [codex-candidate]");
  process.exitCode = 2;
} else if (candidate) {
  try {
    const { version, decision } = await selectCodexConnection(baseline, candidate);
    console.log(JSON.stringify({ provider, version, decision, level: "initialize" }));
    if (decision !== "upgrade") process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  const probe = await probeOfficialCli(provider, baseline);
  console.log(JSON.stringify({ provider, ...probe }));
  if (!probe.ok) process.exitCode = 1;
}
