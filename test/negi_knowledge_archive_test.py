"""Bounded, authenticated historical Knowledge archive tests."""

import copy
import hashlib
import hmac
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from uuid import uuid4


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))


def _load(name):
    path = SCRIPTS / (name + ".py")
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


vault = _load("negi_vault")
knowledge = _load("negi_knowledge")


def note_text(note_id, status, version, *, approval_ref=None, body="A bounded Lesson.\n"):
    lines = ["---", f"id: {note_id}", "kind: Lesson", "project: negi", "scope: project",
             f"status: {status}", f"version: {version}", "updated: 2026-10-11", "sensitivity: local",
             "verification_status: observed", "title: Archived Lesson", "summary: Signed Lesson",
             "source_refs:", f"  - negi-knowledge:{note_id}", "task_classes:", "  - code",
             "source_versions:", "  - SPEC-ARCHIVE@1:" + "a" * 64, "roles:", "  - sol"]
    if approval_ref is not None:
        lines.append(f"approval_ref: {approval_ref}")
    return "\n".join(lines + ["---", body])


class KnowledgeArchiveTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        base = Path(self.temp.name)
        self.root = base / "Vault"
        (self.root / "10_Projects").mkdir(parents=True)
        (self.root / "40_Lessons").mkdir()
        self.proof = base / "proof"
        self.proof.mkdir()
        self.key = bytes(range(32))
        (self.proof / "server-signing-key").write_bytes(self.key)
        self.lesson_id = "NT-LESSON-" + str(uuid4())
        self.run_id = "archive-run"
        self.origin = json.dumps({"caseId": "case", "feedbackId": "feedback", "artifactSha256": "b" * 64,
                                  "text": "A bounded source", "kind": "bug", "scope": "project"},
                                 ensure_ascii=False, separators=(",", ":"))
        self.fields = json.dumps({"title": "Archived Lesson", "taskClass": "code", "recommendation": "Keep it",
                                  "nonApplicability": "Never", "counterexample": "A contrary case"},
                                 ensure_ascii=False, separators=(",", ":"))

    def tearDown(self):
        self.temp.cleanup()

    def envelope(self, note_id, op, version, previous, *, vault_root=None, request_id=None):
        request_id = request_id or str(uuid4())
        status = {"candidate": "candidate", "revise": "candidate", "activate": "active",
                  "deprecate": "deprecated"}[op]
        content = note_text(note_id, status, version,
                            approval_ref=("user:http-knowledge:" + request_id if status == "active" else None))
        relative = f"40_Lessons/{note_id}.md"
        note = vault.parse_note(content.encode("utf-8"), self.root / relative, relative)
        data = {"domain": "knowledge", "op": op, "vaultRoot": str(vault_root or self.root),
                "noteId": note_id, "notePath": relative, "project": "negi", "previousSha256": previous,
                "content": content, "fields": self.fields, "origin": self.origin, "inputHash": "c" * 64,
                "reason": "retired" if op == "deprecate" else ""}
        receipt = {"schema": "negi-human-review/1", "id": request_id, "at": "2026-10-11T00:00:00.000Z",
                   "source": "authenticated-browser", "action": "operation", "caseId": "knowledge:" + note_id,
                   "runId": self.run_id, "artifactSha256": note.sha256, "verificationRef": None, "data": data}
        signature = hmac.new(self.key, json.dumps(receipt, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                             hashlib.sha256).hexdigest()
        return {"receipt": receipt, "signature": signature}, note

    def write(self, envelope):
        request_id = envelope["receipt"]["id"]
        (self.proof / (request_id + ".json")).write_text(json.dumps(envelope, ensure_ascii=False), encoding="utf-8")

    def chain(self, include_deprecate=False):
        first, candidate = self.envelope(self.lesson_id, "candidate", 1, "0" * 64)
        second, active = self.envelope(self.lesson_id, "activate", 2, candidate.sha256)
        rows = [(first, candidate), (second, active)]
        if include_deprecate:
            third, deprecated = self.envelope(self.lesson_id, "deprecate", 3, active.sha256)
            rows.append((third, deprecated))
        return rows

    def test_historical_active_stays_allowed_after_live_deprecate_and_apply_is_rejected(self):
        rows = self.chain(include_deprecate=True)
        for envelope, _ in rows:
            self.write(envelope)
        live_note = rows[-1][1]
        live = knowledge.KnowledgeAuthority(str(self.proof), self.root)
        self.assertFalse(live.allows(live_note))
        archived = knowledge.KnowledgeAuthority(
            str(self.proof), self.root, envelopes=[rows[0][0], rows[1][0]],
            proof_ref=str(self.proof / "server-signing-key") + "#sha256=" + hashlib.sha256(self.key).hexdigest())
        self.assertTrue(archived.historical)
        self.assertTrue(archived.allows(rows[1][1]))
        before = (self.root / "40_Lessons" / (self.lesson_id + ".md"))
        with self.assertRaisesRegex(vault.VaultError, "適用できない"):
            archived.apply(self.root, rows[1][0]["receipt"]["id"])
        self.assertFalse(before.exists())

    def test_selected_envelopes_keep_full_chain_for_managed_ids_only(self):
        rows = self.chain()
        for envelope, _ in rows:
            self.write(envelope)
        authority = knowledge.KnowledgeAuthority(str(self.proof), self.root)
        selected = authority.selected_envelopes([self.lesson_id, "UNMANAGED", "missing"])
        self.assertEqual([item["receipt"]["id"] for item in selected],
                         [item["receipt"]["id"] for item, _ in rows])
        selected[0]["receipt"]["data"]["op"] = "tampered"
        self.assertEqual(authority.selected_envelopes([self.lesson_id])[0]["receipt"]["data"]["op"], "candidate")

    def test_tamper_duplicate_missing_prefix_wrong_vault_and_key_mismatch_are_rejected(self):
        rows = self.chain()
        cases = {
            "tampered": [copy.deepcopy(rows[0][0]), rows[1][0]],
            "duplicate": [rows[0][0], rows[0][0]],
            "missing": [rows[1][0]],
        }
        cases["tampered"][0]["receipt"]["data"]["content"] += "tampered"
        for name, envelopes in cases.items():
            with self.subTest(name=name), self.assertRaises(vault.VaultError):
                knowledge.KnowledgeAuthority(str(self.proof), self.root, envelopes=envelopes)
        wrong, _ = self.envelope(self.lesson_id, "candidate", 1, "0" * 64, vault_root=self.root.parent / "other")
        with self.assertRaises(vault.VaultError):
            knowledge.KnowledgeAuthority(str(self.proof), self.root, envelopes=[wrong])
        self.write(wrong)
        self.assertEqual(knowledge.KnowledgeAuthority(str(self.proof), self.root).events, {})
        proof_ref = str(self.proof / "server-signing-key") + "#sha256=" + "f" * 64
        with self.assertRaises(vault.VaultError):
            knowledge.KnowledgeAuthority(str(self.proof), self.root, envelopes=[], proof_ref=proof_ref)

    def test_empty_archive_does_not_scan_future_live_receipts(self):
        rows = self.chain()
        for envelope, _ in rows:
            self.write(envelope)
        archive = knowledge.KnowledgeAuthority(str(self.proof), self.root, envelopes=[])
        self.assertTrue(archive.historical)
        self.assertFalse(archive.allows(rows[1][1]))
        self.assertEqual(archive.selected_envelopes([self.lesson_id]), [])


if __name__ == "__main__":
    unittest.main()
