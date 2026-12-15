"""One-shot, read-only Runtime and Master inventory audit batch.

The Node parent owns the storage ticket and starts this helper once per batch.
This process only validates one bounded request, keeps the supplied guard for
both samples, and emits one canonical result.  It deliberately does not call
either inventory module's command-line entry point: those entry points would
create their own request/guard lifecycle.
"""

import json
import os
from pathlib import Path
import re
import sys

from negi_master_conversation_inventory import Inventory, encoded, unique
from negi_master_storage_guard import storage_guard
from negi_runtime_inventory import RuntimeInventory


SCHEMA = "negi-inventory-read-batch/1"
RESULT_SCHEMA = "negi-inventory-read-batch-result/1"
RUNTIME_SCHEMA = "negi-runtime-result/1"
RUNTIME_ACTION = "audit"
MAX_INPUT = 100_000
MAX_STANDALONE = 8_000_000
MAX_JOINT = 16_001_024
MASTER_ID = re.compile(r"[a-zA-Z0-9_-]{1,100}")
REQUEST_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")


def require(condition, reason):
    if not condition:
        raise ValueError("Inventory read batch: " + reason)


def _canonical_absolute(value, reason):
    require(type(value) is str and os.path.isabs(value), reason)
    require(str(Path(os.path.abspath(value))) == value, reason + " canonical")
    return value


def _reject_constant(value):
    # json.loads accepts NaN and Infinity by default.  They cannot be part of
    # the strict request contract even though encoded() rejects them later.
    raise ValueError("non-finite JSON number")


def _parse(raw):
    require(type(raw) is bytes and 0 < len(raw) <= MAX_INPUT, "input size")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as error:
        raise ValueError("input UTF-8") from error
    try:
        value = json.loads(text, object_pairs_hook=unique, parse_constant=_reject_constant)
    except (TypeError, ValueError, json.JSONDecodeError) as error:
        # Keep parsing errors independent of request bytes.  The __main__
        # boundary also emits only the exception class to avoid leaking input.
        raise ValueError("input JSON") from error
    require(type(value) is dict, "input object")
    return value


def _validate(request):
    require(type(request) is dict, "input object")
    allowed = {"schema", "root", "context", "masterId", "order", "stage"}
    optional = {"storageTicket"}
    require(set(request) <= allowed | optional, "unknown field")
    require(set(request) in (allowed, allowed | optional), "input fields")
    require(request["schema"] == SCHEMA, "schema")
    root = _canonical_absolute(request["root"], "root")
    context = request["context"]
    require(type(context) is dict and set(context) == {"turnRoot", "schedulerPath"}, "context fields")
    context = {
        "turnRoot": _canonical_absolute(context["turnRoot"], "turnRoot"),
        "schedulerPath": _canonical_absolute(context["schedulerPath"], "schedulerPath"),
    }
    master_id = request["masterId"]
    require(type(master_id) is str and MASTER_ID.fullmatch(master_id) is not None, "masterId")
    order = request["order"]
    require(order in ("runtime-stage", "stage-runtime"), "order")
    stage = request["stage"]
    require(type(stage) is dict and stage.get("action") in ("audit", "latestStage"), "stage selector")
    if stage["action"] == "audit":
        require(set(stage) == {"action"}, "stage selector fields")
    else:
        require(set(stage) == {"action", "requestId"} and type(stage["requestId"]) is str and
                REQUEST_ID.fullmatch(stage["requestId"]) is not None, "stage requestId")
    # Return a fresh request so neither inventory can mutate the caller's
    # parsed object and the output can copy the exact selector values.
    result = {
        "schema": SCHEMA,
        "root": root,
        "context": context,
        "masterId": master_id,
        "order": order,
        "stage": dict(stage),
    }
    if "storageTicket" in request:
        result["storageTicket"] = request["storageTicket"]
    return result


def _standalone(value):
    raw = encoded(value) + b"\n"
    require(len(raw) <= MAX_STANDALONE, "standalone result capacity")
    return raw


def _runtime_audit(inventory, request):
    runtime_request = {"action": RUNTIME_ACTION, "root": request["root"], "context": request["context"]}
    with inventory.scope():
        value = inventory.audit(runtime_request)
    require(type(value) is dict, "runtime result object")
    # RuntimeInventory.audit returns the payload fields; keep the established
    # helper result envelope in this batch even when a test double returns
    # envelope fields of its own.
    result = {"schema": RUNTIME_SCHEMA, "action": RUNTIME_ACTION}
    result.update(value)
    result["schema"] = RUNTIME_SCHEMA
    result["action"] = RUNTIME_ACTION
    _standalone(result)
    return result


def _stage_audit(inventory, request):
    selector = request["stage"]
    if selector["action"] == "audit":
        value = inventory.audit()
    else:
        value = inventory.latest_stage({
            "action": "latestStage",
            "root": request["root"],
            "masterId": request["masterId"],
            "requestId": selector["requestId"],
        })
    require(type(value) is dict, "stage result object")
    _standalone(value)
    return value


def run(request):
    """Validate and execute one batch request, returning its result object."""
    request = _validate(request)
    # Construction is intentionally after complete request validation.  The
    # original guard remains the authority for root existence, identity and
    # ticket validity; there is no alternate-root fallback here.
    runtime_request = {"action": RUNTIME_ACTION, "root": request["root"], "context": request["context"]}
    runtime = RuntimeInventory(runtime_request)
    master = Inventory(request["root"], request["masterId"], request["context"])
    ticket = request.get("storageTicket")
    runtime_result = None
    stage_result = None
    with storage_guard(runtime.root, ticket, create=False):
        if request["order"] == "runtime-stage":
            runtime_result = _runtime_audit(runtime, request)
            stage_result = _stage_audit(master, request)
        else:
            stage_result = _stage_audit(master, request)
            runtime_result = _runtime_audit(runtime, request)
    result = {
        "schema": RESULT_SCHEMA,
        "root": request["root"],
        "context": request["context"],
        "masterId": request["masterId"],
        "order": request["order"],
        "stageRequest": dict(request["stage"]),
        "runtime": runtime_result,
        "stage": stage_result,
    }
    raw = encoded(result) + b"\n"
    require(len(raw) <= MAX_JOINT, "joint result capacity")
    return result


def main():
    raw = sys.stdin.buffer.read(MAX_INPUT + 1)
    result = run(_parse(raw))
    output = encoded(result) + b"\n"
    # run() already checks this; retain the final write-side assertion so a
    # future caller cannot bypass the joint limit by changing serialization.
    require(len(output) <= MAX_JOINT, "joint result capacity")
    sys.stdout.buffer.write(output)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Never echo request values, paths, tickets or provider diagnostics.
        diagnostic = ("Inventory read batch: " + type(error).__name__ + "\n").encode("ascii", "replace")
        sys.stderr.buffer.write(diagnostic[:300])
        sys.stderr.buffer.flush()
        sys.exit(1)
