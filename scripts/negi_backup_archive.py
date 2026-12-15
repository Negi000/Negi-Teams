"""Stopped byte/stream archive. No index repair, provider, Git, apply or undo.

The original signed files remain unchanged. Restored copies are archive_only.
Logical origin paths are kept in the manifest; physical placement never changes
the meaning of an old signature. A trusted manifest digest is required to read
or restore a backup. This is not an operational storage migration.
"""
import base64
from contextlib import ExitStack
import ctypes
from ctypes import wintypes
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import uuid
from negi_master_storage_guard import storage_guard
from negi_recover_writer import windows_kernel, windows_extended, windows_normal, win_info, win_identity, windows_parent

SCHEMA = "negi-stopped-backup/1"
MARKER = ".negi-restored-archive.json"
MANIFEST = ".negi-backup.json"
MAX_ENTRIES = 20000
MAX_FILE = 1500000000
MAX_TOTAL = 8000000000
MAX_MANIFEST = 32000000
SHA = re.compile(r"[0-9a-f]{64}")
INVALID = ctypes.c_void_p(-1).value


def require(value, reason):
    if not value:raise ValueError("Backup archive: " + reason)


def encoded(value):return (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
def sha(raw):return hashlib.sha256(raw).hexdigest()


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate field");result[key] = value
    return result


def name(value):
    require(type(value) is str and value and value not in (".", "..") and value == value.rstrip(" .") and
            not any(c in value for c in '<>:"/\\|?*') and not any(ord(c) < 32 for c in value) and
            not re.fullmatch(r"(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?", value, re.I), "path component invalid")
    return value


def canonical(raw, existing=True):
    require(type(raw) is str and len(raw) <= 2048 and os.path.isabs(raw), "absolute bounded path required")
    path = Path(raw)
    require(str(path) == raw and path.name, "path spelling invalid")
    for component in path.parts[1:]:name(component)
    parent = path if existing else path.parent
    require(str(parent.resolve(strict=True)) == str(parent), "path alias rejected")
    require(existing or not os.path.lexists(path), "destination exists; no overwrite")
    return path


def overlap(first, second):
    a, b = os.path.normcase(str(first)), os.path.normcase(str(second))
    return a == b or a.startswith(b + os.sep) or b.startswith(a + os.sep)


def kernel():
    require(os.name == "nt", "Windows required")
    k = windows_kernel()
    for function, args, result in [
        ("CopyFileExW", [wintypes.LPCWSTR, wintypes.LPCWSTR, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD], wintypes.BOOL),
        ("FindFirstStreamW", [wintypes.LPCWSTR, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD], wintypes.HANDLE),
        ("FindNextStreamW", [wintypes.HANDLE, ctypes.c_void_p], wintypes.BOOL),
        ("FindClose", [wintypes.HANDLE], wintypes.BOOL),
    ]:
        call = getattr(k, function);call.argtypes = args;call.restype = result
    return k


def security(handle):
    call = ctypes.WinDLL("advapi32", use_last_error=True).GetKernelObjectSecurity
    call.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    call.restype = wintypes.BOOL
    needed = wintypes.DWORD();call(handle, 7, None, 0, ctypes.byref(needed))
    require(ctypes.get_last_error() == 122 and 20 <= needed.value <= 64000, "security metadata unavailable")
    data = ctypes.create_string_buffer(needed.value)
    require(call(handle, 7, data, needed.value, ctypes.byref(needed)), "security metadata capture failed")
    return base64.b64encode(data.raw[:needed.value]).decode("ascii")


def digest_handle(k, handle, size):
    require(0 <= size <= MAX_FILE and k.SetFilePointerEx(handle, 0, None, 0), "stream bound/seek")
    result = hashlib.sha256();total = 0;buffer = ctypes.create_string_buffer(1024 * 1024);count = wintypes.DWORD()
    while True:
        require(k.ReadFile(handle, buffer, len(buffer), ctypes.byref(count), None), "stream read failed")
        if not count.value:break
        total += count.value;require(total <= size, "stream grew")
        result.update(buffer.raw[:count.value])
    require(total == size, "stream size changed")
    return result.hexdigest()


class StreamData(ctypes.Structure):
    _fields_ = [("size", ctypes.c_longlong), ("name", wintypes.WCHAR * 296)]


def streams(k, path):
    data = StreamData();search = k.FindFirstStreamW(windows_extended(path), 0, ctypes.byref(data), 0)
    if search == INVALID:
        require(ctypes.get_last_error() == 38, "stream inventory unavailable")
        return []
    rows = []
    try:
        while True:
            stream_name = data.name
            require(stream_name.startswith(":") and stream_name.endswith(":$DATA") and data.size >= 0, "stream metadata invalid")
            if stream_name != "::$DATA":
                name(stream_name[1:-6]);require(len(rows) < 32 and data.size <= 64000000, "named stream capacity")
                rows.append((stream_name, int(data.size)))
            if not k.FindNextStreamW(search, ctypes.byref(data)):
                require(ctypes.get_last_error() == 38, "stream inventory partial");break
    finally:k.FindClose(search)
    require(len({v[0].casefold() for v in rows}) == len(rows), "stream aliases")
    return sorted(rows)


class Tree:
    def __init__(self, k, root, unit, stack, root_share=3):
        self.k, self.root, self.unit, self.stack = k, root, unit, stack
        self.root_share = root_share
        self.rows, self.handles, self.catalogs = [], {}, {}
        self.scan(root, "")

    def opened(self, path, directory):
        access = (0x80 if directory else 0x80000000) | 0x20000
        share = self.root_share if directory and path == self.root else 3 if directory else 1
        handle = self.k.CreateFileW(windows_extended(path), access, share, None, 3, 0x00200000 | (0x02000000 if directory else 0), None)
        require(handle != INVALID, "file busy or unavailable: " + str(path))
        self.stack.callback(self.k.CloseHandle, handle)
        info = win_info(self.k, handle, directory, MAX_FILE)
        buffer = ctypes.create_unicode_buffer(32768)
        length = self.k.GetFinalPathNameByHandleW(handle, buffer, len(buffer), 0)
        require(0 < length < len(buffer) and windows_normal(buffer.value) == str(path), "opened path differs")
        require(not info.attributes & (0x4000 | 0x1000 | 0x400000 | 0x40000), "encrypted/offline file unsupported")
        return handle, info

    def capture(self, path, relative, directory, handle):
        info = win_info(self.k, handle, directory, MAX_FILE)
        size = info.size_high << 32 | info.size_low
        row = {"unit": self.unit, "path": relative, "kind": "directory" if directory else "file",
               "identity": list(win_identity(info)), "attributes": info.attributes,
               "creation": str(info.created.dwHighDateTime << 32 | info.created.dwLowDateTime),
               "write": str(info.written.dwHighDateTime << 32 | info.written.dwLowDateTime),
               "security": security(handle), "streams": []}
        named = streams(self.k, path)
        require(not directory or not named, "directory named streams unsupported; source preserved")
        for stream_name, stream_size in named:
            stream = self.k.CreateFileW(windows_extended(path) + stream_name, 0x80000000, 1, None, 3, 0x00200000, None)
            require(stream != INVALID, "named stream busy")
            self.stack.callback(self.k.CloseHandle, stream)
            require(win_identity(win_info(self.k, stream, limit=MAX_FILE)) == win_identity(info), "named stream object differs")
            row["streams"].append({"name": stream_name, "size": stream_size, "sha256": digest_handle(self.k, stream, stream_size)})
        if not directory:row.update(size=size, sha256=digest_handle(self.k, handle, size))
        return row

    def scan(self, path, relative):
        require(len(self.rows) < MAX_ENTRIES, "entry capacity")
        info = path.lstat();directory = path.is_dir()
        require(not getattr(info, "st_file_attributes", 0) & 0x400 and (directory or path.is_file()), "link or unsupported entry")
        handle, _ = self.opened(path, directory);self.handles[relative] = handle
        self.rows.append(self.capture(path, relative, directory, handle))
        if directory:
            names = sorted(os.listdir(path));require(len({n.casefold() for n in names}) == len(names), "directory aliases")
            self.catalogs[relative] = names
            for child in names:
                name(child);self.scan(path / child, relative + "/" + child if relative else child)

    def closing(self):
        for relative, names in self.catalogs.items():require(sorted(os.listdir(self.root / relative)) == names, "directory changed")
        for row in self.rows:
            require(self.capture(self.root / row["path"], row["path"], row["kind"] == "directory", self.handles[row["path"]]) == row, "source changed")


def content(row):
    # Restore changes native IDs, creation/ACL and directory write time. Original
    # values stay in the immutable manifest, never become undo authority.
    fields = ("unit", "path", "kind", "streams")
    if row["kind"] == "file":fields += ("attributes", "write", "size", "sha256")
    return {key: row[key] for key in fields}


def copy_trees(k, trees, stage, pins, skip_setup_marker=False):
    for tree in trees:
        target = stage / "units" / tree.unit
        for row in tree.rows:
            if skip_setup_marker and tree.unit == "setup" and row["path"] == MARKER:continue
            source, destination = tree.root / row["path"], target / row["path"]
            if row["kind"] == "directory":
                destination.mkdir(mode=0o700);pins.enter_context(windows_parent(destination))
            else:
                require(k.CopyFileExW(windows_extended(source), windows_extended(destination), None, None, None, 1), "create-only copy failed")
                # Read verification cannot replace an existing file.
                handle = k.CreateFileW(windows_extended(destination), 0x80000000, 3, None, 3, 0x00200000, None)
                require(handle != INVALID, "copy verification handle unavailable")
                try:win_info(k, handle, limit=MAX_FILE)
                finally:k.CloseHandle(handle)


def write_new(path, raw):
    with path.open("xb") as out:out.write(raw);out.flush();os.fsync(out.fileno())


def stage_path(target):return target.parent / (target.name + ".pending-" + str(uuid.uuid4()))


def stage_pin(k, stage, stack):
    # Retain DELETE on this exact directory object, deny foreign DELETE. Opening
    # it before all child pins allows an exact handle rename after those close.
    before = stage.lstat()
    handle = k.CreateFileW(windows_extended(stage), 0x10080, 3, None, 3, 0x02200000, None)
    require(handle != INVALID, "staged archive pin unavailable")
    stack.callback(k.CloseHandle, handle);info = win_info(k, handle, True)
    final = ctypes.create_unicode_buffer(32768);length = k.GetFinalPathNameByHandleW(handle, final, len(final), 0)
    require(0 < length < len(final) and windows_normal(final.value) == str(stage) and
            (info.index_high << 32 | info.index_low) == before.st_ino, "staged archive identity/alias differs")
    return handle


def placement_markers(root, units, digest):
    placements = [{"id": u["id"], "logicalRoot": u["root"], "physicalRoot": str(root / "units" / u["id"])} for u in units]
    marker = encoded({"schema": "negi-archive-placement/1", "backupSha256": digest, "mode": "archive_only",
                      "placements": placements, "canExecute": False, "canApply": False, "canRollback": False})
    return placements, {MARKER: marker, "units/setup/" + MARKER: marker, "units/setup.archive-only-v1.json": marker}


def publication(k, stage, target, handle, expected, raw, markers=None):
    require(not os.path.lexists(target), "destination exists; pending archive retained")
    # FILE_RENAME_INFO: no replacement, absolute target, exact opened object.
    target_name = str(target).encode("utf-16-le")
    root_offset = 8 if ctypes.sizeof(ctypes.c_void_p) == 8 else 4
    length_offset = root_offset + ctypes.sizeof(ctypes.c_void_p);name_offset = length_offset + 4
    buffer = (ctypes.c_ubyte * (name_offset + len(target_name) + 6))()
    ctypes.memmove(ctypes.addressof(buffer) + name_offset, target_name, len(target_name))
    ctypes.c_uint32.from_buffer(buffer, length_offset).value = len(target_name)
    require(k.SetFileInformationByHandle(handle, 3, ctypes.byref(buffer), len(buffer)), "archive publication held; pending archive retained")
    final = ctypes.create_unicode_buffer(32768);length = k.GetFinalPathNameByHandleW(handle, final, len(final), 0)
    require(0 < length < len(final) and windows_normal(final.value) == str(target), "published archive placement differs; preserve it")
    # Windows forbids directory rename with our child deny-delete pins open.
    # Hold the root through that switch, then re-pin and verify the published
    # physical catalog, bytes/streams and manifest before reporting success.
    with ExitStack() as checks:
        actual = Tree(k, target, "container", checks, root_share=7)
        allowed = {"", MANIFEST, "units"} | {"units/" + row["unit"] + ("/" + row["path"] if row["path"] else "") for row in expected}
        if markers:allowed.update(markers)
        require({row["path"] for row in actual.rows} == allowed, "published archive catalog differs; preserve it")
        require((target / MANIFEST).read_bytes() == raw, "published archive manifest differs; preserve it")
        for path, marker in (markers or {}).items():require((target / path).read_bytes() == marker, "published archive marker differs; preserve it")
        indexed = {row["path"]: row for row in actual.rows}
        for row in expected:
            path = "units/" + row["unit"] + ("/" + row["path"] if row["path"] else "")
            observed = {**indexed[path], "unit": row["unit"], "path": row["path"]}
            require(content(observed) == content(row), "published archive content differs; preserve it")
        actual.closing()


def backup(request):
    require(set(request) == {"action", "setupRoot", "hostTicket", "destination", "units", "anchors", "dependencies"}, "backup fields")
    source = canonical(request["setupRoot"]);target = canonical(request["destination"], False)
    units = request["units"]
    require(type(units) is list and 1 <= len(units) <= 64 and units[0] == {"id": "setup", "root": str(source)}, "complete setup unit required")
    roots = []
    for unit in units:
        require(type(unit) is dict and set(unit) == {"id", "root"} and re.fullmatch(r"setup|vault-[0-9]{3}", str(unit["id"])), "unit fields")
        root = canonical(unit["root"])
        require(not overlap(root, target) and not any(overlap(root, old) for old in roots), "source/destination overlap")
        roots.append(root)
    require(len({u["id"] for u in units}) == len(units), "unit identities duplicate")
    require(type(request["dependencies"]) is list and len(request["dependencies"]) <= 1000, "external dependency capacity")
    require(type(request["anchors"]) is list and len(request["anchors"]) <= 1000, "settings anchor capacity")
    with storage_guard(Path(str(source) + ".host-lifetime-v1"), request["hostTicket"]), ExitStack() as stack:
        for root in roots:stack.enter_context(windows_parent(root.parent))
        stack.enter_context(windows_parent(target.parent))
        k = kernel();trees = [Tree(k, root, unit["id"], stack) for root, unit in zip(roots, units)]
        rows = [row for tree in trees for row in tree.rows]
        require(len(rows) <= MAX_ENTRIES - 6 and sum(row.get("size", 0) + sum(s["size"] for s in row["streams"]) for row in rows) <= MAX_TOTAL, "total archive capacity")
        by_path = {str(tree.root / row["path"]): row for tree in trees for row in tree.rows}
        for anchor in request["anchors"]:
            require(type(anchor) is dict and set(anchor) == {"path", "sha256"} and SHA.fullmatch(str(anchor["sha256"])), "settings anchor fields")
            require(by_path.get(anchor["path"], {}).get("sha256") == anchor["sha256"], "signed settings changed before capture")
        require(not os.path.lexists(source / MARKER), "archive cannot become a new live backup source")
        manifest = {"schema": SCHEMA, "mode": "archive_only", "createdAt": datetime.now(timezone.utc).isoformat(),
                    "units": units, "dependencies": request["dependencies"], "entries": rows,
                    "canExecute": False, "canApply": False, "canRollback": False}
        raw = encoded(manifest);require(len(raw) <= MAX_MANIFEST, "manifest capacity")
        stage = stage_path(target);stage.mkdir(mode=0o700);publish_handle = stage_pin(k, stage, stack)
        _, markers = placement_markers(target, units, sha(raw))
        with ExitStack() as copied:
            (stage / "units").mkdir();copied.enter_context(windows_parent(stage / "units"))
            copy_trees(k, trees, stage, copied)
            copies = [Tree(k, stage / "units" / tree.unit, tree.unit, copied) for tree in trees]
            require([content(row) for t in copies for row in t.rows] == [content(row) for row in rows], "copied content differs")
            for tree in copies:tree.closing()
            for tree in trees:tree.closing()
            write_new(stage / MANIFEST, raw)
            for path, marker in markers.items():write_new(stage / path, marker)
        publication(k, stage, target, publish_handle, rows, raw, markers)
        return {"schema": "negi-backup-result/1", "action": "backup", "path": str(target), "sha256": sha(raw),
                "mode": "archive_only", "units": len(units), "entries": len(rows), "sourceUnchanged": True}


def inspect(request, restore=False):
    require(set(request) == ({"action", "archive", "sha256", "destination"} if restore else {"action", "archive", "sha256"}), "inspection fields")
    root = canonical(request["archive"]);require(SHA.fullmatch(str(request["sha256"])), "trusted manifest digest required")
    with ExitStack() as stack:
        stack.enter_context(windows_parent(root.parent));k = kernel()
        archive = Tree(k, root, "container", stack)
        manifest_path = root / MANIFEST
        require(next(row for row in archive.rows if row["path"] == MANIFEST)["size"] <= MAX_MANIFEST, "manifest capacity")
        raw = manifest_path.read_bytes();require(len(raw) <= MAX_MANIFEST and sha(raw) == request["sha256"], "manifest digest differs")
        manifest = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
        require(encoded(manifest) == raw and set(manifest) == {"schema", "mode", "createdAt", "units", "dependencies", "entries", "canExecute", "canApply", "canRollback"} and
                manifest["schema"] == SCHEMA and manifest["mode"] == "archive_only" and
                all(manifest[key] is False for key in ("canExecute", "canApply", "canRollback")), "manifest mode/schema invalid")
        units = manifest["units"];require(type(units) is list and 1 <= len(units) <= 64 and units[0]["id"] == "setup", "manifest units invalid")
        require(len({u["id"] for u in units}) == len(units), "duplicate unit")
        for unit in units:
            require(set(unit) == {"id", "root"} and re.fullmatch(r"setup|vault-[0-9]{3}", unit["id"]), "unit invalid")
        require(type(manifest["entries"]) is list and len(manifest["entries"]) <= MAX_ENTRIES, "manifest entry capacity")
        trees = [Tree(k, root / "units" / unit["id"], unit["id"], stack) for unit in units]
        placements, markers = placement_markers(root, units, request["sha256"])
        observed = [row for tree in trees for row in tree.rows if not (tree.unit == "setup" and row["path"] == MARKER)]
        require([content(row) for row in observed] == [content(row) for row in manifest["entries"]], "archive content/catalog differs")
        allowed = {"", MANIFEST, "units"} | {"units/" + r["unit"] + ("/" + r["path"] if r["path"] else "") for r in observed}
        for path, marker in markers.items():
            require((root / path).read_bytes() == marker, "archive placement marker differs")
            allowed.add(path)
        require({r["path"] for r in archive.rows} == allowed, "unexpected archive entry")
        result = {"schema": "negi-backup-result/1", "action": request["action"], "path": str(root), "sha256": request["sha256"],
                  "mode": "archive_only", "units": len(units), "entries": len(observed), "canExecute": False, "canApply": False, "canRollback": False,
                  "placements": placements}
        if restore:
            target = canonical(request["destination"], False)
            require(not overlap(root, target), "restore source/destination overlap")
            for unit in units:require(not overlap(Path(unit["root"]), target), "restore overlaps original source")
            stack.enter_context(windows_parent(target.parent))
            stage = stage_path(target);stage.mkdir(mode=0o700);publish_handle = stage_pin(k, stage, stack)
            with ExitStack() as copied:
                (stage / "units").mkdir();copied.enter_context(windows_parent(stage / "units"))
                copy_trees(k, trees, stage, copied, skip_setup_marker=True);write_new(stage / MANIFEST, raw)
                copies = [Tree(k, stage / "units" / unit["id"], unit["id"], copied) for unit in units]
                require([content(row) for t in copies for row in t.rows] == [content(row) for row in observed], "restored content differs")
                for tree in copies:tree.closing()
                placements, markers = placement_markers(target, units, request["sha256"])
                for path, marker in markers.items():write_new(stage / path, marker)
                for tree in trees:tree.closing()
                archive.closing()
            publication(k, stage, target, publish_handle, observed, raw, markers)
            result.update(path=str(target), setupRoot=str(target / "units" / "setup"), placements=placements, sourceUnchanged=True)
        else:archive.closing()
        return result


def main():
    raw = sys.stdin.buffer.read(1000001);require(len(raw) <= 1000000, "input capacity")
    request = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    require(type(request) is dict, "request fields")
    if request.get("action") == "backup":result = backup(request)
    elif request.get("action") in ("verify", "verify-restored", "restore"):result = inspect(request, request["action"] == "restore")
    else:raise ValueError("Backup archive: action invalid")
    sys.stdout.buffer.write(encoded(result))


if __name__ == "__main__":
    try:main()
    except Exception as error:
        print(str(error)[:2000], file=sys.stderr);sys.exit(1)
