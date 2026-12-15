"""Check that local shared memory and Task context read different notes."""

from contextlib import redirect_stdout
import io
import json
import os
from pathlib import Path
import tempfile
import unittest

from negi_vault_test import note_text, vault
from negi_shared_memory import main, read_shared_facts


class SharedMemoryTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.vault = self.root / "Vault"
        self.shared = self.vault / "SharedMemory"
        self.shared.mkdir(parents=True)

    def add(self, path, body):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(body, encoding="utf-8")

    def run_search(self, query):
        result = io.StringIO()
        with redirect_stdout(result):
            self.assertEqual(main(["--vault", str(self.vault), "--project", "negi", "--query", query]), 0)
        return json.loads(result.getvalue())

    def test_shared_search_and_existing_task_pack_do_not_read_private_agent_notes(self):
        self.add(self.vault / "10_Projects" / "spec.md", note_text("NT-SPEC-STABLE", required=True))
        before = vault.source_fingerprint(self.vault)
        pack_before = vault.build_pack(vault.load_notes(self.vault), "negi", "sol", "marker", [], 16000, True)
        self.add(self.shared / "fact.md", note_text("NT-FACT-TEST", kind="Evaluation", body="公開範囲 marker\n"))
        for agent in ("codex", "dots", "muse", "openclaw"):
            self.add(self.root / "PrivateMemory" / agent / "memory.md",
                     note_text("NT-PRIVATE-TEST", sensitivity="private", body="secret-marker\n"))
        results = self.run_search("公開範囲")
        self.assertEqual([row["id"] for row in results], ["NT-FACT-TEST"])
        self.assertEqual(results[0]["sources"], ["user:approved"])
        self.assertEqual(self.run_search("secret-marker"), [])
        self.assertEqual(vault.source_fingerprint(self.vault), before)
        notes = vault.load_notes(self.vault, allow_private=True)
        self.assertEqual(vault.build_pack(notes, "negi", "sol", "marker", [], 16000, True), pack_before)
        self.assertEqual(vault.search_notes(notes, "negi", "secret-marker", allow_private=True), [])

    def test_rejects_private_foreign_draft_and_unsourced_notes_in_shared_folder(self):
        for properties in ({"sensitivity": "private"}, {"project": "other"}, {"status": "draft"}, {"source_refs": ()}):
            with self.subTest(properties=properties):
                self.add(self.shared / "bad.md", note_text("NT-FACT-TEST", kind="Evaluation", **properties))
                with self.assertRaisesRegex(vault.VaultError, "同一プロジェクト"):
                    read_shared_facts(self.vault, "negi")

    def test_rejects_dual_id_even_across_versions(self):
        self.add(self.shared / "old.md", note_text("NT-FACT-TEST", kind="Evaluation"))
        self.add(self.shared / "new.md", note_text("nt-fact-test", kind="Evaluation", version=2))
        with self.assertRaisesRegex(vault.VaultError, "IDが重複"):
            read_shared_facts(self.vault, "negi")

    def test_hard_link_to_private_agent_file_is_rejected(self):
        private = self.root / "PrivateMemory" / "dots" / "memory.md"
        self.add(private, "private bytes which must not be read")
        try:
            os.link(private, self.shared / "alias.md")
        except OSError as error:
            self.skipTest(f"Test volume cannot create a hard link: {error}")
        with self.assertRaisesRegex(vault.VaultError, "通常のファイル"):
            read_shared_facts(self.vault, "negi")


if __name__ == "__main__":
    unittest.main()
