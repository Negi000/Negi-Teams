import { execFile } from "node:child_process";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { copyFile, lstat, mkdir, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { build } from "vite";
import { windowsCorePlannerAssets, writeWindowsCoreManifest } from "./verify-windows-core.mjs";

const root = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const destination = process.env.CODEX_OUTPUT_ROOT;
if (process.platform !== "win32" || !destination || !isAbsolute(destination)) {
  throw Error("Build the Windows Core candidate in a reserved storage-guard output directory.");
}
const output = await realpath(destination);
const relation = relative(root, output);
const outsideCheckout = isAbsolute(relation) || relation === ".." || relation.startsWith(".." + sep);
if (!outsideCheckout || (await readdir(output)).length) {
  throw Error("The build requires an empty output directory outside the checkout.");
}
if (await realpath(process.cwd()) !== root) throw Error("Run the build from the checkout root.");
const developmentBuild = "D:\\NegiTeamsBuild\\resident-connection-boundary-v67-20261022";
const [image = join(developmentBuild, "native-a2", windowsCorePlannerAssets[0].file), upstream = join(developmentBuild, "source-a2"), ...extra] = process.argv.slice(2);
if (extra.length || process.argv.length === 3 || !isAbsolute(image) || !isAbsolute(upstream)) {
  throw Error("Usage: node build-windows-core.mjs [ABSOLUTE_PLANNER_IMAGE ABSOLUTE_UPSTREAM_LICENSE_DIRECTORY]");
}
const plannerInputs = windowsCorePlannerAssets.map((asset, index) => ({ asset, source: index === 0 ? resolve(image) : join(upstream, asset.file) }));
for (const { asset, source } of plannerInputs) {
  const info = await lstat(source);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size !== asset.bytes ||
    (await realpath(source)).toLowerCase() !== source.toLowerCase()) throw Error("Invalid Task3 planner build input: " + asset.file);
}

const compiler = join(root, "node_modules/typescript/bin/tsc");
await promisify(execFile)(process.execPath, [compiler, "-p", "tsconfig.server.json", "--outDir", join(output, "dist/server")],
  { windowsHide: true }).catch(error => { if (error.stdout) process.stderr.write(error.stdout); throw error; });
await build({ configLoader: "runner", build: { outDir: join(output, "dist/client"), emptyOutDir: false } });

// The compiled Core resolves its Python helpers beside dist. Stage only its
// launch files, npm metadata, license and the repository's Negi Python helpers.
const scripts = join(root, "scripts");
const python = (await readdir(scripts, { withFileTypes: true }))
  .filter(entry => entry.isFile() && /^negi_[a-z0-9_]+\.py$/.test(entry.name))
  .map(entry => "scripts/" + entry.name);
await mkdir(join(output, "scripts"));
for (const path of ["package.json", "package-lock.json", "LICENSE", "scripts/start-server.mjs", "scripts/prepare-core.mjs", "scripts/gen-master-mcp.mjs",
  "scripts/fix-pty-helper.mjs", "scripts/negi-mobile-windows-task.ps1", ...python]) {
  await copyFile(join(root, path), join(output, path), constants.COPYFILE_EXCL);
}
// Bound the copy even if a build input grows. The manifest checks all staged
// bytes against the code-owned pins before the candidate can be verified.
for (const { asset, source } of plannerInputs) {
  await pipeline(createReadStream(source, { end: asset.bytes - 1 }), createWriteStream(join(output, asset.path), { flags: "wx" }));
}
console.log(JSON.stringify(await writeWindowsCoreManifest(output)));
