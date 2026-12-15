import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MASTER_CONVERSATION_INVENTORY_HELPER_SHA256 } from "./masterConversationInventory.ts";
import { masterStorageChildEnv, masterStorageHelperSources } from "./masterStorageGuard.ts";
import { RUNTIME_JOURNAL_INVENTORY_HELPER_SHA256 } from "./runtimeJournalInventory.ts";
import { readRestoredSettings } from "./storageBackupArchive.ts";
import { isVersionedTaskCorrectionRestoreWork, reduceScheduler, type SchedulerEvent, type SchedulerSnapshot } from "./scheduler.ts";

const helpers = [
  ["negi_backup_archive", "202b8d130cef4c2066aafa994e602362fe414ca0a0317fc9cc52857b4b4b5b05"],
  ["negi_master_conversation_inventory", MASTER_CONVERSATION_INVENTORY_HELPER_SHA256],
  ["negi_runtime_inventory", RUNTIME_JOURNAL_INVENTORY_HELPER_SHA256],
  ["negi_archive_history", "4e1c82afe9ee896e8e1a7f20f1b8121552b2fc60b43b143ce36425b44d96efc3"],
] as const;
interface Page<T> { total:number;offset:number;items:T[] }
export interface ArchivedConversation {
  masterId:string;state:"clean"|"pending";head:{seq:number;sha256:string};ownerRetained:boolean;
  ownerStatus:"none"|"authenticated"|"unverified";
  current:Record<string,unknown>|null;operationCount:number;missingCount:number;missingOffset:number;missing:string[];
}
export interface ArchivedTurn {
  workId:string;artifactRoot:string;request:Record<string,unknown>;dispatch:Record<string,unknown>|null;notSent:Record<string,unknown>|null;
  provider:Record<string,unknown>|null;outcome:Record<string,unknown>|null;
  missing:string[];state:"pending"|"recorded"|"cancelled"|"not_sent";materialized:boolean;schedulerStatus:string;
  requestSha256:string;outcomeSha256:string|null;notSentSha256:string|null;
}
export interface ArchiveConversationHistory {
  schema:"negi-archive-history/1";mode:"archive_only";sha256:string;
  canExecute:false;canApply:false;canRollback:false;
  runtime:{head:{seq:number;sha256:string};state:"clean"|"pending";missing:string[];missingCount:number;missingOffset:number;
    schedulerSha256:string;schedulerBytes:number;schedulerMaterialized:boolean;
    semanticState:"verified"|"held_v2_revision"|"held_scheduler_correction_restore_authority"};
  conversations:Page<ArchivedConversation>;
  operations:Page<{masterId:string;record:Record<string,unknown>;materialized:boolean;state:"pending"|"recorded"}>;
  turns:Page<ArchivedTurn>;
}
const bootstrap=`import json,sys,types
rows=json.loads(sys.stdin.buffer.readline(1000001))
for row in rows:
    module=sys.modules["__main__"] if row["name"]=="negi_archive_history" else types.ModuleType(row["name"])
    module.__file__=row["filename"]
    sys.modules[row["name"]]=module
    exec(compile(row["source"],row["filename"],"exec"),module.__dict__)
`;

/** Replay only authenticated snapshot bytes. Never open a live scheduler or
 * invent a Task/revision verifier. Missing V2 revision authority holds derived
 * terminal status while authenticated conversation and artifact history stays readable. */
interface TurnBinding {
  workId:string;masterId:string;cwdSha256:string;requestSha256:string;outcomeSha256:string|null;notSentSha256:string|null;
  outcomeStatus:"completed"|"failed"|"interrupted"|null;dispatch:boolean;provider:boolean;notSent:boolean;materialized:boolean;
}
function bindScheduler(row:ArchiveConversationHistory,encoded:string,bindings:TurnBinding[],turnRoot:string):void{
  if(typeof encoded!=="string"||encoded.length>85_333_336)throw Error("Archive scheduler capacity");
  const raw=Buffer.from(encoded,"base64"),data=raw.toString("utf8");
  if(raw.toString("base64")!==encoded||raw.length!==row.runtime.schedulerBytes||raw.length>64_000_000||
    !Buffer.from(data,"utf8").equals(raw)||data&&!data.endsWith("\n")||
    createHash("sha256").update(raw).digest("hex")!==row.runtime.schedulerSha256)throw Error("Archive scheduler snapshot invalid");
  if(!Array.isArray(bindings)||bindings.length!==row.turns.total||bindings.length>10_000||
    Buffer.byteLength(JSON.stringify(bindings))>20_000_000||typeof turnRoot!=="string")throw Error("Archive turn binding capacity");
  let state:SchedulerSnapshot|null=null,count=0,revisionHeld=false,correctionRestoreHeld=false;const keys=new Set<string>();
  for(const line of data.split("\n")){
    if(!line)continue;
    const event=JSON.parse(line) as SchedulerEvent;
    if(++count>100_000||keys.has(event.key))throw Error("Archive scheduler event capacity/key");
    if("schema" in event&&event.schema==="negi-scheduler-event/2"&&
      ["revalidate","abandon_revision_candidate"].includes(event.action.type))revisionHeld=true;
    state=reduceScheduler(state,event);
    if(state.entries.some(entry=>isVersionedTaskCorrectionRestoreWork(entry.work)))correctionRestoreHeld=true;
    keys.add(event.key);
  }
  const workIds=new Set(bindings.map(item=>item.workId)),entries=new Map(state?.entries.map(entry=>[entry.work.id,entry]));
  if(workIds.size!==bindings.length)throw Error("Archive duplicate turn binding");
  for(const entry of entries.values())if((entry.work.masterOwner!==undefined||
    /^master-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(entry.work.id)&&entry.work.role==="astra"&&entry.work.checkoutMode==="read")&&
    !workIds.has(entry.work.id))throw Error("Archive scheduler has orphan Master work");
  const results=new Map<string,Pick<ArchivedTurn,"state"|"schedulerStatus"|"materialized">>();
  for(const turn of bindings){
    const entry=entries.get(turn.workId),result:Pick<ArchivedTurn,"state"|"schedulerStatus"|"materialized">={
      schedulerStatus:entry?.status??"unregistered",materialized:turn.materialized&&row.runtime.schedulerMaterialized,state:"pending"};
    results.set(turn.workId,result);
    if(!entry){
      if(turn.dispatch||turn.provider||turn.outcomeStatus||turn.notSent)throw Error("Archive turn lacks scheduler registration");
      continue;
    }
    if(entry.work.role!=="astra"||entry.work.checkoutMode!=="read"||createHash("sha256").update(entry.work.checkout).digest("hex")!==turn.cwdSha256||
      entry.work.masterOwner&&(entry.work.masterOwner.masterId!==turn.masterId||entry.work.masterOwner.requestSha256!==turn.requestSha256))
      throw Error("Archive scheduler turn owner differs");
    if((turn.dispatch||turn.provider||turn.outcomeStatus||turn.notSent)&&(!entry.claimKey||
      !["running","needs_reconciliation","verified","failed"].includes(entry.status)))throw Error("Archive dispatch before scheduler claim");
    if(entry.status==="cancelled"){
      if(turn.dispatch||turn.provider||turn.outcomeStatus||turn.notSent||entry.claimKey!==null||entry.evidenceRef!==null)
        throw Error("Archive cancelled turn has dispatch evidence");
      if(result.materialized&&!revisionHeld)result.state="cancelled";
    }else if(turn.notSent){
      if(entry.status==="running"||entry.status==="needs_reconciliation")continue;
      if(entry.status!=="failed"||!entry.claimKey||entry.evidenceRef!==join(turnRoot,turn.workId,"not-sent.json")+"#sha256="+turn.notSentSha256)
        throw Error("Archive unsent scheduler evidence differs");
      if(result.materialized&&!revisionHeld)result.state="not_sent";
    }else if(turn.outcomeStatus){
      if(entry.status==="running"||entry.status==="needs_reconciliation")continue;
      if(!turn.dispatch||!turn.provider||!entry.claimKey||entry.status!==(turn.outcomeStatus==="completed"?"verified":"failed")||
        entry.evidenceRef!==join(turnRoot,turn.workId,"outcome.json")+"#sha256="+turn.outcomeSha256)
        throw Error("Archive terminal scheduler evidence differs");
      if(result.materialized&&!revisionHeld)result.state="recorded";
    }else if(["verified","failed"].includes(entry.status))throw Error("Archive scheduler terminal evidence missing");
  }
  row.runtime.semanticState=correctionRestoreHeld?"held_scheduler_correction_restore_authority":revisionHeld?"held_v2_revision":"verified";
  if(revisionHeld||correctionRestoreHeld)row.runtime.state="pending";
  for(const turn of row.turns.items){const result=results.get(turn.workId);if(!result)throw Error("Archive turn projection missing");Object.assign(turn,result);}
}

/** Only archive history. Never construct a live Task/provider/storage writer. */
export async function readArchiveConversations(archive:string,sha256:string,offset=0,limit=3,missingOffset=0):Promise<ArchiveConversationHistory>{
  if(!/^[0-9a-f]{64}$/.test(sha256)||!Number.isSafeInteger(offset)||offset<0||offset>50000||
    !Number.isSafeInteger(missingOffset)||missingOffset<0||missingOffset>100000||
    !Number.isSafeInteger(limit)||limit<1||limit>3)throw Error("Archive history page invalid");
  // Authenticate original setup/config history before interpreting its fixed
  // saved-storage namespace; missing keys stay missing.
  await readRestoredSettings(archive,sha256);
  let filename=fileURLToPath(new URL("../../../scripts/negi_archive_history.py",import.meta.url));
  try{await lstat(filename);}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;
    filename=fileURLToPath(new URL("../../../../scripts/negi_archive_history.py",import.meta.url));}
  const directory=dirname(filename),sources:Array<{name:string;filename:string;source:string}>=[...await masterStorageHelperSources(directory)];
  for(const [name,hash] of helpers){
    const path=join(directory,name+".py"),info=await lstat(path),source=(await readFile(path,"utf8")).replace(/\r\n/g,"\n");
    if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>300000||createHash("sha256").update(source).digest("hex")!==hash)
      throw Error("Archive history helper changed");
    sources.push({name,filename:path,source});
  }
  const input=JSON.stringify(sources)+"\n"+JSON.stringify({archive,sha256,offset,limit,missingOffset})+"\n";
  if(Buffer.byteLength(input)>1000000)throw Error("Archive history input capacity");
  const output=await new Promise<string>((accept,reject)=>{
    const child=spawn("python",["-I","-B","-c",bootstrap],{windowsHide:true,stdio:["pipe","pipe","pipe"],env:masterStorageChildEnv()});
    let stdout="",stderr="",size=0,failure:Error|null=null;
    child.stdout.setEncoding("utf8");child.stderr.setEncoding("utf8");
    child.stdout.on("data",(chunk:string)=>{size+=Buffer.byteLength(chunk);if(size>120000000){failure=Error("Archive history output capacity");child.kill();}else stdout+=chunk;});
    child.stderr.on("data",(chunk:string)=>{stderr=(stderr+chunk).slice(-2000);});
    child.on("error",error=>{failure=error;});child.stdin.on("error",error=>{failure??=error;});
    child.on("close",code=>{if(failure||code!==0)reject(failure??Error(stderr.trim()||"Archive history held"));else accept(stdout);});
    child.stdin.end(input);
  });
  const row=JSON.parse(output) as ArchiveConversationHistory&{_schedulerBase64?:string;_turnBindings?:TurnBinding[];_turnRoot?:string};
  if(JSON.stringify(row)+"\n"!==output||row.schema!=="negi-archive-history/1"||row.mode!=="archive_only"||row.sha256!==sha256||
    row.canExecute!==false||row.canApply!==false||row.canRollback!==false||
    [row.conversations,row.operations,row.turns].some((page,index)=>!page||!Number.isSafeInteger(page.total)||page.total<0||page.total>(index===1?50000:10000)||
      page.offset!==offset||!Array.isArray(page.items)||page.items.length>limit||page.items.length!==Math.max(0,Math.min(limit,page.total-offset))))
    throw Error("Archive history result invalid");
  bindScheduler(row,row._schedulerBase64!,row._turnBindings!,row._turnRoot!);
  delete row._schedulerBase64;delete row._turnBindings;delete row._turnRoot;
  if(Buffer.byteLength(JSON.stringify(row))>12000000)throw Error("Archive history page capacity");
  return row;
}
