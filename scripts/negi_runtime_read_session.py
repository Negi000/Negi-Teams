"""One bounded Windows read: authenticate the index once, rescan sources twice.

The read-only SQLite transaction and its non-write-sharing native file handle
stay open between observations. Streaming whole-file digests also bind the
authenticated database bytes before/after replay and after the closing scan.
No state or proof is retained for another request. No mutation or repair API.
"""
import hashlib
import json
import os
import re
import sys

from negi_master_conversation_inventory import encoded, native_kernel, native_stamp, normal, signature, unique
from negi_master_storage_guard import storage_guard
from negi_runtime_inventory import MAX_DATABASE_BYTES, MAX_LOG, RuntimeInventory

SCHEMA = "negi-runtime-read-session/1"
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
SHA = re.compile(r"[0-9a-f]{64}")


def require(value):
    if not value:
        raise ValueError("Runtime read session held")


def database_digest(path):
    """Hash bounded chunks; never allocate a buffer the size of the database."""
    before = normal(path)
    require(before.st_size <= MAX_DATABASE_BYTES)
    # Windows lstat/fstat can disagree about ctime. Compare original/current
    # handles through the same native API, as the existing inventory reader.
    import ctypes
    from ctypes import wintypes
    from negi_recover_writer import win_info, win_open_reader
    kernel = native_kernel()
    handle = win_open_reader(kernel, path)
    require(handle != ctypes.c_void_p(-1).value)
    try:
        first = win_info(kernel, handle, limit=MAX_DATABASE_BYTES)
        stamp, size = native_stamp(first), first.size_high << 32 | first.size_low
        digest, length = hashlib.sha256(), 0
        buffer, count = ctypes.create_string_buffer(131072), wintypes.DWORD()
        while True:
            require(kernel.ReadFile(handle, buffer, len(buffer), ctypes.byref(count), None))
            if not count.value:
                break
            length += count.value
            require(length <= size)
            digest.update(buffer.raw[:count.value])
        current = win_open_reader(kernel, path)
        require(current != ctypes.c_void_p(-1).value)
        try:
            require(length == size and stamp == native_stamp(win_info(kernel, handle, limit=MAX_DATABASE_BYTES))
                    == native_stamp(win_info(kernel, current, limit=MAX_DATABASE_BYTES)))
        finally:
            kernel.CloseHandle(current)
        normal(path)
        return digest.digest()
    finally:
        kernel.CloseHandle(handle)


def checked_audit(inventory, state, request):
    _, audit = inventory.audit_indexed(state)
    require(audit["state"] == "clean" and audit["schedulerSha256"] == request["schedulerSha256"]
            and audit["schedulerBytes"] == request["schedulerBytes"])
    raw, meta = state[:2]
    inventory.verify_marker(meta, signature(inventory.authority.key, "negi-runtime-registration/1", raw))
    return audit


def emit(request, phase, audit):
    sys.stdout.buffer.write(encoded({"schema": SCHEMA, "requestId": request["requestId"], "phase": phase,
                                    "audit": {"schema": "negi-runtime-result/1", "action": "audit", **audit}}) + b"\n")
    sys.stdout.buffer.flush()


def main():
    require(os.name == "nt" and not sys.argv[1:])
    raw = sys.stdin.buffer.readline(100001)
    require(0 < len(raw) <= 100000 and raw.endswith(b"\n"))
    request = json.loads(raw, object_pairs_hook=unique)
    require(type(request) is dict and set(request) == {"schema", "requestId", "root", "context", "schedulerSha256", "schedulerBytes", "storageTicket"})
    require(request["schema"] == SCHEMA and type(request["requestId"]) is str and UUID.fullmatch(request["requestId"])
            and type(request["schedulerSha256"]) is str and SHA.fullmatch(request["schedulerSha256"])
            and type(request["schedulerBytes"]) is int and 0 <= request["schedulerBytes"] <= MAX_LOG)
    inventory = RuntimeInventory(request)
    with storage_guard(inventory.root, request["storageTicket"], create=False), inventory.scope():
        with inventory.connection(pinned_read=True) as conn:
            before = database_digest(inventory.db)
            state = inventory.indexed(conn)
            opening = checked_audit(inventory, state, request)
            require(database_digest(inventory.db) == before)
            emit(request, "opened", opening)
            require(sys.stdin.buffer.readline(9) == b"confirm\n" and not sys.stdin.buffer.read(1))
            closing = checked_audit(inventory, state, request)
            require(closing == opening and database_digest(inventory.db) == before)
    # Publish only after transaction, native handle and authority checks close.
    emit(request, "closed", closing)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        sys.stderr.write("Runtime read session: " + type(error).__name__ + "\n")
        sys.exit(1)
