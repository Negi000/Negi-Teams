import { lstat, realpath } from 'node:fs/promises';
import { dirname, win32 } from 'node:path';

export function pathIdentity(value:string) {return value.toLowerCase().replace(/\\$/,'');}
export function pathsOverlap(a:string,b:string) {a=pathIdentity(a);b=pathIdentity(b);return a===b||a.startsWith(b+'\\')||b.startsWith(a+'\\');}
export function assertLocalCanonicalPath(value:unknown):asserts value is string {
  if(typeof value!=='string'||value.length>4096||!value.length||Buffer.from(value).toString()!==value||
    /[\x00-\x1f\x7f<>"|?*\/]/.test(value)||! /^[A-Za-z]:\\/.test(value)||value.includes('\\\\')||win32.normalize(value)!==value)
    throw Error('Account candidate path invalid');
  if(value.slice(3).split('\\').some(part=>part!==''&&(/[. ]$/.test(part)||part.includes(':')||/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part))))
    throw Error('Account candidate path invalid');
}
export type DirectoryIdentity=Readonly<{path:string;identity:string}>;
export async function directoryChain(path:string):Promise<readonly DirectoryIdentity[]> {
  assertLocalCanonicalPath(path);const rows:DirectoryIdentity[]=[];
  for(let current=path,depth=0;;depth++) {
    if(depth>=64)throw Error('Account candidate ancestry too deep');
    const info=await lstat(current,{bigint:true});
    if(!info.isDirectory()||info.isSymbolicLink()||pathIdentity(await realpath(current))!==pathIdentity(current))throw Error('Account candidate directory alias rejected');
    rows.push(Object.freeze({path:current,identity:[info.dev,info.ino,info.mode].join(':')}));
    const parent=dirname(current);if(parent===current)break;current=parent;
  }
  return Object.freeze(rows);
}
export async function assertDirectoryChain(path:string,expected:readonly DirectoryIdentity[]) {
  if(JSON.stringify(await directoryChain(path))!==JSON.stringify(expected))throw Error('Account candidate directory identity changed');
}
