"""Read the curated SharedMemory folder, separately from Task context and private notes."""

import argparse
import json
from os import stat_result
from pathlib import Path
import stat
import sys

from negi_vault import ID_PATTERN, VaultError, parse_note, vault_root


SHARED_DIRECTORY = "SharedMemory"
MAX_FACT_BYTES = 16 * 1024
MAX_FACTS = 100


def regular_entry(path: Path, *, directory: bool) -> stat_result:
    info = path.lstat()
    is_expected_type = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    reparse_point = getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    if not is_expected_type or reparse_point or (not directory and info.st_nlink != 1):
        raise VaultError(f"共有記憶には通常のファイルとフォルダだけを使う: {path.name}")
    return info


def read_shared_facts(root: Path, project: str):
    if not ID_PATTERN.fullmatch(project):
        raise VaultError("プロジェクトIDが不正")
    shared = root / SHARED_DIRECTORY
    regular_entry(shared, directory=True)
    facts = {}
    paths = sorted(shared.iterdir())
    if len(paths) > MAX_FACTS:
        raise VaultError(f"共有記憶が{MAX_FACTS}件を超えた")
    for path in paths:
        if path.suffix != ".md":
            raise VaultError(f"共有記憶にはMarkdownだけを置く: {path.name}")
        if regular_entry(path, directory=False).st_size > MAX_FACT_BYTES:
            raise VaultError(f"共有記憶のノートが{MAX_FACT_BYTES}バイトを超えた: {path.name}")
        with path.open("rb") as stream:
            raw = stream.read(MAX_FACT_BYTES + 1)
        if len(raw) > MAX_FACT_BYTES:
            raise VaultError(f"共有記憶のノートが{MAX_FACT_BYTES}バイトを超えた: {path.name}")
        note = parse_note(raw, path, path.relative_to(root).as_posix())
        fields = note.properties
        if (fields["scope"] != "project" or fields["project"] != project or fields["sensitivity"] != "local" or
                fields["status"] != "active" or fields.get("verification_status") not in {"observed", "compared"} or
                not fields.get("title") or not fields["source_refs"]):
            raise VaultError(f"共有対象は確認済みの同一プロジェクトの事実だけ: {path.name}")
        key = note.id.casefold()
        if key in facts:
            raise VaultError(f"共有記憶のIDが重複: {note.id}")
        facts[key] = note
    return facts


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Obsidian Vaultの共有事実をローカルで確認する")
    parser.add_argument("--vault", required=True)
    parser.add_argument("--project", required=True)
    parser.add_argument("--query", help="共有事実だけを対象とする部分一致検索")
    args = parser.parse_args(argv)
    try:
        notes = read_shared_facts(vault_root(args.vault), args.project)
        query = (args.query or "").strip().casefold()
        results = [{"id": note.id, "title": note.properties["title"], "version": int(note.properties["version"]),
                    "updated": note.properties["updated"], "verification": note.properties["verification_status"],
                    "sources": note.properties["source_refs"], "path": note.relative, "sha256": note.sha256}
                   for note in notes.values()
                   if query in f'{note.properties["title"]}\n{note.body}'.casefold()]
        print(json.dumps(results, ensure_ascii=False, indent=2))
    except (OSError, VaultError) as error:
        print(f"共有記憶を確認できない: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
