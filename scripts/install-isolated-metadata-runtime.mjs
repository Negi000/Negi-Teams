// Explicit local copy only: never downloads or executes the payload, and never
// overwrites or deletes an existing target. A receipt is not launch authority.
import { createHash } from "node:crypto";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const manifestSha = "88370dc9285d8b689b77104cf94cddcdf193e54fe49d8dae6a80a9440bbe3b54";
const imageSha = "2505ab604f317a853fb43eddc3bf809077262a41bf48753b0ec7cf23b93e8190", imageSize = 275523584;
const provenanceSha = "95d65caa9d6acbd4f1ed11bb831ad92b37d0f72b617d007b472b5e115bc7ca23";
const licenseSha = "d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc";
const script = fileURLToPath(import.meta.url);
if (!script.replaceAll("\\", "/").endsWith("/scripts/install-isolated-metadata-runtime.mjs")) throw Error("Installer module layout invalid");
const appRoot = dirname(dirname(script)), packageRoot = join(appRoot, "tools", "negi-metadata-runtime");
const target = join(packageRoot, "bin", "negi-metadata-host.exe"), manifestPath = join(packageRoot, "manifest.json");
const identity = stat => [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
const pathId = path => path.replaceAll("\\", "/").toLowerCase();
async function directories(path) {
  const result = [];
  for (let current = path, depth = 0; ; depth++) {
    if (depth > 64) throw Error("Installer ancestry too deep");
    const stat = await lstat(current, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink() || pathId(await realpath(current)) !== pathId(current)) throw Error("Installer directory alias rejected");
    result.push([current, [stat.dev, stat.ino, stat.mode].join(":")]);
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
  return JSON.stringify(result);
}
async function checkedHandle(path, exactSize) {
  if (!isAbsolute(path) || pathId(resolve(path)) !== pathId(path)) throw Error("Installer file path must be absolute and canonical");
  const stat = await lstat(path, { bigint: true });
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n || stat.size !== BigInt(exactSize) || pathId(await realpath(path)) !== pathId(path))
    throw Error("Installer file identity/size invalid");
  const handle = await open(path, "r");
  try { if (identity(stat) !== identity(await handle.stat({ bigint: true }))) throw Error("Installer file changed before read"); }
  catch (error) { await handle.close(); throw error; }
  return { handle, stat };
}
async function readVerified(path, exactSize, expectedSha, destination) {
  const ancestors = await directories(dirname(path)), { handle, stat } = await checkedHandle(path, exactSize);
  try {
    const hash = createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024), chunks = []; let total = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null); if (!bytesRead) break;
      total += bytesRead; if (total > exactSize) throw Error("Installer source grew during copy"); hash.update(buffer.subarray(0, bytesRead));
      if (exactSize <= 16_384) chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
      if (destination) {
        let offset = 0;
        while (offset < bytesRead) {
          const result = await destination.write(buffer, offset, bytesRead - offset, null);
          if (!result.bytesWritten) throw Error("Installer copy made no progress"); offset += result.bytesWritten;
        }
      }
    }
    if (total !== exactSize || hash.digest("hex") !== expectedSha) throw Error("Installer SHA-256 differs");
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    if (identity(stat) !== identity(after) || identity(after) !== identity(named) || named.isSymbolicLink() ||
        pathId(await realpath(path)) !== pathId(path) || await directories(dirname(path)) !== ancestors) throw Error("Installer source identity changed");
    return { identity: identity(after), bytes: exactSize <= 16_384 ? Buffer.concat(chunks) : undefined };
  } finally { await handle.close(); }
}
async function packageMetadata() {
  const stat = await lstat(manifestPath);
  if (stat.size > 16_384) throw Error("Installer manifest too large");
  const { bytes } = await readVerified(manifestPath, stat.size, manifestSha);
  const manifest = JSON.parse(bytes.toString("utf8"));
  if (manifest.schema !== "negi-metadata-runtime-package/1" || manifest.executable !== "bin/negi-metadata-host.exe" ||
      manifest.imageSha256 !== imageSha || manifest.imageSizeBytes !== imageSize || manifest.modelTurnsEnabled !== false ||
      manifest.protocolAbi !== "negi-isolated-app-server/2" || JSON.stringify(manifest.args) !== '["--tools","[]"]' ||
      JSON.stringify(manifest.capabilities) !== '["metadata-readonly"]') throw Error("Installer manifest fields differ");
  const provenance = join(packageRoot, "provenance", "source-manifest.json"), provenanceStat = await lstat(provenance);
  if (provenanceStat.size > 1024 * 1024) throw Error("Installer provenance too large");
  await readVerified(provenance, provenanceStat.size, provenanceSha);
  const license = join(packageRoot, "provenance", "UPSTREAM-LICENSE"), licenseStat = await lstat(license);
  if (licenseStat.size > 1024 * 1024 || manifest.upstreamLicenseSha256 !== licenseSha) throw Error("Installer license invalid");
  await readVerified(license, licenseStat.size, licenseSha);
  return manifest;
}
async function verifyCompetingInstall() {
  const deadline = performance.now() + 10_000;
  for (;;) {
    try { await readVerified(target, imageSize, imageSha); return; }
    catch (error) {
      if (performance.now() >= deadline) throw error;
      await new Promise(resolveWait => setTimeout(resolveWait, 250));
    }
  }
}
async function main() {
  if (process.platform !== "win32" || process.arch !== "x64") throw Error("Metadata runtime package requires Windows x64");
  const args = process.argv.slice(2), checkOnly = args.length === 1 && args[0] === "--check";
  if (!checkOnly && (args.length !== 2 || args[0] !== "--source" || !args[1])) throw Error("Usage: node scripts/install-isolated-metadata-runtime.mjs --check | --source <absolute existing binary>");
  const metadataBefore = await packageMetadata(), metadataIdentity = identity(await lstat(manifestPath, { bigint: true }));
  let disposition = "verified-existing", competingInstall = false;
  if (!checkOnly) {
    // Validate the complete source before creating any target file.
    await readVerified(args[1], imageSize, imageSha);
    await directories(packageRoot);
    try { await mkdir(dirname(target)); } catch (error) { if (error.code !== "EEXIST") throw error; }
    const parents = await directories(dirname(target));
    let existing = true;
    try { await lstat(target); } catch (error) { if (error.code !== "ENOENT") throw error; existing = false; }
    if (!existing) {
      let destination;
      try { destination = await open(target, "wx"); }
      catch (error) { if (error.code !== "EEXIST") throw error; competingInstall = true; }
      if (destination) try {
        if (await directories(dirname(target)) !== parents) throw Error("Installer target ancestry changed");
        const created = await destination.stat({ bigint: true });
        if (!created.isFile() || created.nlink !== 1n || created.size !== 0n || identity(created) !== identity(await lstat(target, { bigint: true })))
          throw Error("Installer target identity invalid");
        await readVerified(args[1], imageSize, imageSha, destination);
        await destination.sync();
        const written = await destination.stat({ bigint: true }), named = await lstat(target, { bigint: true });
        if (identity(written) !== identity(named) || written.ino !== created.ino || written.dev !== created.dev || written.nlink !== 1n ||
            written.size !== BigInt(imageSize) || await directories(dirname(target)) !== parents) throw Error("Installer target identity changed");
        disposition = "installed-exclusive";
      } finally { await destination.close(); }
    } else competingInstall = true;
  }
  // Reopen after flush/close. Partial files and competing installs never succeed.
  if (competingInstall) await verifyCompetingInstall(); else await readVerified(target, imageSize, imageSha);
  if (identity(await lstat(manifestPath, { bigint: true })) !== metadataIdentity || JSON.stringify(await packageMetadata()) !== JSON.stringify(metadataBefore))
    throw Error("Installer package metadata changed");
  console.log(JSON.stringify({ schema: "negi-metadata-runtime-install/1", disposition, packageVerified: true,
    packageId: metadataBefore.packageId, imageSha256: imageSha, imageSizeBytes: imageSize,
    registered: false, executionEnabled: false, accountProvenanceVerified: false, defaultNativeLaunchHold: true }));
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Metadata runtime installation failed"); process.exitCode = 1; });
