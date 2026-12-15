import { lstat, readlink, realpath } from "node:fs/promises";
import { win32 } from "node:path";
import { metadataPathIdentity } from "./providerMetadataSnapshot.ts";

type RootBinding = Readonly<{
  subdir: "sessions" | "archived_sessions"; logical: string; physical: string;
  logicalIdentity: string; physicalIdentity: string; linkTarget: string | null;
  ancestry: readonly Readonly<{ path: string; identity: string }>[];
}>;
export type MetadataHomeBinding = Readonly<{ home: string; homeAncestry: readonly Readonly<{ path: string; identity: string }>[]; roots: readonly RootBinding[] }>;
const identity = (stat: { dev: bigint; ino: bigint; mode: bigint }) => [stat.dev, stat.ino, stat.mode].join(":");
const inside = (path: string, root: string) => metadataPathIdentity(path).startsWith(metadataPathIdentity(root) + "/");
const overlaps = (left: string, right: string) => metadataPathIdentity(left) === metadataPathIdentity(right) || inside(left, right) || inside(right, left);
const canonical = (path: string) => typeof path === "string" && !/[\0\r\n]/.test(path) && win32.isAbsolute(path) &&
  metadataPathIdentity(win32.resolve(path)) === metadataPathIdentity(path);
async function ancestry(path: string) {
  const result: Readonly<{ path: string; identity: string }>[] = [];
  for (let current = path, depth = 0; ; depth++) {
    if (depth > 64) throw Error("Metadata managed root ancestry too deep");
    const stat = await lstat(current, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink() || metadataPathIdentity(await realpath(current)) !== metadataPathIdentity(current))
      throw Error("Metadata physical root ancestry alias rejected");
    result.push(Object.freeze({ path: current, identity: identity(stat) }));
    const parent = win32.dirname(current); if (parent === current) break; current = parent;
  }
  return Object.freeze(result);
}

/** Filesystem evidence only. The process factory owns the permitted namespace;
 * a caller-created binding or a successful read cannot admit a provider. */
export async function captureMetadataHomeBinding(home: string, namespace: string, outputs: readonly string[]): Promise<MetadataHomeBinding> {
  if (process.platform !== "win32" || !canonical(home) || !canonical(namespace) ||
      !inside(home, namespace) || outputs.some(path => !canonical(path))) throw Error("Metadata home binding scope invalid");
  const homeAncestry = await ancestry(home);
  const roots: RootBinding[] = [];
  for (const subdir of ["sessions", "archived_sessions"] as const) {
    const logical = win32.join(home, subdir);
    let before;
    try { before = await lstat(logical, { bigint: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    if (!before.isDirectory() && !before.isSymbolicLink()) throw Error("Metadata managed root is not a directory");
    const physical = await realpath(logical);
    if (!inside(physical, namespace) || outputs.some(path => overlaps(physical, path))) throw Error("Metadata managed root escapes its permitted namespace or overlaps output");
    const linkTarget = before.isSymbolicLink() ? win32.resolve(win32.dirname(logical), await readlink(logical)) : null;
    if (linkTarget !== null && metadataPathIdentity(linkTarget) !== metadataPathIdentity(physical)) throw Error("Metadata managed root has an indirect link target");
    const physicalAncestry = await ancestry(physical), physicalIdentity = physicalAncestry[0]!.identity;
    const after = await lstat(logical, { bigint: true });
    if (identity(before) !== identity(after) || (before.isSymbolicLink() && before.ctimeNs !== after.ctimeNs) ||
        metadataPathIdentity(await realpath(logical)) !== metadataPathIdentity(physical))
      throw Error("Metadata logical root changed while binding");
    if (roots.some(root => overlaps(root.physical, physical))) throw Error("Metadata archive roots overlap");
    roots.push(Object.freeze({ subdir, logical, physical, logicalIdentity: identity(after) + (after.isSymbolicLink() ? ":" + after.ctimeNs : ""),
      physicalIdentity, linkTarget, ancestry: physicalAncestry }));
  }
  if (!roots.length) throw Error("Metadata home has no managed history roots");
  if (JSON.stringify(await ancestry(home)) !== JSON.stringify(homeAncestry)) throw Error("Metadata home changed while binding");
  return Object.freeze({ home, homeAncestry, roots: Object.freeze(roots) });
}

export async function assertMetadataHomeBindingUnchanged(binding: MetadataHomeBinding, namespace: string, outputs: readonly string[]): Promise<void> {
  const observed = await captureMetadataHomeBinding(binding.home, namespace, outputs);
  if (JSON.stringify(observed) !== JSON.stringify(binding)) throw Error("Metadata managed home mapping changed during inspection");
}

export function assertMetadataSelectedPathBound(binding: MetadataHomeBinding, selectedPath: string, archived: boolean): void {
  const root = binding.roots.find(item => item.subdir === (archived ? "archived_sessions" : "sessions"));
  if (!root || !canonical(selectedPath) || !inside(selectedPath, root.physical))
    throw Error("Metadata selected history escaped its bound archive root");
}
