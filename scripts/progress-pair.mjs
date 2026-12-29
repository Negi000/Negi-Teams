// Prepare a dedicated progress-only pair. Transport still checks the exact
// certificate fingerprint, IP address, and project set on every connection.
import {execFileSync} from "node:child_process";
import {createPrivateKey, X509Certificate} from "node:crypto";
import {lstatSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {isIPv4} from "node:net";
import {join, resolve} from "node:path";

const [action, directory, ...args] = process.argv.slice(2);
const root = resolve(directory || ".");
const schema = "negi-progress-pair/1";
const file = name => join(root, name);
const save = (name, value) => writeFileSync(file(name), value, {flag: "wx", mode: 0o600});
const write = (name, data) => save(name, JSON.stringify(data, null, 2) + "\n");
function check(condition, message) {
  if (!condition) throw Error(message);
}
function settings(mode, address, port, projects) {
  const second = Number(address?.split(".")[1]);
  check(mode === "send" || mode === "receive", "役割は send または receive を指定してください。");
  check(isIPv4(address) && (address === "127.0.0.1" ||
    (address.startsWith("100.") && second >= 64 && second <= 127)), "共有元の Tailscale IPv4 を指定してください。");
  check(Number.isInteger(port) && port >= 1 && port <= 65535, "進捗用のポートを確認してください。");
  check(Array.isArray(projects) && projects.length >= 1 && projects.length <= 32 &&
    new Set(projects).size === projects.length && projects.every(p => typeof p === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(p)), "プロジェクトIDを確認してください。");
  return {schema, mode, address, port, projects: projects.sort()};
}
function fingerprint(cert) {
  return cert.fingerprint256.replaceAll(":", "").toLowerCase();
}
function init(mode, address, rawPort, ...projects) {
  const data = settings(mode, address, Number(rawPort), projects);
  mkdirSync(root, {mode: 0o700}); // No replacement or implicit key rotation.
  const usage = mode === "send" ? "serverAuth" : "clientAuth";
  execFileSync("openssl", ["req", "-new", "-x509", "-newkey", "ec", "-pkeyopt",
    "ec_paramgen_curve:prime256v1", "-nodes", "-days", "365", "-sha256",
    "-subj", "/CN=negi-progress-" + mode, "-addext", "basicConstraints=critical,CA:FALSE",
    "-addext", "keyUsage=critical,digitalSignature", "-addext", "extendedKeyUsage=" + usage,
    ...(mode === "send" ? ["-addext", "subjectAltName=IP:" + address] : []),
    "-keyout", "local.key", "-out", "local.crt"], {cwd: root, stdio: "ignore", timeout: 15000});
  const cert = new X509Certificate(readFileSync(file("local.crt")));
  write("public.json", {...data, cert: cert.toString()});
  console.log("相手に渡すファイル", file("public.json"));
  console.log("自分の証明書の SHA-256", fingerprint(cert));
}
function description(path) {
  const info = lstatSync(path);
  check(info.isFile() && info.size <= 16384, "公開ファイルを確認してください。");
  const data = JSON.parse(readFileSync(path, "utf8"));
  const config = settings(data.mode, data.address, data.port, data.projects);
  const cert = new X509Certificate(data.cert);
  check(data.schema === schema && data.cert === cert.toString() && !cert.ca &&
    Object.keys(data).length === 6 && Date.parse(cert.validFrom) <= Date.now() &&
    Date.now() < Date.parse(cert.validTo), "公開ファイルの形式と証明書の有効期限を確認してください。");
  const purpose = data.mode === "send" ? "1.3.6.1.5.5.7.3.1" : "1.3.6.1.5.5.7.3.2";
  check(cert.keyUsage?.includes(purpose), "証明書と役割が一致しません。");
  if (data.mode === "send") check(cert.checkIP(data.address), "共有元の証明書と接続先が一致しません。");
  return {config, cert};
}
function link(peerFile) {
  const {config, cert} = description(file("public.json"));
  const peer = description(peerFile);
  const {mode, address, port, projects} = config;
  check(peer.config.mode !== mode && peer.config.address === address && peer.config.port === port &&
    JSON.stringify(peer.config.projects) === JSON.stringify(projects), "相手の役割・接続先・共有対象を確認してください。");
  check(!cert.raw.equals(peer.cert.raw) && cert.raw.equals(new X509Certificate(readFileSync(file("local.crt"))).raw)
    && cert.checkPrivateKey(createPrivateKey(readFileSync(file("local.key")))), "端末の証明書を確認してください。");
  // Write only the parsed public certificate, never untrusted path or key material.
  save("peer.crt", peer.cert.toString());
  write("progress.json", {mode, [mode === "send" ? "bind" : "hostname"]: address, port, projects,
    cert: file("local.crt"), key: file("local.key"), ca: file("peer.crt"), peerSha256: fingerprint(peer.cert)});
  console.log("相手の証明書の SHA-256", fingerprint(peer.cert));
  console.log("NEGI_T35_PROGRESS=" + file("progress.json"));
}

try {
  if (action === "init" && directory && args.length >= 4) init(...args);
  else if (action === "link" && directory && args.length === 1) link(args[0]);
  else throw Error("init <新規フォルダ> send|receive <共有元IP> <ポート> <プロジェクトID...> または link <フォルダ> <相手のpublic.json> を指定してください。");
} catch (error) {
  // Never echo file contents or an OpenSSL command.
  console.error(error.code === "EEXIST" ? "既存のファイルは変更しません。新しい保存先を指定してください。" :
    error.constructor === Error && !error.code && !error.cmd ? error.message :
    "進捗設定を作成できません。OpenSSL、保存先、公開ファイルを確認してください。");
  process.exitCode = 1;
}
