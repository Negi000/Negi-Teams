import base64
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import negi_archive_runtime as subject


class Placement:
    def __init__(self, present=True):
        self.origins = {"setup": Path("C:/archive-origin/setup")}
        self.present = present
    def exists(self, path):
        return self.present(path) if callable(self.present) else self.present


def state(raw=b"scheduler\n", pending=False, stage_pending=False):
    context = {"turnRoot": "C:/archive-origin/setup/task-state/master-turns", "schedulerPath": "C:/archive-origin/setup/scheduler.jsonl"}
    audit = {"state": "pending" if pending else "clean", "head": {"seq": 3, "sha256": "a" * 64},
             "schedulerSha256": "b" * 64, "missing": ["scheduler"] if pending else []}
    return context, [{"state": "pending" if stage_pending else "clean"}], (None, None, None, None, raw), audit


class RuntimeChunks(unittest.TestCase):
    def test_chunks_use_one_signed_snapshot_and_preserve_complete_bytes(self):
        raw = b"x" * (subject.MAX_CHUNK + 11)
        placement = Placement()
        with patch.object(subject, "conversation_state", return_value=state(raw)) as signed:
            first = subject.runtime_chunk(placement, 0, subject.MAX_CHUNK)
            second = subject.runtime_chunk(placement, subject.MAX_CHUNK, subject.MAX_CHUNK)
            end = subject.runtime_chunk(placement, len(raw), 1)
        self.assertEqual(signed.call_count, 1)
        self.assertEqual(base64.b64decode(first["base64"]) + base64.b64decode(second["base64"]), raw)
        self.assertEqual(end["base64"], "")
        self.assertEqual(first["status"], "authenticated_indexed")
        self.assertEqual(first["schedulerBytes"], len(raw))

    def test_full_original_64mb_bound_and_last_chunk(self):
        raw = b"x" * 64000000
        with patch.object(subject, "conversation_state", return_value=state(raw)):
            result = subject.runtime_chunk(Placement(), 63999999, 8000000)
        self.assertEqual(result["schedulerBytes"], 64000000)
        self.assertEqual(base64.b64decode(result["base64"]), b"x")

    def test_missing_and_legacy_do_not_invoke_or_create_authority(self):
        cases = [(Placement(False), "held_legacy_storage"),
                 (Placement(lambda path: not path.endswith(".negi-runtime-registration.json")), "held_missing_storage")]
        with patch.object(subject, "conversation_state") as signed:
            for placement, expected in cases:
                row = subject.runtime_chunk(placement, 0, 1)
                self.assertEqual(row["status"], expected)
                self.assertIsNone(row["head"])
                self.assertIsNone(row["schedulerSha256"])
                self.assertEqual(row["base64"], "")
        signed.assert_not_called()

    def test_signed_pending_intent_and_stage_pending_remain_held(self):
        for pending, stage_pending in [(True, False), (False, True)]:
            with patch.object(subject, "conversation_state", return_value=state(pending=pending, stage_pending=stage_pending)):
                row = subject.runtime_chunk(Placement(), 0, 8)
            self.assertEqual(row["status"], "held_pending_storage")
            self.assertEqual(row["stagePending"], stage_pending)
            self.assertEqual(row["schedulerMaterialized"], not pending)
            self.assertEqual(row["missingCount"], int(pending))

    def test_invalid_bounds_fail_before_signed_read_and_invalid_offset_fails(self):
        with patch.object(subject, "conversation_state", return_value=state()) as signed:
            for offset, limit in [(True, 1), (0, True), (-1, 1), (64000001, 1), (0, 0), (0, 8000001)]:
                with self.assertRaises(ValueError): subject.runtime_chunk(Placement(), offset, limit)
            signed.assert_not_called()
            with self.assertRaises(ValueError): subject.runtime_chunk(Placement(), 100, 1)

    def test_hmac_or_chain_error_is_not_converted_to_missing_or_cached(self):
        placement = Placement()
        with patch.object(subject, "conversation_state", side_effect=ValueError("invalid HMAC")):
            with self.assertRaisesRegex(ValueError, "HMAC"): subject.runtime_chunk(placement, 0, 1)
        self.assertFalse(hasattr(placement, "runtime_scheduler_snapshot"))


if __name__ == "__main__": unittest.main()
