import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { coreConfigurationPath, coreOutputPath, coreStateDirectory, preparePackagedCoreState } from "../dist/server/server/coreStatePaths.js";
import { applyCoreLaunchProfile, readCoreLaunchProfile } from "../dist/server/server/coreLaunchProfile.js";
import { parseCoreLaunchArguments } from "../dist/server/server/coreLaunchArguments.js";
import { generateMasterMcp } from "./gen-master-mcp.mjs";

const { selection, mobileOrigin, phase } = parseCoreLaunchArguments(process.argv.slice(2));
let pinnedStateRoot, origin = mobileOrigin, profile, profilePath;
if (selection?.kind === "profile") {
  profilePath = selection.path; profile = readCoreLaunchProfile(profilePath); pinnedStateRoot = profile.stateRoot;
} else if (selection) pinnedStateRoot = selection.path;
if (selection || mobileOrigin) process.env.EBI_HOST = "127.0.0.1";
if (mobileOrigin) {
  process.env.EBI_PORT = mobileOrigin.slice(mobileOrigin.lastIndexOf(":") + 1);
}

process.env.EBI_IDLE_NOTIFY = "off";
// Core invokes Python helpers shipped beside the signed release files.
process.env.PYTHONDONTWRITEBYTECODE = "1";
preparePackagedCoreState(fileURLToPath(new URL("../", import.meta.url)), pinnedStateRoot, Boolean(selection && !mobileOrigin));
if (pinnedStateRoot !== undefined) process.env.NEGI_CORE_STATE_ROOT = coreStateDirectory();
await import("../dist/server/server/env.js");
if (profile) {
  coreOutputPath(profilePath);
  coreOutputPath(profile.setupRoot);
  if (profile.codexConnectionRoot) coreOutputPath(profile.codexConnectionRoot);
  if (profile.cliUpdateRoot) coreOutputPath(profile.cliUpdateRoot);
  if (profile.fileBridgeRoot) coreOutputPath(profile.fileBridgeRoot);
  if (profile.fileBridgeSourceRoot) coreOutputPath(profile.fileBridgeSourceRoot);
  applyCoreLaunchProfile(profile, process.env, phase);
}
if (mobileOrigin && !process.env.EBI_AUTH_TOKEN?.trim()) throw new Error("Mobile Core requires EBI_AUTH_TOKEN.");
if (selection && !mobileOrigin) {
  if (!process.env.EBI_AUTH_TOKEN?.trim()) throw new Error("Local Core requires EBI_AUTH_TOKEN in the selected state or environment.");
  const port = process.env.EBI_PORT ?? "8787";
  if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) throw new Error("Local Core requires EBI_PORT between 1 and 65535.");
  origin = `http://127.0.0.1:${port}`;
  process.env.EBI_CONTROL_URL = origin;
}
await generateMasterMcp({ outDir: coreStateDirectory(), createOutputDirectory: pinnedStateRoot === undefined,
  controlUrl: origin ?? process.env.EBI_CONTROL_URL ?? `http://127.0.0.1:${process.env.EBI_PORT ?? 8787}`,
  configPath: resolve(process.env.EBI_CONFIG_PATH ?? coreConfigurationPath("ebi-team.config.json")) });
await import("../dist/server/server/index.js");
