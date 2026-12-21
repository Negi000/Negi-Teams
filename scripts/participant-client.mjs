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
  // One turn with an activity-only key. Selection is local and must not invoke
  // a model. The participant owns its voice, consent and generation policy.
  async function respondOnce({ agent, channel, thread, expectedMicros = 0, accepts, generate, signal }) {
    if (
      !agent ||
      !channel ||
      !Number.isSafeInteger(thread) ||
      thread <= 0 ||
      !Number.isSafeInteger(expectedMicros) ||
      expectedMicros < 0 ||
      typeof accepts !== "function" ||
      typeof generate !== "function"
    )
      throw Error("Invalid activity settings");
    signal?.throwIfAborted();
    const page = await call("activityFeed", { channel });
    if (page.agent !== agent || page.channel !== channel || !page.epoch || !Array.isArray(page.messages))
      throw Error("Unexpected activity identity");
    const root = page.messages.find((m) => m.seq === thread);
    if (!root || root.actor === agent) return { state: "skipped" };
    Object.freeze(root);
    if ((await accepts(root)) !== true) return { state: "skipped" };
    signal?.throwIfAborted();
    const reservation = await call("reserveActivity", {
      channel,
      thread,
      ...(expectedMicros === 0 ? { freeOnly: true } : { expectedMicros }),
    });
    const { ticket, deadline, runMicros } = reservation;
    if (
      reservation.agent !== agent ||
      reservation.epoch !== page.epoch ||
      runMicros !== expectedMicros ||
      !ticket ||
      !Number.isSafeInteger(deadline)
    )
      throw Error("Unexpected reservation");
    const remaining = Math.min(120000, Math.max(0, deadline - Date.now()));
    const timeout = AbortSignal.timeout(remaining);
    const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
    const finish = (text) => call("finishActivity", { requestId: randomUUID(), ticket, text });
    if (!remaining || stop.aborted) return finish();
    let text;
    try {
      text = await generate(root, { signal: stop, deadline, runMicros });
      if (
        text != null &&
        (typeof text !== "string" ||
          !text.trim() ||
          text.length > 2000 ||
          /[\u0000-\u0008\u000b-\u001f\u007f]/.test(text))
      )
        throw Error("Invalid reply");
    } catch (e) {
      await finish().catch(() => {});
      throw e;
    }
    return finish(stop.aborted || Date.now() >= deadline ? undefined : (text ?? undefined));
  }
  return { call, consumePage, respondOnce };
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
