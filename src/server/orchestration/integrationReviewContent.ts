import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { withoutControlPlaneEnv } from "../controlPlaneEnv.ts";
import type { IntegrationSourcePin } from "./integrationReview.ts";
import type { TaskSnapshot } from "./singleTask.ts";
import type { TaskReviewManifest } from "./taskReviewArtifact.ts";

export const MAX_INTEGRATION_REVIEW_FILES = 100;
export const MAX_INTEGRATION_REVIEW_BYTES = 100_000;
export class IntegrationReviewCapacityError extends Error {}
export function integrationReviewPatch(checkout: string): string {
  try {
    return execFileSync("git", ["diff", "--no-ext-diff", "--no-textconv", "--binary", "--no-renames", "HEAD"], {
      cwd: checkout, env: withoutControlPlaneEnv(), encoding: "utf8", windowsHide: true, timeout: 20_000, maxBuffer: 150_000 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOBUFS")
      throw new IntegrationReviewCapacityError("Integration diff exceeds bounded web review preview");
    throw error;
  }
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export function integrationSourcePin(configSha256: string, state: TaskSnapshot, manifest: TaskReviewManifest): IntegrationSourcePin {
  return { runId: state.runId, taskId: state.contract.vaultId, taskVersion: state.contract.version,
    contractSha256: state.contract.sha256, configSha256, manifestSha256: hash(JSON.stringify(manifest)),
    artifactSha256: manifest.review.verifiedArtifactSha256, evidenceSha256: manifest.review.evidenceSha256,
    revision: manifest.revision ?? 0, acceptance: state.contract.acceptance };
}
export async function integrationNewFileSection(root: string, path: string): Promise<string> {
  const filename = join(root, path), entry = await lstat(filename);
  if (!entry.isFile() || entry.isSymbolicLink() || entry.size > 75_000)
    throw new IntegrationReviewCapacityError("Integration new file exceeds bounded web review preview");
  const bytes = await readFile(filename);
  if (bytes.length > 75_000 || bytes.includes(0))
    throw new IntegrationReviewCapacityError("Integration binary or oversized file requires review outside the text preview");
  return `### New file: ${path}\n\n\`\`\`\n${bytes.toString("utf8")}\n\`\`\``;
}
export function renderIntegrationReviewContent(input: { id: string; title: string; baseSha: string;
  pins: IntegrationSourcePin[]; programs: Buffer; changes: string; sections: string[] }): Buffer {
  const acceptance = input.pins.flatMap(pin => pin.acceptance.map(item => `- ${pin.taskId}: ${item}`));
  acceptance.push("- 統合後の差分と元Taskの固定版が一致し、記録された統合検証が成功している。");
  const content = `# ${input.title}\n\nIntegration: ${input.id}\nObjective: 検証済みTaskの統合成果を確認する\nBase SHA: ${input.baseSha}\n\n` +
    `## Acceptance criteria\n\n${acceptance.join("\n")}\n\n## Mechanical verification\n\n${JSON.stringify({ ...JSON.parse(input.programs.toString("utf8")), sourcePins: input.pins }, null, 2)}\n\n` +
    `## Git diff\n\n\`\`\`diff\n${input.changes}\n\`\`\`\n\n${input.sections.join("\n\n")}\n`;
  const bytes = Buffer.from(content);
  if (bytes.length > MAX_INTEGRATION_REVIEW_BYTES)
    throw new IntegrationReviewCapacityError("Integration result exceeds bounded web review preview");
  return bytes;
}
export async function prepareIntegrationReviewContent(input: { id: string; title: string; baseSha: string; checkout: string;
  files: Array<{ path: string }>; pins: IntegrationSourcePin[]; programs: Buffer; changes: string }): Promise<Buffer> {
  const untracked = new Set(execFileSync("git", ["ls-files", "--others", "--exclude-standard", "-z"], {
    cwd: input.checkout, env: withoutControlPlaneEnv(), encoding: "utf8", windowsHide: true, timeout: 20_000,
    maxBuffer: 150_000 }).split("\0").filter(Boolean));
  const sections: string[] = [];
  for (const file of input.files) if (untracked.has(file.path)) sections.push(await integrationNewFileSection(input.checkout, file.path));
  return renderIntegrationReviewContent({ ...input, sections });
}
