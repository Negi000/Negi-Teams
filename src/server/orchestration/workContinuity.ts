// T3.5 host-only coordination prototype. Never grant a Task3 start, apply a
// patch, or infer process death from a disconnect. No participant RPC here.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { DevelopmentPin } from "./developmentExecution.ts";

type Scope = Pick<DevelopmentPin,"project"|"taskId"|"revision">;
type Owner = {host:string; agent:string};
type Phase = "active"|"uncertain"|"ready"|"closed";
type Work = Scope & Owner & {
  version:number; epoch:number; phase:Phase; repository:string; base:string;
  writes:string[]; resources:string[]; checkpoint:string|null; target:Owner|null;
};
type Request = Scope & Owner & {operation:string; version:number; epoch:number} & (
  | {kind:"start"; repository:string; base:string; writes:string[]; resources:string[]}
  | {kind:"reopen"; repository:string; base:string; writes:string[]; resources:string[]}
  | {kind:"recall"; evidence:string; checkpoint:string}
  | {kind:"redirect"; evidence:string; checkpoint:string}
  | {kind:"progress"; checkpoint:string}
  | {kind:"disconnect"}
  | {kind:"handoff"; checkpoint:string; target:Owner; evidence:string}
  | {kind:"accept"; checkpoint:string; base:string}
  | {kind:"close"; checkpoint:string; evidence:string}
);
type RecordRow = {project:string; task:string; seq:number; body:string; fingerprint:string};
const token=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const digest=/^[a-f0-9]{64}$/;
const validId=(id:string)=>typeof id==="string" && token.test(id);
const isDigest=(id:string)=>typeof id==="string" && digest.test(id);
function check(ok:unknown,reason="invalid command"):asserts ok {
  if (!ok) throw Error("T3.5: "+reason);
}
function same(a:Owner,b:Owner) {return a.host===b.host && a.agent===b.agent;}
function fields(row:object, allowed:string[]) {
  check(Object.keys(row).sort().join("\0")===allowed.sort().join("\0"));
}
function scopePaths(paths:string[]) {
  check(Array.isArray(paths) && paths.length>0 && paths.length<=100);
  return paths.map(path=>{
    // Closed portable subset. The registry must also reject symlinks, aliases,
    // submodule crossings and unregistered repository roots before admission.
    check(typeof path==="string" && path.length<=240);
    for(const part of path.split("/")) check(/^[a-zA-Z0-9._-]+$/.test(part) &&
      !part.endsWith(".") && !/^(?:\.git$|(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$))/i.test(part));
    return path.toLowerCase();
  }).sort();
}
function overlap(a:string,b:string) {
  return a===b || a.startsWith(b+"/") || b.startsWith(a+"/");
}
function event(row:RecordRow) {
  check(typeof row.body==="string","progress row missing");
  const w=JSON.parse(row.body) as Work;
  check(w.project===row.project && w.taskId===row.task && [w.project,w.taskId,w.host,w.agent].every(validId) &&
    [row.seq,w.revision,w.version,w.epoch].every(n=>Number.isSafeInteger(n)&&n>0) &&
    ["active","ready","uncertain","closed"].includes(w.phase),"invalid progress");
  // Only this progress projection can cross the host boundary. A checkpoint
  // must be fetched separately under its own authorization.
  return {seq:row.seq,project:w.project,taskId:w.taskId,revision:w.revision,
    version:w.version,epoch:w.epoch,phase:w.phase,host:w.host,agent:w.agent};
}

export function ensureContinuity(db:DatabaseSync) {
    db.exec(`PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS continuity_events(
        project TEXT NOT NULL, seq INTEGER NOT NULL, task TEXT NOT NULL,
        operation TEXT NOT NULL, fingerprint TEXT NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY(project,seq), UNIQUE(project,operation)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS continuity_heads(
        project TEXT NOT NULL, task TEXT NOT NULL, seq INTEGER NOT NULL, phase TEXT NOT NULL,
        PRIMARY KEY(project,task)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS continuity_open ON continuity_heads(phase) WHERE phase!='closed';`);
}

const heads="SELECT e.body FROM continuity_heads h JOIN continuity_events e USING(project,seq)";

// Unfinished work is already indexed. Never infer execution rights from a
// progress row. The authenticated operator list spans all local projects.
export function openWork(db:DatabaseSync, project?:string) {
  const rows=db.prepare(`SELECT h.project,h.task,h.phase,h.seq,e.body,e.fingerprint
    FROM continuity_heads h INDEXED BY continuity_open
    LEFT JOIN continuity_events e USING(project,seq,task)
    WHERE h.phase!='closed'`+(project===undefined?"":" AND h.project=?")+" ORDER BY h.project,h.seq")
    .all(...(project===undefined?[]:[project])) as (RecordRow & {phase:Phase})[];
  return rows.map(row=>{
    const work=event(row);
    check(work.phase===row.phase,"progress head mismatch");
    return work;
  });
}

// Use the composite key for a paired device. It may not read the project feed.
export function workHead(db:DatabaseSync,project:string,taskId:string) {
  const row=db.prepare(`SELECT e.*,h.phase FROM continuity_heads h
    JOIN continuity_events e USING(project,seq,task) WHERE h.project=? AND h.task=?`)
    .get(project,taskId) as (RecordRow & {phase:Phase})|undefined;
  if(!row)return;
  const work=event(row);
  check(work.phase===row.phase,"progress head mismatch");
  return work;
}

export type ProgressCursor = {project:string;seq:number;anchor:string};
function cursor(project:string,row?:RecordRow): ProgressCursor {
  return {project,seq:row?.seq??0,anchor:row?
    createHash("sha256").update(JSON.stringify([project,row.seq,row.task,row.fingerprint,row.body])).digest("hex"):""};
}

function changeRows(db:DatabaseSync,project:string,after:number,limit:number) {
  const rows=db.prepare("SELECT * FROM continuity_events WHERE project=? AND seq>? ORDER BY seq LIMIT ?")
    .all(project,after,limit) as RecordRow[];
  check(rows.every((row,i)=>row.seq===after+i+1),"progress gap");
  return rows;
}

// Core-local, read-only. A snapshot and its high-water mark must come from
// one SQLite read transaction. A closed task still advances the cursor.
export function readWorkProgress(db:DatabaseSync,project:string,after?:ProgressCursor,limit=100) {
  check(validId(project) && Number.isInteger(limit) && limit>=1 && limit<=200);
  const own=!db.isTransaction;
  if(own)db.exec("BEGIN");
  try {
    let result;
    if(after===undefined){
      const tip=db.prepare("SELECT * FROM continuity_events WHERE project=? ORDER BY seq DESC LIMIT 1")
        .get(project) as RecordRow|undefined;
      const rows=openWork(db,project);
      // A live tip must be in the snapshot. Otherwise advancing past it
      // would permanently hide that assignment from a reconnecting reader.
      if(tip && event(tip).phase!=="closed")check(rows.at(-1)?.seq===tip.seq,"progress head mismatch");
      result={cursor:cursor(project,tip),rows,more:false};
    }else{
      check(after.project===project && Number.isSafeInteger(after.seq) && after.seq>=0,"cursor unavailable");
      const prior=after.seq?db.prepare("SELECT * FROM continuity_events WHERE project=? AND seq=?")
        .get(project,after.seq) as RecordRow|undefined:undefined;
      check((!after.seq||prior) && cursor(project,prior).anchor===after.anchor,"cursor unavailable");
      const rows=changeRows(db,project,after.seq,limit+1);
      const more=rows.length>limit;
      if(more)rows.pop();
      result={cursor:cursor(project,rows.at(-1)??prior),rows:rows.map(event),more};
    }
    if(own)db.exec("COMMIT");
    return result;
  } catch(error) {
    if(own && db.isTransaction)db.exec("ROLLBACK");
    throw error;
  }
}

export type EditConflict={path:string;taskId?:string;host?:string;phase?:Phase};
export class EditOccupied extends Error {
  readonly conflict:EditConflict;
  constructor(conflict:EditConflict){super("T3.5: scope occupied");this.conflict=conflict;}
}
// Only operator routes may show the owner, and only within this project.
export function editConflict(db:DatabaseSync,project:string,paths:readonly string[],repository?:string):EditConflict|undefined{
  for(const row of db.prepare(heads+" WHERE h.phase!='closed' ORDER BY h.project,h.task").iterate()){
    const w:Work=JSON.parse(String(row.body));
    if(w.project!==project && w.repository!==repository?.toLowerCase())continue;
    const path=paths.find(p=>w.writes.some(other=>overlap(p.toLowerCase(),other)));
    if(path)return w.project===project?{path,taskId:w.taskId,host:w.host,phase:w.phase}:{path};
  }
}

export class WorkContinuity {
  // Preflight is advisory. apply() repeats the same check under the write transaction.
  occupied(repository:string,paths:string[],resources:string[]=[],reopen?:{taskId:string;project:string}){
    const writes=scopePaths(paths);
    for(const row of this.db.prepare(heads+" WHERE h.phase!='closed'").iterate()){
      const w:Work=JSON.parse(String(row.body));
      if(reopen && w.taskId===reopen.taskId && w.project===reopen.project)continue;
      if(resources.some(r=>w.resources.includes(r.toLowerCase())) ||
        (w.repository===repository.toLowerCase() && writes.some(a=>w.writes.some(b=>overlap(a,b)))))return true;
    }
    return false;
  }

  private readonly db:DatabaseSync;
  private readonly verify:(command:Readonly<Request>,previous:Readonly<Work>|null)=>boolean;

  // verify represents a trusted synchronous
  // lookup against already authenticated, versioned T3 facts, never client input.
  constructor(db:DatabaseSync,verify:(command:Readonly<Request>,previous:Readonly<Work>|null)=>boolean) {
    this.db=db;
    this.verify=verify;
    ensureContinuity(db);
  }

  changes(project:string,after:number,limit=100) {
    check(validId(project) && Number.isSafeInteger(after) && after>=0 && Number.isInteger(limit) && limit>=1 && limit<=200);
    if(after) check(this.db.prepare("SELECT 1 FROM continuity_events WHERE project=? AND seq=?").get(project,after),"cursor unavailable");
    return changeRows(this.db,project,after,limit).map(event);
  }

  // Wake-ups carry no state. Slow consumers read bounded pages from SQLite
  // after draining. Another connection's commit is picked up by the fallback.
  private readonly waiting = new Set<()=>void>();
  async *watch(project:string,after:number|ProgressCursor,signal:AbortSignal,canRead:()=>boolean) {
    while(!signal.aborted) {
      check(canRead()===true,"access expired");
      const page=typeof after==="number" ? {rows:this.changes(project,after),cursor:null}
        : readWorkProgress(this.db,project,after);
      if (!page.rows.length) {
        await new Promise<void>(resolve=>{
          const wake=()=>{
            clearTimeout(timer);
            this.waiting.delete(wake);
            signal.removeEventListener("abort",wake);
            resolve();
          };
          const timer=setTimeout(wake,250);
          this.waiting.add(wake);
          signal.addEventListener("abort",wake,{once:true});
          if(signal.aborted)wake();
        });
      }
      for(const row of page.rows) {
        if(signal.aborted)return;
        check(canRead()===true,"access expired");
        yield row;
      }
      after=page.cursor??page.rows.at(-1)?.seq??after;
    }
  }

  apply(raw:Request) {
    const c=structuredClone(raw);
    check([c.project,c.taskId,c.operation,c.host,c.agent].every(validId) &&
      [c.version,c.epoch,c.revision].every(n=>Number.isSafeInteger(n)&&n>=0) && c.revision>0);
    const keys=["project","taskId","revision","operation","version","epoch","host","agent","kind"];
    if(c.kind==="start"||c.kind==="reopen"){
      fields(c,[...keys,"base","repository","writes","resources"]);
      check(validId(c.repository) && typeof c.base==="string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(c.base));
      c.writes=scopePaths(c.writes);
      check(Array.isArray(c.resources) && c.resources.length<=50 && c.resources.every(validId));
      c.resources=c.resources.map(r=>r.toLowerCase()).sort();
    } else if(c.kind==="disconnect") fields(c,keys);
    else {
      check(isDigest(c.checkpoint));
      if(c.kind==="progress") fields(c,[...keys,"checkpoint"]);
      else if(c.kind==="accept") {
        fields(c,[...keys,"base","checkpoint"]);
        check(typeof c.base==="string");
      } else {
        check((c.kind==="close"||c.kind==="recall"||c.kind==="redirect"||c.kind==="handoff") && isDigest(c.evidence));
        fields(c,[...keys,"checkpoint","evidence",...(c.kind==="handoff"?["target"]:[])]);
        if(c.kind==="handoff"){
          fields(c.target,["host","agent"]);
          check(validId(c.target.host)&&validId(c.target.agent)&&!same(c,c.target));
          c.target={host:c.target.host,agent:c.target.agent};
        }
      }
    }
    const fingerprint=createHash("sha256").update(JSON.stringify(c,Object.keys(c).sort())).digest("hex");
    const db=this.db;
    const nested=db.isTransaction;
    const commit=()=>db.exec(nested?"RELEASE continuity_change":"COMMIT");
    db.exec(nested?"SAVEPOINT continuity_change":"BEGIN IMMEDIATE");
    try {
      const prior=db.prepare("SELECT * FROM continuity_events WHERE project=? AND operation=?")
        .get(c.project,c.operation) as RecordRow|undefined;

      const saved=db.prepare(heads+" WHERE h.project=? AND h.task=?").get(c.project,c.taskId);
      const last:Work|null=saved?JSON.parse(String(saved.body)):null;
      if(prior){
        check(prior.fingerprint===fingerprint,"operation reused");
        // Historical ack only. A replay can never be used as a lease.
        commit();
        return {seq:prior.seq,replayed:true};
      }
      check((last?.version??0)===c.version && (last?.epoch??0)===c.epoch,"stale version");
      let next:Work;
      if(c.kind==="start"||c.kind==="reopen"){
        check(c.kind==="start"?!last:(last?.phase==="closed"||last?.phase==="uncertain") && last.revision===c.revision,"task already registered");
        check(!this.occupied(c.repository,c.writes,c.resources,c.kind==="reopen"?c:undefined),"scope occupied");
        next={project:c.project,taskId:c.taskId,revision:c.revision,host:c.host,agent:c.agent,phase:"active",
          repository:c.repository.toLowerCase(),base:c.base,writes:c.writes,resources:c.resources,
          checkpoint:null,target:null,epoch:c.epoch+1,version:c.version+1};
      } else {
        check(last && last.revision===c.revision && last.phase!=="closed","inactive task");
        next={...last,version:last.version+1};
        if(c.kind==="recall"||c.kind==="redirect"){
          check(same(last,c) && (last.phase==="ready"||last.phase==="active"||(c.kind==="recall"&&last.phase==="uncertain")) &&
            last.checkpoint===c.checkpoint,"recall mismatch");
          Object.assign(next,{target:null,phase:c.kind==="recall"?"closed":"uncertain",epoch:last.epoch+1});
        } else if(c.kind==="accept"){
          check(last.phase==="ready" && last.target && same(last.target,c) &&
            last.checkpoint===c.checkpoint && last.base===c.base,"handoff mismatch");
          Object.assign(next,{host:c.host,agent:c.agent,target:null,phase:"active",epoch:last.epoch+1});
        } else {
          check(same(last,c) && last.phase!=="ready","wrong owner");
          if(c.kind==="handoff"||c.kind==="close"){
            next.phase=c.kind==="close"?"closed":"ready";
            next.target=c.kind==="handoff"?c.target:null;
            next.checkpoint=c.checkpoint;
          } else {
            check(last.phase==="active","reconciliation required");
            if(c.kind==="disconnect") next.phase="uncertain";
            else next.checkpoint=c.checkpoint;
          }
        }
      }
      check(this.verify(structuredClone(c),structuredClone(last))===true,"authority unconfirmed");
      const {seq}=db.prepare("SELECT COALESCE(MAX(seq),0)+1 AS seq FROM continuity_events WHERE project=?").get(c.project)!;
      check(typeof seq==="number" && Number.isSafeInteger(seq));
      db.prepare("INSERT INTO continuity_events VALUES (?,?,?,?,?,?)")
        .run(c.project,seq,c.taskId,c.operation,fingerprint,JSON.stringify(next));
      db.prepare("INSERT INTO continuity_heads VALUES (?,?,?,?) ON CONFLICT(project,task) DO UPDATE SET seq=excluded.seq,phase=excluded.phase")
        .run(c.project,c.taskId,seq,next.phase);
      commit();
      for(const wake of this.waiting) wake();
      return {seq,replayed:false};
    } catch(error) {
      if(db.isTransaction) db.exec(nested?"ROLLBACK TO continuity_change; RELEASE continuity_change":"ROLLBACK");
      throw error;
    }
  }
}

// Read-only T3 projection. A planning request has no worker or write scope.
// Never invent a lease for an observation or treat "closed" as execution success.
export const taskObservationSchema = `
CREATE TABLE IF NOT EXISTS continuity_observations(
  taskId TEXT PRIMARY KEY, version INTEGER NOT NULL, observedAt INTEGER NOT NULL,
  snapshot TEXT NOT NULL
) STRICT;`;

export function observeTask(db:DatabaseSync, taskId:string, revision:number,
  state:string, phase:string|null, progress:string|null, observedAt:number, handoff?:string) {
  check(db.isTransaction && validId(taskId) && Number.isSafeInteger(revision) && revision>0);
  const snapshot=JSON.stringify({revision,state,phase,progress,handoff});
  const saved=db.prepare(`INSERT INTO continuity_observations VALUES(?,1,?,?)
    ON CONFLICT(taskId) DO UPDATE SET version=version+1,observedAt=excluded.observedAt,
    snapshot=excluded.snapshot RETURNING version`).get(taskId,observedAt,snapshot);
  const version=saved?.version;
  check(typeof version==="number" && Number.isSafeInteger(version));
  return {schema:"negi-t3-observation/1",taskId,revision,version,observedAt};
}
