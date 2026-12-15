import { task3ReviewText, type Task3WorktreeDelta } from "./task3WorktreeGit.ts";

export type Task3CheckoutPreview = { path: string; before: string | null; after: string | null }[];
const MAX_FILE_BYTES = 75_000;
const MAX_TEXT_BYTES = 150_000;
const MAX_JSON_BYTES = 200_000;
const MAX_EXPANDED_FILES = 8;

export function task3CheckoutPreviewMissing(delta: readonly Task3WorktreeDelta[], preview: Task3CheckoutPreview) {
  return delta.some((file, index) => file.before && preview[index]?.before === null || file.after && preview[index]?.after === null);
}

/** Derive complete text from the signed delta without rewriting its original artifact.
 * The caller holds the original checkout claim and checks the delta on both sides. */
export async function completeTask3CheckoutPreview(repository: string, checkout: string,
  delta: readonly Task3WorktreeDelta[], preview: Task3CheckoutPreview): Promise<Task3CheckoutPreview> {
  let completed = preview.map(file => ({ ...file }));
  let attempts = 0;
  let remaining = MAX_TEXT_BYTES - completed.reduce((sum, file) =>
    sum + Buffer.byteLength(file.before ?? "") + Buffer.byteLength(file.after ?? ""), 0);
  for (let index = 0; index < delta.length; index++) {
    const file = delta[index]!, previous = completed[index]!;
    const sides = ["before", "after"] as const;
    if (!sides.some(side => file[side] && previous[side] === null)) continue;
    const count = sides.filter(side => file[side]).length;
    const limit = Math.min(MAX_FILE_BYTES, Math.floor(remaining / count));
    if (limit <= 0 || file.after && file.after.size > limit) continue;
    if (attempts++ >= MAX_EXPANDED_FILES) break;
    const text = await task3ReviewText(repository, checkout, file, limit);
    // Unknown/binary baseline bytes consume their full allowance as well.
    remaining -= sides.reduce((sum, side) => sum + (text[side] !== null ? Buffer.byteLength(text[side]!) : file[side] ? limit : 0), 0);
    if (sides.some(side => previous[side] !== null && previous[side] !== text[side]))
      throw Error("stored checkout preview differs from its verified text");
    const candidate = completed.map((row, position) => position === index ? { path: row.path, ...text } : row);
    if (Buffer.byteLength(JSON.stringify(candidate)) <= MAX_JSON_BYTES) completed = candidate;
  }
  return completed;
}
