"""Read-only V2 contract staging and exact signed publication.

No model or verification command runs. Staging inserts a virtual Task into the
existing parser/compiler; only apply accepts an authenticated human receipt.
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import stat

import negi_vault as vault
import negi_task_contract as contracts

UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"


def regular_bytes(path, limit):
    path = Path(path).absolute()
    info = path.lstat()
    if (path.is_symlink() or not path.is_file() or info.st_nlink != 1 or
            info.st_size > limit or path.resolve(strict=True) != path):
        raise vault.VaultError("V2 artifactの保存先またはサイズが不正")
    with path.open("rb") as stream:
        opened = os.fstat(stream.fileno())
        if not stat.S_ISREG(opened.st_mode) or (opened.st_dev, opened.st_ino) != (info.st_dev, info.st_ino):
            raise vault.VaultError("V2 artifactの実体が読取前に変化した")
        content = stream.read(limit + 1)
        finished = os.fstat(stream.fileno())
    after = path.lstat()
    if (len(content) > limit or (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns) !=
            (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns) or after.st_nlink != 1 or
            (finished.st_dev, finished.st_ino, finished.st_size, finished.st_mtime_ns) !=
            (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns)):
        raise vault.VaultError("V2 artifactが読取中に変更された")
    return content


def knowledge_proof_directory(root, reference):
    match = re.fullmatch(r"(.+)#sha256=([0-9a-f]{64})", reference or "")
    if not match:
        raise vault.VaultError("Knowledge原署名鍵の参照が不正")
    path = Path(match.group(1)).absolute()
    if path.name != "server-signing-key" or path.is_relative_to(root) or path.parent.resolve(strict=True) != path.parent:
        raise vault.VaultError("Knowledge原署名はVault外の正規保存先が必要")
    key = regular_bytes(path, 32)
    if len(key) != 32 or hashlib.sha256(key).hexdigest() != match.group(2):
        raise vault.VaultError("Knowledge原署名鍵が変更された")
    return str(path.parent)


def knowledge_selection(root, content_path, project, request_id, task_id, reference):
    from negi_knowledge import KnowledgeAuthority
    _, raw = artifact(reference, Path(content_path).absolute().parent, "knowledge.json")
    if len(raw) > 400_000:
        raise vault.VaultError("Knowledge選択の上限超過")
    value = json.loads(raw)
    if (not isinstance(value, dict) or set(value) !=
            {"schema", "project", "requestId", "taskId", "proofRef", "contextIds", "lessons", "receipts"} or
            value["schema"] != "negi-task-knowledge-selection/1" or value["project"] != project or
            value["requestId"] != request_id or value["taskId"] != task_id or
            not isinstance(value["contextIds"], list) or not 1 <= len(value["contextIds"]) <= 200 or
            any(not isinstance(item, str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,100}", item) for item in value["contextIds"]) or
            len({item.casefold() for item in value["contextIds"]}) != len(value["contextIds"]) or
            not isinstance(value["lessons"], list) or len(value["lessons"]) > 200):
        raise vault.VaultError("Knowledge選択の形式または元Taskが不一致")
    directory = knowledge_proof_directory(root, value["proofRef"])
    lessons = []
    for row in value["lessons"]:
        if (not isinstance(row, dict) or set(row) != {"id", "path", "content"} or
                not vault._inventory_note_path(row["path"]) or not row["path"].startswith("40_Lessons/") or
                not isinstance(row["content"], str) or len(row["content"].encode("utf-8")) > vault.MAX_NOTE_BYTES):
            raise vault.VaultError("Knowledge元原文の形式が不正")
        note = vault.parse_note(row["content"].encode("utf-8"), root / row["path"], row["path"])
        if note.id != row["id"] or note.properties["kind"] != "Lesson" or not vault._eligible(note, project):
            raise vault.VaultError("Knowledge元原文のID・状態・適用先が不一致")
        lessons.append(note)
    ids = {note.id.casefold() for note in lessons}
    if len(ids) != len(lessons) or not ids.issubset({item.casefold() for item in value["contextIds"]}):
        raise vault.VaultError("Knowledge選択のIDが重複またはcontext外")
    authority = KnowledgeAuthority(directory, root, envelopes=value["receipts"], proof_ref=value["proofRef"])
    if set(authority.events) != {note.id.casefold() for note in lessons if vault.managed_knowledge_note(note)} or \
            any(not authority.allows(note) for note in lessons):
        raise vault.VaultError("Knowledge元承認と選択原文が不一致")
    return value, lessons


def context_sources(context):
    match = re.search(r"\n<!-- manifest: (.+); estimated_tokens=\d+ -->\n$", context)
    if not match:
        raise vault.VaultError("Knowledge選択用context manifestがない")
    return json.loads(match.group(1))["sources"]


def dependency_inventory(reference, run_root=None):
    """Read and authenticate one canonical bounded dependency inventory."""
    match = re.fullmatch(r"(.+)#sha256=([0-9a-f]{64})", reference or "")
    if not match:
        raise vault.VaultError("依存インベントリ参照が不正")
    path = Path(match.group(1)).absolute()
    if path.name != "dependency-inventory.json":
        raise vault.VaultError("依存インベントリの名前が不正")
    if run_root is not None:
        run_root = Path(run_root).absolute()
        if not path.is_relative_to(run_root) or path != run_root / "dependency-inventory.json":
            raise vault.VaultError("依存インベントリは元のrun内に限定")
    raw = regular_bytes(path, vault.MAX_DEPENDENCY_INVENTORY_BYTES)
    if hashlib.sha256(raw).hexdigest() != match.group(2):
        raise vault.VaultError("依存インベントリのhashが不一致")
    return path, raw, vault.decode_dependency_inventory(raw)


def _same_inventory_row(left, right):
    return left == right


def compare_dependency_inventory(pin, fresh, *, project, task_id, task_class, role,
                                 query, allow_private, exclude_optional_tasks,
                                 compiler_manifest_ref, knowledge_proof_ref,
                                 knowledge_selection_ref, historical_knowledge):
    """Compare fresh native output to a signed pin while allowing new rows."""
    if pin["task"]["id"] != task_id or pin["task"]["project"] != project or \
            pin["task"]["taskClass"] != task_class or pin["task"]["role"] != role or \
            pin["task"]["query"] != query or pin["task"]["allowPrivate"] != allow_private or \
            pin["task"]["excludeOptionalTasks"] != exclude_optional_tasks:
        raise vault.VaultError("依存インベントリのTask条件が不一致")
    # historicalKnowledge describes the original producer semantics. The
    # replay mode may deliberately use the retained Knowledge archive instead.
    if pin["bindings"] != {"compilerManifestRef": compiler_manifest_ref,
                            "knowledgeProofRef": knowledge_proof_ref,
                            "knowledgeSelectionRef": knowledge_selection_ref}:
        raise vault.VaultError("依存インベントリのcompilerまたはKnowledge参照が不一致")
    if pin["sourceSha256"] != fresh["sourceSha256"] or pin["contextSha256"] != fresh["contextSha256"]:
        raise vault.VaultError("Task source changed or context changed: 依存インベントリの元資料と不一致")
    if pin["closure"] != fresh["closure"] or pin["contextSources"] != fresh["contextSources"]:
        raise vault.VaultError("依存インベントリのclosureまたはcontextSourcesが不一致")
    if pin["task"]["requiredIds"] != fresh["task"]["requiredIds"]:
        raise vault.VaultError("依存インベントリのrequiredIdsが不一致")
    relevant_ids = {row["id"].casefold() for row in pin["closure"]}
    relevant_ids.update(row["id"].casefold() for row in pin["contextSources"])
    for field in ("currentRows", "effectiveRows"):
        pinned = {row["id"].casefold(): row for row in pin[field]}
        current = {row["id"].casefold(): row for row in fresh[field]}
        for key, row in pinned.items():
            if key not in relevant_ids:
                continue
            actual = current.get(key)
            if actual is None:
                # Current Lesson bytes may disappear or be replaced when the
                # replay intentionally uses the signed historical archive.
                if field == "currentRows" and historical_knowledge and row["kind"] == "Lesson":
                    continue
                raise vault.VaultError("依存インベントリの正本rowが欠落")
            if not _same_inventory_row(row, actual):
                if field == "currentRows" and historical_knowledge and row["kind"] == "Lesson":
                    continue
                raise vault.VaultError("依存インベントリの正本rowが変更された")


def export_published(root, content_path, project, request_id, *, knowledge_selection_ref, historical_knowledge=False):
    # Called only by the new retained reader; old bundles keep their old API.
    from negi_knowledge import KnowledgeAuthority
    content = regular_bytes(content_path, 64_000)
    task_id = re.search(r'^id: "(NT-TASK-' + UUID + r')"$', content.decode("utf-8"), re.MULTILINE).group(1)
    selected, lessons = knowledge_selection(root, content_path, project, request_id, task_id, knowledge_selection_ref)
    notes = vault.load_notes(root)
    if historical_knowledge:
        notes = {key: note for key, note in notes.items() if note.properties["kind"] != "Lesson"}
        notes.update({note.id.casefold(): note for note in lessons})
    authority = KnowledgeAuthority(knowledge_proof_directory(root, selected["proofRef"]), root,
        envelopes=selected["receipts"] if historical_knowledge else None, proof_ref=selected["proofRef"])
    return contracts.export_contract(notes, task_id, project, knowledge_authority=authority, task_class_override="code")


def stage(root, content_path, project, request_id, *, knowledge_proof_ref=None,
          knowledge_selection_ref=None, historical_knowledge=False,
          compiler_manifest_ref=None, capture_dependency_inventory=False,
          dependency_inventory_ref=None, require_current_inventory=False):
    if not re.fullmatch(UUID, request_id):
        raise vault.VaultError("V2確認IDが不正")
    content = regular_bytes(content_path, 64_000)
    if Path(content_path).resolve().is_relative_to(root):
        raise vault.VaultError("未承認のTask原文はVault外に保存する")
    # The saved file name is staging data; the parser sees the future canonical
    # Vault path, so the same semantic exporter is used before and after approval.
    text = content.decode("utf-8")
    match = re.search(r'^id: "(NT-TASK-' + UUID + r')"$', text, re.MULTILINE)
    if not match:
        raise vault.VaultError("V2 Task IDが不正")
    task_id = match.group(1)
    relative = "80_Tasks/" + task_id + ".md"
    desired = vault.parse_note(content, root / relative, relative)
    if (desired.id != task_id or desired.properties["approval_ref"] != "user:http-task-plan:" + request_id or
            desired.properties["version"] != "1" or desired.properties["project"] != project or
            desired.properties["scope"] != "project" or desired.properties["sensitivity"] != "local"):
        raise vault.VaultError("V2 Taskの確認対象が不正")
    # sol is the existing Vault compiler's implementation-role label, not a
    # model choice. V2 execution uses the independently pinned logical role.
    blocks = contracts.CONTRACT_BLOCK.findall(desired.body)
    if len(blocks) != 1:
        raise vault.VaultError("V2契約本文が不正")
    objective = json.loads(blocks[0])["objective"]
    if historical_knowledge and not knowledge_selection_ref:
        raise vault.VaultError("Knowledge履歴には元の選択参照が必要")
    if capture_dependency_inventory and dependency_inventory_ref is not None:
        raise vault.VaultError("依存インベントリのcaptureとpinは同時に指定できない")
    if (capture_dependency_inventory or dependency_inventory_ref is not None) and not compiler_manifest_ref:
        raise vault.VaultError("依存インベントリにはcompiler manifest参照が必要")
    before = vault.source_fingerprint(root)
    selected, lessons = (knowledge_selection(root, content_path, project, request_id, task_id, knowledge_selection_ref)
        if knowledge_selection_ref else (None, None))
    proof_ref = selected["proofRef"] if selected else knowledge_proof_ref
    if selected and knowledge_proof_ref is not None and knowledge_proof_ref != proof_ref:
        raise vault.VaultError("Knowledge原署名の選択が不一致")
    directory = knowledge_proof_directory(root, proof_ref) if proof_ref else None
    pinned_inventory = None
    pinned_inventory_bytes = None
    if dependency_inventory_ref is not None:
        _, pinned_inventory_bytes, pinned_inventory = dependency_inventory(
            dependency_inventory_ref, Path(content_path).absolute().parent)
        task = pinned_inventory["task"]
        bindings = pinned_inventory["bindings"]
        if (task["id"] != desired.id or task["project"] != project or
                task["taskClass"] != "code" or task["role"] != "sol" or
                task["query"] != objective or task["allowPrivate"] is not False or
                task["excludeOptionalTasks"] is not True or
                bindings != {"compilerManifestRef": compiler_manifest_ref,
                             "knowledgeProofRef": proof_ref,
                             "knowledgeSelectionRef": knowledge_selection_ref}):
            raise vault.VaultError("依存インベントリの元Taskまたはbindingsが不一致")
    captured = {}
    def export(notes, authority):
        captured.update(notes=notes, authority=authority)
        return contracts.export_contract(notes, desired.id, project,
            knowledge_authority=authority, task_class_override="code")
    context, metadata = vault.compile_current_pack(root, project, "sol", objective,
        [desired.id], 14_000, task_class="code", overlay_note=desired,
        snapshot_export=export if directory else lambda notes: contracts.export_contract(notes, desired.id, project),
        knowledge_proof_dir=directory, knowledge_proof_ref=proof_ref,
        knowledge_envelopes=selected["receipts"] if historical_knowledge else None,
        historical_lessons=lessons if historical_knowledge else None,
        pinned_ids=selected["contextIds"] if selected else None,
        export_with_authority=bool(directory), exclude_optional_tasks=True,
        capture_dependency_inventory=capture_dependency_inventory,
        dependency_inventory_pin=pinned_inventory,
        compiler_manifest_ref=compiler_manifest_ref,
        knowledge_selection_ref=knowledge_selection_ref,
        require_current_inventory=require_current_inventory)
    result = {"source": metadata["snapshot"], "context": context, "authority": metadata["authority"]}
    fresh_inventory = metadata.pop("_dependencyInventoryFresh", None)
    if capture_dependency_inventory:
        result["dependencyInventory"] = metadata.pop("dependencyInventory")
    if directory:
        from negi_knowledge import KnowledgeAuthority
        sources = context_sources(context)
        lesson_sources = [row for row in sources if row["kind"] == "Lesson"]
        if selected:
            if ([row["id"] for row in sources] != selected["contextIds"] or
                    {(row["id"], row["path"], row["sha256"]) for row in lesson_sources} !=
                    {(note.id, note.relative, note.sha256) for note in lessons}):
                raise vault.VaultError("Knowledge固定選択が変更・失効した")
        else:
            original = []
            for row in lesson_sources:
                note = captured["notes"][row["id"].casefold()]
                raw = regular_bytes(note.path, vault.MAX_NOTE_BYTES)
                if vault.sha256(raw) != row["sha256"]:
                    raise vault.VaultError("Knowledge選択原文が変更された")
                original.append({"id": note.id, "path": note.relative, "content": raw.decode("utf-8")})
            envelopes = captured["authority"].selected_envelopes([row["id"] for row in lesson_sources])
            closing = KnowledgeAuthority(directory, root, proof_ref=proof_ref)
            if envelopes != closing.selected_envelopes([row["id"] for row in lesson_sources]) or \
                    any(not closing.allows(captured["notes"][row["id"].casefold()]) for row in lesson_sources):
                raise vault.VaultError("Knowledge承認が選択中に変更された")
            result["knowledge"] = {"schema": "negi-task-knowledge-selection/1", "project": project,
                "requestId": request_id, "taskId": task_id, "proofRef": proof_ref,
                "contextIds": [row["id"] for row in sources], "lessons": original, "receipts": envelopes}
            if len(json.dumps(result["knowledge"], ensure_ascii=False).encode("utf-8")) > 400_000:
                raise vault.VaultError("Knowledge固定選択の上限超過")
        knowledge_proof_directory(root, proof_ref)
    if pinned_inventory is not None:
        # Preserve the existing Knowledge revocation/selection diagnosis before
        # comparing the retained inventory. Both checks precede publication.
        compare_dependency_inventory(
            pinned_inventory, fresh_inventory, project=project, task_id=desired.id,
            task_class="code", role="sol", query=objective, allow_private=False,
            exclude_optional_tasks=True, compiler_manifest_ref=compiler_manifest_ref,
            knowledge_proof_ref=proof_ref, knowledge_selection_ref=knowledge_selection_ref,
            historical_knowledge=historical_knowledge)
        if require_current_inventory and pinned_inventory != fresh_inventory:
            raise vault.VaultError("current approvalには元の依存インベントリ全体の一致が必要")
        result["dependencyInventory"] = pinned_inventory
        # Reread after compilation and Knowledge verification to close the pin
        # against replacement or mutation throughout fresh replay.
        _, closing_bytes, _ = dependency_inventory(
            dependency_inventory_ref, Path(content_path).absolute().parent)
        if closing_bytes != pinned_inventory_bytes:
            raise vault.VaultError("依存インベントリが再読中に変更された")
    if vault.source_fingerprint(root) != before or regular_bytes(content_path, 64_000) != content:
        raise vault.VaultError("V2選択中に正本またはTask原文が変更された")
    return result


def artifact(reference, run_root, name=None):
    match = re.fullmatch(r"(.+)#sha256=([0-9a-f]{64})", reference)
    if not match:
        raise vault.VaultError("V2 artifact refが不正")
    path = Path(match.group(1)).absolute()
    if not path.is_relative_to(run_root) or name and path != run_root / name:
        raise vault.VaultError("V2 artifactは元のrun内に限定")
    content = regular_bytes(path, 2_000_000)
    if hashlib.sha256(content).hexdigest() != match.group(2):
        raise vault.VaultError("V2 artifactのhashが不一致")
    return path, content


def apply(root, proof_dir, request_id):
    if not re.fullmatch(UUID, request_id):
        raise vault.VaultError("V2承認IDが不正")
    directory = Path(proof_dir).absolute()
    if directory.resolve(strict=True) != directory or directory.is_relative_to(root):
        raise vault.VaultError("V2署名はVault外の元storeが必要")
    key = regular_bytes(directory / "server-signing-key", 32)
    if len(key) != 32:
        raise vault.VaultError("V2署名鍵が不正")
    envelope = json.loads(regular_bytes(directory / (request_id + ".json"), 24_000))
    receipt = envelope["receipt"]
    signature = hmac.new(key, json.dumps(receipt, ensure_ascii=False, separators=(",", ":")).encode(), hashlib.sha256).hexdigest()
    data = receipt["data"]
    config = json.loads(data["config"])
    run_id = config["runId"]
    if (not hmac.compare_digest(signature, envelope["signature"]) or receipt["schema"] != "negi-human-review/1" or
            receipt["source"] != "authenticated-browser" or receipt["action"] != "operation" or receipt["id"] != request_id or
            data["domain"] != "task-authoring-v2" or config["schema"] != "negi-task-execution/2" or
            not re.fullmatch("task-" + UUID, run_id) or receipt["runId"] != run_id or receipt["caseId"] != "task-plan:" + run_id or
            receipt["verificationRef"] is not None or config["approvedPlan"] != {"proofDirectory": str(directory), "requestId": request_id} or
            os.path.normcase(config["vault"]) != os.path.normcase(str(root)) or
            receipt["artifactSha256"] != config["binding"]["contractSha256"]):
        raise vault.VaultError("V2承認の署名または対象が不一致")
    run_root = directory.parent / "runs" / run_id
    if run_root.resolve(strict=True) != run_root:
        raise vault.VaultError("V2 run保存先が不正")
    content_path, content = artifact(data["stagedTaskRef"], run_root, "task.md")
    _, source_bytes = artifact(data["sourceSnapshotRef"], run_root, "source.json")
    _, authority_bytes = artifact(data["stagingRef"], run_root, "staging.json")
    compiler_ref = data.get("compilerManifestRef")
    selection_ref = data.get("knowledgeSelectionRef")
    dependency_ref = data.get("dependencyInventoryRef")
    if selection_ref is not None:
        artifact(selection_ref, run_root, "knowledge.json")
        if compiler_ref is None:
            raise vault.VaultError("Knowledge固定選択には元compilerが必要")
    if dependency_ref is not None:
        if compiler_ref is None:
            raise vault.VaultError("依存インベントリには元compilerが必要")
        _, dependency_bytes = artifact(dependency_ref, run_root, "dependency-inventory.json")
        vault.decode_dependency_inventory(dependency_bytes)
    if compiler_ref is not None:
        artifact(compiler_ref, run_root, "compiler/manifest.json")
        # Authenticate above, then use the retained reader in an isolated child.
        # The current module remains the only owner of Vault publication/lock.
        from negi_task_compiler_bundle import stage_bound
    def approved_stage(published=False):
        return (stage_bound(compiler_ref, root, content_path, data["project"], request_id, published,
                **({"knowledge_selection_ref": selection_ref} if selection_ref is not None else {}),
                **({"dependency_inventory_ref": dependency_ref} if dependency_ref is not None else {}))
            if compiler_ref is not None else stage(root, content_path, data["project"], request_id))
    _, context_bytes = artifact(config["contextPack"]["path"] + "#sha256=" + config["binding"]["contextSha256"], run_root, "context.txt")
    expected = json.loads(source_bytes)
    expected_authority = json.loads(authority_bytes)
    if hashlib.sha256(content).hexdigest() != receipt["artifactSha256"]:
        raise vault.VaultError("V2承認原文が不一致")
    with vault._writer_lock(root):
        staged = approved_stage()
        compiled = staged["source"]
        if (compiled != expected or compiled["vaultId"] != "NT-TASK-" + run_id[5:] or
                staged["context"].encode() != context_bytes or staged["authority"] != expected_authority):
            raise vault.VaultError("V2承認の仕様または契約が変更された")
        target = root / "80_Tasks" / (compiled["vaultId"] + ".md")
        if target.exists():
            if regular_bytes(target, 64_000) != content:
                raise vault.VaultError("V2 Task原文との競合")
        else:
            parent = target.parent
            parent.mkdir(exist_ok=True)
            if parent.is_symlink() or parent.resolve(strict=True) != root / "80_Tasks":
                raise vault.VaultError("V2 Task保存先リンクを拒否")
            descriptor = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(descriptor, "wb") as stream:
                stream.write(content)
                stream.flush()
                os.fsync(stream.fileno())
        result = approved_stage(published=True)
        if result != staged:
            raise vault.VaultError("公開後のV2契約または参照資料が不一致。原文を保存し復旧確認が必要")
        return result["source"]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--vault", required=True)
    sub = parser.add_subparsers(dest="command", required=True)
    read = sub.add_parser("stage")
    read.add_argument("--content", required=True)
    read.add_argument("--project", required=True)
    read.add_argument("--request-id", required=True)
    read.add_argument("--knowledge-proof-ref")
    read.add_argument("--knowledge-selection-ref")
    read.add_argument("--historical-knowledge", action="store_true")
    read.add_argument("--compiler-manifest-ref")
    read.add_argument("--capture-dependency-inventory", action="store_true")
    read.add_argument("--dependency-inventory-ref")
    read.add_argument("--require-current-inventory", action="store_true")
    write = sub.add_parser("apply")
    write.add_argument("--proof-dir", required=True)
    write.add_argument("--request-id", required=True)
    args = parser.parse_args()
    try:
        root = vault.vault_root(args.vault)
        result = stage(root, args.content, args.project, args.request_id, knowledge_proof_ref=args.knowledge_proof_ref,
            knowledge_selection_ref=args.knowledge_selection_ref, historical_knowledge=args.historical_knowledge,
            compiler_manifest_ref=args.compiler_manifest_ref,
            capture_dependency_inventory=args.capture_dependency_inventory,
            dependency_inventory_ref=args.dependency_inventory_ref,
            require_current_inventory=args.require_current_inventory) \
            if args.command == "stage" else apply(root, args.proof_dir, args.request_id)
        print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
    except (vault.VaultError, KeyError, TypeError, ValueError, OSError) as error:
        parser.exit(2, str(error) + "\n")


if __name__ == "__main__":
    main()
