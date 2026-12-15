import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { MASTER_CONVERSATION_INVENTORY_HELPER_SHA256 } from "./masterConversationInventory.ts";
import { masterStorageChildEnv, masterStorageHelperSources } from "./masterStorageGuard.ts";
import { RUNTIME_JOURNAL_INVENTORY_HELPER_SHA256 } from "./runtimeJournalInventory.ts";
import type { MasterConversationResult } from "./masterConversations.ts";

const schema = "negi-archive-read-session/1", sha = /^[a-f0-9]{64}$/;
const helpers = [
  ["negi_backup_archive", "202b8d130cef4c2066aafa994e602362fe414ca0a0317fc9cc52857b4b4b5b05"],
  ["negi_master_conversation_inventory", MASTER_CONVERSATION_INVENTORY_HELPER_SHA256],
  ["negi_runtime_inventory", RUNTIME_JOURNAL_INVENTORY_HELPER_SHA256],
  ["negi_archive_history", "4e1c82afe9ee896e8e1a7f20f1b8121552b2fc60b43b143ce36425b44d96efc3"],
  ["negi_archive_runtime", "8b35e40642e2f56f8de1f1202ab20eb44e5f6a553754bfae233a46449b874926"],
  ["negi_archive_read_session", "0febd942eb451a0fe9d6de41d929dacc1b824fcc0f6df22c599f9333a84e8262"],
] as const;
const bootstrap = `import json,sys,types
rows=json.loads(sys.stdin.buffer.readline(1000001))
for row in rows:
    module=sys.modules["__main__"] if row["name"]=="negi_archive_read_session" else types.ModuleType(row["name"])
    module.__file__=row["filename"]
    sys.modules[row["name"]]=module
    exec(compile(row["source"],row["filename"],"exec"),module.__dict__)
`;

export interface ArchiveFileInfo { kind:"file"|"directory";size:number|null;sha256:string|null }
export interface ArchivedConversationEvidence {
  status:"authenticated_indexed"|"held_legacy_storage"|"held_pending_storage"|"missing";
  conversation:MasterConversationResult|null;head:{seq:number;sha256:string}|null;
}
export interface ArchivedRuntimeMetadata {
  status:"authenticated_indexed"|"held_legacy_storage"|"held_missing_storage"|"held_pending_storage";
  context:{turnRoot:string;schedulerPath:string};head:{seq:number;sha256:string}|null;
  schedulerSha256:string|null;schedulerBytes:number;missingCount:number;stagePending:boolean;schedulerMaterialized:boolean;
}
export interface ArchivedRuntimeBytes extends ArchivedRuntimeMetadata { bytes:Buffer }
const runtimeChunkLimit = 8_000_000;
/** Strict transport boundary. Original HMAC/index verification belongs to the
 * trusted child; the parent also binds every chunk to the same registration. */
export function decodeArchivedRuntimeChunk(value:unknown,context:ArchivedRuntimeMetadata["context"],offset:number,limit:number,
  previous?:ArchivedRuntimeMetadata):{metadata:ArchivedRuntimeMetadata;bytes:Buffer} {
  check(Number.isSafeInteger(offset)&&offset>=0&&offset<=64_000_000&&Number.isSafeInteger(limit)&&limit>=1&&limit<=runtimeChunkLimit,"runtime request bounds");
  const row=value as ArchivedRuntimeMetadata&{offset:number;base64:string};
  check(row&&Object.keys(row).sort().join()==="base64,context,head,missingCount,offset,schedulerBytes,schedulerMaterialized,schedulerSha256,stagePending,status"&&
    ["authenticated_indexed","held_legacy_storage","held_missing_storage","held_pending_storage"].includes(row.status)&&
    row.context&&Object.keys(row.context).sort().join()==="schedulerPath,turnRoot"&&isDeepStrictEqual(row.context,context)&&
    row.offset===offset&&Number.isSafeInteger(row.schedulerBytes)&&row.schedulerBytes>=offset&&row.schedulerBytes<=64_000_000&&
    Number.isSafeInteger(row.missingCount)&&row.missingCount>=0&&row.missingCount<=50_001&&
    typeof row.stagePending==="boolean"&&typeof row.schedulerMaterialized==="boolean"&&typeof row.base64==="string"&&row.base64.length<=Math.ceil(limit/3)*4,"runtime chunk fields invalid");
  const {offset:ignoredOffset,base64,...metadata}=row;
  if(row.status==="held_legacy_storage"||row.status==="held_missing_storage") {
    check(row.head===null&&row.schedulerSha256===null&&row.schedulerBytes===0&&row.missingCount===0&&!row.stagePending&&!row.schedulerMaterialized,"unverified runtime result invalid");
  } else {
    check(row.head&&Object.keys(row.head).sort().join()==="seq,sha256"&&Number.isSafeInteger(row.head.seq)&&row.head.seq>=1&&row.head.seq<=100_000&&
      typeof row.head.sha256==="string"&&sha.test(row.head.sha256)&&typeof row.schedulerSha256==="string"&&sha.test(row.schedulerSha256)&&
      (row.schedulerMaterialized||row.missingCount>0)&&
      (row.status==="authenticated_indexed"?row.missingCount===0&&!row.stagePending&&row.schedulerMaterialized:row.missingCount>0||row.stagePending),"indexed runtime result invalid");
  }
  check(!previous||isDeepStrictEqual(metadata,previous),"runtime metadata changed between chunks");
  const bytes=Buffer.from(base64,"base64");
  check(bytes.toString("base64")===base64&&bytes.length===Math.min(limit,row.schedulerBytes-offset),"runtime chunk bytes invalid");
  return {metadata:structuredClone(metadata),bytes};
}
export interface ReadOnlyArchive {
  readonly units:ReadonlyArray<Readonly<{ id:string;logicalRoot:string }>>;
  readonly canExecute:false;readonly canApply:false;readonly canRollback:false;
  assertActive():void;
  readFile(logicalPath:string,limit:number):Promise<Buffer>;
  readArtifact(root:string,reference:string,limit?:number):Promise<Buffer>;
  names(logicalDirectory:string):Promise<string[]>;
  stat(logicalPath:string):Promise<ArchiveFileInfo|null>;
  /** Compares the manifest's original native file identity, never the copy. */
  assertOriginalFileIdentity?(logicalPath:string,identity:{dev:string;ino:string}):Promise<void>;
  assertOriginalDirectoryIdentity?(logicalPath:string,identity:{dev:string;ino:string}):Promise<void>;
  readConversation(masterId:string,requestId:string):Promise<ArchivedConversationEvidence>;
  /** Optional for older trusted test/composition readers; absence stays held. */
  readRuntime?():Promise<ArchivedRuntimeBytes>;
}
function check(value:unknown,reason:string):asserts value { if(!value)throw Error("Archive read session: "+reason); }
function logical(path:string) {
  check(typeof path==="string"&&isAbsolute(path)&&path===resolve(path)&&path.length<=2200&&!/[\0\r\n]/.test(path),"logical path invalid");
}

/** Trusted host validators only. The child holds every archived native object
 * until the callback ends and the complete closing verification succeeds.
 * No writer or live authority is exposed; an escaped reader expires. */
export async function withReadOnlyArchive<T>(archive:string,digest:string,operation:(snapshot:ReadOnlyArchive)=>Promise<T>,timeoutMs=120_000):Promise<T> {
  check(sha.test(digest)&&typeof operation==="function"&&Number.isSafeInteger(timeoutMs)&&timeoutMs>=1000&&timeoutMs<=300_000,"initial request invalid");
  logical(archive);
  let filename=fileURLToPath(new URL("../../../scripts/negi_archive_read_session.py",import.meta.url));
  try{await lstat(filename);}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;
    filename=fileURLToPath(new URL("../../../../scripts/negi_archive_read_session.py",import.meta.url));}
  const directory=dirname(filename),sources:Array<{name:string;filename:string;source:string}>=[...await masterStorageHelperSources(directory)];
  for(const [name,hash] of helpers){
    const path=join(directory,name+".py"),info=await lstat(path),source=(await readFile(path,"utf8")).replace(/\r\n/g,"\n");
    check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size<=300_000&&createHash("sha256").update(source).digest("hex")===hash,"helper changed");
    sources.push({name,filename:path,source});
  }
  const input=JSON.stringify(sources)+"\n"+JSON.stringify({archive,sha256:digest})+"\n";
  check(Buffer.byteLength(input)<=1_000_000,"bootstrap capacity");
  const child=spawn("python",["-I","-B","-c",bootstrap],{windowsHide:true,stdio:["pipe","pipe","pipe"],env:masterStorageChildEnv()});
  let pending:{id:number;action:string;resolve:(value:unknown)=>void;reject:(error:Error)=>void}|null=null;
  let sequence=0,buffer="",stderr="",failure:Error|null=null,active=true,closing=false;
  let rejectFailure:(error:Error)=>void=()=>{};
  const failed=new Promise<never>((_,reject)=>{rejectFailure=reject;});failed.catch(()=>{});
  const fail=(error:Error)=>{if(failure)return;failure=error;active=false;pending?.reject(error);pending=null;rejectFailure(error);child.kill();};
  const exited=new Promise<void>((accept,reject)=>{
    child.once("close",code=>{
      clearTimeout(timer);
      if(!failure&&(code!==0||!closing||pending||buffer))fail(Error(stderr.trim()||"Archive read session: unexpected child close"));
      if(failure)reject(failure);else accept();
    });
  });exited.catch(()=>{});
  const timer=setTimeout(()=>fail(Error("Archive read session: deadline exceeded; read held")),timeoutMs);
  child.stdout.setEncoding("utf8");child.stderr.setEncoding("utf8");
  child.on("error",error=>fail(error));child.stdin.on("error",error=>fail(error));
  child.stderr.on("data",(chunk:string)=>{stderr=(stderr+chunk).slice(-1000);});
  child.stdout.on("data",(chunk:string)=>{
    try{
      buffer+=chunk;
      let end:number;
      while((end=buffer.indexOf("\n"))>=0){
        const frame=buffer.slice(0,end);buffer=buffer.slice(end+1);
        check(Buffer.byteLength(frame)<=14_000_000,"response capacity");
        const row=JSON.parse(frame) as {schema:string;id:number;action:string;value:unknown};
        check(JSON.stringify(row)===frame&&Object.keys(row).sort().join()==="action,id,schema,value"&&row.schema===schema&&
          pending&&row.id===pending.id&&row.action===pending.action,"response frame invalid");
        const waiter=pending;pending=null;waiter.resolve(row.value);
      }
      check(Buffer.byteLength(buffer)<=14_000_000,"response capacity");
    }catch(error){fail(error instanceof Error?error:Error("Archive read session: response invalid"));}
  });
  const wait=(id:number,action:string)=>new Promise<unknown>((accept,reject)=>{
    check(!pending&&!failure,"request overlap or expired session");pending={id,action,resolve:accept,reject};
  });
  const ready=wait(0,"ready");child.stdin.write(input);
  let queue:Promise<unknown>=Promise.resolve();
  const request=(action:string,path?:string,limit?:number,extra:Record<string,string|number|{dev:string;ino:string}>={})=>{
    if(!active||closing||failure)return Promise.reject(Error("Archive read session: reader expired"));
    const next=queue.then(()=>{
      check(!failure,"session failed");
      const id=++sequence,result=wait(id,action),row={id,action,...path===undefined?{}:{path},...limit===undefined?{}:{limit},...extra};
      const bytes=JSON.stringify(row)+"\n";check(Buffer.byteLength(bytes)<=24_000,"request capacity");child.stdin.write(bytes);return result;
    });
    queue=next;next.catch(()=>{});return next;
  };
  let result:T|undefined,primary:unknown,hasPrimary=false;
  try{
    const raw=await Promise.race([ready,failed]) as {sha256:string;units:Array<{id:string;logicalRoot:string}>;canExecute:false;canApply:false;canRollback:false};
    check(raw&&Object.keys(raw).sort().join()==="canApply,canExecute,canRollback,sha256,units"&&raw.sha256===digest&&
      raw.canExecute===false&&raw.canApply===false&&raw.canRollback===false&&Array.isArray(raw.units)&&raw.units.length>=1&&raw.units.length<=64&&
      raw.units[0]?.id==="setup"&&new Set(raw.units.map(unit=>unit.id)).size===raw.units.length,"ready result invalid");
    for(const unit of raw.units){check(Object.keys(unit).sort().join()==="id,logicalRoot"&&/^(setup|vault-[0-9]{3})$/.test(unit.id),"unit invalid");logical(unit.logicalRoot);}
    const assertOriginalIdentity=async(action:"identity"|"directory-identity",path:string,identity:{dev:string;ino:string})=>{
      snapshot.assertActive();logical(path);
      check(identity&&Object.keys(identity).sort().join()==="dev,ino"&&Object.values(identity).every(value=>typeof value==="string"&&
        /^(?:0|[1-9][0-9]{0,19})$/.test(value)&&BigInt(value)<=18_446_744_073_709_551_615n),"original identity fields invalid");
      const value=await request(action,path,undefined,{identity}) as {matches:true};
      check(value&&Object.keys(value).join()==="matches"&&value.matches===true,"original identity differs");snapshot.assertActive();
    };
    const snapshot:ReadOnlyArchive=Object.freeze({
      units:Object.freeze(raw.units.map(unit=>Object.freeze({...unit}))),canExecute:false as const,canApply:false as const,canRollback:false as const,
      assertActive(){check(active&&!closing&&!failure,"reader expired");},
      async readFile(path:string,limit:number){
        snapshot.assertActive();
        logical(path);check(Number.isSafeInteger(limit)&&limit>=1&&limit<=10_000_000,"read bound invalid");
        const value=await request("read",path,limit) as {base64:string;bytes:number;sha256:string};
        check(value&&Object.keys(value).sort().join()==="base64,bytes,sha256"&&typeof value.base64==="string"&&
          Number.isSafeInteger(value.bytes)&&value.bytes>=0&&value.bytes<=limit&&sha.test(value.sha256),"read result invalid");
        const bytes=Buffer.from(value.base64,"base64");
        check(bytes.toString("base64")===value.base64&&bytes.length===value.bytes&&createHash("sha256").update(bytes).digest("hex")===value.sha256,"read digest invalid");return bytes;
      },
      async readArtifact(root:string,reference:string,limit=2_000_000){
        snapshot.assertActive();
        logical(root);check(typeof reference==="string","artifact reference invalid");
        const at=reference.lastIndexOf("#sha256="),path=reference.slice(0,at),expected=reference.slice(at+8);logical(path);
        const rel=relative(root,path);check(at>0&&sha.test(expected)&&rel&&!rel.startsWith("..")&&!isAbsolute(rel),"artifact outside logical root");
        const bytes=await snapshot.readFile(path,limit);check(createHash("sha256").update(bytes).digest("hex")===expected,"artifact digest differs");return bytes;
      },
      async names(path:string){
        snapshot.assertActive();
        logical(path);const names=await request("names",path);
        check(Array.isArray(names)&&names.length<=20_000&&names.every(name=>typeof name==="string"&&name.length>0&&
          name!=="."&&name!==".."&&!/[\\/\0\r\n]/.test(name))&&new Set(names).size===names.length,"directory result invalid");return names as string[];
      },
      async readConversation(masterId:string,requestId:string){
        snapshot.assertActive();
        check(/^[a-zA-Z0-9_-]{1,100}$/.test(masterId)&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId),"conversation identity invalid");
        const value=await request("conversation",undefined,undefined,{masterId,requestId}) as ArchivedConversationEvidence;
        check(value&&Object.keys(value).sort().join()==="conversation,head,status"&&
          ["authenticated_indexed","held_legacy_storage","held_pending_storage","missing"].includes(value.status)&&
          (value.head===null||Object.keys(value.head).sort().join()==="seq,sha256"&&Number.isSafeInteger(value.head.seq)&&value.head.seq>=0&&sha.test(value.head.sha256))&&
          (value.conversation===null||Object.keys(value.conversation).sort().join()==="identity,reason,request,stage"&&
            value.conversation.request?.masterId===masterId&&value.conversation.request.requestId===requestId)&&
          (value.status!=="authenticated_indexed"||value.conversation!==null&&value.head!==null),"conversation result invalid");
        return value;
      },
      async readRuntime(){
        snapshot.assertActive();
        const setup=raw.units[0].logicalRoot,context={turnRoot:join(setup,"task-state","master-turns"),schedulerPath:join(setup,"scheduler.jsonl")};
        const pieces:Buffer[]=[];let offset=0,metadata:ArchivedRuntimeMetadata|undefined;
        do {
          snapshot.assertActive();
          const value=await request("runtime",undefined,undefined,{offset,limit:runtimeChunkLimit});
          const decoded=decodeArchivedRuntimeChunk(value,context,offset,runtimeChunkLimit,metadata);
          metadata=decoded.metadata;pieces.push(decoded.bytes);offset+=decoded.bytes.length;
        } while(offset<metadata.schedulerBytes);
        snapshot.assertActive();const bytes=Buffer.concat(pieces,metadata.schedulerBytes);
        check(metadata.schedulerSha256===null?bytes.length===0:createHash("sha256").update(bytes).digest("hex")===metadata.schedulerSha256,"runtime scheduler digest invalid");
        return {...metadata,bytes};
      },
      async stat(path:string){
        snapshot.assertActive();
        logical(path);const info=await request("stat",path) as ArchiveFileInfo|null;
        check(info===null||info&&Object.keys(info).sort().join()==="kind,sha256,size"&&
          (info.kind==="directory"?info.size===null&&info.sha256===null:info.kind==="file"&&Number.isSafeInteger(info.size)&&info.size!>=0&&info.size!<=1_500_000_000&&typeof info.sha256==="string"&&sha.test(info.sha256)),"stat result invalid");return info;
      },
      assertOriginalFileIdentity:(path:string,identity:{dev:string;ino:string})=>assertOriginalIdentity("identity",path,identity),
      assertOriginalDirectoryIdentity:(path:string,identity:{dev:string;ino:string})=>assertOriginalIdentity("directory-identity",path,identity),
    });
    result=await Promise.race([operation(snapshot),failed]);
  }catch(error){primary=error;hasPrimary=true;}
  active=false;closing=true;
  try{
    await queue;
    if(!failure){const id=++sequence,closed=wait(id,"close");child.stdin.end(JSON.stringify({id,action:"close"})+"\n");
      const value=await Promise.race([closed,failed]) as {closed:true};check(value&&Object.keys(value).join()==="closed"&&value.closed===true,"closing result invalid");}
    await exited;
  }catch(error){fail(error instanceof Error?error:Error("Archive read session: closing failed"));await exited.catch(()=>{});if(!hasPrimary){primary=error;hasPrimary=true;}}
  if(hasPrimary)throw primary;
  check(!failure,"closing verification failed");return result as T;
}
