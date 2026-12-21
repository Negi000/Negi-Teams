import "../env.ts";
import { join } from "node:path";
import { id } from "./protocol.ts";
import { Participants, Fault } from "./store.ts";

const [op, project, agenda, json, ...extra] = process.argv.slice(2);
const folder = process.env.EBI_PARTICIPANTS_DIR;
if (
  !folder ||
  !id.safeParse(project).success ||
  !id.safeParse(agenda).success ||
  extra.length ||
  (op !== "open" && op !== "show" && op !== "close") ||
  (op === "show") !== (json === undefined)
) {
  console.error("Set EBI_PARTICIPANTS_DIR. Usage: meetings open|show|close PROJECT AGENDA_ID [JSON]");
  process.exit(1);
}
const store = new Participants(join(folder, "participants.sqlite"));
try {
  console.log(JSON.stringify(store.manageMeeting(project, agenda, op, json && JSON.parse(json))));
} catch (e) {
  console.error(e instanceof Fault ? e.message : "Invalid meeting settings");
  process.exitCode = 1;
} finally {
  store.close();
}
