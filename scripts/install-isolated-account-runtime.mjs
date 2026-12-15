// Explicit local copy only: never downloads or executes the payload, and never
// overwrites or deletes an existing target. A receipt is not launch authority.
import { createHash } from "node:crypto";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const manifestSha = "dc321ca522b739ef7f96908e548c90bae1466a78e273b352e3cac8d36e18c6a1";
const imageSha = "429b406de351ed4b0fbc0ab681f9ab4b1ece51343f64aadbe899ee6f1fec6b7a", imageSize = 274948608;
const expectedProvenance = [
  {
    "path": "provenance/source-manifest.json",
    "sha256": "782a8393d3c8d5ca0ad9a61b423ffbdcc784bd6b2e03da055d316533d9e27e10",
    "sizeBytes": 1804222
  },
  {
    "path": "provenance/source-delta-manifest.json",
    "sha256": "1aad9e1f1dd560caaffe74f9c1de44a0b78dbcf56334db237d40fcac2fa0b1a9",
    "sizeBytes": 5530
  },
  {
    "path": "provenance/fork-verification.json",
    "sha256": "aeeb644ebbe7171b7ca180216f143e3c0a759ab965a4b3400d127c04d49e7259",
    "sizeBytes": 1823
  },
  {
    "path": "provenance/build-record.json",
    "sha256": "c5abae7cc17ef3ca5f0e832055093cacd1d991df90abdbd592c30045486f2ae4",
    "sizeBytes": 9279
  },
  {
    "path": "provenance/UPSTREAM-LICENSE",
    "sha256": "d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc",
    "sizeBytes": 10926
  }
];
const script = fileURLToPath(import.meta.url);
if (!script.replaceAll("\\", "/").endsWith("/scripts/install-isolated-account-runtime.mjs")) throw Error("Installer module layout invalid");
const appRoot = dirname(dirname(script)), packageRoot = join(appRoot, "tools", "negi-account-runtime");
const target = join(packageRoot, "bin", "negi-account-host.exe"), manifestPath = join(packageRoot, "manifest.json");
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
async function packageAccount() {
  const stat = await lstat(manifestPath);
  if(stat.size>16_384)throw Error("Installer manifest too large");
  const {bytes}=await readVerified(manifestPath,stat.size,manifestSha);
  const manifest=JSON.parse(bytes.toString("utf8"));
  if(manifest.schema!=="negi-account-runtime-package/1"||manifest.executable!=="bin/negi-account-host.exe"||
    manifest.imageSha256!==imageSha||manifest.imageSizeBytes!==imageSize||manifest.modelTurnsEnabled!==false||
    manifest.protocolAbi!=="negi-isolated-app-server/3"||JSON.stringify(manifest.args)!=='["--tools","[]","--verify-account"]'||
    JSON.stringify(manifest.capabilities)!=='["account-identity-single-get"]'||JSON.stringify(manifest.provenance)!==JSON.stringify(expectedProvenance))
    throw Error("Installer manifest fields differ");
  for(const item of expectedProvenance)await readVerified(join(packageRoot,item.path),item.sizeBytes,item.sha256);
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
  if (process.platform !== "win32" || process.arch !== "x64") throw Error("Account runtime package requires Windows x64");
  const args = process.argv.slice(2), checkOnly = args.length === 1 && args[0] === "--check";
  if (!checkOnly && (args.length !== 2 || args[0] !== "--source" || !args[1])) throw Error("Usage: node scripts/install-isolated-account-runtime.mjs --check | --source <absolute existing binary>");
  const accountBefore = await packageAccount(), accountIdentity = identity(await lstat(manifestPath, { bigint: true }));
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
  if (identity(await lstat(manifestPath, { bigint: true })) !== accountIdentity || JSON.stringify(await packageAccount()) !== JSON.stringify(accountBefore))
    throw Error("Installer package account changed");
  console.log(JSON.stringify({ schema: "negi-account-runtime-install/1", disposition, packageVerified: true,
    packageId: accountBefore.packageId, imageSha256: imageSha, imageSizeBytes: imageSize,
    registered: false, executionEnabled: false, accountProvenanceVerified: false, defaultNativeLaunchHold: true }));
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Account runtime installation failed"); process.exitCode = 1; });
