"""Same-session signed scheduler snapshot. No live paths, writer or repair.

Reuse the reviewed original runtime/stage readers under Placement's immutable
archive pins. Chunks preserve the full 64 MB scheduler bound without widening
the archive session's per-frame or cumulative read limits.
"""
import base64
from contextlib import ExitStack
from negi_archive_history import conversation_state, require
import negi_runtime_inventory as runtime

MAX_CHUNK = 8000000


def runtime_snapshot(placement):
    cached = getattr(placement, "runtime_scheduler_snapshot", None)
    if cached is not None:
        return cached
    setup = placement.origins["setup"]
    root = setup / "task-state" / "master-conversations"
    context = {"turnRoot": str(setup / "task-state" / "master-turns"),
               "schedulerPath": str(setup / "scheduler.jsonl")}
    indexes = [str(root) + ".inventory.sqlite3",
               context["schedulerPath"] + ".negi-runtime.sqlite3",
               context["schedulerPath"] + ".negi-runtime-registration.json"]
    existing = [placement.exists(path) for path in indexes]
    missing = not all(existing) or not placement.exists(str(root / "signing-key.json")) or not placement.exists(context["turnRoot"])
    if missing:
        status = "held_missing_storage" if any(existing) else "held_legacy_storage"
        value = {"status": status, "context": context, "head": None,
                 "schedulerSha256": None, "schedulerBytes": 0, "missingCount": 0,
                 "stagePending": False, "schedulerMaterialized": False}
        raw = b""
    else:
        with ExitStack() as stack:
            context, conversations, state, audit = conversation_state(placement, stack)
            raw = state[4]
            require(type(raw) is bytes and len(raw) <= runtime.MAX_LOG, "scheduler snapshot capacity")
            stage_pending = any(row["state"] != "clean" for row in conversations)
            value = {"status": "authenticated_indexed" if audit["state"] == "clean" and not stage_pending else "held_pending_storage",
                     "context": context, "head": audit["head"],
                     "schedulerSha256": audit["schedulerSha256"], "schedulerBytes": len(raw),
                     "missingCount": len(audit["missing"]), "stagePending": stage_pending,
                     "schedulerMaterialized": "scheduler" not in audit["missing"]}
    # Only this immutable archive session owns the cache. Its original files
    # remain pinned until the complete closing verification and child close.
    placement.runtime_scheduler_snapshot = value, raw
    return value, raw


def runtime_chunk(placement, offset, limit):
    require(type(offset) is int and 0 <= offset <= runtime.MAX_LOG and
            type(limit) is int and 1 <= limit <= MAX_CHUNK, "scheduler chunk bounds")
    value, raw = runtime_snapshot(placement)
    require(offset <= len(raw), "scheduler chunk offset")
    return {**value, "offset": offset,
            "base64": base64.b64encode(raw[offset:offset + limit]).decode("ascii")}
