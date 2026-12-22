// Offline only. Never create a connection, restore a subscription or retry a turn.
import { lstat, open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { verifyOfficialDispatch, verifyOfficialObservation } from "../src/server/orchestration/officialPlanEvidence.ts";

async function bounded(file,limit) {
  if (!(await lstat(file)).isFile()) throw Error("Expected a regular evidence file");
  const handle = await open(file,"r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw Error("Invalid evidence file");
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const {bytesRead} = await handle.read(bytes,offset,bytes.length-offset,null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw Error("Evidence size changed");
    return bytes.subarray(0,offset);
  } finally {await handle.close();}
}

const args = process.argv.slice(2);
const dispatchOnly = args[0] === "--dispatch-only";
if (dispatchOnly) args.shift();
const [input,target,fingerprint,marker,...extra] = args;
if (!input || !target || !fingerprint || extra.length || (dispatchOnly && marker !== undefined))
  throw Error("npm run plan:verify -- <input.json> <observation.json> <original-fingerprint> [dispatch.json] or --dispatch-only <input.json> <directory> <original-fingerprint>");
const saved = {...JSON.parse(await readFile(input,"utf8")),cwd:""};
if (dispatchOnly) {
  const key = await bounded(join(target,"dispatch-public-key.txt"),128);
  console.log(verifyOfficialDispatch(saved,await bounded(join(target,"dispatch.json"),16_384),fingerprint,key.toString("utf8")));
} else {
  console.log(verifyOfficialObservation(saved,await bounded(target,512_000),fingerprint,
    marker === undefined ? undefined : await bounded(marker,16_384)));
}
