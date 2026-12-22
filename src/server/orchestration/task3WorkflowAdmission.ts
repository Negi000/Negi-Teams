import type { TypedTaskExecutionConfig } from "./typedTaskExecutionConfig.ts";
import type { Task3StepRequest } from "./task3Workflow.ts";
import type { Task3PendingStep, Task3WorkflowView } from "./task3WorkflowJournal.ts";
import type { Task3ExecutionAuthority, Task3RegistrationDisplay } from "./task3ExecutionAuthority.ts";

export type Task3Registration = Awaited<ReturnType<Task3ExecutionAuthority["readRegistration"]>>;

/** Transporting these references grants no native launch. A host factory must
 * authenticate both originals and the physical worktree/account source. */
export interface Task3WorkflowDispatch {
  readonly pending: Task3PendingStep;
  readonly admission: Task3WorkflowStepAdmission | undefined;
}

/** Trusted host participant, never supplied by a browser or a model tool.
 * Capacity is claimed before the durable step request. A terminal workflow
 * receipt, rather than Promise settlement, permits releasing the shared slot. */
export interface Task3WorkflowAdmission {
  assertStartConfigured(): void;
  acquire(config: TypedTaskExecutionConfig, stepId: string): Promise<Task3WorkflowStepAdmission | null>;
  readStatus(id: string, readView: (registration: Task3Registration) => Promise<Task3WorkflowView>, display?: Task3RegistrationDisplay): Promise<Task3WorkflowView>;
  status(config: TypedTaskExecutionConfig, view: Task3WorkflowView): Promise<Task3WorkflowView>;
  reconcile(id: string, expectedHash: string, assertWritable: () => void): Promise<void>;
  close(): Promise<void>;
}
export interface Task3WorkflowStepAdmission {
  assertRequest(request: Task3StepRequest): Promise<void>;
  finish(): Promise<void>;
  unknown(): Promise<void>;
}
