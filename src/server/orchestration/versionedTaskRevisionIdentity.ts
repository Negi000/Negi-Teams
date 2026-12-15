import { createHash } from "node:crypto";
import type { VersionedTaskRevisionContext } from "./versionedTaskRevision.ts";

function id(value: string) {
  const digest = createHash("sha256").update(value).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}
export const revisionValidationPhaseId = (requestId: string, phase: "start" | "result") =>
  id(`negi-task-revision-validation/1\0${requestId}\0${phase}`);
export const revisionAdoptionPhaseId = (requestId: string, phase: "prepared" | "adoption" | "verification") =>
  id(`negi-task-revision-adoption/1\0${requestId}\0${phase}`);
export const revisionCandidateAbandonId = (requestId: string, phase: "human" | "server") =>
  id(`negi-task-revision-candidate-abandon/1\0${requestId}\0${phase}`);
export const revisionPublicationRepairId = (commitRef: string, kind: "review" | "task") =>
  id(`negi-task-revision-publication-repair/1\0${commitRef}\0${kind}`);
/** One immutable winner for an original run and revision, independent of retry. */
export const revisionCommitId = (ctx: VersionedTaskRevisionContext, revision: number) =>
  id(`negi-task-revision-commit/1\0${ctx.config.runId}\0${ctx.configSha256}\0${ctx.config.binding.hash}\0${revision}`);
