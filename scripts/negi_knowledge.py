"""Signed, project-scoped Lesson journal. No model or network calls.

The server writes a receipt before applying its exact bytes. A pending or revoked
receipt therefore withholds the previous Lesson even after a crash or rollback.
The private signing directory must remain outside model writable directories.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import hmac
import json
import marshal
import os
from pathlib import Path
import re
import stat
import sys

import negi_vault as vault

_LOADED_MODULE_CODE_SHA = hashlib.sha256(marshal.dumps(sys._getframe().f_code)).hexdigest()
_LOADED_SOURCE_SHA = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()

UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
HEX = re.compile(r"[0-9a-f]{64}")
MARKER = "negi-knowledge:"
MAX_RECEIPT_BYTES = 24000
MAX_LIVE_RECEIPTS = 10000
MAX_ARCHIVED_RECEIPTS = 1000


def _same_path(left, right):
    # Callers pass absolute paths. Keep lexical components such as `..` in
    # the comparison so a configured alias is rejected instead of silently
    # normalized into the canonical path.
    return os.path.normcase(os.fspath(left)) == os.path.normcase(os.fspath(right))


def _inside(path, parent):
    try:
        normalized_parent = os.path.normcase(os.path.abspath(os.fspath(parent)))
        normalized_path = os.path.normcase(os.path.abspath(os.fspath(path)))
        return os.path.commonpath((normalized_path, normalized_parent)) == normalized_parent
    except (TypeError, ValueError):
        return False


def _file_identity(info):
    # st_ctime is intentionally checked only against the same stat API below:
    # Windows exposes different creation/change-time semantics through lstat
    # and fstat. The remaining fields identify the opened regular file.
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns,
            getattr(info, "st_birthtime_ns", None), info.st_nlink)


def _regular_bytes(path, limit, label):
    """Read one canonical regular file while fencing replacement or mutation."""
    path = Path(path).absolute()
    try:
        before = path.lstat()
        if (not stat.S_ISREG(before.st_mode) or path.is_symlink() or before.st_nlink != 1 or
                before.st_size > limit or getattr(before, "st_file_attributes", 0) & 0x400 or
                not _same_path(path.resolve(strict=True), path)):
            raise vault.VaultError(f"{label}が不正")
        with path.open("rb") as stream:
            opened = os.fstat(stream.fileno())
            if (not stat.S_ISREG(opened.st_mode) or opened.st_nlink != 1 or
                    _file_identity(opened) != _file_identity(before)):
                raise vault.VaultError(f"{label}が読取前に置換された")
            content = stream.read(limit + 1)
            finished = os.fstat(stream.fileno())
        after = path.lstat()
    except vault.VaultError:
        raise
    except (OSError, ValueError) as error:
        raise vault.VaultError(f"{label}が読めない") from error
    if (len(content) != before.st_size or _file_identity(finished) != _file_identity(before) or
            _file_identity(after) != _file_identity(before) or
            finished.st_ctime_ns != opened.st_ctime_ns or after.st_ctime_ns != before.st_ctime_ns):
        raise vault.VaultError(f"{label}が読取中に変更された")
    return content


def _canonical_directory(directory, root):
    raw = Path(directory).absolute()
    try:
        info = raw.lstat()
        canonical = raw.resolve(strict=True)
    except (OSError, ValueError) as error:
        raise vault.VaultError("Knowledge署名ディレクトリが不正") from error
    if (not stat.S_ISDIR(info.st_mode) or raw.is_symlink() or
            getattr(info, "st_file_attributes", 0) & 0x400 or not _same_path(canonical, raw)):
        raise vault.VaultError("Knowledge署名ディレクトリのリンクを拒否")
    if _inside(canonical, root):
        raise vault.VaultError("Knowledge署名はVault外に置く")
    return Path(canonical)


def _json_envelope(value, label):
    if type(value) is not dict:
        raise vault.VaultError(f"{label}が不正")
    try:
        raw = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    except (TypeError, ValueError, UnicodeError) as error:
        raise vault.VaultError(f"{label}が不正") from error
    if len(raw) > MAX_RECEIPT_BYTES:
        raise vault.VaultError(f"{label}が大きすぎる")
    return raw


def managed(note):
    return vault.managed_knowledge_note(note)


class KnowledgeAuthority:
    def __init__(self, directory: str, root: Path, *, envelopes=None, proof_ref=None):
        self.historical = envelopes is not None
        try:
            self.root = Path(root).absolute().resolve(strict=True)
        except (OSError, ValueError) as error:
            raise vault.VaultError("Vaultの保存先が不正") from error
        self.directory = _canonical_directory(directory, self.root)
        key_file = self.directory / "server-signing-key"
        key = _regular_bytes(key_file, 32, "Knowledge署名鍵")
        if len(key) != 32:
            raise vault.VaultError("Knowledge署名鍵が不正")
        key_sha256 = hashlib.sha256(key).hexdigest()
        self._check_proof_ref(proof_ref, key_file, key_sha256)
        self.events = {}
        self._envelopes_by_id = {}
        if envelopes is None:
            paths = sorted(self.directory.glob("*.json"))
            if len(paths) > MAX_LIVE_RECEIPTS:
                raise vault.VaultError("Knowledge履歴の上限超過")
            source = []
            for path in paths:
                if not UUID.fullmatch(path.stem):
                    raise vault.VaultError("Knowledge署名ファイルが不正")
                raw = _regular_bytes(path, MAX_RECEIPT_BYTES, "Knowledge署名ファイル")
                try:
                    source.append((json.loads(raw.decode("utf-8")), path.stem))
                except (UnicodeError, ValueError, TypeError) as error:
                    raise vault.VaultError(f"Knowledge署名または内容が不正: {path.name}") from error
        else:
            if type(envelopes) is not list or len(envelopes) > MAX_ARCHIVED_RECEIPTS:
                raise vault.VaultError("Knowledge履歴の上限超過")
            source = [(copy.deepcopy(envelope), None) for envelope in envelopes]
        for envelope, expected_id in source:
            self._read_envelope(envelope, key, expected_id)
        # A key replacement during the journal pass must hold, even when the
        # archive is empty and no receipt performed an HMAC operation.
        if _regular_bytes(key_file, 32, "Knowledge署名鍵") != key:
            raise vault.VaultError("Knowledge署名鍵が構築中に変更された")
        for events in self.events.values():
            events.sort(key=lambda pair: int(pair[1].properties["version"]))
            for index, (receipt, note) in enumerate(events):
                data = receipt["data"]
                if int(note.properties["version"]) != index + 1:
                    raise vault.VaultError("Knowledge版が重複または欠落")
                if index == 0:
                    if data["op"] != "candidate" or data["previousSha256"] != "0" * 64:
                        raise vault.VaultError("Knowledge候補の起点が不正")
                    continue
                previous_receipt, previous = events[index - 1]
                before = previous.properties["status"]
                if (data["previousSha256"] != previous.sha256 or note.relative != previous.relative or
                        note.properties["project"] != previous.properties["project"] or before == "deprecated" or
                        (data["op"] == "activate" and before != "candidate") or data["op"] == "candidate" or
                        note.properties["source_versions"] != previous.properties["source_versions"] or
                        note.properties["source_refs"] != previous.properties["source_refs"] or
                        data["origin"] != previous_receipt["data"]["origin"] or
                        receipt["runId"] != previous_receipt["runId"]):
                    raise vault.VaultError("Knowledge履歴の遷移が不正")
                if data["op"] in {"activate", "deprecate"} and (
                        note.body != previous.body or data["fields"] != previous_receipt["data"]["fields"] or
                        note.properties["task_classes"] != previous.properties["task_classes"]):
                    raise vault.VaultError("状態変更時にKnowledge本文は変更しない")

    @staticmethod
    def _check_proof_ref(proof_ref, key_file, key_sha256):
        if proof_ref is None:
            return
        if type(proof_ref) is not str:
            raise vault.VaultError("Knowledge署名鍵のproof refが不正")
        marker = "#sha256="
        if marker not in proof_ref:
            raise vault.VaultError("Knowledge署名鍵のproof refが不正")
        path, digest = proof_ref.rsplit(marker, 1)
        if path != str(key_file) or not HEX.fullmatch(digest) or digest != key_sha256:
            raise vault.VaultError("Knowledge署名鍵のproof refが不一致")

    def _read_envelope(self, envelope, key, expected_id):
        label = "Knowledge履歴" if self.historical else "Knowledge署名"
        _json_envelope(envelope, label)
        try:
            receipt = envelope["receipt"]
            signature = envelope["signature"]
            if type(receipt) is not dict or type(signature) is not str or not HEX.fullmatch(signature):
                raise ValueError("envelope")
            receipt_id = receipt["id"]
            if not UUID.fullmatch(receipt_id) or expected_id is not None and receipt_id != expected_id:
                raise ValueError("id")
            if receipt_id in self._envelopes_by_id:
                raise ValueError("duplicate")
            payload = json.dumps(receipt, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
            expected = hmac.new(key, payload, hashlib.sha256).hexdigest()
            if not hmac.compare_digest(expected, signature):
                raise ValueError("signature")
            data = receipt["data"]
            if (type(data) is not dict or receipt["schema"] != "negi-human-review/1" or
                    receipt["source"] != "authenticated-browser" or receipt["action"] != "operation" or
                    type(receipt.get("at")) is not str or type(receipt.get("caseId")) is not str or
                    type(receipt.get("runId")) is not str or data["domain"] != "knowledge"):
                raise ValueError("domain")
            # Keep the live journal's separate-Vault behavior: a signed row
            # for another registered Vault is ignored before its Knowledge
            # metadata is interpreted. Historical input is explicit, so the
            # same row is an archive integrity error.
            if type(data.get("vaultRoot")) is not str:
                raise ValueError("metadata")
            if not _same_path(data["vaultRoot"], self.root):
                if self.historical:
                    raise ValueError("root")
                return
            for field in ("vaultRoot", "noteId", "notePath", "project", "op", "content", "fields",
                          "origin", "previousSha256"):
                if type(data.get(field)) is not str:
                    raise ValueError("metadata")
            if (type(json.loads(data["fields"])) is not dict or
                    type(json.loads(data["origin"])) is not dict):
                raise ValueError("metadata")
            relative = data["notePath"]
            if (type(relative) is not str or
                    not re.fullmatch(r"40_Lessons/[A-Za-z0-9][A-Za-z0-9._-]*\.md", relative)):
                raise ValueError("path")
            content = data["content"]
            if type(content) is not str:
                raise ValueError("content")
            note = vault.parse_note(content.encode("utf-8"), self.root / relative, relative)
            op = data["op"]
            status = {"candidate": "candidate", "revise": "candidate", "activate": "active",
                      "deprecate": "deprecated"}.get(op)
            if (not status or note.properties["kind"] != "Lesson" or
                    note.properties["scope"] != "project" or note.properties["sensitivity"] != "local" or
                    note.properties["status"] != status or note.id != data["noteId"] or
                    note.properties["project"] != data["project"] or note.sha256 != receipt["artifactSha256"] or
                    not HEX.fullmatch(receipt["artifactSha256"]) or
                    receipt["caseId"] != "knowledge:" + note.id or
                    not HEX.fullmatch(data["previousSha256"]) or
                    MARKER + note.id not in note.properties["source_refs"] or
                    not note.properties["task_classes"] or not note.properties["source_versions"] or
                    (status == "active" and note.properties.get("approval_ref") !=
                     "user:http-knowledge:" + receipt_id)):
                raise ValueError("metadata")
        except (AttributeError, KeyError, TypeError, UnicodeError, ValueError) as error:
            if isinstance(error, vault.VaultError):
                raise
            receipt_value = envelope.get("receipt") if isinstance(envelope, dict) else None
            suffix = expected_id or (receipt_value.get("id", "unknown")
                                     if isinstance(receipt_value, dict) else "unknown")
            raise vault.VaultError(f"{label}または内容が不正: {suffix}") from error
        self._envelopes_by_id[receipt_id] = copy.deepcopy(envelope)
        self.events.setdefault(note.id.casefold(), []).append((receipt, note))

    def allows(self, note):
        events = self.events.get(note.id.casefold())
        if not events:
            return not managed(note)
        receipt, latest = events[-1]
        return (receipt["data"]["op"] == "activate" and latest.sha256 == note.sha256 and
                latest.relative == note.relative and latest.properties["status"] == "active")

    def selected_envelopes(self, note_ids):
        """Return copied, complete signed chains for selected managed Lessons."""
        if not isinstance(note_ids, (list, tuple, set, frozenset)):
            raise vault.VaultError("Knowledge選択IDが不正")
        selected = []
        seen = set()
        for note_id in note_ids:
            if type(note_id) is not str:
                raise vault.VaultError("Knowledge選択IDが不正")
            key = note_id.casefold()
            if key in seen:
                continue
            seen.add(key)
            for receipt, _ in self.events.get(key, ()):
                selected.append(copy.deepcopy(self._envelopes_by_id[receipt["id"]]))
        return selected

    def apply(self, root: Path, request_id: str):
        if self.historical:
            raise vault.VaultError("履歴Knowledgeは適用できない")
        match = next(((receipt, note) for events in self.events.values() for receipt, note in events
                      if receipt["id"] == request_id), None)
        if match is None:
            raise vault.VaultError("Knowledge操作の署名がない")
        receipt, note = match
        if self.events[note.id.casefold()][-1][0]["id"] != request_id:
            raise vault.VaultError("最新のKnowledge操作だけを適用する")
        data = receipt["data"]
        with vault._writer_lock(root):
            parent = root / "40_Lessons"
            parent.mkdir(exist_ok=True)
            if parent.is_symlink() or parent.resolve(strict=True) != parent:
                raise vault.VaultError("Knowledge保存先のリンクを拒否")
            notes = vault.load_notes(root)
            current = notes.get(note.id.casefold())
            if current and current.relative != note.relative:
                raise vault.VaultError("Knowledge IDの保存先が変わった")
            if current and current.sha256 == note.sha256:
                return note.sha256
            rollback = (data["op"] == "deprecate" and (current is None or
                        any(current.sha256 == prior.sha256 for _, prior in self.events[note.id.casefold()][:-1])))
            if (current.sha256 if current else "0" * 64) != data["previousSha256"] and not rollback:
                raise vault.VaultError("Knowledgeの手編集または同時変更と競合")
            if data["op"] == "activate":
                fields = json.loads(data["fields"])
                if any(not isinstance(fields.get(key), str) or not fields[key].strip()
                       for key in ("title", "taskClass", "recommendation", "nonApplicability", "counterexample")):
                    raise vault.VaultError("Knowledge承認には推奨・非適用条件・反例が必要")
                task_class = note.properties["task_classes"][0]
                if task_class == "unclassified" or not vault.lesson_applies(
                        note, notes, task_class, note.properties["project"], knowledge_authority=self):
                    raise vault.VaultError("Knowledgeの分類または根拠版が失効している")
            content = data["content"].encode("utf-8")
            if current:
                def check():
                    if note.path.is_symlink() or vault.sha256(note.path.read_bytes()) != current.sha256:
                        raise vault.VaultError("Knowledgeの同時変更と競合")
                vault._atomic_write(note.path, content, check)
            else:
                descriptor = os.open(note.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
                with os.fdopen(descriptor, "wb") as stream:
                    stream.write(content)
                    stream.flush()
                    os.fsync(stream.fileno())
        return note.sha256

    def views(self, root: Path):
        notes = vault.load_notes(root)
        result = []
        for events in self.events.values():
            receipt, desired = events[-1]
            current = notes.get(desired.id.casefold())
            exact = bool(current and current.sha256 == desired.sha256 and current.relative == desired.relative)
            applies = vault.lesson_applies(desired, notes, desired.properties["task_classes"][0],
                                          desired.properties["project"], knowledge_authority=self)
            result.append({"id": desired.id, "project": desired.properties["project"],
                           "status": desired.properties["status"], "version": int(desired.properties["version"]),
                           "sha256": desired.sha256, "content": receipt["data"]["content"],
                           "fields": json.loads(receipt["data"]["fields"]),
                           "origin": json.loads(events[0][0]["data"]["origin"]),
                           "sourceVersions": desired.properties["source_versions"],
                           "sourceRefs": desired.properties["source_refs"], "runId": receipt["runId"],
                           "exact": exact, "sourcesCurrent": applies,
                           "canActivate": exact and applies and desired.properties["status"] == "candidate" and
                           desired.properties["task_classes"] != ["unclassified"],
                           "history": [{"id": event[0]["id"], "at": event[0]["at"],
                                        "op": event[0]["data"]["op"], "version": int(event[1].properties["version"]),
                                        "reason": event[0]["data"].get("reason", ""),
                                        "sha256": event[1].sha256} for event in events]})
        return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vault", required=True)
    parser.add_argument("--proof-dir", required=True)
    parser.add_argument("command", choices=["list", "apply"])
    parser.add_argument("--request-id")
    args = parser.parse_args(argv)
    try:
        root = vault.vault_root(args.vault)
        authority = KnowledgeAuthority(args.proof_dir, root)
        result = authority.views(root) if args.command == "list" else authority.apply(root, args.request_id)
        print(json.dumps(result, ensure_ascii=False))
    except (vault.VaultError, OSError) as error:
        parser.exit(2, f"Knowledge処理失敗: {error}\n")


if __name__ == "__main__":
    main()
