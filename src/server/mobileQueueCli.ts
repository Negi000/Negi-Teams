import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { isIP } from "node:net";
import { isAbsolute, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { MobilePlanningQueue } from "./orchestration/mobilePlanningQueue.ts";
import { assertMobileRelayKeys, createMobilePlanningRelay, localMobileOrigin, mobilePlanningWorker, mobileRelayOrigin } from "./orchestration/mobilePlanningRelay.ts";
import { createMobileTaskGateway } from "./orchestration/mobileTaskGateway.ts";
import { checkMobileTaskGateway } from "./orchestration/mobileTaskGatewayCheck.ts";

const args = process.argv.slice(2);
const flag = args.indexOf("--credentials-file");
let credentialFile: string | undefined;
if (flag !== -1) {
  if (flag !== args.length - 2 || !["worker", "task-ui-https", "task-ui-check"].includes(args[0] ?? ""))
    throw Error("Use --credentials-file PATH after the Worker or Task UI arguments");
  credentialFile = args.splice(flag, 2)[1];
  if (!credentialFile) throw Error("The credential file path is required");
}
const [mode, first, second, ...extra] = args;
const workerKey = process.env.NEGI_MOBILE_WORKER_KEY ?? "";

const decryptMobileCredentials = String.raw`
$ErrorActionPreference = 'Stop'
[void][Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')
$cipher = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$plain = [Security.Cryptography.ProtectedData]::Unprotect($cipher, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
try { [Console]::Write([Convert]::ToBase64String($plain)) } finally { [Array]::Clear($plain, 0, $plain.Length) }
`;

async function mobileCredentials(kind: "task-ui" | "worker", origin: string, core?: string) {
  if (!credentialFile) return { key: kind === "task-ui" ? process.env.NEGI_MOBILE_TASK_UI_OWNER_KEY ?? "" : workerKey,
    coreToken: process.env.NEGI_MOBILE_CORE_TOKEN ?? "" };
  try {
    const path = resolve(credentialFile), normal = (value: string) => resolve(value).toLowerCase();
    if (process.platform !== "win32" || !/^[a-z]:[\\/][^:\x00-\x1f]*$/i.test(credentialFile) ||
      normal(await realpath(path)) !== normal(path)) throw Error();
    const original = await lstat(path, { bigint: true });
    if (!original.isFile() || original.isSymbolicLink() || original.nlink !== 1n || original.size <= 0n || original.size > 8192n) throw Error();
    const file = await open(path, "r");
    let cipher: Buffer;
    try {
      const info = await file.stat({ bigint: true });
      if (info.dev !== original.dev || info.ino !== original.ino || info.size !== original.size || info.nlink !== 1n) throw Error();
      cipher = Buffer.alloc(Number(info.size) + 1);
      const read = await file.read(cipher, 0, cipher.length, 0);
      if (read.bytesRead !== Number(info.size)) throw Error();
      cipher = cipher.subarray(0, read.bytesRead);
    } finally { await file.close(); }
    const windows = process.env.SystemRoot ?? "C:\\Windows";
    const env = Object.fromEntries(["SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA"]
      .map(key => [key, process.env[key]]));
    const encoded = await new Promise<string>((done, fail) => {
      const child = execFile(join(windows, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", decryptMobileCredentials],
        { env, windowsHide: true, timeout: 15_000, maxBuffer: 8192 }, (error, stdout) => error ? fail(Error()) : done(stdout.trim()));
      child.stdin?.on("error", () => {});
      child.stdin?.end(cipher.toString("base64"));
    });
    const plain = Buffer.from(encoded, "base64");
    try {
      const value = JSON.parse(plain.toString("utf8"));
      if (!value || Object.keys(value).sort().join() !== "coreOrigin,coreToken,key,kind,origin,schema" ||
        value.schema !== "negi-mobile-windows-credentials/1" || value.kind !== kind || value.origin !== origin ||
        localMobileOrigin(value.coreOrigin) !== value.coreOrigin || core !== undefined && value.coreOrigin !== core ||
        typeof value.key !== "string" || !/^[A-Za-z0-9_-]{32,160}$/.test(value.key) ||
        typeof value.coreToken !== "string" || !value.coreToken || Buffer.byteLength(value.coreToken) > 512 ||
        value.coreToken !== value.coreToken.trim() || /[\x00-\x1f\x7f]/.test(value.coreToken) || value.coreToken === value.key) throw Error();
      return { key: value.key as string, coreToken: value.coreToken as string };
    } finally { plain.fill(0); }
  } catch { throw Error("Cannot open the Windows credential file for this user and these endpoints."); }
}

function startRelay(directory: string, origin: string, bind: string, port: number, tls?: { cert: Buffer; key: Buffer }) {
  const ownerKey = process.env.NEGI_MOBILE_OWNER_KEY ?? "";
  assertMobileRelayKeys(ownerKey, workerKey);
  const options = { requestTimeout: 30_000, headersTimeout: 10_000 };
  const server = tls ? createSecureServer({ ...options, ...tls, minVersion: "TLSv1.2" }) : createServer(options);
  const queue = MobilePlanningQueue.open(directory);
  const handler = createMobilePlanningRelay(queue, origin, ownerKey, workerKey, process.env.NEGI_MOBILE_CORE_UI_ORIGIN?.trim() || undefined);
  server.on("request", (req, res) => void handler(req, res).catch(() => res.destroy()));
  server.listen(port, bind, () => console.log(origin));
  const stop = () => server.close(() => queue.close());
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
}

if (mode === "relay" && first && second && !extra.length && /^\d{4,5}$/.test(second) && Number(second) >= 1024 && Number(second) <= 65535) {
  startRelay(first, "http://127.0.0.1:" + Number(second), "127.0.0.1", Number(second));
} else if (mode === "relay-https" && first && second && extra.length === 4) {
  const [listenPort, originValue, certPath, keyPath] = extra as [string, string, string, string];
  const ipVersion = isIP(second), origin = mobileRelayOrigin(originValue);
  const wildcard = second === "0.0.0.0" || ipVersion === 6 && new URL("http://[" + second + "]").hostname === "[::]";
  if (!ipVersion || wildcard || !/^\d{1,5}$/.test(listenPort) || Number(listenPort) < 1 || Number(listenPort) > 65535 ||
    !origin.startsWith("https:") || !isAbsolute(certPath) || !isAbsolute(keyPath)) throw Error("HTTPS relay requires a specific bind IP, port, HTTPS origin and absolute PEM paths");
  startRelay(first, origin, second, Number(listenPort), { cert: readFileSync(certPath), key: readFileSync(keyPath) });
} else if (mode === "task-ui-https" && first && second && extra.length === 4) {
  const [originValue, coreValue, certPath, keyPath] = extra as [string, string, string, string];
  const origin = mobileRelayOrigin(originValue), core = localMobileOrigin(coreValue), port = Number(second);
  const host = first === "::1" ? "[::1]" : first;
  if (!["127.0.0.1", "::1"].includes(first) || !/^\d{1,5}$/.test(second) || port < 1 || port > 65535 ||
    core === `http://${host}:${port}` || !origin.startsWith("https:") || !isAbsolute(certPath) || !isAbsolute(keyPath))
    throw Error("Task UI requires a distinct loopback listener, HTTPS origin and credentials");
  const { key, coreToken } = await mobileCredentials("task-ui", origin, core);
  if (key === workerKey || key === process.env.NEGI_MOBILE_OWNER_KEY) throw Error("Task UI credentials must be distinct");
  const handler = createMobileTaskGateway(origin, core, key, coreToken,
    { allowArchivedFollowUp: process.env.NEGI_MOBILE_ARCHIVE_FOLLOW_UP === "1" });
  const server = createSecureServer({ cert: readFileSync(certPath), key: readFileSync(keyPath), minVersion: "TLSv1.2",
    requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => void handler(req, res).catch(() => res.destroy()));
  server.listen(port, first, () => console.log(origin));
  const stop = () => server.close();
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
} else if (mode === "task-ui-check" && first && second && /^\d{1,5}$/.test(second) && (extra.length === 1 || extra.length === 2)) {
  const [origin, caPath] = extra as [string, string?];
  if (caPath && !isAbsolute(caPath)) throw Error("Task UI check requires an absolute CA PEM path");
  const { key } = await mobileCredentials("task-ui", mobileRelayOrigin(origin));
  const result = await checkMobileTaskGateway(first, Number(second), origin, key,
    caPath ? readFileSync(caPath) : undefined);
  console.log(JSON.stringify(result));
  if (result.state !== "TASK_UI_LOCAL_VERIFIED") process.exitCode = 1;
} else if (mode === "worker" && first && second && !extra.length) {
  const relay = mobileRelayOrigin(first), core = localMobileOrigin(second);
  const { key, coreToken } = await mobileCredentials("worker", relay, core);
  const tick = mobilePlanningWorker(relay, core, key, coreToken);
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort()); process.once("SIGTERM", () => stop.abort());
  while (!stop.signal.aborted) {
    try { await tick(); }
    catch { console.error("自宅PCまたは中継の状態を確認できません。次回は既存の受付IDを照会します。"); }
    try { await setTimeout(15_000, undefined, { signal: stop.signal }); } catch { break; }
  }
} else {
  console.error("Usage: negi-mobile-queue relay DIRECTORY PORT | relay-https DIRECTORY BIND_IP PORT HTTPS_ORIGIN CERT_PEM KEY_PEM | task-ui-https LOOPBACK_IP PORT HTTPS_ORIGIN CORE_ORIGIN CERT_PEM KEY_PEM | task-ui-check LOOPBACK_IP PORT HTTPS_ORIGIN [CA_PEM] | worker RELAY_ORIGIN CORE_ORIGIN. Worker and Task UI accept --credentials-file PATH.");
  process.exitCode = 2;
}
