import { canonicalTaskBindingHash } from "./taskModelBinding.ts";

export const TASK_RESULT_ARTIFACT_PAGE_BYTES = 20_000;
export interface TaskResultArtifactSource {
  reviewId: string; runId: string; objectiveId: string;
  artifactSha256: string; evidenceSha256: string; previousSha256: string | null;
  content: string; verificationSummary: string; limits: string;
  reviewStatus: "awaiting_review" | "accepted" | "revoked"; qualityIssue: boolean;
}
export interface TaskResultArtifactPage extends Omit<TaskResultArtifactSource, "content"> {
  schema: "negi-task-result-artifact-page/1"; sourceSha256: string;
  textOffset: number; totalTextLength: number; nextTextOffset: number | null;
  content: string;
}
function splitsPair(text: string, offset: number): boolean {
  return offset > 0 && offset < text.length &&
    /[\uD800-\uDBFF]/.test(text[offset - 1]!) && /[\uDC00-\uDFFF]/.test(text[offset]!);
}
/** Page an authenticated immutable Review artifact. Mutable review decisions
 * are observations at read time and never change the artifact's cursor pin. */
export function taskResultArtifactPage(source: TaskResultArtifactSource, textOffset = 0,
  expectedSourceSha256?: string): TaskResultArtifactPage {
  if (!Number.isSafeInteger(textOffset) || textOffset < 0 ||
    expectedSourceSha256 !== undefined && !/^[a-f0-9]{64}$/.test(expectedSourceSha256) ||
    textOffset > 0 && !expectedSourceSha256 || textOffset > source.content.length ||
    textOffset > 0 && textOffset === source.content.length || splitsPair(source.content, textOffset))
    throw Error("Result artifact cursor invalid");
  const { content, reviewStatus, qualityIssue, ...pins } = source;
  const sourceSha256 = canonicalTaskBindingHash({ schema: "negi-task-result-artifact-source/1", ...pins });
  if (expectedSourceSha256 && sourceSha256 !== expectedSourceSha256)
    throw Error("Result artifact changed; read the first page again");
  const page = (end: number): TaskResultArtifactPage => ({ schema: "negi-task-result-artifact-page/1", ...pins,
    reviewStatus, qualityIssue, sourceSha256, textOffset, totalTextLength: content.length,
    nextTextOffset: end < content.length ? end : null, content: content.slice(textOffset, end) });
  const fits = (end: number) => Buffer.byteLength(JSON.stringify(page(end))) <= TASK_RESULT_ARTIFACT_PAGE_BYTES;
  if (fits(content.length)) return page(content.length);
  let lo = textOffset, hi = content.length;
  while (lo < hi) {
    const end = Math.ceil((lo + hi) / 2);
    if (fits(end)) lo = end; else hi = end - 1;
  }
  if (splitsPair(content, lo)) lo--;
  if (lo <= textOffset || !fits(lo)) throw Error("Result artifact metadata exceeds page limit");
  return page(lo);
}
