"""Pinned read-only archive session. Logical paths are never rewritten.

The parent executes trusted semantic validators while this child retains the
complete archive's native deny-write/delete pins. Only bounded reads and index
queries are supported; closing rechecks the complete archive before releasing
the pins. There is no writer, provider, Git or stored-code execution operation.
"""
import base64
from contextlib import ExitStack
import json
import re
import sys
from negi_archive_history import Placement, selected_conversation
from negi_archive_runtime import runtime_chunk
import negi_backup_archive as backup

SCHEMA = "negi-archive-read-session/1"
MAX_READ = 10000000
MAX_TOTAL = 100000000


def require(value, reason):
    if not value:raise ValueError("Archive read session: " + reason)


def receive():
    raw = sys.stdin.buffer.readline(24001)
    require(raw and len(raw) <= 24000 and raw.endswith(b"\n"), "request frame")
    return json.loads(raw, object_pairs_hook=backup.unique)


def emit(identity, action, value):
    raw = backup.encoded({"schema": SCHEMA, "id": identity, "action": action, "value": value})
    require(len(raw) <= 14000000, "response capacity")
    sys.stdout.buffer.write(raw);sys.stdout.buffer.flush()


def original_file_identity(placement, path, identity, kind="file"):
    require(type(identity) is dict and set(identity) == {"dev", "ino"} and
            all(type(v) is str and re.fullmatch(r"(?:0|[1-9][0-9]{0,19})", v) and
                int(v) <= 18446744073709551615 for v in identity.values()), "original file identity fields")
    require(kind in ("file", "directory"), "original identity kind")
    placement.resolve(path, kind)
    placement.match_identity(path, [identity["dev"], identity["ino"]])
    return {"matches": True}


def main():
    initial = receive()
    require(type(initial) is dict and set(initial) == {"archive", "sha256"} and
            type(initial["sha256"]) is str and backup.SHA.fullmatch(initial["sha256"]), "initial request")
    with ExitStack() as stack:
        placement = Placement(initial["archive"], initial["sha256"], stack)
        emit(0, "ready", {"sha256": initial["sha256"],
            "units": [{"id": row["id"], "logicalRoot": row["root"]} for row in placement.units],
            "canExecute": False, "canApply": False, "canRollback": False})
        sequence = 0;total = 0
        while True:
            request = receive();sequence += 1
            require(type(request) is dict and type(request.get("id")) is int and
                    request["id"] == sequence and sequence <= 10000, "request identity")
            action = request.get("action")
            if action == "close":
                require(set(request) == {"id", "action"}, "close fields")
                placement.closing()
                emit(sequence, action, {"closed": True})
                return
            if action == "conversation":
                require(set(request) == {"id", "action", "masterId", "requestId"}, "conversation fields")
                value = selected_conversation(placement, request["masterId"], request["requestId"])
                total += len(backup.encoded(value))
                require(total <= MAX_TOTAL, "session read capacity")
                emit(sequence, action, value)
                continue
            if action == "runtime":
                require(set(request) == {"id", "action", "offset", "limit"}, "runtime fields")
                value = runtime_chunk(placement, request["offset"], request["limit"])
                total += len(base64.b64decode(value["base64"], validate=True))
                require(total <= MAX_TOTAL, "session read capacity")
                emit(sequence, action, value)
                continue
            require(action in ("read", "names", "stat", "identity", "directory-identity") and
                    set(request) == ({"id", "action", "path", "limit"} if action == "read" else
                                     {"id", "action", "path", "identity"} if action in ("identity", "directory-identity") else
                                     {"id", "action", "path"}) and
                    type(request["path"]) is str and len(request["path"]) <= 2200, "read-only fields")
            path = request["path"]
            if action == "read":
                limit = request["limit"]
                require(type(limit) is int and 1 <= limit <= MAX_READ, "read bound")
                raw = placement.read(path, limit);total += len(raw)
                require(total <= MAX_TOTAL, "session read capacity")
                value = {"base64": base64.b64encode(raw).decode("ascii"), "bytes": len(raw), "sha256": backup.sha(raw)}
            elif action == "names":
                value = placement.names(path)
                require(len(value) <= 20000, "directory capacity")
            elif action == "identity":
                value = original_file_identity(placement, path, request["identity"])
            elif action == "directory-identity":
                value = original_file_identity(placement, path, request["identity"], "directory")
            else:
                if not placement.exists(path):value = None
                else:
                    _, entry = placement.resolve(path)
                    value = {"kind": entry["kind"], "size": entry.get("size"), "sha256": entry.get("sha256")}
            emit(sequence, action, value)


if __name__ == "__main__":
    try:main()
    except Exception as error:
        sys.stderr.write(str(error)[:1000] + "\n")
        sys.exit(1)
