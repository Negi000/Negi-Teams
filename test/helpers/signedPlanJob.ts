import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
const pair = generateKeyPairSync("rsa",{modulusLength:2048});
export function signedPlanJob(rootCode=0,activeProcesses=0) {
  const identity = {schema:"negi-windows-job/2" as const,id:randomUUID(),rootPid:210,supervisorPid:211,
    helperSha256:"2".repeat(64),publicKey:pair.publicKey.export({format:"der",type:"spki"}).toString("base64")};
  const receipt=Buffer.from(JSON.stringify({...identity,activeProcesses,rootCode,at:"2026-12-22T00:00:00.000Z"}));
  const bytes=Buffer.from(JSON.stringify({schema:"negi-windows-job-exit/1",receipt:receipt.toString("base64"),
    signature:sign("RSA-SHA256",receipt,pair.privateKey).toString("base64")}));
  return {exit:{identity,sha256:createHash("sha256").update(bytes).digest("hex")},jobProof:bytes.toString("base64")};
}
