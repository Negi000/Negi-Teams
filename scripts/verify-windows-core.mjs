import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { lstat, readdir, realpath, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const manifestName = "core-release.json";
const maxEntries = 5_000, maxPayloadBytes = 128 * 1024 * 1024, maxManifestBytes = 1024 * 1024;
const currentSchema = "negi-windows-core-release/2", legacySchema = "negi-windows-core-release/1";
const plannerDirectory = "dist/server/server/master/";
const { notices, ...plannerImage } = JSON.parse(readFileSync(new URL("windows-core-planner-assets.json", import.meta.url), "utf8"));
export const windowsCorePlannerAssets = Object.freeze([
  Object.freeze({ ...plannerImage, path: plannerDirectory + plannerImage.file }),
  ...notices.map(notice => Object.freeze({ ...notice, path: plannerDirectory + "task3-planner-" + notice.file })),
]);
const sha = data => createHash("sha256").update(data).digest("hex");
const normalize = path => process.platform === "win32" ? path.toLowerCase() : path;

async function canonicalInfo(path) {
  const info = await lstat(path, { bigint: true });
  if (info.isSymbolicLink() || normalize(await realpath(path)) !== normalize(path)) throw Error("Release paths must be local and canonical.");
  return info;
}

async function inventory(directory, schema) {
  if (!isAbsolute(directory)) throw Error("An absolute candidate directory is required.");
  const root = resolve(directory), files = [];
  if (!(await canonicalInfo(root)).isDirectory()) throw Error("A release directory is required.");
  const plannerAssets = schema === currentSchema ? windowsCorePlannerAssets : [];
  let entries = 0, bytes = 0, ordinaryBytes = 0;
  async function visit(prefix) {
    const path = prefix ? join(root, prefix) : root;
    const names = (await readdir(path)).sort();
    for (const name of names) {
      if (!prefix && name === manifestName) continue;
      if (++entries > maxEntries) throw Error("Release inventory exceeds its entry limit.");
      const nameInRelease = prefix ? prefix + "/" + name : name;
      const file = join(root, nameInRelease), before = await canonicalInfo(file);
      if (before.isDirectory()) { await visit(nameInRelease); continue; }
      const plannerAsset = plannerAssets.find(asset => asset.path === nameInRelease);
      if (plannerAsset && before.size !== BigInt(plannerAsset.bytes)) throw Error("Required Task3 planner asset differs: " + nameInRelease);
      if (!before.isFile() || before.nlink !== 1n || !plannerAsset && before.size > BigInt(maxPayloadBytes - ordinaryBytes)) throw Error("Invalid or oversized release file.");
      const hash = createHash("sha256");
      let read = 0;
      for await (const chunk of createReadStream(file)) {
        read += chunk.length;
        if (BigInt(read) > before.size) throw Error("Release changed during verification.");
        hash.update(chunk);
      }
      const after = await canonicalInfo(file);
      if (BigInt(read) !== before.size || ["dev", "ino", "size", "mtimeNs", "ctimeNs", "nlink"].some(key => before[key] !== after[key])) {
        throw Error("Release changed during verification.");
      }
      files.push({ path: nameInRelease, bytes: read, sha256: hash.digest("hex") });
      bytes += read;
      if (!plannerAsset) ordinaryBytes += read;
    }
    if (JSON.stringify(names) !== JSON.stringify((await readdir(path)).sort())) throw Error("Release inventory changed during verification.");
  }
  await visit("");
  for (const required of ["package.json", "package-lock.json", "LICENSE", "scripts/start-server.mjs", "scripts/gen-master-mcp.mjs",
    "scripts/fix-pty-helper.mjs", "scripts/negi-mobile-windows-task.ps1", "dist/server/server/index.js", "dist/server/mcp/control-server.js",
    "dist/server/server/mobileQueueCli.js", "dist/client/index.html"]) {
    if (!files.some(file => file.path === required)) throw Error("Required release file is missing: " + required);
  }
  for (const asset of plannerAssets) {
    const actual = files.find(file => file.path === asset.path);
    if (actual?.bytes !== asset.bytes || actual.sha256 !== asset.sha256) throw Error("Required Task3 planner asset differs: " + asset.path);
  }
  return { root, files, bytes, manifest: Buffer.from(JSON.stringify({ schema, files }, null, 2) + "\n") };
}

export async function writeWindowsCoreManifest(directory) {
  const { root, files, bytes, manifest } = await inventory(directory, currentSchema);
  if (manifest.length > maxManifestBytes) throw Error("Release manifest exceeds its byte limit.");
  await writeFile(join(root, manifestName), manifest, { flag: "wx" });
  return { manifestSha256: sha(manifest), files: files.length, bytes };
}

export async function verifyWindowsCoreRelease(directory, expectedSha256) {
  if (!/^[a-f0-9]{64}$/.test(expectedSha256 ?? "") || !isAbsolute(directory)) throw Error("An absolute candidate directory and its approved manifest SHA-256 are required.");
  const file = join(resolve(directory), manifestName), info = await canonicalInfo(file);
  if (!info.isFile() || info.nlink !== 1n || info.size > BigInt(maxManifestBytes)) throw Error("Invalid release manifest.");
  const saved = await readFile(file);
  if (saved.length > maxManifestBytes || sha(saved) !== expectedSha256) throw Error("Release manifest does not match the approved SHA-256.");
  const { schema } = JSON.parse(saved.toString("utf8")) ?? {};
  if (schema !== currentSchema && schema !== legacySchema) throw Error("Release manifest schema is unsupported.");
  const { files, bytes, manifest } = await inventory(directory, schema);
  if (!saved.equals(manifest)) throw Error("Release files differ from the approved manifest.");
  return { manifestSha256: expectedSha256, files: files.length, bytes };
}

if (process.argv[1] && normalize(resolve(process.argv[1])) === normalize(fileURLToPath(import.meta.url))) {
  const [directory, expectedSha256, ...extra] = process.argv.slice(2);
  if (!directory || !expectedSha256 || extra.length) throw Error("Usage: node verify-windows-core.mjs ABSOLUTE_CANDIDATE_DIRECTORY APPROVED_MANIFEST_SHA256");
  console.log(JSON.stringify(await verifyWindowsCoreRelease(directory, expectedSha256)));
}
