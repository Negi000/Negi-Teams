import "../env.ts";
import { join } from "node:path";
import { id } from "./protocol.ts";
import { Participants, Fault } from "./store.ts";

const [op, project, agenda, ...extra] = process.argv.slice(2);
const folder = process.env.EBI_PARTICIPANTS_DIR;
if (
  !folder ||
  !id.safeParse(project).success ||
  extra.length ||
  !((op === "list" && agenda === undefined) || (op === "start" && id.safeParse(agenda).success))
) {
  console.error("Set EBI_PARTICIPANTS_DIR. Usage: agendas list PROJECT | start PROJECT AGENDA_ID");
  process.exit(1);
}
const store = new Participants(join(folder, "participants.sqlite"));
try {
  console.log(
    JSON.stringify(op === "list" ? store.listAgendas(project) : store.startAgenda(project, agenda)),
  );
} catch (e) {
  console.error(e instanceof Fault ? e.message : "agenda unavailable");
  process.exitCode = 1;
} finally {
  store.close();
}
