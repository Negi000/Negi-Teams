// Offline only. Never create a connection, restore a subscription or retry a turn.
import { open, readFile } from "node:fs/promises";
import { verifyOfficialObservation } from "../src/server/orchestration/officialPlanEvidence.ts";
const [input,observation,fingerprint,marker,...extra] = process.argv.slice(2);
if (!input || !observation || !fingerprint || extra.length)
  throw Error("npm run plan:verify -- <input.json> <observation.json> <original-fingerprint> [dispatch.json]");
const handle = await open(observation,"r");
try {
  const info = await handle.stat();
  if (!info.isFile() || info.size > 512_000) throw Error("Invalid observation");
  const bytes = await handle.readFile();
  const saved = JSON.parse(await readFile(input,"utf8"));
  console.log(verifyOfficialObservation({...saved,cwd:""},bytes,fingerprint,marker ? await readFile(marker) : undefined));
} finally {await handle.close();}
