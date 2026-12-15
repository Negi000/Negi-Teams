"""Retained Task context selection, historical reading and current execution gates."""
import hashlib
import hmac
import json
import subprocess
import sys
import uuid
import unittest

import negi_task_compiler_bundle_test as fixture


class TaskKnowledgeSelectionTest(unittest.TestCase):
    def setUp(self):
        self.base = fixture.CompilerBundleTest()
        self.base.setUp()
        self.proofs = self.base.root / "knowledge"
        self.proofs.mkdir()
        self.key = b"K" * 32
        self.assertEqual(len(self.key), 32)
        (self.proofs / "server-signing-key").write_bytes(self.key)
        self.proof_ref = str(self.proofs / "server-signing-key") + "#sha256=" + hashlib.sha256(self.key).hexdigest()
        self.entries = {}

    def tearDown(self):
        self.base.tearDown()

    def lesson(self, note_id=None, op="candidate", task_class="code", source=None, publish=True):
        note_id = note_id or "NT-LESSON-" + str(uuid.uuid4())
        old = self.entries.get(note_id)
        version = old[0] + 1 if old else 1
        source = source or self.base.spec
        source_id = "DISTANT-SOURCE" if source.name == "distant.md" else "NT-SPEC-FIXTURE"
        source_version = old[2] if old else source_id + "@1:" + hashlib.sha256(source.read_bytes()).hexdigest()
        request = str(uuid.uuid4())
        status = {"candidate": "candidate", "activate": "active", "deprecate": "deprecated"}[op]
        fields = {"title": "Bound advice", "taskClass": task_class, "recommendation": "Keep source attribution.",
            "nonApplicability": "Do not apply to creative writing.", "counterexample": "A poem does not need code locations."}
        content = (f'---\nid: "{note_id}"\nkind: Lesson\nproject: fixture\nscope: project\nstatus: {status}\n'
            f'version: {version}\nupdated: 2026-10-11\nsensitivity: local\nrequired: false\n'
            f'task_classes:\n  - {task_class}\nsource_versions:\n  - "{source_version}"\n'
            f'source_refs:\n  - "negi-knowledge:{note_id}"\nroles:\n  - sol\n' +
            (f'approval_ref: user:http-knowledge:{request}\n' if status == "active" else "") +
            '---\nRecommendation: Keep source attribution.\nNon-applicability: creative writing.\nCounterexample: a poem.\n')
        receipt = {"schema": "negi-human-review/1", "id": request, "source": "authenticated-browser", "action": "operation",
            "at": "2026-10-11T00:00:00.000Z", "caseId": "knowledge:" + note_id, "runId": "fixture-knowledge-origin",
            "artifactSha256": hashlib.sha256(content.encode()).hexdigest(), "verificationRef": None,
            "data": {"domain": "knowledge", "op": op, "vaultRoot": str(self.base.vault), "noteId": note_id,
                "notePath": "40_Lessons/" + note_id + ".md", "project": "fixture",
                "previousSha256": hashlib.sha256(old[1].encode()).hexdigest() if old else "0" * 64,
                "content": content, "fields": json.dumps(fields, separators=(",", ":")), "origin": "{}",
                "inputHash": "a" * 64, "reason": "revoke" if op == "deprecate" else ""}}
        signature = hmac.new(self.key, json.dumps(receipt, ensure_ascii=False, separators=(",", ":")).encode(), hashlib.sha256).hexdigest()
        (self.proofs / (request + ".json")).write_text(json.dumps({"receipt": receipt, "signature": signature}), encoding="utf-8")
        self.entries[note_id] = (version, content, source_version)
        if publish:
            path = self.base.vault / "40_Lessons" / (note_id + ".md")
            path.parent.mkdir(exist_ok=True)
            path.write_text(content, encoding="utf-8", newline="\n")
        return note_id

    def activate(self, **options):
        note_id = self.lesson(**options)
        self.lesson(note_id, "activate", **options)
        return note_id

    def require_lesson(self, note_id):
        raw = self.base.content.read_text(encoding="utf-8")
        self.base.content.write_text(raw.replace("  - NT-SPEC-FIXTURE\n", "  - NT-SPEC-FIXTURE\n  - " + note_id + "\n"),
                                     encoding="utf-8", newline="\n")

    def capture(self):
        value = self.base.stage(knowledge_proof_ref=self.proof_ref)
        selection = value.pop("knowledge")
        path = self.base.content.parent / "knowledge.json"
        raw = json.dumps(selection, ensure_ascii=False).encode()
        path.write_bytes(raw)
        reference = str(path) + "#sha256=" + hashlib.sha256(raw).hexdigest()
        self.assertEqual(value, self.base.stage(knowledge_selection_ref=reference))
        return value, selection, reference

    def test_approved_full_lesson_and_required_spec_are_fixed_without_acquiring_future_optional_knowledge(self):
        selected_id = self.activate()
        original, selection, reference = self.capture()
        self.assertIn("Non-applicability: creative writing.", original["context"])
        self.assertIn("Counterexample: a poem.", original["context"])
        self.assertIn("Preserve the required document.", original["context"])
        self.assertEqual([row["id"] for row in selection["lessons"]], [selected_id])
        self.assertEqual(len(selection["receipts"]), 2)
        future = self.activate()
        self.assertNotIn(future, original["context"])
        self.assertEqual(original, self.base.stage(knowledge_selection_ref=reference))
        self.assertEqual(original, self.base.stage(knowledge_selection_ref=reference, historical_knowledge=True))

    def test_pending_and_published_revocation_hold_new_execution_but_not_original_published_reads(self):
        note_id = self.activate()
        self.require_lesson(note_id)
        inspect_args = [sys.executable, str(fixture.SCRIPTS / "negi_task_authoring.py"),
            "--vault", str(self.base.vault), "inspect", "--project", "fixture", "--reference", note_id,
            "--task-class", "code", "--knowledge-proof-ref", self.proof_ref]
        planned = json.loads(subprocess.run(inspect_args, capture_output=True, check=True).stdout)
        self.assertIn(note_id, [source["id"] for source in planned["sources"]])
        original, _, reference = self.capture()
        target = self.base.vault / "80_Tasks" / (fixture.TASK + ".md")
        target.write_bytes(self.base.content.read_bytes())
        self.lesson(note_id, "deprecate", publish=False)
        rejected = subprocess.run(inspect_args, capture_output=True)
        self.assertNotEqual(rejected.returncode, 0)
        self.assertIn("Lessonの適用条件", rejected.stderr.decode("utf-8"))
        with self.assertRaisesRegex(ValueError, "固定選択|適用条件"):
            self.base.stage(knowledge_selection_ref=reference, published=True)
        self.assertEqual(original, self.base.stage(knowledge_selection_ref=reference, historical_knowledge=True, published=True))
        lesson = self.base.vault / "40_Lessons" / (note_id + ".md")
        lesson.write_text(self.entries[note_id][1], encoding="utf-8", newline="\n")
        self.assertEqual(original, self.base.stage(knowledge_selection_ref=reference, historical_knowledge=True, published=True))
        lesson.unlink()  # Exact isolated fixture note; original archive remains.
        self.assertEqual(original, self.base.stage(knowledge_selection_ref=reference, historical_knowledge=True, published=True))

    def test_lesson_source_applicability_is_current_at_execution_and_original_at_historical_read(self):
        distant = self.base.vault / "10_Projects" / "distant.md"
        distant.write_text(fixture.note("DISTANT-SOURCE", "Spec", "Unrelated foundation."), encoding="utf-8", newline="\n")
        self.activate(source=distant)
        original, selection, reference = self.capture()
        self.assertNotIn("DISTANT-SOURCE", selection["contextIds"])
        distant.write_text(fixture.note("DISTANT-SOURCE", "Spec", "Revised foundation."), encoding="utf-8", newline="\n")
        with self.assertRaisesRegex(ValueError, "固定選択|適用条件"):
            self.base.stage(knowledge_selection_ref=reference)
        self.assertEqual(original, self.base.stage(knowledge_selection_ref=reference, historical_knowledge=True))

    def test_empty_selection_does_not_acquire_future_optional_lessons(self):
        original, selection, reference = self.capture()
        self.assertEqual(selection["lessons"], [])
        self.assertEqual(selection["receipts"], [])
        self.activate()
        self.assertEqual(original, self.base.stage(knowledge_selection_ref=reference))
        self.assertEqual(original, self.base.stage(knowledge_selection_ref=reference, historical_knowledge=True))

    def test_inapplicable_optional_lesson_is_omitted_and_required_lesson_holds(self):
        note_id = self.activate(task_class="research")
        original, selected, _ = self.capture()
        self.assertNotIn(note_id, original["context"])
        self.assertEqual(selected["lessons"], [])
        self.require_lesson(note_id)
        with self.assertRaisesRegex(ValueError, "Lessonの適用条件"):
            self.base.stage(knowledge_proof_ref=self.proof_ref)

    def test_artifact_cannot_substitute_archived_note_or_receipt_even_with_a_recomputed_artifact_hash(self):
        self.activate()
        _, selection, _ = self.capture()
        path = self.base.content.parent / "knowledge.json"
        selection["lessons"][0]["content"] += "Forged advice.\n"
        raw = json.dumps(selection).encode()
        path.write_bytes(raw)
        reference = str(path) + "#sha256=" + hashlib.sha256(raw).hexdigest()
        with self.assertRaisesRegex(ValueError, "元承認と選択原文"):
            self.base.stage(knowledge_selection_ref=reference, historical_knowledge=True)


if __name__ == "__main__":
    unittest.main()
