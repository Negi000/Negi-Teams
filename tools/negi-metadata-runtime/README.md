# Isolated metadata runtime package

This local development package contains a pinned Windows x64 metadata reader.
It is not registered as a model provider. Model turns, account provenance,
original-dispatch matching, Task closure, and the default native launch remain held.
The binary is a `dev-small` build; this is not a release or performance acceptance.

Install an already-built binary explicitly from this application's root:

```powershell
node scripts/install-isolated-metadata-runtime.mjs --source 'C:\absolute\path\to\the\pinned\binary.exe'
node scripts/install-isolated-metadata-runtime.mjs --check
```

The installer performs a local copy only. It does not download or execute the
binary, inspect accounts, or change authentication, settings, or the registry.
It checks the fixed manifest and source bytes before creating a target, creates
`bin/negi-metadata-host.exe` exclusively, flushes/closes it, and reopens it to
verify its bytes. A matching existing payload is verified without writes.
An altered, linked, or partial payload fails closed and is never overwritten or
deleted. A concurrent installer waits at most ten seconds for an exact existing
payload, then verifies it read-only. A failed copy can leave an incomplete target;
a later install refuses it. Installation assumes control of the application
directory; Node ancestry checks are not a Windows filesystem sandbox or a
directory lock. A hostile parent replacement between checks could create an empty
exclusive file through a foreign directory before the closing check rejects it.
The concurrent reader can observe complete bytes before the writer finishes
flush/close; its receipt is not a durable publication proof or launch authority.

To recover an incomplete install, first stop this application's owned metadata
sessions. In the controlled application directory, verify that the exact
`tools/negi-metadata-runtime/bin/negi-metadata-host.exe` is an ordinary single-link
file under canonical, non-linked parents and that it fails the pinned size/hash.
Rename only that exact file to a fresh evidence name in the same `bin` directory
(for example, `negi-metadata-host.partial-20261015.exe`), without replacing an
existing name. Preserve it for diagnosis, then rerun the explicit install command.
Do not remove an entire directory or alter the frozen source binary. There is no
automatic repair or deletion of a caller-provided/pre-existing file.

`manifest.json` is pinned by its complete SHA-256 in both the runtime verifier and
installer. The runtime owns its application location through `import.meta.url`
in the source and compiled layouts. Neither cwd, environment variables, manifest
commands, public options, nor an installation receipt can select another image.
The code separately fixes the image, arguments, protocol ABI, and descriptor.
The manifest and provenance are package evidence, not executable authority.

The opaque session checks canonical ancestry, file identity, single-link files,
size and SHA-256 before launch, after native launch, and again after signed Job0
before issuing a process-local result. Native image and ancestor handles prevent
image writes/deletion and ancestor renames through the root's lifetime and
Job-empty acknowledgment. Manifest content or identity changes, including a
write-and-restore between checks, invalidate the operation. Transient changes to
package evidence are not continuously monitored. The executable's fixed native
measurement, rather than manifest content, authorizes the metadata connection.

Package files are separate from runtime data. The factory only accepts existing,
canonical directories under `.ebi-team/metadata-fixtures/`, with run output
separate from the synthetic history home and Task directory. It does not create,
migrate, or clean a real account home. The supervisor's HOME/APPDATA/TEMP values
point at its owned output directory, and PowerShell module-analysis caching is
disabled. The target receives a separately bound, sanitized environment.

`inspectMetadataRuntimePackage()` reports package readiness only. Its ordinary
object, copies, JSON, and installer receipts cannot mint the private session or
inspection result brand. `registered`, `executionEnabled`, and
`accountProvenanceVerified` remain false; the native default hold remains true.

Pinned build inputs:

| Input | Value |
| --- | --- |
| Upstream | `740e5af33c71225640e0c1c1555c514c2c93ab74` |
| Image SHA-256 | `2505ab604f317a853fb43eddc3bf809077262a41bf48753b0ec7cf23b93e8190` |
| Image size | `275523584` bytes |
| Build profile | `dev-small` |
| Patch SHA-256 | `aedf29c3a952c3b86477890eb010da010ac4f54209de4ccb1184d54f7f0ea6d9` |
| Build lock SHA-256 | `5b11bc0ebc63fbb19d3337c6df4958d9efa5484fbce037aaafea29056a7f5e9f` |
| Source manifest SHA-256 | `95d65caa9d6acbd4f1ed11bb831ad92b37d0f72b617d007b472b5e115bc7ca23` |
| Upstream license SHA-256 | `d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc` |
| Package manifest SHA-256 | `88370dc9285d8b689b77104cf94cddcdf193e54fe49d8dae6a80a9440bbe3b54` |

The 65-entry source manifest and upstream license are preserved in `provenance/`
and are both required, hashed, and checked as ordinary single-link canonical files.
The payload directory is ignored by Git. Reproducible release packaging and
third-party notices remain release work; this source manifest does not prove
account identity, model behavior, complete upstream tests, or production trust.

Rollback uses the exact captured preimage of `appServerProcess.ts` and the status
document. Newly added verifier, installer, tests, and this package can then be
removed individually. Preserve all dirty work, frozen earlier packets, installed
CLI, original R2 state, and real account homes. No rollback should use Git reset
or recursive cleanup of `.ebi-team/`.
