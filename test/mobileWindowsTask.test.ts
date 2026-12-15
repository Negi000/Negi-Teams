import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm, rmdir, writeFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts", "negi-mobile-windows-task.ps1");
const cli = join(root, "scripts", "negi-mobile-queue.ts");
const compiled = join(root, "dist", "server", "server", "mobileQueueCli.js");
const run = promisify(execFile);

test("Windows mobile launch plans are disabled boot tasks with bounded restart and no serialized credentials", { skip: process.platform !== "win32" }, async () => {
  const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const secrets = { NEGI_MOBILE_CORE_TOKEN: "synthetic-core-token", NEGI_MOBILE_WORKER_KEY: "synthetic-worker-key",
    NEGI_MOBILE_TASK_UI_OWNER_KEY: "synthetic-task-ui-key" };
  const generate = async (origin: string, ...args: string[]) => (await promisify(execFile)(powershell,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", script, "-NodeExe", process.execPath, "-CoreOrigin", origin, ...args],
    { windowsHide: true, env: { ...process.env, ...secrets } })).stdout;
  const core = "http://127.0.0.1:8787", relay = "https://relay.example";
  const worker = await generate(core, "-RelayOrigin", relay);
  const extractArguments = (xml: string) => [...(xml.match(/<Arguments>([^<]+)<\/Arguments>/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map(match => match[1]);
  const check = (xml: string) => {
    assert.match(xml, /<BootTrigger>[\s\S]*<Delay>PT30S<\/Delay>[\s\S]*<\/BootTrigger>/);
    assert.match(xml, /<LogonType>Password<\/LogonType>/);
    assert.match(xml, /<RunLevel>LeastPrivilege<\/RunLevel>/);
    assert.match(xml, /<Settings>[\s\S]*<Enabled>false<\/Enabled>/);
    assert.match(xml, /<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/);
    assert.match(xml, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/);
    assert.match(xml, /<RestartOnFailure>[\s\S]*<Interval>PT1M<\/Interval>[\s\S]*<Count>3<\/Count>/);
    assert.match(xml, /<WorkingDirectory>[^<]+<\/WorkingDirectory>/);
    assert.ok(Object.values(secrets).every(secret => !xml.includes(secret)));
  };
  const coreTask = await generate(core, "-Core");
  check(coreTask);
  assert.deepEqual(extractArguments(coreTask), [join(root, "scripts", "start-server.mjs"), "--mobile-core", core]);
  const state = await mkdtemp(join(await realpath(tmpdir()), "negi mobile state "));
  try {
    const pinnedCoreTask = await generate(core, "-Core", "-StateRoot", state);
    check(pinnedCoreTask);
    assert.deepEqual(extractArguments(pinnedCoreTask), [...extractArguments(coreTask), "--state-root", state]);
    await assert.rejects(generate(core, "-Core", "-StateRoot", "relative"), /absolute local Core state directory/);
    await assert.rejects(generate(core, "-Core", "-StateRoot", script), /existing Core state directory/);
  } finally { await rmdir(state); }
  await assert.rejects(generate("http://[::1]:8787", "-Core"), /exact HTTP\(S\) origin|explicit IPv4 loopback origin/);
  await assert.rejects(generate("http://0.0.0.0:8787", "-Core"), /loopback HTTP origin/);
  await assert.rejects(generate("http://127.0.0.1:0", "-Core"), /explicit IPv4 loopback origin/);
  check(worker);
  const entry = existsSync(compiled) ? [compiled] : ["--import", "tsx", cli];
  assert.deepEqual(extractArguments(worker), [...entry, "worker", relay, core]);
  // Plan generation resolves paths, while the runtime validates the actual PEM files.
  const ui = await generate(core, "-TaskUiOrigin", "https://tasks.example", "-ListenPort", "8792", "-CertificatePath", script, "-PrivateKeyPath", cli);
  check(ui);
  assert.deepEqual(extractArguments(ui), [...entry, "task-ui-https", "127.0.0.1", "8792", "https://tasks.example", core, script, cli]);
  await assert.rejects(generate(core, "-RelayOrigin", "http://relay.example:8791"), /loopback HTTP origin/);
  await assert.rejects(generate(core, "-RelayOrigin", core), /must be distinct/);
  await assert.rejects(generate(core, "-RelayOrigin", relay + "/private"), /exact HTTP\(S\) origin/);
});

test("Windows boot credentials stay encrypted and bind a fresh Worker process to its configured endpoints",
  { skip: process.platform !== "win32", timeout: 60_000 }, async () => {
    const parent = await realpath(tmpdir()), dir = await mkdtemp(join(parent, "negi-mobile-credentials-"));
    const credentialFile = join(dir, "worker secrets.dpapi"), corrupt = join(dir, "corrupt.dpapi");
    const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const key = "fixture_worker_" + "a".repeat(32), token = "fixture_core-token";
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NEGI_MOBILE_/i.test(name)));
    let probeRequests = 0, coreRequests = 0, finished!: () => void, failing!: (error: unknown) => void;
    const observed = new Promise<void>((done, fail) => { finished = done; failing = fail; });
    void observed.catch(() => {});
    async function listener(handler: RequestListener) {
      const server = createServer(handler);
      server.listen(0, "127.0.0.1"); await once(server, "listening");
      const address = server.address(); assert.ok(address && typeof address !== "string");
      return { origin: "http://127.0.0.1:" + address.port, close: () => { server.close(); server.closeAllConnections(); } };
    }
    const core = await listener((req, res) => {
      try {
        assert.equal(req.url, "/api/planning/catalog");
        assert.equal(req.headers.cookie, "ebi_auth=" + token); coreRequests++;
        res.writeHead(200, { "X-Negi-Planning-Authority": "a".repeat(64), "Content-Type": "application/json" });
        res.end('{"available":true,"projects":[]}');
      } catch (error) { failing(error); res.writeHead(500); res.end(); }
    });
    const relay = await listener((req, res) => {
      try {
        assert.equal(req.headers.authorization, "Bearer " + key);
        res.setHeader("Content-Type", "application/json");
        if (req.url === "/api/worker/core-probe") {
          probeRequests++;
          res.end('{"ticket":"10000000-0000-4000-8000-000000000001"}');
        } else {
          assert.equal(req.url, "/api/worker/poll");
          res.end('{"command":null,"lookups":[]}'); finished();
        }
      } catch (error) { failing(error); res.writeHead(500); res.end(); }
    });
    const quote = (s: string) => "'" + s.replaceAll("'", "''") + "'";
    const create = `
      $ErrorActionPreference = 'Stop'
      function Read-Host { param([string] $Prompt, [switch] $AsSecureString)
        if (-not $AsSecureString) { throw 'Expected a masked prompt' }
        $value = if ($Prompt.StartsWith('Existing')) { ${quote(token)} } else { ${quote(key)} }
        $secret = [Security.SecureString]::new()
        foreach ($character in $value.ToCharArray()) { $secret.AppendChar($character) }
        $secret.MakeReadOnly()
        $secret
      }
      & ${quote(script)} -SaveCredentials worker -CoreOrigin ${quote(core.origin)} -CredentialOrigin ${quote(relay.origin)} -CredentialFile ${quote(credentialFile)}
    `;
    const save = () => run(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(create, "utf16le").toString("base64")],
      { env, windowsHide: true, timeout: 10_000 });
    try {
      assert.equal((await save()).stdout.trim(), "WINDOWS_MOBILE_CREDENTIALS_SAVED");
      const cipher = await readFile(credentialFile);
      assert.ok(!cipher.includes(token) && !cipher.includes(key));
      await assert.rejects(save(), /credential file already exists/);
      assert.deepEqual(await readFile(credentialFile), cipher);
      const { stdout: xml } = await run(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", script,
        "-NodeExe", process.execPath, "-CoreOrigin", core.origin, "-RelayOrigin", relay.origin, "-CredentialFile", credentialFile],
      { env, windowsHide: true });
      assert.ok(xml.includes(`"--credentials-file" "${credentialFile}"`));
      assert.ok(!xml.includes(token) && !xml.includes(key));
      await writeFile(corrupt, Buffer.from("invalid"));
      const entry = ["--import", "tsx", cli];
      for (const args of [
        ["worker", relay.origin, core.origin, "--credentials-file", corrupt],
        ["worker", relay.origin, "http://127.0.0.1:2", "--credentials-file", credentialFile],
        ["worker", core.origin, relay.origin, "--credentials-file", credentialFile],
        ["task-ui-check", "127.0.0.1", "8792", "https://fixture.invalid", "--credentials-file", credentialFile],
      ]) await assert.rejects(run(process.execPath, [...entry, ...args], { cwd: root, env, windowsHide: true }),
        /Cannot open the Windows credential file/);
      assert.equal(probeRequests + coreRequests, 0);
      const child = spawn(process.execPath, [...entry, "worker", relay.origin, core.origin, "--credentials-file", credentialFile],
        { cwd: root, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      const exited = once(child, "exit"), diagnostics: Buffer[] = [];
      child.stdout.on("data", chunk => diagnostics.push(chunk)); child.stderr.on("data", chunk => diagnostics.push(chunk));
      try {
        await Promise.race([observed, exited.then(([code]) => assert.fail("Worker exited before polling: " + code)),
          new Promise<never>((_, fail) => setTimeout(() => fail(Error("Worker never polled")), 10_000).unref())]);
        assert.equal(probeRequests, 1); assert.equal(coreRequests, 1);
      } finally { child.kill(); await exited; }
      const output = Buffer.concat(diagnostics);
      assert.ok(!output.includes(token) && !output.includes(key));
    } finally {
      relay.close(); core.close();
      assert.ok(dir.startsWith(join(parent, "negi-mobile-credentials-")));
      await rm(dir, { recursive: true, force: true });
    }
  });
