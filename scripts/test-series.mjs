// Explicit local checkouts only. No fetch or install. Test runners execute trusted code.
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const teams = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const navi = process.argv[2] && realpathSync(process.argv[2]);
if (!navi || !existsSync(join(navi, "scripts/participant-e2e.ts"))) {
  throw Error("Pass the trusted Negi-Navi checkout: npm run test:series -- ../Negi-Navi");
}
const npm = process.env.npm_execpath;
if (!npm || Number(process.versions.node.split(".")[0]) < 24) throw Error("Use npm and Node.js 24.14+");
const run = (cwd, ...args) => execFileSync(process.execPath, args, { cwd, stdio: "inherit" });
run(teams, npm, "run", "test:participants");
run(navi, "scripts/participant-e2e.ts", teams, "--space");
if (existsSync(join(navi, "scripts/team-roundtable.ts"))) run(navi, "scripts/team-roundtable.ts", teams);
if (existsSync(join(navi, "scripts/quote-review.ts"))) run(navi, "scripts/quote-review.ts", teams);
run(navi, "scripts/teams-roundtrip.ts", teams);
run(navi, "scripts/teams-roundtrip.ts", teams, "--lose-response");
console.log("Teams T1 + Navi participation and both legacy delivery checks passed.");
