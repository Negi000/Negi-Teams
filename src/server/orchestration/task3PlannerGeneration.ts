// A selected Task3 planner owns its original signed settings lease across
// startup, provider work, accepted tool callbacks and durable completion.
import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import type { LocalProjectConfiguration, ProjectConfiguration } from "./projectConfiguration.ts";
import type { SavedExecutionSettings } from "./savedProjectConfigurationEvidence.ts";
import { parseExecutionSettingsSource } from "./sourcedExecutionAssignment.ts";
import { resolveExecutionSettings } from "./executionSettings.ts";
import type { Task3PlannerChoice } from "./task3PlannerSourceProvenance.ts";
import type { ModelGenerationTurnScope } from "./runtimeModelGenerations.ts";
import { assertExecutionContractDataBudget } from "./providerExecutionContract.ts";

function check(value: unknown, message: string): asserts value { if (!value) throw Error("Task3 planner generation: " + message); }
/** Called only with projects read from the authenticated configuration history. */
export function sameTask3PlannerProject(previous:ProjectConfiguration["projects"][number],current:ProjectConfiguration["projects"][number]){
  if(previous.id!==current.id)return false;
  if(previous.executionId===current.executionId&&previous.preview.hash===current.preview.hash)return true;
  const before=previous.preview,after=current.preview;
  return before.settings.executable!==after.settings.executable&&isDeepStrictEqual(
    {...before,hash:after.hash,settings:{...before.settings,executable:after.settings.executable}},after);
}
function select(saved: SavedExecutionSettings, current: ProjectConfiguration, projectId: string) {
  const project = current.projects.find(row => row.id === projectId); check(project, "project is not active");
  const resolved = resolveExecutionSettings(saved.settings, projectId), role = resolved.roleDefinitions.find(row => row.id === resolved.planner.id)!;
  const binding = [...resolved.sources.project, ...resolved.sources.global].find(row => row.role.id === role.id)!;
  check(role.access === "read-only", "planning role must be read-only");
  return { project, role, binding, workflow: resolved.workflow, policy: resolved.policy };
}
type Context = { live: boolean; accepting: boolean; saved: SavedExecutionSettings; current: ProjectConfiguration; pending: Set<Promise<unknown>> };
export class Task3PlannerGeneration {
  private readonly context = new AsyncLocalStorage<Context>();
  private busy = false;
  private held = false;
  private releaseFailure: Error | null = null;
  private constructor(private readonly configuration: LocalProjectConfiguration, private readonly choice: Task3PlannerChoice,
    private readonly saved: SavedExecutionSettings, private readonly current: ProjectConfiguration) {}
  static async capture(configuration: LocalProjectConfiguration, input: Task3PlannerChoice) {
    assertExecutionContractDataBudget(input);
    check(input && Object.keys(input).sort().join() === "configurationHash,projectId,source", "choice fields invalid");
    const choice = structuredClone(input); choice.source = parseExecutionSettingsSource(choice.source);
    return configuration.withSavedExecutionSettings(choice, async (saved, current) => {
      select(saved, current, choice.projectId);
      return new Task3PlannerGeneration(configuration, choice, structuredClone(saved), structuredClone(current));
    });
  }
  pin() { return structuredClone({ choice: this.choice, saved: this.saved, current: this.current,
    ...select(this.saved, this.current, this.choice.projectId) }); }
  /** A stopped adapter is insufficient when native settings release failed. */
  assertReleased() { if (this.releaseFailure) throw this.releaseFailure; check(!this.busy, "generation remains active"); }
  private borrow<T>(context: Context, operation: () => Promise<T>): Promise<T> {
    check(context.live, "generation released");
    const result = this.context.run(context, async () => { const value = await operation(); check(context.live, "generation released during callback"); return value; });
    context.pending.add(result); void result.finally(() => context.pending.delete(result)).catch(() => {}); return result;
  }
  /** The signer can borrow only this exact admitted source, and only inside the
   * accepted callback scope. Independent HTTP calls cannot borrow it. */
  async admit<T>(input: Task3PlannerChoice, operation: (saved: SavedExecutionSettings, current: ProjectConfiguration) => Promise<T>): Promise<T> {
    assertExecutionContractDataBudget(input); const requested = structuredClone(input), context = this.context.getStore();
    check(context?.live && isDeepStrictEqual(requested, this.choice), "original source is not admitted in this callback");
    return this.borrow(context, () => operation(structuredClone(context.saved), structuredClone(context.current)));
  }
  async run<T>(operation: (scope: ModelGenerationTurnScope) => Promise<T>): Promise<T> {
    check(!this.held && !this.busy && !this.context.getStore(), "generation busy or release unconfirmed");
    this.busy = true; let context: Context | undefined, released = false;
    type Outcome = { ok: true; value: T } | { ok: false; error: unknown };
    try {
      const result = await this.configuration.withSavedExecutionSettings<Outcome>(this.choice, async (saved, current) => {
        check(isDeepStrictEqual(saved, this.saved) && isDeepStrictEqual(current, this.current), "signed generation changed");
        context = { live: true, accepting: true, saved: structuredClone(saved), current: structuredClone(current), pending: new Set() };
        const admitted = context;
        const scope: ModelGenerationTurnScope = Object.freeze({ run: <R>(run: () => Promise<R>) => {
          check(admitted.live && admitted.accepting, "callback is no longer accepted"); return this.borrow(admitted, run);
        } });
        try { return { ok: true, value: await this.context.run(admitted, () => operation(scope)) }; }
        catch (error) { return { ok: false, error }; }
        finally {
          admitted.accepting = false;
          while (admitted.pending.size) await Promise.allSettled([...admitted.pending]);
          admitted.live = false;
        }
      });
      released = true; if (!result.ok) throw result.error; return result.value;
    } catch (error) {
      if (!released) {
        this.held = true;
        this.releaseFailure = new Error("Task3 planner generation: source lease release unconfirmed", { cause: error });
        throw this.releaseFailure;
      }
      throw error;
    } finally {
      this.busy = false;
    }
  }
}
