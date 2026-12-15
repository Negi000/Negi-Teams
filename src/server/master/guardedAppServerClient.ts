// Codec composition only. A supplied guard cannot register a runtime, prove an
// account, authorize tools or release the production resident policy hold.
import type { Readable, Writable } from "node:stream";
import { AppServerTransport, AppServerRemoteError } from "./appServerTransport.ts";
import { CodexAppServerClient, assertActiveDynamicCall, type AppServerClientOptions } from "./appServerClient.ts";

export interface AppServerConnectionGuard {
  renew(): Promise<void>;
  assertLive(): void;
  revoke(): void;
}

/** Reuse the ordinary codec and its dynamic call correlation. Fresh checks
 * bracket RPC results and host tool work; synchronous writes also check liveness.
 * The guard is a host-only composition port, never an authority value. */
export function createGuardedAppServerClient(readable: Readable, writable: Writable,
  guard: AppServerConnectionGuard, options: AppServerClientOptions = {}, onInvalid?: () => void) {
  let transport: AppServerTransport | null = null;
  let closed = false, expectedStop = false, invalid: Error | null = null, operations = 0;
  let queuedWrites = 0;
  let writes = Promise.resolve(), probes = Promise.resolve();
  const reason = () => Error("App Server process connection could not be verified; inspect the original outcome");
  const close = (error: Error) => {
    if (closed) return;
    closed = true;
    try { guard.revoke(); } finally { transport?.close(error); }
  };
  const fail = () => {
    const first = invalid === null;
    invalid ??= reason();
    try { close(invalid); } catch { /* Failure cannot prevent original-owner cleanup. */ }
    try { if (first) onInvalid?.(); } catch { /* The process owner retains cleanup authority. */ }
    return invalid;
  };
  const live = () => {
    try { if (closed) throw reason(); guard.assertLive(); }
    catch { throw fail(); }
  };
  const renew = () => {
    // The native connection allows only one challenge in flight. Queue every
    // caller for its own fresh challenge; never cache or coalesce checks.
    const next = probes.then(async () => {
      try { live(); await guard.renew(); live(); }
      catch { throw fail(); }
    });
    probes = next.then(() => {}, () => {}); return next;
  };
  // Serialize only the proof and write, never the wait for an RPC response.
  // A server callback needed by an in-flight request cannot deadlock here.
  // Cached tool replies get a fresh check, not the original callback's proof.
  const enqueue = <T>(write: () => Promise<T>): Promise<T> => {
    if (queuedWrites >= 256) return Promise.reject(fail());
    queuedWrites++;
    const next = writes.then(write).finally(() => { queuedWrites--; });
    writes = next.then(() => {}, () => {}); return next;
  };
  const send = (write: () => void) => {
    operations++;
    void enqueue(async () => { await renew(); live(); write(); }).catch(() => { fail(); }).finally(() => { operations--; });
  };
  const client = CodexAppServerClient.fromConnection(callbacks => {
    transport = new AppServerTransport(readable, writable, {
      timeoutMs: options.transportTimeoutMs,
      onNotification(method, params) { try { live(); callbacks.onNotification(method, params); } catch { fail(); } },
      onServerRequest(id, method, params) { try { live(); callbacks.onServerRequest(id, method, params); } catch { fail(); } },
      onUnknownMessage() { fail(); },
      onClose(error) {
        closed = true;
        try { guard.revoke(); } catch { fail(); }
        if (!expectedStop || operations) fail();
        try { callbacks.onClose(error); } catch { /* Observers cannot skip cleanup. */ }
      },
    });
    return Object.freeze({
      async request(method: string, params: unknown) {
        operations++;
        try {
          const pending = await enqueue(async () => {
            await renew(); live(); return { response: transport!.request(method, params) };
          });
          let result: unknown;
          try { result = await pending.response; }
          catch (error) {
            if (error instanceof AppServerRemoteError) { await renew(); throw error; }
            throw error;
          }
          await renew(); return result;
        } catch (error) { if (error instanceof AppServerRemoteError) throw error; throw fail(); }
        finally { operations--; }
      },
      // The codec sends initialized immediately after its freshly checked
      // initialize result. Preserve that synchronous order before model/list.
      notify(method: string, params: unknown) {
        try { live(); transport!.notify(method, params); } catch { throw fail(); }
      },
      respond(id: string | number, result: unknown) { live(); send(() => transport!.respond(id, result)); },
      rejectServerRequest(id: string | number, code: number, message: string) { live(); send(() => transport!.rejectServerRequest(id, code, message)); },
      close(error: Error = reason()) { if (expectedStop) close(error); else fail(); },
      get pendingCount() { return (transport?.pendingCount ?? 0) + operations; },
    });
  }, { ...options,
    ...(options.onDynamicToolCall ? { onDynamicToolCall: async (call, authority) => {
      operations++;
      try {
        await renew();
        try { assertActiveDynamicCall(authority, call); } catch { throw fail(); }
        try { return await options.onDynamicToolCall!(call, authority); }
        finally { await renew(); }
      } finally { operations--; }
    } } : {}),
  });
  return Object.freeze({ client, renew, failure: () => invalid,
    beginShutdown() { expectedStop = true; },
    processExited() { if (!expectedStop) fail(); },
    close() { if (expectedStop) close(reason()); else fail(); },
  });
}
