// Diagnostic observations only. A one-use host key binds one App Server turn
// and its original Windows Job proof. Trust the independently retained pin.
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { resolveExecutionSettings } from "./executionSettings.ts";
import { officialVersion } from "../backends/officialCli.ts";
import { decodeProcessTreeExitEvidence, type ProcessTreeIdentity } from "../master/windowsProcessTree.ts";
import { compareOfficialPlan, type OfficialPlanInput } from "./officialTask3Plan.ts";

const domain = "negi-official-plan-observation/1";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const payload = (record: unknown) => Buffer.from(domain + "\0" + JSON.stringify(record));
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Official plan evidence unconfirmed");
}
export type Observation = {
  dispatch: {digest: string; version: string};
  preview: unknown;
  exit: {identity: ProcessTreeIdentity; sha256: string};
  jobProof: string;
  account: {binding: string; enrollmentExitSha256: string};
};

// Bind the opaque selected account to this dispatch only. No account identifier
// or enrollment metadata is included in the model input.
export function observationAccountBinding(accountRef: string, digest: string) {
  check(/^account-[0-9a-f]{64}$/.test(accountRef) && /^[0-9a-f]{64}$/.test(digest));
  return hash(Buffer.from(JSON.stringify([domain,"account",digest,accountRef])));
}

function validate(input: OfficialPlanInput, record: Observation) {
  const {dispatch,exit,jobProof,preview} = record;
  check(typeof dispatch.version === "string" &&
    officialVersion("codex","codex-cli " + dispatch.version) === dispatch.version);
  check(typeof jobProof === "string" && jobProof.length < 100_000);
  const bytes = Buffer.from(jobProof,"base64");
  check(bytes.toString("base64") === jobProof);
  const proof = decodeProcessTreeExitEvidence(bytes,exit.identity);
  check(proof && proof.sha256 === exit.sha256 && proof.receipt.rootCode === 0 && proof.receipt.activeProcesses === 0);
  check(/^[0-9a-f]{64}$/.test(record.account.binding) && /^[0-9a-f]{64}$/.test(record.account.enrollmentExitSha256));
  if (input.request) {
    check(input.workflow);
    const {settings,projectId} = input.workflow;
    const {sources,planner} = resolveExecutionSettings(settings,projectId);
    const profile = [...sources.project,...sources.global].find(row=>row.role.id === planner.id)?.profile;
    check(profile && profile.model === input.model && profile.parameters.effort === input.effort &&
      record.account.binding === observationAccountBinding(profile.accountRef,dispatch.digest));
  }
  return compareOfficialPlan(input,dispatch,preview);
}

export function createOfficialObservationSigner() {
  const {publicKey,privateKey} = generateKeyPairSync("ed25519");
  const spki = publicKey.export({format:"der",type:"spki"});
  let used = false;
  return {
    fingerprint: hash(spki),
    seal(input: OfficialPlanInput, observation: Observation) {
      check(!used);
      used = true;
      const record = structuredClone(observation);
      validate(input,record);
      return Buffer.from(JSON.stringify({schema:domain,publicKey:spki.toString("base64"),record,
        signature:sign(null,payload(record),privateKey).toString("base64")}));
    },
  };
}

export function verifyOfficialObservation(input: OfficialPlanInput, bytes: Buffer, fingerprint: string) {
  check(bytes.length <= 512_000 && /^[a-f0-9]{64}$/.test(fingerprint));
  const {schema,publicKey,record,signature} = JSON.parse(bytes.toString("utf8"));
  check(schema === domain && typeof publicKey === "string" && typeof signature === "string" &&
    bytes.equals(Buffer.from(JSON.stringify({schema,publicKey,record,signature}))));
  const spki = Buffer.from(publicKey,"base64"), signed = Buffer.from(signature,"base64");
  check(hash(spki) === fingerprint && spki.toString("base64") === publicKey && signed.toString("base64") === signature);
  const key = createPublicKey({format:"der",type:"spki",key:spki});
  check(key.asymmetricKeyType === "ed25519" && verify(null,payload(record),key,signed));
  return {...validate(input,record),diagnosticOnly:true as const};
}
