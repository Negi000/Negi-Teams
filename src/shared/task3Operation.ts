export const task3OperationLabels = {
  running: "Taskを実行中", stopping: "停止を確認中", reconciling: "保存済みの結果を照合中",
  verifying: "内容と検証結果を照合中", applying: "反映と固定検証を実行中", restoring: "元の状態への復元を実行中",
} as const;
export type Task3OperationView = { schema: "negi-task3-operation/1"; id: string; observedAt: string } & (
  { state: "active"; phase: keyof typeof task3OperationLabels } |
  { state: "idle" | "other-active" | "unavailable" }
);

/** A process-local observation only. Idle is never proof of completion. */
export function task3OperationView(id: string, operation: { id: string; phase: string } | null | undefined): Task3OperationView {
  const base = { schema: "negi-task3-operation/1" as const, id, observedAt: new Date().toISOString() };
  if (operation === undefined) return { ...base, state: "unavailable" };
  if (operation === null) return { ...base, state: "idle" };
  if (operation.id !== id) return { ...base, state: "other-active" };
  if (!Object.hasOwn(task3OperationLabels, operation.phase)) return { ...base, state: "unavailable" };
  return { ...base, state: "active", phase: operation.phase as keyof typeof task3OperationLabels };
}
