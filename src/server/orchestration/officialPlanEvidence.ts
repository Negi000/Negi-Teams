// Diagnostic observations only. A one-use host key binds one App Server turn
// and its original Windows Job proof. Trust the independently retained pin.
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { resolveExecutionSettings } from "./executionSettings.ts";
import { officialVersion } from "../backends/officialCli.ts";
import { isProcessTreeIdentity, decodeProcessTreeExitEvidence, type ProcessTreeIdentity } from "../master/windowsProcessTree.ts";
import { officialPlanPayload, compareOfficialPlan, type OfficialPlanInput } from "./officialTask3Plan.ts";

const legacyDomain = "negi-official-plan-observation/1";
const domain = "negi-official-plan-observation/2";
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const payload = (record: unknown, schema = domain) => Buffer.from(schema + "\0" + JSON.stringify(record));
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
  return hash(Buffer.from(JSON.stringify([legacyDomain,"account",digest,accountRef])));
}

type Dispatch = Pick<Observation,"dispatch"|"account"> & {identity:ProcessTreeIdentity; threadId:string};
const dispatchDomain = "negi-official-plan-dispatch/1";
function dispatchPayload(input: OfficialPlanInput, pin: Dispatch) {
  const {dispatch,account,identity,threadId} = pin;
  check(typeof threadId === "string" && threadId.length > 0 && threadId.length <= 256);
  check(isProcessTreeIdentity(identity) && identity.schema === "negi-windows-job/2");
  if (dispatch.digest !== officialPlanPayload(input).digest) throw Error("Official planner: dispatch differs");
  check(typeof dispatch.version === "string" &&
    officialVersion("codex","codex-cli " + dispatch.version) === dispatch.version);
  check(/^[0-9a-f]{64}$/.test(account.binding) && /^[0-9a-f]{64}$/.test(account.enrollmentExitSha256));
  if (input.request) {
    check(input.workflow);
    const {settings,projectId} = input.workflow;
    const {sources,planner} = resolveExecutionSettings(settings,projectId);
    const profile = [...sources.project,...sources.global].find(row=>row.role.id === planner.id)?.profile;
    check(profile && profile.model === input.model && profile.parameters.effort === input.effort &&
      account.binding === observationAccountBinding(profile.accountRef,dispatch.digest));
  }
  return {schema:dispatchDomain,digest:dispatch.digest,version:dispatch.version,threadId,identity,account};
}

function recordedDispatch(input: OfficialPlanInput, record: Observation) {
  const {dispatch,account,exit,preview} = record;
  return dispatchPayload(input,{dispatch,account,identity:exit.identity,threadId:(preview as {threadId:string}).threadId});
}

function validate(input: OfficialPlanInput, record: Observation) {
  const {dispatch,exit,jobProof,preview} = record;
  check(typeof jobProof === "string" && jobProof.length < 100_000);
  const bytes = Buffer.from(jobProof,"base64");
  check(bytes.toString("base64") === jobProof);
  const proof = decodeProcessTreeExitEvidence(bytes,exit.identity);
  check(proof && proof.sha256 === exit.sha256 && proof.receipt.rootCode === 0 && proof.receipt.activeProcesses === 0);
  return compareOfficialPlan(input,dispatch,preview);
}

export function createOfficialObservationSigner() {
  const {publicKey,privateKey} = generateKeyPairSync("ed25519");
  const spki = publicKey.export({format:"der",type:"spki"});
  let used = false;
  let reserved: Buffer | undefined;
  return {
    fingerprint: hash(spki),
    publicKey: spki.toString("base64"),
    // A separate signature domain fixes the job and account before turn/start.
    reserve(input: OfficialPlanInput, pin: Dispatch) {
      check(!used && !reserved);
      const marker = dispatchPayload(input,pin);
      reserved = Buffer.from(JSON.stringify(marker));
      return Buffer.from(JSON.stringify({...marker,fingerprint:hash(spki),
        signature:sign(null,reserved,privateKey).toString("base64")}));
    },
    seal(input: OfficialPlanInput, observation: Observation) {
      check(!used);
      used = true;
      const record = structuredClone(observation);
      check(reserved && reserved.equals(Buffer.from(JSON.stringify(recordedDispatch(input,record)))));
      validate(input,record);
      return Buffer.from(JSON.stringify({schema:domain,publicKey:spki.toString("base64"),record,
        signature:sign(null,payload(record),privateKey).toString("base64")}));
    },
  };
}

function pinnedKey(publicKey: string, fingerprint: string) {
  check(typeof publicKey === "string" && publicKey.length <= 128);
  const spki = Buffer.from(publicKey,"base64");
  check(hash(spki) === fingerprint && spki.toString("base64") === publicKey);
  const key = createPublicKey({format:"der",type:"spki",key:spki});
  check(key.asymmetricKeyType === "ed25519" && key.export({format:"der",type:"spki"}).equals(spki));
  return key;
}

function authenticateDispatch(input: OfficialPlanInput, marker: Buffer, fingerprint: string, key: ReturnType<typeof pinnedKey>) {
  check(Buffer.isBuffer(marker) && marker.length <= 16_384);
  const {digest,version,identity,account,threadId,signature} = JSON.parse(marker.toString("utf8"));
  const expected = dispatchPayload(input,{dispatch:{digest,version},identity,account,threadId});
  check(typeof signature === "string" && marker.equals(Buffer.from(JSON.stringify({...expected,fingerprint,signature}))));
  const raw = Buffer.from(signature,"base64");
  check(raw.toString("base64") === signature && verify(null,Buffer.from(JSON.stringify(expected)),key,raw));
  return expected;
}

// A reservation cannot establish whether turn/start reached the server.
export function verifyOfficialDispatch(input: OfficialPlanInput, marker: Buffer, fingerprint: string, publicKey: string) {
  const {digest} = authenticateDispatch(input,marker,fingerprint,pinnedKey(publicKey,fingerprint));
  return {state:"needs-reconciliation",diagnosticOnly:true,dispatchVerified:true,digest} as const;
}

// Historical diagnostics did not include a marker. The T3 service always
// requires one, while the offline reader can still inspect those old files.
export function verifyOfficialObservation(input: OfficialPlanInput, bytes: Buffer, fingerprint: string, marker?: Buffer) {
  check(bytes.length <= 512_000 && /^[a-f0-9]{64}$/.test(fingerprint));
  const {schema,publicKey,record,signature} = JSON.parse(bytes.toString("utf8"));
  check((schema === domain || schema === legacyDomain) && typeof publicKey === "string" && typeof signature === "string" &&
    bytes.equals(Buffer.from(JSON.stringify({schema,publicKey,record,signature}))));
  const key = pinnedKey(publicKey,fingerprint);
  const signed = Buffer.from(signature,"base64");
  check(signed.toString("base64") === signature && verify(null,payload(record,schema),key,signed));
  const expected = recordedDispatch(input,record);
  check((schema === domain) === (marker !== undefined));
  if (marker !== undefined) {
    const dispatch = authenticateDispatch(input,marker,fingerprint,key);
    check(JSON.stringify(expected) === JSON.stringify(dispatch));
  }
  return {...validate(input,record),dispatchVerified:marker !== undefined,diagnosticOnly:true as const};
}
