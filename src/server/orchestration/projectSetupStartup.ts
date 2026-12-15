import type { MasterSession } from "../master/session.ts";
import { ResidentMasterToolIsolationHeldError, RESIDENT_MASTER_TOOL_POLICY_HOLD_MESSAGE } from "../master/residentMasterToolPolicy.ts";

export class ProjectSetupMasterStartupError extends Error {
  constructor(cause: unknown) {
    super("Project setup Master startup did not reach ready state", { cause });
    this.name = "ProjectSetupMasterStartupError";
  }
}

/** Only a known host error selects a public message; never expose arbitrary
 * causes, exception text, account values or paths through the setup API. */
export function projectSetupMasterStartupMessage(error: unknown): string | null {
  return error instanceof ProjectSetupMasterStartupError && error.cause instanceof ResidentMasterToolIsolationHeldError
    ? RESIDENT_MASTER_TOOL_POLICY_HOLD_MESSAGE : null;
}

/** MasterSession normally absorbs launch failures and schedules a restart.
 * Initial setup must prove one successful launch before exposing Task authoring. */
export async function startConfirmedSetupMaster(session:MasterSession):Promise<void> {
  await session.start();
  if(session.state!=="idle"){
    const cause = session.startupFailure;
    await session.stop();
    throw new ProjectSetupMasterStartupError(cause);
  }
}
