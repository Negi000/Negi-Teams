"""Real compiler/update compatibility and retention admission boundaries."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
spec = importlib.util.spec_from_file_location("compiler_bundle", SCRIPTS / "negi_task_compiler_bundle.py")
bundle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bundle)
REQUEST = "abcdefab-cdef-4abc-8def-abcdefabcdef"
TASK = "NT-TASK-" + REQUEST


def note(note_id, kind, body, extra=""):
    return (f'---\nid: "{note_id}"\nkind: {kind}\nproject: fixture\nscope: project\nstatus: active\n'
        'version: 1\nupdated: 2026-10-11\nsensitivity: local\nsource_refs:\n  - user:fixture\n' + extra + '---\n' + body + '\n')


class CompilerBundleTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="negi-compiler-")
        self.root = Path(self.temporary.name).resolve()
        self.sources = self.root / "sources"
        self.sources.mkdir()
        for name in bundle.NAMES:
            shutil.copyfile(SCRIPTS / name, self.sources / name)
        self.vault = self.root / "vault"
        (self.vault / "10_Projects").mkdir(parents=True)
        (self.vault / "80_Tasks").mkdir()
        self.spec = self.vault / "10_Projects" / "spec.md"
        self.spec.write_text(note("NT-SPEC-FIXTURE", "Spec", "Preserve the required document.", "required: true\n"), encoding="utf-8")
        contract = {"objective": "One approved document", "in_scope": ["one document"], "out_of_scope": ["publish"],
            "allowed_paths": ["docs"], "invariants": ["keep existing files"], "acceptance": ["requested document exists"],
            "verification": ["runtime available"], "escalation": ["stop on scope change"],
            "base_sha": "a" * 40, "max_attempts": 1, "time_limit_minutes": 5}
        self.content = self.root / "task.md"
        self.content.write_text(note(TASK, "Task", "```negi-task-contract\n" + json.dumps(contract) + "\n```",
            "approval_ref: user:http-task-plan:" + REQUEST + "\ndepends_on:\n  - NT-SPEC-FIXTURE\n"), encoding="utf-8", newline="\n")
        self.ref = bundle.capture(self.root / "compiler", self.sources)

    def tearDown(self):
        self.temporary.cleanup()

    def stage(self, **options):
        return bundle.stage(self.ref, str(self.vault), str(self.content), "fixture", REQUEST, source_root=self.sources, **options)

    def manifest_ref(self, mutate):
        path = self.root / "compiler" / "manifest.json"
        value = json.loads(path.read_bytes())
        mutate(value)
        data = bundle.canonical(value)
        path.write_bytes(data)
        return str(path) + "#sha256=" + hashlib.sha256(data).hexdigest()

    def test_relocated_bundle_preserves_original_fingerprint_and_exact_context(self):
        # Original script imports its real sources. Retained loader executes the
        # same bytes from another directory; marshal's co_filename must match.
        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        original = subprocess.run([sys.executable, str(self.sources / "negi_task_authoring_v2.py"),
            "--vault", str(self.vault), "stage", "--content", str(self.content), "--project", "fixture", "--request-id", REQUEST],
            capture_output=True, check=True, env=env)
        retained = subprocess.run([sys.executable, "-I", str(SCRIPTS / "negi_task_compiler_bundle.py"), "stage",
            "--manifest-ref", self.ref, "--vault", str(self.vault), "--content", str(self.content),
            "--project", "fixture", "--request-id", REQUEST], capture_output=True, check=True)
        self.assertEqual(json.loads(original.stdout), json.loads(retained.stdout))
        self.assertFalse((self.root / "compiler" / "__pycache__").exists())

    def test_successor_source_change_preserves_replay_but_holds_new_approval(self):
        original = self.stage(current=True)
        retained_before = (self.root / "compiler" / "manifest.json").read_bytes()
        path = self.sources / "negi_vault.py"
        path.write_bytes(path.read_bytes().replace(b'COMPILER_VERSION = "phase2-3"', b'COMPILER_VERSION = "future-test-version"'))
        self.assertEqual(original, self.stage())
        with self.assertRaisesRegex(bundle.BundleError, "current compiler"):
            self.stage(current=True)
        newer = bundle.capture(self.root / "successor", self.sources)
        updated = bundle.stage(newer, str(self.vault), str(self.content), "fixture", REQUEST, current=True, source_root=self.sources)
        self.assertNotEqual(original["authority"], updated["authority"])
        self.assertEqual(original["source"], updated["source"])
        self.assertEqual(retained_before, (self.root / "compiler" / "manifest.json").read_bytes())

    def test_missing_tampered_or_hardlinked_module_is_held(self):
        path = self.root / "compiler" / "negi_vault.py"
        data = path.read_bytes()
        path.write_bytes(data + b"\n# altered\n")
        with self.assertRaisesRegex(bundle.BundleError, "hash differs"):
            self.stage()
        path.unlink()
        with self.assertRaises(FileNotFoundError):
            self.stage()
        path.write_bytes(data)
        os.link(path, self.root / "linked-source.py")
        with self.assertRaisesRegex(bundle.BundleError, "link"):
            self.stage()

    def test_runtime_and_fixed_module_inventory_are_not_forged(self):
        ref = self.manifest_ref(lambda value: value["runtime"].update(version="unsupported-python-runtime"))
        with self.assertRaisesRegex(bundle.BundleError, "runtime differs"):
            bundle.load(ref)
        # A correctly hashed manifest does not authorize arbitrary imports.
        ref = self.manifest_ref(lambda value: value.update(runtime=bundle.runtime(), files=value["files"] + [value["files"][0]]))
        with self.assertRaisesRegex(bundle.BundleError, "schema"):
            bundle.load(ref)

    def test_published_reader_requires_actual_note_and_detects_source_changes(self):
        original = self.stage()
        with self.assertRaises(FileNotFoundError):
            self.stage(published=True)
        target = self.vault / "80_Tasks" / (TASK + ".md")
        target.write_bytes(self.content.read_bytes())
        self.assertEqual(original, self.stage(published=True))
        self.spec.write_text(self.spec.read_text(encoding="utf-8") + "Changed required source.\n", encoding="utf-8")
        changed = self.stage(published=True)
        self.assertNotEqual(original["authority"], changed["authority"])
        self.assertNotEqual(original["source"], changed["source"])
        target.write_bytes(self.content.read_bytes() + b"changed approved Task\n")
        with self.assertRaisesRegex(ValueError, "競合"):
            self.stage(published=True)

    def test_exact_capture_retry_preserves_original_and_refuses_replacement(self):
        self.assertEqual(self.ref, bundle.capture(self.root / "compiler", self.sources))
        old = (self.root / "compiler" / "negi_vault.py").read_bytes()
        path = self.sources / "negi_vault.py"
        path.write_bytes(path.read_bytes() + b"\n# successor\n")
        with self.assertRaisesRegex(bundle.BundleError, "differs; preserve"):
            bundle.capture(self.root / "compiler", self.sources)
        self.assertEqual(old, (self.root / "compiler" / "negi_vault.py").read_bytes())

    def test_archive_change_after_opening_validation_cannot_publish_output(self):
        original = bundle.RetainedLoader.exec_module
        def alter_after_load(loader, module):
            original(loader, module)
            if module.__name__ == "negi_vault":
                path = self.root / "compiler" / "negi_vault.py"
                path.write_bytes(path.read_bytes() + b"\n# concurrent change\n")
        with patch.object(bundle.RetainedLoader, "exec_module", alter_after_load):
            with self.assertRaisesRegex(ValueError, "処理版"):
                self.stage()

    def test_published_task_change_after_closing_compile_is_held(self):
        target = self.vault / "80_Tasks" / (TASK + ".md")
        target.write_bytes(self.content.read_bytes())
        original = bundle.RetainedLoader.exec_module
        def alter_after_closing_compile(loader, module):
            original(loader, module)
            if module.__name__ == "negi_task_authoring_v2":
                stage = module.stage
                calls = 0
                def race(*args):
                    nonlocal calls
                    result = stage(*args)
                    calls += 1
                    if calls == 2:
                        target.write_bytes(self.content.read_bytes() + b"changed during closing read\n")
                    return result
                module.stage = race
        with patch.object(bundle.RetainedLoader, "exec_module", alter_after_closing_compile):
            with self.assertRaisesRegex(bundle.BundleError, "Published Task differs"):
                self.stage(published=True)

    def test_isolated_cli_does_not_import_pythonpath_shadow_modules(self):
        # Use an actual application-source bundle; CLI current root is trusted.
        actual = bundle.capture(self.root / "actual-compiler")
        poison = self.root / "poison"
        poison.mkdir()
        marker = self.root / "shadow-imported.txt"
        (poison / "negi_vault.py").write_text("from pathlib import Path\nPath(" + repr(str(marker)) + ").write_text('imported')\n", encoding="utf-8")
        result = subprocess.run([sys.executable, "-I", str(SCRIPTS / "negi_task_compiler_bundle.py"), "stage",
            "--manifest-ref", actual, "--vault", str(self.vault), "--content", str(self.content), "--project", "fixture",
            "--request-id", REQUEST, "--current"], capture_output=True, env={**os.environ, "PYTHONPATH": str(poison)})
        self.assertEqual(result.returncode, 0, result.stderr.decode("utf-8", errors="replace"))
        self.assertEqual(json.loads(result.stdout)["source"]["vaultId"], TASK)
        self.assertFalse(marker.exists())

    def test_old_four_argument_entry_point_receives_no_new_knowledge_keywords(self):
        entry = self.sources / "negi_task_authoring_v2.py"
        entry.write_bytes(entry.read_bytes() + b'\n_original_stage = stage\ndef stage(root, content_path, project, request_id):\n    return _original_stage(root, content_path, project, request_id)\n')
        self.ref = bundle.capture(self.root / "old-api-compiler", self.sources)
        original = self.stage()
        target = self.vault / "80_Tasks" / (TASK + ".md")
        target.write_bytes(self.content.read_bytes())
        self.assertEqual(original, self.stage(published=True))
        self.assertEqual(original, bundle.stage_bound(self.ref, self.vault, self.content, "fixture", REQUEST, published=True))

    def pair(self, requests, reference=None, extra=()):
        target = self.vault / "80_Tasks" / (TASK + ".md")
        target.write_bytes(self.content.read_bytes())
        nonce = "123e4567-e89b-42d3-a456-426614174000"
        args = [sys.executable, "-I", str(SCRIPTS / "negi_task_compiler_bundle.py"), "read-pair", "--nonce", nonce,
            "--manifest-ref", reference or self.ref, "--vault", str(self.vault), "--content", str(self.content),
            "--project", "fixture", "--request-id", REQUEST, "--published", *extra]
        payload = b"".join((json.dumps({"schema": bundle.READ_PAIR_SCHEMA, "nonce": nonce, "id": value}) + "\n").encode() for value in requests)
        return subprocess.run(args, input=payload, capture_output=True, timeout=15)

    def test_read_pair_matches_fresh_published_stage_and_utf8(self):
        result = self.pair([1, 2])
        self.assertEqual(result.returncode, 0, result.stderr.decode("utf-8"))
        rows = [json.loads(line) for line in result.stdout.decode("utf-8").splitlines()]
        self.assertEqual(len(rows), 3)
        self.assertTrue(rows[0]["ready"])
        self.assertEqual([row["id"] for row in rows[1:]], [1, 2])
        self.assertEqual(rows[1]["value"], self.stage(published=True))
        self.assertEqual(rows[1]["value"], rows[2]["value"])

    def test_read_pair_rejects_third_request_and_wrong_sequence(self):
        extra = self.pair([1, 2, 3])
        self.assertEqual(extra.returncode, 2)
        self.assertIn(b"at most two", extra.stderr)
        self.assertEqual(len(extra.stdout.splitlines()), 3)
        wrong = self.pair([2])
        self.assertEqual(wrong.returncode, 2)
        self.assertIn(b"identity differs", wrong.stderr)
        self.assertEqual(len(wrong.stdout.splitlines()), 1)

    def test_read_pair_rejects_unsupported_closure_before_import(self):
        marker = self.root / "historical-imported.txt"
        entry = self.sources / "negi_task_authoring_v2.py"
        entry.write_bytes(entry.read_bytes() + ("\nfrom pathlib import Path\nPath(" + repr(str(marker)) + ").write_text('unexpected')\n").encode())
        changed = bundle.capture(self.root / "historic-compiler", self.sources)
        result = self.pair([1, 2], reference=changed)
        self.assertEqual(result.returncode, 2)
        self.assertIn(b"not approved", result.stderr)
        self.assertEqual(result.stdout, b"")
        self.assertFalse(marker.exists())

    def test_read_pair_does_not_opt_new_approvals_into_reused_execution(self):
        result = self.pair([1, 2], extra=["--current"])
        self.assertEqual(result.returncode, 2)
        self.assertIn(b"readonly", result.stderr)
        self.assertEqual(result.stdout, b"")


if __name__ == "__main__":
    unittest.main()
