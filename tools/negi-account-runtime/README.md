# Isolated account identity runtime

This separate local package retains the existing ABI2 metadata runtime. It uses the frozen v14 Windows x64 host with `--tools [] --verify-account` and the exact ABI3 descriptor. Model turns and all provider registration/dispatch remain disabled.

The installer only validates and exclusively copies an existing local binary; it never downloads or executes it:

```
node scripts/install-isolated-account-runtime.mjs --source <absolute verified local binary>
node scripts/install-isolated-account-runtime.mjs --check
```

The code-owned manifest pins the image and five provenance/license files. Partial or conflicting targets fail closed and are never overwritten. An install/check receipt is diagnostic, not account, Task, registration or execution authority.

The account client additionally requires a server-owned original protected account-reference capability, a canonical isolated credential source, native /3 pin and signed matching termination. Successful real-account/backend finalization and original Task provenance require separate evidence. The runtime has no automatic startup, login, refresh or fallback route. Current-account observations cannot close an old Task.
