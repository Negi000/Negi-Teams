"""Compare the two deterministic Harness² demos, without model credentials."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def trial(binary: Path, folder: Path, k: int) -> dict:
    subprocess.run(
        [str(binary), "--output", str(folder), "--k", str(k), "--mode", "both"],
        cwd=folder.parent,
        env={"HOME": str(folder.parent), "PATH": str(binary.parent) + os.pathsep + os.defpath,
             "LANG": "C.UTF-8"},
        check=True, timeout=300,
    )
    result = json.loads((folder / "demo.json").read_text())
    if result["done"] != 2 or result["failed"] != 0:
        raise RuntimeError("Incomplete demo")
    return {key: result[key] for key in ("execution_count", "editor_calls")}


if __name__ == "__main__":
    binary = Path(sys.argv[1]).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="negi-harness-") as temp:
        results = {str(k): trial(binary, Path(temp) / str(k), k) for k in (1, 2)}
        results["repeat"] = trial(binary, Path(temp) / "2", 2)
        if any(results["repeat"].values()) or not all(results["1"].values()) or not all(results["2"].values()):
            raise RuntimeError("Unexpected reuse or re-execution")
        print(json.dumps(results))
