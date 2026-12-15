/** Server credentials and authority configuration never belong to model children. */
export const CONTROL_PLANE_ENV = ["EBI_AUTH_TOKEN", "NEGI_REVIEW_CONFIG", "NEGI_TASK_CONFIG", "NEGI_KNOWLEDGE_CONFIG", "NEGI_POLICY_CONFIG", "NEGI_POLICY_SIGNING_SECRET", "NEGI_INTEGRATION_CONFIG", "NEGI_TASK_AUTHORING_CONFIG", "NEGI_SETUP_ROOT", "NEGI_CORE_STATE_ROOT", "NEGI_RESTORE_ARCHIVE", "NEGI_RESTORE_SHA256", "NEGI_MOBILE_ARCHIVE_FOLLOW_UP_ORIGIN", "NEGI_ACCOUNT_REFERENCE_ROOT", "NEGI_ACCOUNT_REFERENCE_SECRET", "NEGI_ACCOUNT_SOURCE_ROOT", "NEGI_ACCOUNT_RUNTIME_ROOT", "NEGI_FILE_BRIDGE_ROOT", "NEGI_FILE_BRIDGE_SOURCE_ROOT", "NEGI_CODEX_CONNECTION_ROOT", "NEGI_CODEX_EXECUTABLE"] as const;
export function withoutControlPlaneEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const denied = new Set<string>(CONTROL_PLANE_ENV);
  return Object.fromEntries(Object.entries(env).filter(([key]) => !denied.has(key.toUpperCase())));
}
