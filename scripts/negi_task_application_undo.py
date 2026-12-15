#!/usr/bin/env python3
"""Private fresh-session undo. Fixed owner/application snapshots supply primitives.

No imports by pathname, commands, provider turns, disposal, or replay. An added
object moves to quarantine; all parents remain. Ambiguity retains the guard and
transferred parent handles for later reconciliation.
"""
from __future__ import annotations

UNDO_SCHEMA = "negi-task-application-undo-native/1"
UNDO_CHECKPOINT_SCHEMA = "negi-task-application-undo-native/2"
QUARANTINE_SCHEMA = "negi-task-application-undo-quarantine/1"


# The secondary ADS read must share our already-held full mutation handle.
# The primary handle still denies foreign write/delete; capture is exact twice.
def _undo_stream_rows(pin: Any, parent: str, budget: int = MAX_STREAM_DATA) -> list[dict[str, Any]]:
    if os.name != "nt":
        raise HeldError("object streams are Windows-only")
    size = 256 * 1024
    buffer = (ctypes.c_ubyte * size)()
    if not _GetFileInformationByHandleEx(pin.handle.value, 7, buffer, size):
        raise HeldError(f"FileStreamInfo capture failed ({_last_error()})")
    raw = bytes(buffer)
    names: list[tuple[str, int]] = []
    advertised_total = 0
    offset = 0
    while True:
        if offset + 24 > size:
            raise HeldError("stream metadata is truncated")
        next_offset = int.from_bytes(raw[offset:offset + 4], "little")
        name_bytes = int.from_bytes(raw[offset + 4:offset + 8], "little")
        stream_size = int.from_bytes(raw[offset + 8:offset + 16], "little", signed=True)
        if name_bytes % 2 or name_bytes > 510 or stream_size < 0 or stream_size > MAX_STREAM_BYTES:
            raise HeldError("stream metadata is invalid")
        end = offset + 24 + name_bytes
        if end > size:
            raise HeldError("stream name is truncated")
        try:
            name = raw[offset + 24:end].decode("utf-16le")
        except UnicodeDecodeError as exc:
            raise HeldError("stream name encoding is invalid") from exc
        if len(name.encode("utf-16-le")) // 2 > 255:
            raise HeldError("stream name is too long")
        if name != "::$DATA":
            core = name[1:-6] if name.startswith(":") and name.endswith(":$DATA") else ""
            if not core or any(char in core for char in "\\/:") or any(ord(char) < 32 or ord(char) == 127 for char in core):
                raise HeldError("stream name is invalid")
        if not name.startswith(":") or not name.endswith(":$DATA"):
            raise HeldError("stream name is invalid")
        if name != "::$DATA":
            names.append((name, stream_size))
            advertised_total += stream_size
            if len(names) > MAX_STREAMS_FILE or advertised_total > budget:
                raise HeldError("named stream bound exceeded")
        if next_offset == 0:
            break
        if next_offset % 8 or next_offset < 24 + name_bytes or offset + next_offset >= size:
            raise HeldError("stream metadata offset is invalid")
        offset += next_offset
    names.sort(key=lambda value: value[0].encode("utf-8"))
    keys: set[str] = set()
    rows: list[dict[str, Any]] = []
    base_meta = pin.meta
    for name, declared_size in names:
        key = _path_key(name)
        if key in keys:
            raise HeldError("stream names collide")
        keys.add(key)
        stream_path = pin.path + name
        value = KERNEL32.CreateFileW(
            stream_path, GENERIC_READ, (FILE_SHARE_READ if getattr(pin, "application_access", GENERIC_READ) == GENERIC_READ else FILE_SHARE_ALL), None, OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT, None,
        )
        if _invalid_handle(value):
            raise HeldError("named stream open is unknown")
        stream_handle = Handle(value)
        try:
            # GetFinalPathNameByHandleW canonicalizes an ADS by omitting the
            # trailing :$DATA, while CreateFileW accepts the full stream name.
            data, meta = _read_handle(stream_handle, stream_path[:-6], parent, MAX_STREAM_BYTES)
            if (meta.dev, meta.ino, meta.links) != (base_meta.dev, base_meta.ino, base_meta.links):
                raise HeldError("named stream identity differs")
            if len(data) != declared_size:
                raise HeldError("named stream size changed")
            rows.append({"name": name, "bytes": len(data), "sha256": _hash(data)})
        finally:
            stream_handle.close()
    if len(rows) > MAX_STREAMS_FILE:
        raise HeldError("named stream count exceeds bound")
    return rows


def _undo_object_capture(pin: Any, parent: str, expected: bytes | None, stream_budget: int = MAX_STREAM_DATA) -> dict[str, Any]:
    if pin is None:
        raise HeldError("object pin unavailable")
    first, first_meta = _read_handle(pin.handle, pin.path, parent, MAX_BUNDLE_BYTES)
    if expected is not None and first != expected:
        raise HeldError("object bytes differ during capture")
    first_security = _object_security(pin.handle)
    first_streams = _undo_stream_rows(pin, parent, stream_budget)
    second, second_meta = _read_handle(pin.handle, pin.path, parent, MAX_BUNDLE_BYTES)
    second_security = _object_security(pin.handle)
    second_streams = _undo_stream_rows(pin, parent, stream_budget)
    if first != second or _file_meta_tuple(first_meta) != _file_meta_tuple(second_meta) or first_security != second_security or first_streams != second_streams:
        raise HeldError("object capture changed")
    if first_meta.links != 1 or first_meta.attributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT):
        raise HeldError("object metadata is unsafe")
    return {
        "dev": str(first_meta.dev), "ino": str(first_meta.ino), "links": str(first_meta.links),
        "creation": str(first_meta.creation), "write": str(first_meta.write), "attributes": int(first_meta.attributes),
        "bytes": len(first), "sha256": _hash(first), "security": first_security, "streams": first_streams,
    }


def _undo_packet(value):
    keys = ("schema", "operationId", "repository", "gitDirectory", "commonDirectory", "stateRoot", "gitPins", "files", "applicationRoot", "beforeState", "appliedState", "parents")
    if not _exact(value, keys) or value["schema"] not in (UNDO_SCHEMA, UNDO_CHECKPOINT_SCHEMA):
        raise HeldError("undo input fields differ")
    application_root = _canonical_abs(value["applicationRoot"])
    if value["stateRoot"] != ntpath.join(application_root, "undo"):
        raise HeldError("undo storage identity differs")
    original_packet = _validate_evidence_input({key: value[key] for key in keys[:8]} | {"schema": EVIDENCE_SCHEMA})
    for phase, field in (("before", "beforeState"), ("applied", "appliedState")):
        state = value[field]
        if not _exact(state, ("schema", "operationId", "phase", "repository", "files")) or state["schema"] != OBJECT_STATE_SCHEMA or state["operationId"] != value["operationId"] or state["phase"] != phase or state["repository"] != value["repository"]:
            raise HeldError("undo object state scope differs")
        if len(_compact(state)) > MAX_OBJECT_STATE_BYTES or not isinstance(state["files"], list) or len(state["files"]) != len(original_packet["files"]):
            raise HeldError("undo object state bound differs")
        for index, (row, file) in enumerate(zip(state["files"], original_packet["files"])):
            backup = phase == "applied" and file.operation == "delete"
            absent = phase == "before" and file.operation == "add"
            names = tuple(_delete_backup_leaf(value["operationId"], index, file.path, git) for git in (False, True)) if backup else (None,)
            if not _exact(row, ("path", "location", "backupName", "object")) or row["path"] != file.path or row["location"] != (None if absent else "backup" if backup else "target") or row["backupName"] not in names:
                raise HeldError("undo object location differs")
            if absent:
                if row["object"] is not None:
                    raise HeldError("undo absent original differs")
            elif not isinstance(row["object"], dict):
                raise HeldError("undo object evidence missing")
    parents = value["parents"]
    if not isinstance(parents, list) or len(parents) != len(original_packet["files"]) or len(_compact(parents)) > 2_000_000:
        raise HeldError("undo ancestor bound differs")
    return value, original_packet


class UndoWriter(EvidenceApplicationWriter):
    def __init__(self, value, original_packet, raw_packet):
        reverse = {key: value[key] for key in ("operationId", "repository", "gitDirectory", "commonDirectory", "stateRoot", "gitPins")}
        reverse["schema"] = EVIDENCE_SCHEMA
        reverse["files"] = [{"path": file["path"], "before": file["after"], "after": file["before"]} for file in value["files"]]
        super().__init__(_validate_evidence_input(reverse), raw_packet)
        self.evidence = False  # super acquire must not publish reversed object evidence
        self.protocol_schema = UNDO_SCHEMA
        self.original_specs = original_packet["files"]
        self.undo_input = value
        self.application_root = value["applicationRoot"]
        self.backup_directory = None
        self.quarantine = []
        self.quarantine_ref = None
        self.rehydrated = False

    def _all_local_handles(self):
        handles = super()._all_local_handles()
        if self.backup_directory is not None:
            handles.append(self.backup_directory)
        handles.extend(pin.handle for pin, _row in self.quarantine)
        return handles

    def _assert_ancestors(self):
        live = {_norm(pin.path): pin for pin in self.directory_pins}
        for file, expected in zip(self.files, self.undo_input["parents"]):
            if not _exact(expected, ("path", "parents")) or expected["path"] != file.path or not isinstance(expected["parents"], list):
                raise HeldError("undo ancestor row differs")
            path, rows = file.parent, []
            while True:
                pin = live.get(_norm(path))
                if pin is None or pin.path != path:
                    raise HeldError("undo ancestor is missing or aliased")
                pin.refresh(ntpath.dirname(path))
                rows.append({"path": path, "dev": str(pin.meta.dev), "ino": str(pin.meta.ino)})
                if _same_path(path, self.repository):
                    break
                next_path = ntpath.dirname(path)
                if next_path == path:
                    raise HeldError("undo ancestor outside target")
                path = next_path
            if rows != expected["parents"]:
                raise HeldError("undo ancestor differs from signed terminal")

    def _assert_live_object(self, file, row):
        if file.pin is None:
            raise HeldError("undo object pin missing")
        obj = _undo_object_capture(file.pin, file.pin.parent or file.parent, None)
        if obj != row["object"]:
            raise HeldError("undo object differs from signed state")

    def _refresh_git(self):
        super()._refresh_git()
        _assert_absent(ntpath.join(self.application_root, GUARD_LEAF))
        if self.rehydrated:
            self._assert_ancestors()
            for file in self.files:
                if file.operation == "delete" and not file.restored:
                    _assert_absent(file._target)

    def _delete_backup_directory(self):
        return self.common_dir if self.git_object_storage else self.backup_directory

    def _quarantine_directory(self):
        return self.common_dir if self.git_object_storage else self.state

    def _assert_escrow_names(self):
        for index, file in enumerate(self.original_specs):
            if file.operation == "add":
                _assert_absent(ntpath.join(self._quarantine_directory().path,
                    _undo_added_leaf(self.operation_id, index, self.git_object_storage)))
            elif file.operation == "delete":
                row = self.undo_input["appliedState"]["files"][index]
                if row["backupName"] != _delete_backup_leaf(self.operation_id, index, file.path, self.git_object_storage):
                    raise HeldError("undo backup volume differs from original evidence")

    def acquire(self):
        # These are the same read/mutation handles that will perform undo. No
        # separate preview helper or close/reopen gap grants mutation authority.
        self.backup_directory = _open_directory_read(self.application_root)
        response = super().acquire()
        if self.backup_directory.meta.dev != self.state.meta.dev:
            raise HeldError("original backup volume differs")
        self.directory_pins.append(self.backup_directory)
        self._duplicate_directory_pin(self.backup_directory)
        for index, file in enumerate(self.files):
            original = self.original_specs[index]
            if getattr(file, "_missing", []):
                raise HeldError("undo target parent missing")
            file.operation, file.before, file.after = original.operation, original.before, original.after
            file.applied, file.restored = True, False
            row = self.undo_input["appliedState"]["files"][index]
            file.post_identity = (int(row["object"]["dev"]), int(row["object"]["ino"]))
            if file.operation == "delete":
                backup_root = self._delete_backup_directory().path
                file.backup_path = ntpath.join(backup_root, row["backupName"])
                pin = _open_file_read(file.backup_path, backup_root, MAX_BUNDLE_BYTES)
                if pin is None:
                    raise HeldError("undo original backup missing")
                file.pin = pin
                self._duplicate_file_pin(file)
            self._assert_live_object(file, row)
        self.rehydrated = True
        self._refresh_git()
        self.object_before_rows = self.undo_input["beforeState"]["files"]
        self.object_state_rows = self.undo_input["appliedState"]["files"]
        # This is a copy of signed original evidence, not a measurement of the
        # applied target. The host validates it against the original authority.
        data = _compact(self.undo_input["beforeState"]) + b"\n"
        path = ntpath.join(self.state_root, OBJECT_BEFORE_LEAF)
        made = _create_file(path, self.state_root, data, limit=MAX_OBJECT_STATE_BYTES)
        uid = (made.meta.dev, made.meta.ino)
        made.close()
        pin = _open_file_read(path, self.state_root, MAX_OBJECT_STATE_BYTES)
        if pin is None or pin.data != data or (pin.meta.dev, pin.meta.ino) != uid:
            raise HeldError("undo original evidence readback differs")
        self.evidence_pins.append(pin)
        handle = _duplicate_to_parent_mask(pin.handle, self.parent_process, GENERIC_READ)
        self.parent_handles.append(handle)
        self.parent_pin_records.append(_pin_record(Pin(path, "object-state", pin.handle, pin.meta, pin.data, self.state_root, handle)))
        self.object_before_ref = f"{path}#sha256={_hash(data)}"
        self.object_refs.append(self.object_before_ref)
        self.evidence, self.outcome = True, "applied"
        # The original acquired record is followed by a dedicated mapping row;
        # the undo validator never treats it as an application journal.
        self.journal.append({"phase": "undo-bound", "operationId": self.operation_id, "packetSha256": _hash(self.raw_packet)})
        response.update(journalRef=self.journal.ref, objectStateRef=self.object_before_ref)
        if self.checkpoint:
            self.checkpoint_ready(response)
        return response

    def _check_object_state(self, file):
        self._assert_live_object(file, self.undo_input["appliedState"]["files"][self.files.index(file)])

    def _transition_file_pin(self, file, role, expected=None, expected_identity=None, allow_write_time_change=False):
        super()._transition_file_pin(file, role, expected, expected_identity, allow_write_time_change)
        row = self.undo_input["beforeState" if file.restored and file.operation == "modify" else "appliedState"]["files"][self.files.index(file)]
        self._assert_live_object(file, row)

    def _move_added_to_quarantine(self, file):
        self._start(file, "rollback")
        self._upgrade_file_pin(file, file.after, file.post_identity)
        self._close_target_parent_pin(file)
        quarantine_directory = self._quarantine_directory()
        quarantine_root = quarantine_directory.path
        destination = ntpath.join(quarantine_root, _undo_added_leaf(self.operation_id, self.files.index(file), self.git_object_storage))
        source_directory = self._directory_pin_for_path(file.parent)
        snapshots = []
        try:
            for directory in (source_directory, quarantine_directory):
                snapshots.append((directory, self._close_directory_for_mutation(directory)))
            _assert_absent(destination)
            _rename_no_replace(file.pin.handle, destination)
        finally:
            self._restore_directory_snapshots(snapshots)
        file.pin.path, file.pin.parent = destination, quarantine_root
        data, meta = _rename_meta(file.pin, destination, quarantine_root, file.pin.meta)
        file.pin.data, file.pin.meta = data, meta
        self._duplicate_file_pin(file)
        self._downgrade_file_pin(file, file.after, file.post_identity)
        _assert_absent(file._target)
        self.quarantine.append((file.pin, {"path": file.path, "name": ntpath.basename(destination),
                                         "object": self.undo_input["appliedState"]["files"][self.files.index(file)]["object"]}))
        self._done(file, "rollback", data, meta)
        file.pin, file.restored = None, True

    def _restore_modified(self, file):
        self._start(file, "rollback")
        self._upgrade_file_pin(file, file.after, file.post_identity)
        set_time = ctypes.WinDLL("kernel32", use_last_error=True).SetFileTime
        set_time.argtypes = [wintypes.HANDLE, ctypes.POINTER(FILETIME), ctypes.POINTER(FILETIME), ctypes.POINTER(FILETIME)]
        set_time.restype = wintypes.BOOL
        frozen = FILETIME(0xffffffff, 0xffffffff)
        _check(set_time(file.pin.handle.value, None, None, ctypes.byref(frozen)), "freeze undo write time")
        data = _write_existing(file.pin, file.before or b"", file.parent)
        original = self.undo_input["beforeState"]["files"][self.files.index(file)]["object"]
        value = int(original["write"])
        timestamp = FILETIME(value & 0xffffffff, value >> 32)
        _check(set_time(file.pin.handle.value, None, None, ctypes.byref(timestamp)), "restore original write time")
        data, meta = _read_handle(file.pin.handle, file.pin.path, file.parent, MAX_BUNDLE_BYTES)
        file.pin.data, file.pin.meta = data, meta
        file.restored = True
        self._downgrade_file_pin(file, file.before, file.post_identity)
        self._assert_live_object(file, {"object": original})
        self._done(file, "rollback", file.pin.data, file.pin.meta)

    def _rollback_one(self, file):
        self._check_object_state(file)
        if file.operation == "add":
            self._move_added_to_quarantine(file)
        elif file.operation == "modify":
            self._restore_modified(file)
        else:
            super()._rollback_one(file)

    def _publish_object_state(self, phase):
        ref = super()._publish_object_state(phase)
        if phase == "rolled_back" and self.object_state_rows != self.undo_input["beforeState"]["files"]:
            raise HeldError("undo does not match exact original state")
        return ref

    def _check_quarantine(self):
        root = self._quarantine_directory().path
        for pin, row in self.quarantine:
            if pin.path != ntpath.join(root, row["name"]) or _undo_object_capture(pin, root, None) != row["object"]:
                raise HeldError("undo quarantine differs")

    def rollback(self):
        response = super().rollback()
        if response["outcome"] == "rolled_back":
            self._check_quarantine()
            data = _compact({"schema": QUARANTINE_SCHEMA, "operationId": self.operation_id,
                             "files": [row for _pin, row in self.quarantine]}) + b"\n"
            path = ntpath.join(self.state_root, "undo-quarantine.json")
            made = _create_file(path, self.state_root, data, limit=MAX_OBJECT_STATE_BYTES)
            made.close()
            pin = _open_file_read(path, self.state_root, MAX_OBJECT_STATE_BYTES)
            if pin is None or pin.data != data:
                raise HeldError("quarantine evidence readback differs")
            self.evidence_pins.append(pin)
            handle = _duplicate_to_parent_mask(pin.handle, self.parent_process, GENERIC_READ)
            self.parent_handles.append(handle)
            self.parent_pin_records.append(_pin_record(Pin(path, "object-state", pin.handle, pin.meta, pin.data, self.state_root, handle)))
            self.quarantine_ref = f"{path}#sha256={_hash(data)}"
            self.object_refs.append(self.quarantine_ref)
        response["quarantineRef"] = self.quarantine_ref
        return response

    def _verify_object_finish(self):
        super()._verify_object_finish()
        self._check_quarantine()


def main():
    writer = None
    try:
        raw = _read_protocol_line(MAX_PROTOCOL_BYTES)
        value, original = _undo_packet(_json_load(raw[:-1]))
        writer = UndoWriter(value, original, raw[:-1])
        if value["schema"] == UNDO_CHECKPOINT_SCHEMA:
            writer.protocol_schema = UNDO_CHECKPOINT_SCHEMA
            writer.checkpoint = True
        _emit_native(writer.acquire())
        if writer.checkpoint:
            _emit_native(writer.bind_intent(_json_load(_read_protocol_line(16000)[:-1])))
        command = _json_load(_read_protocol_line(256)[:-1])
        if command != {"schema": writer.protocol_schema, "action": "rollback"}:
            raise HeldError("undo command differs")
        _emit_native(writer.rollback())
        command = _json_load(_read_protocol_line(256)[:-1])
        if command != {"schema": writer.protocol_schema, "action": "finish"}:
            raise HeldError("undo finish differs")
        _emit_native(writer.finish())
        writer.release_for_finish()
        return 0
    except Exception:
        return 1
    finally:
        if writer is not None and not writer.finished:
            for value in reversed(writer._all_local_handles()):
                try:
                    value.close()
                except Exception:
                    pass


if __name__ == "__main__":
    raise SystemExit(main())
