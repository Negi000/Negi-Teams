"""Storage allocation collisions and fresh path checks before publication."""

import os
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from negi_storage_bootstrap import Bootstrap


@unittest.skipUnless(os.name == "nt", "native bootstrap requires Windows")
class StorageNamespaceTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="negi-namespace-test-")
        self.directory = Path(self.temp.name).resolve()
        self.assertEqual(self.directory.parent, Path(tempfile.gettempdir()).resolve())
        self.assertTrue(self.directory.name.startswith("negi-namespace-test-"))
        self.registration = {
            "root": str(self.directory / "authority"),
            "turnRoot": str(self.directory / "turns"),
            "schedulerPath": str(self.directory / "scheduler.jsonl"),
            "masterId": "namespace-test",
        }

    def tearDown(self):
        self.temp.cleanup()

    def test_reserved_aliases_and_nested_database_allocation_are_rejected(self):
        suffixes = [
            ".storage-guard-v1.lock", ".bootstrap-v1.json",
            ".bootstrap-v1.json.pending", ".inventory.sqlite3",
            ".inventory.sqlite3-journal", ".inventory.sqlite3-wal",
            ".inventory.sqlite3-shm", ".inventory.sqlite3.recoveries",
            ".inventory.sqlite3.recoveries.pending",
        ]
        for suffix in suffixes:
            for spelling in (suffix, suffix.upper()):
                with self.subTest(spelling=spelling), self.assertRaisesRegex(ValueError, "storage namespace collision"):
                    Bootstrap({**self.registration, "schedulerPath": self.registration["root"] + spelling})
        self.assertEqual(list(self.directory.iterdir()), [])
        allocated = Path(self.registration["root"] + ".inventory.sqlite3")
        allocated.mkdir()
        with self.assertRaisesRegex(ValueError, "storage namespace collision"):
            Bootstrap({**self.registration, "schedulerPath": str(allocated / "scheduler.jsonl")})
        self.assertEqual(list(allocated.iterdir()), [])

    def test_distinct_sibling_prefixes_are_allowed_without_creating_storage(self):
        for leaf in ("authority-next", "authority.inventory.sqlite3-extra", "turns-more"):
            with self.subTest(leaf=leaf):
                value = Bootstrap({**self.registration, "schedulerPath": str(self.directory / leaf)})
                self.assertEqual(value.scheduler.name, leaf)
        self.assertEqual(list(self.directory.iterdir()), [])

    def test_each_construction_rechecks_current_root_type(self):
        Bootstrap(dict(self.registration))
        root = Path(self.registration["root"])
        root.write_bytes(b"foreign file must remain")
        with self.assertRaises(ValueError):
            Bootstrap(dict(self.registration))
        self.assertEqual(root.read_bytes(), b"foreign file must remain")


if __name__ == "__main__":
    unittest.main()
