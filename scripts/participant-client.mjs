// Minimal v1 client. Keeps the operator credential out of the participant process.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
export function connect({ port = 8790, token, project }) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-zA-Z0-9_-]{43}$/.test(token))
    throw Error("Invalid participant settings");
  async function call(op, fields = {}) {
    const response = await fetch("http://127.0.0.1:" + port + "/participants/v1", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ ...fields, op, version: 1, project }),
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(Error(result.error), { status: response.status });
    if (result.version !== 1 || result.project !== project || result.op !== op)
      throw Error("Unexpected response");
    return result;
  }
  // apply must durably upsert by eventId before returning. Use one reader per grant.
  async function consumePage(apply) {
    const page = await call("pull");
    let next = page.cursor;
    for (const e of page.events) {
      if (e.kind !== "opinion" || e.project !== project || e.version !== 1 || e.seq !== ++next)
        throw Error("Unexpected event");
      await apply(e, page.epoch);
    }
    if (next !== page.through) throw Error("Sequence gap");
    if (page.events.length) await call("ack", { through: next, requestId: randomUUID() });
    return page.more;
  }
  return { call, consumePage };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, project, op, json = "{}"] = process.argv.slice(2);
  const client = connect({
    token: readFileSync(file, "utf8").trim(),
    project,
    port: Number(process.env.EBI_PARTICIPANTS_PORT ?? 8790),
  });
  console.log(JSON.stringify(await client.call(op, JSON.parse(json))));
}
