#!/usr/bin/env python3
"""Read-only, point-in-time inspection; never a writer or an undo lease.

The private bridge supplies fingerprinted owner/application source snapshots.
Only their read primitives are called. No process, file, journal, lock or guard
is created. A later undo must acquire its own protection and repeat validation.
"""
from __future__ import annotations

import ntpath
import os
import sys
from typing import Any

INSPECTION_SCHEMA = "negi-task-application-inspection/1"
MAX_INSPECTION_FRAME = 16_000_000
MAX_INSPECTION_OUTPUT = 4_000_000


def inspect(packet: dict[str, Any]) -> dict[str, Any]:
    if not _exact(packet, ("schema", "operationId", "repository", "gitDirectory", "commonDirectory", "stateRoot", "gitPins", "state")) or packet["schema"] != INSPECTION_SCHEMA:
        raise HeldError("inspection packet fields differ")
    operation = packet["operationId"]
    if not isinstance(operation, str) or not OP_RE.fullmatch(operation):
        raise HeldError("inspection operation differs")
    roots = [packet[key] for key in ("repository", "gitDirectory", "commonDirectory", "stateRoot")]
    if any(_canonical_abs(root) != root for root in roots):
        raise HeldError("inspection roots are not canonical")
    repository, git_directory, common_directory, state_root = roots
    if _inside(repository, state_root) or _inside(state_root, repository):
        raise HeldError("inspection storage overlaps target")
    state = packet["state"]
    if not _exact(state, ("schema", "operationId", "phase", "repository", "files")) or state["schema"] != OBJECT_STATE_SCHEMA or state["operationId"] != operation or state["phase"] != "applied" or state["repository"] != repository:
        raise HeldError("inspection state identity differs")
    if not isinstance(state["files"], list) or not 0 < len(state["files"]) <= MAX_FILES or len(_compact(state)) > MAX_OBJECT_STATE_BYTES:
        raise HeldError("inspection state bound differs")
    raw_git = packet["gitPins"]
    if not isinstance(raw_git, list) or not 0 < len(raw_git) <= 40:
        raise HeldError("inspection Git bound differs")
    git_specs = []
    git_keys = set()
    git_bytes = 0
    for pin in raw_git:
        if not _exact(pin, ("path", "bytes")) or _canonical_abs(pin["path"]) != pin["path"]:
            raise HeldError("inspection Git pin differs")
        path = pin["path"]
        if not (_inside(git_directory, path) or _inside(common_directory, path) or _same_path(path, ntpath.join(repository, ".git"))) or _norm(path) in git_keys:
            raise HeldError("inspection Git path differs")
        git_keys.add(_norm(path))
        data = None if pin["bytes"] is None else _b64(pin["bytes"])
        git_bytes += len(data) if data is not None else 0
        if git_bytes > MAX_GIT_PIN_BYTES:
            raise HeldError("inspection Git data exceeds bound")
        git_specs.append((path, data))

    directory_cache = {}
    directories = []
    file_pins = []
    absences = []
    objects = []
    try:
        for root in dict.fromkeys(roots):
            directory = _open_directory_read(root)
            directories.append(directory)
            directory_cache[_norm(root)] = directory
        git_storage = _assert_application_volumes(*(directory_cache[_norm(path)].meta.dev for path in roots), True, True)
        backup_root = common_directory if git_storage else state_root
        def check_idle():
            _assert_absent(ntpath.join(state_root, GUARD_LEAF))
            _assert_absent(ntpath.join(common_directory, APPLICATION_LOCK_LEAF))
            if _pending_git_locks(git_directory, common_directory, git_specs):
                raise HeldError("inspection sees a Git lock")
            for path in absences:
                _assert_absent(path)
        check_idle()
        for path, expected in git_specs:
            if expected is None:
                _assert_absent(path)
                absences.append(path)
                continue
            parent = ntpath.dirname(path)
            # Open every metadata ancestor inside its registered Git root.
            git_root = git_directory if _inside(git_directory, path) else common_directory
            if _same_path(path, ntpath.join(repository, ".git")):
                git_root = repository
            relative = ntpath.relpath(path, git_root).replace("\\", "/")
            _target_alias(git_root, relative, directory_cache)
            pin = _open_file_read(path, parent, MAX_GIT_PIN_BYTES)
            if pin is None:
                raise HeldError("inspection Git file disappeared")
            file_pins.append((pin, parent, expected))
            if pin.data != expected:
                raise HeldError("inspection Git metadata changed")

        keys = []
        for index, row in enumerate(state["files"]):
            if not _exact(row, ("path", "location", "backupName", "object")) or not _safe_file_path(row["path"]) or row["location"] not in ("target", "backup") or not isinstance(row["object"], dict):
                raise HeldError("inspection object row differs")
            key = _path_key(row["path"])
            if any(key == old or key.startswith(old + "/") or old.startswith(key + "/") for old in keys):
                raise HeldError("inspection object paths collide")
            keys.append(key)
            target, _dirs, missing, exists = _target_alias(repository, row["path"], directory_cache)
            if missing:
                raise HeldError("inspection target ancestor is missing")
            if row["location"] == "backup":
                expected_leaf = _delete_backup_leaf(operation, index, row["path"], git_storage)
                if row["backupName"] != expected_leaf or exists:
                    raise HeldError("inspection delete backup or absence differs")
                absences.append(target)
                path, parent = ntpath.join(backup_root, expected_leaf), backup_root
            else:
                if row["backupName"] is not None or not exists:
                    raise HeldError("inspection target location differs")
                path, parent = target, ntpath.dirname(target)
            pin = _open_file_read(path, parent, MAX_BUNDLE_BYTES)
            if pin is None:
                raise HeldError("inspection object disappeared")
            file_pins.append((pin, parent, None))
            objects.append((row, pin, parent))
        # Alias inspection can add directory pins. Bound and retain all of them.
        all_directories = {id(directory): directory for directory in [*directories, *directory_cache.values()]}
        if len(all_directories) > 400:
            raise HeldError("inspection directory count exceeds bound")
        def capture():
            check_idle()
            for directory in all_directories.values():
                directory.refresh(ntpath.dirname(directory.path))
            for pin, parent, expected in file_pins:
                data, meta = _read_handle(pin.handle, pin.path, parent, MAX_BUNDLE_BYTES)
                if data != pin.data or not _same_file_meta(meta, pin.meta) or expected is not None and data != expected:
                    raise HeldError("inspection pinned file changed")
            rows = []
            remaining = MAX_STREAM_DATA
            streams = 0
            for row, pin, parent in objects:
                obj = _object_capture(pin, parent, None, remaining)
                if obj != row["object"]:
                    raise HeldError("inspection object differs from saved terminal state")
                remaining -= sum(stream["bytes"] for stream in obj["streams"])
                streams += len(obj["streams"])
                if remaining < 0 or streams > MAX_STREAMS_TOTAL:
                    raise HeldError("inspection stream bundle exceeds bound")
                rows.append({**row, "object": obj})
            check_idle()
            parents = sorted(({"path": directory.path, "dev": str(directory.meta.dev), "ino": str(directory.meta.ino)} for directory in all_directories.values()), key=lambda row: row["path"].encode("utf-8"))
            return {"schema": INSPECTION_SCHEMA, "operationId": operation, "state": {**state, "files": rows}, "parents": parents}
        first, second = capture(), capture()
        if first != second:
            raise HeldError("inspection changed across captures")
        ready = {"schema": INSPECTION_SCHEMA, "phase": "ready", "capture": second}
        ready_raw = _compact(ready) + b"\n"
        if len(ready_raw) > MAX_INSPECTION_OUTPUT:
            raise HeldError("inspection output exceeds bound")
        sys.stdout.buffer.write(ready_raw)
        sys.stdout.buffer.flush()
        command = _json_load(_read_protocol_line(256)[:-1])
        capture_hash = _hash(ready_raw)
        if not _exact(command, ("schema", "action", "captureSha256")) or command != {"schema": INSPECTION_SCHEMA, "action": "finish", "captureSha256": capture_hash}:
            raise HeldError("inspection finish differs")
        if capture() != second:
            raise HeldError("inspection changed before finish")
        return {"schema": INSPECTION_SCHEMA, "phase": "finished", "operationId": operation, "captureSha256": capture_hash}
    finally:
        unique = {id(pin): pin for pin in [*(value[0] for value in file_pins), *directories, *directory_cache.values()]}
        for pin in reversed(list(unique.values())):
            pin.close()


def main() -> int:
    if os.name != "nt":
        return 1
    try:
        raw = _read_protocol_line(MAX_INSPECTION_FRAME)
        result = inspect(_json_load(raw[:-1]))
        output = _compact(result) + b"\n"
        if len(output) > MAX_INSPECTION_OUTPUT:
            return 1
        sys.stdout.buffer.write(output)
        sys.stdout.buffer.flush()
        return 0
    except (ApplicationError, OSError, ValueError, TypeError, KeyError):
        return 1
