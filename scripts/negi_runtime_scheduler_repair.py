"""Trusted host scheduler-prefix restoration from the original signed index.

One native scope retains the leaf, parent, DB and scheduler handles across the
installed TypeScript scheduler's semantic replay. No model/tool/check dispatch,
new runtime event, baseline adoption, truncation or lock-owner removal.
"""
import ctypes
from ctypes import wintypes
from contextlib import ExitStack
import json
import os
from pathlib import Path
import re
import sys
from negi_master_conversation_inventory import absent, encoded, native_stamp, require, sha, unique
from negi_master_inventory_owner_recovery import scheduler_guard
from negi_master_storage_guard import storage_guard
from negi_runtime_inventory import MAX_LOG, RuntimeInventory
import negi_recover_writer as native

SCHEMA = "negi-runtime-scheduler-repair/1"


def append_bytes(kernel, handle, expected, offset):
    require(kernel.SetFilePointerEx(handle, offset, None, 0), "scheduler append position unavailable")
    while offset < len(expected):
        raw = expected[offset:offset + 65536]
        buffer = ctypes.create_string_buffer(raw);count = wintypes.DWORD()
        if not kernel.WriteFile(handle, buffer, len(raw), ctypes.byref(count), None):raise ctypes.WinError(ctypes.get_last_error())
        require(0 < count.value <= len(raw), "scheduler append made no progress")
        offset += count.value
    if not kernel.FlushFileBuffers(handle):raise ctypes.WinError(ctypes.get_last_error())


def restore(request):
    require(os.name == "nt", "indexed scheduler repair requires Windows")
    inventory = RuntimeInventory(request)
    with storage_guard(inventory.root, request["storageTicket"], create=False), inventory.scope(), \
            scheduler_guard(inventory.scheduler), inventory.connection() as conn, ExitStack() as stack:
        kernel = native.windows_kernel()
        # The SQLite read transaction and this deny-write/delete handle remain
        # live until final audit. No close/reopen gap through semantic replay.
        db = kernel.CreateFileW(native.windows_extended(inventory.db), 0x80000000, 1, None, 3, 0x00200000, None)
        require(db != ctypes.c_void_p(-1).value, "original runtime DB pin unavailable")
        stack.callback(kernel.CloseHandle, db)
        database_identity = list(native.win_identity(native.win_info(kernel, db, limit=1500000000)))
        # Original key and registration must remain available and unchanged
        # before bytes are written, not only at authority_guard's final exit.
        from negi_storage_bootstrap import marker_paths
        authority_ids = []
        for path, limit in [(inventory.authority.key_path, 1000), (inventory.registration, 32000)] + \
                [(path, 32000) for path in marker_paths(inventory.root, inventory.scheduler)]:
            if absent(path):
                require(path not in [inventory.authority.key_path, inventory.registration], "original scheduler authority missing")
                authority_ids.append(None);continue
            pinned = kernel.CreateFileW(native.windows_extended(path), 0x80000000, 1, None, 3, 0x00200000, None)
            require(pinned != ctypes.c_void_p(-1).value, "original scheduler authority pin unavailable")
            stack.callback(kernel.CloseHandle, pinned)
            authority_ids.append(list(native.win_identity(native.win_info(kernel, pinned, limit=limit))))
        require(sha(encoded(inventory.authority.authority())) == inventory.binding["authoritySha256"], "original scheduler authority changed before observation")
        state, audit = inventory.audited(conn)
        expected = state[4];present = not absent(inventory.scheduler)
        parent_info = None
        parent = kernel.CreateFileW(native.windows_extended(inventory.scheduler.parent), 0x80, 3, None, 3, 0x02000000 | 0x00200000, None)
        require(parent != ctypes.c_void_p(-1).value, "scheduler parent pin unavailable")
        stack.callback(kernel.CloseHandle, parent);parent_info = native.win_info(kernel, parent, True)
        handle = None;stamp = None
        if present:
            access = 0x80000000 | (0x40000000 if request["action"] == "repairScheduler" else 0)
            handle = kernel.CreateFileW(native.windows_extended(inventory.scheduler), access, 1, None, 3, 0x00200000, None)
            require(handle != ctypes.c_void_p(-1).value, "scheduler writable pin unavailable" if request["action"] == "repairScheduler" else "scheduler observation pin unavailable")
            stack.callback(kernel.CloseHandle, handle)
            stamp = native_stamp(native.win_info(kernel, handle, limit=MAX_LOG))
            observed = native.win_bytes(kernel, handle, len(expected))
            require(stamp == native_stamp(native.win_info(kernel, handle, limit=MAX_LOG)), "scheduler changed during pinned observation")
        else:observed = b""
        require(expected.startswith(observed), "scheduler physical bytes differ from original intent")
        if audit["state"] == "pending":
            require(audit["missing"] == ["scheduler"] and len(observed) < len(expected), "scheduler repair requires only an incomplete scheduler intent")
            last = json.loads(conn.execute("SELECT body FROM events ORDER BY seq DESC LIMIT 1").fetchone()[0], object_pairs_hook=unique)
            require(last["kind"] == "scheduler" and len(observed) >= last["previousBytes"], "scheduler prefix precedes last committed append")
            if not present:
                baseline = state[1]
                count = sum(1 for (body,) in conn.execute("SELECT body FROM events") if json.loads(body)["kind"] == "scheduler")
                require(count == 1 and not baseline["schedulerPresent"] and baseline["schedulerBytes"] == 0 and last["previousBytes"] == 0,
                        "missing scheduler was previously published; preserve original file")
        else:require(audit["missing"] == [] and observed == expected and present == audit["schedulerPresent"], "scheduler clean snapshot differs")
        source = {"schema": SCHEMA, "phase": "source", "context": inventory.context, "head": audit["head"],
                  "schedulerSha256": sha(expected), "schedulerBytes": len(expected), "schedulerPresent": audit["schedulerPresent"],
                  "observedBytes": len(observed), "observedSha256": sha(observed), "observedPresent": present,
                  "parentIdentity": list(native.win_identity(parent_info)),
                  "fileIdentity": list(native.win_identity(native.win_info(kernel, handle, limit=MAX_LOG))) if present else None,
                  "authorityIdentity": {"database": database_identity, "key": authority_ids[0], "registration": authority_ids[1],
                                        "markers": authority_ids[2:], "authoritySha256": inventory.binding["authoritySha256"]}}
        if "expectedPreviewSha256" in request:
            require(sha(encoded(source) + b"\n") == request["expectedPreviewSha256"], "scheduler observation changed; inspect again")
        sys.stdout.buffer.write(encoded(source) + b"\n");sys.stdout.buffer.write(expected);sys.stdout.buffer.flush()
        raw = sys.stdin.buffer.readline(32001)
        require(0 < len(raw) <= 32000 and raw.endswith(b"\n") and sys.stdin.buffer.read(1) == b"", "scheduler semantic acknowledgement unavailable")
        ack = json.loads(raw, object_pairs_hook=unique)
        phase = "inspected" if request["action"] == "inspectScheduler" else "validated"
        require(encoded(ack) + b"\n" == raw and ack == {"schema": SCHEMA, "phase": phase, "head": audit["head"],
                    "schedulerSha256": sha(expected), "schedulerBytes": len(expected)}, "scheduler semantic acknowledgement differs")
        require(sha(encoded(inventory.authority.authority())) == inventory.binding["authoritySha256"], "original scheduler authority changed during semantic replay")
        again, checked = inventory.audited(conn)
        require(checked == audit and again == state and list(native.win_identity(native.win_info(kernel, parent, True))) == source["parentIdentity"],
                "original scheduler source changed during semantic replay")
        if present:
            require(stamp == native_stamp(native.win_info(kernel, handle, limit=MAX_LOG)) and native.win_bytes(kernel, handle, len(expected)) == observed,
                    "scheduler pinned prefix changed during semantic replay")
        if request["action"] == "inspectScheduler":
            require(not present or native.win_bytes(kernel, handle, len(expected)) == observed, "scheduler changed during inspection")
            return checked
        if not present and len(expected) > 0:
            # Only the first original signed append over an absent baseline.
            # CREATE_NEW never replaces a file which appeared during validation.
            handle = kernel.CreateFileW(native.windows_extended(inventory.scheduler), 0x80000000 | 0x40000000, 1, None, 1, 0x00200000, None)
            require(handle != ctypes.c_void_p(-1).value, "scheduler appeared before first append restoration")
            stack.callback(kernel.CloseHandle, handle);native.win_info(kernel, handle, limit=0)
        if len(observed) < len(expected):append_bytes(kernel, handle, expected, len(observed))
        if handle is not None:require(native.win_bytes(kernel, handle, len(expected)) == expected, "restored scheduler bytes differ")
        _, result = inventory.audited(conn)
        require(result["state"] == "clean" and result["head"] == audit["head"] and result["schedulerSha256"] == sha(expected), "restored runtime audit differs")
        return result


def main():
    raw = sys.stdin.buffer.readline(32001)
    require(0 < len(raw) <= 32000 and raw.endswith(b"\n"), "scheduler repair request size")
    request = json.loads(raw, object_pairs_hook=unique)
    base = {"root", "context", "action", "storageTicket"}
    require(type(request) is dict and set(request) in [base, base | {"expectedPreviewSha256"}] and
            request["action"] in ["repairScheduler", "inspectScheduler"] and
            ("expectedPreviewSha256" not in request or request["action"] == "repairScheduler" and
             type(request["expectedPreviewSha256"]) is str and re.fullmatch(r"[0-9a-f]{64}", request["expectedPreviewSha256"])),
            "scheduler repair request fields/action")
    result = restore(request)
    sys.stdout.buffer.write(encoded({"schema": "negi-runtime-result/1", "action": request["action"], **result}) + b"\n")
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    try:main()
    except Exception as error:
        sys.stderr.write(str(error)[:300]);sys.exit(2)
