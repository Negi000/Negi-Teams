"""Pure contract tests for the one-shot inventory read batch helper."""

from contextlib import contextmanager
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
import negi_inventory_read_batch as batch


class _FakeRuntime:
    events = []
    timeline = []
    result = {"state": "clean", "head": {"seq": 1, "sha256": "a" * 64}}

    def __init__(self, request):
        self.request = request
        self.root = Path(request["root"])
        self.events.append(("runtime-init", request))

    @contextmanager
    def scope(self):
        self.events.append("runtime-scope-open")
        try:
            yield
        finally:
            self.events.append("runtime-scope-close")

    def audit(self, request):
        self.events.append(("runtime-audit", request))
        self.timeline.append("runtime-audit")
        value = self.result
        if isinstance(value, BaseException):
            raise value
        return value


class _FakeMaster:
    events = []
    timeline = []
    result = {"schema": "negi-master-inventory-result/1", "action": "audit", "masterId": "master"}

    def __init__(self, root, master_id, context):
        self.events.append(("master-init", root, master_id, context))

    def audit(self):
        self.events.append("master-audit")
        self.timeline.append("master-audit")
        value = self.result
        if isinstance(value, BaseException):
            raise value
        return value

    def latest_stage(self, request):
        self.events.append(("master-latest", request))
        self.timeline.append("master-latest")
        value = self.result
        if isinstance(value, BaseException):
            raise value
        return value


class InventoryReadBatchTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="negi-inventory-batch-")
        root = Path(self.temp.name).resolve()
        self.request = {
            "schema": batch.SCHEMA,
            "root": str(root),
            "context": {"turnRoot": str(root / "turns"), "schedulerPath": str(root / "scheduler.jsonl")},
            "masterId": "master-1",
            "order": "runtime-stage",
            "stage": {"action": "audit"},
            "storageTicket": {"schema": "opaque-ticket"},
        }
        _FakeRuntime.events = []
        _FakeMaster.events = []
        self.timeline = []
        _FakeRuntime.timeline = self.timeline
        _FakeMaster.timeline = self.timeline
        _FakeRuntime.result = {"state": "clean", "head": {"seq": 1, "sha256": "a" * 64}}
        _FakeMaster.result = {"schema": "negi-master-inventory-result/1", "action": "audit", "masterId": "master-1"}
        self.events = []

    def tearDown(self):
        self.temp.cleanup()

    @contextmanager
    def guard(self, root, ticket=None, create=True):
        self.events.append(("guard-open", root, ticket, create))
        try:
            yield
        finally:
            self.events.append("guard-close")

    def execute(self, request=None):
        with patch.object(batch, "RuntimeInventory", _FakeRuntime), \
                patch.object(batch, "Inventory", _FakeMaster), \
                patch.object(batch, "storage_guard", self.guard):
            return batch.run(request or self.request)

    def test_runtime_stage_uses_one_closed_guard_and_runtime_scope(self):
        result = self.execute()
        self.assertEqual(result["schema"], "negi-inventory-read-batch-result/1")
        self.assertEqual(result["stageRequest"], {"action": "audit"})
        self.assertEqual([event for event in self.events if isinstance(event, tuple) and event[0] == "guard-open"],
                         [("guard-open", Path(self.request["root"]), self.request["storageTicket"], False)])
        self.assertEqual(self.events[-1], "guard-close")
        self.assertEqual(_FakeRuntime.events[0][0], "runtime-init")
        self.assertEqual(_FakeMaster.events, [("master-init", self.request["root"], "master-1", self.request["context"]), "master-audit"])
        self.assertEqual(self.timeline, ["runtime-audit", "master-audit"])
        self.assertEqual(_FakeRuntime.events[1], "runtime-scope-open")
        self.assertEqual(_FakeRuntime.events[2][0], "runtime-audit")
        self.assertEqual(_FakeRuntime.events[3], "runtime-scope-close")

    def test_stage_runtime_latest_stage_receives_exact_selector_and_order(self):
        request = {**self.request, "order": "stage-runtime", "stage": {
            "action": "latestStage", "requestId": "abcdefab-cdef-4abc-8def-abcdefabcdef"}}
        result = self.execute(request)
        self.assertEqual(result["stageRequest"], request["stage"])
        self.assertEqual(_FakeMaster.events[-1], ("master-latest", {
            "action": "latestStage", "root": request["root"], "masterId": request["masterId"],
            "requestId": request["stage"]["requestId"]}))
        self.assertEqual([event for event in _FakeRuntime.events if isinstance(event, tuple) and event[0] == "runtime-audit"],
                         [("runtime-audit", {"action": "audit", "root": request["root"], "context": request["context"]})])
        self.assertEqual(self.timeline, ["master-latest", "runtime-audit"])
        self.assertLess(self.events.index(("guard-open", Path(request["root"]), request["storageTicket"], False)), self.events.index("guard-close"))

    def test_validation_rejects_unknown_schema_order_selector_before_construction(self):
        invalid = [
            {**self.request, "extra": True},
            {**self.request, "schema": "wrong/1"},
            {**self.request, "order": "runtime-runtime"},
            {**self.request, "stage": {"action": "audit", "requestId": "abcdefab-cdef-4abc-8def-abcdefabcdef"}},
            {**self.request, "stage": {"action": "latestStage", "requestId": "not-a-uuid"}},
        ]
        with patch.object(batch, "RuntimeInventory", side_effect=AssertionError("constructor read")), \
                patch.object(batch, "Inventory", side_effect=AssertionError("constructor read")), \
                patch.object(batch, "storage_guard", side_effect=AssertionError("guard read")):
            for request in invalid:
                with self.subTest(request=request), self.assertRaises(ValueError):
                    batch.run(request)

    def test_duplicate_and_nonfinite_input_are_rejected_before_any_read(self):
        duplicate = (json.dumps(self.request, separators=(",", ":"))[:-1] +
                     ',"order":"stage-runtime"}')
        with self.assertRaises(ValueError):
            batch._parse(duplicate.encode("utf-8"))
        with self.assertRaises(ValueError):
            batch._parse(b'{"schema":"negi-inventory-read-batch/1","value":NaN}')
        with self.assertRaises(ValueError):
            batch._parse(b"\xff")
        with self.assertRaises(ValueError):
            batch._parse(b"x" * (batch.MAX_INPUT + 1))

    def test_guard_closes_when_runtime_or_stage_raises(self):
        _FakeRuntime.result = ValueError("runtime failure")
        with self.assertRaisesRegex(ValueError, "runtime failure"):
            self.execute()
        self.assertEqual(self.events[-1], "guard-close")

        self.events.clear()
        _FakeRuntime.result = {"state": "clean"}
        _FakeMaster.result = ValueError("stage failure")
        with self.assertRaisesRegex(ValueError, "stage failure"):
            self.execute()
        self.assertEqual(self.events[-1], "guard-close")

        self.events.clear()
        self.timeline.clear()
        _FakeRuntime.result = {"state": "clean"}
        _FakeMaster.result = ValueError("stage-runtime stage failure")
        request = {**self.request, "order": "stage-runtime", "stage": {
            "action": "latestStage", "requestId": "abcdefab-cdef-4abc-8def-abcdefabcdef"}}
        with self.assertRaisesRegex(ValueError, "stage-runtime stage failure"):
            self.execute(request)
        self.assertEqual(self.timeline, ["master-latest"])
        self.assertNotIn("runtime-audit", self.timeline)
        self.assertEqual(self.events[-1], "guard-close")

    def test_standalone_and_joint_limits_are_enforced(self):
        _FakeRuntime.result = {"payload": "x" * 101}
        with patch.object(batch, "MAX_STANDALONE", 100):
            with self.assertRaisesRegex(ValueError, "standalone result capacity"):
                self.execute()

        _FakeRuntime.result = {"payload": "runtime"}
        _FakeMaster.result = {"payload": "stage"}
        with patch.object(batch, "MAX_JOINT", 100):
            with self.assertRaisesRegex(ValueError, "joint result capacity"):
                self.execute()

    def test_main_failure_diagnostic_does_not_echo_input(self):
        request = json.dumps({"secret": "do-not-echo"}).encode("utf-8")
        stdin = type("Input", (), {"buffer": io.BytesIO(request)})()
        stderr = io.BytesIO()
        stdout = io.BytesIO()
        output = type("Output", (), {"buffer": stdout})()
        with patch.object(batch.sys, "stdin", stdin), patch.object(batch.sys, "stdout", output):
            with self.assertRaises(ValueError):
                batch.main()
        # __main__ owns diagnostic emission; main itself leaves no output on a
        # failed validation and therefore cannot leak request values.
        self.assertEqual(stdout.getvalue(), b"")


if __name__ == "__main__":
    unittest.main()
