"""Retain and replay the read-only compiler of an approved V2 Task.

The manifest is part of the Task's signed approval, not an executable supplied by
a browser. Only the fixed source closure below can be imported. The current
publisher keeps its writer; this launcher only calls the retained stage reader.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.abc
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

NAMES = tuple(sorted(("negi_task_authoring_v2.py", "negi_task_contract.py",
    "negi_vault.py", "negi_knowledge.py", "negi_context_cache.py", "negi_recover_writer.py")))
MODULES = {name[:-3] for name in NAMES}
SOURCE_ROOT = Path(__file__).resolve().parent
# This opt-in covers only the audited six-source closure and exact runtime.
# Historical compilers keep their fresh-interpreter path; never infer eligibility
# merely from the module names or from successful execution of a previous call.
READ_PAIR_CLOSURE = "f2e66b65e5a6d632371c2bcf71e2e07629a50b5110db426fc3b81c117032dc36"
READ_PAIR_SCHEMA = "negi-task-compiler-read-pair/1"


class BundleError(ValueError):
    pass


def digest(data):
    return hashlib.sha256(data).hexdigest()


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def normal(path):
    return os.path.normcase(str(Path(path).absolute()))


def directory(path):
    path = Path(path).absolute()
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or path.is_symlink() or normal(path.resolve(strict=True)) != normal(path):
        raise BundleError("Task compiler directory alias or invalid type")
    return path


def read(path, limit=1_000_000):
    path = Path(path).absolute()
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or path.is_symlink() or info.st_nlink != 1 or
            info.st_size > limit or normal(path.resolve(strict=True)) != normal(path)):
        raise BundleError("Task compiler file alias, link or size invalid")
    # Python 3.12/Windows lstat reports creation time as ctime while fstat
    # reports change time. Compare each API's ctime with its own closing read;
    # shared object/mtime/birthtime fields remain equal across both APIs.
    identity = lambda entry: (entry.st_dev, entry.st_ino, entry.st_size, entry.st_mtime_ns,
        getattr(entry, "st_birthtime_ns", None), entry.st_nlink)
    with path.open("rb") as stream:
        first = os.fstat(stream.fileno())
        if identity(first) != identity(info):
            raise BundleError("Task compiler file changed before read")
        data = stream.read(limit + 1)
        last = os.fstat(stream.fileno())
    after = path.lstat()
    if (len(data) != info.st_size or identity(last) != identity(info) or identity(after) != identity(info) or
            first.st_ctime_ns != last.st_ctime_ns or info.st_ctime_ns != after.st_ctime_ns):
        raise BundleError("Task compiler file changed during read")
    return data


def runtime():
    return {"implementation": sys.implementation.name, "version": sys.version,
        "cacheTag": sys.implementation.cache_tag, "optimize": sys.flags.optimize}


def capture(destination, source_root=SOURCE_ROOT):
    source_root = directory(source_root)
    destination = Path(destination).absolute()
    directory(destination.parent)
    sources = {name: read(source_root / name) for name in NAMES}
    manifest = {"schema": "negi-task-compiler-bundle/1", "runtime": runtime(),
        "files": [{"name": name, "sha256": digest(sources[name]),
            "compileFilename": str(source_root / name)} for name in NAMES]}
    manifest_bytes = canonical(manifest)
    if destination.exists():
        directory(destination)
    else:
        destination.mkdir(mode=0o700)
        directory(destination)
    # Exact idempotent completion only. Partial or foreign files are preserved
    # and held; they are never replaced with a successor compiler.
    for name, data in [*sources.items(), ("manifest.json", manifest_bytes)]:
        path = destination / name
        try:
            with path.open("xb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
        except FileExistsError:
            if read(path) != data:
                raise BundleError("Existing Task compiler bundle differs; preserve it")
    if any(read(source_root / name) != data for name, data in sources.items()):
        raise BundleError("Current Task compiler changed during capture")
    ref = str(destination / "manifest.json") + "#sha256=" + digest(manifest_bytes)
    load(ref, current=True, source_root=source_root)
    return ref


def load(reference, current=False, source_root=SOURCE_ROOT, *, relocated=False):
    match = re.fullmatch(r"(.+)#sha256=([0-9a-f]{64})", reference)
    if not match or not Path(match[1]).is_absolute() or Path(match[1]).name != "manifest.json":
        raise BundleError("Task compiler manifest ref invalid")
    path = Path(match[1]).absolute()
    root = directory(path.parent)
    manifest_bytes = read(path, 64_000)
    if digest(manifest_bytes) != match[2]:
        raise BundleError("Task compiler manifest hash differs")
    manifest = json.loads(manifest_bytes)
    if (not isinstance(manifest, dict) or set(manifest) != {"schema", "runtime", "files"} or
            manifest["schema"] != "negi-task-compiler-bundle/1" or manifest["runtime"] != runtime() or
            not isinstance(manifest["files"], list) or len(manifest["files"]) != len(NAMES)):
        raise BundleError("Task compiler schema or Python runtime differs")
    sources = {}
    original_root = None
    for expected, row in zip(NAMES, manifest["files"]):
        if (not isinstance(row, dict) or set(row) != {"name", "sha256", "compileFilename"} or
                row["name"] != expected or not isinstance(row["sha256"], str) or
                not re.fullmatch(r"[0-9a-f]{64}", row["sha256"]) or
                not isinstance(row["compileFilename"], str) or re.search(r"[\0\r\n]", row["compileFilename"])):
            raise BundleError("Task compiler source inventory invalid")
        original = Path(row["compileFilename"])
        if not original.is_absolute() or original.name != expected or ".." in original.parts:
            raise BundleError("Task compiler original code filename invalid")
        if original_root is None:
            original_root = normal(original.parent)
        elif original_root != normal(original.parent):
            raise BundleError("Task compiler original source roots differ")
        data = read(root / expected)
        if digest(data) != row["sha256"]:
            raise BundleError("Retained Task compiler source hash differs")
        if current and (read(source_root / expected) != data or
                        (not relocated and normal(original) != normal(source_root / expected))):
            raise BundleError("New Task approval requires the current compiler")
        sources[expected[:-3]] = (data, row["compileFilename"], str(root / expected))
    return path, manifest_bytes, sources


class RetainedLoader(importlib.abc.MetaPathFinder, importlib.abc.Loader):
    def __init__(self, sources):
        self.sources = sources

    def find_spec(self, fullname, path=None, target=None):
        if fullname in self.sources:
            return importlib.util.spec_from_loader(fullname, self)
        if fullname.startswith("negi_"):
            raise ImportError("Task compiler import outside retained source closure")
        return None

    def create_module(self, spec):
        return None

    def exec_module(self, module):
        data, filename, actual = self.sources[module.__name__]
        module.__file__ = actual
        # marshal's code digest includes co_filename. Preserve the actual
        # original compile filename while disk fences read the retained bytes.
        exec(compile(data, filename, "exec", dont_inherit=True, optimize=0), module.__dict__)


def stage(reference, vault_path, content_path, project, request_id, current=False, published=False, source_root=SOURCE_ROOT, *,
          knowledge_proof_ref=None, knowledge_selection_ref=None, historical_knowledge=False,
          capture_dependency_inventory=False, dependency_inventory_ref=None,
          require_current_inventory=False):
    require_current_inventory = require_current_inventory or (
        current and (capture_dependency_inventory or dependency_inventory_ref is not None))
    # An upgrade can move the installed scripts after preparation. Only replay
    # with a pinned dependency inventory can retain the old compile filenames.
    # Both reads still compare every byte against the currently installed set.
    relocated = current and not published and not capture_dependency_inventory and dependency_inventory_ref is not None
    path, manifest_bytes, sources = load(reference, current, source_root, relocated=relocated)
    if any(name in sys.modules for name in MODULES):
        raise BundleError("Retained compiler requires an isolated interpreter")
    loader = RetainedLoader(sources)
    sys.meta_path.insert(0, loader)
    try:
        import negi_task_authoring_v2 as entry
        root = entry.vault.vault_root(vault_path)
        knowledge = {}
        if knowledge_proof_ref is not None:
            knowledge["knowledge_proof_ref"] = knowledge_proof_ref
        if knowledge_selection_ref is not None:
            knowledge["knowledge_selection_ref"] = knowledge_selection_ref
        if historical_knowledge:
            knowledge["historical_knowledge"] = True
        if capture_dependency_inventory or dependency_inventory_ref is not None:
            # New inventory semantics are explicitly opted into. Retained old
            # entry points receive no new keyword when the flag is absent.
            knowledge["compiler_manifest_ref"] = reference
            if capture_dependency_inventory:
                knowledge["capture_dependency_inventory"] = True
            if dependency_inventory_ref is not None:
                knowledge["dependency_inventory_ref"] = dependency_inventory_ref
        if require_current_inventory and (capture_dependency_inventory or dependency_inventory_ref is not None):
            knowledge["require_current_inventory"] = True
        # Never supply new keyword arguments to an old retained entry point.
        result = entry.stage(root, content_path, project, request_id, **knowledge)
        def published_source():
            return (entry.export_published(root, content_path, project, request_id,
                knowledge_selection_ref=knowledge_selection_ref, historical_knowledge=historical_knowledge)
                if knowledge_selection_ref is not None else
                entry.contracts.export_contract(entry.vault.load_notes(root), result["source"]["vaultId"], project))
        if published:
            target = root / "80_Tasks" / (result["source"]["vaultId"] + ".md")
            if read(target, 64_000) != read(content_path, 64_000):
                raise BundleError("Published Task differs from retained staged contract")
            actual = published_source()
            if actual != result["source"]:
                raise BundleError("Published Vault sources differ from retained Task")
            # Source export is a separate fresh read; close it with compilation.
            if entry.stage(root, content_path, project, request_id, **knowledge) != result:
                raise BundleError("Vault changed during retained published read")
        closing_path, closing_manifest, closing_sources = load(reference, current, source_root, relocated=relocated)
        if closing_path != path or closing_manifest != manifest_bytes or closing_sources != sources:
            raise BundleError("Retained Task compiler changed during staging")
        if published:
            # The overlay's last compilation may finish before an unrelated
            # writer changes the real note. Close the actual published read
            # after the bundle check, without substituting the staged overlay.
            before = entry.vault.source_fingerprint(root)
            if read(target, 64_000) != read(content_path, 64_000):
                raise BundleError("Published Task differs from retained staged contract")
            actual = published_source()
            if actual != result["source"]:
                raise BundleError("Published Vault sources differ from retained Task")
            if entry.vault.source_fingerprint(root) != before:
                raise BundleError("Vault changed during retained published read")
            if read(target, 64_000) != read(content_path, 64_000):
                raise BundleError("Published Task differs from retained staged contract")
        return result
    finally:
        sys.meta_path.remove(loader)
        for name in MODULES:
            sys.modules.pop(name, None)


def stage_bound(reference, vault_path, content_path, project, request_id, published=False, *,
                knowledge_selection_ref=None, capture_dependency_inventory=False,
                dependency_inventory_ref=None, require_current_inventory=False):
    """Current writer calls only this isolated reader after authenticating HMAC."""
    args = [sys.executable, "-I", str(Path(__file__).resolve()), "stage", "--manifest-ref", reference,
        "--vault", str(vault_path), "--content", str(content_path), "--project", project, "--request-id", request_id]
    if published:
        args.append("--published")
    if knowledge_selection_ref is not None:
        args.extend(["--knowledge-selection-ref", knowledge_selection_ref])
    if capture_dependency_inventory:
        args.append("--capture-dependency-inventory")
    if dependency_inventory_ref is not None:
        args.extend(["--dependency-inventory-ref", dependency_inventory_ref])
    if require_current_inventory:
        args.append("--require-current-inventory")
    result = subprocess.run(args, capture_output=True, timeout=20, check=False)
    if result.returncode != 0:
        raise BundleError("Retained Task compilation failed: " + result.stderr.decode("utf-8", errors="replace")[:2_000])
    # New inventory replies combine independently bounded source (2MB),
    # inventory/Knowledge (400KB each), context and envelope. Old calls retain
    # their original IPC bound and receive no new retained-entry arguments.
    output_limit = 3_000_000 if capture_dependency_inventory or dependency_inventory_ref is not None else 500_000
    if len(result.stdout) > output_limit:
        raise BundleError("Retained Task compiler output oversized")
    return json.loads(result.stdout)


def read_pair(args):
    if (args.current or not args.published or args.capture_dependency_inventory or
            not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", args.nonce)):
        raise BundleError("Read pair requires a fixed published readonly request")

    def assert_closure():
        _, _, sources = load(args.manifest_ref, False)
        value = {"runtime": runtime(), "files": {name: digest(sources[name[:-3]][0]) for name in NAMES}}
        if digest(canonical(value)) != READ_PAIR_CLOSURE:
            raise BundleError("Compiler closure is not approved for read-pair execution")

    def emit(value):
        print(json.dumps(value, ensure_ascii=False, separators=(",", ":")), flush=True)

    # No retained module is imported before the actual runtime/source check.
    assert_closure()
    emit({"schema": READ_PAIR_SCHEMA, "nonce": args.nonce, "ready": True})
    limit = 3_000_000 if args.dependency_inventory_ref is not None else 500_000
    for expected in (1, 2):
        line = sys.stdin.buffer.readline(4097)
        if not line:
            return  # An enclosing failed authentication may close after call1.
        if len(line) > 4096 or not line.endswith(b"\n"):
            raise BundleError("Read-pair request exceeds its bound")
        request = json.loads(line.decode("utf-8"))
        if (not isinstance(request, dict) or set(request) != {"schema", "nonce", "id"} or
                request["schema"] != READ_PAIR_SCHEMA or request["nonce"] != args.nonce or
                type(request["id"]) is not int or request["id"] != expected):
            raise BundleError("Read-pair request identity differs")
        assert_closure()
        value = stage(args.manifest_ref, args.vault, args.content, args.project, args.request_id,
            published=True, knowledge_proof_ref=args.knowledge_proof_ref,
            knowledge_selection_ref=args.knowledge_selection_ref, historical_knowledge=args.historical_knowledge,
            dependency_inventory_ref=args.dependency_inventory_ref,
            require_current_inventory=args.require_current_inventory)
        if len(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) + 1 > limit:
            raise BundleError("Read-pair stage output oversized")
        emit({"schema": READ_PAIR_SCHEMA, "nonce": args.nonce, "id": expected, "value": value})
    # Success is not complete until the owner closes stdin. Third requests and
    # trailing bytes cannot be mistaken for a new authentication.
    if sys.stdin.buffer.read(1):
        raise BundleError("Read pair accepts at most two requests")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    save = commands.add_parser("capture")
    save.add_argument("--directory", required=True)
    run = commands.add_parser("stage")
    pair = commands.add_parser("read-pair")
    pair.add_argument("--nonce", required=True)
    for target in (run, pair):
        target.add_argument("--manifest-ref", required=True)
        target.add_argument("--vault", required=True)
        target.add_argument("--content", required=True)
        target.add_argument("--project", required=True)
        target.add_argument("--request-id", required=True)
        target.add_argument("--current", action="store_true")
        target.add_argument("--published", action="store_true")
        target.add_argument("--knowledge-proof-ref")
        target.add_argument("--knowledge-selection-ref")
        target.add_argument("--historical-knowledge", action="store_true")
        target.add_argument("--capture-dependency-inventory", action="store_true")
        target.add_argument("--dependency-inventory-ref")
        target.add_argument("--require-current-inventory", action="store_true")
    args = parser.parse_args()
    try:
        if args.command == "read-pair":
            read_pair(args)
            return
        value = capture(args.directory) if args.command == "capture" else stage(args.manifest_ref,
            args.vault, args.content, args.project, args.request_id, args.current, args.published,
            knowledge_proof_ref=args.knowledge_proof_ref, knowledge_selection_ref=args.knowledge_selection_ref,
            historical_knowledge=args.historical_knowledge,
            capture_dependency_inventory=args.capture_dependency_inventory,
            dependency_inventory_ref=args.dependency_inventory_ref,
            require_current_inventory=args.require_current_inventory)
        print(json.dumps(value, ensure_ascii=False, separators=(",", ":")))
    except (BundleError, OSError, ValueError, KeyError, TypeError, ImportError, RuntimeError) as error:
        parser.exit(2, str(error) + "\n")


if __name__ == "__main__":
    main()
