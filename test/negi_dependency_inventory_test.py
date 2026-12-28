"""Bounded dependency inventory capture and retained replay checks."""

import hashlib
import json
import subprocess
from pathlib import Path
from unittest.mock import patch
import unittest

import negi_task_compiler_bundle_test as fixture


class DependencyInventoryTest(unittest.TestCase):
    def setUp(self):
        self.base = fixture.CompilerBundleTest()
        self.base.setUp()

    def tearDown(self):
        self.base.tearDown()

    def save_inventory(self, staged):
        path = self.base.root / "dependency-inventory.json"
        raw = fixture.bundle.canonical(staged["dependencyInventory"])
        path.write_bytes(raw)
        return path, str(path) + "#sha256=" + hashlib.sha256(raw).hexdigest()

    def test_saved_preparation_survives_only_byte_identical_compiler_move(self):
        staged = self.base.stage(current=True, capture_dependency_inventory=True)
        _, reference = self.save_inventory(staged)
        self.base.sources = self.base.sources.rename(self.base.root / "next-release")
        with self.assertRaisesRegex(fixture.bundle.BundleError, "current compiler"):
            self.base.stage(current=True, capture_dependency_inventory=True)
        self.assertEqual(staged, self.base.stage(current=True, dependency_inventory_ref=reference))
        path = self.base.sources / fixture.bundle.NAMES[-1]
        path.write_bytes(path.read_bytes() + b"\n")
        with self.assertRaisesRegex(fixture.bundle.BundleError, "current compiler"):
            self.base.stage(current=True, dependency_inventory_ref=reference)

    def test_full_universe_and_required_closure_are_attested(self):
        derived = self.base.vault / "85_Derived" / "derived.md"
        archive = self.base.vault / "90_Archive" / "archive.md"
        private = self.base.vault / "10_Projects" / "private.md"
        foreign = self.base.vault / "10_Projects" / "foreign.md"
        for path, content in (
                (derived, fixture.note("DERIVED-ROW", "Spec", "derived")),
                (archive, fixture.note("ARCHIVE-ROW", "Spec", "archive")),
                (private, fixture.note("PRIVATE-ROW", "Spec", "private").replace("sensitivity: local", "sensitivity: private")),
                (foreign, fixture.note("FOREIGN-ROW", "Spec", "foreign").replace("project: fixture", "project: other"))):
            path.parent.mkdir(exist_ok=True)
            path.write_text(content, encoding="utf-8", newline="\n")
        inactive = self.base.vault / "10_Projects" / "inactive.md"
        inactive.write_text(fixture.note("INACTIVE-ROW", "Spec", "inactive").replace("status: active", "status: draft"),
                            encoding="utf-8", newline="\n")

        staged = self.base.stage(capture_dependency_inventory=True)
        inventory = staged["dependencyInventory"]
        ids = {row["id"] for row in inventory["currentRows"]}
        self.assertTrue({"DERIVED-ROW", "ARCHIVE-ROW", "PRIVATE-ROW", "FOREIGN-ROW", "INACTIVE-ROW"} <= ids)
        self.assertEqual(inventory["task"]["requiredIds"], [fixture.TASK.casefold()])
        self.assertEqual([row["id"] for row in inventory["closure"]],
                         [row["id"] for row in staged["source"]["sourceNotes"]])
        self.assertEqual(inventory["schema"], "negi-task-dependency-inventory/1")
        self.assertEqual(staged["authority"]["schema"], "negi-task-staging-authority/2")
        self.assertLessEqual(len(fixture.bundle.canonical(inventory)), 400_000)

    def test_nested_unicode_sources_preserve_capture_and_replay_without_path_aliases(self):
        nested = self.base.vault / "10_Projects" / "sub" / "必須 仕様.md"
        nested.parent.mkdir()
        self.base.spec.rename(nested)
        unused = self.base.vault / "30_Patterns" / "sub" / "未使用.md"
        unused.parent.mkdir(parents=True)
        unused.write_text(fixture.note("UNUSED-NESTED", "Pattern", "unrelated")
                          .replace("status: active", "status: draft"), encoding="utf-8", newline="\n")
        staged = self.base.stage(capture_dependency_inventory=True)
        _, reference = self.save_inventory(staged)
        self.assertEqual(staged, self.base.stage(dependency_inventory_ref=reference, current=True))
        inventory = staged["dependencyInventory"]
        path = nested.relative_to(self.base.vault).as_posix()
        self.assertIn(path, [row["path"] for row in inventory["currentRows"]])
        self.assertIn(path, [row["path"] for row in inventory["effectiveRows"]])
        self.assertIn(path, [row["path"] for row in inventory["closure"]])
        self.assertIn(path, [row["path"] for row in inventory["contextSources"]])
        for alias in ("10_Projects/../spec.md", "10_Projects//spec.md", "10_Projects/./spec.md",
                      "/10_Projects/spec.md", "10_Projects\\spec.md", "10_Projects/C:spec.md"):
            changed = json.loads(fixture.bundle.canonical(inventory))
            next(row for row in changed["currentRows"] if row["id"] == "NT-SPEC-FIXTURE")["path"] = alias
            _, changed_ref = self.save_inventory({"dependencyInventory": changed})
            with self.subTest(alias=alias), self.assertRaisesRegex(ValueError, "rowの識別子"):
                self.base.stage(dependency_inventory_ref=changed_ref)

    def test_nested_unmanaged_knowledge_is_fixed_before_inventory_capture_and_replay(self):
        lesson = self.base.vault / "40_Lessons" / "共有 知識" / "補助.md"
        lesson.parent.mkdir(parents=True)
        lesson.write_text(fixture.note("UNMANAGED-NESTED", "Lesson", "One approved document advice.",
                                       "roles:\n  - sol\n"), encoding="utf-8", newline="\n")
        proofs = self.base.root / "knowledge"
        proofs.mkdir()
        key = b"K" * 32
        key_path = proofs / "server-signing-key"
        key_path.write_bytes(key)
        proof_ref = str(key_path) + "#sha256=" + hashlib.sha256(key).hexdigest()
        opened = self.base.stage(knowledge_proof_ref=proof_ref)
        selection = opened.pop("knowledge")
        self.assertEqual([row["path"] for row in selection["lessons"]], ["40_Lessons/共有 知識/補助.md"])
        path = self.base.root / "knowledge.json"
        raw = json.dumps(selection, ensure_ascii=False).encode("utf-8")
        path.write_bytes(raw)
        selected_ref = str(path) + "#sha256=" + hashlib.sha256(raw).hexdigest()
        self.assertEqual(opened, self.base.stage(knowledge_selection_ref=selected_ref))
        captured = self.base.stage(knowledge_selection_ref=selected_ref, capture_dependency_inventory=True)
        _, pin = self.save_inventory(captured)
        self.assertEqual(captured, self.base.stage(knowledge_selection_ref=selected_ref, dependency_inventory_ref=pin, current=True))
        self.assertEqual(captured, self.base.stage(knowledge_selection_ref=selected_ref, dependency_inventory_ref=pin, historical_knowledge=True))
        for alias in ("40_Lessons/../補助.md", "40_Lessons//補助.md", "40_Lessons\\補助.md"):
            changed = json.loads(raw)
            changed["lessons"][0]["path"] = alias
            bytes_changed = json.dumps(changed, ensure_ascii=False).encode("utf-8")
            path.write_bytes(bytes_changed)
            changed_ref = str(path) + "#sha256=" + hashlib.sha256(bytes_changed).hexdigest()
            with self.subTest(alias=alias), self.assertRaisesRegex(ValueError, "Knowledge元原文の形式"):
                self.base.stage(knowledge_selection_ref=changed_ref)

    def test_inventory_ipc_bound_preserves_legacy_bound_and_refuses_oversized_reply(self):
        # IPC transport only; downstream checks still authenticate every artifact.
        payload = {"source": "s" * 150_000, "context": "c" * 14_000,
                   "dependencyInventory": "i" * 399_000}
        raw = json.dumps(payload).encode("utf-8")
        self.assertGreater(len(raw), 500_000)
        command = (self.base.ref, self.base.vault, self.base.content, "fixture", fixture.REQUEST)
        completed = subprocess.CompletedProcess([], 0, stdout=raw, stderr=b"")
        with patch.object(fixture.bundle.subprocess, "run", return_value=completed):
            self.assertEqual(fixture.bundle.stage_bound(*command, capture_dependency_inventory=True), payload)
            with self.assertRaisesRegex(ValueError, "output oversized"):
                fixture.bundle.stage_bound(*command)
        oversized = subprocess.CompletedProcess([], 0, stdout=b"x" * 3_000_001, stderr=b"")
        with patch.object(fixture.bundle.subprocess, "run", return_value=oversized):
            with self.assertRaisesRegex(ValueError, "output oversized"):
                fixture.bundle.stage_bound(*command, capture_dependency_inventory=True)

    def test_required_private_and_reached_foreign_dependency_are_rejected(self):
        private = self.base.vault / "10_Projects" / "required-private.md"
        private.write_text(fixture.note("PRIVATE-REQUIRED", "Spec", "private", "required: true\n")
                           .replace("sensitivity: local", "sensitivity: private"), encoding="utf-8", newline="\n")
        with self.assertRaisesRegex(ValueError, "必須private"):
            self.base.stage(capture_dependency_inventory=True)

        private.unlink()
        foreign = self.base.vault / "10_Projects" / "foreign-dep.md"
        foreign.write_text(fixture.note("FOREIGN-DEP", "Spec", "foreign").replace("project: fixture", "project: other"),
                           encoding="utf-8", newline="\n")
        required = self.base.vault / "10_Projects" / "required-with-foreign.md"
        required.write_text(fixture.note("REQUIRED-FOREIGN", "Spec", "required", "required: true\ndepends_on:\n  - FOREIGN-DEP\n"),
                            encoding="utf-8", newline="\n")
        with self.assertRaisesRegex(ValueError, "権限外"):
            self.base.stage(capture_dependency_inventory=True)

    def test_pin_allows_optional_sibling_but_rejects_required_addition(self):
        staged = self.base.stage(capture_dependency_inventory=True)
        _, reference = self.save_inventory(staged)
        sibling = self.base.vault / "80_Tasks" / "SIBLING-TASK.md"
        sibling.write_text(fixture.note("SIBLING-TASK", "Task", "One approved document"),
                           encoding="utf-8", newline="\n")
        self.assertEqual(staged, self.base.stage(dependency_inventory_ref=reference))

        required = self.base.vault / "10_Projects" / "new-required.md"
        required.write_text(fixture.note("NEW-REQUIRED", "Spec", "new required", "required: true\n"),
                            encoding="utf-8", newline="\n")
        with self.assertRaisesRegex(ValueError, "source|context|closure|required|正本row"):
            self.base.stage(dependency_inventory_ref=reference)

    def test_pin_ignores_unrelated_candidate_edit_or_removal(self):
        candidate = self.base.vault / "30_Patterns" / "UNUSED-CANDIDATE.md"
        candidate.parent.mkdir(exist_ok=True)
        candidate.write_text(fixture.note("UNUSED-CANDIDATE", "Pattern", "unrelated candidate"),
                             encoding="utf-8", newline="\n")
        staged = self.base.stage(capture_dependency_inventory=True)
        _, reference = self.save_inventory(staged)
        candidate.write_text(fixture.note("UNUSED-CANDIDATE", "Pattern", "edited unrelated candidate"),
                             encoding="utf-8", newline="\n")
        self.assertEqual(staged, self.base.stage(dependency_inventory_ref=reference))
        candidate.unlink()
        self.assertEqual(staged, self.base.stage(dependency_inventory_ref=reference))

    def test_pin_replay_does_not_bound_new_unrelated_universe(self):
        staged = self.base.stage(capture_dependency_inventory=True)
        _, reference = self.save_inventory(staged)
        directory = self.base.vault / "30_Patterns"
        directory.mkdir(exist_ok=True)
        for index in range(1_000):
            (directory / f"UNUSED-GROWTH-{index:04d}.md").write_text(
                fixture.note(f"UNUSED-GROWTH-{index:04d}", "Pattern", "unrelated candidate"),
                encoding="utf-8", newline="\n")
        self.assertEqual(staged, self.base.stage(dependency_inventory_ref=reference))

    def test_pin_hash_task_identity_and_epoch_change_are_held(self):
        staged = self.base.stage(capture_dependency_inventory=True)
        path, reference = self.save_inventory(staged)
        raw = json.loads(path.read_text(encoding="utf-8"))
        raw["task"]["query"] = "Forged objective"
        changed = fixture.bundle.canonical(raw)
        path.write_bytes(changed)
        changed_ref = str(path) + "#sha256=" + hashlib.sha256(changed).hexdigest()
        with self.assertRaisesRegex(ValueError, "元Task|条件"):
            self.base.stage(dependency_inventory_ref=changed_ref)

        path.write_bytes(fixture.bundle.canonical(staged["dependencyInventory"]) + b"\n")
        with self.assertRaisesRegex(ValueError, "canonical|hash"):
            self.base.stage(dependency_inventory_ref=reference)

    def test_capture_race_is_refused(self):
        original = fixture.bundle.RetainedLoader.exec_module

        def mutate_after_load(loader, module):
            original(loader, module)
            if module.__name__ == "negi_task_authoring_v2":
                build = module.vault.build_pack

                def mutate(*args, **kwargs):
                    result = build(*args, **kwargs)
                    self.base.spec.write_text(self.base.spec.read_text(encoding="utf-8") + "race\n",
                                              encoding="utf-8", newline="\n")
                    return result

                module.vault.build_pack = mutate

        with patch.object(fixture.bundle.RetainedLoader, "exec_module", mutate_after_load):
            with self.assertRaisesRegex(ValueError, "処理版|正本|変更"):
                self.base.stage(capture_dependency_inventory=True)

    def test_retained_capture_pin_and_published_reread_keep_old_mode_compatible(self):
        captured = fixture.bundle.stage_bound(self.base.ref, self.base.vault, self.base.content,
                                              "fixture", fixture.REQUEST,
                                              capture_dependency_inventory=True)
        _, reference = self.save_inventory(captured)
        replayed = fixture.bundle.stage_bound(self.base.ref, self.base.vault, self.base.content,
                                              "fixture", fixture.REQUEST,
                                              dependency_inventory_ref=reference)
        self.assertEqual(captured, replayed)
        target = self.base.vault / "80_Tasks" / (fixture.TASK + ".md")
        target.write_bytes(self.base.content.read_bytes())
        published = fixture.bundle.stage_bound(self.base.ref, self.base.vault, self.base.content,
                                               "fixture", fixture.REQUEST, published=True,
                                               dependency_inventory_ref=reference)
        self.assertEqual(captured, published)
        old_mode = fixture.bundle.stage_bound(self.base.ref, self.base.vault, self.base.content,
                                              "fixture", fixture.REQUEST, published=True)
        self.assertEqual(old_mode["authority"]["schema"], "negi-task-staging-authority/1")


if __name__ == "__main__":
    unittest.main()
