// Historical producer metadata, never an executable compiler or Task authority.
// The caller authenticates the enclosing human approval and original artifact.
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { canonicalTaskBindingHash, canonicalTaskBindingJson } from "./taskModelBinding.ts";
import { vaultTaskContextManifest, vaultTaskSourcePath } from "./vaultTaskSourceEvidence.ts";
import type { VaultTaskContract } from "./vaultTaskContract.ts";
import { pythonLexicalCompare, pythonCasefold } from "./vaultNoteBytes.ts";

export type TaskStagingAuthority = { schema:"negi-task-staging-authority/1";epoch:string } |
  { schema:"negi-task-staging-authority/2";epoch:string;inventorySha256:string };
export interface TaskDependencyRow {
  id:string;kind:string;version:number;path:string;sha256:string;project:string;scope:"global"|"project";
  status:string;sensitivity:"local"|"private";required:boolean;dependsOn:string[];taskClasses:string[];
  sourceVersions:string[];sourceRefs:string[];approvalRef:string|null;taskClass:string|null;
  eligible:boolean;lessonApplies:boolean;
}
type PermissionFingerprint={directory:string|null;lessons:Record<string,boolean>};
export interface TaskDependencyInventory {
  schema:"negi-task-dependency-inventory/1";representation:"producer_metadata";
  namespace:{directories:string[];extension:string;parser:string;closure:string};
  task:{id:string;project:string;taskClass:string;role:string;query:string;allowPrivate:boolean;
    excludeOptionalTasks:boolean;requiredIds:string[];historicalKnowledge:boolean};
  bindings:{compilerManifestRef:string;knowledgeProofRef:string|null;knowledgeSelectionRef:string|null};
  currentRows:TaskDependencyRow[];effectiveRows:TaskDependencyRow[];
  closure:VaultTaskContract["sourceNotes"];contextSources:Record<string,unknown>[];
  sourceSha256:string;contextSha256:string;universeDigest:string;closureDigest:string;
  fences:{sourcesBefore:Record<string,string>;sourcesAfter:Record<string,string>;processorBefore:string;processorAfter:string;
    authorityBefore:PermissionFingerprint;authorityAfter:PermissionFingerprint};
}
export const TASK_DEPENDENCY_INVENTORY_LIMIT=400_000;
// Bounded source (2MB), inventory/Knowledge (400KB each), context and envelope.
export const TASK_RETAINED_INVENTORY_OUTPUT_LIMIT=3_000_000;
const directories=["00_System","10_Projects","20_Decisions","30_Patterns","40_Lessons","50_Policies",
  "60_Evaluations","70_Feedback","80_Tasks","85_Derived","90_Archive"];
const sha=/^[a-f0-9]{64}$/,id=/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/;
const hash=(bytes:Buffer|string)=>createHash("sha256").update(bytes).digest("hex");
const same=(a:unknown,b:unknown)=>canonicalTaskBindingJson(a)===canonicalTaskBindingJson(b);
function check(value:unknown,reason:string):asserts value {if(!value)throw Error("Task dependency inventory: "+reason);}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==="object"&&!Array.isArray(value);}
function keys(value:unknown,expected:string){check(object(value)&&Object.keys(value).sort().join()===expected,"fields differ");}
function strings(value:unknown):value is string[]{return Array.isArray(value)&&value.every(v=>typeof v==="string"&&v.length>0&&!v.includes("\0"));}
function notePath(value:unknown):value is string {return vaultTaskSourcePath(value)&&value.endsWith(".md")&&directories.includes(value.split("/")[0]!);}
function eligible(row:TaskDependencyRow,project:string,allowPrivate:boolean){return row.status==="active"&&
  !["85_Derived","90_Archive"].includes(row.path.split("/")[0]!)&&(allowPrivate||row.sensitivity!=="private")&&
  (row.project===project||row.scope==="global");}
function rows(value:unknown,project:string,allowPrivate:boolean):TaskDependencyRow[]{
  check(Array.isArray(value)&&value.length<=20_000,"candidate rows exceed bound");
  const ids=new Set<string>(),paths=new Set<string>();let previous="";
  for(const row of value){
    keys(row,"approvalRef,dependsOn,eligible,id,kind,lessonApplies,path,project,required,scope,sensitivity,sha256,sourceRefs,sourceVersions,status,taskClass,taskClasses,version");
    check(id.test(row.id)&&["Project","Spec","Task","Lesson","Decision","Pattern","Policy","Evaluation","Feedback"].includes(row.kind)&&
      Number.isSafeInteger(row.version)&&row.version>0&&notePath(row.path)&&sha.test(row.sha256)&&
      typeof row.project==="string"&&row.project.length>0&&["global","project"].includes(row.scope)&&
      (row.scope==="global")===(row.project==="global")&&["draft","candidate","active","deprecated"].includes(row.status)&&
      ["local","private"].includes(row.sensitivity)&&typeof row.required==="boolean"&&
      (!row.required||["Spec","Policy","Project"].includes(row.kind))&&strings(row.dependsOn)&&strings(row.taskClasses)&&
      strings(row.sourceVersions)&&strings(row.sourceRefs)&&(row.approvalRef===null||typeof row.approvalRef==="string")&&
      (row.taskClass===null||typeof row.taskClass==="string")&&typeof row.eligible==="boolean"&&typeof row.lessonApplies==="boolean",
      "candidate metadata invalid");
    const key=row.id.toLowerCase(),path=pythonCasefold(row.path);
    check(key>previous&&!ids.has(key)&&!paths.has(path),"candidate order or identity differs");
    const dependsOn=row.dependsOn as string[]; // validated by strings() above
    check(same(dependsOn,[...new Set(dependsOn)].sort(pythonLexicalCompare)),"dependency keys are not canonical");
    check(row.eligible===eligible(row,project,allowPrivate),"candidate eligibility differs");
    previous=key;ids.add(key);paths.add(path);
  }
  return value as TaskDependencyRow[];
}
function permissions(value:unknown):PermissionFingerprint{
  keys(value,"directory,lessons");const row=value as PermissionFingerprint;
  check((row.directory===null||typeof row.directory==="string")&&object(row.lessons)&&
    Object.entries(row.lessons).every(([key,allowed])=>id.test(key)&&key===key.toLowerCase()&&typeof allowed==="boolean"),
    "Knowledge authority fingerprint invalid");return row;
}
export interface TaskDependencyInventoryBindings {
  source:VaultTaskContract;context:Buffer;authority:unknown;taskId:string;project:string;taskClass:string;
  compilerManifestRef:string;knowledgeProofRef?:string;knowledgeSelectionRef?:string;
}

/** Authenticate the pin/producer representation, then recompute the supported
 * metadata closure. Independent parser and Knowledge/compiler meaning remain
 * required. Unknown historical formats are retained as held only by archive. */
export function taskDependencyInventoryEvidence(raw:Buffer,binding:TaskDependencyInventoryBindings,archive=false){
  check(Buffer.isBuffer(raw)&&raw.length>0&&raw.length<=TASK_DEPENDENCY_INVENTORY_LIMIT,"artifact exceeds bound");
  const value:unknown=JSON.parse(raw.toString("utf8"));
  check(Buffer.from(canonicalTaskBindingJson(value)).equals(raw),"original canonical UTF-8 bytes required");
  keys(binding.authority,"epoch,inventorySha256,schema");
  const authority=binding.authority as Extract<TaskStagingAuthority,{schema:"negi-task-staging-authority/2"}>;
  check(authority.schema==="negi-task-staging-authority/2"&&sha.test(authority.epoch)&&authority.inventorySha256===hash(raw),
    "signed staging pin differs");
  if(!object(value)||value.schema!=="negi-task-dependency-inventory/1"){
    check(archive,"unsupported schema");return {status:"held_unknown_schema" as const,sha256:hash(raw)};
  }
  keys(value,"bindings,closure,closureDigest,contextSha256,contextSources,currentRows,effectiveRows,fences,namespace,representation,schema,sourceSha256,task,universeDigest");
  const inventory=value as unknown as TaskDependencyInventory;
  keys(inventory.namespace,"closure,directories,extension,parser");keys(inventory.task,"allowPrivate,excludeOptionalTasks,historicalKnowledge,id,project,query,requiredIds,role,taskClass");
  keys(inventory.bindings,"compilerManifestRef,knowledgeProofRef,knowledgeSelectionRef");
  const {task,bindings,fences}=inventory;
  check(inventory.representation==="producer_metadata"&&task.id===binding.taskId&&task.project===binding.project&&
    task.taskClass===binding.taskClass&&task.role==="sol"&&task.query===binding.source.objective&&task.allowPrivate===false&&
    task.excludeOptionalTasks===true&&typeof task.historicalKnowledge==="boolean"&&same(task.requiredIds,[task.id.toLowerCase()]),
    "original Task or selection policy differs");
  check(bindings.compilerManifestRef===binding.compilerManifestRef&&bindings.knowledgeProofRef===(binding.knowledgeProofRef??null)&&
    bindings.knowledgeSelectionRef===(binding.knowledgeSelectionRef??null),"original compiler or Knowledge binding differs");
  check(inventory.sourceSha256===canonicalTaskBindingHash(binding.source)&&inventory.contextSha256===hash(binding.context)&&
    same(inventory.closure,binding.source.sourceNotes)&&inventory.closureDigest===canonicalTaskBindingHash(inventory.closure)&&
    inventory.universeDigest===canonicalTaskBindingHash({currentRows:inventory.currentRows,effectiveRows:inventory.effectiveRows}),
    "source, context, closure or universe digest differs");
  const manifest=vaultTaskContextManifest(binding.context.toString("utf8"),{...binding.source,taskClass:binding.taskClass},"sol");
  check(same(manifest.sources,inventory.contextSources),"original context inventory differs");
  if(!same(inventory.namespace.directories,directories)||inventory.namespace.extension!==".md"||
    inventory.namespace.parser!=="negi-flat-properties/1"||inventory.namespace.closure!=="negi-required-closure/1"){
    check(archive,"unsupported parser or closure policy");return {status:"held_unknown_policy" as const,sha256:hash(raw)};
  }
  const current=rows(inventory.currentRows,task.project,task.allowPrivate),effective=rows(inventory.effectiveRows,task.project,task.allowPrivate);
  keys(fences,"authorityAfter,authorityBefore,processorAfter,processorBefore,sourcesAfter,sourcesBefore");
  const currentHashes=Object.fromEntries(current.map(row=>[row.path,row.sha256]));
  check(same(currentHashes,fences.sourcesBefore)&&same(fences.sourcesBefore,fences.sourcesAfter)&&
    sha.test(fences.processorBefore)&&fences.processorBefore===fences.processorAfter&&same(fences.authorityBefore,fences.authorityAfter),
    "original capture fence differs");
  const permission=permissions(fences.authorityBefore),lessonKeys=effective.filter(row=>row.kind==="Lesson").map(row=>row.id.toLowerCase()).sort();
  check(same(Object.keys(permission.lessons).sort(),lessonKeys),"Lesson authority universe differs");
  const normalized=(path:string)=>process.platform==="win32"?resolve(path).toLowerCase():resolve(path);
  check(binding.knowledgeProofRef?permission.directory!==null&&normalized(permission.directory)===normalized(dirname(binding.knowledgeProofRef.split("#sha256=")[0]!)):
    permission.directory===null,"original Knowledge authority directory differs");
  const byId=new Map(effective.map(row=>[row.id.toLowerCase(),row]));
  const contextIds=new Set<string>();
  for(const contextSource of inventory.contextSources){
    keys(contextSource,"fidelity,id,kind,path,sha256,version");
    const row=typeof contextSource.id==="string"?byId.get(contextSource.id.toLowerCase()):undefined;
    check(row&&row.eligible&&row.lessonApplies&&!contextIds.has(row.id.toLowerCase())&&
      contextSource.id===row.id&&contextSource.kind===row.kind&&contextSource.version===row.version&&
      contextSource.path===row.path&&contextSource.sha256===row.sha256&&["full","metadata"].includes(String(contextSource.fidelity)),
      "context source differs from effective universe");
    contextIds.add(row.id.toLowerCase());
  }
  for(const row of effective){
    let applies=true;
    if(row.kind==="Lesson"){
      const managed=/^NT-LESSON-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.id)||
        row.approvalRef?.startsWith("user:http-knowledge:")||row.sourceRefs.some(ref=>ref.startsWith("negi-knowledge:"));
      if(permission.directory===null)check(permission.lessons[row.id.toLowerCase()]===!managed,"unmanaged Lesson permission differs");
      if(row.status==="active"&&!permission.lessons[row.id.toLowerCase()])applies=false;
      if(row.taskClasses.length){
        if(!row.taskClasses.includes(task.taskClass))applies=false;
        else if(!task.historicalKnowledge)for(const ref of row.sourceVersions){
          const match=/^([A-Za-z0-9][A-Za-z0-9._-]{2,79})@([1-9][0-9]*):([a-f0-9]{64})$/.exec(ref);
          check(match,"Lesson source-version metadata invalid");const source=byId.get(match[1]!.toLowerCase());
          if(!source||!source.eligible||String(source.version)!==match[2]||source.sha256!==match[3])applies=false;
        }
      }
    }
    check(row.lessonApplies===applies,"Lesson applicability differs");
  }
  const own=byId.get(task.id.toLowerCase());
  check(own&&own.kind==="Task"&&own.path===`80_Tasks/${task.id}.md`&&own.project===task.project&&own.scope==="project"&&
    own.sensitivity==="local"&&own.approvalRef?.startsWith("user:")&&own.sha256===binding.source.sha256,"virtual Task differs");
  const selected=new Set<string>(),pending=[...task.requiredIds,...effective.filter(row=>row.status==="active"&&row.required&&
    (row.project===task.project||row.scope==="global")).map(row=>row.id.toLowerCase())];
  while(pending.length){const key=pending.pop()!;if(selected.has(key))continue;const row=byId.get(key);
    check(row?.eligible&&row.lessonApplies,"required or dependency source missing, inactive or forbidden");
    selected.add(key);pending.push(...row.dependsOn);
  }
  const closure=[...selected].sort().map(key=>{const row=byId.get(key)!;return {id:row.id,kind:row.kind,version:row.version,sha256:row.sha256,path:row.path};});
  check(same(closure,inventory.closure),"complete producer metadata closure differs");
  const epoch=canonicalTaskBindingHash({processor:fences.processorBefore,content:binding.context.toString("utf8"),snapshot:binding.source,
    project:task.project,role:task.role,query:task.query,task_class:task.taskClass,allow_private:task.allowPrivate,
    exclude_optional_tasks:task.excludeOptionalTasks,inventorySha256:hash(raw)});
  check(authority.epoch===epoch,"original inventory epoch differs");
  return {status:"authenticated_producer_metadata" as const,sha256:hash(raw),inventory,closure};
}
