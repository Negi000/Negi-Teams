"""Authenticated relocated conversation history. No writer/provider/repair.

Origin strings and signatures are immutable. Only file placement is translated.
SQLite is read-only/immutable under the archive's native deny-write file pins;
any journal/WAL/SHM is held rather than repaired or silently ignored.
"""
from contextlib import ExitStack, contextmanager
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import sqlite3
import sys
import negi_backup_archive as backup
import negi_master_conversation_inventory as stage
import negi_runtime_inventory as runtime


def require(value, message):
    if not value:raise ValueError("Archive history: " + message)


def canonical(raw, limit=2000000):return stage.canonical(raw, limit)
def mac(key, domain, raw):return stage.signature(key, domain, raw)


class Placement:
    def __init__(self, root, digest, stack):
        self.root = backup.canonical(root)
        self.digest = digest
        backup.inspect({"action": "verify-restored", "archive": root, "sha256": digest})
        self.tree = backup.Tree(backup.kernel(), self.root, "container", stack)
        self.manifest = json.loads((self.root / backup.MANIFEST).read_bytes(), object_pairs_hook=backup.unique)
        self.units = self.manifest["units"]
        self.origins = {u["id"]: Path(u["root"]) for u in self.units}
        self.entries = {(r["unit"], r["path"]): r for r in self.manifest["entries"]}
        self.children = {}
        for unit, path in self.entries:
            if path:
                parent = Path(path).parent.as_posix()
                self.children.setdefault((unit, "" if parent == "." else parent), []).append(Path(path).name)
        for children in self.children.values():children.sort()

    def references(self, logical):
        require(type(logical) is str and os.path.isabs(logical) and str(Path(logical)) == logical and
                not any(part in (".", "..") for part in Path(logical).parts), "logical path spelling")
        matches = []
        for unit, origin in self.origins.items():
            try:relative = Path(logical).relative_to(origin)
            except ValueError:continue
            key = (unit, "" if str(relative) == "." else relative.as_posix())
            if key in self.entries:matches.append((key, self.entries[key]))
        return matches

    def resolve(self, logical, kind=None):
        matches = self.references(logical)
        require(len(matches) == 1, "missing or ambiguous archived reference: " + logical)
        key, entry = matches[0]
        require(kind is None or entry["kind"] == kind, "archived reference kind")
        return self.root / "units" / key[0] / key[1], entry

    def exists(self, logical):
        matches = self.references(str(logical));require(len(matches) <= 1, "ambiguous archived reference")
        return bool(matches)

    def read(self, logical, limit=2000000):
        path, entry = self.resolve(str(logical), "file")
        require(entry["size"] <= limit, "archived read capacity")
        raw = path.read_bytes()
        require(len(raw) == entry["size"] and backup.sha(raw) == entry["sha256"], "archived bytes differ")
        return raw

    def names(self, logical):
        _, entry = self.resolve(str(logical), "directory")
        return self.children.get((entry["unit"], entry["path"]), [])

    def match_identity(self, logical, identity):
        _, entry = self.resolve(str(logical))
        native = entry["identity"]
        # Python's Windows st_dev is the full volume serial; the native archive
        # stores BY_HANDLE_FILE_INFORMATION's low DWORD and the exact file ID.
        require(type(identity) is list and len(identity) == 2 and all(type(v) is str and v.isdigit() for v in identity) and
                int(identity[0]) & 0xffffffff == native[0] and int(identity[1]) == native[1] << 32 | native[2], "origin native identity differs")

    @contextmanager
    def database(self, logical):
        path, entry = self.resolve(str(logical), "file")
        require(entry["size"] <= 1500000000, "database capacity")
        require(not any(self.exists(str(logical) + suffix) for suffix in ("-journal", "-wal", "-shm")),
                "database sidecar preserved; explicit recovery is required")
        conn = sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True, isolation_level=None)
        try:
            conn.execute("PRAGMA trusted_schema=OFF");conn.execute("PRAGMA query_only=ON")
            yield conn
        finally:conn.close()

    def closing(self):
        self.tree.closing()
        backup.inspect({"action": "verify-restored", "archive": str(self.root), "sha256": self.digest})


class ArchivedRuntime(runtime.RuntimeInventory):
    def __init__(self, placement, root, key, meta_raw, context):
        super().__init__({"root": str(root), "context": context})
        self.placement = placement;self.authority.key = key;self.meta_raw = meta_raw;self.cached_audit = None

    @contextmanager
    def connection(self):
        with self.placement.database(self.db) as conn:yield conn

    def validated(self, conn):
        require(conn.execute("PRAGMA application_id").fetchone()[0] == runtime.APPLICATION and
                conn.execute("PRAGMA user_version").fetchone()[0] == 1, "runtime version")
        with sqlite3.connect(":memory:") as reference:
            for sql in runtime.SCHEMA:reference.execute(sql)
            sql = "SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name"
            require(conn.execute(sql).fetchall() == reference.execute(sql).fetchall(), "runtime schema")
        require(conn.execute("PRAGMA quick_check").fetchall() == [("ok",)], "runtime integrity")
        rows = conn.execute("SELECT id,body,signature,seq,last_sha,head_signature FROM meta").fetchall()
        require(len(rows) == 1 and rows[0][0] == 1, "runtime metadata")
        _, raw, sig, seq, last, head_sig = rows[0]
        require(type(raw) is bytes and len(raw) <= runtime.MAX_REGISTRATION and stage.valid_sha(sig) and stage.valid_sha(last) and
                stage.valid_sha(head_sig) and type(seq) is int and 1 <= seq <= runtime.MAX_EVENTS and
                hmac.compare_digest(sig, mac(self.authority.key, "negi-runtime-registration/1", raw)) and
                hmac.compare_digest(head_sig, self.signed_head(raw, seq, last)), "runtime metadata/head HMAC")
        meta = json.loads(raw, object_pairs_hook=stage.unique)
        require(stage.encoded(meta) == raw and set(meta) == {"schema", "binding", "decisionId", "proofSha256", "schedulerSha256", "schedulerBytes", "schedulerPresent", "artifactCount"} and
                meta["schema"] == "negi-runtime-registration/1" and stage.valid_uuid(meta["decisionId"]) and
                stage.valid_sha(meta["proofSha256"]) and stage.valid_sha(meta["schedulerSha256"]) and
                type(meta["schedulerPresent"]) is bool and type(meta["schedulerBytes"]) is int and 0 <= meta["schedulerBytes"] <= runtime.MAX_LOG and
                type(meta["artifactCount"]) is int and 0 <= meta["artifactCount"] <= 50000, "runtime registration")
        binding = meta["binding"]
        require(type(binding) is dict and set(binding) == {"authoritySha256", "context"} and binding["authoritySha256"] == stage.sha(self.meta_raw), "runtime authority binding")
        context = binding["context"]
        require(type(context) is dict and set(context) == {"turnRoot", "schedulerPath", "turnIdentity", "schedulerParentIdentity"} and
                {k: context[k] for k in self.context} == self.context, "runtime logical context")
        self.placement.match_identity(self.turns, context["turnIdentity"])
        self.placement.match_identity(self.scheduler.parent, context["schedulerParentIdentity"])
        require(canonical(self.placement.read(self.registration, runtime.MAX_REGISTRATION + 256), runtime.MAX_REGISTRATION + 256) ==
                {"payload": meta, "signature": sig}, "runtime registration marker")
        self.binding = binding
        return raw, meta, seq, last

    def audited(self, conn):
        if self.cached_audit is not None:return self.cached_audit
        state = self.indexed(conn);_, meta, seq, last, scheduler, artifacts = state
        found = {};missing = [];indexed_work = {path.split("/")[0] for path in artifacts}
        for work in self.placement.names(self.turns):
            require(runtime.WORK.fullmatch(work), "turn directory identity")
            require(work in indexed_work, "unindexed turn directory")
            for name in self.placement.names(self.turns / work):
                path = work + "/" + name
                require(path in artifacts, "unindexed turn file")
                data = self.placement.read(self.turns / work / name, runtime.FILES[name])
                require(data == artifacts[path], "indexed turn bytes differ")
                found[path] = data
        missing.extend(sorted(set(artifacts) - set(found)))
        present = self.placement.exists(str(self.scheduler))
        physical = self.placement.read(self.scheduler, runtime.MAX_LOG) if present else b""
        expected_present = meta["schedulerPresent"] or bool(scheduler)
        require(not present or expected_present, "unindexed scheduler")
        if not present and expected_present:missing.append("scheduler")
        elif physical != scheduler:
            require(scheduler.startswith(physical), "scheduler differs from indexed intent")
            missing.append("scheduler")
        self.cached_audit = state, {"head": {"seq": seq, "sha256": last}, "state": "pending" if missing else "clean", "missing": missing,
                                    "schedulerSha256": stage.sha(scheduler), "schedulerBytes": len(scheduler)}
        return self.cached_audit


class ArchivedStage(stage.Inventory):
    def __init__(self, placement, root, master_id, key, archived_runtime):
        super().__init__(str(root), master_id, archived_runtime.context)
        self.placement = placement;self.key = key;self.runtime = archived_runtime

    def checkpoint(self, conn, meta):
        if hasattr(self.placement, "stage_checkpoints"):
            self.adoption = self.placement.stage_adoption
            return self.placement.stage_checkpoints[self.master_id]
        version = self.placement.stage_version
        self.adoption = self.validated_adoption(conn, meta) if version == 2 else None
        rows = conn.execute("SELECT master_id,body,seq,last_sha,signature FROM masters ORDER BY master_id").fetchall()
        require(0 < len(rows) <= stage.MAX_MASTERS and [r[0] for r in rows] == self.placement.names(self.masters), "master registry")
        groups = {name: (count, first, last) for name, count, first, last in
                  conn.execute("SELECT master_id,COUNT(*),MIN(seq),MAX(seq) FROM events GROUP BY master_id")}
        require(set(groups) <= {r[0] for r in rows} and sum(v[0] for v in groups.values()) <= stage.MAX_TOTAL_EVENTS, "global stage capacity")
        receipt_counts = self.receipt_counts(conn)
        require(sum(receipt_counts.values()) <= stage.MAX_TOTAL_RECEIPTS and
                sum(v[0] for v in groups.values()) - sum(receipt_counts.values()) <= stage.MAX_TOTAL_STAGE_EVENTS, "global receipt/stage capacity")
        checkpoints = {}
        selected = None
        for name, body, seq, last, sig in rows:
            require(stage.MASTER.fullmatch(name) and type(body) is bytes and type(seq) is int and 0 <= seq <= stage.MAX_EVENTS and
                    stage.valid_sha(last) and stage.valid_sha(sig) and hmac.compare_digest(sig, self.signed_head(body, seq, last)), "master checkpoint HMAC")
            value = json.loads(body, object_pairs_hook=stage.unique)
            require(stage.encoded(value) == body and set(value) == {"masterId", "path", "identity"} and
                    value["masterId"] == name and value["path"] == str(self.masters / name), "master origin path")
            self.placement.match_identity(self.masters / name, value["identity"])
            require(groups.get(name) == ((seq, 1, seq) if seq else None), "stage checkpoint rows")
            checkpoints[name] = (body, seq, last)
            if name == self.master_id:selected = (body, seq, last)
        require(selected is not None, "selected master missing")
        if self.adoption:
            registered = {name: stage.sha(body) for name, body, *_ in rows}
            require(all(registered.get(r["masterId"]) == r["masterSha256"] for r in self.adoption[1]["masters"]), "adopted master identity")
        self.placement.stage_checkpoints = checkpoints;self.placement.stage_adoption = self.adoption
        return selected

    def retained_owner(self, conn, checkpoint):
        if not self.placement.exists(str(self.master / "owner.lock")):return "none"
        raw = self.placement.read(self.master / "owner.lock", 2000);value = canonical(raw, 2000)
        if value.get("schema") not in ("negi-master-conversation-owner/3", "negi-master-conversation-owner/4", "negi-master-conversation-owner/5"):
            return "unverified"
        from negi_recover_writer import validate
        operation = value.get("operation", {})
        validate(raw, "master", operation.get("domain"), operation.get("requestId"), operation.get("hash"))
        require(value["masterId"] == self.master_id and hmac.compare_digest(value["signature"],
                hmac.new(self.key, stage.encoded({k: v for k, v in value.items() if k != "signature"}), hashlib.sha256).hexdigest()), "retained owner HMAC")
        if "indexed" in value:self.assert_owner_baseline(conn, checkpoint, value)
        return "authenticated"

    def assert_owner_baseline(self, conn, checkpoint, owner, context=None, through=None):
        head = owner["indexed"]["head"];upper = checkpoint[1] if through is None else through
        require(head["seq"] <= upper <= checkpoint[1], "owner stage baseline ahead")
        row = conn.execute("SELECT entry_sha FROM events WHERE master_id=? AND seq=?", (self.master_id, head["seq"])).fetchone()
        require(head["sha256"] == (row[0] if row else "0" * 64) and (head["seq"] == 0 or row is not None) and
                owner["indexed"]["contextSha256"] == stage.sha(stage.encoded(self.runtime.context)), "owner baseline/context")
        if owner["schema"] == "negi-master-conversation-owner/5":self.runtime.assert_owner_baseline(owner, active=False)
        owner_sha = stage.sha(stage.encoded(owner) + b"\n")
        for (raw,) in conn.execute("SELECT body FROM events WHERE master_id=? AND seq>? AND seq<=? ORDER BY seq", (self.master_id, head["seq"], upper)):
            event = json.loads(raw, object_pairs_hook=stage.unique)
            require(event.get("ownerSha256") == owner_sha and event["requestId"] == owner["operation"]["requestId"] and
                    (event["schema"] == "negi-master-inventory-event/1" and owner["kind"] == "thread-start" and event["type"] == "stage" or
                     event["schema"] == "negi-master-inventory-event/3" and event["type"] == "receipt" and
                     event["relativePath"] == "recoveries/" + owner["owner"] + ".json" and
                     event["contextSha256"] == owner["indexed"]["contextSha256"]), "owner history attribution")

    def read(self, conn, meta):
        checkpoint = self.checkpoint(conn, meta)
        paths, operations = self.events(conn, checkpoint)
        found = set();missing = [];indexed_dirs = {path.split("/")[0] for path in paths}
        for name in self.placement.names(self.master):
            if name == "owner-recovery-flock-v2.lock":
                require(self.placement.read(self.master / name, 1) == b"", "native guard differs")
                continue
            if name in ("owner.lock", "owner-recovery.lock"):continue
            require(name == "recoveries" or stage.valid_uuid(name), "unexpected master artifact")
            require(name == "recoveries" or name in indexed_dirs, "unindexed operation directory")
            leaves = self.placement.names(self.master / name)
            for leaf in leaves:
                path = name + "/" + leaf
                if name == "recoveries" and leaf.startswith(".pending-"):
                    match = stage.re.fullmatch(r"\.pending-(" + stage.UUID.pattern + r")-(" + stage.UUID.pattern + r")\.json", leaf)
                    require(match is not None, "unknown pending receipt")
                    final = "recoveries/" + match[1] + ".json"
                    indexed = self.receipt_artifacts.get(final)
                    require(indexed and not indexed[2] and indexed[1]["decisionId"] == match[2] and match[1] + ".json" not in leaves,
                            "pending receipt lacks its exact signed intent")
                    raw = self.placement.read(self.master / name / leaf, 8000)
                    require(indexed[0].startswith(raw), "pending receipt differs from fixed signed bytes")
                    continue
                require(path in paths, "unindexed stage/receipt artifact")
                raw = self.placement.read(self.master / name / leaf, 24000)
                require(stage.sha(raw) == paths[path]["sha256"] and len(raw) == paths[path]["size"], "stage/receipt bytes differ")
                found.add(path)
        missing.extend(sorted(set(paths) - found))
        owner_held = any(self.placement.exists(str(self.master / name)) for name in ("owner.lock", "owner-recovery.lock"))
        owner_status = self.retained_owner(conn, checkpoint)
        if owner_status == "none" and owner_held:owner_status = "unverified"
        latest = [value[0] for _, value in sorted(operations.items())]
        pending = bool(missing) or owner_held or any(row["stage"] not in ("completed", "cancelled") for row in latest)
        completed = [r for r in latest if r["stage"] == "completed"]
        starts = [r for r in completed if r["request"]["mode"] == "start"]
        current = None
        if completed:
            require(len(starts) == 1, "conversation initial identity")
            successors = {}
            for record in completed:
                previous = record["request"]["oldThreadId"]
                require(previous not in successors, "conversation branched")
                successors[previous] = record
            current = starts[0];visited = {current["request"]["requestId"]};threads = {current["identity"]["threadId"]}
            while True:
                following = successors.get(current["identity"]["threadId"])
                if following is None:break
                current = following
                require(current["request"]["requestId"] not in visited and current["identity"]["threadId"] not in threads, "conversation cycle")
                visited.add(current["request"]["requestId"]);threads.add(current["identity"]["threadId"])
            require(len(visited) == len(completed), "conversation disconnected")
        missing_requests = {path.split("/")[0] for path in missing}
        operation_rows = [{"record": row, "materialized": row["request"]["requestId"] not in missing_requests,
                           "state": "pending" if row["request"]["requestId"] in missing_requests or
                           row["stage"] not in ("completed", "cancelled") else "recorded"} for row in latest]
        return {"masterId": self.master_id, "state": "pending" if pending else "clean", "head": {"seq": checkpoint[1], "sha256": checkpoint[2]},
                "ownerRetained": owner_held, "ownerStatus": owner_status, "missing": missing, "current": None if pending else current, "operations": operation_rows}


def bootstrap_origin(placement, root, context, key, key_raw, meta):
    intent = str(root) + ".bootstrap-v1.json";fence = context["schedulerPath"] + ".negi-storage-bootstrap.json"
    require(not placement.exists(intent + ".pending") and not placement.exists(fence + ".pending"), "bootstrap publication pending")
    if "bootstrapSha256" not in meta:
        require(not placement.exists(intent) and not placement.exists(fence), "unbound bootstrap receipt")
        return None
    raw = placement.read(intent, 32000);envelope = canonical(raw, 32000)
    require(stage.sha(raw) == meta["bootstrapSha256"] and set(envelope) == {"payload", "signature"} and
            stage.valid_sha(envelope["signature"]) and hmac.compare_digest(envelope["signature"],
            mac(key, "negi-storage-bootstrap/1", stage.encoded(envelope["payload"]))), "bootstrap origin receipt")
    value = envelope["payload"]
    fields = {"schema", "registration", "decisionId", "proofSha256", "parent", "schedulerParent", "scheduler", "seed", "authority", "turns", "masters", "master", "keyIdentity", "keySha256"}
    require(type(value) is dict and set(value) == fields and value["schema"] == "negi-storage-bootstrap/1" and
            stage.valid_uuid(value["decisionId"]) and stage.valid_sha(value["proofSha256"]), "bootstrap payload")
    registration = value["registration"]
    require(type(registration) is dict and set(registration) == {"root", "turnRoot", "schedulerPath", "masterId"} and
            registration["root"] == str(root) and {k: registration[k] for k in context} == context and
            stage.MASTER.fullmatch(registration["masterId"]), "bootstrap original registration")
    for path, field in ((root.parent, "parent"), (Path(context["schedulerPath"]).parent, "schedulerParent"), (root, "authority"),
                        (Path(context["turnRoot"]), "turns"), (root / "masters", "masters"),
                        (root / "masters" / registration["masterId"], "master"), (root / "signing-key.json", "keyIdentity")):
        placement.match_identity(path, value[field])
    require(value["keySha256"] == stage.sha(key_raw), "bootstrap original key")
    prefix = ".negi-storage-seed-" + value["decisionId"] + "-";seed = value["seed"]
    require(type(seed) is str and seed.startswith(prefix) and stage.valid_uuid(seed[len(prefix):]) and
            not placement.exists(str(root.parent / (seed + ".authority"))) and not placement.exists(str(root.parent / (seed + ".turns"))), "bootstrap source publication incomplete")
    scheduler = value["scheduler"]
    require(type(scheduler) is dict and set(scheduler) == {"stamp", "sha256"} and stage.valid_sha(scheduler["sha256"]) and
            (scheduler["stamp"] is None or type(scheduler["stamp"]) is list and len(scheduler["stamp"]) == 6 and
             all(type(v) is str and v.isdigit() for v in scheduler["stamp"])), "bootstrap scheduler origin")
    require(placement.read(fence, 32000) == raw, "bootstrap scheduler fence differs")
    if scheduler["stamp"] is None:require(scheduler["sha256"] == stage.sha(b""), "bootstrap absent scheduler hash")
    return scheduler


def conversation_state(placement, stack):
    """Same signed indexed conversation/runtime proof, under existing archive pins."""
    setup = placement.origins["setup"];root = setup / "task-state" / "master-conversations"
    context = {"turnRoot": str(setup / "task-state" / "master-turns"), "schedulerPath": str(setup / "scheduler.jsonl")}
    key_raw = placement.read(root / "signing-key.json", 1000);key_row = canonical(key_raw, 1000)
    require(set(key_row) == {"schemaVersion", "key"} and key_row["schemaVersion"] == "negi-master-conversation-key/1" and
            stage.valid_sha(key_row["key"]), "conversation key")
    key = bytes.fromhex(key_row["key"])
    stage_conn = stack.enter_context(placement.database(str(root) + ".inventory.sqlite3"))
    placement.stage_version = stage.validate_schema(stage_conn)
    rows = stage_conn.execute("SELECT id,body,signature FROM meta").fetchall()
    require(len(rows) == 1 and rows[0][0] == 1 and type(rows[0][1]) is bytes and
            hmac.compare_digest(rows[0][2], mac(key, "negi-master-inventory-meta/1", rows[0][1])), "stage metadata HMAC")
    meta_raw = rows[0][1];meta = canonical(meta_raw + b"\n", 32000)
    require(set(meta) in ({"schema", "root", "rootIdentity", "mastersIdentity", "keyIdentity", "keySha256"},
                         {"schema", "root", "rootIdentity", "mastersIdentity", "keyIdentity", "keySha256", "bootstrapSha256"}) and
            meta["schema"] == "negi-master-inventory/1" and meta["root"] == str(root) and meta["keySha256"] == stage.sha(key_raw), "stage origin registration")
    for path, identity_field in ((root, "rootIdentity"), (root / "masters", "mastersIdentity"), (root / "signing-key.json", "keyIdentity")):
        placement.match_identity(path, meta[identity_field])
    origin_scheduler = bootstrap_origin(placement, root, context, key, key_raw, meta)
    archived_runtime = ArchivedRuntime(placement, root, key, meta_raw, context)
    runtime_conn = stack.enter_context(archived_runtime.connection())
    runtime_state, runtime_result = archived_runtime.audited(runtime_conn)
    if origin_scheduler is not None and origin_scheduler["stamp"] is not None:
        stamp = origin_scheduler["stamp"];size = int(stamp[2])
        if placement.exists(context["schedulerPath"]):
            placement.match_identity(context["schedulerPath"], stamp[:2])
        require(stamp[5] == "1" and size <= len(runtime_state[4]) and
                stage.sha(runtime_state[4][:size]) == origin_scheduler["sha256"], "bootstrap original scheduler prefix")
    conversations = [ArchivedStage(placement, root, master, key, archived_runtime).read(stage_conn, meta)
                     for master in placement.names(root / "masters")]
    require([r[0] for r in stage_conn.execute("SELECT master_id FROM masters ORDER BY master_id")] == placement.names(root / "masters"), "master registry differs")
    require(conversations or not stage_conn.execute("SELECT 1 FROM events LIMIT 1").fetchone(), "events without registered master")
    return context, conversations, runtime_state, runtime_result


def selected_conversation(placement, master_id, request_id):
    require(type(master_id) is str and stage.MASTER.fullmatch(master_id) and stage.valid_uuid(request_id), "selected conversation identity")
    root = placement.origins["setup"] / "task-state" / "master-conversations"
    # A legacy archive has no independent indexes. Preserve its history without
    # claiming the indexed status proof; partial index loss is an error.
    if not placement.exists(str(root) + ".inventory.sqlite3"):
        scheduler = str(placement.origins["setup"] / "scheduler.jsonl")
        require(not any(placement.exists(scheduler + suffix) for suffix in (".negi-runtime.sqlite3", ".negi-runtime-registration.json")), "stage index missing for runtime authority")
        return {"status": "held_legacy_storage", "conversation": None, "head": None}
    with ExitStack() as stack:
        _, conversations, _, runtime_result = conversation_state(placement, stack)
        chosen = next((row for row in conversations if row["masterId"] == master_id), None)
        if chosen is None:return {"status": "missing", "conversation": None, "head": None}
        operation = next((row for row in chosen["operations"] if row["record"]["request"]["requestId"] == request_id), None)
        if operation is None:return {"status": "missing", "conversation": None, "head": chosen["head"]}
        record = operation["record"]
        # Active owners and later transactions do not erase an old proposal.
        # Missing indexed materialization or runtime publication does hold it.
        pending = any(row["missing"] or row["ownerStatus"] == "unverified" for row in conversations) or runtime_result["state"] == "pending" or not operation["materialized"]
        conversation = {k: record[k] for k in ("request", "stage", "identity", "reason")}
        return {"status": "held_pending_storage" if pending else "authenticated_indexed", "conversation": conversation, "head": chosen["head"]}


def history(request):
    require(set(request) == {"archive", "sha256", "offset", "limit", "missingOffset"} and stage.valid_sha(request["sha256"]) and
            type(request["offset"]) is int and 0 <= request["offset"] <= 50000 and
            type(request["missingOffset"]) is int and 0 <= request["missingOffset"] <= 100000 and
            type(request["limit"]) is int and 1 <= request["limit"] <= 3, "history request")
    with ExitStack() as stack:
        placement = Placement(request["archive"], request["sha256"], stack)
        context, conversations, runtime_state, runtime_result = conversation_state(placement, stack)
        threads = {(c["masterId"], op["record"]["identity"]["threadId"]): op["record"]["request"]
                   for c in conversations for op in c["operations"] if op["record"]["identity"] is not None}
        turns = [];provider_ids = set();missing_by_work = {}
        for path in runtime_result["missing"]:missing_by_work.setdefault(path.split("/")[0], []).append(path)
        artifacts = runtime_state[5]
        # Signed intent includes a turn even when its entire publication
        # directory is missing; never hide it by enumerating physical folders.
        for work in sorted({path.split("/")[0] for path in artifacts}):
            prefix = work + "/"
            raw = artifacts.get(prefix + "request.json")
            require(raw is not None, "turn request intent missing")
            value = canonical(raw, runtime.FILES["request.json"])
            origin = threads.get((value.get("masterId"), value.get("threadId")))
            require(origin is not None and set(value) == {"schemaVersion", "workId", "masterId", "cwd", "model", "effort", "threadId", "text", "inputSha256", "at"} and
                    value["schemaVersion"] == "negi-master-turn/1" and value["workId"] == work and type(value["text"]) is str and
                    0 < stage.text_length(value["text"]) <= 200000 and value["inputSha256"] == stage.sha(value["text"].encode("utf-8")) and
                    all(value[k] == origin[k] for k in ("cwd", "model", "effort")), "turn origin/settings/input")
            stage.date(value["at"])
            dispatch = canonical(artifacts[prefix + "dispatch.json"], 8000) if prefix + "dispatch.json" in artifacts else None
            unsent = canonical(artifacts[prefix + "not-sent.json"], 8000) if prefix + "not-sent.json" in artifacts else None
            provider = canonical(artifacts[prefix + "provider.json"], 8000) if prefix + "provider.json" in artifacts else None
            outcome = canonical(artifacts[prefix + "outcome.json"], 2000000) if prefix + "outcome.json" in artifacts else None
            if provider:
                require(dispatch is not None and set(provider) == {"workId", "threadId", "turnId"} and provider["workId"] == work and
                        provider["threadId"] == value["threadId"] and stage.label(provider["turnId"]), "turn provider binding")
                provider_id = value["masterId"], provider["threadId"], provider["turnId"]
                require(provider_id not in provider_ids, "ambiguous provider turn")
                provider_ids.add(provider_id)
            if dispatch:
                require(set(dispatch) == {"workId", "threadId", "at"} and dispatch["workId"] == work and dispatch["threadId"] == value["threadId"], "turn dispatch binding")
                stage.date(dispatch["at"])
            if unsent:
                require(set(unsent) == {"workId", "reason", "at"} and unsent["workId"] == work and
                        unsent["reason"] == "Master stopped before turn/start" and dispatch is provider is outcome is None, "turn unsent binding")
                stage.date(unsent["at"])
            if outcome:
                require(set(outcome) == {"workId", "threadId", "turnId", "status", "finalText", "contextInputTokens", "contextWindow", "lastUsage", "humanAcceptance", "verification"} and
                        provider is not None and outcome.get("workId") == work and outcome.get("threadId") == value["threadId"] and
                        outcome.get("turnId") == provider["turnId"] and outcome.get("status") in ("completed", "failed", "interrupted") and
                        outcome.get("humanAcceptance") is None and outcome.get("verification") == "provider terminal response only; not Task quality or human acceptance" and
                        (outcome.get("finalText") is None or type(outcome["finalText"]) is str) and
                        (outcome["status"] != "completed" or type(outcome.get("finalText")) is str), "turn outcome binding")
            missing = missing_by_work.get(work, [])
            turns.append({"workId": work, "artifactRoot": str(Path(context["turnRoot"]) / work), "request": value, "dispatch": dispatch,
                          "notSent": unsent, "provider": provider, "outcome": outcome, "missing": missing,
                          "notSentSha256": stage.sha(artifacts[prefix + "not-sent.json"]) if unsent else None,
                          "state": "pending" if missing or outcome is None else "recorded", "requestSha256": stage.sha(raw),
                          "outcomeSha256": stage.sha(artifacts[prefix + "outcome.json"]) if outcome is not None else None})
        offset, limit, missing_offset = request["offset"], request["limit"], request["missingOffset"]
        # Independent collections use the same offset; a single Master with
        # many transactions remains readable on later pages.
        operations = [{"masterId": c["masterId"], **op} for c in conversations for op in c["operations"]]
        items = []
        for item in conversations[offset:offset + limit]:
            items.append({k: v for k, v in item.items() if k not in ("operations", "missing")} |
                         {"operationCount": len(item["operations"]), "missingCount": len(item["missing"]), "missingOffset": missing_offset,
                          "missing": item["missing"][missing_offset:missing_offset + limit]})
        result = {"schema": "negi-archive-history/1", "mode": "archive_only", "sha256": request["sha256"],
                  "canExecute": False, "canApply": False, "canRollback": False,
                  "runtime": {**runtime_result, "missingCount": len(runtime_result["missing"]), "missingOffset": missing_offset,
                              "schedulerMaterialized": "scheduler" not in runtime_result["missing"],
                              "missing": runtime_result["missing"][missing_offset:missing_offset + limit]},
                  "conversations": {"total": len(conversations), "offset": offset, "items": items},
                  "operations": {"total": len(operations), "offset": offset, "items": operations[offset:offset + limit]},
                  "turns": {"total": len(turns), "offset": offset, "items": turns[offset:offset + limit]},
                  "_schedulerBase64": base64.b64encode(runtime_state[4]).decode("ascii"), "_turnRoot": context["turnRoot"],
                  "_turnBindings": [{"workId": t["workId"], "masterId": t["request"]["masterId"], "cwdSha256": stage.sha(t["request"]["cwd"].encode("utf-8")),
                                     "requestSha256": t["requestSha256"], "outcomeSha256": t["outcomeSha256"], "notSentSha256": t["notSentSha256"],
                                     "outcomeStatus": t["outcome"]["status"] if t["outcome"] else None, "dispatch": t["dispatch"] is not None,
                                     "provider": t["provider"] is not None, "notSent": t["notSent"] is not None,
                                     "materialized": not bool(t["missing"])} for t in turns]}
        placement.closing()
        return result


def main():
    raw = sys.stdin.buffer.read(24001);require(len(raw) <= 24000, "input capacity")
    request = json.loads(raw.decode("utf-8"), object_pairs_hook=stage.unique)
    result = history(request)
    output = stage.encoded(result) + b"\n";require(len(output) <= 120000000, "history response capacity")
    sys.stdout.buffer.write(output)


if __name__ == "__main__":
    try:main()
    except Exception as error:
        print(str(error)[:2000], file=sys.stderr);sys.exit(1)
