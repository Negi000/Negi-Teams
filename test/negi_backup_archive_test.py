"""Actual Windows publication faults; no model, signature rewrite or repair."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import negi_backup_archive as archive


@unittest.skipUnless(os.name == "nt", "Windows native archive")
class PublicationFaults(unittest.TestCase):
    def fixture(self, root):
        source = root / "settings";source.mkdir();(source / "data.txt").write_bytes(b"original\n")
        request = {"action": "backup", "setupRoot": str(source), "hostTicket": None, "destination": str(root / "backup"),
                   "units": [{"id": "setup", "root": str(source)}], "anchors": [], "dependencies": []}
        return source, request

    def test_gap_mutation_never_reports_success_and_preserves_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory);source, request = self.fixture(root);original = archive.publication
            def change(k, stage, target, handle, expected, raw, markers=None):
                (stage / "units" / "setup" / "data.txt").write_bytes(b"unverified\n")
                return original(k, stage, target, handle, expected, raw, markers)
            with patch.object(archive, "publication", change):
                with self.assertRaisesRegex(ValueError, "published archive content differs"):
                    archive.backup(request)
            self.assertEqual((source / "data.txt").read_bytes(), b"original\n")
            self.assertTrue((root / "backup" / archive.MARKER).is_file(), "failed published archive remains fenced")
            with self.assertRaises(ValueError):archive.inspect({"action": "verify", "archive": str(root / "backup"),
                                                               "sha256": archive.sha((root / "backup" / archive.MANIFEST).read_bytes())})

    def test_native_stage_pin_denies_root_exchange_before_publication(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory);source, request = self.fixture(root);original = archive.publication
            def exchange(k, stage, target, handle, expected, raw, markers=None):
                with self.assertRaises(OSError):stage.rename(root / "stolen-stage")
                return original(k, stage, target, handle, expected, raw, markers)
            with patch.object(archive, "publication", exchange):result = archive.backup(request)
            self.assertEqual(result["sourceUnchanged"], True)
            self.assertEqual((root / "backup" / "units" / "setup" / "data.txt").read_bytes(), b"original\n")
            self.assertFalse((root / "stolen-stage").exists())

    def test_existing_destination_and_crash_before_publish_preserve_pending(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory);source, request = self.fixture(root);original = archive.publication
            def conflict(k, stage, target, handle, expected, raw, markers=None):
                target.mkdir();(target / "keep.txt").write_bytes(b"foreign\n")
                return original(k, stage, target, handle, expected, raw, markers)
            with patch.object(archive, "publication", conflict):
                with self.assertRaisesRegex(ValueError, "destination exists"):
                    archive.backup(request)
            self.assertEqual((root / "backup" / "keep.txt").read_bytes(), b"foreign\n")
            pending = list(root.glob("backup.pending-*"));self.assertEqual(len(pending), 1)
            self.assertEqual((pending[0] / "units" / "setup" / "data.txt").read_bytes(), b"original\n")
            self.assertEqual((source / "data.txt").read_bytes(), b"original\n")


if __name__ == "__main__":unittest.main()
