import { AsyncLocalStorage } from "node:async_hooks";
import type { LocalProjectConfiguration } from "./projectConfiguration.ts";

// Only the sequential store initializers in the same startup share the settings
// writer. Ordinary approvals, registrations and provider calls never use this.
const opening = new AsyncLocalStorage<{ configuration: LocalProjectConfiguration; active: boolean }>();

export function withTask3StartupStores<T>(configuration: LocalProjectConfiguration, initialize: () => Promise<T>) {
  return configuration.withStableHistory(async () => {
    const scope = { configuration, active: true };
    try { return await opening.run(scope, initialize); }
    finally { scope.active = false; }
  });
}

export function initializeTask3Store<T>(configuration: LocalProjectConfiguration, initialize: () => Promise<T>) {
  const scope = opening.getStore();
  if (scope?.active && scope.configuration === configuration) return initialize();
  return configuration.withStableHistory(initialize);
}
