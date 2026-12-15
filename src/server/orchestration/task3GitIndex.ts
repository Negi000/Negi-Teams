// Only the authored v2 snapshot index is supported. Stat-cache fields are hints;
// paths, modes, OIDs, flags and tree caches must still describe the approved base.
// Format: https://git-scm.com/docs/gitformat-index
import { createHash } from "node:crypto";
import type { Task3GitTreeEntry } from "./task3WorktreeGit.ts";

function check(value: unknown, reason: string): asserts value { if (!value) throw Error("Task3 Git index: " + reason); }
const utf8 = (bytes: Buffer) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);

export function task3SnapshotIndexDigest(bytes: Buffer, entries: readonly Task3GitTreeEntry[], trees: ReadonlyMap<string, string>, oidLength: number) {
  const hashBytes = oidLength / 2, algorithm = oidLength === 64 ? "sha256" : "sha1";
  check((oidLength === 40 || oidLength === 64) && bytes.length >= 12 + hashBytes && bytes.length <= 8 * 1024 * 1024, "index size or object format unsupported");
  const end = bytes.length - hashBytes;
  check(bytes.subarray(0, 4).equals(Buffer.from("DIRC")) && bytes.readUInt32BE(4) === 2, "index version unsupported");
  check(createHash(algorithm).update(bytes.subarray(0, end)).digest().equals(bytes.subarray(end)), "index checksum differs");
  const count = bytes.readUInt32BE(8); check(count === entries.length && count <= 10_000, "index entry count differs");
  const expected = new Map(entries.map(row => [row.path, row])), counts = new Map<string, number>([["", entries.length]]);
  for (const entry of entries) {
    const parts = entry.path.split("/"); parts.pop();
    while (parts.length) { const path = parts.join("/"); counts.set(path, (counts.get(path) ?? 0) + 1); parts.pop(); }
  }
  const logical: Task3GitTreeEntry[] = []; let offset = 12, previous: Buffer | undefined;
  for (let index = 0; index < count; index++) {
    const start = offset, fixed = 40 + hashBytes + 2;
    check(start + fixed < end, "index entry truncated");
    const mode = bytes.readUInt32BE(start + 24), oid = bytes.subarray(start + 40, start + 40 + hashBytes).toString("hex");
    const flags = bytes.readUInt16BE(start + 40 + hashBytes);
    check((flags & 0xf000) === 0, "hidden, extended or staged index flags unsupported");
    const terminator = bytes.indexOf(0, start + fixed);
    check(terminator >= start + fixed && terminator < end && terminator - start - fixed <= 4096, "index path exceeds bound");
    const raw = bytes.subarray(start + fixed, terminator), path = utf8(raw), approved = expected.get(path);
    check((flags & 0x0fff) === Math.min(raw.length, 0x0fff) && (!previous || Buffer.compare(previous, raw) < 0), "index path order or length differs");
    check(approved && approved.oid === oid && mode === Number.parseInt(approved.mode, 8), "index differs from approved base");
    expected.delete(path); logical.push({ path, mode: approved.mode, oid }); previous = raw;
    offset = start + Math.ceil((terminator + 1 - start) / 8) * 8;
    check(offset <= end && bytes.subarray(terminator, offset).every(value => value === 0), "index entry padding differs");
  }
  check(expected.size === 0, "index misses approved paths");
  let treeSeen = false;
  while (offset < end) {
    check(offset + 8 <= end, "index extension header truncated");
    const signature = bytes.subarray(offset, offset + 4), size = bytes.readUInt32BE(offset + 4); offset += 8;
    check(signature.equals(Buffer.from("TREE")) && !treeSeen && offset + size <= end, "index extension unsupported"); treeSeen = true;
    const limit = offset + size, seen = new Set<string>(); let nodes = 0;
    const tree = (parent: string, root: boolean, depth: number): void => {
      check(depth <= 64 && ++nodes <= 20_002, "index tree cache exceeds bound");
      const nul = bytes.indexOf(0, offset); check(nul >= offset && nul < limit, "index tree cache name truncated");
      const name = utf8(bytes.subarray(offset, nul)); offset = nul + 1;
      check(root ? name === "" : name.length > 0 && !/[\/\0]/.test(name) && name !== "." && name !== "..", "index tree cache path invalid");
      const path = root ? "" : parent ? parent + "/" + name : name;
      check(trees.has(path) && !seen.has(path), "index tree cache path differs"); seen.add(path);
      const newline = bytes.indexOf(10, offset); check(newline >= offset && newline < limit && newline - offset <= 32, "index tree cache counts truncated");
      const match = /^(-1|0|[1-9][0-9]*) (0|[1-9][0-9]*)$/.exec(bytes.subarray(offset, newline).toString("latin1"));
      check(match, "index tree cache counts invalid"); offset = newline + 1;
      const span = Number(match[1]), children = Number(match[2]);
      check(children <= 10_000 && (span === -1 || span === (counts.get(path) ?? 0)), "index tree cache span differs");
      if (span !== -1) {
        check(offset + hashBytes <= limit && bytes.subarray(offset, offset + hashBytes).toString("hex") === trees.get(path), "index tree cache object differs");
        offset += hashBytes;
      }
      for (let child = 0; child < children; child++) tree(path, false, depth + 1);
    };
    tree("", true, 0); check(offset === limit, "index tree cache has trailing data");
  }
  check(offset === end, "index trailing data differs");
  return createHash("sha256").update(JSON.stringify(logical)).digest("hex");
}
