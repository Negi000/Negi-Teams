#!/usr/bin/env python3
"""Windows native writer for one accepted Task result.

This file is deliberately a protocol participant, not a general purpose file
copy utility.  The trusted TypeScript bridge supplies an authenticated,
host-created operation packet and bootstraps this module from an in-memory
source snapshot.  The writer keeps a durable guard and a per-step journal in
the operation directory, uses Win32 handles for every target pin, and never
executes Git or arbitrary commands.

The owner lifecycle module is executed in the same private bootstrap module.
It supplies the common JSON, identity, and native handle primitives.  There is
no import by pathname here: the bridge verifies both source snapshots before
starting Python.
"""

from __future__ import annotations

import base64
import ctypes
import hashlib
import json
import ntpath
import os
import re
import sys
import unicodedata
from ctypes import wintypes
from dataclasses import dataclass, field
from typing import Any, Iterable


SCHEMA = "negi-task-application-native/1"
EVIDENCE_SCHEMA = "negi-task-application-native/2"
CHECKPOINT_SCHEMA = "negi-task-application-native/3"
LEASE_SCHEMA = "negi-task-application-native-lease/1"
GUARD_SCHEMA = "negi-task-application-native-guard/1"
JOURNAL_SCHEMA = "negi-task-application-native-journal/1"
OBJECT_STATE_SCHEMA = "negi-task-application-object-state/1"

MAX_FILES = 100
MAX_BUNDLE_BYTES = 20_000_000
MAX_PATH_TEXT = 4096
MAX_OPERATION_TEXT = 100
MAX_JOURNAL_BYTES = 64_000_000
MAX_RECORD_BYTES = 32_000_000
MAX_GIT_PIN_BYTES = 10_000_000
MAX_PROTOCOL_BYTES = 48_000_000
MAX_OBJECT_STATE_BYTES = 2_000_000
MAX_SECURITY_BYTES = 65_536
MAX_STREAM_BYTES = 10_000_000
MAX_STREAMS_FILE = 64
MAX_STREAMS_TOTAL = 256
MAX_STREAM_DATA = 20_000_000

# These leaves are intentionally separate from the execution-owner lease
# names.  The cooperative lock is in the common Git directory; guard,
# journal, and backups are in the parent-owned operation directory.
APPLICATION_LOCK_LEAF = "negi-task-application.lock"
GUARD_LEAF = "application.guard.json"
JOURNAL_LEAF = "application.journal.jsonl"
OBJECT_BEFORE_LEAF = "object-before.json"
OBJECT_APPLIED_LEAF = "object-applied.json"
OBJECT_ROLLED_BACK_LEAF = "object-rolled-back.json"
BACKUP_PREFIX = "application-backup-"
GIT_BACKUP_PREFIX = "negi-retained-original-"
GIT_UNDO_PREFIX = "negi-retained-undo-"

GENERIC_READ = 0x80000000
GENERIC_WRITE = 0x40000000
DELETE_ACCESS = 0x00010000
SYNCHRONIZE = 0x00100000
FILE_SHARE_READ = 0x00000001
FILE_SHARE_WRITE = 0x00000002
FILE_SHARE_DELETE = 0x00000004
OPEN_EXISTING = 3
CREATE_NEW = 1
FILE_BEGIN = 0
FILE_CURRENT = 1
FILE_END = 2
FILE_FLAG_WRITE_THROUGH = 0x80000000
FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000
FILE_FLAG_BACKUP_SEMANTICS = 0x02000000
FILE_FLAG_DELETE_ON_CLOSE = 0x04000000
FILE_ATTRIBUTE_NORMAL = 0x00000080
FILE_ATTRIBUTE_DIRECTORY = 0x00000010
FILE_ATTRIBUTE_REPARSE_POINT = 0x00000400
FILE_RENAME_INFO_CLASS = 3
FILE_DISPOSITION_INFO_CLASS = 4
FILE_SHARE_ALL = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE
WAIT_TIMEOUT = 0x00000102
DUPLICATE_CLOSE_SOURCE = 0x00000001
ERROR_FILE_NOT_FOUND = 2
ERROR_PATH_NOT_FOUND = 3
ERROR_ACCESS_DENIED = 5
ERROR_INVALID_HANDLE = 6
ERROR_ALREADY_EXISTS = 183
ERROR_FILE_EXISTS = 80
ERROR_SHARING_VIOLATION = 32
ERROR_LOCK_VIOLATION = 33
ERROR_DELETE_PENDING = 303
ERROR_INSUFFICIENT_BUFFER = 122

SHA_RE = re.compile(r"^[a-f0-9]{64}$")
OP_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}$")


class ApplicationError(Exception):
    """A protocol, identity, or native safety failure."""


class HeldError(ApplicationError):
    """The operation must remain held for explicit reconciliation."""


class KnownMutationError(ApplicationError):
    """A mutation failed while its exact owner handle is still known."""


def _assert_application_volumes(repository: int, git: int, common: int, storage: int, allow_separate: bool,
                                allow_external_git: bool = False) -> bool:
    if repository != git or repository != common:
        # External metadata never receives target objects: this layout keeps
        # deletion backups and undo quarantine in repository-volume state.
        if not (allow_external_git and allow_separate and repository == storage and git == common):
            raise HeldError("application Git roots are on different volumes")
    if repository != storage and not allow_separate:
        raise HeldError("application changes require same-volume storage")
    return repository != storage


def _delete_backup_leaf(operation: str, index: int, path: str, git_storage: bool) -> str:
    prefix = GIT_BACKUP_PREFIX if git_storage else BACKUP_PREFIX
    return f"{prefix}{operation}-{index + 1}-{_hash(path)[:16]}.bin"


def _undo_added_leaf(operation: str, index: int, git_storage: bool) -> str:
    return f"{GIT_UNDO_PREFIX}{operation}-{index + 1}.bin" if git_storage else f"undo-added-{index + 1}.bin"


def _hash(value: bytes | str) -> str:
    return hashlib.sha256(value.encode("utf-8") if isinstance(value, str) else value).hexdigest()


def _compact(value: Any) -> bytes:
    try:
        return json.dumps(value, ensure_ascii=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    except (TypeError, ValueError) as exc:
        raise ApplicationError("JSON serialization failed") from exc


def _exact(value: Any, keys: Iterable[str]) -> bool:
    return isinstance(value, dict) and set(value.keys()) == set(keys)


def _b64(value: Any, allow_empty: bool = True) -> bytes:
    if not isinstance(value, str) or len(value) % 4 == 1 or (not value and not allow_empty):
        raise ApplicationError("invalid base64")
    try:
        return base64.b64decode(value.encode("ascii"), validate=True)
    except (UnicodeEncodeError, ValueError, base64.binascii.Error) as exc:
        raise ApplicationError("invalid base64") from exc


def _b64_text(value: bytes) -> str:
    return base64.b64encode(value).decode("ascii")


def _norm(path: str) -> str:
    value = ntpath.normpath(path.replace("/", "\\"))
    if value.startswith("\\\\?\\"):
        value = value[4:]
    return value.casefold()


def _same_path(left: str, right: str) -> bool:
    return _norm(left) == _norm(right)


def _path_key(value: str) -> str:
    return unicodedata.normalize("NFC", value).casefold()


def _inside(root: str, path: str) -> bool:
    try:
        relative = ntpath.relpath(path, root)
    except ValueError:
        return False
    return relative == "." or relative != ".." and not relative.startswith("..\\") and not ntpath.isabs(relative)


def _safe_leaf(value: Any) -> bool:
    return (
        isinstance(value, str)
        and 0 < len(value) <= 255
        and value not in (".", "..")
        and ntpath.basename(value) == value
        and "\\" not in value
        and "/" not in value
        and "\x00" not in value
    )


def _safe_file_path(value: Any) -> bool:
    if not isinstance(value, str) or not value or len(value) > MAX_PATH_TEXT:
        return False
    if value.startswith("/") or "\\" in value or ":" in value or "\x00" in value:
        return False
    parts = value.split("/")
    for part in parts:
        if not part or len(part) > 255 or part in (".", "..", ".git"):
            return False
        if part.endswith((".", " ")) or any(ord(char) < 32 for char in part):
            return False
        if re.fullmatch(r"(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?", part, re.IGNORECASE):
            return False
    return True


def _canonical_abs(value: Any) -> str:
    if not isinstance(value, str) or not value or len(value) > MAX_PATH_TEXT or "\x00" in value:
        raise ApplicationError("absolute path invalid")
    if not ntpath.isabs(value):
        raise ApplicationError("absolute path required")
    return ntpath.normpath(value.replace("/", "\\"))


def _exists_any(path: str) -> bool:
    # lexists deliberately treats a reparse point as present.  The following
    # native open then classifies a link as unsafe instead of following it.
    try:
        return os.path.lexists(path)
    except OSError as exc:
        raise HeldError("path presence is unknown") from exc


def _read_protocol_line(limit: int) -> bytes:
    """Read one bounded frame without losing BufferedReader read-ahead."""
    stream = getattr(sys.stdin, "buffer", sys.stdin)
    raw = stream.readline(limit + 1)
    if not raw or len(raw) > limit or not raw.endswith(b"\n") or raw.count(b"\n") != 1 or b"\r" in raw:
        raise ApplicationError("protocol line missing or too large")
    return raw


if os.name == "nt":
    # The owner snapshot defines KERNEL32, Handle, FileMeta, PinnedFile,
    # _safe_directory, _read_handle, _verify_file, _seek_start, _mark_delete,
    # _open_live_parent, and related primitives.  The bindings below are the
    # small mutation additions required by this writer.
    _SetEndOfFile = KERNEL32.dll.SetEndOfFile
    _SetEndOfFile.argtypes = [wintypes.HANDLE]
    _SetEndOfFile.restype = wintypes.BOOL
    _CreateDirectoryW = KERNEL32.dll.CreateDirectoryW
    _CreateDirectoryW.argtypes = [wintypes.LPCWSTR, wintypes.LPVOID]
    _CreateDirectoryW.restype = wintypes.BOOL
    _RemoveDirectoryW = KERNEL32.dll.RemoveDirectoryW
    _RemoveDirectoryW.argtypes = [wintypes.LPCWSTR]
    _RemoveDirectoryW.restype = wintypes.BOOL
    _GetFileAttributesW = KERNEL32.dll.GetFileAttributesW
    _GetFileAttributesW.argtypes = [wintypes.LPCWSTR]
    _GetFileAttributesW.restype = wintypes.DWORD
    _GetFileInformationByHandleEx = KERNEL32.dll.GetFileInformationByHandleEx
    _GetFileInformationByHandleEx.argtypes = [wintypes.HANDLE, wintypes.INT, wintypes.LPVOID, wintypes.DWORD]
    _GetFileInformationByHandleEx.restype = wintypes.BOOL
    _Advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
    _GetKernelObjectSecurity = _Advapi32.GetKernelObjectSecurity
    _GetKernelObjectSecurity.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    _GetKernelObjectSecurity.restype = wintypes.BOOL


def _win(operation: str) -> ApplicationError:
    return ApplicationError(f"{operation} ({ctypes.get_last_error()})")


def _check(ok: Any, operation: str) -> None:
    if not ok:
        raise _win(operation)


def _set_end(handle: Any) -> None:
    _check(_SetEndOfFile(handle.value), "SetEndOfFile")


def _seek(handle: Any, offset: int, method: int) -> None:
    _check(KERNEL32.SetFilePointerEx(handle.value, ctypes.c_longlong(offset), None, method), "SetFilePointerEx")


def _write_all(handle: Any, data: bytes, limit: int = MAX_RECORD_BYTES) -> None:
    if len(data) > limit:
        raise ApplicationError("native write exceeds bound")
    if not data:
        _set_end(handle)
        _check(KERNEL32.FlushFileBuffers(handle.value), "FlushFileBuffers")
        return
    buffer = ctypes.create_string_buffer(data)
    offset = 0
    while offset < len(data):
        requested = min(len(data) - offset, 1024 * 1024)
        view = (ctypes.c_ubyte * requested).from_buffer(buffer, offset)
        written = wintypes.DWORD()
        _check(KERNEL32.WriteFile(handle.value, view, requested, ctypes.byref(written), None), "WriteFile")
        if not written.value:
            raise ApplicationError("native write made no progress")
        offset += int(written.value)
    _set_end(handle)
    _check(KERNEL32.FlushFileBuffers(handle.value), "FlushFileBuffers")


def _write_existing(pin: Any, data: bytes, parent: str, limit: int = MAX_BUNDLE_BYTES) -> bytes:
    """Replace bytes through an already pinned regular-file handle."""
    try:
        current = _read_handle(pin.handle, pin.path, parent, limit)
        if not _same_file_meta(current[1], pin.meta) or current[0] != pin.data:
            raise HeldError("owned file changed before write")
        _seek(pin.handle, 0, FILE_BEGIN)
        _write_all(pin.handle, data, limit)
        readback, meta = _read_handle(pin.handle, pin.path, parent, limit)
        if readback != data:
            raise KnownMutationError("write readback differs")
        pin.data, pin.meta = readback, meta
        return readback
    except HeldError:
        raise
    except KnownMutationError:
        raise
    except (ApplicationError, OSError) as exc:
        raise KnownMutationError("native write failed") from exc


def _flush_read(pin: Any, parent: str, limit: int = MAX_BUNDLE_BYTES) -> tuple[bytes, Any]:
    try:
        data, meta = _read_handle(pin.handle, pin.path, parent, limit)
        if not _same_file_meta(meta, pin.meta):
            raise HeldError("owned file metadata changed")
        return data, meta
    except HeldError:
        raise
    except Exception as exc:
        raise HeldError("owned file state unknown") from exc


def _file_meta_tuple(meta: Any) -> tuple[int, int, int, int, int, int, int]:
    """Capture all stable file identity fields, including native timestamps."""
    return (
        int(meta.dev),
        int(meta.ino),
        int(meta.links),
        int(meta.creation),
        int(meta.write),
        int(meta.attributes),
        int(meta.size),
    )


def _same_file_meta(left: Any, right: Any) -> bool:
    return _file_meta_tuple(left) == _file_meta_tuple(right)


def _same_file_meta_except_write(left: Any, right: Any) -> bool:
    left_values, right_values = _file_meta_tuple(left), _file_meta_tuple(right)
    return left_values[:4] == right_values[:4] and left_values[5:] == right_values[5:]


@dataclass
class FileSpec:
    path: str
    before: bytes | None
    after: bytes | None
    operation: str
    parent: str = ""
    pin: Any | None = None
    parent_dirs: list[Any] = field(default_factory=list)
    created_dirs: list[Any] = field(default_factory=list)
    applied: bool = False
    restored: bool = False
    post_identity: tuple[int, int] | None = None
    backup_path: str | None = None


@dataclass
class DirectoryPin:
    path: str
    handle: Any
    meta: Any
    application_access: int = GENERIC_READ

    def refresh(self, parent: str | None = None) -> None:
        current = _safe_directory(self.handle, self.path, parent)
        if (current.dev, current.ino, current.links) != (self.meta.dev, self.meta.ino, self.meta.links):
            raise HeldError("owned directory changed")

    def close(self) -> None:
        self.handle.close()


@dataclass
class Pin:
    path: str
    kind: str
    handle: Any
    meta: Any
    data: bytes | None
    parent: str | None
    parent_handle: str | None = None
    application_access: int = GENERIC_READ

    def close(self) -> None:
        self.handle.close()


def _open_directory_full(path: str, parent: str | None = None) -> DirectoryPin:
    return _open_directory_role(path, parent, GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS, FILE_SHARE_READ, GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS)


def _open_directory_read(path: str, parent: str | None = None) -> DirectoryPin:
    return _open_directory_role(path, parent, GENERIC_READ, FILE_SHARE_READ, GENERIC_READ)


def _open_directory_role(path: str, parent: str | None, access: int, share: int, pin_access: int) -> DirectoryPin:
    value = KERNEL32.CreateFileW(
        path,
        access,
        share,
        None,
        OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
        None,
    )
    if _invalid_handle(value):
        raise _win("CreateFile directory")
    handle = Handle(value)
    try:
        meta = _safe_directory(handle, path, parent)
        return DirectoryPin(path, handle, meta, pin_access)
    except Exception:
        handle.close()
        raise


def _open_file_full(path: str, parent: str, limit: int = MAX_BUNDLE_BYTES) -> Any | None:
    return _open_file_role(path, parent, limit, GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS, FILE_SHARE_READ, GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS)


def _open_file_read(path: str, parent: str, limit: int = MAX_BUNDLE_BYTES) -> Any | None:
    return _open_file_role(path, parent, limit, GENERIC_READ, FILE_SHARE_READ, GENERIC_READ)


def _open_file_role(path: str, parent: str, limit: int, access: int, share: int, pin_access: int) -> Any | None:
    value = KERNEL32.CreateFileW(
        path,
        access,
        share,
        None,
        OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT,
        None,
    )
    if _invalid_handle(value):
        error = _last_error()
        if error in (ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND):
            return None
        raise _win("CreateFile pinned file")
    handle = Handle(value)
    try:
        _verify_file(handle, path, parent, limit)
        data, meta = _read_handle(handle, path, parent, limit)
        pin = PinnedFile(path, limit, handle, data, meta)
        pin.application_access = pin_access
        pin.application_parent = parent
        return pin
    except Exception:
        handle.close()
        raise


def _create_file(path: str, parent: str, data: bytes, delete_on_close: bool = False, limit: int = MAX_RECORD_BYTES) -> Any:
    flags = FILE_ATTRIBUTE_NORMAL | FILE_FLAG_WRITE_THROUGH
    if delete_on_close:
        flags |= FILE_FLAG_DELETE_ON_CLOSE
    value = KERNEL32.CreateFileW(
        path,
        GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS,
        FILE_SHARE_READ,
        None,
        CREATE_NEW,
        flags,
        None,
    )
    if _invalid_handle(value):
        error = _last_error()
        if error in (ERROR_FILE_EXISTS, ERROR_ALREADY_EXISTS):
            raise HeldError("CREATE_NEW collider")
        raise _win("CreateFile CREATE_NEW")
    handle = Handle(value)
    try:
        _write_all(handle, data, limit)
        readback, meta = _read_handle(handle, path, parent, limit)
        if readback != data:
            raise ApplicationError("CREATE_NEW readback differs")
        pin = PinnedFile(path, limit, handle, readback, meta)
        pin.application_access = GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS
        pin.application_parent = parent
        return pin
    except Exception:
        handle.close()
        raise


def _create_directory(path: str, parent: str) -> DirectoryPin:
    if not _CreateDirectoryW(path, None):
        error = _last_error()
        if error in (ERROR_ALREADY_EXISTS, ERROR_FILE_EXISTS):
            raise HeldError("directory CREATE collision")
        raise _win("CreateDirectory")
    return _open_directory_read(path, parent)


def _remove_directory(pin: DirectoryPin) -> None:
    pin.refresh(ntpath.dirname(pin.path))
    # Mark the exact pinned object before releasing either copy of its handle.
    # Closing first and deleting by path could remove a replacement directory.
    _mark_delete(pin.handle)


def _open_parent_chain(
    repository: str,
    relative: str,
    allow_missing: bool,
    cache: dict[str, DirectoryPin] | None = None,
) -> tuple[str, list[DirectoryPin], list[str]]:
    """Open existing parents and return missing components for an add."""
    parent = repository
    pins: list[DirectoryPin] = []
    missing: list[str] = []
    parts = relative.split("/")[:-1]
    for index, part in enumerate(parts):
        try:
            names = os.listdir(parent)
        except OSError as exc:
            raise HeldError("target parent enumeration failed") from exc
        aliases = [name for name in names if _path_key(name) == _path_key(part)]
        if len(aliases) > 1 or aliases and aliases[0] != part:
            raise HeldError("target parent aliases collide")
        if aliases:
            next_path = ntpath.join(parent, part)
            key = _norm(next_path)
            pin = cache.get(key) if cache is not None else None
            if pin is None:
                try:
                    pin = _open_directory_read(next_path, parent)
                except Exception as exc:
                    raise HeldError("target parent is not a regular directory") from exc
                if cache is not None:
                    cache[key] = pin
            pins.append(pin)
            parent = next_path
        else:
            if not allow_missing:
                raise HeldError("target parent is missing")
            missing.extend(parts[index:])
            break
    return parent, pins, missing


def _target_alias(
    repository: str,
    relative: str,
    cache: dict[str, DirectoryPin] | None = None,
) -> tuple[str, list[DirectoryPin], list[str], bool]:
    parent, pins, missing = _open_parent_chain(repository, relative, allow_missing=True, cache=cache)
    leaf = relative.split("/")[-1]
    try:
        names = os.listdir(parent)
    except OSError as exc:
        raise HeldError("target parent enumeration failed") from exc
    aliases = [name for name in names if _path_key(name) == _path_key(leaf)]
    if len(aliases) > 1 or aliases and aliases[0] != leaf:
        raise HeldError("target file aliases collide")
    return ntpath.join(parent, leaf), pins, missing, bool(aliases)


def _probe_path(path: str) -> tuple[bool, int]:
    """Return (exists, Win32 error) without treating sharing as absence."""
    value = KERNEL32.CreateFileW(
        path,
        GENERIC_READ,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        None,
        OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
        None,
    )
    if _invalid_handle(value):
        error = _last_error()
        if error in (ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND):
            return False, error
        return True, error
    handle = Handle(value)
    try:
        return True, 0
    finally:
        handle.close()


def _assert_absent(path: str) -> None:
    exists, error = _probe_path(path)
    if exists:
        if error in (ERROR_DELETE_PENDING, ERROR_SHARING_VIOLATION):
            raise HeldError("delete state is unknown")
        raise HeldError("path unexpectedly exists")


def _close_parent_pin(pin: Pin, process: Any) -> None:
    if pin.parent_handle is not None:
        _close_parent_handle(process, pin.parent_handle)
        pin.parent_handle = None


def _duplicate_to_parent(source: Any, process: Any, access: int) -> str:
    target = wintypes.HANDLE()
    _check(
        KERNEL32.DuplicateHandle(
            KERNEL32.GetCurrentProcess(),
            source.value,
            process.value,
            ctypes.byref(target),
            access,
            False,
            0,
        ),
        "DuplicateHandle application parent",
    )
    numeric = getattr(target, "value", target)
    if numeric is None or int(numeric) <= 0:
        raise ApplicationError("duplicated application parent handle invalid")
    return str(int(numeric))


def _identity(meta: Any) -> dict[str, str]:
    return {"dev": str(meta.dev), "ino": str(meta.ino)}


def _pin_record(pin: Pin) -> dict[str, Any]:
    return {
        "path": pin.path,
        "kind": pin.kind,
        "handle": pin.parent_handle,
        "identity": _identity(pin.meta),
        "sha256": _hash(pin.data) if pin.data is not None else None,
    }


def _directory_pin_record(pin: DirectoryPin, parent_handle: str) -> dict[str, Any]:
    return {
        "path": pin.path,
        "kind": "directory",
        "handle": parent_handle,
        "identity": _identity(pin.meta),
        "sha256": None,
    }


def _validate_input(value: Any) -> dict[str, Any]:
    fields = ("schema", "operationId", "repository", "gitDirectory", "commonDirectory", "stateRoot", "gitPins", "files")
    if not _exact(value, fields) or value["schema"] != SCHEMA:
        raise ApplicationError("application input fields invalid")
    operation = value["operationId"]
    if not isinstance(operation, str) or OP_RE.fullmatch(operation) is None:
        raise ApplicationError("operation id invalid")
    roots = {name: _canonical_abs(value[name]) for name in ("repository", "gitDirectory", "commonDirectory", "stateRoot")}
    if not isinstance(value["gitPins"], list) or len(value["gitPins"]) > 40:
        raise ApplicationError("Git pin count invalid")
    if not isinstance(value["files"], list) or not value["files"] or len(value["files"]) > MAX_FILES:
        raise ApplicationError("application file count invalid")
    total = 0
    files: list[FileSpec] = []
    seen: list[str] = []
    for raw in value["files"]:
        if not _exact(raw, ("path", "before", "after")) or not _safe_file_path(raw["path"]):
            raise ApplicationError("application file path invalid")
        path = raw["path"]
        target = ntpath.join(roots["repository"], *path.split("/"))
        if any(_inside(roots[name], target) for name in ("gitDirectory", "commonDirectory")):
            raise HeldError("application target overlaps Git metadata")
        key = _path_key(path)
        if any(key == other or key.startswith(other + "/") or other.startswith(key + "/") for other in seen):
            raise ApplicationError("application file paths collide")
        seen.append(key)
        before = None if raw["before"] is None else _b64(raw["before"])
        after = None if raw["after"] is None else _b64(raw["after"])
        if before is None and after is None:
            raise ApplicationError("application file has no result")
        total += len(before or b"") + len(after or b"")
        if total > MAX_BUNDLE_BYTES:
            raise ApplicationError("application bundle exceeds bound")
        operation_name = "add" if before is None else "delete" if after is None else "modify"
        files.append(FileSpec(path, before, after, operation_name))
    git_pins: list[tuple[str, bytes | None]] = []
    seen_git: set[str] = set()
    for raw in value["gitPins"]:
        if not _exact(raw, ("path", "bytes")):
            raise ApplicationError("Git pin fields invalid")
        path = _canonical_abs(raw["path"])
        key = _norm(path)
        if key in seen_git:
            raise ApplicationError("Git pin duplicate")
        seen_git.add(key)
        data = None if raw["bytes"] is None else _b64(raw["bytes"])
        if data is not None and len(data) > MAX_GIT_PIN_BYTES:
            raise ApplicationError("Git pin too large")
        git_pins.append((path, data))
    if any(
        _inside(root, roots["stateRoot"]) or _inside(roots["stateRoot"], root)
        for root in (roots["repository"], roots["gitDirectory"], roots["commonDirectory"])
    ):
        raise ApplicationError("state root overlaps a protected root")
    if not _inside(roots["commonDirectory"], roots["gitDirectory"]):
        raise ApplicationError("Git directory is outside common directory")
    return {"operationId": operation, **roots, "gitPins": git_pins, "files": files}


def _validate_evidence_input(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict) or value.get("schema") not in (EVIDENCE_SCHEMA, CHECKPOINT_SCHEMA):
        raise ApplicationError("application evidence input schema invalid")
    normalized = dict(value)
    normalized["schema"] = SCHEMA
    return _validate_input(normalized)


def _pending_git_locks(
    git_directory: str,
    common_directory: str,
    git_specs: Iterable[tuple[str, bytes | None]] = (),
) -> list[str]:
    paths: list[str] = []
    for root in dict.fromkeys((git_directory, common_directory)):
        try:
            names = os.listdir(root)
        except OSError as exc:
            raise HeldError("Git directory enumeration failed") from exc
        for name in names:
            if name.casefold().endswith(".lock") and _path_key(name) != _path_key(APPLICATION_LOCK_LEAF):
                paths.append(ntpath.join(root, name))
    for path, _expected in git_specs:
        lock_path = path + ".lock"
        if _exists_any(lock_path):
            paths.append(lock_path)
    return sorted(paths, key=_norm)


def _state_conflict(state_root: str) -> bool:
    for leaf in (GUARD_LEAF, JOURNAL_LEAF, OBJECT_BEFORE_LEAF, OBJECT_APPLIED_LEAF, OBJECT_ROLLED_BACK_LEAF):
        if _exists_any(ntpath.join(state_root, leaf)):
            return True
    try:
        names = os.listdir(state_root)
    except OSError as exc:
        raise HeldError("state root enumeration failed") from exc
    return any(name.startswith(BACKUP_PREFIX) for name in names)


def _application_lock_conflict(common_directory: str) -> bool:
    return _exists_any(ntpath.join(common_directory, APPLICATION_LOCK_LEAF))


class Journal:
    def __init__(self, path: str, parent: str, pin: Any):
        self.path = path
        self.parent = parent
        self.pin = pin

    @property
    def ref(self) -> str:
        return f"{self.path}#sha256={_hash(self.pin.data)}"

    def append(self, value: dict[str, Any]) -> str:
        row = {"schema": JOURNAL_SCHEMA, **value}
        data = _compact(row) + b"\n"
        current, meta = _read_handle(self.pin.handle, self.path, self.parent, MAX_JOURNAL_BYTES)
        if meta.dev != self.pin.meta.dev or meta.ino != self.pin.meta.ino or current != self.pin.data:
            raise HeldError("journal changed")
        if len(current) + len(data) > MAX_JOURNAL_BYTES:
            raise HeldError("journal exceeds bound")
        _seek(self.pin.handle, 0, FILE_END)
        _write_all(self.pin.handle, data, MAX_RECORD_BYTES)
        updated, updated_meta = _read_handle(self.pin.handle, self.path, self.parent, MAX_JOURNAL_BYTES)
        if updated != current + data or updated_meta.dev != meta.dev or updated_meta.ino != meta.ino:
            raise HeldError("journal readback differs")
        self.pin.data, self.pin.meta = updated, updated_meta
        return self.ref


class ApplicationWriter:
    def __init__(self, packet: dict[str, Any], raw_packet: bytes):
        self.packet = packet
        self.raw_packet = raw_packet
        self.protocol_schema = SCHEMA
        self.evidence = False
        self.operation_id = packet["operationId"]
        self.repository = packet["repository"]
        self.git_directory = packet["gitDirectory"]
        self.common_directory = packet["commonDirectory"]
        self.state_root = packet["stateRoot"]
        self.files: list[FileSpec] = packet["files"]
        self.git_specs: list[tuple[str, bytes | None]] = packet["gitPins"]
        self.root: DirectoryPin | None = None
        self.state: DirectoryPin | None = None
        self.git_dir: DirectoryPin | None = None
        self.common_dir: DirectoryPin | None = None
        self.parent_process: Any | None = None
        self.parent_token: str | None = None
        self.lock: Any | None = None
        self.guard: Any | None = None
        self.journal_pin: Any | None = None
        self.journal: Journal | None = None
        self.evidence_pins: list[Any] = []
        self.object_before_ref: str | None = None
        self.object_state_ref: str | None = None
        self.object_refs: list[str] = []
        self.object_before_rows: list[dict[str, Any]] | None = None
        self.object_state_rows: list[dict[str, Any]] | None = None
        self.git_pins: list[Pin] = []
        self.directory_pins: list[DirectoryPin] = []
        self.directory_cache: dict[str, DirectoryPin] = {}
        self.parent_pin_records: list[dict[str, Any]] = []
        self.parent_handles: list[str] = []
        self.outcome: str | None = None
        self.finished = False
        self.ready = False
        self.checkpoint = False
        self.git_object_storage = False
        self.intent_bound = False
        self.ready_frame_sha256 = None
        self.closed = False
        self.next_step = 0

    def _all_local_handles(self) -> list[Any]:
        handles: list[Any] = []
        for pin in self.files:
            if pin.pin is not None:
                handles.append(pin.pin.handle)
            handles.extend(pin.parent_dirs)
            handles.extend(pin.created_dirs)
        handles.extend(pin.handle for pin in self.git_pins)
        handles.extend(pin.handle for pin in self.evidence_pins)
        handles.extend(self.directory_pins)
        for value in (self.root, self.state, self.git_dir, self.common_dir, self.lock, self.guard, self.journal_pin):
            if value is not None:
                handles.append(value)
        unique: list[Any] = []
        seen: set[int] = set()
        for value in handles:
            identifier = id(value)
            if identifier not in seen:
                seen.add(identifier)
                unique.append(value)
        return unique

    def _pin_directories(self) -> None:
        assert self.root and self.state and self.git_dir and self.common_dir
        all_dirs = [self.root, self.state, self.git_dir, self.common_dir]
        for file in self.files:
            all_dirs.extend(file.parent_dirs)
        by_path: dict[str, DirectoryPin] = {}
        for directory in all_dirs:
            key = _norm(directory.path)
            if key in by_path:
                if (by_path[key].meta.dev, by_path[key].meta.ino) != (directory.meta.dev, directory.meta.ino):
                    raise HeldError("directory aliases collide")
                if directory is not by_path[key]:
                    directory.close()
                continue
            by_path[key] = directory
            self.directory_pins.append(directory)

    def _duplicate_pins(self) -> None:
        assert self.parent_process is not None
        # A transferred handle is deliberately requested with the same access
        # used by the local pin.  It remains a real parent process handle after
        # this helper exits, so an ambiguous callback cannot release the gate.
        for directory in self.directory_pins:
            handle = _duplicate_to_parent_mask(directory.handle, self.parent_process, directory.application_access)
            self.parent_handles.append(handle)
            self.parent_pin_records.append(_directory_pin_record(directory, handle))
        for pin in self.git_pins:
            handle = _duplicate_to_parent_mask(pin.handle, self.parent_process, pin.application_access)
            pin.parent_handle = handle
            self.parent_handles.append(handle)
            self.parent_pin_records.append(_pin_record(pin))
        for file in self.files:
            if file.pin is None:
                continue
            access = getattr(file.pin, "application_access", GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS)
            handle = _duplicate_to_parent_mask(file.pin.handle, self.parent_process, access)
            parent = getattr(file.pin, "parent", getattr(file.pin, "application_parent", file.parent))
            pin = Pin(file.pin.path, "file", file.pin.handle, file.pin.meta, file.pin.data, parent, handle, access)
            file.pin = pin
            self.parent_handles.append(handle)
            self.parent_pin_records.append(_pin_record(pin))
        for path, kind, value in (
            (ntpath.join(self.common_directory, APPLICATION_LOCK_LEAF), "lock", self.lock),
            (ntpath.join(self.state_root, GUARD_LEAF), "guard", self.guard),
            (ntpath.join(self.state_root, JOURNAL_LEAF), "journal", self.journal_pin),
        ):
            if value is None:
                raise ApplicationError("application pin missing")
            handle = _duplicate_to_parent_mask(value.handle, self.parent_process, GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS)
            self.parent_handles.append(handle)
            self.parent_pin_records.append({
                "path": path,
                "kind": kind,
                "handle": handle,
                "identity": _identity(value.meta),
                "sha256": _hash(value.data),
            })
        for evidence in self.evidence_pins:
            handle = _duplicate_to_parent_mask(evidence.handle, self.parent_process, GENERIC_READ)
            evidence.parent_handle = handle
            self.parent_handles.append(handle)
            self.parent_pin_records.append(_pin_record(Pin(
                evidence.path, "object-state", evidence.handle, evidence.meta, evidence.data,
                self.state_root, handle, GENERIC_READ)))

    def _duplicate_file_pin(self, file: FileSpec) -> None:
        """Transfer a newly created target handle before its outcome is signed."""
        assert self.parent_process is not None and file.pin is not None
        handle = _duplicate_to_parent_mask(
            file.pin.handle,
            self.parent_process,
            getattr(file.pin, "application_access", GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS),
        )
        access = getattr(file.pin, "application_access", GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS)
        parent = getattr(file.pin, "parent", getattr(file.pin, "application_parent", file.parent))
        pin = Pin(file.pin.path, "file", file.pin.handle, file.pin.meta, file.pin.data, parent, handle, access)
        file.pin = pin
        self.parent_handles.append(handle)
        self.parent_pin_records.append(_pin_record(pin))

    def _duplicate_directory_pin(self, directory: DirectoryPin) -> None:
        assert self.parent_process is not None
        handle = _duplicate_to_parent_mask(directory.handle, self.parent_process, directory.application_access)
        self.parent_handles.append(handle)
        self.parent_pin_records.append(_directory_pin_record(directory, handle))

    def _refresh_parent_file_record(self, file: FileSpec) -> None:
        if file.pin is None:
            return
        for index, record in enumerate(self.parent_pin_records):
            if record["path"] == file.pin.path and record["kind"] == "file":
                handle = record["handle"]
                self.parent_pin_records[index] = _pin_record(Pin(
                    file.pin.path,
                    "file",
                    file.pin.handle,
                    file.pin.meta,
                    file.pin.data,
                    getattr(file.pin, "parent", getattr(file.pin, "application_parent", file.parent)),
                    handle,
                    getattr(file.pin, "application_access", GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS),
                ))
                return

    def acquire(self) -> dict[str, Any]:
        if os.name != "nt":
            raise ApplicationError("native application writer is Windows-only")
        self.root = _open_directory_read(self.repository)
        self.state = _open_directory_read(self.state_root)
        self.git_dir = _open_directory_read(self.git_directory, ntpath.dirname(self.git_directory))
        if _same_path(self.git_directory, self.common_directory):
            self.common_dir = self.git_dir
        else:
            self.common_dir = _open_directory_read(self.common_directory, ntpath.dirname(self.common_directory))
        self.git_object_storage = _assert_application_volumes(self.root.meta.dev, self.git_dir.meta.dev,
            self.common_dir.meta.dev, self.state.meta.dev, self.checkpoint, self.checkpoint)
        if _inside(self.repository, self.state_root) or _inside(self.state_root, self.repository):
            raise HeldError("state root overlaps repository")
        if (
            _state_conflict(self.state_root)
            or _application_lock_conflict(self.common_directory)
            or _pending_git_locks(self.git_directory, self.common_directory, self.git_specs)
        ):
            raise HeldError("existing application guard or Git lock")

        for file in self.files:
            target, dirs, missing, exists = _target_alias(self.repository, file.path, self.directory_cache)
            file.parent = ntpath.dirname(target)
            file.parent_dirs = dirs
            if file.operation == "add":
                if exists:
                    raise HeldError("CREATE_NEW target collider")
                # Missing parents are created only after the cooperative lock,
                # and are recorded as owned directories for rollback.
                file.created_dirs = []
                file._missing = missing  # type: ignore[attr-defined]
            else:
                if missing or not exists:
                    raise HeldError("target preimage is missing")
                opened = _open_file_read(target, file.parent, MAX_BUNDLE_BYTES)
                if opened is None or opened.data != file.before:
                    if opened is not None:
                        opened.close()
                    raise HeldError("target preimage differs")
                file.pin = opened
                # NTFS can set ARCHIVE on mutation/rename.  Until that change
                # has an attributable preservation protocol, reject these
                # preimages before any target mutation or cooperative lock.
                if not opened.meta.attributes & 0x20:
                    raise HeldError("target without ARCHIVE is unsupported")
            file._target = target  # type: ignore[attr-defined]
        self._pin_directories()

        for path, expected in self.git_specs:
            exists, _error = _probe_path(path)
            if not exists:
                if expected is not None:
                    raise HeldError("Git pin missing")
                continue
            if expected is None:
                # A directory pin has no bytes; an existing regular file with
                # a null preimage is an unexpected Git state.
                attributes = _GetFileAttributesW(path)
                if attributes == 0xFFFFFFFF:
                    raise HeldError("Git pin attributes unknown")
                if attributes & FILE_ATTRIBUTE_DIRECTORY:
                    if any(_same_path(directory.path, path) for directory in self.directory_pins):
                        continue
                    directory = _open_directory_read(path)
                    self.directory_pins.append(directory)
                    continue
                raise HeldError("unexpected Git file pin")
            parent = ntpath.dirname(path)
            pin = _open_file_read(path, parent, MAX_GIT_PIN_BYTES)
            if pin is None or pin.data != expected:
                if pin is not None:
                    pin.close()
                raise HeldError("Git pin bytes differ")
            self.git_pins.append(Pin(path, "git", pin.handle, pin.meta, pin.data, parent))
            # Keep PinnedFile-shaped storage alive through a tiny adapter.
            self.git_pins[-1]._pinned = pin  # type: ignore[attr-defined]

        if _pending_git_locks(self.git_directory, self.common_directory, self.git_specs):
            raise HeldError("Git lock appeared during acquisition")
        self._assert_escrow_names()
        lock_path = ntpath.join(self.common_directory, APPLICATION_LOCK_LEAF)
        lock_value = {"schema": self.protocol_schema, "operationId": self.operation_id}
        if self.checkpoint:
            lock_value["packetSha256"] = _hash(self.raw_packet)
        lock_data = _compact(lock_value) + b"\n"
        self.lock = _create_file(lock_path, self.common_directory, lock_data, delete_on_close=False, limit=64_000)
        try:
            self._refresh_git()
            for file in self.files:
                if file.pin is not None:
                    data, meta = _flush_read(file.pin, file.parent)
                    if data != file.before:
                        raise HeldError("target pin changed before guard")
            guard_data = _compact({
                "schema": GUARD_SCHEMA,
                "operationId": self.operation_id,
                "repository": self.repository,
                "bundleSha256": _hash(self.raw_packet),
                "state": "held",
            }) + b"\n"
            self.guard = _create_file(ntpath.join(self.state_root, GUARD_LEAF), self.state_root, guard_data, limit=64_000)
            self.journal_pin = _create_file(ntpath.join(self.state_root, JOURNAL_LEAF), self.state_root, b"", limit=MAX_JOURNAL_BYTES)
            self.journal = Journal(ntpath.join(self.state_root, JOURNAL_LEAF), self.state_root, self.journal_pin)
            self.journal.append({"phase": "acquired", "operationId": self.operation_id, "files": len(self.files)})
            if self.evidence:
                self._publish_object_state("before")
            self.parent_process, self.parent_token = _open_live_parent(os.getppid())
            self._duplicate_pins()
            self.ready = True
            response = {
                "schema": self.protocol_schema,
                "phase": "ready",
                "operationId": self.operation_id,
                "journalRef": self.journal.ref,
                "lease": {
                    "schema": LEASE_SCHEMA,
                    "pid": os.getppid(),
                    "startToken": self.parent_token,
                    "operationId": self.operation_id,
                    "pins": self.parent_pin_records,
                },
            }
            if self.evidence:
                response["objectStateRef"] = self.object_before_ref
            if self.checkpoint:
                self.checkpoint_ready(response)
            return response
        except Exception:
            # The durable guard is intentionally left in place after any
            # ambiguity.  Local closes cannot release duplicated parent pins.
            raise

    def _refresh_git(self) -> None:
        if _pending_git_locks(self.git_directory, self.common_directory, self.git_specs):
            raise HeldError("Git lock appeared during application")
        git_by_path = {_norm(pin.path): pin for pin in self.git_pins}
        directory_by_path = {_norm(directory.path): directory for directory in self.directory_pins}
        checked_directories: set[str] = set()
        for path, expected in self.git_specs:
            key = _norm(path)
            if expected is None:
                directory = directory_by_path.get(key)
                if directory is not None:
                    try:
                        directory.refresh(ntpath.dirname(directory.path) if directory.path != self.repository else None)
                    except Exception as exc:
                        raise HeldError("Git directory pin changed") from exc
                    checked_directories.add(key)
                    continue
                # A null file pin was absent at acquisition.  Directory pins do
                # not reserve child names, so re-probe it at every boundary and
                # preserve a newly created collider instead of treating it as
                # the old absence.
                exists, error = _probe_path(path)
                if exists:
                    if error in (ERROR_DELETE_PENDING, ERROR_SHARING_VIOLATION):
                        raise HeldError("Git null pin state is unknown")
                    raise HeldError("Git null pin appeared")
                continue
            pin = git_by_path.get(key)
            if pin is None:
                raise HeldError("Git pin ownership is unknown")
            try:
                data, meta = _read_handle(pin.handle, pin.path, pin.parent or "", MAX_GIT_PIN_BYTES)
            except Exception as exc:
                raise HeldError("Git pin read failed") from exc
            if data != expected or data != pin.data or not _same_file_meta(meta, pin.meta):
                raise HeldError("Git metadata changed")
        for directory in self.directory_pins:
            key = _norm(directory.path)
            if key in checked_directories:
                continue
            try:
                directory.refresh(ntpath.dirname(directory.path) if directory.path != self.repository else None)
            except Exception as exc:
                raise HeldError("owned directory pin changed") from exc

    def _start(self, file: FileSpec, action: str) -> None:
        assert self.journal is not None
        self.next_step += 1
        file._step = self.next_step  # type: ignore[attr-defined]
        self.journal.append({
            "phase": f"{action}-start",
            "step": self.next_step,
            "path": file.path,
            "operation": file.operation,
            "beforeSha256": _hash(file.before) if file.before is not None else None,
            "afterSha256": _hash(file.after) if file.after is not None else None,
        })

    def _done(self, file: FileSpec, action: str, data: bytes | None, meta: Any | None) -> None:
        assert self.journal is not None
        self.journal.append({
            "phase": f"{action}-done",
            "step": getattr(file, "_step", self.next_step),
            "path": file.path,
            "operation": file.operation,
            "identity": _identity(meta) if meta is not None else None,
            "sha256": _hash(data) if data is not None else None,
        })

    def _ensure_missing_dirs(self, file: FileSpec) -> None:
        missing = list(getattr(file, "_missing", []))
        parent = file.parent
        if not missing:
            return
        base = file.parent
        # file.parent is the last existing directory.  Missing components are
        # created in order and each is pinned before the target file appears.
        for part in missing:
            next_path = ntpath.join(base, part)
            directory = _create_directory(next_path, base)
            file.created_dirs.append(directory)
            self.directory_pins.append(directory)
            self._duplicate_directory_pin(directory)
            base = next_path
        file.parent = base
        file._target = ntpath.join(base, file.path.split("/")[-1])  # type: ignore[attr-defined]

    def _close_target_parent_pin(self, file: FileSpec) -> None:
        assert self.parent_process is not None
        if file.pin is not None:
            record_index = next((index for index, record in enumerate(self.parent_pin_records)
                                 if record["kind"] == "file" and record["handle"] is not None and record["path"] == file.pin.path), None)
            if record_index is None:
                raise HeldError("parent target pin missing")
            handle = self.parent_pin_records[record_index]["handle"]
            _close_parent_handle(self.parent_process, handle)
            self.parent_pin_records.pop(record_index)
            if handle in self.parent_handles:
                self.parent_handles.remove(handle)
            file.pin.parent_handle = None

    def _transition_file_pin(
        self,
        file: FileSpec,
        role: str,
        expected: bytes | None = None,
        expected_identity: tuple[int, int] | None = None,
        allow_write_time_change: bool = False,
    ) -> None:
        """Close one role before acquiring the next role, with no stale lease pin.

        Read pins deliberately share only reads so an outside writer/deleter
        cannot change a target while it is stable.  That means a read pin and
        a mutation pin cannot overlap: the exact old record and local handle
        are closed first, then the next role is opened and revalidated.  A
        write may update LastWrite when its native handle closes, so the
        downgrade compares every other metadata field exactly and records the
        measured post-close timestamp from the reopened read handle.
        """
        if file.pin is None:
            raise HeldError("target pin unavailable during native role transition")
        old = file.pin
        path = old.path
        parent = getattr(old, "parent", getattr(old, "application_parent", file.parent))
        try:
            old_data, old_meta = _read_handle(old.handle, path, parent, MAX_BUNDLE_BYTES)
            if old_data != old.data or not _same_file_meta(old_meta, old.meta):
                raise HeldError("owned file changed before native role transition")
            if expected is not None and old_data != expected:
                raise HeldError("owned file bytes changed during native role transition")
            old_identity = (old_meta.dev, old_meta.ino)
            if expected_identity is not None and old_identity != expected_identity:
                raise HeldError("owned file identity changed during native role transition")

            # Remove the transferred duplicate before closing the local old
            # handle.  Clearing file.pin immediately ensures a closed handle
            # cannot be emitted in a later lease or consumed by rollback.
            self._close_target_parent_pin(file)
            file.pin = None
            old.close()
        except HeldError:
            raise
        except Exception as exc:
            file.pin = None
            raise HeldError("owned file handle close is ambiguous") from exc

        if role == "full":
            next_pin = _open_file_full(path, parent, MAX_BUNDLE_BYTES)
            allow_write_time_change = False
        elif role == "read":
            next_pin = _open_file_read(path, parent, MAX_BUNDLE_BYTES)
            # Windows may publish a native write's LastWrite time on close.
            # Reopen and re-read it as the authoritative post-close value.
        else:
            raise ApplicationError("unknown native file role")
        if next_pin is None:
            raise HeldError("target disappeared during native role transition")
        try:
            # An attribute change across the close/open gap cannot be
            # attributed to this writer.  Even an ARCHIVE-only difference
            # holds; never overwrite it to make the old evidence match.
            if next_pin.data != old_data:
                raise HeldError("owned file bytes changed during native role transition")
            next_identity = (next_pin.meta.dev, next_pin.meta.ino)
            if next_identity != old_identity or (expected_identity is not None and next_identity != expected_identity):
                raise HeldError("owned file identity changed during native role transition")
            if allow_write_time_change:
                if not _same_file_meta_except_write(next_pin.meta, old_meta):
                    raise HeldError("owned file metadata changed during native role transition")
            elif not _same_file_meta(next_pin.meta, old_meta):
                raise HeldError("owned file metadata changed during native role transition")
            rechecked_data, rechecked_meta = _read_handle(next_pin.handle, path, parent, MAX_BUNDLE_BYTES)
            if rechecked_data != next_pin.data or not _same_file_meta(rechecked_meta, next_pin.meta):
                raise HeldError("native role transition readback differs")
            next_pin.data, next_pin.meta = rechecked_data, rechecked_meta
        except HeldError:
            next_pin.close()
            raise
        except Exception as exc:
            next_pin.close()
            raise HeldError("native role transition verification failed") from exc
        next_pin.application_parent = parent
        file.pin = next_pin
        try:
            self._duplicate_file_pin(file)
        except Exception:
            # A duplicate failure leaves any successfully duplicated parent
            # handle as the durable hold; do not expose this closed local pin.
            file.pin = None
            try:
                next_pin.close()
            except Exception:
                pass
            raise

    def _upgrade_file_pin(self, file: FileSpec, expected: bytes | None = None, expected_identity: tuple[int, int] | None = None) -> None:
        self._transition_file_pin(file, "full", expected, expected_identity)

    def _downgrade_file_pin(
        self,
        file: FileSpec,
        expected: bytes | None = None,
        expected_identity: tuple[int, int] | None = None,
        allow_write_time_change: bool = False,
    ) -> None:
        self._transition_file_pin(file, "read", expected, expected_identity, allow_write_time_change)

    def _close_directory_parent_pin(self, directory: DirectoryPin) -> None:
        assert self.parent_process is not None
        for index, record in enumerate(self.parent_pin_records):
            if record["kind"] == "directory" and _same_path(record["path"], directory.path) and record["handle"] is not None:
                handle = record["handle"]
                _close_parent_handle(self.parent_process, handle)
                self.parent_pin_records.pop(index)
                if handle in self.parent_handles:
                    self.parent_handles.remove(handle)
                return
        raise HeldError("parent directory pin missing")

    def _transition_directory_pin(self, directory: DirectoryPin, role: str) -> None:
        parent = ntpath.dirname(directory.path)
        if directory.handle is None:
            raise HeldError("directory pin unavailable during native role transition")
        directory.refresh(parent)
        full_access = GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS
        if role == "full" and directory.application_access == full_access:
            return
        if role == "read" and directory.application_access == GENERIC_READ:
            return
        old_handle = directory.handle
        try:
            self._close_directory_parent_pin(directory)
            directory.handle = None
            old_handle.close()
        except HeldError:
            raise
        except Exception as exc:
            directory.handle = None
            raise HeldError("directory handle close is ambiguous") from exc
        try:
            # Directory read pins share only reads.  Close-first is required
            # before acquiring the stronger mutation role; child mutation may
            # change directory timestamps, so identity/path/links are the
            # stable fields revalidated here.
            next_directory = _open_directory_full(directory.path, parent) if role == "full" else _open_directory_read(directory.path, parent)
        except Exception as exc:
            raise HeldError("directory mutation handle acquisition failed") from exc
        if (next_directory.meta.dev, next_directory.meta.ino, next_directory.meta.links) != (directory.meta.dev, directory.meta.ino, directory.meta.links):
            next_directory.close()
            raise HeldError("directory changed during mutation handle upgrade")
        directory.handle = next_directory.handle
        directory.meta = next_directory.meta
        directory.application_access = next_directory.application_access
        try:
            self._duplicate_directory_pin(directory)
        except Exception:
            directory.handle = None
            try:
                next_directory.close()
            except Exception:
                pass
            raise

    def _upgrade_directory_pin(self, directory: DirectoryPin) -> None:
        self._transition_directory_pin(directory, "full")

    def _downgrade_directory_pin(self, directory: DirectoryPin) -> None:
        self._transition_directory_pin(directory, "read")

    def _directory_pin_for_path(self, path: str) -> DirectoryPin:
        for directory in self.directory_pins:
            if _same_path(directory.path, path):
                return directory
        raise HeldError("owned directory pin missing")

    def _close_directory_for_mutation(self, directory: DirectoryPin) -> tuple[int, int, int]:
        """Temporarily remove every local/parent directory handle for rename.

        Windows checks open handles to both source and destination directories
        while processing SetFileInformationByHandle.  The exact file handle,
        guard, and common lock remain held; the directory identity is captured
        and the read pin is restored immediately after the command.
        """
        if directory.handle is None:
            raise HeldError("directory pin unavailable before native rename")
        parent = ntpath.dirname(directory.path)
        directory.refresh(parent)
        identity = (directory.meta.dev, directory.meta.ino, directory.meta.links)
        self._close_directory_parent_pin(directory)
        old_handle = directory.handle
        directory.handle = None
        try:
            old_handle.close()
        except Exception as exc:
            raise HeldError("directory handle close is ambiguous before native rename") from exc
        return identity

    def _restore_directory_read(self, directory: DirectoryPin, identity: tuple[int, int, int]) -> None:
        parent = ntpath.dirname(directory.path)
        try:
            restored = _open_directory_read(directory.path, parent)
        except Exception as exc:
            raise HeldError("directory read pin reacquisition failed after native rename") from exc
        if (restored.meta.dev, restored.meta.ino, restored.meta.links) != identity:
            restored.close()
            raise HeldError("directory identity changed after native rename")
        directory.handle = restored.handle
        directory.meta = restored.meta
        directory.application_access = restored.application_access
        try:
            self._duplicate_directory_pin(directory)
        except Exception:
            directory.handle = None
            try:
                restored.close()
            except Exception:
                pass
            raise

    def _restore_directory_snapshots(self, snapshots: list[tuple[DirectoryPin, tuple[int, int, int]]]) -> None:
        first_error: Exception | None = None
        for directory, identity in reversed(snapshots):
            try:
                self._restore_directory_read(directory, identity)
            except Exception as exc:
                if first_error is None:
                    first_error = exc
        if first_error is not None:
            raise HeldError("directory read pin restoration is ambiguous") from first_error

    def _delete_backup_directory(self) -> DirectoryPin:
        return self.common_dir if self.git_object_storage else self.state

    def _assert_escrow_names(self) -> None:
        for file in self.files:
            if file.operation == "delete":
                _assert_absent(self._delete_backup_path(file))

    def _delete_backup_path(self, file: FileSpec) -> str:
        if file.backup_path is None:
            file.backup_path = ntpath.join(
                self._delete_backup_directory().path,
                _delete_backup_leaf(self.operation_id, self.files.index(file), file.path, self.git_object_storage),
            )
        return file.backup_path

    def _move_delete_to_backup(self, file: FileSpec) -> tuple[bytes, Any]:
        if file.pin is None:
            raise HeldError("deleted target pin unavailable")
        target = file._target  # type: ignore[attr-defined]
        backup = self._delete_backup_path(file)
        backup_directory = self._delete_backup_directory()
        backup_root = backup_directory.path
        source_directory = self._directory_pin_for_path(file.parent)
        # CREATE_NEW-style namespace protection is checked before and after
        # closing the transferred target handle.  The no-replace rename is the
        # final collider check and keeps the original object identity intact.
        _assert_absent(backup)
        self._close_target_parent_pin(file)
        directory_snapshots: list[tuple[DirectoryPin, tuple[int, int, int]]] = []
        try:
            for directory in (source_directory, backup_directory):
                directory_snapshots.append((directory, self._close_directory_for_mutation(directory)))
        except Exception:
            self._restore_directory_snapshots(directory_snapshots)
            raise
        _assert_absent(backup)
        try:
            _rename_no_replace(file.pin.handle, backup)
        except Exception as exc:
            self._restore_directory_snapshots(directory_snapshots)
            raise HeldError(f"delete backup rename failed ({exc})") from exc
        self._restore_directory_snapshots(directory_snapshots)
        file.pin.path = backup
        file.pin.parent = backup_root
        try:
            data, meta = _rename_meta(file.pin, backup, backup_root, file.pin.meta)
            if data != file.before or (meta.dev, meta.ino) != (file.pin.meta.dev, file.pin.meta.ino):
                raise HeldError("delete backup identity or bytes differ")
            _assert_absent(target)
        except HeldError:
            raise
        except Exception as exc:
            raise HeldError("delete backup verification failed") from exc
        file.pin.data, file.pin.meta = data, meta
        file.post_identity = (meta.dev, meta.ino)
        # The rename was performed by the exact full-access handle.  Re-pin
        # the same object with the stable read role before recording the done
        # row, so the parent lease never carries a closed or over-privileged
        # backup handle.
        self._duplicate_file_pin(file)
        self._downgrade_file_pin(file, data, file.post_identity, allow_write_time_change=False)
        self._downgrade_directory_pin(source_directory)
        self._downgrade_directory_pin(backup_directory)
        return data, meta

    def _apply_one(self, file: FileSpec) -> None:
        self._start(file, "apply")
        target = file._target  # type: ignore[attr-defined]
        if file.operation == "add":
            self._ensure_missing_dirs(file)
            target = file._target  # type: ignore[attr-defined]
            _assert_absent(target)
            created = _create_file(target, file.parent, file.after or b"", limit=MAX_BUNDLE_BYTES)
            file.pin = created
            self._duplicate_file_pin(file)
            file.post_identity = (created.meta.dev, created.meta.ino)
            self._downgrade_file_pin(file, file.after, file.post_identity, allow_write_time_change=True)
            file.applied = True
            self._done(file, "apply", file.pin.data, file.pin.meta)
            return
        if file.pin is None:
            raise HeldError("target pin unavailable")
        if file.pin.data != file.before:
            raise HeldError("target preimage changed")
        if file.operation == "modify":
            before_identity = (file.pin.meta.dev, file.pin.meta.ino)
            self._upgrade_file_pin(file, file.before, before_identity)
            try:
                data = _write_existing(file.pin, file.after or b"", file.parent)
            except KnownMutationError:
                raise
            file.post_identity = (file.pin.meta.dev, file.pin.meta.ino)
            self._downgrade_file_pin(file, data, file.post_identity, allow_write_time_change=True)
            file.applied = True
            self._done(file, "apply", file.pin.data, file.pin.meta)
            return
        # Delete: all child and parent handles are closed before the one
        # absence probe.  Sharing, delete-pending, and permission errors are
        # deliberately held rather than interpreted as absence.
        self._upgrade_file_pin(file, file.before, (file.pin.meta.dev, file.pin.meta.ino))
        deleted_data, deleted_meta = self._move_delete_to_backup(file)
        file.applied = True
        self._done(file, "apply", deleted_data, deleted_meta)

    def checkpoint_ready(self, response):
        self.checkpoint_pins = {}
        for kind, pin, parent in (("guard", self.guard, self.state_root), ("lock", self.lock, self.common_directory), ("journal", self.journal_pin, self.state_root)):
            data, meta = _flush_read(pin, parent)
            row = next(row for row in self.parent_pin_records if row["kind"] == kind)
            if row["identity"] != _identity(meta):
                raise HeldError("checkpoint physical identity differs")
            row["sha256"] = _hash(data)
            self.checkpoint_pins[kind] = (row["identity"], row["sha256"])
        helper, token = _open_live_parent(os.getpid())
        try:
            response["helper"] = {"pid": os.getpid(), "startToken": token}
        finally:
            helper.close()
        self.ready_frame_sha256 = _hash(_compact(response) + b"\n")

    def bind_intent(self, value):
        if not self.checkpoint or self.intent_bound or not self.ready or self.journal is None:
            raise HeldError("checkpoint bind state differs")
        if not _exact(value, ("schema", "action", "nativeReadyRef", "intentRef", "readyFrameSha256")) or value["schema"] != self.protocol_schema or value["action"] != "bind-intent" or value["readyFrameSha256"] != self.ready_frame_sha256:
            raise HeldError("checkpoint bind differs")
        prefix = "task-application-undo:" if "undo" in self.protocol_schema else "task-application:"
        for key in ("nativeReadyRef", "intentRef"):
            ref = value[key]
            if not isinstance(ref, str) or len(ref) > 4096 or not ref.startswith(prefix) or not re.fullmatch(prefix + r"[a-f0-9-]{36}#sha256=[a-f0-9]{64}", ref):
                raise HeldError("checkpoint signed reference differs")
        self._refresh_git()
        for kind, pin, parent in (("guard", self.guard, self.state_root), ("lock", self.lock, self.common_directory), ("journal", self.journal_pin, self.state_root)):
            data, meta = _flush_read(pin, parent)
            if (_identity(meta), _hash(data)) != self.checkpoint_pins[kind]:
                raise HeldError("checkpoint pin changed before bind")
        self.journal.append({"phase": "intent-bound", "operationId": self.operation_id,
                             "nativeReadyRef": value["nativeReadyRef"], "intentRef": value["intentRef"],
                             "readyFrameSha256": self.ready_frame_sha256})
        self.intent_bound = True
        return {"schema": self.protocol_schema, "phase": "intent-bound", "operationId": self.operation_id,
                "nativeReadyRef": value["nativeReadyRef"], "intentRef": value["intentRef"], "journalRef": self.journal.ref}

    def apply(self) -> dict[str, Any]:
        if self.checkpoint and not self.intent_bound:
            raise HeldError("signed intent must be bound before mutation")
        if self.outcome is not None:
            return self._outcome(self.outcome)
        if not self.ready or self.journal is None:
            raise HeldError("application writer is not ready")
        self._refresh_git()
        completed: list[FileSpec] = []
        try:
            for file in self.files:
                self._apply_one(file)
                completed.append(file)
            self._refresh_git()
            if self.evidence:
                self._publish_object_state("applied")
            self.journal.append({"phase": "outcome", "outcome": "applied", "operationId": self.operation_id})
            self.outcome = "applied"
            return self._outcome("applied")
        except KnownMutationError as exc:
            try:
                self._rollback_files(completed, include_current=True)
                self._refresh_git()
                if self.evidence:
                    self._publish_object_state("rolled_back")
                self.journal.append({"phase": "outcome", "outcome": "rolled_back", "operationId": self.operation_id, "reason": str(exc)})
                self.outcome = "rolled_back"
                return self._outcome("rolled_back")
            except Exception as rollback_error:
                self.journal.append({"phase": "outcome", "outcome": "held", "operationId": self.operation_id, "reason": str(rollback_error)})
                self.outcome = "held"
                return self._outcome("held")
        except Exception as exc:
            try:
                self.journal.append({"phase": "outcome", "outcome": "held", "operationId": self.operation_id, "reason": str(exc)})
            except Exception:
                pass
            self.outcome = "held"
            return self._outcome("held")

    def _rollback_one(self, file: FileSpec) -> None:
        self._start(file, "rollback")
        target = file._target  # type: ignore[attr-defined]
        if file.operation == "add":
            if file.pin is None:
                raise HeldError("added target pin unavailable")
            current, meta = _flush_read(file.pin, file.parent)
            if current != file.after or file.post_identity != (meta.dev, meta.ino):
                raise HeldError("added target changed before rollback")
            self._upgrade_file_pin(file, file.after, file.post_identity)
            self._close_target_parent_pin(file)
            deleted_data, deleted_meta = file.pin.data, file.pin.meta
            _mark_delete(file.pin.handle)
            file.pin.close()
            file.pin = None
            _assert_absent(target)
            for directory in reversed(file.created_dirs):
                self._upgrade_directory_pin(directory)
                _remove_directory(directory)
                self._close_directory_parent_pin(directory)
                directory.close()
                _assert_absent(directory.path)
                if directory in self.directory_pins:
                    self.directory_pins.remove(directory)
            file.restored = True
            self._done(file, "rollback", deleted_data, deleted_meta)
            return
        if file.operation == "modify":
            if file.pin is None:
                raise HeldError("modified target pin unavailable")
            current, meta = _flush_read(file.pin, file.parent)
            if current != file.after or (file.post_identity and file.post_identity != (meta.dev, meta.ino)):
                raise HeldError("modified target changed before rollback")
            self._upgrade_file_pin(file, file.after, file.post_identity)
            data = _write_existing(file.pin, file.before or b"", file.parent)
            self._downgrade_file_pin(file, data, file.post_identity, allow_write_time_change=True)
            file.restored = True
            self._done(file, "rollback", file.pin.data, file.pin.meta)
            return
        # A deleted file is restored by renaming the exact owned object back.
        # A namespace collider is never removed or overwritten.
        if file.pin is None or file.backup_path is None or not _same_path(file.pin.path, file.backup_path):
            raise HeldError("deleted target backup unavailable")
        backup_directory = self._delete_backup_directory()
        current, meta = _flush_read(file.pin, file.pin.parent or backup_directory.path)
        if current != file.before or (file.post_identity and file.post_identity != (meta.dev, meta.ino)):
            raise HeldError("deleted target backup changed before rollback")
        target_directory = self._directory_pin_for_path(file.parent)
        self._upgrade_file_pin(file, file.before, file.post_identity)
        self._close_target_parent_pin(file)
        directory_snapshots: list[tuple[DirectoryPin, tuple[int, int, int]]] = []
        try:
            for directory in (target_directory, backup_directory):
                if any(existing is directory for existing, _identity in directory_snapshots):
                    continue
                directory_snapshots.append((directory, self._close_directory_for_mutation(directory)))
        except Exception:
            self._restore_directory_snapshots(directory_snapshots)
            raise
        _assert_absent(target)
        try:
            _rename_no_replace(file.pin.handle, target)
        except Exception as exc:
            self._restore_directory_snapshots(directory_snapshots)
            raise HeldError("deleted target restore rename failed") from exc
        self._restore_directory_snapshots(directory_snapshots)
        file.pin.path = target
        file.pin.parent = file.parent
        try:
            restored_data, restored_meta = _rename_meta(file.pin, target, file.parent, file.pin.meta)
            if restored_data != file.before or (file.post_identity and file.post_identity != (restored_meta.dev, restored_meta.ino)):
                raise HeldError("deleted target restore identity or bytes differ")
            _assert_absent(file.backup_path)
        except HeldError:
            raise
        except Exception as exc:
            raise HeldError("deleted target restore verification failed") from exc
        file.pin.data, file.pin.meta = restored_data, restored_meta
        self._duplicate_file_pin(file)
        self._downgrade_file_pin(file, restored_data, (restored_meta.dev, restored_meta.ino), allow_write_time_change=False)
        file.restored = True
        self._done(file, "rollback", file.pin.data, file.pin.meta)

    def _rollback_files(self, completed: list[FileSpec], include_current: bool) -> None:
        candidates = [file for file in self.files if file.applied or include_current and getattr(file, "_step", 0) == self.next_step]
        for file in reversed(candidates):
            if not file.restored:
                self._rollback_one(file)

    def rollback(self) -> dict[str, Any]:
        if self.checkpoint and not self.intent_bound:
            raise HeldError("signed intent must be bound before mutation")
        if self.outcome == "rolled_back":
            return self._outcome("rolled_back")
        if not self.ready or self.journal is None:
            raise HeldError("application writer is not ready")
        if self.outcome != "applied":
            raise HeldError("application has no rollback state")
        try:
            self._refresh_git()
            self._rollback_files([], include_current=False)
            self._refresh_git()
            if self.evidence:
                self._publish_object_state("rolled_back")
            self.journal.append({"phase": "outcome", "outcome": "rolled_back", "operationId": self.operation_id})
            self.outcome = "rolled_back"
            return self._outcome("rolled_back")
        except Exception as exc:
            try:
                self.journal.append({"phase": "outcome", "outcome": "held", "operationId": self.operation_id, "reason": str(exc)})
            except Exception:
                pass
            self.outcome = "held"
            return self._outcome("held")

    def _outcome(self, outcome: str) -> dict[str, Any]:
        assert self.journal is not None
        response = {
            "schema": self.protocol_schema,
            "phase": "outcome",
            "operationId": self.operation_id,
            "outcome": outcome,
            "journalRef": self.journal.ref,
            "lease": {
                "schema": LEASE_SCHEMA,
                "pid": os.getppid(),
                "startToken": self.parent_token,
                "operationId": self.operation_id,
                "pins": self.parent_pin_records,
            },
        }
        if self.evidence:
            response["objectStateRef"] = None if outcome == "held" else self.object_state_ref
        return response

    def _release_delete_backup_handles(self) -> None:
        for file in self.files:
            if file.operation != "delete" or not file.applied or file.restored:
                continue
            if file.pin is None or file.backup_path is None or not _same_path(file.pin.path, file.backup_path):
                raise HeldError("delete backup ownership is unknown")
            data, meta = _flush_read(file.pin, file.pin.parent or self.state_root)
            if data != file.before or (file.post_identity and file.post_identity != (meta.dev, meta.ino)):
                raise HeldError("delete backup changed before finish")
            # The operation store owns this same-volume backup after finish.
            # Release only our exact handle; retention/undo decides when the
            # backup object may later be disposed.
            file.pin.close()
            file.pin = None

    def _verify_finish_file(self, file: FileSpec, path: str, expected: bytes, expected_identity: tuple[int, int] | None) -> None:
        if file.pin is None or not _same_path(file.pin.path, path):
            raise HeldError("owned file pin path is unknown at finish")
        parent = getattr(file.pin, "parent", file.parent) or file.parent
        data, meta = _flush_read(file.pin, parent)
        if data != expected or (expected_identity is not None and expected_identity != (meta.dev, meta.ino)):
            raise HeldError("owned file bytes or identity changed before finish")

    def _verify_finish_state(self) -> None:
        """Recheck the signed postimage while every parent lease is held.

        This is intentionally read-only and does not append a journal row.  A
        directory read pin cannot reserve a child name, so absent targets and
        null Git pins are probed explicitly immediately before the parent
        duplicates are released.
        """
        self._refresh_git()
        if self.outcome == "applied":
            for file in self.files:
                if not file.applied or file.restored:
                    raise HeldError("application file outcome is incomplete at finish")
                target = file._target  # type: ignore[attr-defined]
                if file.operation == "delete":
                    if file.backup_path is None:
                        raise HeldError("delete backup path missing at finish")
                    self._verify_finish_file(file, file.backup_path, file.before or b"", file.post_identity)
                    _assert_absent(target)
                else:
                    self._verify_finish_file(file, target, file.after or b"", file.post_identity)
        elif self.outcome == "rolled_back":
            for file in self.files:
                if not file.restored:
                    raise HeldError("rollback is incomplete at finish")
                target = file._target  # type: ignore[attr-defined]
                if file.operation == "add":
                    _assert_absent(target)
                    for directory in file.created_dirs:
                        _assert_absent(directory.path)
                elif file.operation == "modify":
                    self._verify_finish_file(file, target, file.before or b"", file.post_identity)
                else:
                    self._verify_finish_file(file, target, file.before or b"", file.post_identity)
                    if file.backup_path is None:
                        raise HeldError("restored delete backup path missing at finish")
                    _assert_absent(file.backup_path)
        else:
            raise HeldError("application outcome is unknown at finish")
        self._refresh_git()

    def _verify_object_finish(self) -> None:
        return

    def finish(self) -> dict[str, Any]:
        if self.outcome not in ("applied", "rolled_back"):
            raise HeldError("application outcome is not safely finishable")
        assert self.journal is not None and self.guard is not None and self.parent_process is not None
        # Closing parent duplicates first allows delete-pending lock and guard
        # handles to drain deterministically.  Any close ambiguity retains the
        # durable guard and cannot be repaired by guessing a path deletion.
        try:
            # All target, directory, and Git leases remain live while this
            # final read-only boundary is checked.  No journal row is appended
            # here; the previously returned journal reference stays immutable.
            self._verify_finish_state()
            self._verify_object_finish()
            for handle in list(self.parent_handles):
                _close_parent_handle(self.parent_process, handle)
            self.parent_handles.clear()
            # The original delete object is retained in operation storage
            # after finish.  Release only the exact held handle; a later
            # retention/undo gate owns disposal of that deterministic backup.
            self._release_delete_backup_handles()
            guard_path = ntpath.join(self.state_root, GUARD_LEAF)
            _mark_delete(self.guard.handle)
            self.guard.close()
            self.guard = None
            _assert_absent(guard_path)
            assert self.lock is not None
            lock_path = ntpath.join(self.common_directory, APPLICATION_LOCK_LEAF)
            _mark_delete(self.lock.handle)
            self.lock.close()
            self.lock = None
            _assert_absent(lock_path)
            self.finished = True
            return {"schema": self.protocol_schema, "phase": "finished", "operationId": self.operation_id, "journalRef": self.journal.ref}
        except Exception as exc:
            raise HeldError("application finish is ambiguous") from exc

    def release_for_finish(self) -> None:
        # The caller invokes this only after the finish response is written;
        # local cleanup is safe because parent duplicates are already closed.
        for value in reversed(self._all_local_handles()):
            try:
                value.close()
            except Exception:
                pass
        self.closed = True

    def run(self) -> int:
        first = _read_protocol_line(MAX_PROTOCOL_BYTES)
        packet_value = _json_load(first[:-1])
        packet = _validate_input(packet_value)
        self.__init__(packet, first[:-1])
        response = self.acquire()
        _emit_native(response)
        try:
            while True:
                raw = _read_protocol_line(MAX_PROTOCOL_BYTES)
                value = _json_load(raw[:-1])
                if not _exact(value, ("schema", "action")) or value["schema"] != self.protocol_schema:
                    raise ApplicationError("application command invalid")
                action = value["action"]
                if action == "apply":
                    _emit_native(self.apply())
                elif action == "rollback":
                    _emit_native(self.rollback())
                elif action == "finish":
                    result = self.finish()
                    _emit_native(result)
                    self.release_for_finish()
                    return 0
                else:
                    raise ApplicationError("application command unknown")
        except (ApplicationError, OSError, ValueError, TypeError):
            # No cleanup of the durable guard or parent duplicates occurs here.
            # The finally below only closes child-local handles; transferred
            # parent handles remain valid and continue to hold the target.
            return 1
        finally:
            if not self.finished:
                for value in reversed(self._all_local_handles()):
                    try:
                        value.close()
                    except Exception:
                        pass
                self.closed = True


def _object_security(handle: Any) -> dict[str, Any]:
    if os.name != "nt":
        raise HeldError("object security is Windows-only")
    needed = wintypes.DWORD()
    _GetKernelObjectSecurity(handle.value, 7, None, 0, ctypes.byref(needed))
    if _last_error() != ERROR_INSUFFICIENT_BUFFER or not 20 <= int(needed.value) <= MAX_SECURITY_BYTES:
        raise HeldError("object security size is unknown")
    buffer = (ctypes.c_ubyte * int(needed.value))()
    _check(_GetKernelObjectSecurity(handle.value, 7, buffer, needed.value, ctypes.byref(needed)), "GetKernelObjectSecurity")
    data = bytes(buffer[: int(needed.value)])
    if len(data) < 20 or len(data) > MAX_SECURITY_BYTES:
        raise HeldError("object security exceeds bound")
    return {"information": 7, "bytes": len(data), "sha256": _hash(data)}


def _stream_rows(pin: Any, parent: str, budget: int = MAX_STREAM_DATA) -> list[dict[str, Any]]:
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
            stream_path, GENERIC_READ, FILE_SHARE_READ, None, OPEN_EXISTING,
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


def _object_capture(pin: Any, parent: str, expected: bytes | None, stream_budget: int = MAX_STREAM_DATA) -> dict[str, Any]:
    if pin is None:
        raise HeldError("object pin unavailable")
    first, first_meta = _read_handle(pin.handle, pin.path, parent, MAX_BUNDLE_BYTES)
    if expected is not None and first != expected:
        raise HeldError("object bytes differ during capture")
    first_security = _object_security(pin.handle)
    first_streams = _stream_rows(pin, parent, stream_budget)
    second, second_meta = _read_handle(pin.handle, pin.path, parent, MAX_BUNDLE_BYTES)
    second_security = _object_security(pin.handle)
    second_streams = _stream_rows(pin, parent, stream_budget)
    if first != second or _file_meta_tuple(first_meta) != _file_meta_tuple(second_meta) or first_security != second_security or first_streams != second_streams:
        raise HeldError("object capture changed")
    if first_meta.links != 1 or first_meta.attributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT):
        raise HeldError("object metadata is unsafe")
    return {
        "dev": str(first_meta.dev), "ino": str(first_meta.ino), "links": str(first_meta.links),
        "creation": str(first_meta.creation), "write": str(first_meta.write), "attributes": int(first_meta.attributes),
        "bytes": len(first), "sha256": _hash(first), "security": first_security, "streams": first_streams,
    }


def _rename_meta(pin: Any, path: str, parent: str, expected: Any) -> tuple[bytes, Any]:
    data, meta = _read_handle(pin.handle, path, parent, MAX_BUNDLE_BYTES)
    if not _same_file_meta(meta, expected):
        raise HeldError("object metadata changed during native rename")
    return data, meta


def _object_stable(left: dict[str, Any], right: dict[str, Any], allow_write: bool) -> bool:
    fields = ("dev", "ino", "links", "creation", "attributes", "security", "streams")
    return all(left.get(name) == right.get(name) for name in fields) and (allow_write or left.get("write") == right.get("write"))


class EvidenceApplicationWriter(ApplicationWriter):
    def __init__(self, packet: dict[str, Any], raw_packet: bytes):
        super().__init__(packet, raw_packet)
        self.protocol_schema = EVIDENCE_SCHEMA
        self.evidence = True

    def _state_leaf(self, phase: str) -> str:
        return {"before": OBJECT_BEFORE_LEAF, "applied": OBJECT_APPLIED_LEAF, "rolled_back": OBJECT_ROLLED_BACK_LEAF}[phase]

    def _publish_object_state(self, phase: str) -> str:
        rows: list[dict[str, Any]] = []
        remaining_stream_bytes = MAX_STREAM_DATA
        for index, file in enumerate(self.files):
            absent = phase in ("before", "rolled_back") and file.operation == "add"
            backup = phase == "applied" and file.operation == "delete"
            if absent:
                rows.append({"path": file.path, "location": None, "backupName": None, "object": None})
                continue
            if backup:
                expected_path = file.backup_path
                expected = file.before
                backup_name = _delete_backup_leaf(self.operation_id, index, file.path, self.git_object_storage)
                if expected_path is None or ntpath.basename(expected_path) != backup_name:
                    raise HeldError("delete backup name differs")
                location = "backup"
            else:
                expected_path = file._target  # type: ignore[attr-defined]
                expected = file.after if phase == "applied" else file.before
                backup_name = None
                location = "target"
            pin = file.pin
            if pin is None or expected_path is None or not _same_path(pin.path, expected_path):
                raise HeldError("object state pin path differs")
            obj = _object_capture(pin, getattr(pin, "parent", file.parent) or file.parent, expected, remaining_stream_bytes)
            remaining_stream_bytes -= sum(stream["bytes"] for stream in obj["streams"])
            if remaining_stream_bytes < 0:
                raise HeldError("object stream bundle exceeds bound")
            if self.object_before_rows is not None and file.operation != "add":
                original = self.object_before_rows[index]["object"]
                if original is None or not _object_stable(original, obj, file.operation == "modify"):
                    raise HeldError("object metadata changed across native transition")
            rows.append({"path": file.path, "location": location, "backupName": backup_name, "object": obj})
        total_streams = sum(len(row["object"]["streams"]) for row in rows if row["object"] is not None)
        total_stream_bytes = sum(stream["bytes"] for row in rows if row["object"] is not None for stream in row["object"]["streams"])
        if total_streams > MAX_STREAMS_TOTAL or total_stream_bytes > MAX_STREAM_DATA:
            raise HeldError("object stream bundle exceeds bound")
        value = {"schema": OBJECT_STATE_SCHEMA, "operationId": self.operation_id, "phase": phase,
                 "repository": self.repository, "files": rows}
        data = _compact(value) + b"\n"
        if len(data) > MAX_OBJECT_STATE_BYTES:
            raise HeldError("object state exceeds bound")
        path = ntpath.join(self.state_root, self._state_leaf(phase))
        _assert_absent(path)
        created = _create_file(path, self.state_root, data, limit=MAX_OBJECT_STATE_BYTES)
        created_meta = created.meta
        created.close()
        read_pin = _open_file_read(path, self.state_root, MAX_OBJECT_STATE_BYTES)
        if read_pin is None or read_pin.data != data or (read_pin.meta.dev, read_pin.meta.ino) != (created_meta.dev, created_meta.ino):
            if read_pin is not None:
                read_pin.close()
            raise HeldError("object state readback differs")
        created.close()
        self.evidence_pins.append(read_pin)
        if self.parent_process is not None:
            handle = _duplicate_to_parent_mask(read_pin.handle, self.parent_process, GENERIC_READ)
            read_pin.parent_handle = handle
            self.parent_handles.append(handle)
            self.parent_pin_records.append(_pin_record(Pin(path, "object-state", read_pin.handle, read_pin.meta, read_pin.data,
                                                            self.state_root, handle, GENERIC_READ)))
        reference = f"{path}#sha256={_hash(data)}"
        self.object_refs.append(reference)
        if phase == "before":
            self.object_before_ref, self.object_before_rows = reference, rows
        else:
            self.object_state_ref, self.object_state_rows = reference, rows
        return reference

    def _check_object_before(self, file: FileSpec) -> None:
        if file.operation == "add":
            return
        if self.object_before_rows is None or file.pin is None:
            raise HeldError("original object evidence unavailable")
        original = self.object_before_rows[self.files.index(file)]["object"]
        current = _object_capture(file.pin, file.parent, file.before)
        if original is None or not _object_stable(original, current, False):
            raise HeldError("original object evidence changed before mutation")

    def _check_object_state(self, file: FileSpec) -> None:
        if self.object_state_rows is None:
            raise HeldError("terminal object evidence unavailable")
        index = self.files.index(file)
        row = self.object_state_rows[index]
        if row["object"] is None:
            if file.pin is not None:
                raise HeldError("terminal object unexpectedly exists")
            return
        if file.pin is None:
            raise HeldError("terminal object pin unavailable")
        current = _object_capture(file.pin, getattr(file.pin, "parent", file.parent) or file.parent,
                                  file.after if file.operation != "delete" else file.before)
        if not _object_stable(row["object"], current, file.operation == "modify"):
            raise HeldError("terminal object evidence changed before rollback")

    def _apply_one(self, file: FileSpec) -> None:
        self._check_object_before(file)
        super()._apply_one(file)

    def _rollback_one(self, file: FileSpec) -> None:
        self._check_object_state(file)
        super()._rollback_one(file)

    def _verify_object_finish(self) -> None:
        if self.object_before_rows is None or self.object_state_rows is None or self.object_before_ref is None or self.object_state_ref is None:
            raise HeldError("object state references unavailable")
        for pin in self.evidence_pins:
            data, meta = _flush_read(pin, self.state_root)
            reference = f"{pin.path}#sha256={_hash(data)}"
            if reference not in self.object_refs:
                raise HeldError("object state pin changed before finish")
        rows = self.object_state_rows
        for index, file in enumerate(self.files):
            if rows[index]["object"] is None:
                if file.pin is not None or _exists_any(file._target):  # type: ignore[attr-defined]
                    raise HeldError("absent object changed before finish")
                continue
            if file.pin is None:
                raise HeldError("terminal object pin unavailable at finish")
            expected = file.after if self.outcome == "applied" and file.operation != "delete" else file.before
            current = _object_capture(file.pin, getattr(file.pin, "parent", file.parent) or file.parent, expected)
            if current != rows[index]["object"]:
                raise HeldError("terminal object evidence changed before finish")


def _duplicate_to_parent_mask(source: Any, target_process: Any, access: int) -> str:
    return _duplicate_to_process_mask(source, target_process, access)


def _duplicate_to_process_mask(source: Any, target_process: Any, access: int) -> str:
    target = wintypes.HANDLE()
    _check(
        KERNEL32.DuplicateHandle(
            KERNEL32.GetCurrentProcess(),
            source.value,
            target_process.value,
            ctypes.byref(target),
            access,
            False,
            0,
        ),
        "DuplicateHandle application parent",
    )
    numeric = getattr(target, "value", target)
    if numeric is None or int(numeric) <= 0:
        raise ApplicationError("duplicated application handle invalid")
    return str(int(numeric))


def _close_parent_handle_for_path(process: Any, records: list[dict[str, Any]], path: str) -> str:
    for record in records:
        if record["path"] == path and record["handle"] is not None:
            handle = record["handle"]
            _close_parent_handle(process, handle)
            record["handle"] = None
            return handle
    raise HeldError("parent target pin missing")


def _emit_native(value: dict[str, Any]) -> bytes:
    raw = _compact(value) + b"\n"
    if len(raw) > 1_000_000:
        raise ApplicationError("application response too large")
    stream = getattr(sys.stdout, "buffer", sys.stdout)
    stream.write(raw)
    stream.flush()
    return raw


def main() -> int:
    if os.name != "nt":
        return 1
    writer: ApplicationWriter | None = None
    try:
        first = _read_protocol_line(MAX_PROTOCOL_BYTES)
        packet_value = _json_load(first[:-1])
        if isinstance(packet_value, dict) and packet_value.get("schema") in (EVIDENCE_SCHEMA, CHECKPOINT_SCHEMA):
            packet = _validate_evidence_input(packet_value)
            writer = EvidenceApplicationWriter(packet, first[:-1])
            if packet_value["schema"] == CHECKPOINT_SCHEMA:
                writer.protocol_schema = CHECKPOINT_SCHEMA
                writer.checkpoint = True
        else:
            packet = _validate_input(packet_value)
            writer = ApplicationWriter(packet, first[:-1])
        _emit_native(writer.acquire())
        while True:
            raw = _read_protocol_line(MAX_PROTOCOL_BYTES)
            value = _json_load(raw[:-1])
            if writer.checkpoint and isinstance(value, dict) and value.get("action") == "bind-intent":
                _emit_native(writer.bind_intent(value))
                continue
            if not _exact(value, ("schema", "action")) or value["schema"] != writer.protocol_schema:
                raise ApplicationError("application command invalid")
            action = value["action"]
            if action == "apply":
                _emit_native(writer.apply())
            elif action == "rollback":
                _emit_native(writer.rollback())
            elif action == "finish":
                result = writer.finish()
                _emit_native(result)
                writer.release_for_finish()
                return 0
            else:
                raise ApplicationError("application command unknown")
    except (ApplicationError, OSError, ValueError, TypeError):
        # Keep guard and transferred parent pins.  The helper intentionally
        # emits no error details into the trusted protocol.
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
