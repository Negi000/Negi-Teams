import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, mkdir, open, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { withoutControlPlaneEnv } from "./controlPlaneEnv.ts";
import { readCoreLaunchProfile, type CoreLaunchProfile } from "./coreLaunchProfile.ts";

export interface CoreFirstRunOptions {
  releaseRoot: string; stateRoot: string; setupRoot: string; profilePath: string;
  codexConnectionRoot?: string; port?: number;
}
const normalize = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
function check(value: unknown, message: string): asserts value { if (!value) throw Error("Core preparation: " + message); }
function local(raw: string) {
  check(typeof raw === "string" && raw.length <= 2048 && !/[\0\r\n]/.test(raw) && isAbsolute(raw) &&
    (process.platform !== "win32" || /^[a-z]:[\\/]/i.test(raw) && !raw.slice(2).includes(":")), "absolute local paths required");
  return resolve(raw);
}
function overlaps(a: string, b: string) {
  const inside = (root: string, path: string) => { const delta = relative(normalize(root), normalize(path));
    return !isAbsolute(delta) && delta !== ".." && !delta.startsWith(".." + sep); };
  return inside(a, b) || inside(b, a);
}
async function directory(path: string) {
  const info = await lstat(path, { bigint: true });
  check(info.isDirectory() && !info.isSymbolicLink() && normalize(await realpath(path)) === normalize(path), "canonical parent directory required");
  return { dev: String(info.dev), ino: String(info.ino) };
}
async function absent(path: string) {
  try { await lstat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  throw Error("Core preparation: target already exists; preserve it and choose a new path");
}
async function releaseIdentity(root: string) {
  const path = join(root, "core-release.json"), before = await lstat(path, { bigint: true });
  check(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n && before.size <= 1_048_576n, "bounded release manifest required");
  const bytes = await readFile(path), after = await lstat(path, { bigint: true });
  check(before.dev === after.dev && before.ino === after.ino && before.size === BigInt(bytes.length) &&
    before.size === after.size && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs, "release manifest changed");
  return sha(bytes);
}
/** No credentials are read and no files/directories are created by a preview. */
export async function previewCoreFirstRun(options: CoreFirstRunOptions) {
  const releaseRoot = local(options.releaseRoot), stateRoot = local(options.stateRoot), setupRoot = local(options.setupRoot), profilePath = local(options.profilePath);
  const port = options.port ?? 8787;
  check(Number.isSafeInteger(port) && port >= 1 && port <= 65535, "port must be between 1 and 65535");
  check(/\.json$/i.test(profilePath), "profile must use a JSON filename");
  await directory(releaseRoot);
  const targets = [stateRoot, setupRoot, profilePath];
  for (const [index, path] of targets.entries()) {
    check(!overlaps(releaseRoot, path) && targets.every((other, i) => i === index || !overlaps(other, path)), "release, state, setup and profile need separate paths");
    await absent(path);
  }
  const parents = await Promise.all(targets.map(async path => ({ path: dirname(path), ...await directory(dirname(path)) })));
  const profile: CoreLaunchProfile = { schema: "negi-core-launch/1", stateRoot, setupRoot, storageMode: "legacy" };
  let connectionIdentity;
  if (options.codexConnectionRoot !== undefined) {
    const connection = local(options.codexConnectionRoot);
    check(!overlaps(releaseRoot, connection) && targets.every(path => !overlaps(path, connection)), "Codex connection must be separate");
    connectionIdentity = await directory(connection); profile.codexConnectionRoot = connection;
  }
  const plan = { schema: "negi-core-first-run/1" as const, releaseRoot, releaseManifestSha256: await releaseIdentity(releaseRoot),
    profilePath, profile, port, origin: `http://127.0.0.1:${port}`, parents,
    ...(connectionIdentity ? { connectionIdentity } : {}),
    authentication: "create-local-core-token" as const, tokenFile: join(stateRoot, ".env"),
    phase: "project-setup" as const };
  return Object.freeze({ ...plan, hash: sha(JSON.stringify(plan)) });
}
async function protectNewDirectory(path: string) {
  await mkdir(path, { mode: 0o700 }); await directory(path);
  if (process.platform === "win32") {
    const exec = promisify(execFile), system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    const { stdout } = await exec(join(system, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], { windowsHide: true, env: withoutControlPlaneEnv() });
    const sid = stdout.match(/S-1-5-21-\d+-\d+-\d+-\d+/)?.[0]; check(sid, "directory owner unavailable");
    await exec(join(system, "icacls.exe"), [path, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F"],
      { windowsHide: true, env: withoutControlPlaneEnv() });
  }
}
async function newFile(path: string, bytes: string) {
  await directory(dirname(path)); const file = await open(path, "wx", 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
}
/** Explicit local authentication setup. A caller must approve this exact plan;
 * partial failures are preserved, never deleted or silently adopted on retry. */
export async function applyCoreFirstRun(options: CoreFirstRunOptions, expectedHash: string) {
  check(/^[a-f0-9]{64}$/.test(expectedHash), "exact preview hash required");
  const plan = await previewCoreFirstRun(options); check(plan.hash === expectedHash, "preview changed; inspect it again");
  const checkParents = async () => {
    for (const parent of plan.parents) check(JSON.stringify(await directory(parent.path)) === JSON.stringify({ dev: parent.dev, ino: parent.ino }), "parent directory changed");
  };
  await checkParents();
  try {
    await protectNewDirectory(plan.profile.stateRoot); await checkParents();
    await protectNewDirectory(plan.profile.setupRoot); await checkParents();
    await newFile(plan.profilePath, JSON.stringify(plan.profile, null, 2) + "\n");
    await newFile(plan.tokenFile, `EBI_HOST=127.0.0.1\nEBI_PORT=${plan.port}\nEBI_AUTH_TOKEN=${randomBytes(32).toString("hex")}\n`);
    await checkParents(); readCoreLaunchProfile(plan.profilePath);
    return { schema: "negi-core-first-run-completed/1", profilePath: plan.profilePath, tokenFile: plan.tokenFile,
      loginUrl: plan.origin + "/login", setupUrl: plan.origin + "/setup", phase: plan.phase };
  } catch { throw Error("Core preparation stopped. Preserve the selected paths and inspect partial setup before retrying; no authentication value was printed."); }
}
