import "../env.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { id } from "./protocol.ts";
import { Participants, Fault } from "./store.ts";

const [op, project, arg, file, ...extra] = process.argv.slice(2);
const folder = process.env.EBI_PARTICIPANTS_DIR;
const usage =
  "Set EBI_PARTICIPANTS_DIR. Usage: activity status PROJECT | enable PROJECT JSON | grant PROJECT AGENT NEW_TOKEN_FILE | stop PROJECT [AGENT]";
if (!folder || !id.safeParse(project).success || extra.length) {
  console.error(usage);
  process.exit(1);
}
const store = new Participants(join(folder, "participants.sqlite"));
try {
  if (op === "enable" && arg && file === undefined) store.enableActivity(project, JSON.parse(arg));
  else if (op === "grant" && id.safeParse(arg).success && file)
    store.grantActivity(project, arg, (token) =>
      writeFileSync(file, token + "\n", { flag: "wx", mode: 0o600 }),
    );
  else if (op === "stop" && file === undefined && (arg === undefined || id.safeParse(arg).success))
    store.stopActivity(project, arg);
  else if (op !== "status" || arg !== undefined) throw Error(usage);
  console.log(JSON.stringify(store.activityStatus(project)));
} catch (e) {
  console.error(e instanceof Fault ? e.message : usage + " (check configuration and token file)");
  process.exitCode = 1;
} finally {
  store.close();
}
