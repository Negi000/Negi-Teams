// Offline migration check only. Reading a signed intent is never authority to
// repeat a turn, sign a proposal or start an execution.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { verifyOfficialDispatch, verifyOfficialObservation } from "./officialPlanEvidence.ts";
import { task3PlannerBaseline } from "./task3PlannerBaseline.ts";
import { inspectPlannerReferences } from "./task3PlannerTools.ts";
import { readTaskPlannerProposal } from "./taskPlannerProposal.ts";
import { isDeepStrictEqual } from "node:util";
import type { LocalProjectConfiguration } from "./projectConfiguration.ts";
import { planningRequestId, type Task3PlanningRequests } from "./task3PlanningRequests.ts";
import { task3PlannerInput } from "./task3PlannerSourceEvidence.ts";
import { resolveExecutionSettings } from "./executionSettings.ts";
import { officialPlanWorkflow, officialPlanPayload, compareOfficialPlan, type OfficialPlanInput } from "./officialTask3Plan.ts";

function check(value: unknown, reason: string): asserts value {
  if (!value) throw Error("Official planning inspection: " + reason);
}
const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

type Configuration = Pick<LocalProjectConfiguration,"withSavedExecutionSettings">;
type VaultConfiguration = Configuration & {setup:{root:string}};
type Requests = Pick<Task3PlanningRequests,"read"|"observeIntentForRead"|"withStorage">;
export type OfficialPlanFacts = Omit<OfficialPlanInput["task"],"allowedPaths"|"maxAttempts"|"timeLimitMinutes">;

async function readSource(
  configuration: Configuration,
  requests: Requests,
  projectId: string, requestId: string,
  verify?: {facts: OfficialPlanFacts; knowledgeDirectory:string},
) {
  check(planningRequestId.test(requestId), "invalid request");
  const intent = await requests.read(requestId);
  check(intent && intent.requestId === requestId && intent.choice.projectId === projectId, "request mismatch");
  check(!intent.image && !intent.archiveFollowUp, "unsupported attachment or archive");
  // Same lease order as admission. The first read locates the configuration,
  // the second verifies the original signed request inside both guards.
  return configuration.withSavedExecutionSettings(intent.choice,async (saved,current) =>
    requests.withStorage(async () => {
      const observed = await requests.observeIntentForRead(requestId);
      check(observed && isDeepStrictEqual(observed.intent,intent), "request changed");
      check(current.hash === intent.choice.configurationHash && isDeepStrictEqual(saved.source,intent.choice.source),
        "configuration changed");
      const project = current.projects.find(p => p.id === projectId);
      check(project, "project missing");
      const resolved = resolveExecutionSettings(saved.settings,projectId);
      const planner = [...resolved.sources.project,...resolved.sources.global].find(b => b.role.id === resolved.planner.id);
      const profile = planner?.profile;
      check(profile && profile.adapterId === "codex-app-server" && profile.adapterVersion === "negi-codex-adapter.1" &&
        profile.providerId === "openai" && Object.keys(profile.parameters).join() === "effort" &&
        typeof profile.parameters.effort === "string", "planner codec unavailable");
      const original = task3PlannerInput(saved,projectId,intent.text,intent.schema !== "negi-task3-planning-intent/1");
      const { execution } = officialPlanWorkflow({workflow:{projectId,settings:saved.settings}});
      check(execution, "registered workflow required");
      const { allowedPaths, maxAttempts, timeLimitMinutes } = project.preview.settings;
      const scope = { profile_id:project.executionId, allowedPaths, maxAttempts, timeLimitMinutes };
      let baseSha: string | undefined;
      if (verify) {
        const repository = project.preview.settings.repository;
        baseSha = await task3PlannerBaseline(repository);
        const { facts, knowledgeDirectory } = verify;
        const parsed = readTaskPlannerProposal({profile_id:project.executionId,
          task:{...facts,allowedPaths,maxAttempts,timeLimitMinutes,implementationPlan:["pending"]}});
        const expected = parsed.task.references;
        // Do not forward the vault body, local paths or signing key location.
        // Keep the model input bound to the exact approved list, including
        // mandatory and transitive sources omitted by a stale caller.
        const inspected = await inspectPlannerReferences(project.preview.settings,knowledgeDirectory,expected.map(r=>r.id))
          .catch(()=>{throw Error("Official planner: specification inspection unavailable");});
        const actual = inspected.sources.map(({id,version,sha256})=>({id,version,sha256}));
        const ordered = (rows: typeof actual) => [...rows].sort((a,b)=>a.id<b.id ? -1 : a.id>b.id ? 1 : 0);
        check(isDeepStrictEqual(ordered(actual),ordered(expected)), "specification references changed");
        await task3PlannerBaseline(repository,baseSha);
      }
      const binding = { schema:"negi-official-planning-inspection/1", requestId, projectId,
        receiptSha256:observed.receiptSha256, configurationHash:current.hash, settingsHash:execution.settingsHash,
        profileHash:profile.hash, model:profile.model, effort:profile.parameters.effort, inputSha256:sha(original),
        scopeSha256:sha(JSON.stringify(scope)), executionSha256:sha(JSON.stringify(execution)) };
      const inspection = { ...binding, digest:sha(JSON.stringify(binding)), steps:execution.steps.map(s=>s.id),
        inspectionOnly:true as const };
      return { inspection, baseSha, scope, workflow:{projectId,settings:saved.settings}, text:intent.text };
    }));
}

export async function inspectOfficialPlanningRequest(configuration: Configuration, requests: Requests,
  projectId: string, requestId: string) {
  return (await readSource(configuration,requests,projectId,requestId)).inspection;
}

// Host-only preparation. Recheck the registered vault at every preparation
// and comparison. These reads never contact the model or grant publication.
async function prepareSource(configuration: VaultConfiguration, requests: Requests,
  projectId: string, requestId: string, facts: OfficialPlanFacts, cwd: string) {
  const copy = structuredClone(facts);
  check(!["implementationPlan","allowedPaths","maxAttempts","timeLimitMinutes"].some(k=>Object.hasOwn(copy,k)),
    "host fields cannot be supplied");
  const { inspection, baseSha, scope, workflow, text } = await readSource(configuration,requests,projectId,requestId,
    {facts:copy,knowledgeDirectory:join(configuration.setup.root,"knowledge")});
  check(baseSha, "checkout unavailable");
  const { profile_id, ...limits } = scope;
  const input: OfficialPlanInput = { profile_id, cwd, workflow, model:inspection.model, effort:inspection.effort,
    task:{...copy,...limits}, request:{text,inspectionDigest:sha(JSON.stringify(["negi-official-plan-base/1",inspection.digest,baseSha]))} };
  officialPlanPayload(input);
  return {input,inspection,baseSha};
}

export async function prepareOfficialPlanInput(configuration: VaultConfiguration, requests: Requests,
  projectId: string, requestId: string, facts: OfficialPlanFacts, cwd: string): Promise<OfficialPlanInput> {
  return (await prepareSource(configuration,requests,projectId,requestId,facts,cwd)).input;
}

export async function compareOfficialRequestDraft(configuration: VaultConfiguration, requests: Requests,
  projectId: string, requestId: string, facts: OfficialPlanFacts, marker: unknown, preview: unknown) {
  const saved = structuredClone({marker,preview});
  // cwd is local to the ephemeral CLI session and never included in the prompt.
  const input = await prepareOfficialPlanInput(configuration,requests,projectId,requestId,facts,"");
  return { ...compareOfficialPlan(input,saved.marker,saved.preview), inspectionOnly:true as const };
}

// Rebuild the input from signed local sources even when there is no response.
// This is not a claim, release or retry of the original request.
export async function inspectOfficialRequestDispatch(configuration: VaultConfiguration, requests: Requests,
  projectId: string, requestId: string, facts: OfficialPlanFacts, marker: Buffer, fingerprint: string, publicKey: string) {
  check(Buffer.isBuffer(marker) && marker.length <= 16_384, "invalid dispatch record");
  const dispatch = Buffer.from(marker);
  const input = await prepareOfficialPlanInput(configuration,requests,projectId,requestId,facts,"");
  return { ...verifyOfficialDispatch(input,dispatch,fingerprint,publicKey), inspectionOnly:true as const };
}

// An App Server structured answer has no dynamic tool call. Keep a distinct
// source format and never manufacture a call ID or a legacy planner receipt.
// The caller must retain the pin independently of the supplied evidence.
export async function prepareOfficialProposalCandidate(configuration: VaultConfiguration, requests: Requests,
  projectId: string, requestId: string, facts: OfficialPlanFacts, bytes: Buffer, fingerprint: string, marker: Buffer) {
  check(Buffer.isBuffer(bytes) && bytes.length <= 512_000 && Buffer.isBuffer(marker) && marker.length <= 16_384,
    "invalid official planning evidence");
  const original = Buffer.from(bytes), dispatch = Buffer.from(marker);
  const {input,inspection,baseSha} = await prepareSource(configuration,requests,projectId,requestId,facts,"");
  const verified = verifyOfficialObservation(input,original,fingerprint,dispatch);
  check(verified.dispatchVerified, "signed dispatch required");
  // Only the authenticated answer supplies actions. No separately supplied
  // preview, proposed plan, repository path or mutable source object is used.
  const {preview} = JSON.parse(original.toString("utf8")).record;
  const proposal = readTaskPlannerProposal(preview.proposal);
  const argumentsJson = canonicalTaskBindingJson(proposal);
  check(Buffer.byteLength(argumentsJson) <= 20_000, "proposal exceeds planner source limit");
  const source = {
    schema:"negi-official-proposal-candidate/1" as const, diagnosticOnly:true as const,
    projectId, requestId, baseSha, requestReceiptSha256:inspection.receiptSha256,
    configurationHash:inspection.configurationHash, settingsHash:inspection.settingsHash,
    profileHash:inspection.profileHash, inspectionDigest:inspection.digest, inputDigest:verified.digest,
    fingerprint, dispatchSha256:sha(dispatch), observationSha256:sha(original),
    previewSha256:verified.previewSha256, argumentsSha256:sha(argumentsJson),
    planSha256:sha(proposal.task.implementationPlan.join("\n")),
  };
  return {source,argumentsJson,candidateSha256:sha(canonicalTaskBindingJson(source))};
}
