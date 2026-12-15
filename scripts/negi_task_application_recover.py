#!/usr/bin/env python3
"""Private terminal recovery. The server authenticates all signed inputs.

No target edits, original commands, verification, provider calls or inferred
handle closes. Both original processes must be dead; both exact protections
must remain. A lost/partial recovery stays held and is never retried here.
"""
from __future__ import annotations

RECOVERY_SCHEMA = "negi-task-application-native-recovery/1"
RECOVERY_LIMIT = 64_000_000


def _recovery_dead(process):
    if not _exact(process, ("pid", "startToken")) or not _valid_pid(process["pid"]) or not _valid_start_token(process["startToken"]):
        raise HeldError("recovery process identity invalid")
    value = KERNEL32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, False, process["pid"])
    if _invalid_handle(value):
        if _last_error() not in (ERROR_INVALID_PARAMETER, ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_NOT_FOUND):
            raise HeldError("recovery process state unknown")
        return {**process, "state": "absent", "observedStartToken": None}
    handle = Handle(value)
    try:
        token = _process_start_token(handle)
        if token != process["startToken"]:
            return {**process, "state": "reused", "observedStartToken": token}
        if KERNEL32.WaitForSingleObject(handle.value, 0) != WAIT_OBJECT_0:
            raise HeldError("recovery exact process live or unknown")
        return {**process, "state": "terminated", "observedStartToken": token}
    finally:
        handle.close()


def recover(packet, raw_packet, inspection=False, authorization=None, phase_evidence=None):
    wanted = ("schema", "mode", "recovery", "authoritySchema", "compatibility", "kind", "originalPacket", "checkpoint", "nativeReadyRef", "intentRef", "resultRef", "outcome",
              "journalRef", "objectStateRef", "postimageRef", "state", "postimage", "quarantine", "artifacts")
    if not _exact(packet, wanted) or packet["authoritySchema"] != "negi-task-application-recovery-authority/1" or packet["schema"] != RECOVERY_SCHEMA or packet["kind"] not in ("application", "undo") or packet["mode"] not in ("cleanup", "resume-cleanup", "observe-cleanup", "barrier-release"):
        raise HeldError("recovery packet differs")
    original = packet["originalPacket"]
    if not isinstance(original, str) or len(original.encode("utf-8")) > 48_000_000:
        raise HeldError("recovery original packet bound differs")
    original_value = _json_load(original)
    input_keys = ("operationId", "repository", "gitDirectory", "commonDirectory", "stateRoot", "gitPins", "files")
    undo_keys = ("applicationRoot", "beforeState", "appliedState", "parents")
    if not _exact(original_value, ("schema", *input_keys, *(undo_keys if packet["kind"] == "undo" else ()))):
        raise HeldError("recovery original packet fields differ")
    source = {key: original_value[key] for key in input_keys}
    undo = {key: original_value[key] for key in undo_keys} if packet["kind"] == "undo" else None
    if not _exact(source, ("operationId", "repository", "gitDirectory", "commonDirectory", "stateRoot", "gitPins", "files")):
        raise HeldError("recovery input differs")
    cp = packet["checkpoint"]
    expected_schema = "negi-task-application-undo-native/2" if packet["kind"] == "undo" else CHECKPOINT_SCHEMA
    if not _exact(cp, ("schema", "operationId", "nativeSchema", "packetSha256", "sources", "readyFrame")) or cp["schema"] != "negi-task-application-native-checkpoint/1" or cp["nativeSchema"] != expected_schema or cp["operationId"] != source["operationId"]:
        raise HeldError("recovery checkpoint differs")
    # Reviewed owner sources differ only in the exact probe /1-/2 path parser.
    # Preserve old signed checkpoints without executing historical source.
    owners = ("f61b94223b798afb245c470c67f64940703e533747f69b763f61074e20c9e74e",
              "d774594c23ca8d393d74838f549a8d0ea19c3b670222b89cb884ae883415b2b7")
    writers = [(owner, "0f403eee3afcebcbb565dfb73ec67bccea7128b98f90bae51f00a72fa86d03b5",
                "d418b7e5e4b8c252b18a5f4d0313d78c93b7a3d89feed57242bf47cc0764abf1", "same-volume") for owner in owners]
    writers.extend([
        (owners[1], "6a0c34603e52694422e3427ca075cc2823847417661618376d6511026469c7ec", "cdb6fe0b8c9b06495f97d948b30ff7bc2c4d42011e905717dd97b35f6a554e4f", "modify-only"),
        (owners[1], "6c6060c60b813c4ea88f609e0bee97ee19110430cc12f0bb8062a1f35669861e", "e5f113e64627a529a9de606a00fa6ac484223833c0d85b4766646bd223fecfbf", "git-escrow"),
        (owners[1], "d6a4c238d81fcb2b56c7f4e1dfb2709db183652c82a4266e2b48709b7a00765d", "e5f113e64627a529a9de606a00fa6ac484223833c0d85b4766646bd223fecfbf", "state-escrow"),
    ])
    writer = next((row for row in writers if cp["sources"] == {"ownerSha256": row[0], "applicationSha256": row[1],
                  "undoSha256": row[2] if packet["kind"] == "undo" else None}), None)
    if packet["compatibility"] != "object-evidence/1" or writer is None:
        raise HeldError("recovery writer semantics unknown")
    if not isinstance(original, str) or _hash(original) != cp["packetSha256"]:
        raise HeldError("recovery original packet hash differs")
    if original_value["schema"] != expected_schema:
        raise HeldError("recovery original packet differs")
    # Reuse the strict application file/Git/path bounds without invoking writer.
    validated = _validate_input({"schema": "negi-task-application-native/1", **source})
    separate_storage = writer[3] in ("git-escrow", "state-escrow") or writer[3] == "modify-only" and all(file.operation == "modify" for file in validated["files"])
    ready = _json_load(cp["readyFrame"])
    if not _exact(ready, ("schema", "phase", "operationId", "journalRef", "lease", "objectStateRef", "helper")) or ready["schema"] != expected_schema or ready["phase"] != "ready" or ready["operationId"] != source["operationId"]:
        raise HeldError("recovery original ready differs")
    lease, helper = ready["lease"], ready["helper"]
    if not _exact(lease, ("schema", "pid", "startToken", "operationId", "pins")) or lease["schema"] != "negi-task-application-native-lease/1" or lease["operationId"] != source["operationId"] or not isinstance(lease["pins"], list) or not 0 < len(lease["pins"]) <= 400:
        raise HeldError("recovery lease differs")
    if not _exact(helper, ("pid", "startToken")) or helper["pid"] == lease["pid"]:
        raise HeldError("recovery original process differs")
    directories, file_pins, protections = {}, [], {}
    controller = None
    try:
        original_processes = [{"pid": lease["pid"], "startToken": lease["startToken"]}, helper]
        deaths = [_recovery_dead(process) for process in original_processes]
        controller, controller_token = _open_live_parent(os.getppid())
        roots = [source[key] for key in ("repository", "gitDirectory", "commonDirectory", "stateRoot")]
        for path in dict.fromkeys(roots):
            directories[_norm(path)] = _open_directory_read(path)
        git_storage = _assert_application_volumes(*(directories[_norm(path)].meta.dev for path in roots), separate_storage, writer[3] == "state-escrow")
        def directory(path):
            key = _norm(path)
            if key not in directories:
                directories[key] = _open_directory_read(path, ntpath.dirname(path))
            return directories[key]
        def read_pin(path, limit=MAX_BUNDLE_BYTES, delete=False, write=False):
            parent = ntpath.dirname(path)
            directory(parent)
            access = GENERIC_READ | (DELETE_ACCESS if delete and not inspection else 0) | (GENERIC_WRITE if write and not inspection else 0)
            pin = _open_file_role(path, parent, limit, access, FILE_SHARE_READ, access)
            if pin is None:
                raise HeldError("recovery required file missing")
            file_pins.append((pin, parent, limit))
            return pin
        def walk(root, relative):
            directory(root)
            parent, pins, missing = _open_parent_chain(root, relative, allow_missing=True, cache=directories)
            missing_paths, at = [], parent
            for component in missing:
                at = ntpath.join(at, component); missing_paths.append(at)
            target = ntpath.join(root, *relative.split("/"))
            if missing:
                _assert_absent(missing_paths[0]); _assert_absent(target)
                exists = False
            else:
                _, _, _, exists = _target_alias(root, relative, directories)
            return target, pins, missing_paths, exists
        operation, state_root, common = source["operationId"], source["stateRoot"], source["commonDirectory"]
        backup_root = common if git_storage else undo["applicationRoot"] if undo else state_root
        quarantine_root = common if git_storage else state_root
        barrier_path = ntpath.join(common, f"negi-task-application-recovery-{operation}.lock")
        progress_path = ntpath.join(state_root, "native-recovery.journal.jsonl")
        barrier_data = _compact({"schema": RECOVERY_SCHEMA, "operationId": operation, "resultRef": packet["resultRef"], "nativeReadyRef": packet["nativeReadyRef"], "intentRef": packet["intentRef"]}) + b"\n"
        prior = packet["recovery"]
        if packet["mode"] == "cleanup":
            if prior is not None: raise HeldError("recovery initial authority differs")
            _assert_absent(progress_path)
        else:
            if not _exact(prior, ("intentRef", "ready", "cleanupFinishRef")) or not isinstance(prior["intentRef"], str) or (packet["mode"] == "barrier-release") != isinstance(prior["cleanupFinishRef"], str):
                raise HeldError("recovery prior authority differs")
            _recovery_dead(prior["ready"]["helper"])
        if not isinstance(packet["artifacts"], list) or not 0 < len(packet["artifacts"]) <= 400:
            raise HeldError("recovery artifact bound differs")
        # Acquire both original protections with DELETE access. FILE_SHARE_READ
        # prevents a second recovery from acquiring the same delete capability.
        for kind, path in (("guard", ntpath.join(state_root, GUARD_LEAF)), ("lock", ntpath.join(common, APPLICATION_LOCK_LEAF)), ("journal", ntpath.join(state_root, "application.journal.jsonl"))):
            records = [p for p in lease["pins"] if p.get("kind") == kind]
            if len(records) != 1 or records[0]["path"] != path:
                raise HeldError("recovery original protection path differs")
            if packet["mode"] not in ("cleanup", "resume-cleanup") and kind != "journal":
                _assert_absent(path)
                continue
            pin = read_pin(path, 1_000_000, kind != "journal")
            if records[0]["identity"] != {"dev": str(pin.meta.dev), "ino": str(pin.meta.ino)}:
                raise HeldError("recovery original protection object differs")
            if kind != "journal" and _hash(pin.data) != records[0]["sha256"]:
                raise HeldError("recovery original protection bytes differ")
            protections[kind] = pin
        journal = protections["journal"].data
        if packet["journalRef"] != protections["journal"].path + "#sha256=" + _hash(journal):
            raise HeldError("recovery terminal journal differs")
        rows = journal.splitlines(keepends=True)
        index = 2 if packet["kind"] == "undo" else 1
        if len(rows) <= index or ready["journalRef"] != protections["journal"].path + "#sha256=" + _hash(b"".join(rows[:index])):
            raise HeldError("recovery ready journal prefix differs")
        bound = _json_load(rows[index])
        if bound != {"schema": JOURNAL_SCHEMA, "phase": "intent-bound", "operationId": operation, "nativeReadyRef": packet["nativeReadyRef"], "intentRef": packet["intentRef"], "readyFrameSha256": _hash(cp["readyFrame"])}:
            raise HeldError("recovery intent binding differs")
        terminal = _json_load(rows[-1])
        if terminal.get("phase") != "outcome" or terminal.get("operationId") != operation or terminal.get("outcome") != packet["outcome"]:
            raise HeldError("recovery terminal journal outcome differs")
        expected_guard = {"schema": GUARD_SCHEMA, "operationId": operation, "repository": source["repository"], "bundleSha256": cp["packetSha256"], "state": "held"}
        if packet["mode"] in ("cleanup", "resume-cleanup") and (_json_load(protections["guard"].data) != expected_guard or _json_load(protections["lock"].data) != {"schema": expected_schema, "operationId": operation, "packetSha256": cp["packetSha256"]}):
            raise HeldError("recovery original protection contents differ")
        for record in lease["pins"]:
            if record["kind"] == "directory":
                pin = directory(record["path"])
                if record["identity"] != {"dev": str(pin.meta.dev), "ino": str(pin.meta.ino)}:
                    raise HeldError("recovery original directory differs")
        artifact_pins = {}
        for ref in packet["artifacts"]:
            if not isinstance(ref, str) or not re.fullmatch(r".+#sha256=[a-f0-9]{64}", ref):
                raise HeldError("recovery artifact reference invalid")
            path, digest = ref.rsplit("#sha256=", 1)
            allowed_roots = [state_root] + ([undo["applicationRoot"]] if undo else [])
            if _canonical_abs(path) != path or not any(_inside(root, path) and not _same_path(root, path) for root in allowed_roots):
                raise HeldError("recovery artifact outside authority")
            root = next(root for root in allowed_roots if _inside(root, path))
            _, _, missing, exists = walk(root, ntpath.relpath(path, root).replace("\\", "/"))
            if missing or not exists: raise HeldError("recovery artifact parent missing")
            pin = protections["journal"] if path == protections["journal"].path else artifact_pins.get(path) or read_pin(path, 10_000_000)
            if _hash(pin.data) != digest:
                raise HeldError("recovery artifact bytes differ")
            artifact_pins[path] = pin
        if sum(len(pin.data) for pin in artifact_pins.values()) > 64_000_000:
            raise HeldError("recovery artifact total exceeds bound")
        state = packet["state"]
        if packet["objectStateRef"] not in packet["artifacts"] or _json_load(artifact_pins[packet["objectStateRef"].rsplit("#sha256=", 1)[0]].data) != state:
            raise HeldError("recovery terminal state artifact differs")
        postimage = packet["postimage"]
        if packet["postimageRef"] not in packet["artifacts"] or _json_load(artifact_pins[packet["postimageRef"].rsplit("#sha256=", 1)[0]].data) != postimage or postimage["operationId"] != operation or postimage["target"]["repository"] != source["repository"]:
            raise HeldError("recovery postimage artifact differs")
        if state["operationId"] != operation or state["repository"] != source["repository"] or state["phase"] != packet["outcome"] or packet["outcome"] not in ("applied", "rolled_back"):
            raise HeldError("recovery outcome differs")
        absences, objects = [], []
        git_specs = []
        for spec in source["gitPins"]:
            path, expected = spec["path"], None if spec["bytes"] is None else _b64(spec["bytes"])
            git_specs.append((path, expected))
            root = source["gitDirectory"] if _inside(source["gitDirectory"], path) else common
            if _same_path(path, ntpath.join(source["repository"], ".git")): root = source["repository"]
            _, _, missing, exists = walk(root, ntpath.relpath(path, root).replace("\\", "/"))
            if expected is None:
                if exists: raise HeldError("recovery absent Git pin appeared")
                _assert_absent(path); absences.extend([path, *missing])
            else:
                if missing or not exists: raise HeldError("recovery Git parent missing")
                git_pin = read_pin(path, MAX_GIT_PIN_BYTES)
                records = [p for p in lease["pins"] if p["kind"] == "git" and p["path"] == path]
                if len(records) != 1 or records[0]["identity"] != {"dev": str(git_pin.meta.dev), "ino": str(git_pin.meta.ino)} or records[0]["sha256"] != _hash(expected):
                    raise HeldError("recovery original Git object differs")
                if git_pin.data != expected:
                    raise HeldError("recovery Git bytes differ")
        for index, (row, post) in enumerate(zip(state["files"], packet["postimage"]["files"])):
            if row["path"] != post["path"] or not _safe_file_path(row["path"]):
                raise HeldError("recovery postimage paths differ")
            target, parent_pins, missing, exists = walk(source["repository"], row["path"])
            actual_parents = [{"path": p.path, "dev": str(p.meta.dev), "ino": str(p.meta.ino)} for p in [*reversed(parent_pins), directory(source["repository"])]]
            if actual_parents != post["parents"]: raise HeldError("recovery terminal parent chain differs")
            for expected in post["parents"]:
                pin = directory(expected["path"])
                if (str(pin.meta.dev), str(pin.meta.ino)) != (expected["dev"], expected["ino"]):
                    raise HeldError("recovery terminal parent differs")
            if row["object"] is None:
                if exists: raise HeldError("recovery absent target appeared")
                absences.extend([target, *missing]); continue
            if missing: raise HeldError("recovery target parent missing")
            if row["location"] == "backup":
                if exists or row["backupName"] != _delete_backup_leaf(operation, index, row["path"], git_storage):
                    raise HeldError("recovery delete backup differs")
                absences.append(target); path = ntpath.join(backup_root, row["backupName"])
            elif row["location"] == "target" and exists and row["backupName"] is None: path = target
            else: raise HeldError("recovery terminal location differs")
            objects.append((read_pin(path), ntpath.dirname(path), row["object"]))
        quarantine = packet["quarantine"]
        for index, file in enumerate(source["files"]):
            if file["before"] is not None and file["after"] is None and packet["outcome"] == "rolled_back":
                backup = ntpath.join(backup_root, _delete_backup_leaf(operation, index, file["path"], git_storage))
                directory(backup_root); _assert_absent(backup); absences.append(backup)
        if quarantine is not None:
            if packet["kind"] != "undo" or quarantine["operationId"] != operation: raise HeldError("recovery quarantine differs")
            for row in quarantine["files"]:
                index = next(i for i, f in enumerate(source["files"]) if f["path"] == row["path"])
                if row["name"] != _undo_added_leaf(operation, index, git_storage): raise HeldError("recovery quarantine name differs")
                objects.append((read_pin(ntpath.join(quarantine_root, row["name"])), quarantine_root, row["object"]))
        barrier, progress = None, None
        removed = set()
        def record(pin):
            return {"path": pin.path, "identity": {"dev": str(pin.meta.dev), "ino": str(pin.meta.ino)}, "sha256": _hash(pin.data)}
        if packet["mode"] != "cleanup":
            expected_barrier, expected_progress = prior["ready"]["barrier"], prior["ready"]["progress"]
            if expected_barrier["path"] != barrier_path or expected_barrier["sha256"] != _hash(barrier_data) or expected_progress["path"] != progress_path:
                raise HeldError("recovery barrier authority differs")
            if _exists_any(barrier_path):
                barrier = read_pin(barrier_path, 64_000, True)
                if record(barrier) != expected_barrier: raise HeldError("recovery barrier object differs")
            elif packet["mode"] != "barrier-release": raise HeldError("recovery barrier missing")
            progress = read_pin(progress_path, 64_000, True, packet["mode"] == "resume-cleanup")
            rows = progress.data.splitlines(keepends=True)
            expected_phases = ["acquired"] if packet["mode"] == "resume-cleanup" else ["acquired", "guard-removed", "application-lock-removed"]
            if {"dev": str(progress.meta.dev), "ino": str(progress.meta.ino)} != expected_progress["identity"] or len(rows) != len(expected_phases) or _hash(rows[0]) != expected_progress["sha256"]:
                raise HeldError("recovery progress authority differs")
            if [_json_load(row)["phase"] for row in rows] != expected_phases:
                raise HeldError("recovery progress prefix incomplete")
            for row, phase in zip(rows[1:], ["guard-removed", "application-lock-removed"]):
                if _json_load(row) != {"schema": RECOVERY_SCHEMA, "phase": phase, "operationId": operation, "recoveryIntentRef": prior["intentRef"]}:
                    raise HeldError("recovery progress binding differs")
        def capture():
            if KERNEL32.WaitForSingleObject(controller.value, 0) != WAIT_TIMEOUT: raise HeldError("recovery controller stopped")
            for process in original_processes: _recovery_dead(process)
            if barrier is None: _assert_absent(barrier_path)
            if any(barrier is None or not _same_path(path, barrier_path) for path in _pending_git_locks(source["gitDirectory"], common, git_specs)): raise HeldError("recovery Git lock appeared")
            for kind in removed: _assert_absent(protections[kind].path)
            if packet["mode"] not in ("cleanup", "resume-cleanup"):
                _assert_absent(ntpath.join(state_root, GUARD_LEAF)); _assert_absent(ntpath.join(common, APPLICATION_LOCK_LEAF))
            if prior is not None: _recovery_dead(prior["ready"]["helper"])
            for path in absences: _assert_absent(path)
            for pin in directories.values(): pin.refresh(ntpath.dirname(pin.path))
            for pin, parent, limit in file_pins:
                if any(pin is protections[kind] for kind in removed): continue
                data, meta = _read_handle(pin.handle, pin.path, parent, limit)
                if data != pin.data or not _same_file_meta(meta, pin.meta): raise HeldError("recovery pinned file changed")
            remaining, count = MAX_STREAM_DATA, 0
            for pin, parent, expected in objects:
                obj = _object_capture(pin, parent, None, remaining)
                if obj != expected: raise HeldError("recovery terminal object differs")
                remaining -= sum(s["bytes"] for s in obj["streams"]); count += len(obj["streams"])
                if remaining < 0 or count > MAX_STREAMS_TOTAL: raise HeldError("recovery streams exceed bound")
        evidence_refs = {}
        def pin_evidence(evidence):
            if not _exact(evidence, ("proofRoot", "files")) or not isinstance(evidence["files"], list) or not 0 < len(evidence["files"]) <= 512:
                raise HeldError("recovery phase evidence invalid")
            proof_root = evidence["proofRoot"]
            original_root = undo["applicationRoot"] if undo else state_root
            expected_root = ntpath.dirname(ntpath.dirname(ntpath.dirname(original_root)))
            if _canonical_abs(proof_root) != proof_root or not _same_path(proof_root, expected_root):
                raise HeldError("recovery phase proof root differs")
            # New signed receipts are published by no-replace rename/link.
            # Allow child publication while denying root rename/delete. The
            # existing authority/key files themselves remain FILE_SHARE_READ.
            if _norm(proof_root) not in directories:
                directories[_norm(proof_root)] = _open_directory_role(proof_root, ntpath.dirname(proof_root), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, GENERIC_READ)
            seen = set()
            existing = {_norm(pin.path): pin for pin, _, _ in file_pins}
            for ref in evidence["files"]:
                if not isinstance(ref, str) or len(ref) >= 8192 or not re.fullmatch(r".+#sha256=[a-f0-9]{64}", ref):
                    raise HeldError("recovery phase reference invalid")
                path, wanted = ref.rsplit("#sha256=", 1); key = _norm(path)
                if key in seen or _canonical_abs(path) != path: raise HeldError("recovery phase reference repeated")
                seen.add(key)
                in_operation = any(_inside(root, path) and not _same_path(root, path) for root in [state_root, original_root])
                receipt = _same_path(ntpath.dirname(path), proof_root) and (ntpath.basename(path) == "server-signing-key" or re.fullmatch(r"(?:task-application-(?:undo-)?)?[a-f0-9-]{36}\.json", ntpath.basename(path)))
                if not in_operation and not receipt: raise HeldError("recovery phase evidence outside scope")
                if key in evidence_refs and evidence_refs[key] != ref: raise HeldError("recovery phase evidence changed")
                directory(proof_root)
                if in_operation:
                    root = state_root if _inside(state_root, path) else original_root
                    _, _, missing, exists = walk(root, ntpath.relpath(path, root).replace("\\", "/"))
                    if missing or not exists: raise HeldError("recovery phase evidence parent missing")
                pin = existing.get(key)
                if pin is None: pin = read_pin(path, 10_000_000); existing[key] = pin
                if _hash(pin.data) != wanted: raise HeldError("recovery phase evidence bytes differ")
                evidence_refs[key] = ref
            if len(directories) > 800 or len(file_pins) > 1024 or sum(len(pin.data) for pin, _, _ in file_pins) > 96_000_000:
                raise HeldError("recovery phase evidence bound exceeded")
        if phase_evidence is not None: pin_evidence(phase_evidence)
        if len(directories) > 800 or len(file_pins) > 1024 or len(state["files"]) != len(packet["postimage"]["files"]): raise HeldError("recovery pin bound differs")
        capture()
        # Point-in-time inspection and the first cleanup acquisition use the
        # same stable capture recipe. Controller/helper PIDs and access rights
        # are deliberately excluded; their liveness is checked separately.
        def capture_hash():
            return _hash(_compact({"schema": "negi-task-application-recovery-capture/1", "packetSha256": _hash(raw_packet),
                "original": original_processes,
                "files": sorted([record(pin) for pin, _, _ in file_pins], key=lambda row: row["path"]),
                "directories": sorted([{"path": pin.path, "dev": str(pin.meta.dev), "ino": str(pin.meta.ino)} for pin in directories.values()], key=lambda row: row["path"]),
                "absences": sorted(set(absences)), "barrier": record(barrier) if barrier else None}))
        digest = capture_hash()
        if authorization is not None:
            if not _exact(authorization, ("schema", "previewSha256", "inspection")) or authorization["schema"] != "negi-task-application-recovery-authorization/1" or not isinstance(authorization["previewSha256"], str) or not re.fullmatch(r"[a-f0-9]{64}", authorization["previewSha256"]):
                raise HeldError("recovery authorization differs")
            selected = authorization["inspection"]
            if not _exact(selected, ("schema", "operationId", "mode", "packetSha256", "captureSha256", "sources")) or selected != {"schema": "negi-task-application-recovery-inspection/1", "operationId": operation, "mode": packet["mode"], "packetSha256": _hash(raw_packet), "captureSha256": digest, "sources": AUTHORIZED_SOURCE_TUPLE}:
                raise HeldError("recovery fresh inspection differs")
        if inspection:
            me, token = _open_live_parent(os.getpid()); me.close()
            frame = {"schema": "negi-task-application-recovery-inspection/1", "phase": "ready", "operationId": operation,
                "mode": packet["mode"], "packetSha256": _hash(raw_packet), "captureSha256": digest,
                "controller": {"pid": os.getppid(), "startToken": controller_token}, "helper": {"pid": os.getpid(), "startToken": token}}
            ready_raw = _compact(frame) + b"\n"
            sys.stdout.buffer.write(ready_raw); sys.stdout.buffer.flush()
            command = _json_load(_read_protocol_line(4_000)[:-1])
            if command != {"schema": frame["schema"], "action": "finish-inspection", "readyFrameSha256": _hash(ready_raw)}:
                raise HeldError("recovery inspection command differs")
            capture()
            if capture_hash() != digest: raise HeldError("recovery inspection changed")
            return {"schema": frame["schema"], "phase": "finished", "operationId": operation, "mode": packet["mode"],
                "packetSha256": _hash(raw_packet), "captureSha256": digest, "readyFrameSha256": _hash(ready_raw)}
        if packet["mode"] == "cleanup":
            # A durable common-directory .lock blocks every normal writer even
            # after original protections are removed or this controller dies.
            barrier = _create_file(barrier_path, common, barrier_data, limit=64_000)
            file_pins.append((barrier, common, 64_000))
            progress_data = _compact({"schema": RECOVERY_SCHEMA, "phase": "acquired", "operationId": operation, "packetSha256": _hash(raw_packet), "barrier": record(barrier)}) + b"\n"
            progress = _create_file(progress_path, state_root, progress_data, limit=64_000)
            file_pins.append((progress, state_root, 64_000))
        capture()
        me, token = _open_live_parent(os.getpid())
        me.close()
        frame = {"schema": RECOVERY_SCHEMA, "phase": "ready", "operationId": operation, "packetSha256": _hash(raw_packet), "original": deaths,
                 "controller": {"pid": os.getppid(), "startToken": controller_token}, "helper": {"pid": os.getpid(), "startToken": token},
                 "mode": packet["mode"], "barrier": record(barrier) if barrier else None,
                 "progress": record(progress) if packet["mode"] == "cleanup" else prior["ready"]["progress"]}
        if authorization is not None:
            frame["schema"] = "negi-task-application-native-recovery-ready/2"
            frame["authorization"] = authorization
        ready_raw = _compact(frame) + b"\n"
        sys.stdout.buffer.write(ready_raw); sys.stdout.buffer.flush()
        command = _json_load(_read_protocol_line(4_000_000)[:-1])
        prefix = "task-application-undo:" if packet["kind"] == "undo" else "task-application:"
        if not _exact(command, ("schema", "action", "readyFrameSha256", "recoveryIntentRef", *(("authorizationRef",) if authorization is not None else ()), *(("phaseEvidence",) if phase_evidence is not None else ()))) or command["schema"] != RECOVERY_SCHEMA or command["action"] != "release" or command["readyFrameSha256"] != _hash(ready_raw) or not isinstance(command["recoveryIntentRef"], str) or not re.fullmatch(prefix + r"[a-f0-9-]{36}#sha256=[a-f0-9]{64}", command["recoveryIntentRef"]):
            raise HeldError("recovery release command differs")
        if authorization is not None and (not isinstance(command["authorizationRef"], str) or not re.fullmatch(prefix + r"[a-f0-9-]{36}#sha256=[a-f0-9]{64}", command["authorizationRef"])):
            raise HeldError("recovery signed authorization missing")
        if phase_evidence is not None:
            if command["phaseEvidence"]["proofRoot"] != phase_evidence["proofRoot"] or not set(phase_evidence["files"]).issubset(command["phaseEvidence"]["files"]): raise HeldError("recovery release evidence differs")
            pin_evidence(command["phaseEvidence"])
        capture()
        if prior is not None and command["recoveryIntentRef"] != prior["intentRef"]: raise HeldError("recovery release intent differs")
        if packet["mode"] in ("cleanup", "resume-cleanup"):
            for kind, phase in (("guard", "guard-removed"), ("lock", "application-lock-removed")):
                capture()
                pin = protections[kind]
                _mark_delete(pin.handle); pin.close(); removed.add(kind); _assert_absent(pin.path)
                progress.data += _compact({"schema": RECOVERY_SCHEMA, "phase": phase, "operationId": operation, "recoveryIntentRef": command["recoveryIntentRef"]}) + b"\n"
                _seek(progress.handle, 0, FILE_BEGIN); _write_all(progress.handle, progress.data, 64_000)
                data, meta = _read_handle(progress.handle, progress.path, state_root, 64_000)
                if data != progress.data: raise HeldError("recovery progress readback differs")
                progress.meta = meta
        elif packet["mode"] == "barrier-release" and barrier:
            _mark_delete(barrier.handle); barrier.close(); _assert_absent(barrier.path)
        finished = {"schema": RECOVERY_SCHEMA, "phase": "finished", "operationId": operation, "packetSha256": _hash(raw_packet),
                "readyFrameSha256": _hash(ready_raw), "recoveryIntentRef": command["recoveryIntentRef"], "mode": packet["mode"], "progressSha256": _hash(progress.data)}
        if authorization is not None:
            finished["schema"] = "negi-task-application-native-recovery-finish/2"
            finished["authorizationRef"] = command["authorizationRef"]
        return finished
    finally:
        for pin, _, _ in reversed(file_pins): pin.close()
        for pin in reversed(list(directories.values())): pin.close()
        if controller: controller.close()


def main():
    if os.name != "nt": return 1
    try:
        control = _json_load(_read_protocol_line(4_000_000)[:-1])
        extended = isinstance(control, dict) and control.get("schema") == "negi-task-application-recovery-control/2"
        if not _exact(control, ("schema", "inspection", "authorization", *(("phaseEvidence",) if extended else ()))) or control["schema"] not in ("negi-task-application-recovery-control/1", "negi-task-application-recovery-control/2") or not isinstance(control["inspection"], bool) or (control["inspection"] and control["authorization"] is not None):
            raise HeldError("recovery control differs")
        if extended and not isinstance(control["phaseEvidence"], dict): raise HeldError("recovery phase evidence missing")
        raw = _read_protocol_line(RECOVERY_LIMIT)
        finished = recover(_json_load(raw[:-1]), raw[:-1], control["inspection"], control["authorization"], control.get("phaseEvidence"))
        sys.stdout.buffer.write(_compact(finished) + b"\n"); sys.stdout.buffer.flush()
        return 0
    except (LifecycleError, ApplicationError, OSError, ValueError, TypeError, KeyError, StopIteration, IndexError) as error:
        # Bounded fixed-helper diagnostics. Never emit paths or object contents.
        message = str(error)
        if re.fullmatch(r"[A-Za-z0-9 :._-]{1,240}", message):
            sys.stderr.write(message + "\n"); sys.stderr.flush()
        return 1
