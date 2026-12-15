import { join } from "node:path";
import { decodeProcessTreeExitEvidence, processTreeExitEvidencePath } from "../master/windowsProcessTree.ts";
import type { ArchivedTaskProofReader } from "./archivedTaskProofs.ts";
import type { ReadOnlyArchive } from "./storageArchiveSession.ts";
import { task3StepIdentity, workflowCheck as check } from "./task3Workflow.ts";
import { replayArchivedTask3Workflow, task3WorkflowOriginBytes, task3WorkflowOriginIntentBytes, type ArchivedTask3WorkflowTerminal } from "./task3WorkflowJournal.ts";
import type { TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";

class MissingArchivedJobExit extends Error {}
const exactIdentityPart = (value: unknown): value is string => typeof value === "string" &&
  /^(?:0|[1-9][0-9]{0,19})$/.test(value) && BigInt(value) <= 18_446_744_073_709_551_615n;

export async function readArchivedTask3Workflow(snapshot: ReadOnlyArchive, run: string, config: TypedTaskExecutionConfig,
  proofs: ArchivedTaskProofReader | null) {
  const root = join(run, "workflow"), intent = join(run, "workflow-intent.json"), origin = join(run, "workflow-origin.json");
  const savedIntent = await snapshot.stat(intent), savedOrigin = await snapshot.stat(origin);
  const held = (reason: string) => ({ status: "held_workflow" as const, reason, terminals: [] as ArchivedTask3WorkflowTerminal[] });
  if (savedIntent) check((await snapshot.readFile(intent, 4096)).equals(task3WorkflowOriginIntentBytes(root, config)),
    "archived workflow intent differs");
  if (!proofs || !savedIntent || !savedOrigin) {
    if (!savedIntent && !savedOrigin && !await snapshot.stat(root)) {
      const names = await snapshot.names(run);
      const orphan = names.some(name => name.startsWith("workflow-claim-") || name === "checkout-verification-intent.json") ||
        Boolean(await snapshot.stat(join(config.outputDir, "checkout-review.json")));
      if (!orphan) return { status: "no_workflow_record" as const, terminals: [] as ArchivedTask3WorkflowTerminal[] };
    }
    return held("incomplete_workflow_origin");
  }
  const key = await snapshot.readFile(join(root, "server-signing-key"), 32);
  const originBytes = await snapshot.readFile(origin, 4096);
  const identity = JSON.parse(originBytes.toString("utf8"));
  const exact = identity?.schema === "negi-task3-workflow-origin/2" && exactIdentityPart(identity.dev) && exactIdentityPart(identity.ino);
  const legacy = identity?.schema === "negi-task3-workflow-origin/1" &&
    Number.isInteger(identity.dev) && identity.dev >= 0 && Number.isInteger(identity.ino) && identity.ino >= 0;
  check((exact || legacy) && originBytes.equals(task3WorkflowOriginBytes(root, config, identity, key)), "archived workflow origin differs");
  if (!snapshot.assertOriginalDirectoryIdentity || legacy && (!Number.isSafeInteger(identity.dev) || !Number.isSafeInteger(identity.ino)))
    return held("original_workflow_identity_unavailable");
  await snapshot.assertOriginalDirectoryIdentity(root, { dev: String(identity.dev), ino: String(identity.ino) });
  const allowedClaims = new Set(config.assignment.workflow.steps.map(step => "workflow-claim-" + task3StepIdentity(config, step.id, "claim") + ".json"));
  check((await snapshot.names(run)).every(name => !name.startsWith("workflow-claim-") || allowedClaims.has(name)),
    "foreign archived workflow claim");
  try {
    const replay = await replayArchivedTask3Workflow(root, config, proofs, {
      names: path => snapshot.names(path),
      present: async path => Boolean(await snapshot.stat(path)),
      readArtifact: (path, reference, limit) => snapshot.readArtifact(path, reference, limit),
      async readJobExit(path, job) {
        const evidence = processTreeExitEvidencePath(path, job);
        if (await snapshot.stat(evidence + ".pending") || !await snapshot.stat(evidence)) throw new MissingArchivedJobExit();
        const decoded = decodeProcessTreeExitEvidence(await snapshot.readFile(evidence, 24_000), job);
        check(decoded, "archived workflow Job exit differs");
        return decoded;
      },
    });
    return { status: "verified_workflow_journal" as const, ...replay };
  } catch (error) {
    if (error instanceof MissingArchivedJobExit) return held("original_job_exit_unavailable");
    throw error;
  }
}
