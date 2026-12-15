#!/usr/bin/env python3
"""Native finish publisher for a recoverable versioned Task owner.

The process that starts this helper is the authority for the authenticated
Job evidence.  This helper owns the Windows handles across the source line
and the validation ACK so that the authority cannot validate one set of bytes
and publish another set.  It deliberately has no provider, compiler, or
process-control code.
"""

from __future__ import annotations

import base64
import ctypes
import datetime as _datetime
import hashlib
import json
import ntpath
import os
import re
import sys
from ctypes import wintypes
from dataclasses import dataclass
from typing import Any, Iterable


SCHEMA = "negi-task-owner-lifecycle/1"
SOURCE_PHASE = "source"
VALIDATED_PHASE = "validated"
FINISHED_PHASE = "finished"
LEASE_MODE = "parent-held/1"
LEASE_SCHEMA = "negi-task-owner-lease/1"
LEASE_RESERVATION_SCHEMA = "negi-task-owner-lease-reservation/1"

MAX_SOURCE_BYTES = 6 * 1024 * 1024
MAX_OWNER_BYTES = 32 * 1024
MAX_CHILDREN_BYTES = 32 * 1024
MAX_GUARD_BYTES = 32 * 1024
MAX_FINISHED_BYTES = 32 * 1024
MAX_RUN_BYTES = 2 * 1024 * 1024
MAX_JOB_BYTES = 64 * 1024
MAX_JOBS = 12
MAX_PROTOCOL_LINE = MAX_SOURCE_BYTES + 128 * 1024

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

FILE_FLAG_WRITE_THROUGH = 0x80000000
FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000
FILE_FLAG_BACKUP_SEMANTICS = 0x02000000
FILE_FLAG_DELETE_ON_CLOSE = 0x04000000

FILE_ATTRIBUTE_DIRECTORY = 0x00000010
FILE_ATTRIBUTE_REPARSE_POINT = 0x00000400
FILE_ATTRIBUTE_NORMAL = 0x00000080

FILE_RENAME_INFO_CLASS = 3
FILE_DISPOSITION_INFO_CLASS = 4

WAIT_OBJECT_0 = 0
WAIT_ABANDONED = 0x00000080
WAIT_TIMEOUT = 0x00000102
PROCESS_QUERY_LIMITED_INFORMATION = 0x00001000
PROCESS_DUP_HANDLE = 0x00000040

DUPLICATE_CLOSE_SOURCE = 0x00000001

ERROR_FILE_NOT_FOUND = 2
ERROR_PATH_NOT_FOUND = 3
ERROR_ACCESS_DENIED = 5
ERROR_INVALID_PARAMETER = 87
ERROR_NOT_FOUND = 1168
ERROR_INVALID_HANDLE = 6
ERROR_BROKEN_PIPE = 109

UUID_RE = re.compile(r"^[0-9a-f-]{36}$")
SHA_RE = re.compile(r"^[0-9a-f]{64}$")
START_TOKEN_RE = re.compile(r"^[1-9][0-9]{0,19}$")
ROLE_RE = re.compile(r"^(?:implementer|verification-(?:[0-9]|10))$")
PROBE_PATH_RE = re.compile(r"^job-supervisor-[A-Za-z0-9_-]{6,32}/Supervisor[.]exe$")
COMPACT_PROBE_PATH_RE = re.compile(r"^job-[A-Za-z0-9]{6}/Supervisor[.]exe$")
JOB_NAME_RE = re.compile(r"^job-exit-([0-9a-f-]{36})[.]json$")
JOB_PIN_RE = re.compile(r"^process-trees/(job-exit-[0-9a-f-]{36}[.]json)$")


class LifecycleError(Exception):
    """A fail-closed protocol, identity, or native handle error."""


def _reject_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise LifecycleError("duplicate JSON key")
        result[key] = value
    return result


def _json_load(raw: bytes | str) -> Any:
    try:
        if isinstance(raw, bytes):
            text = raw.decode("utf-8", "strict")
        else:
            text = raw
        return json.loads(text, object_pairs_hook=_reject_duplicate_keys)
    except (UnicodeDecodeError, json.JSONDecodeError, TypeError, ValueError) as exc:
        raise LifecycleError("invalid JSON") from exc


def _compact_json(value: Any) -> bytes:
    try:
        return json.dumps(value, ensure_ascii=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    except (TypeError, ValueError) as exc:
        raise LifecycleError("JSON serialization failed") from exc


def _emit(value: dict[str, Any]) -> bytes:
    line = _compact_json(value) + b"\n"
    if len(line) > MAX_SOURCE_BYTES:
        raise LifecycleError("protocol line too large")
    stream = getattr(sys.stdout, "buffer", sys.stdout)
    stream.write(line)
    stream.flush()
    return line


def _read_protocol_line(limit: int) -> bytes:
    stream = getattr(sys.stdin, "buffer", sys.stdin)
    # Read one byte at a time on the native pipe. BufferedReader.readline()
    # may read the next protocol message into its private buffer, which would
    # make an extra-byte check ineffective.
    try:
        fd = sys.stdin.fileno()
    except (AttributeError, OSError):
        raw = stream.readline(limit + 1)
    else:
        chunks: list[bytes] = []
        while len(chunks) <= limit:
            chunk = os.read(fd, 1)
            if not chunk:
                break
            chunks.append(chunk)
            if chunk == b"\n":
                break
        raw = b"".join(chunks)
    if not raw or len(raw) > limit or not raw.endswith(b"\n") or raw.count(b"\n") != 1:
        raise LifecycleError("protocol line missing or too large")
    if b"\r" in raw:
        raise LifecycleError("CR is not permitted in protocol lines")
    return raw


def _read_protocol_eof() -> None:
    """Require that the release message is the final stdin bytes."""
    stream = getattr(sys.stdin, "buffer", sys.stdin)
    try:
        fd = sys.stdin.fileno()
    except (AttributeError, OSError):
        if stream.read(1):
            raise LifecycleError("bytes followed release ACK")
        return
    while True:
        chunk = os.read(fd, 1)
        if not chunk:
            return
        raise LifecycleError("bytes followed release ACK")


def _valid_identity_text(value: Any) -> bool:
    return (
        isinstance(value, str)
        and 0 < len(value) <= 4096
        and all(char not in value for char in ("\x00", "\r", "\n"))
    )


def _valid_date(value: Any) -> bool:
    if not isinstance(value, str) or not value:
        return False
    try:
        _datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
        return True
    except ValueError:
        return False


def _valid_pid(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and 0 < value <= 0xFFFFFFFF


def _valid_start_token(value: Any) -> bool:
    if not isinstance(value, str) or not START_TOKEN_RE.fullmatch(value):
        return False
    try:
        return 0 < int(value) < (1 << 64)
    except ValueError:
        return False


def _valid_uuid(value: Any) -> bool:
    return isinstance(value, str) and UUID_RE.fullmatch(value) is not None


def _valid_sha(value: Any) -> bool:
    return isinstance(value, str) and SHA_RE.fullmatch(value) is not None


def _exact_keys(value: Any, keys: Iterable[str]) -> bool:
    return isinstance(value, dict) and set(value.keys()) == set(keys)


def _decode_b64(value: Any) -> bytes:
    if not isinstance(value, str) or not value or len(value) % 4 == 1:
        raise LifecycleError("invalid base64")
    try:
        return base64.b64decode(value.encode("ascii"), validate=True)
    except (UnicodeEncodeError, ValueError, base64.binascii.Error) as exc:
        raise LifecycleError("invalid base64") from exc


def _strip_extended_prefix(path: str) -> str:
    value = path.replace("/", "\\")
    if value.startswith("\\\\?\\UNC\\"):
        return "\\\\" + value[len("\\\\?\\UNC\\") :]
    if value.startswith("\\\\?\\"):
        return value[4:]
    return value


def _normalized_path(path: str) -> str:
    value = ntpath.normpath(_strip_extended_prefix(path))
    return value.casefold()


def _same_path(left: str, right: str) -> bool:
    return _normalized_path(left) == _normalized_path(right)


def _safe_leaf(leaf: str) -> bool:
    return (
        isinstance(leaf, str)
        and leaf
        and leaf not in (".", "..")
        and ntpath.basename(leaf) == leaf
        and "\\" not in leaf
        and "/" not in leaf
        and "\x00" not in leaf
    )


if os.name == "nt":

    class FILETIME(ctypes.Structure):
        _fields_ = [("dwLowDateTime", wintypes.DWORD), ("dwHighDateTime", wintypes.DWORD)]


    class BY_HANDLE_FILE_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("dwFileAttributes", wintypes.DWORD),
            ("ftCreationTime", FILETIME),
            ("ftLastAccessTime", FILETIME),
            ("ftLastWriteTime", FILETIME),
            ("dwVolumeSerialNumber", wintypes.DWORD),
            ("nFileSizeHigh", wintypes.DWORD),
            ("nFileSizeLow", wintypes.DWORD),
            ("nNumberOfLinks", wintypes.DWORD),
            ("nFileIndexHigh", wintypes.DWORD),
            ("nFileIndexLow", wintypes.DWORD),
        ]


    class KERNEL32:
        dll = ctypes.WinDLL("kernel32", use_last_error=True)

        CreateFileW = dll.CreateFileW
        CreateFileW.argtypes = [
            wintypes.LPCWSTR,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.LPVOID,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.HANDLE,
        ]
        CreateFileW.restype = wintypes.HANDLE

        CloseHandle = dll.CloseHandle
        CloseHandle.argtypes = [wintypes.HANDLE]
        CloseHandle.restype = wintypes.BOOL

        GetFileInformationByHandle = dll.GetFileInformationByHandle
        GetFileInformationByHandle.argtypes = [wintypes.HANDLE, ctypes.POINTER(BY_HANDLE_FILE_INFORMATION)]
        GetFileInformationByHandle.restype = wintypes.BOOL

        GetFinalPathNameByHandleW = dll.GetFinalPathNameByHandleW
        GetFinalPathNameByHandleW.argtypes = [wintypes.HANDLE, wintypes.LPWSTR, wintypes.DWORD, wintypes.DWORD]
        GetFinalPathNameByHandleW.restype = wintypes.DWORD

        ReadFile = dll.ReadFile
        ReadFile.argtypes = [wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), wintypes.LPVOID]
        ReadFile.restype = wintypes.BOOL

        WriteFile = dll.WriteFile
        WriteFile.argtypes = [wintypes.HANDLE, wintypes.LPCVOID, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), wintypes.LPVOID]
        WriteFile.restype = wintypes.BOOL

        FlushFileBuffers = dll.FlushFileBuffers
        FlushFileBuffers.argtypes = [wintypes.HANDLE]
        FlushFileBuffers.restype = wintypes.BOOL

        SetFilePointerEx = dll.SetFilePointerEx
        SetFilePointerEx.argtypes = [wintypes.HANDLE, ctypes.c_longlong, ctypes.POINTER(ctypes.c_longlong), wintypes.DWORD]
        SetFilePointerEx.restype = wintypes.BOOL

        SetFileInformationByHandle = dll.SetFileInformationByHandle
        SetFileInformationByHandle.argtypes = [wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD]
        SetFileInformationByHandle.restype = wintypes.BOOL

        CreateMutexW = dll.CreateMutexW
        CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
        CreateMutexW.restype = wintypes.HANDLE

        ReleaseMutex = dll.ReleaseMutex
        ReleaseMutex.argtypes = [wintypes.HANDLE]
        ReleaseMutex.restype = wintypes.BOOL

        WaitForSingleObject = dll.WaitForSingleObject
        WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        WaitForSingleObject.restype = wintypes.DWORD

        OpenProcess = dll.OpenProcess
        OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        OpenProcess.restype = wintypes.HANDLE

        GetProcessTimes = dll.GetProcessTimes
        GetProcessTimes.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(FILETIME),
            ctypes.POINTER(FILETIME),
            ctypes.POINTER(FILETIME),
            ctypes.POINTER(FILETIME),
        ]
        GetProcessTimes.restype = wintypes.BOOL

        GetCurrentProcess = dll.GetCurrentProcess
        GetCurrentProcess.argtypes = []
        GetCurrentProcess.restype = wintypes.HANDLE

        DuplicateHandle = dll.DuplicateHandle
        DuplicateHandle.argtypes = [
            wintypes.HANDLE,
            wintypes.HANDLE,
            wintypes.HANDLE,
            ctypes.POINTER(wintypes.HANDLE),
            wintypes.DWORD,
            wintypes.BOOL,
            wintypes.DWORD,
        ]
        DuplicateHandle.restype = wintypes.BOOL

        GetStdHandle = dll.GetStdHandle
        GetStdHandle.argtypes = [wintypes.DWORD]
        GetStdHandle.restype = wintypes.HANDLE

        PeekNamedPipe = dll.PeekNamedPipe
        PeekNamedPipe.argtypes = [
            wintypes.HANDLE,
            wintypes.LPVOID,
            wintypes.DWORD,
            ctypes.POINTER(wintypes.DWORD),
            ctypes.POINTER(wintypes.DWORD),
            ctypes.POINTER(wintypes.DWORD),
        ]
        PeekNamedPipe.restype = wintypes.BOOL


    def _invalid_handle(value: Any) -> bool:
        numeric = getattr(value, "value", value)
        return numeric in (None, 0, ctypes.c_void_p(-1).value)


    def _last_error() -> int:
        return ctypes.get_last_error()


    def _win_error(operation: str) -> LifecycleError:
        return LifecycleError(f"{operation} ({_last_error()})")


    class Handle:
        def __init__(self, value: Any):
            if _invalid_handle(value):
                raise _win_error("invalid handle")
            self.value: Any = value

        def close(self) -> None:
            if self.value is not None:
                value, self.value = self.value, None
                if not KERNEL32.CloseHandle(value):
                    raise _win_error("CloseHandle")

        def __enter__(self) -> "Handle":
            return self

        def __exit__(self, _typ: Any, _value: Any, _traceback: Any) -> None:
            self.close()


    def _check(ok: Any, operation: str) -> None:
        if not ok:
            raise _win_error(operation)


    def _reject_extra_protocol_bytes() -> None:
        try:
            handle = KERNEL32.GetStdHandle(0xFFFFFFF6)  # STD_INPUT_HANDLE
        except Exception:
            return
        if _invalid_handle(handle):
            return
        available = wintypes.DWORD()
        if KERNEL32.PeekNamedPipe(handle, None, 0, None, ctypes.byref(available), None):
            if available.value:
                raise LifecycleError("extra protocol bytes")
            return
        error = _last_error()
        if error not in (ERROR_INVALID_HANDLE, ERROR_BROKEN_PIPE):
            raise LifecycleError(f"PeekNamedPipe ({error})")


    def _filetime(value: FILETIME) -> int:
        return (int(value.dwHighDateTime) << 32) | int(value.dwLowDateTime)


    @dataclass(frozen=True)
    class FileMeta:
        attributes: int
        dev: int
        ino: int
        links: int
        size: int
        creation: int
        write: int


    def _file_meta(info: BY_HANDLE_FILE_INFORMATION) -> FileMeta:
        return FileMeta(
            attributes=int(info.dwFileAttributes),
            dev=int(info.dwVolumeSerialNumber),
            ino=(int(info.nFileIndexHigh) << 32) | int(info.nFileIndexLow),
            links=int(info.nNumberOfLinks),
            size=(int(info.nFileSizeHigh) << 32) | int(info.nFileSizeLow),
            creation=_filetime(info.ftCreationTime),
            write=_filetime(info.ftLastWriteTime),
        )


    def _info(handle: Handle) -> tuple[BY_HANDLE_FILE_INFORMATION, FileMeta]:
        value = BY_HANDLE_FILE_INFORMATION()
        _check(KERNEL32.GetFileInformationByHandle(handle.value, ctypes.byref(value)), "GetFileInformationByHandle")
        return value, _file_meta(value)


    def _final_path(handle: Handle) -> str:
        for capacity in (512, 2048, 8192, 32768):
            buffer = ctypes.create_unicode_buffer(capacity)
            length = int(KERNEL32.GetFinalPathNameByHandleW(handle.value, buffer, capacity, 0))
            if length == 0:
                raise _win_error("GetFinalPathNameByHandle")
            if length < capacity:
                return buffer.value
        raise LifecycleError("canonical path too long")


    def _safe_directory(handle: Handle, expected: str, parent: str | None = None) -> FileMeta:
        info, meta = _info(handle)
        if not (meta.attributes & FILE_ATTRIBUTE_DIRECTORY) or meta.attributes & FILE_ATTRIBUTE_REPARSE_POINT:
            raise LifecycleError("directory is not regular")
        if meta.links != 1 or not _same_path(_final_path(handle), expected):
            raise LifecycleError("directory identity changed")
        if parent is not None and not _same_path(ntpath.dirname(_strip_extended_prefix(_final_path(handle))), parent):
            raise LifecycleError("directory parent changed")
        return meta


    def _refresh_directory(handle: Handle, expected: str, initial: FileMeta, parent: str | None = None) -> None:
        current = _safe_directory(handle, expected, parent)
        if (current.dev, current.ino, current.links) != (initial.dev, initial.ino, initial.links):
            raise LifecycleError("directory identity changed")


    def _open_directory(path: str, parent: str | None = None) -> tuple[Handle, FileMeta]:
        value = KERNEL32.CreateFileW(
            path,
            GENERIC_READ,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            None,
        )
        if _invalid_handle(value):
            raise _win_error("CreateFile directory")
        handle = Handle(value)
        try:
            meta = _safe_directory(handle, path, parent)
            return handle, meta
        except Exception:
            handle.close()
            raise


    def _open_file(
        path: str,
        access: int,
        share: int,
        limit: int,
        expected_parent: str,
        allow_missing: bool = True,
    ) -> "PinnedFile | None":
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
            if allow_missing and error in (ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND):
                return None
            raise LifecycleError(f"CreateFile file ({error})")
        handle = Handle(value)
        try:
            _verify_file(handle, path, expected_parent, limit)
            data, meta = _read_handle(handle, path, expected_parent, limit)
            return PinnedFile(path, limit, handle, data, meta)
        except Exception:
            handle.close()
            raise


    def _verify_file(handle: Handle, expected: str, expected_parent: str, limit: int) -> FileMeta:
        info, meta = _info(handle)
        if meta.attributes & FILE_ATTRIBUTE_DIRECTORY or meta.attributes & FILE_ATTRIBUTE_REPARSE_POINT:
            raise LifecycleError("evidence is not a regular file")
        if meta.links != 1 or meta.size > limit:
            raise LifecycleError("evidence file is unsafe")
        final = _strip_extended_prefix(_final_path(handle))
        if not _same_path(final, expected) or not _same_path(ntpath.dirname(final), expected_parent):
            raise LifecycleError("evidence canonical path changed")
        return meta


    def _seek_start(handle: Handle) -> None:
        _check(KERNEL32.SetFilePointerEx(handle.value, 0, None, FILE_BEGIN), "SetFilePointerEx")


    def _read_handle(handle: Handle, expected: str, expected_parent: str, limit: int) -> tuple[bytes, FileMeta]:
        before = _verify_file(handle, expected, expected_parent, limit)
        _seek_start(handle)
        if before.size:
            buffer = ctypes.create_string_buffer(before.size)
            offset = 0
            while offset < before.size:
                requested = min(before.size - offset, 1024 * 1024)
                view = (ctypes.c_ubyte * requested).from_buffer(buffer, offset)
                got = wintypes.DWORD()
                _check(KERNEL32.ReadFile(handle.value, view, requested, ctypes.byref(got), None), "ReadFile")
                if not got.value:
                    raise LifecycleError("short evidence read")
                offset += int(got.value)
            data = bytes(buffer.raw[: before.size])
        else:
            data = b""
        after = _verify_file(handle, expected, expected_parent, limit)
        if after != before:
            raise LifecycleError("evidence changed during read")
        return data, after


    @dataclass
    class PinnedFile:
        path: str
        limit: int
        handle: Handle
        data: bytes
        meta: FileMeta

        @property
        def leaf(self) -> str:
            return ntpath.basename(self.path)

        def refresh(self, expected_parent: str) -> bytes:
            data, meta = _read_handle(self.handle, self.path, expected_parent, self.limit)
            if meta != self.meta or data != self.data:
                raise LifecycleError("pinned evidence changed")
            return data

        def close(self) -> None:
            self.handle.close()


    def _probe_existing(path: str, expected_parent: str) -> bool:
        value = KERNEL32.CreateFileW(
            path,
            GENERIC_READ,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT,
            None,
        )
        if _invalid_handle(value):
            error = _last_error()
            if error in (ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND):
                return False
            raise LifecycleError(f"probe existing file ({error})")
        handle = Handle(value)
        try:
            _verify_file(handle, path, expected_parent, MAX_FINISHED_BYTES)
            return True
        finally:
            handle.close()


    def _record(leaf: str, pinned: PinnedFile | None) -> dict[str, Any]:
        if pinned is None:
            return {"leaf": leaf, "identity": None, "sha256": None, "bytes": None}
        return {
            "leaf": leaf,
            "identity": {"dev": str(pinned.meta.dev), "ino": str(pinned.meta.ino)},
            "sha256": hashlib.sha256(pinned.data).hexdigest(),
            "bytes": base64.b64encode(pinned.data).decode("ascii"),
        }


    def _valid_identity(value: Any) -> bool:
        if not _exact_keys(value, ("schema", "id", "rootPid", "supervisorPid", "helperSha256", "publicKey")):
            return False
        try:
            public_key_bytes = _decode_b64(value["publicKey"])
        except LifecycleError:
            return False
        return (
            value["schema"] == "negi-windows-job/2"
            and _valid_uuid(value["id"])
            and _valid_pid(value["rootPid"])
            and _valid_pid(value["supervisorPid"])
            and value["rootPid"] != value["supervisorPid"]
            and _valid_sha(value["helperSha256"])
            and len(public_key_bytes) > 0
        )


    def _valid_receipt(identity: dict[str, Any], value: Any) -> bool:
        if not _exact_keys(
            value,
            (
                "schema",
                "id",
                "rootPid",
                "supervisorPid",
                "helperSha256",
                "publicKey",
                "activeProcesses",
                "rootCode",
                "at",
            ),
        ):
            return False
        return (
            _valid_identity(identity)
            and value["schema"] == identity["schema"]
            and value["id"] == identity["id"]
            and value["rootPid"] == identity["rootPid"]
            and value["supervisorPid"] == identity["supervisorPid"]
            and value["helperSha256"] == identity["helperSha256"]
            and value["publicKey"] == identity["publicKey"]
            and value["activeProcesses"] == 0
            and isinstance(value["rootCode"], int)
            and not isinstance(value["rootCode"], bool)
            and 0 <= value["rootCode"] <= 0xFFFFFFFF
            and _valid_date(value["at"])
        )


    def _validate_job_bytes(data: bytes, identity: dict[str, Any]) -> None:
        try:
            envelope_text = data.decode("utf-8", "strict")
        except UnicodeDecodeError as exc:
            raise LifecycleError("job evidence is not UTF-8") from exc
        envelope = _json_load(envelope_text)
        if not _exact_keys(envelope, ("schema", "receipt", "signature")) or envelope["schema"] != "negi-windows-job-exit/1":
            raise LifecycleError("job evidence envelope invalid")
        receipt_bytes = _decode_b64(envelope["receipt"])
        signature = _decode_b64(envelope["signature"])
        if len(receipt_bytes) == 0 or len(receipt_bytes) > 16 * 1024 or len(signature) != 256:
            raise LifecycleError("job evidence envelope bounds invalid")
        try:
            receipt_text = receipt_bytes.decode("utf-8", "strict")
        except UnicodeDecodeError as exc:
            raise LifecycleError("job receipt is not UTF-8") from exc
        receipt = _json_load(receipt_text)
        if not _valid_receipt(identity, receipt):
            raise LifecycleError("job receipt identity invalid")
        # The native publisher emits canonical JSON.  This also rejects old
        # /1 synthetic records before the parent authenticates the signature.
        if _compact_json(envelope).decode("utf-8") != envelope_text:
            raise LifecycleError("job envelope is not canonical")
        if _compact_json(receipt).decode("utf-8") != receipt_text:
            raise LifecycleError("job receipt is not canonical")


    def _validate_input_identity(value: Any) -> dict[str, Any]:
        fields = ("runId", "configSha256", "bindingHash", "claimKey", "attemptId", "intentId")
        if not _exact_keys(value, fields):
            raise LifecycleError("Task identity fields invalid")
        if not _valid_identity_text(value["runId"]) or not _valid_identity_text(value["claimKey"]):
            raise LifecycleError("Task identity text invalid")
        if not _valid_identity_text(value["attemptId"]) or not _valid_identity_text(value["intentId"]):
            raise LifecycleError("Task identity text invalid")
        if not _valid_sha(value["configSha256"]) or not _valid_sha(value["bindingHash"]):
            raise LifecycleError("Task identity hash invalid")
        return value


    def _validate_owner(value: Any, identity: dict[str, Any]) -> dict[str, Any]:
        fields = (
            "schema",
            "runId",
            "configSha256",
            "bindingHash",
            "claimKey",
            "attemptId",
            "intentId",
            "id",
            "pid",
            "at",
            "processIdentity",
            "processProbe",
        )
        if not _exact_keys(value, fields) or value["schema"] != "negi-task-execution-owner/3":
            raise LifecycleError("owner schema invalid")
        for field in ("runId", "configSha256", "bindingHash", "claimKey", "attemptId", "intentId"):
            if value[field] != identity[field]:
                raise LifecycleError("owner identity differs")
        if not _valid_uuid(value["id"]) or not _valid_pid(value["pid"]) or not _valid_date(value["at"]):
            raise LifecycleError("owner fields invalid")
        process_identity = value["processIdentity"]
        if not _exact_keys(process_identity, ("platform", "pid", "startToken")) or process_identity["platform"] != "windows":
            raise LifecycleError("owner process identity invalid")
        if process_identity["pid"] != value["pid"] or not _valid_pid(process_identity["pid"]):
            raise LifecycleError("owner process PID invalid")
        if not _valid_start_token(process_identity["startToken"]):
            raise LifecycleError("owner process token invalid")
        process_probe = value["processProbe"]
        if not _exact_keys(process_probe, ("schema", "relativePath", "sha256")):
            raise LifecycleError("owner process probe invalid")
        if (
            not isinstance(process_probe["relativePath"], str)
            or not (
                process_probe["schema"] == "negi-windows-process-probe/1"
                and PROBE_PATH_RE.fullmatch(process_probe["relativePath"]) is not None
                or process_probe["schema"] == "negi-windows-process-probe/2"
                and COMPACT_PROBE_PATH_RE.fullmatch(process_probe["relativePath"]) is not None
            )
            or not _valid_sha(process_probe["sha256"])
        ):
            raise LifecycleError("owner process probe invalid")
        return value


    def _validate_finished(data: bytes, owner_id: str) -> dict[str, Any]:
        if not data.endswith(b"\n") or data.count(b"\n") != 1 or b"\r" in data:
            raise LifecycleError("finished record newline invalid")
        value = _json_load(data[:-1])
        if not _exact_keys(value, ("ownerId", "at")) or value["ownerId"] != owner_id or not _valid_date(value["at"]):
            raise LifecycleError("finished record invalid")
        at = value["at"]
        if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z", at) or at.startswith("0000-"):
            raise LifecycleError("finished timestamp is not canonical UTC")
        stamp = _datetime.datetime.fromisoformat(at.replace("Z", "+00:00"))
        if stamp.isoformat(timespec="milliseconds").replace("+00:00", "Z") != at:
            raise LifecycleError("finished timestamp roundtrip differs")
        if _compact_json({"ownerId": owner_id, "at": at}) + b"\n" != data:
            raise LifecycleError("finished bytes are not canonical")
        return value


    def _validate_owner_record(data: bytes, identity: dict[str, Any]) -> dict[str, Any]:
        if not data.endswith(b"\n") or data.count(b"\n") != 1 or b"\r" in data:
            raise LifecycleError("owner record newline invalid")
        return _validate_owner(_json_load(data[:-1]), identity)


    def _validate_children(data: bytes, owner_id: str) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
        if not data.endswith(b"\n") or b"\r" in data:
            raise LifecycleError("children record newline invalid")
        children: dict[str, dict[str, Any]] = {}
        events: list[dict[str, Any]] = []
        for raw_line in data.split(b"\n")[:-1]:
            if not raw_line:
                raise LifecycleError("empty child event")
            event = _json_load(raw_line)
            if not isinstance(event, dict) or event.get("ownerId") != owner_id:
                raise LifecycleError("child event owner invalid")
            role = event.get("role")
            kind = event.get("kind")
            if not isinstance(role, str) or ROLE_RE.fullmatch(role) is None:
                raise LifecycleError("child event role invalid")
            if kind == "launch":
                if not _exact_keys(event, ("kind", "role", "ownerId")) or role in children:
                    raise LifecycleError("child launch invalid")
                children[role] = {"role": role, "launch": event}
            elif kind in ("started", "exited"):
                child = children.get(role)
                if child is None or not _valid_pid(event.get("pid")):
                    raise LifecycleError("child transition invalid")
                has_tree = "tree" in event
                if not _exact_keys(event, ("kind", "role", "pid", "ownerId", "tree") if has_tree else ("kind", "role", "pid", "ownerId")):
                    raise LifecycleError("child transition keys invalid")
                if kind == "started":
                    if "started" in child or event["pid"] <= 0 or ("tree" not in event):
                        raise LifecycleError("child start invalid")
                    tree = event["tree"]
                    if not _valid_identity(tree) or tree["rootPid"] != event["pid"]:
                        raise LifecycleError("child Job identity invalid")
                    child["started"] = event
                else:
                    if "started" not in child or "exited" in child or child["started"]["pid"] != event["pid"] or "tree" not in event:
                        raise LifecycleError("child exit invalid")
                    tree = child["started"]["tree"]
                    receipt = event["tree"]
                    if not _valid_receipt(tree, receipt):
                        raise LifecycleError("child receipt invalid")
                    child["exited"] = event
            else:
                raise LifecycleError("child event kind invalid")
            events.append(event)
        if not children or "implementer" not in children:
            raise LifecycleError("implementer child missing")
        for child in children.values():
            if "started" not in child or "exited" not in child:
                raise LifecycleError("child lifecycle incomplete")
        return children, {role: child["started"]["tree"] for role, child in children.items()}


    def _open_optional_record(root: str, leaf: str, limit: int, guard: bool = False) -> PinnedFile | None:
        if not _safe_leaf(leaf):
            raise LifecycleError("record leaf invalid")
        path = ntpath.join(root, leaf)
        access = GENERIC_READ | (DELETE_ACCESS if guard else 0)
        return _open_file(path, access, FILE_SHARE_READ, limit, root)


    def _check_conflict_absent(root: str, leaf: str) -> None:
        if _probe_existing(ntpath.join(root, leaf), root):
            raise LifecycleError(f"{leaf} is present")


    def _open_owner_process(pid: int, expected_token: str) -> Handle | None:
        value = KERNEL32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, False, pid)
        if _invalid_handle(value):
            error = _last_error()
            if error in (ERROR_INVALID_PARAMETER, ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_NOT_FOUND):
                return None
            raise LifecycleError(f"OpenProcess ({error})")
        handle = Handle(value)
        try:
            creation = FILETIME()
            exit_time = FILETIME()
            kernel_time = FILETIME()
            user_time = FILETIME()
            _check(
                KERNEL32.GetProcessTimes(handle.value, ctypes.byref(creation), ctypes.byref(exit_time), ctypes.byref(kernel_time), ctypes.byref(user_time)),
                "GetProcessTimes",
            )
            token = str(_filetime(creation))
            if token != expected_token:
                raise LifecycleError("owner PID was reused")
            state = int(KERNEL32.WaitForSingleObject(handle.value, 0))
            if state == WAIT_TIMEOUT:
                raise LifecycleError("owner process is still live")
            if state != WAIT_OBJECT_0:
                raise LifecycleError("owner process state unknown")
            return handle
        except Exception:
            handle.close()
            raise


    def _process_start_token(handle: Handle) -> str:
        creation = FILETIME()
        exit_time = FILETIME()
        kernel_time = FILETIME()
        user_time = FILETIME()
        _check(
            KERNEL32.GetProcessTimes(handle.value, ctypes.byref(creation), ctypes.byref(exit_time), ctypes.byref(kernel_time), ctypes.byref(user_time)),
            "GetProcessTimes",
        )
        return str(_filetime(creation))


    def _open_live_parent(pid: int) -> tuple[Handle, str]:
        if not _valid_pid(pid):
            raise LifecycleError("parent PID invalid")
        value = KERNEL32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_DUP_HANDLE | SYNCHRONIZE, False, pid)
        if _invalid_handle(value):
            raise _win_error("OpenProcess parent")
        handle = Handle(value)
        try:
            token = _process_start_token(handle)
            state = int(KERNEL32.WaitForSingleObject(handle.value, 0))
            if state != WAIT_TIMEOUT:
                raise LifecycleError("direct parent is not live")
            return handle, token
        except Exception:
            handle.close()
            raise


    def _duplicate_handle(
        source_process: Handle,
        source: Any,
        target_process: Handle,
        access: int = GENERIC_READ,
        options: int = 0,
    ) -> Handle:
        target = wintypes.HANDLE()
        _check(
            KERNEL32.DuplicateHandle(
                source_process.value,
                source,
                target_process.value,
                ctypes.byref(target),
                access,
                False,
                options,
            ),
            "DuplicateHandle",
        )
        return Handle(target)


    def _duplicate_to_process(source: Handle, target_process: Handle) -> str:
        target = wintypes.HANDLE()
        _check(
            KERNEL32.DuplicateHandle(
                KERNEL32.GetCurrentProcess(),
                source.value,
                target_process.value,
                ctypes.byref(target),
                GENERIC_READ,
                False,
                0,
            ),
            "DuplicateHandle to parent",
        )
        numeric = getattr(target, "value", target)
        if numeric is None or int(numeric) <= 0:
            raise LifecycleError("duplicated parent handle invalid")
        handle_text = str(int(numeric))
        return handle_text


    def _close_parent_handle(target_process: Handle, handle_text: str) -> None:
        try:
            numeric = int(handle_text)
        except (TypeError, ValueError) as exc:
            raise LifecycleError("parent handle text invalid") from exc
        if numeric <= 0:
            raise LifecycleError("parent handle invalid")
        _check(
            KERNEL32.DuplicateHandle(
                target_process.value,
                wintypes.HANDLE(numeric),
                None,
                None,
                0,
                False,
                DUPLICATE_CLOSE_SOURCE,
            ),
            "DuplicateHandle close source",
        )


    def _refresh_owner_process(handle: Handle | None, pid: int, expected_token: str) -> Handle | None:
        if handle is None:
            return _open_owner_process(pid, expected_token)
        creation = FILETIME()
        exit_time = FILETIME()
        kernel_time = FILETIME()
        user_time = FILETIME()
        _check(
            KERNEL32.GetProcessTimes(handle.value, ctypes.byref(creation), ctypes.byref(exit_time), ctypes.byref(kernel_time), ctypes.byref(user_time)),
            "GetProcessTimes",
        )
        if str(_filetime(creation)) != expected_token:
            raise LifecycleError("owner process identity changed")
        state = int(KERNEL32.WaitForSingleObject(handle.value, 0))
        if state == WAIT_TIMEOUT:
            raise LifecycleError("owner process became live")
        if state != WAIT_OBJECT_0:
            raise LifecycleError("owner process state unknown")
        return handle


    def _mutex_for_root(root: str, root_meta: FileMeta) -> Handle:
        mutex_key = f"{_normalized_path(root)}|{root_meta.dev}|{root_meta.ino}"
        digest = hashlib.sha256(mutex_key.encode("utf-8")).hexdigest()
        name = f"Global\\negi-task-owner-lifecycle-{digest}"
        value = KERNEL32.CreateMutexW(None, False, name)
        if _invalid_handle(value):
            raise _win_error("CreateMutex")
        mutex = Handle(value)
        # A concurrent publisher owns the same native gate until its release
        # ACK.  Do not wait indefinitely while the parent is trying to apply
        # its recovery deadline.
        state = int(KERNEL32.WaitForSingleObject(mutex.value, 0))
        if state not in (WAIT_OBJECT_0, WAIT_ABANDONED):
            mutex.close()
            raise LifecycleError("root mutex unavailable")
        return mutex


    def _enumerate_job_names(process_trees_path: str) -> list[str]:
        try:
            names = os.listdir(process_trees_path)
        except OSError as exc:
            raise LifecycleError("process-trees enumeration failed") from exc
        result: list[str] = []
        for name in names:
            match = JOB_NAME_RE.fullmatch(name)
            if match is not None:
                result.append(name)
            elif name.startswith("job-exit-") and (name.endswith(".json.pending") or name.endswith(".json")):
                raise LifecycleError("unknown Job evidence leaf")
        return sorted(result)


    def _rename_no_replace(handle: Handle, target: str) -> None:
        name = target.encode("utf-16-le")
        root_offset = 8 if ctypes.sizeof(ctypes.c_void_p) == 8 else 4
        length_offset = root_offset + ctypes.sizeof(ctypes.c_void_p)
        name_offset = length_offset + 4
        size = name_offset + len(name) + 2 + (4 if ctypes.sizeof(ctypes.c_void_p) == 8 else 0)
        info = (ctypes.c_ubyte * size)()
        # FILE_RENAME_INFO: ReplaceIfExists=false, RootDirectory=NULL,
        # FileNameLength excludes the terminating NUL.  Zeroing the complete
        # buffer matters because the padding is part of the native input.
        ctypes.memset(ctypes.byref(info), 0, size)
        ctypes.memmove(ctypes.addressof(info) + name_offset, name, len(name))
        ctypes.c_uint32.from_buffer(info, length_offset).value = len(name)
        _check(
            KERNEL32.SetFileInformationByHandle(handle.value, FILE_RENAME_INFO_CLASS, ctypes.byref(info), size),
            "SetFileInformationByHandle rename",
        )


    def _mark_delete(handle: Handle) -> None:
        disposition = (ctypes.c_ubyte * 1)(1)
        _check(
            KERNEL32.SetFileInformationByHandle(handle.value, FILE_DISPOSITION_INFO_CLASS, ctypes.byref(disposition), 1),
            "SetFileInformationByHandle disposition",
        )


    def _write_all(handle: Handle, data: bytes) -> None:
        if len(data) > MAX_FINISHED_BYTES:
            raise LifecycleError("finished record too large")
        buffer = ctypes.create_string_buffer(data)
        offset = 0
        while offset < len(data):
            requested = min(len(data) - offset, 1024 * 1024)
            view = (ctypes.c_ubyte * requested).from_buffer(buffer, offset)
            written = wintypes.DWORD()
            _check(KERNEL32.WriteFile(handle.value, view, requested, ctypes.byref(written), None), "WriteFile pending")
            if not written.value:
                raise LifecycleError("pending write made no progress")
            offset += int(written.value)
        _check(KERNEL32.FlushFileBuffers(handle.value), "FlushFileBuffers pending")


    def _create_pending(root: str, finished_text: bytes) -> PinnedFile:
        path = ntpath.join(root, "execution-finished.json.pending")
        value = KERNEL32.CreateFileW(
            path,
            GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS,
            FILE_SHARE_READ,
            None,
            CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL | FILE_FLAG_WRITE_THROUGH,
            None,
        )
        if _invalid_handle(value):
            raise _win_error("CreateFile pending")
        handle = Handle(value)
        try:
            _write_all(handle, finished_text)
            data, meta = _read_handle(handle, path, root, MAX_FINISHED_BYTES)
            if data != finished_text:
                raise LifecycleError("pending readback differs")
            return PinnedFile(path, MAX_FINISHED_BYTES, handle, data, meta)
        except Exception:
            handle.close()
            raise


    def _reservation_bytes(identity: dict[str, Any], source_sha: str, owner_id: str, finished_sha: str) -> bytes:
        value = {
            "schema": LEASE_RESERVATION_SCHEMA,
            "identity": identity,
            "sourceSha256": source_sha,
            "ownerId": owner_id,
            "finishedSha256": finished_sha,
        }
        return _compact_json(value) + b"\n"


    def _validate_reservation_bytes(
        data: bytes,
        identity: dict[str, Any],
        source_sha: str,
        owner_id: str,
        finished_sha: str,
    ) -> None:
        if not data.endswith(b"\n") or data.count(b"\n") != 1 or b"\r" in data:
            raise LifecycleError("lease reservation newline invalid")
        value = _json_load(data[:-1])
        if not _exact_keys(value, ("schema", "identity", "sourceSha256", "ownerId", "finishedSha256")):
            raise LifecycleError("lease reservation fields invalid")
        if (
            value["schema"] != LEASE_RESERVATION_SCHEMA
            or value["identity"] != identity
            or value["sourceSha256"] != source_sha
            or value["ownerId"] != owner_id
            or value["finishedSha256"] != finished_sha
        ):
            raise LifecycleError("lease reservation binding invalid")
        _validate_input_identity(value["identity"])
        if not _valid_sha(value["sourceSha256"]) or not _valid_uuid(value["ownerId"]) or not _valid_sha(value["finishedSha256"]):
            raise LifecycleError("lease reservation digest invalid")


    def _create_reservation(root: str, leaf: str, data: bytes) -> PinnedFile:
        if not _safe_leaf(leaf) or len(data) > MAX_FINISHED_BYTES:
            raise LifecycleError("lease reservation invalid")
        path = ntpath.join(root, leaf)
        value = KERNEL32.CreateFileW(
            path,
            GENERIC_READ | GENERIC_WRITE | DELETE_ACCESS,
            FILE_SHARE_READ,
            None,
            CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL | FILE_FLAG_WRITE_THROUGH | FILE_FLAG_DELETE_ON_CLOSE,
            None,
        )
        if _invalid_handle(value):
            raise _win_error("CreateFile lease reservation")
        writer = Handle(value)
        try:
            _write_all(writer, data)
            readback, meta = _read_handle(writer, path, root, MAX_FINISHED_BYTES)
            if readback != data:
                raise LifecycleError("lease reservation readback differs")
            duplicate = wintypes.HANDLE()
            _check(
                KERNEL32.DuplicateHandle(
                    KERNEL32.GetCurrentProcess(),
                    writer.value,
                    KERNEL32.GetCurrentProcess(),
                    ctypes.byref(duplicate),
                    GENERIC_READ,
                    False,
                    0,
                ),
                "DuplicateHandle reservation",
            )
            read_handle = Handle(duplicate)
            try:
                read_data, read_meta = _read_handle(read_handle, path, root, MAX_FINISHED_BYTES)
                if read_data != data or read_meta != meta:
                    raise LifecycleError("lease reservation duplicate differs")
                pinned = PinnedFile(path, MAX_FINISHED_BYTES, read_handle, read_data, read_meta)
            except Exception:
                read_handle.close()
                raise
            writer.close()
            return pinned
        except Exception:
            writer.close()
            raise


    def _open_final_for_read(root: str) -> PinnedFile | None:
        return _open_optional_record(root, "execution-finished.json", MAX_FINISHED_BYTES)


    @dataclass
    class LeasePin:
        leaf: str
        handle: Handle
        meta: FileMeta
        data: bytes | None
        sha256: str | None


    def _lease_file_pin(pinned: PinnedFile) -> LeasePin:
        return LeasePin(pinned.leaf, pinned.handle, pinned.meta, pinned.data, hashlib.sha256(pinned.data).hexdigest())


    def _lease_directory_pin(leaf: str, handle: Handle, meta: FileMeta) -> LeasePin:
        return LeasePin(leaf, handle, meta, None, None)


    def _valid_handle_text(value: Any) -> bool:
        if not isinstance(value, str) or not re.fullmatch(r"[1-9][0-9]{0,19}", value):
            return False
        try:
            return 0 < int(value) < (1 << (8 * ctypes.sizeof(ctypes.c_void_p)))
        except ValueError:
            return False


    def _valid_file_identity(value: Any) -> bool:
        if not _exact_keys(value, ("dev", "ino")):
            return False
        for field, limit in (("dev", 1 << 32), ("ino", 1 << 64)):
            text = value[field]
            if not isinstance(text, str) or re.fullmatch(r"0|[1-9][0-9]*", text) is None:
                return False
            try:
                if int(text) >= limit:
                    return False
            except ValueError:
                return False
        return True


    def _parse_lease_ticket(value: Any) -> dict[str, Any]:
        fields = ("schema", "root", "pid", "startToken", "identity", "sourceSha256", "ownerId", "finishedSha256", "pins")
        if not _exact_keys(value, fields) or value["schema"] != LEASE_SCHEMA:
            raise LifecycleError("lease ticket fields invalid")
        if not isinstance(value["root"], str) or not ntpath.isabs(value["root"]) or "\x00" in value["root"]:
            raise LifecycleError("lease ticket root invalid")
        if not _valid_pid(value["pid"]) or not _valid_start_token(value["startToken"]):
            raise LifecycleError("lease ticket parent identity invalid")
        identity = _validate_input_identity(value["identity"])
        if not _valid_sha(value["sourceSha256"]) or not _valid_uuid(value["ownerId"]) or not _valid_sha(value["finishedSha256"]):
            raise LifecycleError("lease ticket digest invalid")
        if not isinstance(value["pins"], list) or not value["pins"] or len(value["pins"]) > 24:
            raise LifecycleError("lease ticket pins invalid")
        leaves: list[str] = []
        handles: list[str] = []
        for pin in value["pins"]:
            if not _exact_keys(pin, ("leaf", "handle", "identity", "sha256")):
                raise LifecycleError("lease pin fields invalid")
            leaf = pin["leaf"]
            if not isinstance(leaf, str) or not (
                leaf in (".", "process-trees")
                or _safe_leaf(leaf)
                or JOB_PIN_RE.fullmatch(leaf) is not None
            ):
                raise LifecycleError("lease pin leaf invalid")
            if not _valid_handle_text(pin["handle"]) or not _valid_file_identity(pin["identity"]):
                raise LifecycleError("lease pin handle identity invalid")
            if leaf in (".", "process-trees"):
                if pin["sha256"] is not None:
                    raise LifecycleError("lease directory hash invalid")
            elif not _valid_sha(pin["sha256"]):
                raise LifecycleError("lease file hash invalid")
            leaves.append(leaf)
            handles.append(pin["handle"])
        if leaves[:2] != [".", "process-trees"]:
            raise LifecycleError("lease directory order invalid")
        if len(leaves) < 5 or leaves[2] != "execution-owner.json" or leaves[3] != "execution-children.jsonl":
            raise LifecycleError("lease owner order invalid")
        index = 4
        if index >= len(leaves) or leaves[index] != "run.jsonl":
            raise LifecycleError("lease run order invalid")
        index += 1
        if index >= len(leaves) or leaves[index] != "execution-finished.json":
            raise LifecycleError("lease finished order invalid")
        index += 1
        job_names: list[str] = []
        while index < len(leaves) and JOB_PIN_RE.fullmatch(leaves[index]) is not None:
            job_names.append(leaves[index])
            index += 1
        if not job_names or len(job_names) > MAX_JOBS or job_names != sorted(job_names) or len(set(job_names)) != len(job_names):
            raise LifecycleError("lease Job order invalid")
        if leaves[index:] != ["execution-recovery.lock", "execution-finished.json.pending", "execution-guard.lock"]:
            raise LifecycleError("lease reservation order invalid")
        if len(set(leaves)) != len(leaves) or len(set(handles)) != len(handles):
            raise LifecycleError("lease pin duplicated")
        return value


    def _lease_ticket_from_pins(
        root: str,
        parent_pid: int,
        parent_token: str,
        identity: dict[str, Any],
        source_sha: str,
        owner_id: str,
        finished_sha: str,
        pins: list[LeasePin],
        parent_process: Handle,
    ) -> dict[str, Any]:
        transferred: list[dict[str, Any]] = []
        for pin in pins:
            transferred.append(
                {
                    "leaf": pin.leaf,
                    "handle": _duplicate_to_process(pin.handle, parent_process),
                    "identity": {"dev": str(pin.meta.dev), "ino": str(pin.meta.ino)},
                    "sha256": pin.sha256,
                }
            )
        return {
            "schema": LEASE_SCHEMA,
            "root": root,
            "pid": parent_pid,
            "startToken": parent_token,
            "identity": identity,
            "sourceSha256": source_sha,
            "ownerId": owner_id,
            "finishedSha256": finished_sha,
            "pins": transferred,
        }


    def _validate_ack(raw: bytes, source_sha: str, owner_id: str) -> bytes:
        value = _json_load(raw[:-1])
        if not _exact_keys(value, ("schema", "phase", "sourceSha256", "finishedText")):
            raise LifecycleError("validation ACK fields invalid")
        if value["schema"] != SCHEMA or value["phase"] != VALIDATED_PHASE or value["sourceSha256"] != source_sha:
            raise LifecycleError("validation ACK mismatch")
        if not isinstance(value["finishedText"], str):
            raise LifecycleError("validation finished text invalid")
        try:
            finished_text = value["finishedText"].encode("utf-8", "strict")
        except UnicodeEncodeError as exc:
            raise LifecycleError("validation finished text encoding invalid") from exc
        if len(finished_text) > MAX_FINISHED_BYTES:
            raise LifecycleError("validation finished text too large")
        _validate_finished(finished_text, owner_id)
        return finished_text


    def _await_release(finished_sha: str) -> None:
        raw = _read_protocol_line(MAX_PROTOCOL_LINE)
        value = _json_load(raw[:-1])
        if not _exact_keys(value, ("schema", "phase", "finishedSha256")):
            raise LifecycleError("release fields invalid")
        if value["schema"] != SCHEMA or value["phase"] != "release" or value["finishedSha256"] != finished_sha:
            raise LifecycleError("release ACK mismatch")
        _read_protocol_eof()


    def _build_source(
        root: str,
        root_identity: dict[str, str],
        records: list[dict[str, Any]],
        jobs: list[dict[str, Any]],
    ) -> bytes:
        source = {
            "schema": SCHEMA,
            "phase": SOURCE_PHASE,
            "root": root,
            "rootIdentity": root_identity,
            "records": records,
            "jobs": jobs,
        }
        line = _compact_json(source) + b"\n"
        if len(line) > MAX_SOURCE_BYTES:
            raise LifecycleError("source snapshot too large")
        stream = getattr(sys.stdout, "buffer", sys.stdout)
        stream.write(line)
        stream.flush()
        return line


    def _duplicate_parent_pin(parent_process: Handle, handle_text: str) -> Handle:
        try:
            numeric = int(handle_text)
        except (TypeError, ValueError) as exc:
            raise LifecycleError("parent pin handle invalid") from exc
        if numeric <= 0:
            raise LifecycleError("parent pin handle invalid")
        target = wintypes.HANDLE()
        _check(
            KERNEL32.DuplicateHandle(
                parent_process.value,
                wintypes.HANDLE(numeric),
                KERNEL32.GetCurrentProcess(),
                ctypes.byref(target),
                GENERIC_READ,
                False,
                0,
            ),
            "DuplicateHandle from parent",
        )
        return Handle(target)


    def _lease_pin_limit(leaf: str) -> int:
        if leaf in ("execution-owner.json", "execution-children.jsonl", "execution-finished.json"):
            return MAX_FINISHED_BYTES
        if leaf == "run.jsonl":
            return MAX_RUN_BYTES
        if JOB_PIN_RE.fullmatch(leaf) is not None:
            return MAX_JOB_BYTES
        if leaf in ("execution-recovery.lock", "execution-finished.json.pending", "execution-guard.lock"):
            return MAX_FINISHED_BYTES
        raise LifecycleError("lease pin leaf unsupported")


    def _validate_lease_pin_set(
        ticket: dict[str, Any],
        parent_process: Handle,
    ) -> tuple[list[Handle], dict[str, bytes], dict[str, FileMeta], Handle]:
        root = ticket["root"].replace("/", "\\")
        process_trees = ntpath.join(root, "process-trees")
        locals_by_leaf: dict[str, Handle] = {}
        local_handles: list[Handle] = []
        bytes_by_leaf: dict[str, bytes] = {}
        metas_by_leaf: dict[str, FileMeta] = {}
        try:
            for pin in ticket["pins"]:
                local = _duplicate_parent_pin(parent_process, pin["handle"])
                local_handles.append(local)
                locals_by_leaf[pin["leaf"]] = local
            root_handle = locals_by_leaf["."]
            process_trees_handle = locals_by_leaf["process-trees"]
            root_meta = _safe_directory(root_handle, root)
            process_trees_meta = _safe_directory(process_trees_handle, process_trees, root)
            if {"dev": str(root_meta.dev), "ino": str(root_meta.ino)} != next(
                pin["identity"] for pin in ticket["pins"] if pin["leaf"] == "."
            ):
                raise LifecycleError("lease root identity changed")
            if {"dev": str(process_trees_meta.dev), "ino": str(process_trees_meta.ino)} != next(
                pin["identity"] for pin in ticket["pins"] if pin["leaf"] == "process-trees"
            ):
                raise LifecycleError("lease process-trees identity changed")
            file_pins = [pin for pin in ticket["pins"] if pin["leaf"] not in (".", "process-trees")]
            for pin in file_pins:
                leaf = pin["leaf"]
                job_match = JOB_PIN_RE.fullmatch(leaf)
                if job_match is not None:
                    parent = process_trees
                    path_leaf = job_match.group(1)
                else:
                    parent = root
                    path_leaf = leaf
                path = ntpath.join(parent, path_leaf)
                data, meta = _read_handle(locals_by_leaf[leaf], path, parent, _lease_pin_limit(leaf))
                if {"dev": str(meta.dev), "ino": str(meta.ino)} != pin["identity"]:
                    raise LifecycleError("lease file identity changed")
                if hashlib.sha256(data).hexdigest() != pin["sha256"]:
                    raise LifecycleError("lease file digest changed")
                bytes_by_leaf[leaf] = data
                metas_by_leaf[leaf] = meta

            owner_value = _validate_owner_record(bytes_by_leaf["execution-owner.json"], ticket["identity"])
            if owner_value["id"] != ticket["ownerId"]:
                raise LifecycleError("lease owner differs")
            owner_process = _open_owner_process(owner_value["pid"], owner_value["processIdentity"]["startToken"])
            if owner_process is not None:
                owner_process.close()
            children, trees = _validate_children(bytes_by_leaf["execution-children.jsonl"], owner_value["id"])
            expected_jobs = {f"job-exit-{tree['id']}.json" for tree in trees.values()}
            actual_jobs = {
                match.group(1)
                for pin in ticket["pins"]
                if (match := JOB_PIN_RE.fullmatch(pin["leaf"])) is not None
            }
            if actual_jobs != expected_jobs:
                raise LifecycleError("lease Job set differs")
            if set(_enumerate_job_names(process_trees)) != expected_jobs:
                raise LifecycleError("lease Job directory differs")
            for name in sorted(expected_jobs):
                tree_id = name[len("job-exit-") : -len(".json")]
                tree = next(tree for tree in trees.values() if tree["id"] == tree_id)
                _validate_job_bytes(bytes_by_leaf[f"process-trees/{name}"], tree)
            _validate_finished(bytes_by_leaf["execution-finished.json"], owner_value["id"])
            if hashlib.sha256(bytes_by_leaf["execution-finished.json"]).hexdigest() != ticket["finishedSha256"]:
                raise LifecycleError("lease finished digest differs")
            for leaf in ("execution-recovery.lock", "execution-finished.json.pending", "execution-guard.lock"):
                _validate_reservation_bytes(
                    bytes_by_leaf[leaf],
                    ticket["identity"],
                    ticket["sourceSha256"],
                    ticket["ownerId"],
                    ticket["finishedSha256"],
                )
            return local_handles, bytes_by_leaf, metas_by_leaf, root_handle
        except Exception:
            for handle in reversed(local_handles):
                try:
                    handle.close()
                except Exception:
                    pass
            raise


    def _run_lease_action(header: dict[str, Any]) -> int:
        if not _exact_keys(header, ("schema", "action", "ticket")) or header["schema"] != SCHEMA:
            raise LifecycleError("lease action header invalid")
        if header["action"] not in ("verify-lease", "release-lease"):
            raise LifecycleError("lease action invalid")
        ticket = _parse_lease_ticket(header["ticket"])
        _read_protocol_eof()
        parent_pid = os.getppid()
        parent_process, parent_token = _open_live_parent(parent_pid)
        local_handles: list[Handle] = []
        try:
            if ticket["pid"] != parent_pid or ticket["startToken"] != parent_token:
                raise LifecycleError("direct parent identity differs")
            local_handles, _bytes, _metas, _root_handle = _validate_lease_pin_set(ticket, parent_process)
            if header["action"] == "release-lease":
                for pin in ticket["pins"]:
                    _close_parent_handle(parent_process, pin["handle"])
                # Close local duplicates only after every exact parent source
                # handle has been consumed.  DELETE_ON_CLOSE reservations
                # therefore disappear only after the authenticated transfer,
                # never through guessed path cleanup.
                for handle in reversed(local_handles):
                    handle.close()
                local_handles.clear()
            phase = "lease-verified" if header["action"] == "verify-lease" else "lease-released"
            _emit({"schema": SCHEMA, "phase": phase})
            return 0
        finally:
            for handle in reversed(local_handles):
                try:
                    handle.close()
                except Exception:
                    pass
            parent_process.close()


    def _run_windows(header_raw: bytes | None = None, header: dict[str, Any] | None = None) -> int:
        if header_raw is None:
            header_raw = _read_protocol_line(MAX_PROTOCOL_LINE)
        if header is None:
            header = _json_load(header_raw[:-1])
        if not isinstance(header, dict) or set(header.keys()) not in (
            {"schema", "root", "identity"},
            {"schema", "root", "identity", "lease"},
        ) or header["schema"] != SCHEMA:
            raise LifecycleError("lifecycle header invalid")
        lease_mode = "lease" in header
        if lease_mode and header["lease"] != LEASE_MODE:
            raise LifecycleError("lease mode invalid")
        root_arg = header["root"]
        if not isinstance(root_arg, str) or not ntpath.isabs(root_arg) or "\x00" in root_arg:
            raise LifecycleError("root path invalid")
        identity = _validate_input_identity(header["identity"])
        root = root_arg.replace("/", "\\")

        root_handle: Handle | None = None
        process_trees_handle: Handle | None = None
        mutex: Handle | None = None
        owner_process: Handle | None = None
        parent_process: Handle | None = None
        lease_reservations: list[PinnedFile] = []
        pins: list[PinnedFile] = []
        guard: PinnedFile | None = None
        finished: PinnedFile | None = None
        pending: PinnedFile | None = None
        try:
            root_handle, root_meta = _open_directory(root)
            root_canonical_raw = _strip_extended_prefix(_final_path(root_handle))
            if not _same_path(root_canonical_raw, root):
                raise LifecycleError("root is not canonical")
            process_trees = ntpath.join(root, "process-trees")
            process_trees_handle, process_trees_meta = _open_directory(process_trees, root)
            mutex = _mutex_for_root(root, root_meta)

            # These are unknown/pending intent state.  The native publisher
            # never consumes or repairs them.
            _check_conflict_absent(root, "execution-recovery.lock")
            _check_conflict_absent(root, "execution-finished.json.pending")

            owner = _open_optional_record(root, "execution-owner.json", MAX_OWNER_BYTES)
            children_file = _open_optional_record(root, "execution-children.jsonl", MAX_CHILDREN_BYTES)
            guard = _open_optional_record(root, "execution-guard.lock", MAX_GUARD_BYTES, guard=True)
            finished = _open_final_for_read(root)
            run_file = _open_optional_record(root, "run.jsonl", MAX_RUN_BYTES)
            if owner is None or children_file is None:
                raise LifecycleError("owner records missing")
            if lease_mode and run_file is None:
                raise LifecycleError("lease run record missing")
            pins.extend([owner, children_file])
            if run_file is not None:
                pins.append(run_file)
            if finished is not None:
                pins.append(finished)
            if guard is not None:
                pins.append(guard)
            owner_value = _validate_owner_record(owner.data, identity)
            if guard is None and finished is None:
                raise LifecycleError("guard and finished records are both absent")
            if guard is not None and guard.data != owner.data:
                raise LifecycleError("guard is not the exact owner record")
            if finished is not None:
                _validate_finished(finished.data, owner_value["id"])
            owner_process = _open_owner_process(owner_value["pid"], owner_value["processIdentity"]["startToken"])

            _children, trees = _validate_children(children_file.data, owner_value["id"])
            if len(trees) > MAX_JOBS:
                raise LifecycleError("too many registered Jobs")
            tree_ids = [tree["id"] for tree in trees.values()]
            if len(set(tree_ids)) != len(tree_ids):
                raise LifecycleError("registered Job identities are duplicated")
            expected_job_names = {f"job-exit-{tree['id']}.json" for tree in trees.values()}
            actual_job_names = set(_enumerate_job_names(process_trees))
            if actual_job_names != expected_job_names:
                raise LifecycleError("Job evidence set differs from registered trees")
            jobs: list[PinnedFile] = []
            for name in sorted(expected_job_names):
                job = _open_optional_record(process_trees, name, MAX_JOB_BYTES)
                if job is None:
                    raise LifecycleError("Job evidence missing")
                tree_id = name[len("job-exit-") : -len(".json")]
                tree = next(tree for tree in trees.values() if tree["id"] == tree_id)
                _validate_job_bytes(job.data, tree)
                jobs.append(job)
                pins.append(job)

            root_identity = {"dev": str(root_meta.dev), "ino": str(root_meta.ino)}
            records = [
                _record("execution-owner.json", owner),
                _record("execution-children.jsonl", children_file),
                _record("execution-guard.lock", guard),
                _record("execution-finished.json", finished),
                _record("run.jsonl", run_file),
            ]
            job_records = [_record(job.leaf, job) for job in jobs]
            source_line = _build_source(root, root_identity, records, job_records)
            source_sha = hashlib.sha256(source_line).hexdigest()
            ack_raw = _read_protocol_line(MAX_PROTOCOL_LINE)
            finished_text = _validate_ack(ack_raw, source_sha, owner_value["id"])
            _reject_extra_protocol_bytes()

            lease_finished_sha = hashlib.sha256(finished_text).hexdigest()
            lease_reservation_data: bytes | None = None
            if lease_mode:
                parent_process, parent_token = _open_live_parent(os.getppid())
                lease_reservation_data = _reservation_bytes(identity, source_sha, owner_value["id"], lease_finished_sha)

            _refresh_directory(root_handle, root, root_meta)
            _refresh_directory(process_trees_handle, process_trees, process_trees_meta, root)
            if set(_enumerate_job_names(process_trees)) != expected_job_names:
                raise LifecycleError("Job evidence set changed before publish")
            job_handles = {id(job) for job in jobs}
            for pinned in pins:
                parent = process_trees if id(pinned) in job_handles else root
                pinned.refresh(parent)
            owner_process = _refresh_owner_process(owner_process, owner_value["pid"], owner_value["processIdentity"]["startToken"])
            _check_conflict_absent(root, "execution-recovery.lock")
            _check_conflict_absent(root, "execution-finished.json.pending")
            if guard is not None and guard.data != owner.data:
                raise LifecycleError("guard changed before publish")
            if lease_mode:
                if lease_reservation_data is None:
                    raise LifecycleError("lease reservation data unavailable")
                recovery_reservation = _create_reservation(root, "execution-recovery.lock", lease_reservation_data)
                lease_reservations.append(recovery_reservation)

            current_finished = _open_final_for_read(root)
            if current_finished is not None:
                try:
                    if finished is None:
                        # A final appearing after the source line was emitted
                        # is an unpinned writer race.  Leave it untouched and
                        # make the parent retry from a fresh snapshot.
                        raise LifecycleError("finished record appeared after source")
                    if current_finished.data != finished_text:
                        raise LifecycleError("existing finished record differs")
                    current_finished.refresh(root)
                    current_finished.close()
                except Exception:
                    current_finished.close()
                    raise
            else:
                if not lease_mode:
                    _check_conflict_absent(root, "execution-recovery.lock")
                _check_conflict_absent(root, "execution-finished.json.pending")
                pending = _create_pending(root, finished_text)
                if not lease_mode:
                    _check_conflict_absent(root, "execution-recovery.lock")
                _rename_no_replace(pending.handle, ntpath.join(root, "execution-finished.json"))
                data, _meta = _read_handle(pending.handle, ntpath.join(root, "execution-finished.json"), root, MAX_FINISHED_BYTES)
                if data != finished_text:
                    raise LifecycleError("final finished readback differs")
                pending.close()
                pending = None
                published = _open_final_for_read(root)
                if published is None or published.data != data:
                    if published is not None:
                        published.close()
                    raise LifecycleError("published finished record unavailable")
                # The write/delete capable pending handle is needed only for
                # the atomic rename and same-handle readback. Keep the final
                # proof pinned through release with a READ/shareREAD handle.
                pins.append(published)
                finished = published
                finished_text = data
                finished_hash = hashlib.sha256(data).hexdigest()
            if finished is None:
                raise LifecycleError("finished record unavailable")
            finished.refresh(root)
            if finished.data != finished_text:
                raise LifecycleError("finished record changed")

            if guard is not None:
                if not lease_mode:
                    _check_conflict_absent(root, "execution-recovery.lock")
                _check_conflict_absent(root, "execution-finished.json.pending")
                _mark_delete(guard.handle)
                guard.close()
                guard = None
                if _probe_existing(ntpath.join(root, "execution-guard.lock"), root):
                    raise LifecycleError("owner guard remains after disposition")
            elif _probe_existing(ntpath.join(root, "execution-guard.lock"), root):
                raise LifecycleError("unexpected owner guard")

            finished_hash = hashlib.sha256(finished_text).hexdigest()
            if lease_mode:
                if lease_reservation_data is None or parent_process is None:
                    raise LifecycleError("lease state unavailable")
                pending_reservation = _create_reservation(root, "execution-finished.json.pending", lease_reservation_data)
                lease_reservations.append(pending_reservation)
                if _probe_existing(ntpath.join(root, "execution-guard.lock"), root):
                    raise LifecycleError("foreign guard reservation present")
                guard_reservation = _create_reservation(root, "execution-guard.lock", lease_reservation_data)
                lease_reservations.append(guard_reservation)
                lease_pins = [
                    _lease_directory_pin(".", root_handle, root_meta),
                    _lease_directory_pin("process-trees", process_trees_handle, process_trees_meta),
                    _lease_file_pin(owner),
                    _lease_file_pin(children_file),
                    _lease_file_pin(run_file),
                ]
                lease_pins.append(_lease_file_pin(finished))
                for job in sorted(jobs, key=lambda item: item.leaf):
                    job_pin = _lease_file_pin(job)
                    job_pin.leaf = f"process-trees/{job_pin.leaf}"
                    lease_pins.append(job_pin)
                lease_pins.extend(_lease_file_pin(reservation) for reservation in lease_reservations)
                parent_pid = os.getppid()
                if _process_start_token(parent_process) != parent_token or int(KERNEL32.WaitForSingleObject(parent_process.value, 0)) != WAIT_TIMEOUT:
                    raise LifecycleError("direct parent changed before transfer")
                lease_ticket = _lease_ticket_from_pins(
                    root,
                    parent_pid,
                    parent_token,
                    identity,
                    source_sha,
                    owner_value["id"],
                    finished_hash,
                    lease_pins,
                    parent_process,
                )
                _parse_lease_ticket(lease_ticket)
                _emit(
                    {
                        "schema": SCHEMA,
                        "phase": FINISHED_PHASE,
                        "ownerId": owner_value["id"],
                        "finishedSha256": finished_hash,
                        "guardPresent": False,
                        "lease": lease_ticket,
                    }
                )
                _await_release(finished_hash)
                return 0
            _emit(
                {
                    "schema": SCHEMA,
                    "phase": FINISHED_PHASE,
                    "ownerId": owner_value["id"],
                    "finishedSha256": finished_hash,
                    "guardPresent": False,
                }
            )
            # Keep every pinned handle and the root mutex alive until the
            # scheduler has consumed the finished proof and explicitly
            # releases this native gate.  No filesystem mutation follows.
            _await_release(finished_hash)
            return 0
        finally:
            if pending is not None:
                pending.close()
            if guard is not None:
                guard.close()
            for reservation in reversed(lease_reservations):
                try:
                    reservation.close()
                except Exception:
                    pass
            for pinned in reversed(pins):
                try:
                    pinned.close()
                except Exception:
                    pass
            if owner_process is not None:
                try:
                    owner_process.close()
                except Exception:
                    pass
            if parent_process is not None:
                try:
                    parent_process.close()
                except Exception:
                    pass
            if mutex is not None:
                try:
                    KERNEL32.ReleaseMutex(mutex.value)
                except Exception:
                    pass
                try:
                    mutex.close()
                except Exception:
                    pass
            if process_trees_handle is not None:
                try:
                    process_trees_handle.close()
                except Exception:
                    pass
            if root_handle is not None:
                try:
                    root_handle.close()
                except Exception:
                    pass


def main() -> int:
    if os.name != "nt":
        return 1
    try:
        first_line = _read_protocol_line(MAX_PROTOCOL_LINE)
        first_value = _json_load(first_line[:-1])
        if isinstance(first_value, dict) and "action" in first_value:
            return _run_lease_action(first_value)
        return _run_windows(first_line, first_value)
    except (LifecycleError, OSError, ValueError, TypeError):
        # The caller treats a silent nonzero exit as held ownership.  Error
        # details are intentionally not protocol data and are not emitted.
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
