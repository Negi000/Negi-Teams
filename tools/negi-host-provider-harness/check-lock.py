import hashlib
import json
from pathlib import Path
import sys
import tomllib

original, resolved, output = map(Path, sys.argv[1:])
before = tomllib.loads(original.read_text())["package"]
after = tomllib.loads(resolved.read_text())["package"]
remote_before = { (p["name"], p["version"], p["source"]): p for p in before if "source" in p }
remote_after = { (p["name"], p["version"], p["source"]): p for p in after if "source" in p }
assert remote_before == remote_after, "third-party dependency resolution changed"
local_before = {p["name"]: p for p in before if "source" not in p}
local_after = {p["name"]: p for p in after if "source" not in p}
assert local_before.keys() == local_after.keys(), "local dependency set changed"
changed = []
for name, old in local_before.items():
    new = local_after[name]
    if old != new:
        assert old["version"] == "0.0.0" and new["version"] == "0.162.0-alpha.17.2", (name, old["version"], new["version"])
        assert {k: v for k, v in old.items() if k != "version"} == {k: v for k, v in new.items() if k != "version"}, name
        changed.append(name)
record = {"schema": 1, "thirdPartyPackagesPreserved": len(remote_before),
          "localVersionCorrections": len(changed), "dependenciesChanged": False,
          "upstreamLockSha256": hashlib.sha256(original.read_bytes()).hexdigest(),
          "resolvedLockSha256": hashlib.sha256(resolved.read_bytes()).hexdigest()}
output.write_text(json.dumps(record, indent=2) + "\n")
print(json.dumps(record))
