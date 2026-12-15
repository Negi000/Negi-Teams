import { request } from "node:https";
import { isIP } from "node:net";
import { checkServerIdentity } from "node:tls";
import { mobileRelayOrigin } from "./mobilePlanningRelay.ts";

type Stage = "gateway" | "owner_login" | "core_planning";

export async function checkMobileTaskGateway(bind: string, port: number, originValue: string, ownerKey: string, ca?: Buffer) {
  const origin = new URL(mobileRelayOrigin(originValue));
  if (origin.protocol !== "https:" || !["127.0.0.1", "::1"].includes(bind) ||
    !Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-zA-Z0-9_-]{32,160}$/.test(ownerKey)) {
    throw Error("Task UI check requires a loopback address, port, HTTPS origin and Owner key");
  }
  const name = origin.hostname.replace(/^\[|\]$/g, "");
  const blocked = (stage: Stage, reason: string, status?: number) =>
    ({ state: "TASK_UI_CHECK_FAILED" as const, stage, reason, ...(status === undefined ? {} : { status }) });

  function send(path: string, headers: Record<string, string> = {}, payload?: string) {
    return new Promise<{ status: number; headers: import("node:http").IncomingHttpHeaders }>((resolve, reject) => {
      const req = request({ hostname: bind, port, path, method: payload === undefined ? "GET" : "POST", agent: false,
        ...(isIP(name) ? {} : { servername: name }), ca, rejectUnauthorized: true, minVersion: "TLSv1.2",
        checkServerIdentity: (_host, certificate) => checkServerIdentity(name, certificate),
        signal: AbortSignal.timeout(10_000), headers: { ...headers, Host: origin.host } }, res => {
        res.once("error", reject);
        res.once("end", () => resolve({ status: res.statusCode ?? 502, headers: res.headers }));
        res.resume();
      });
      req.once("error", reject);
      req.end(payload);
    });
  }

  let stage: Stage = "gateway";
  try {
    const entrance = await send("/file-bridge");
    if (entrance.status !== 302 || entrance.headers.location !== "/login?returnTo=%2Ffile-bridge") {
      return blocked(stage, "unexpected_gateway_response", entrance.status);
    }
    stage = "owner_login";
    const payload = JSON.stringify({ token: ownerKey });
    const login = await send("/login", { Origin: origin.origin, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(payload)) }, payload);
    const cookie = login.headers["set-cookie"]?.[0];
    const session = /^(__Host-negi_task_ui=[a-f0-9]{64});/.exec(cookie ?? "")?.[1];
    if (login.status !== 200 || !session) return blocked(stage, "owner_login_unavailable", login.status);

    stage = "core_planning";
    const planning = await send("/api/planning/catalog", { Cookie: session, "X-Negi-Planning-Authority": "probe" });
    const authority = planning.headers["x-negi-planning-authority"];
    if (planning.status !== 200 || typeof authority !== "string" || !/^[a-f0-9]{64}$/.test(authority)) {
      return blocked(stage, "core_planning_unavailable", planning.status);
    }
    return { state: "TASK_UI_LOCAL_VERIFIED" as const };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ECONNREFUSED") return blocked(stage, "listener_unavailable");
    if (code === "ABORT_ERR") return blocked(stage, "timeout");
    if (code === "ERR_TLS_CERT_ALTNAME_INVALID") return blocked(stage, "certificate_name_mismatch");
    if (code === "CERT_HAS_EXPIRED" || code === "CERT_NOT_YET_VALID") return blocked(stage, "certificate_outside_validity");
    if (code === "DEPTH_ZERO_SELF_SIGNED_CERT" || code === "SELF_SIGNED_CERT_IN_CHAIN" || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
      code === "UNABLE_TO_GET_ISSUER_CERT" || code === "UNABLE_TO_GET_ISSUER_CERT_LOCALLY") return blocked(stage, "certificate_untrusted");
    return blocked(stage, "connection_failed");
  }
}
