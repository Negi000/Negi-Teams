# Selected-account observation in MAIN

The ABI3 package and private client support an existing server-selected credential source. Task execution, registration and settlement remain disabled. A current-account observation cannot establish original dispatch provenance, release capacity, close a Task or trigger a resend.

## User action

Project settings links to `/account-identity`, requiring the `ebi_auth` cookie even on loopback. Opening the page or updating saved state performs local readiness checks only. The **アカウントを照合** button explicitly sends `POST /api/account-identity/observe` with one opaque `selectionRef`. The route requires cookie authentication, matching Origin and bounded JSON. It accepts no path, key, secret, command, endpoint, nonce or raw account identifier. The display JSON excludes process receipts and cannot recreate the private observation brand.

Observation is disabled when unconfigured, held, busy, or after a failed request until state is refreshed. Successful display states that the selected account matched and no Task started. Refresh does not repeat a backend observation.

## Trusted existing configuration

`NEGI_ACCOUNT_REFERENCE_ROOT`, `NEGI_ACCOUNT_REFERENCE_SECRET` and optional `NEGI_ACCOUNT_SOURCE_ROOT` must be supplied outside the project `.env`, with server authentication configured. The reference root must already contain a regular, single-link 32-byte `server-signing-key`, outside the app and known model writable roots. The secret is 32-4096 UTF-8 bytes without controls. All three variables and case aliases are removed from model child environments.

Without a source root the earlier fixture-only private operation remains available to trusted code. With a source root, only this fixed existing layout is opened:

```text
<source root>/selection.json
<source root>/home/auth.json
<source root>/runs/
```

The source root must be canonical and disjoint from the app, reference authority and known model writable roots. Selection has exactly six fields:

```json
{
  "schema": "negi-selected-account-source/1",
  "sourceId": "local-account",
  "version": 1,
  "referenceVersion": "protected-account-v1",
  "authorityRef": "authority-<64 lower-case hex characters>",
  "accountRef": "account-<64 lower-case hex characters>"
}
```

References belong to the original protected authority, not an unprotected profile-approval store. Missing, partial, aliased or invalid configuration holds this feature. Opening it never creates or migrates a key, selection file, credential home or auth file. Actual account configuration and login have not been performed by v18 verification.

## Source and process binding

An opaque source capability captures selection bytes, exact identity/hash/timestamps, root/home/runs/excluded ancestry and credential binding. Its sourceRef is keyed from this private inventory. Observed config/auth/key/ancestry changes permanently invalidate the capability; restoring bytes does not revive it.

An explicit observation creates only a new exclusive `runs/run-<random>/cwd` and sibling `out`. The private client consumes an original prepared-run capability and accepts no launch paths. It uses the fixed ABI3 image and sanitized environment. Native proof3 binds the exact credential source to that process. The backend reference must equal the selected protected reference. Fresh proof/source checks surround RPCs. Matching signed Job0, normal supervisor exit and final package/source checks precede a separate process-local selected-observation brand.

Selected observations have `selectedAccountMatched:true`, `fixtureOnly:false` and `taskProvenance:none`. Existing accountProvenanceVerified/configuredAccountMatched/originalDispatchAccountVerified, registration, execution, closing, settlement and resend flags remain false. The separate schema and brand cannot be substituted into the old Master reconciler. A new Task must prove its own original dispatch process and selected source; a later observation process cannot backfill it.

One lifecycle is shared per protected authority. Reopening a source or switching selected/fixture wrappers cannot bypass busy, closed or termination-unconfirmed state. Shutdown cancels pending admission and waits for owned sessions.

Owned run directories are reclaimed only after no native launch or matching signed Job0 with normal supervisor exit. The Windows cleanup helper opens the original target and all ancestors, verifies exact file identities, denies rename/write sharing, rejects reparse points, and deletes through those same handles. It does not perform pathname recursive deletion. Release is idempotent; uncertain termination or cleanup failure retains the directory and holds further use. Successful positive-result cleanup happens after final output-binding checks, followed by another source/authority check before branding. The helper uses a fixed validated app-owned compilation workspace and sanitized environment.

Source admission reserves three descendant levels within the launcher's 64-directory ancestry bound, so a source root may have at most 61 ancestors including itself and the drive root. Native cleanup supports existing `Runs` casing, extended Windows paths and Unicode via a canonical base64/strict UTF-8 bootstrap. It is bounded to 4,096 entries, 64 recursive levels and 15 seconds. Exceeding a bound can leave a partially removed scratch run and permanently holds the source; it does not revive or retry the run automatically.

The security-bound credential leaf is `home/auth.json`. Other home entries are not part of this binding; the frozen host ignores user/project configuration, skips plugin startup and fixes File credentials, provider, endpoint and no-tool mode in code. This is not a general-purpose Codex-home admission rule for future executable providers.

## Evidence limits

v18 verifies source/build acceptance, synthetic native rejection/cleanup, configuration mutation and desktop/mobile UI. UI success uses a controlled display DTO, not a successful backend observation. The user explicitly held real-account validation on 2026-10-16 while requesting continued implementation. Real credential/backend success, positive branded-result finalization, original Task proof, real repository completion, human/device acceptance and performance gates remain unproven. Egress was not measured. Exact prepared/resume cancellation and actual case-sensitive NTFS siblings remain device cases.

This is controlled-filesystem protection. Legacy dynamic agents remain unsandboxed under the same Windows user. Root exclusions, read handles and Jobs do not provide OS isolation or continuous protection against same-user memory attacks or existing writable mappings.
