"""The native lifecycle reader binds each probe version to its own exact path."""
import copy
import os
from pathlib import Path
import sys
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import negi_task_owner_lifecycle as lifecycle


@unittest.skipUnless(os.name == "nt", "native lifecycle requires Windows")
class TaskOwnerProbeTest(unittest.TestCase):
    def setUp(self):
        self.identity = {"runId": "probe-test", "configSha256": "a" * 64,
                         "bindingHash": "b" * 64, "claimKey": "claim",
                         "attemptId": "attempt", "intentId": "intent"}
        self.owner = {**self.identity, "schema": "negi-task-execution-owner/3",
                      "id": "12345678-1234-1234-1234-123456789abc", "pid": 1234,
                      "at": "2026-10-13T00:00:00.000Z",
                      "processIdentity": {"platform": "windows", "pid": 1234, "startToken": "123"}}

    def test_legacy_and_compact_paths_remain_version_bound(self):
        for version, leaf in [(1, "job-supervisor-ABC123"), (2, "job-ABC123")]:
            probe = {"schema": f"negi-windows-process-probe/{version}",
                     "relativePath": f"{leaf}/Supervisor.exe", "sha256": "c" * 64}
            owner = {**self.owner, "processProbe": probe}
            self.assertEqual(lifecycle._validate_owner(owner, self.identity), owner)
            wrong = copy.deepcopy(owner)
            wrong["processProbe"]["schema"] = f"negi-windows-process-probe/{3 - version}"
            with self.assertRaises(lifecycle.LifecycleError):
                lifecycle._validate_owner(wrong, self.identity)

    def test_unsafe_unknown_and_unpinned_paths_are_rejected(self):
        probe = {"schema": "negi-windows-process-probe/2",
                 "relativePath": "job-ABC123/Supervisor.exe", "sha256": "c" * 64}
        for change in [{"schema": "negi-windows-process-probe/3"},
                       {"relativePath": "../job-ABC123/Supervisor.exe"},
                       {"relativePath": "job-ABC123/other.exe"}, {"sha256": "invalid"}]:
            with self.subTest(change=change), self.assertRaises(lifecycle.LifecycleError):
                lifecycle._validate_owner({**self.owner, "processProbe": {**probe, **change}}, self.identity)


if __name__ == "__main__":
    unittest.main()
