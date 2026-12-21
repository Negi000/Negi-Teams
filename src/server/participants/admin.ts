import "../env.ts";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { Participants, Fault } from "./store.ts";
import { id } from "./protocol.ts";
const [op, project, agent, access, hours, file, ...capabilities] = process.argv.slice(2);
if (
  !process.env.EBI_PARTICIPANTS_DIR ||
  !id.safeParse(project).success ||
  !id.safeParse(agent).success ||
  !(
    (op === "revoke" && !access) ||
    (op === "invite" &&
      (access === "read" || access === "speak") &&
      Number.isInteger(+hours) &&
      +hours > 0 &&
      +hours <= 8760 &&
      file)
  )
) {
  console.error(
    "Set EBI_PARTICIPANTS_DIR. Usage: invite PROJECT AGENT read|speak HOURS NEW_TOKEN_FILE [CAPABILITIES...] or revoke PROJECT AGENT",
  );
  process.exit(1);
}
const store = new Participants(join(process.env.EBI_PARTICIPANTS_DIR, "participants.sqlite"));
try {
  if (op === "revoke") {
    if (!store.revoke(project, agent)) throw new Fault(404, "not_active");
    console.log("revoked");
  } else if (access === "read" || access === "speak") {
    const key = store.invite({
      project,
      agent,
      access,
      capabilities,
      expiresAt: Date.now() + Number(hours) * 3600000,
    });
    try {
      writeFileSync(file, key + "\n", { flag: "wx", mode: 0o600 });
    } catch {
      store.revoke(project, agent);
      throw new Fault(400, "Cannot create token file. Invitation revoked.");
    }
    console.log("invitation created");
  }
} catch (e) {
  console.error(e instanceof Fault ? e.message : "invalid invitation");
  process.exitCode = 1;
} finally {
  store.close();
}
