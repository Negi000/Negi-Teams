"""A newly created settings admission lock owned by the direct Node process.

DELETE_ON_CLOSE removes this one native file object when its last handle closes,
including abrupt Node exit. Existing publication/unknown locks are never opened.
"""
import ctypes
from ctypes import wintypes
from datetime import datetime, timezone
import hashlib
import json
import re
import sys
import uuid

from negi_master_storage_guard import NotAcquired, close_sources, duplicate, native, parent, root_path
from negi_recover_writer import inspect_writer, win_bytes, win_identity, win_info, windows_extended, windows_normal

SCHEMA = "negi-configuration-admission-lease/1"
OWNER_SCHEMA = "negi-configuration-admission-owner/1"
LEAF = "configuration-writer.lock"


def require(condition, reason):
    if not condition:raise ValueError("Configuration admission: " + reason)


def fingerprint(kernel, handle, path, directory=False):
    info = win_info(kernel, handle, directory, limit=2000)
    buffer = ctypes.create_unicode_buffer(32768)
    length = kernel.GetFinalPathNameByHandleW(handle, buffer, len(buffer), 0)
    require(0 < length < len(buffer) and windows_normal(buffer.value) == str(path), "native path differs")
    return list(win_identity(info))


def acquire(raw, configuration_hash, require_idle_setup=False):
    require(isinstance(configuration_hash, str) and re.fullmatch(r"[0-9a-f]{64}", configuration_hash), "configuration identity")
    try:root = root_path(raw);kernel = native();process, pid, token = parent(kernel)
    except Exception as error:raise NotAcquired("Configuration admission: not acquired") from error
    local = [];transferred = []
    try:
        directory = kernel.CreateFileW(windows_extended(root), 0x80, 3, None, 3, 0x02000000 | 0x00200000, None)
        require(directory != ctypes.c_void_p(-1).value, "root pin unavailable");local.append(directory)
        root_identity = fingerprint(kernel, directory, root, True)
        # CREATE_NEW only; no adoption, unlink, replacement or recovery of old locks.
        lease = kernel.CreateFileW(windows_extended(root / LEAF), 0x80000000 | 0x40000000 | 0x10000,
                                  1, None, 1, 0x04000000 | 0x00200000, None)
        require(lease != ctypes.c_void_p(-1).value, "writer busy or unavailable");local.append(lease)
        if require_idle_setup:
            setup = inspect_writer(root, "setup")
            require(setup["state"] == "absent" and not setup["legacyGuard"], "initial setup writer requires reconciliation")
        owner = {"schema": OWNER_SCHEMA, "pid": pid, "startToken": token, "owner": str(uuid.uuid4()),
                 "createdAt": datetime.now(timezone.utc).isoformat(), "configurationHash": configuration_hash}
        data = (json.dumps(owner, separators=(",", ":")) + "\n").encode("utf-8")
        count = wintypes.DWORD()
        require(kernel.WriteFile(lease, data, len(data), ctypes.byref(count), None) and count.value == len(data), "owner write failed")
        require(kernel.FlushFileBuffers(lease), "owner flush failed")
        identities = [root_identity, fingerprint(kernel, lease, root / LEAF)]
        require(win_bytes(kernel, lease) == data, "owner read differs")
        for handle in local:transferred.append(duplicate(kernel, kernel.GetCurrentProcess(), handle, process))
        return {"schema": SCHEMA, "root": str(root), "pid": pid, "startToken": token,
                "handles": [str(handle) for handle in transferred], "identities": identities,
                "ownerSha256": hashlib.sha256(data).hexdigest(), "configurationHash": configuration_hash}
    except BaseException as error:
        if not transferred:raise NotAcquired("Configuration admission: not acquired") from error
        close_sources(kernel, process, transferred)
        raise
    finally:
        # File first; keep the directory pinned through deletion of our own object.
        for handle in reversed(local):kernel.CloseHandle(handle)
        kernel.CloseHandle(process)


def release(ticket):
    require(isinstance(ticket, dict) and set(ticket) == {"schema", "root", "pid", "startToken", "handles", "identities", "ownerSha256", "configurationHash"}, "ticket fields")
    root = root_path(ticket["root"]);kernel = native();process, pid, token = parent(kernel);copies = []
    try:
        require(ticket["schema"] == SCHEMA and type(ticket["pid"]) is int and ticket["pid"] == pid and ticket["startToken"] == token, "ticket parent differs")
        require(ticket["root"] == str(root), "ticket root differs")
        handles = ticket["handles"];identities = ticket["identities"]
        require(isinstance(handles, list) and len(handles) == 2 and all(isinstance(value, str) and re.fullmatch(r"[0-9]{1,20}", value) and 0 < int(value) < (1 << 64) for value in handles) and len(set(handles)) == 2, "ticket handles")
        require(isinstance(identities, list) and len(identities) == 2 and all(isinstance(row, list) and len(row) == 3 and all(type(value) is int and 0 <= value <= 0xffffffff for value in row) for row in identities), "ticket identities")
        require(all(isinstance(ticket[key], str) and re.fullmatch(r"[0-9a-f]{64}", ticket[key]) for key in ("configurationHash", "ownerSha256")), "ticket hashes")
        for index, (path, directory) in enumerate(((root, True), (root / LEAF, False))):
            copy = duplicate(kernel, process, int(handles[index]), kernel.GetCurrentProcess());copies.append(copy)
            require(fingerprint(kernel, copy, path, directory) == identities[index], "native identity differs")
        data = win_bytes(kernel, copies[1]);owner = json.loads(data.decode("utf-8"))
        require(hashlib.sha256(data).hexdigest() == ticket["ownerSha256"] and isinstance(owner, dict) and
                set(owner) == {"schema", "pid", "startToken", "owner", "createdAt", "configurationHash"} and
                owner["schema"] == OWNER_SCHEMA and owner["pid"] == pid and owner["startToken"] == token and
                owner["configurationHash"] == ticket["configurationHash"], "owner differs")
        # Validate both before closing either parent source; local copies retain
        # exclusion through both close attempts. No handle guessing on failure.
        close_sources(kernel, process, handles)
    finally:
        for handle in reversed(copies):kernel.CloseHandle(handle)
        kernel.CloseHandle(process)


def emit(value):
    sys.stdout.buffer.write(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n")
    sys.stdout.buffer.flush()


def main():
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "duplicate field");result[key] = value
        return result
    data = sys.stdin.buffer.readline(24001);require(len(data) <= 24000, "input limit")
    request = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    require(isinstance(request, dict), "request invalid")
    acquire_fields = {"action", "root", "configurationHash"}
    if request.get("action") == "acquire-session":
        require(data.endswith(b"\n") and (set(request) == acquire_fields or
                set(request) == acquire_fields | {"requireIdleSetup"} and request["requireIdleSetup"] is True), "session fields")
        ticket = acquire(request["root"], request["configurationHash"], request.get("requireIdleSetup", False))
        emit(ticket)
        # Only the original ticket can be released through this session.
        require(sys.stdin.buffer.readline(9) == b"release\n" and not sys.stdin.buffer.read(1), "release framing")
        release(ticket);emit({"released": True})
        return
    require(not sys.stdin.buffer.read(1), "unexpected input after request")
    if request.get("action") == "acquire" and (set(request) == acquire_fields or
            set(request) == acquire_fields | {"requireIdleSetup"} and request["requireIdleSetup"] is True):
        emit(acquire(request["root"], request["configurationHash"], request.get("requireIdleSetup", False)))
    elif set(request) == {"action", "ticket"} and request["action"] == "release":
        release(request["ticket"]);emit({"released": True})
    else:raise ValueError("Configuration admission: unsupported action")


if __name__ == "__main__":
    try:main()
    except NotAcquired:emit({"notAcquired": True})
    except Exception as error:
        sys.stderr.write(str(error)[:300] + "\n");sys.exit(1)
