import type { CoreLaunchPhase } from "./coreLaunchProfile.ts";

export interface CoreLaunchArguments {
  mobileOrigin?: string;
  selection?: Readonly<{ kind: "state-root" | "profile"; path: string }>;
  phase?: CoreLaunchPhase;
}

/** Only the host CLI selects a launch phase. No saved browser state or HTTP
 * payload can select maintenance or bypass normal storage admission. */
export function parseCoreLaunchArguments(input: readonly string[]): Readonly<CoreLaunchArguments> {
  const args = [...input], result: CoreLaunchArguments = {};
  const phaseIndex = args.indexOf("--phase");
  if (phaseIndex !== -1) {
    const phase = args[phaseIndex + 1];
    if (phaseIndex !== args.length - 2 || args.lastIndexOf("--phase") !== phaseIndex ||
        phase !== "storage-maintenance" && phase !== "task3") {
      throw Error("Use --phase storage-maintenance or --phase task3 once, after --profile ABSOLUTE_JSON_FILE.");
    }
    result.phase = phase; args.splice(phaseIndex, 2);
  }
  if (args[0] === "--mobile-core") {
    const origin = args[1], port = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(origin ?? "")?.[1];
    if (!port || Number(port) > 65535) throw Error("Mobile Core requires an explicit IPv4 loopback origin with a valid port.");
    result.mobileOrigin = origin; args.splice(0, 2);
  }
  if (args.length) {
    const [flag, path] = args;
    if (args.length !== 2 || !["--state-root", "--profile"].includes(flag!) || !path || path.startsWith("--")) {
      throw Error("Use --state-root EXISTING_DIRECTORY or --profile ABSOLUTE_JSON_FILE, once.");
    }
    result.selection = Object.freeze({ kind: flag === "--profile" ? "profile" : "state-root", path });
  }
  if (result.phase && result.selection?.kind !== "profile") throw Error("Core launch phase requires --profile ABSOLUTE_JSON_FILE.");
  return Object.freeze(result);
}
