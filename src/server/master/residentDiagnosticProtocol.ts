// Owned-stream protocol checks only. A fixture result has no process authority.
import { createHash } from "node:crypto";
import type { Readable, Writable } from "node:stream";
import { AppServerTransport } from "./appServerTransport.ts";
import { windowsLaunchPathIdentity } from "./windowsRootAttestation.ts";
import { RESIDENT_DIAGNOSTIC_PROFILE, requireResidentDiagnostic as require } from "./residentDiagnosticArtifact.ts";
import { isPassiveInitializationNotice } from "./accountIdentityResponse.ts";

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (object(value)) return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  const encoded = JSON.stringify(value);
  require(typeof encoded === "string", "Resident config contains a non-JSON value"); return encoded;
}
function validateConfig(value: unknown, layers: boolean): void {
  require(object(value) && Object.keys(value).sort().join(",") === (layers ? "config,layers,origins" : "config,origins") &&
    object(value.config) && object(value.origins) && Object.keys(value.origins).length === 0 &&
    (!layers || Array.isArray(value.layers) && value.layers.length === 0), "Resident config projection/origins differs");
  const config = value.config;
  require(config.sandbox_mode === "read-only" && config.web_search === "disabled" && config.allow_login_shell === false &&
    config.cli_auth_credentials_store === "file" && config.model === null && config.instructions === null && config.developer_instructions === null,
    "Resident config ceiling differs");
  require(object(config.features) && Object.keys(config.features).length > 0 && Object.values(config.features).every(value => value === false),
    "Resident feature ceiling differs");
  const otel = config.otel;
  require(object(config.analytics) && config.analytics.enabled === false && object(otel) &&
    ["exporter", "trace_exporter", "metrics_exporter"].every(key => otel[key] === "none"), "Resident telemetry ceiling differs");
  // The exact pinned V53 image returns one fixed 30-key projection. Bind all
  // nested keys and values, including every disabled feature, not a subset.
  // SHA-256 of compact recursively key-sorted UTF-8 JSON from its accepted wire.
  require(createHash("sha256").update(canonicalJson(config)).digest("hex") ===
    "f1b78dfb0866b71cf1a190a2e1783458d2954544ed2cd545750831c979114c92", "Resident fixed config projection differs");
}

/** No generic request method, model/account operation or caller-controlled params. */
export class ResidentDiagnosticProtocol {
  #transport: AppServerTransport;
  #failed: Error | null = null;
  #used = false;
  #expectEof = false;
  #disposed = false;
  #bytes = 0;
  #tailBytes = 0;
  #wireBuffer = Buffer.alloc(0);
  #wireId = 1;
  #passiveNotices = 0;
  #countBytes: (chunk: Buffer | string) => void;
  #checkFrameEnd: () => void;
  #streamError = (error: Error) => this.close(error);
  constructor(private readonly readable: Readable, private readonly writable: Writable,
    private readonly home: string, private readonly requestCwd: string, private readonly renew: () => Promise<void>) {
    this.#countBytes = chunk => {
      this.#bytes += Buffer.byteLength(chunk);
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk), newline = bytes.lastIndexOf(10);
      this.#tailBytes = newline < 0 ? this.#tailBytes + bytes.length : bytes.length - newline - 1;
      if (this.#bytes > 2 * 1024 * 1024) this.close(Error("Resident protocol total output exceeded limit"));
      if (this.#failed) return;
      let start = 0;
      while (start < bytes.length) {
        const end = bytes.indexOf(10, start), stop = end < 0 ? bytes.length : end;
        if (this.#wireBuffer.length + stop - start > 262144) { this.close(Error("Resident protocol line exceeded limit")); return; }
        this.#wireBuffer = Buffer.concat([this.#wireBuffer, bytes.subarray(start, stop)]);
        if (end < 0) return;
        try {
          const item: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(this.#wireBuffer));
          require(object(item) && (!Object.hasOwn(item, "jsonrpc") || item.jsonrpc === "2.0"), "Resident response envelope invalid");
          if (Object.hasOwn(item, "method")) {
            // The fixed native host advertises its disabled remote state once.
            // Reuse the exact passive codec; never expose its host/installation metadata.
            require(Object.keys(item).every(key => ["jsonrpc", "method", "params", "emittedAtMs"].includes(key)) &&
              typeof item.emittedAtMs === "number" && Number.isSafeInteger(item.emittedAtMs) && item.emittedAtMs > 0 &&
              typeof item.method === "string" && isPassiveInitializationNotice(item.method, item.params) && ++this.#passiveNotices <= 1,
              "Resident passive initialization notice invalid");
          } else {
            require(Object.keys(item).every(key => ["jsonrpc", "id", "result", "error"].includes(key)) &&
              item.id === this.#wireId && this.#wireId <= 3 && (Object.hasOwn(item, "result") !== Object.hasOwn(item, "error")),
              "Resident response envelope invalid");
            this.#wireId++;
          }
        } catch { this.close(Error("Resident response envelope invalid")); return; }
        this.#wireBuffer = Buffer.alloc(0); start = end + 1;
      }
    };
    this.#checkFrameEnd = () => { if (this.#tailBytes !== 0) this.close(Error("Resident protocol ended with an incomplete frame")); };
    readable.on("data", this.#countBytes);
    readable.on("end", this.#checkFrameEnd);
    readable.on("error", this.#streamError); writable.on("error", this.#streamError);
    this.#transport = new AppServerTransport(readable, writable, {
      timeoutMs: 10_000, maxLineBytes: 262144,
      onServerRequest: () => this.close(Error("Resident diagnostic received a forbidden server request")),
      onNotification: (method, params) => { if (!isPassiveInitializationNotice(method, params)) this.close(Error("Resident diagnostic received an unexpected notification")); },
      onUnknownMessage: () => this.close(Error("Resident diagnostic received an invalid protocol message")),
      onClose: reason => { if (!this.#expectEof || reason.message !== "App Server stream ended; in-flight outcome unknown") this.#failed ??= reason; },
    });
  }
  close(reason = Error("Resident diagnostic protocol closed")): void {
    this.#failed ??= reason;
    this.#transport.close(reason);
  }
  beginShutdown(): void { this.#healthy(); require(!this.#expectEof, "Resident shutdown already requested"); this.#expectEof = true; }
  assertShutdown(): void {
    this.#healthy();
    require(this.#expectEof && this.readable.readableEnded && this.writable.writableFinished && this.#transport.pendingCount === 0,
      "Resident streams did not finish after requested EOF");
  }
  dispose(): void {
    if (this.#disposed) return; this.#disposed = true;
    this.#transport.close(); this.readable.off("data", this.#countBytes); this.readable.off("end", this.#checkFrameEnd);
    this.readable.off("error", this.#streamError); this.writable.off("error", this.#streamError);
  }
  #healthy(): void { if (this.#failed) throw this.#failed; }
  async #request(method: "initialize" | "config/read", params: unknown): Promise<unknown> {
    require(method === "initialize" || method === "config/read", "Resident diagnostic RPC denied");
    this.#healthy(); await this.renew(); this.#healthy();
    const result = await this.#transport.request(method, params);
    this.#healthy(); await this.renew(); this.#healthy(); return result;
  }
  async inspect(): Promise<Readonly<{ projectionVerified: true; configReads: 2; processJobAttested: false }>> {
    require(!this.#used, "Resident diagnostic protocol already consumed"); this.#used = true;
    const deadline = setTimeout(() => this.close(Error("Resident diagnostic protocol deadline elapsed")), 60_000);
    try {
      const initialized = await this.#request("initialize", { clientInfo: { name: "negi_resident_diagnostic", title: "Negi resident diagnostic", version: "0.1.0" }, capabilities: { experimentalApi: true } });
      require(object(initialized) && initialized.userAgent === RESIDENT_DIAGNOSTIC_PROFILE.descriptor && initialized.platformFamily === "windows" &&
        initialized.platformOs === "windows" && typeof initialized.codexHome === "string" &&
        windowsLaunchPathIdentity(initialized.codexHome) === windowsLaunchPathIdentity(this.home), "Resident initialize descriptor/home/platform differs");
      this.#transport.notify("initialized", undefined);
      validateConfig(await this.#request("config/read", { includeLayers: false, cwd: this.requestCwd }), false);
      validateConfig(await this.#request("config/read", { includeLayers: true, cwd: this.requestCwd }), true);
      this.#healthy();
      return Object.freeze({ projectionVerified: true, configReads: 2, processJobAttested: false });
    } catch (error) { this.close(error instanceof Error ? error : Error("Resident protocol failed")); throw error; }
    finally { clearTimeout(deadline); if (this.#failed) this.dispose(); }
  }
}
