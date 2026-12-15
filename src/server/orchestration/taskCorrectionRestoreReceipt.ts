// Failed correction restoration is distinct from accepting/applying a result.
// A native application envelope may transport checkpoint references only in a
// scoped store; this receipt records the actual correction-restore semantics.
import { createHash } from "node:crypto";

export interface TaskCorrectionRestoreReceipt {
  schema: "negi-task-correction-restore-receipt/1";
  id: string; at: string; source: "server-task-correction-restore";
  runId: string; configSha256: string; bindingHash: string; requestId: string; operationId: string;
  action: "intent" | "result" | "released";
  data: Record<string, string>;
}
const uuid = (value: unknown) => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const sha = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export function validCorrectionRestoreReceipt(value: TaskCorrectionRestoreReceipt): boolean {
  const fields = value?.action === "intent" ? ["planRef", "confirmationRef", "nativeReadyRef", "nativeIntentRef"] :
    value?.action === "result" ? ["intentRef", "nativeResultRef", "postimageRef", "outcome"] :
    value?.action === "released" ? ["resultRef", "nativeFinishRef"] : null;
  return Boolean(value && fields && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).sort().join() === "action,at,bindingHash,configSha256,data,id,operationId,requestId,runId,schema,source" &&
    value.schema === "negi-task-correction-restore-receipt/1" && value.source === "server-task-correction-restore" &&
    uuid(value.id) && uuid(value.operationId) && uuid(value.requestId) &&
    typeof value.runId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(value.runId) &&
    sha(value.configSha256) && sha(value.bindingHash) && typeof value.at === "string" && Number.isFinite(Date.parse(value.at)) &&
    value.data && typeof value.data === "object" && !Array.isArray(value.data) &&
    Object.keys(value.data).sort().join() === fields.sort().join() &&
    Object.values(value.data).every(text => typeof text === "string" && text.length > 0 && text.length <= 4096 && !/[\0\r\n]/.test(text)) &&
    (value.action !== "result" || ["restored", "candidate-retained"].includes(value.data.outcome)));
}
export function correctionRestorePhaseId(operationId: string,
  phase: "intent" | "result" | "released" | "native-ready" | "native-intent" | "native-result" | "native-finish") {
  if (!uuid(operationId) || !["intent", "result", "released", "native-ready", "native-intent", "native-result", "native-finish"].includes(phase))
    throw Error("Correction restore publication identity invalid");
  const digest = createHash("sha256").update(`negi-task-correction-restore/1\0${operationId}\0${phase}`).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}
