// Only Core's local operator can register a preview. Neither file contents nor
// absolute paths belong in the shared ledger or the management API.
import {createHash,randomUUID} from "node:crypto";
import type {DatabaseSync} from "node:sqlite";
import {isDeepStrictEqual} from "node:util";
import {decideTransfer,resumeTransfer,transferState} from "./transferLedger.ts";
import type {WorkContinuity} from "./workContinuity.ts";
import type {previewResume} from "./task3Resume.ts";

export const reviewSchema=`
CREATE TABLE IF NOT EXISTS transfer_reviews(
  taskId TEXT PRIMARY KEY, version INTEGER NOT NULL, ticket TEXT UNIQUE NOT NULL,
  expires INTEGER NOT NULL, approval TEXT NOT NULL, result TEXT NOT NULL, metadata TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS transfer_decisions(
  proof TEXT PRIMARY KEY, ticket TEXT UNIQUE NOT NULL, body TEXT NOT NULL
) STRICT;`;

function check(ok:unknown):asserts ok {if(!ok)throw Error("Transfer review changed");}
const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
const digest=(s:unknown)=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
function grant(db:DatabaseSync,task:string,version:number){
  return db.prepare("SELECT expires FROM transfer_approvals WHERE taskId=? AND version=? AND expires>?")
    .get(task,version,Date.now());
}

export function stageReview(db:DatabaseSync,preview:Awaited<ReturnType<typeof previewResume>>){
  const {approval,summary:s}=preview;
  check(db.isTransaction && sha(JSON.stringify(s))===approval && digest(s.result) &&
    Number.isSafeInteger(s.expires) && s.expires>Date.now());
  const r=transferState(db,s.task);
  check(r && r.phase==="received" && !grant(db,s.task,r.version));
  const remote=resumeTransfer(db,s.task,r.evidence,{action:"preview"});
  const {pin,target,baseSha,allowedPaths}=r.scope;
  check(s.task===pin.taskId && s.config===pin.config && s.revision===pin.revision &&
    s.base===baseSha && isDeepStrictEqual(s.host,target) && isDeepStrictEqual(s.remote,remote));
  const {path,id,expected,replaceWith}=s.step;
  check(remote.next?.id===id && typeof path==="string" && /^[a-zA-Z0-9_./-]{1,512}$/.test(path) &&
    path.split("/").every(p=>p && p!=="." && p!=="..") &&
    allowedPaths.some(p=>path===p||path.startsWith(p+"/")) && typeof expected==="string");
  if(replaceWith===undefined)check(s.result===r.current);
  else check(remote.next.access==="workspace-write" && typeof replaceWith==="string" &&
    replaceWith!==expected && s.result!==r.current);
  const metadata={path,before:sha(expected),after:replaceWith===undefined?null:sha(replaceWith)};
  const ticket=randomUUID(),expires=Math.min(Date.now()+300000,s.expires);
  db.prepare("INSERT OR REPLACE INTO transfer_reviews VALUES(?,?,?,?,?,?,?)")
    .run(s.task,r.version,ticket,expires,approval,s.result,JSON.stringify(metadata));
  return {taskId:s.task,version:r.version,ticket,expires};
}

export function reviewStatus(db:DatabaseSync,taskId:string,authority:string){
  const r=transferState(db,taskId);
  if(!r || r.scope.pin.authority!==authority)return;
  const {version,phase,steps,cursor,scope}=r;
  const status={version,phase,from:r.owner,to:scope.target,completed:steps.slice(0,cursor).map(s=>s.id),
    next:steps[cursor]?.id??null,checkpoint:r.current};
  if(phase!=="received"||!r.initial)return status;
  const active=grant(db,taskId,version);
  if(active)return {...status,authorizedUntil:Number(active.expires)};
  const pending=db.prepare("SELECT ticket,expires,metadata FROM transfer_reviews WHERE taskId=? AND version=? AND expires>?")
    .get(taskId,version,Date.now());
  if(!pending)return status;
  const {path,before,after}=JSON.parse(String(pending.metadata));
  return {...status,review:{path,before,after,ticket:pending.ticket,expires:pending.expires}};
}

export function authorizeReview(db:DatabaseSync,core:WorkContinuity,authority:string,
    input:{taskId:string;version:number;ticket:string;approval:string}){
  const {taskId,version,ticket,approval}=input;
  const r=transferState(db,taskId);
  check(db.isTransaction && r && r.scope.pin.authority===authority && r.version===version && r.phase==="received");
  const pending=db.prepare("SELECT * FROM transfer_reviews WHERE taskId=? AND version=? AND ticket=? AND approval=?")
    .get(taskId,version,ticket,approval);
  check(pending && Number(pending.expires)>Date.now());
  const remote=resumeTransfer(db,taskId,r.evidence,{action:"preview"});
  const result=String(pending.result);
  const body=JSON.stringify({action:"resume-once",channel:"management",at:Date.now(),taskId,version,ticket,
    approval,result,authority,draft:r.scope.pin.draftId,target:r.scope.target,remote,metadata:JSON.parse(String(pending.metadata))});
  const proof=sha(body);
  decideTransfer(db,core,{action:"approve",taskId,version,approval,result,proof});
  db.prepare("UPDATE transfer_approvals SET expires=min(expires,?) WHERE taskId=? AND version=?")
    .run(pending.expires,taskId,version);
  db.prepare("INSERT INTO transfer_decisions VALUES(?,?,?)").run(proof,ticket,body);
  db.prepare("DELETE FROM transfer_reviews WHERE ticket=?").run(ticket);
  return {taskId,version,expires:pending.expires};
}
