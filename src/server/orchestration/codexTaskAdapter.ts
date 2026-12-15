// Provider-specific serialization only. The caller owns launch, account/catalog
// authentication, admission, stopping, verification and publication. This adapter
// does not retry, authenticate hashes, or publish an arbitrary workflow.
import { createHash } from "node:crypto";
import type { CodexAppServerClient, CodexThreadIdentity } from "../master/appServerClient.ts";
import { canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { CODE_TASK_PERMISSION_POLICY, resolveTaskExecutionPolicy } from "./taskExecutionPolicy.ts";
import { parseProviderInvocation, providerInvocationProfile, createProviderThreadObservation,
  type ProviderInvocation, type ProviderThreadObservation } from "./providerInvocation.ts";
import { parseParameterObservation, type ParameterObservation } from "./providerExecutionContract.ts";

export type CodexTaskAdapterClient = Pick<CodexAppServerClient, "startThread" | "startTurn">;
const same = (left: unknown, right: unknown) => canonicalTaskBindingJson(left) === canonicalTaskBindingJson(right);
function check(condition: unknown, message: string): asserts condition { if (!condition) throw Error("Codex Task adapter: " + message); }
export function codexTaskInvocationOptions(value: ProviderInvocation) {
  const request = parseProviderInvocation(value), profile = providerInvocationProfile(request);
  check(profile.adapterId === "codex-app-server" && profile.adapterVersion === "negi-codex-adapter.1" && profile.providerId === "openai", "adapter route unsupported; no fallback");
  check(profile.capabilityEvidence.accountIdentity === "verified" && profile.capabilityEvidence.inputModalities.includes("text") &&
    profile.capabilityEvidence.executionCapabilities.includes("workspace-write"), "verified account or code capability unavailable");
  const definitions = request.parameterSchema.definitions;
  check(definitions.length <= 1 && definitions.every(definition => definition.name === "effort" && definition.kind === "enum"), "parameter codec unsupported; no fallback");
  const effort = Object.hasOwn(request.parameters, "effort") ? request.parameters.effort : null;
  check(effort === null || typeof effort === "string" && effort.length > 0, "effort value unsupported");
  let policy;
  if (request.binding.schema === "negi-finalized-run-binding/1") policy = resolveTaskExecutionPolicy(request.binding.permissionPolicy);
  else {
    const { policy: requested, roles } = request.binding;
    const role = roles.find(role => role.definition.id === request.roleId)!;
    // This is the existing provider-native code policy, not a promise of native
    // per-tool isolation. Other server policies require another installed codec.
    check(role.definition.access === "workspace-write" && requested.id === CODE_TASK_PERMISSION_POLICY.id && requested.version === 1 &&
      requested.filesystem === "workspace-write" && requested.network === "denied" && requested.humanReview === "required" &&
      requested.verificationRequirements.length > 0 && same(requested.tools, ["provider-native"]), "execution policy codec unsupported; no fallback");
    policy = resolveTaskExecutionPolicy(CODE_TASK_PERMISSION_POLICY);
  }
  return { cwd: request.cwd, model: profile.model, sandbox: policy.sandbox,
    task: { providerId: profile.providerId, effort } };
}
function threadParameters(request: ProviderInvocation, thread: CodexThreadIdentity): ParameterObservation {
  const supportsEffort = request.parameterSchema.definitions.some(definition => definition.name === "effort");
  if (!supportsEffort) check(thread.observedEffort === null || thread.observedEffort === undefined, "unexpected effort observation");
  return parseParameterObservation({ schema: "negi-parameter-observation/1", values: supportsEffort ? {
    effort: typeof thread.observedEffort === "string" ? { state: "reported", value: thread.observedEffort } :
      { state: "unreported", reason: "provider-value-not-reported" },
  } : {} }, request.parameterSchema);
}
export class CodexTaskAdapter {
  private phase: "new" | "thread-pending" | "thread-ready" | "turn-pending" | "turn-started" | "unknown" = "new";
  private threadRequest: ProviderInvocation | null = null;
  private thread: CodexThreadIdentity | null = null;
  private settingsObserved = false;
  constructor(private readonly client: CodexTaskAdapterClient) {}
  async startThread(value: ProviderInvocation): Promise<CodexThreadIdentity> {
    check(this.phase === "new", "thread already attempted; reconciliation required");
    const request = parseProviderInvocation(value); check(request.operation.kind === "thread-start", "thread request required");
    const options = codexTaskInvocationOptions(request), profile = providerInvocationProfile(request);
    this.phase = "thread-pending";
    try {
      const thread = structuredClone(await this.client.startThread(options));
      check(typeof thread.threadId === "string" && thread.threadId.length > 0 && thread.threadId.length <= 200 && !/[\0\r\n]/.test(thread.threadId) && !thread.rerouted &&
        thread.requestedModel === profile.model && thread.resolvedModel === profile.model && thread.modelProvider === profile.providerId,
        "observed thread identity or route differs");
      // Account is checked independently by the caller before observing or
      // starting a turn; no value is copied from requested parameters.
      const parameters = threadParameters(request, thread);
      for (const [name, selected] of Object.entries(request.parameters)) {
        const actual = parameters.values[name];
        check(actual?.state === "reported" && same(actual.value, selected), "specified parameter not observed or differs");
      }
      this.threadRequest = request; this.thread = thread; this.phase = "thread-ready";
      return structuredClone(thread);
    } catch (error) { this.phase = "unknown"; throw error; }
  }
  observeThread(accountRef: string): ProviderThreadObservation {
    this.settingsObserved = false;
    check(this.threadRequest && this.thread && this.phase === "thread-ready", "confirmed thread required");
    const observation = createProviderThreadObservation(this.threadRequest, { threadId: this.thread.threadId, providerId: this.thread.modelProvider,
      model: this.thread.resolvedModel, accountRef, parameters: threadParameters(this.threadRequest, this.thread) });
    this.settingsObserved = true; return observation;
  }
  async startTurn(value: ProviderInvocation, prompt: string): Promise<string> {
    check(this.phase === "thread-ready" && this.threadRequest && this.thread && this.settingsObserved, "turn already attempted or observed settings unavailable");
    const request = parseProviderInvocation(value), original = this.threadRequest;
    check(request.operation.kind === "turn-start" && request.operation.threadId === this.thread.threadId &&
      request.operation.parentRequestHash === original.hash, "turn parent or thread differs");
    const { hash: ignored, operation: ignoredOperation, ...common } = request;
    const { hash: ignoredOriginal, operation: ignoredOriginalOperation, ...originalCommon } = original;
    check(same(common, originalCommon), "turn fixed inputs or attempt scope differs");
    check(typeof prompt === "string" && prompt.length > 0 && createHash("sha256").update(prompt).digest("hex") === request.promptSha256, "turn prompt differs");
    const options = codexTaskInvocationOptions(request);
    this.phase = "turn-pending";
    try {
      const turnId = await this.client.startTurn(prompt, options.task.effort);
      check(typeof turnId === "string" && turnId.length > 0 && turnId.length <= 200 && !/[\0\r\n]/.test(turnId), "turn identity unavailable");
      this.phase = "turn-started"; return turnId;
    } catch (error) { this.phase = "unknown"; throw error; }
  }
}
