// Scoped authority read inventory. Outside a recovery validation this is a
// no-op. It records successful trusted reads; it grants no filesystem access.
import {AsyncLocalStorage} from "node:async_hooks";
import {createHash} from "node:crypto";
import {isAbsolute,relative,resolve} from "node:path";
export interface RecoveryPhaseEvidence {proofRoot:string;files:string[]}
const inventory=new AsyncLocalStorage<{root:string;files:Map<string,string>;bytes:number}>();
export function recordRecoveryAuthorityRead(path:string,bytes:Buffer) {
 const current=inventory.getStore();if(!current)return;
 const rel=relative(current.root,path);
 if(!isAbsolute(path)||resolve(path)!==path||!rel||rel===".."||rel.startsWith("..\\")||rel.startsWith("../")||isAbsolute(rel))throw Error("Recovery authority read outside proof store");
 const key=path.toLowerCase(),ref=path+"#sha256="+createHash("sha256").update(bytes).digest("hex"),old=current.files.get(key);
 if(old&&old!==ref)throw Error("Recovery authority changed between reads");
 if(!old){current.files.set(key,ref);current.bytes+=bytes.length;}
 if(current.files.size>512||current.bytes>64_000_000)throw Error("Recovery authority read bound exceeded");
}
export async function collectRecoveryAuthorityReads<T>(root:string,operation:()=>Promise<T>):Promise<{value:T;evidence:RecoveryPhaseEvidence}> {
 if(!isAbsolute(root)||resolve(root)!==root)throw Error("Recovery proof root invalid");
 const state={root,files:new Map<string,string>(),bytes:0};
 const value=await inventory.run(state,operation);
 return {value,evidence:{proofRoot:root,files:[...state.files.values()].sort()}};
}
/** Used only for the separate live Git/object check while native pins are held.
 * Proof-store authority reads remain inside the fail-closed inventory. */
export function withoutRecoveryAuthorityReads<T>(operation:()=>Promise<T>):Promise<T> {return inventory.exit(operation);}
