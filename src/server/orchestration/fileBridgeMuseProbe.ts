import { randomBytes } from "node:crypto";
import type { ArtifactManifest, ArtifactPackage, TaskContract } from "./fileBridge.ts";

const taskId = "MUSE-PROBE-001";
const projectId = "connectivity-test";
const sourceVersion = "synthetic-v2";
const key = "muse-probe-001-v2";
const jsonPath = "sample.json";
const instructionLabel = "instructions.md";
const jsonLabel = `inputs/${jsonPath}`;

export function museProbeSample() {
  const instructionCode = `NEGI-MD-${randomBytes(16).toString("hex")}`;
  const jsonCode = `NEGI-JSON-${randomBytes(16).toString("hex")}`;
  const files = [
    { path: "sample.md", text: "# Negi-Teams 疎通試験\n\n合成資料です。依頼書とJSONをそれぞれ確認してください。\n" },
    { path: jsonPath, text: JSON.stringify({ probe_id: jsonCode, records: [1, 2] }, null, 2) + "\n" },
  ];
  const task: TaskContract = { schema_version: "negi-file-bridge/1", task_id: taskId, project_id: projectId,
    objective: `依頼書の検証値を報告してください。\n\ninstructions_probe: ${instructionCode}`,
    idempotency_key: key, source_version: sourceVersion, approved_paths: files.map(file => file.path),
    artifact_allowlist: files.map(({ path }) => ({ path, classification: "approved_for_external_analysis", sharing_policy: "private-allowlisted" })) };
  return { task, files };
}

export function isMuseReadProbe(manifest: ArtifactManifest) {
  return manifest.task_id === taskId && manifest.project_id === projectId && manifest.source_version === sourceVersion && manifest.idempotency_key === key;
}

export const museProbeReplyInstructions = `evidence_refs には「${instructionLabel} = 読み取った値」「${jsonLabel} = 読み取った probe_id」を別々の文字列として記載してください。読めなかった資料の値は記載せず、未解決項目に理由を書いてください。`;

type ReadbackState = "matched" | "mismatch" | "not-reported";
export interface MuseProbeReadback { instructions: ReadbackState; json: ReadbackState }

export function museProbeReadback(pkg: ArtifactPackage) {
  const instructionCodes = [...pkg.instructions.toString("utf8").matchAll(/^instructions_probe: (NEGI-MD-[a-f0-9]{32})$/gm)];
  const json = pkg.inputs[pkg.manifest.artifacts.findIndex(item => item.source_path === jsonPath)];
  const jsonCode: unknown = json && JSON.parse(json.toString("utf8"))?.probe_id;
  if (instructionCodes.length !== 1 || typeof jsonCode !== "string" || !/^NEGI-JSON-[a-f0-9]{32}$/.test(jsonCode)) {
    throw new Error("File Bridge: Muse probe sources could not be verified");
  }
  const match = (refs: string[], label: string, expected: string): ReadbackState => {
    const claims = refs.filter(ref => ref.startsWith(`${label} =`));
    if (!claims.length) return "not-reported";
    return claims.length === 1 && claims[0] === `${label} = ${expected}` ? "matched" : "mismatch";
  };
  const instructionCode = instructionCodes[0]![1]!;
  return (refs: string[]): MuseProbeReadback => ({ instructions: match(refs, instructionLabel, instructionCode), json: match(refs, jsonLabel, jsonCode) });
}
