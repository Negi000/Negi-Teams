import { planningStageLabels, type PlanningStage } from "../orchestration/officialPlanningStage.ts";
import {acceptTransferResult,finishPublication} from "../orchestration/transferLedger.ts";
import {reviewSchema,requestReview,stageReview,reviewStatus,stepApprovalState,authorizeReview} from "../orchestration/transferReview.ts";
import { acceptReturn, transferSchema, transferState, transferProgress, summarizeTransfer, transfer, decideTransfer, resumeTransfer,
  type Decision, type ResumeAction, type Step } from "../orchestration/transferLedger.ts";
import type { HandoffScope } from "../orchestration/task3GitHandoff.ts";
import { editConflict, EditOccupied, ensureContinuity, openWork, workHead, WorkContinuity, observeTask, taskObservationSchema } from "../orchestration/workContinuity.ts";
import { developmentText, type DevelopmentPin } from "../orchestration/developmentExecution.ts";
import { quoteSchema, quotes } from "./quotes.ts";
import { Meetings, meetingSchema } from "./meetings.ts";
import { Activity, activitySchema, policy } from "./activity.ts";
import { Fault } from "./fault.ts";
export { Fault } from "./fault.ts";
import { Chat, chatSchema } from "./chat.ts";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, openSync, closeSync } from "node:fs";
import { dirname } from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { grant, request, type Grant, type Opinion } from "./protocol.ts";

const digest = (key: string) => createHash("sha256").update(key).digest("hex");
const lease = 90_000;
type Member = Grant & {
  epoch: string;
  state: "invited" | "active" | "away" | "declined";
  cursor: number;
  offered: number;
  revoked: number;
  seen: number;
};
const schema = `
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=2000;
CREATE TABLE IF NOT EXISTS startupCheckpoint(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS members(
  project TEXT, agent TEXT, epoch TEXT UNIQUE, secret TEXT UNIQUE, access TEXT, capabilities TEXT,
  expiresAt INTEGER, state TEXT, revoked INTEGER DEFAULT 0, seen INTEGER DEFAULT 0,
  cursor INTEGER DEFAULT 0, offered INTEGER DEFAULT 0, PRIMARY KEY(project,agent)
);
CREATE TABLE IF NOT EXISTS chatJoins(epoch TEXT PRIMARY KEY, boundary INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chatMessages(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, channel TEXT NOT NULL,
  actor TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chatHistory ON chatMessages(project,channel,seq);
CREATE TABLE IF NOT EXISTS opinions(project TEXT, seq INTEGER, body TEXT, PRIMARY KEY(project,seq));
CREATE TABLE IF NOT EXISTS agendas(
  agendaId TEXT PRIMARY KEY, project TEXT NOT NULL, agent TEXT NOT NULL, epoch TEXT NOT NULL,
  submissionId TEXT NOT NULL, revision INTEGER NOT NULL, goal TEXT NOT NULL, later TEXT NOT NULL,
  success TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL,
  UNIQUE(project,epoch,submissionId)
);
CREATE TABLE IF NOT EXISTS developmentRequests(
  taskId TEXT PRIMARY KEY, project TEXT NOT NULL, agent TEXT NOT NULL, epoch TEXT NOT NULL,
  submissionId TEXT NOT NULL, revision INTEGER NOT NULL, goal TEXT NOT NULL, later TEXT NOT NULL,
  success TEXT NOT NULL, state TEXT NOT NULL, expiresAt INTEGER NOT NULL,
  planningId TEXT UNIQUE, authority TEXT, selectionId TEXT, phase TEXT,
  UNIQUE(epoch,submissionId)
);
CREATE INDEX IF NOT EXISTS developmentOpen ON developmentRequests(state);
CREATE INDEX IF NOT EXISTS developmentProject ON developmentRequests(project);
CREATE INDEX IF NOT EXISTS developmentPendingProject ON developmentRequests(project,expiresAt) WHERE state='pending';
CREATE TABLE IF NOT EXISTS officialPlanningDiagnostics(
  planningId TEXT PRIMARY KEY, stage TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS developmentExecutions(
  taskId TEXT PRIMARY KEY, draftId TEXT UNIQUE NOT NULL, config TEXT NOT NULL, approval TEXT NOT NULL,
  generation INTEGER NOT NULL, authorizedAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS receipts(epoch TEXT, requestId TEXT, fingerprint TEXT, result TEXT, PRIMARY KEY(epoch,requestId));
`;
const developmentFields = "taskId,project,agent,revision,goal,later,success,state,expiresAt,planningId,selectionId,phase";
const historySize = 30;
export class Participants {
  private db: DatabaseSync;
  private clock: () => number;
  private meetings: Meetings;
  private chat: Chat;
  private activity: Activity;
  constructor(path: string, clock = Date.now) {
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      closeSync(openSync(path, "a", 0o600));
    }
    this.clock = clock;
    this.db = new DatabaseSync(path);
    this.db.exec(schema + taskObservationSchema + chatSchema + activitySchema + meetingSchema + quoteSchema);
    ensureContinuity(this.db);
    this.db.exec(transferSchema);
    this.db.exec(reviewSchema);
    this.meetings = new Meetings(this.db);
    this.chat = new Chat(this.db);
    this.activity = new Activity(this.db, this.chat);
    // Pre-chat grants have no known join boundary. Never backfill historical messages.
    this.db.exec(`INSERT OR IGNORE INTO chatJoins
      SELECT epoch,(SELECT COALESCE(MAX(seq),0) FROM chatMessages)
      FROM members WHERE state IN ('active','away') AND revoked=0`);
  }
  readStartupCheckpoint(): string | undefined {
    const row = this.db.prepare("SELECT value FROM startupCheckpoint WHERE id=1 AND length(value)<=600000").get();
    return typeof row?.value === "string" ? row.value : undefined;
  }
  saveStartupCheckpoint(value: string) {
    this.db.prepare("INSERT OR REPLACE INTO startupCheckpoint(id,value) VALUES(1,?)").run(value);
  }
  close() {
    this.db.close();
  }
  private atomic<T>(operation: () => T, readOnly=false): T {
    this.db.exec(readOnly?"BEGIN":"BEGIN IMMEDIATE");
    try {
      const result = operation();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  // Operator only. Replacing an expired/revoked membership starts a new epoch.
  invite(input: Grant) {
    const g = grant.parse(input);
    return this.atomic(() => {
      const now = this.clock();
      if (g.expiresAt <= now) throw new Fault(400, "invalid_expiry");
      const prev = this.db
        .prepare("SELECT * FROM members WHERE project=? AND agent=?")
        .get(g.project, g.agent);
      if (prev && !prev.revoked && Number(prev.expiresAt) > now && prev.state !== "declined")
        throw new Fault(409, "already_invited");
      const token = randomBytes(32).toString("base64url");
      this.db
        .prepare(
          "INSERT OR REPLACE INTO members(project,agent,epoch,secret,access,capabilities,expiresAt,state) VALUES(?,?,?,?,?,?,?,'invited')",
        )
        .run(
          g.project,
          g.agent,
          randomUUID(),
          digest(token),
          g.access,
          JSON.stringify(g.capabilities),
          g.expiresAt,
        );
      return token;
    });
  }
  manageMeeting(project: string, agendaId: string, op: "open" | "show" | "close", input?: unknown) {
    return this.atomic(() => this.meetings.manage(project, agendaId, op, input, this.clock()));
  }
  private developmentStatus(epoch: string, submissionId: string, now: number, cancel = false) {
    this.db.prepare(`UPDATE developmentRequests SET state=CASE WHEN expiresAt<=? THEN 'expired' ELSE 'cancelled' END
      WHERE epoch=? AND submissionId=? AND state='pending' AND (expiresAt<=? OR ?)`)
      .run(now,epoch,submissionId,now,Number(cancel));
    const row = this.db.prepare(`SELECT taskId,submissionId,revision,state,expiresAt,phase
      FROM developmentRequests WHERE epoch=? AND submissionId=?`).get(epoch,submissionId);
    if (!row) throw new Fault(404,"development_not_found");
    return row;
  }

  // Host-only. A participant cannot choose a planner or obtain a planning receipt.
  // Local management only. The reserved epoch cannot be issued to a participant (UUID).
  submitLocalDevelopment(raw:unknown){
    const r=request.parse(raw);
    if(r.op!=="submitDevelopment" || r.revision!==1)throw new Fault(400,"invalid_development");
    return this.atomic(()=>{
      const taskId=randomUUID();
      this.db.prepare(`INSERT INTO developmentRequests
        (taskId,project,agent,epoch,submissionId,revision,goal,later,success,state,expiresAt)
        VALUES(?,?,'端末管理者','local-owner',?,1,?,?,?,'pending',?)`)
        .run(taskId,r.project,r.requestId,r.goal,r.later,r.success,this.clock()+86400000);
      return {taskId};
    });
  }
  developmentById(taskId:string) {
    return this.db.prepare(`SELECT ${developmentFields} FROM developmentRequests WHERE taskId=?`).get(taskId);
  }
  listDevelopment({readOnly=false}={}) {
    return this.developmentPage(readOnly).rows;
  }
  developmentPage(readOnly:boolean, page?:{before?:string; focus?:string; head?:string|null; includeWork?:boolean}) {
    return this.atomic(() => {
      const now = this.clock();
      if(!readOnly)this.db.prepare(`UPDATE developmentRequests SET state=CASE WHEN expiresAt<=? THEN 'expired' ELSE 'revoked' END
        WHERE state='pending' AND (expiresAt<=? OR epoch!='local-owner' AND NOT EXISTS (
          SELECT 1 FROM members m WHERE m.epoch=developmentRequests.epoch AND m.revoked=0 AND m.expiresAt>?))`)
        .run(now,now,now);
      const select=`SELECT ${developmentFields} FROM developmentRequests`;
      if(!page)return {rows:this.db.prepare(select+" ORDER BY rowid DESC").all(),next:undefined};
      // Anchor on the immutable task ID, never on a count or a client-provided rowid.
      const history=this.db.prepare(`${select} WHERE state NOT IN ('pending','planning')
        ${page.before?"AND rowid < (SELECT rowid FROM developmentRequests WHERE taskId=?)":""}
        ORDER BY rowid DESC LIMIT ?`).all(...(page.before?[page.before]:[]),historySize+1);
      const next=history.length>historySize?String(history[historySize-1]!.taskId):undefined;
      const visible=new Map<string,typeof history[number]>();
      const add=(row:typeof history[number]|undefined)=>{if(row)visible.set(String(row.taskId),row);};
      for(const row of this.db.prepare(`${select} WHERE state IN ('pending','planning') ORDER BY rowid DESC`).all()) add(row);
      // Keep saved receipts readable even if the optional assignment
      // projection is damaged. The operator sees an explicit warning.
      let work:ReturnType<typeof openWork>|undefined;
      if(page.includeWork){
        try {work=openWork(this.db);}
        catch {work=undefined;}
      }
      if(!work){
        for(const row of this.db.prepare(`${select} WHERE taskId IN (SELECT task FROM continuity_heads WHERE phase!='closed')`).all()) add(row);
      }else if(work.length){
        const tasks=JSON.stringify(work.map(w=>w.taskId));
        for(const row of this.db.prepare(`${select} WHERE taskId IN (SELECT value FROM json_each(?))`).all(tasks)) add(row);
      }
      for(const row of history.slice(0,historySize))add(row);
      if(page.head)add(this.db.prepare(select+" WHERE planningId=?").get(page.head));
      if(page.focus)add(this.db.prepare(select+" WHERE taskId=? OR planningId=?").get(page.focus,page.focus));
      return {rows:[...visible.values()],next,work};
    },readOnly);
  }

  async refreshDevelopment(authority: string, taskId: string,
    read: (id:string) => Promise<{requestId:string;projectId:string;phase:string} | null>) {
    const row = this.db.prepare(`SELECT planningId,project FROM developmentRequests
      WHERE taskId=? AND authority=? AND state='planning'`).get(taskId,authority);
    if (!row) return;
    const result = await read(String(row.planningId));
    if (!result) return "missing";
    if (result.requestId !== row.planningId || result.projectId !== row.project)
      throw new Fault(409,"planning_identity_changed");
    this.recordDevelopment(authority,result);
  }

  // Keep the checkpoint separate from signed planning state and participant responses.
  recordPlanningStage(authority:string, planningId:string, stage:PlanningStage) {
    if (!Object.hasOwn(planningStageLabels,stage)) return;
    this.db.prepare(`INSERT OR REPLACE INTO officialPlanningDiagnostics(planningId,stage)
      SELECT planningId,? FROM developmentRequests WHERE authority=? AND planningId=? AND state='planning'`)
      .run(stage,authority,planningId);
  }

  planningStage(authority:string, planningId:string) {
    const stage=this.db.prepare(`SELECT stage FROM officialPlanningDiagnostics JOIN developmentRequests USING(planningId)
      WHERE authority=? AND planningId=? AND state='planning'`).get(authority,planningId)?.stage;
    return typeof stage==="string" && Object.hasOwn(planningStageLabels,stage) ? stage : undefined;
  }

  claimDevelopment(taskId:string, project:string, revision:number, authority:string, selectionId:string) {
    return this.atomic(() => {
      const now = this.clock(), requestId = randomUUID();
      const row = this.db.prepare(`UPDATE developmentRequests SET state='planning',planningId=?,authority=?,selectionId=?
        WHERE taskId=? AND project=? AND revision=? AND state='pending' AND expiresAt>?
        AND (epoch='local-owner' OR EXISTS (SELECT 1 FROM members m WHERE m.epoch=developmentRequests.epoch AND m.revoked=0
          AND m.expiresAt>? AND m.access='speak' AND m.state='active'))
        RETURNING goal,later,success`).get(requestId,authority,selectionId,taskId,project,revision,now,now);
      if (!row) throw new Fault(409,"development_unavailable");
      return { requestId, projectId:project, selectionId,
        text: developmentText(taskId,revision,row) };
    });
  }

  // Capture the exact owner and execution generation before any async reads.
  // Concurrent replies cannot overwrite a newer confirmed observation.
  private observationPin(taskId:string) {
    const row=this.db.prepare(`SELECT r.taskId,r.epoch,r.revision,r.authority,r.planningId,r.state,r.phase,
      e.draftId,e.config,e.generation,o.version,h.seq AS transfer,h.phase AS transferPhase,
      json_extract(w.body,'$.epoch') AS ownerEpoch FROM developmentRequests r
      LEFT JOIN continuity_heads h ON h.project=r.project AND h.task=r.taskId
      LEFT JOIN continuity_events w ON h.project=w.project AND h.seq=w.seq
      LEFT JOIN developmentExecutions e USING(taskId) LEFT JOIN continuity_observations o USING(taskId)
      WHERE r.taskId=?`).get(taskId);
    if(!row) throw new Fault(404,"development_not_found");
    const run=transferState(this.db,taskId);
    return {...row,move:run?.phase,moveVersion:run?.version} as typeof row & {move?:string;moveVersion?:number};
  }

  async sharedProgress(token:string, request:unknown, planner?:{
    authorityId:()=>Promise<string>;status:(id:string)=>Promise<{requestId:string;projectId:string;phase:string}|null>
  }, execution?:(id:string)=>Promise<{id:string;configSha256:string;phase:string;pausing?:boolean;resumable?:boolean}>) {
    if((request as {op?:unknown}|null)?.op!=="developmentStatus")throw new Fault(400,"expected_status");
    const lookup=()=>{
      const row=this.handle(token,request);
      if(row.op!=="developmentStatus")throw new Fault(400,"expected_status");
      return row;
    };
    const original=lookup(),taskId=String(original.taskId);
    const authority=planner && (original.state==="planning" || original.state==="closed")
      ? await planner.authorityId() : undefined;
    if(planner && authority && original.state==="planning")
      if(await this.refreshDevelopment(authority,taskId,id=>planner.status(id))==="missing")
        throw new Fault(409,"planning_record_missing");
    const current=lookup(), pin=this.observationPin(taskId);
    if(current.taskId!==taskId || (pin.draftId && !execution) || (pin.authority && pin.authority!==authority))
      throw new Fault(409,"planning_identity_changed");
    const transferStage=pin.move==="claimed"?"reconciling":pin.move==="review"?"pending-review":
      pin.move==="redirected"?"redirected":undefined;
    const handoff=transferStage?undefined:pin.transferPhase==="ready"?"awaiting-receipt":
      pin.transferPhase==="active" && Number(pin.ownerEpoch)>=2?"transferred":undefined;
    const progress=pin.transfer && (pin.transferPhase!=="closed"||pin.move==="review") ? "check" : authority && execution && current.phase==="completed"
      ? await this.executionProgress(taskId,authority,execution) : undefined;
    const result=lookup();
    return this.atomic(()=>{
      if(result.taskId!==taskId || JSON.stringify(pin)!==JSON.stringify(this.observationPin(taskId)))
        throw new Fault(409,"observation_changed");
      const continuity=observeTask(this.db,taskId,Number(result.revision),String(result.state),
        result.phase as string|null,progress??null,this.clock(),transferStage??handoff);
      return {...result,...(progress?{progress}:{}),...(handoff?{handoff}:{}),...(transferStage?{transferStage}:{}),continuity};
    });
  }

  async executionProgress(taskId:string, authority:string,
    read:(id:string)=>Promise<{id:string;configSha256:string;phase:string;pausing?:boolean;resumable?:boolean}>) {
    const pin=this.db.prepare(`SELECT e.draftId,e.config FROM developmentExecutions e
      JOIN developmentRequests r USING(taskId) WHERE r.taskId=? AND r.authority=?`).get(taskId,authority);
    if(!pin) return;
    const view=await read(String(pin.draftId));
    if(view.id!==pin.draftId || view.configSha256!==pin.config) throw new Fault(409,"execution_changed");
    if(view.phase==="running") return view.pausing ? "pausing" : "running";
    if(["ready","waiting-for-capacity"].includes(view.phase)) return view.resumable ? "resumable" : "waiting";
    if(["stopping","interrupted","failed","awaiting-verification","verifying","review","accepted",
      "verification-failed"].includes(view.phase)) return view.phase;
    return "check";
  }

  executionSource(planningId:string) {
    return this.db.prepare(`SELECT r.*,e.draftId,e.config,e.approval,COALESCE(e.generation,0) AS generation
      FROM developmentRequests r LEFT JOIN developmentExecutions e USING(taskId)
      WHERE r.planningId=?`).get(planningId);
  }

  // Once reserved for transfer, this registration cannot launch locally again.
  // No process-local fallback on a disconnect or a Core restart.
  transferredDraft(draftId:string) {
    const row=this.db.prepare(`SELECT e.taskId,h.phase FROM developmentExecutions e
      JOIN continuity_heads h ON h.task=e.taskId WHERE e.draftId=?`).get(draftId);
    return !!row && (row.phase!=="closed" || transferState(this.db,String(row.taskId))?.phase==="review");
  }

  assertLocalExecution(taskId:string) {
    if(this.db.prepare("SELECT 1 FROM continuity_heads WHERE task=? AND phase!='closed'").get(taskId) ||
      transferState(this.db,taskId)?.phase==="review")
      throw new Fault(409,"execution_transferred");
  }

  // Authority checks and mutations run inside the same immediate transaction.
  private transferCore() {
    return new WorkContinuity(this.db,()=>this.db.isTransaction);
  }

  assertEditAvailable(project:string,paths:readonly string[],repository?:string){
    const conflict=editConflict(this.db,project,paths,repository);
    if(conflict)throw new EditOccupied(conflict);
  }

  handoffOccupied(scope:HandoffScope){
    return this.transferCore().occupied(scope.repositoryId,scope.allowedPaths);
  }

  transferExecution(scope:HandoffScope, owner:{host:string;agent:string}, checkpoint:string,
      evidence:string, action:"offer"|"accept",steps?:Step[],peer?:string,workflow?:import("../orchestration/executionAssignment.ts").WorkflowTemplateVersion) {
    const core=this.transferCore();
    return this.atomic(()=>transfer(this.db,core,scope,owner,checkpoint,evidence,action,steps,peer,workflow));
  }

  // Operator display only. Read the allowed projects in one snapshot, without
  // refreshing receipts, claiming work or opening a planner / execution host.
  projectProgress(projects:readonly string[],localStage?:(draftId:string,config:string)=>string){
    return this.atomic(()=>{
      const now=this.clock();
      const select=this.db.prepare(`WITH visible(id,priority) AS (
        SELECT rowid,2 FROM developmentRequests INDEXED BY developmentOpen
          WHERE project=$project AND state='planning'
        UNION ALL SELECT rowid,1 FROM developmentRequests INDEXED BY developmentPendingProject
          WHERE project=$project AND state='pending' AND expiresAt>$now
        UNION ALL SELECT r.rowid,3 FROM continuity_heads h INDEXED BY continuity_open
          JOIN developmentRequests r ON r.taskId=h.task AND r.project=h.project
          WHERE h.project=$project AND h.phase!='closed'
        UNION ALL SELECT rowid,0 FROM (SELECT rowid FROM developmentRequests
          WHERE project=$project ORDER BY rowid DESC LIMIT 5)
      )
      SELECT r.taskId,r.revision,r.phase,e.generation,e.draftId,e.config,
        CASE WHEN r.state='pending' AND r.expiresAt<=$now THEN 'expired'
          WHEN r.state='pending' AND r.epoch!='local-owner' AND NOT EXISTS
            (SELECT 1 FROM members m WHERE m.epoch=r.epoch AND m.revoked=0 AND m.expiresAt>$now) THEN 'revoked'
          ELSE r.state END AS displayState
        FROM visible v JOIN developmentRequests r ON r.rowid=v.id
        LEFT JOIN developmentExecutions e ON e.taskId=r.taskId
        GROUP BY v.id HAVING min(v.priority)=0 OR displayState!='revoked'
        ORDER BY CASE WHEN displayState='revoked' THEN 0 ELSE max(v.priority) END DESC,v.id DESC LIMIT 31`);
      return projects.map(project=>{
        const rows=select.all({$project:project,$now:now});
        const tasks=rows.slice(0,30).map(row=>{
          const taskId=String(row.taskId);
          const stage=row.displayState==="closed" ? (row.generation?"registered":row.phase) :
            row.displayState==="planning" && row.phase==="needs-reconciliation" ? row.phase : row.displayState;
          const work=workHead(this.db,project,taskId);
          if(!work){
            const local=stage==="registered"?localStage?.(String(row.draftId),String(row.config)):undefined;
            return {taskId,stage:local??stage};
          }
          if(work.revision!==row.revision)throw Error("progress revision mismatch");
          const owner={host:work.host,agent:work.agent};
          const run=transferState(this.db,taskId);
          if(!run || run.scope.pin.generation!==row.generation || work.phase==="uncertain")
            return {taskId,stage:work.phase,owner};
          const pin=run.scope.pin;
          if(pin.project!==project || pin.taskId!==taskId || pin.revision!==row.revision)
            throw Error("progress scope mismatch");
          const {phase,completed,total}=summarizeTransfer(run,work);
          const approval=phase==="received"?stepApprovalState(this.db,taskId,run.version):undefined;
          return {taskId,stage:phase==="cancelled"?"recalled":phase,owner,completed,total,approval};
        });
        return {project,tasks,more:rows.length>30};
      });
    },true);
  }

  transferProgress(scope:HandoffScope,evidence:string,includeApproval=true){
    return this.atomic(()=>{
      const progress=transferProgress(this.db,scope,evidence);
      if(!includeApproval || progress.phase!=="received")return progress;
      const stepApproval=stepApprovalState(this.db,scope.pin.taskId,progress.version);
      return stepApproval?{...progress,stepApproval}:progress;
    },true);
  }

  transferStatus(taskId:string){return transferState(this.db,taskId);}

  // Trusted local operator only. The isolated checkout must remain quiescent.
  async acceptReturnedWork(taskId:string,version:number,checkpoint:string,peerSha256:string,
      workspace:{repository:string;checkout:string}) {
    const prior=this.transferStatus(taskId);
    if(!prior || prior.version!==version)throw new Fault(409,"stale_return");
    const scope={...prior.scope,epoch:prior.scope.epoch+1,target:prior.owner};
    const {inspectReturnedWork}=await import("../orchestration/task3GitHandoff.ts");
    const scan=await inspectReturnedWork(prior.scope,scope,workspace);
    if(scan.checkpoint!==checkpoint)throw new Fault(409,"return_changed");
    const core=this.transferCore();
    return this.atomic(()=>acceptReturn(this.db,core,taskId,version,scan.previous,checkpoint,peerSha256));
  }

  requestTransferReview(taskId:string,evidence:string,proposal:Parameters<typeof requestReview>[3],expected:string) {
    return this.atomic(()=>requestReview(this.db,taskId,evidence,proposal,expected));
  }

  stageTransferReview(preview:Parameters<typeof stageReview>[1]) {
    return this.atomic(()=>stageReview(this.db,preview));
  }

  transferReview(taskId:string,authority:string) {
    return this.atomic(()=>reviewStatus(this.db,taskId,authority));
  }

  acceptedTransfer(authority:string,taskId:string,version:number,digest:string){
    return this.atomic(()=>{
      const r=transferState(this.db,taskId);
      if(!r || r.scope.pin.authority!==authority || r.version!==version || !r.verified?.acceptedAt ||
        r.verified.digest!==digest || r.phase!=="review")throw new Fault(409,"transfer_not_accepted");
      resumeTransfer(this.db,taskId,r.evidence,{action:"preview"});
      return r;
    });
  }

  finishPublication(authority:string,taskId:string,version:number,digest:string,commit:string){
    const core=this.transferCore();
    this.atomic(()=>finishPublication(this.db,core,authority,taskId,version,digest,commit));
  }

  acceptTransferResult(authority:string,taskId:string,version:number,digest:string){
    return this.atomic(()=>acceptTransferResult(this.db,authority,taskId,version,digest));
  }

  approveTransferReview(authority:string,input:Parameters<typeof authorizeReview>[3]) {
    const core=this.transferCore();
    return this.atomic(()=>authorizeReview(this.db,core,authority,input));
  }

  decideTransfer(d:Decision) {
    const core=this.transferCore();
    return this.atomic(()=>decideTransfer(this.db,core,d));
  }

  resumeTransfer(taskId:string,evidence:string,a:ResumeAction) {
    return this.atomic(()=>resumeTransfer(this.db,taskId,evidence,a));
  }

  consumeExecution(pin:DevelopmentPin,local?:import("../orchestration/developmentExecution.ts").LocalPlan,
      edit?:{paths:readonly string[];repository?:string}) {
    this.atomic(()=>{
      this.assertLocalExecution(pin.taskId);
      if(edit)this.assertEditAvailable(pin.project,edit.paths,edit.repository);
      if(local){
        if(pin.taskId!==pin.planningId || pin.draftId!==pin.planningId || pin.generation!==0 || pin.revision!==1 ||
          !/^official-plan:[a-f0-9]{64}$/.test(local.selectionId))throw new Fault(409,"execution_changed");
        this.db.prepare(`INSERT INTO developmentRequests
          (taskId,project,agent,epoch,submissionId,revision,goal,later,success,state,expiresAt,planningId,authority,selectionId,phase)
          VALUES(?,?,'端末管理者','local-owner',?,1,?,?,?,'closed',?,?,?,?,'completed')`)
          .run(pin.taskId,pin.project,pin.planningId,local.goal,local.later,local.success,this.clock(),
            pin.planningId,pin.authority,local.selectionId);
      }
      const row=this.executionSource(pin.planningId);
      if (!row || row.taskId!==pin.taskId || row.project!==pin.project || row.authority!==pin.authority ||
        row.phase!=="completed" || row.state!=="closed" || row.revision!==pin.revision ||
        row.generation!==pin.generation || (row.draftId && (row.draftId!==pin.draftId ||
          row.config!==pin.config || row.approval!==pin.approval))) throw new Fault(409,"execution_changed");
      this.db.prepare(`INSERT INTO developmentExecutions VALUES(?,?,?,?,?,?)
        ON CONFLICT(taskId) DO UPDATE SET generation=excluded.generation,authorizedAt=excluded.authorizedAt`)
        .run(pin.taskId,pin.draftId,pin.config,pin.approval,pin.generation+1,this.clock());
    });
  }

  recordDevelopment(authority:string, result: {requestId:string;projectId:string;phase:string}) {
    const terminal = ["completed","failed","interrupted","not-sent"].includes(result.phase);
    this.db.prepare(`UPDATE developmentRequests SET phase=?,state=? WHERE authority=? AND planningId=?
      AND project=? AND state='planning'`).run(result.phase,terminal ? "closed" : "planning",
        authority,result.requestId,result.projectId);
  }

  listAgendas(project: string) {
    return this.db
      .prepare(
        `SELECT agendaId,agent,submissionId,revision,goal,later,success,state,reason,at
      FROM agendas WHERE project=? ORDER BY rowid DESC`,
      )
      .all(project);
  }
  startAgenda(project: string, agendaId: string) {
    return this.atomic(() => {
      const result = this.db
        .prepare(
          `UPDATE agendas SET state='started',reason='meeting_started',at=?
        WHERE project=? AND agendaId=? AND state='pending'`,
        )
        .run(this.clock(), project, agendaId);
      const row = this.db
        .prepare("SELECT agendaId,state,reason,at FROM agendas WHERE project=? AND agendaId=?")
        .get(project, agendaId);
      if (!row) throw new Fault(404, "agenda_not_found");
      return { ...row, changed: !!result.changes };
    });
  }
  activityStatus(project: string) {
    return this.atomic(() => this.activity.status(project, this.clock()));
  }
  enableActivity(project: string, input: unknown) {
    const config = policy.parse(input);
    this.atomic(() => {
      this.activity.cancel(project);
      this.db
        .prepare(
          `UPDATE activityKeys SET boundary=(SELECT coalesce(max(seq),0) FROM chatMessages)
        WHERE epoch IN (SELECT epoch FROM members WHERE project=?)`,
        )
        .run(project);
      this.db
        .prepare("INSERT OR REPLACE INTO activityPolicy VALUES(?,?,1)")
        .run(project, JSON.stringify(config));
    });
  }
  grantActivity(project: string, agent: string, save: (token: string) => void) {
    this.atomic(() => {
      const m = this.db
        .prepare(
          `SELECT epoch FROM members WHERE project=? AND agent=? AND access='speak'
        AND state='active' AND revoked=0 AND expiresAt>?`,
        )
        .get(project, agent, this.clock());
      if (!m) throw new Fault(403, "active_speaker_required");
      const token = randomBytes(32).toString("base64url");
      this.activity.cancel(project, agent);
      this.db
        .prepare("INSERT OR REPLACE INTO activityKeys SELECT ?,?,coalesce(max(seq),0) FROM chatMessages")
        .run(String(m.epoch), digest(token));
      save(token);
    });
  }
  stopActivity(project: string, agent?: string) {
    this.atomic(() => {
      this.activity.cancel(project, agent);
      if (agent)
        this.db
          .prepare(
            "DELETE FROM activityKeys WHERE epoch IN (SELECT epoch FROM members WHERE project=? AND agent=?)",
          )
          .run(project, agent);
      else this.db.prepare("UPDATE activityPolicy SET enabled=0 WHERE project=?").run(project);
    });
  }
  revoke(project: string, agent: string) {
    return this.atomic(() => {
      this.activity.cancel(project, agent);
      return this.db
        .prepare("UPDATE members SET revoked=1 WHERE project=? AND agent=? AND revoked=0")
        .run(project, agent).changes;
    });
  }
  private roster(project: string, now: number) {
    return this.db
      .prepare(
        "SELECT agent,capabilities,access,state,seen FROM members WHERE project=? AND revoked=0 AND expiresAt>? AND state IN ('active','away') ORDER BY agent",
      )
      .all(project, now)
      .map((m) => ({
        agent: m.agent,
        capabilities: JSON.parse(String(m.capabilities)),
        access: m.access,
        presence: m.state === "away" ? "away" : Number(m.seen) + lease <= now ? "offline" : "online",
      }));
  }
  private head(project: string) {
    return Number(
      this.db.prepare("SELECT COALESCE(MAX(seq),0) AS n FROM opinions WHERE project=?").get(project)!.n,
    );
  }
  handle(token: string, input: unknown) {
    const parsed = request.safeParse(input);
    if (!parsed.success) throw new Fault(400, "invalid_v1_request");
    const r = parsed.data;
    return this.atomic(() => {
      const now = this.clock();
      const automatic = r.op === "reserveActivity" || r.op === "finishActivity" || r.op === "activityFeed";
      const row = this.db
        .prepare(
          automatic
            ? "SELECT m.*,k.secret AS activitySecret FROM members m JOIN activityKeys k USING(epoch) WHERE k.secret=? AND revoked=0 AND expiresAt>?"
            : "SELECT * FROM members WHERE secret=? AND revoked=0 AND expiresAt>?",
        )
        .get(digest(token), now);
      if (!row) throw new Fault(401, "invalid_credential");
      if (row.project !== r.project) throw new Fault(403, "forbidden");
      const m = { ...row, capabilities: JSON.parse(String(row.capabilities)) } as Member;
      const base = { version: 1, project: r.project, agent: m.agent, epoch: m.epoch };
      if (
        r.op.startsWith("meeting") || r.op === "developmentStatus" || r.op.endsWith("Development") ||
        r.op === "submitAgenda" ||
        r.op === "agendaStatus" ||
        r.op === "cancelAgenda"
      ) {
        if (m.access !== "speak" || m.state !== "active") throw new Fault(403, "active_speaker_required");
      }
      const receiptScope = automatic ? String(row.activitySecret) : m.epoch;
      const fingerprint = digest(JSON.stringify(r));
      if ("requestId" in r) {
        const prior = this.db
          .prepare("SELECT * FROM receipts WHERE epoch=? AND requestId=?")
          .get(receiptScope, r.requestId);
        if (prior) {
          if (prior.fingerprint !== fingerprint) throw new Fault(409, "request_conflict");
          const replay = JSON.parse(String(prior.result)) as Record<string, unknown>;
          if (r.op === "meetingReserve" && replay.usageId)
            this.meetings.checkReservation(m.project, r.agendaId, String(replay.usageId), now);
          if (r.op === "submitDevelopment" || r.op === "cancelDevelopment")
            return { ...base, op: r.op, requestId:r.requestId, ...this.developmentStatus(m.epoch, String(replay.submissionId), now) };
          return replay;
        }
      }
      const update = (state: string) =>
        this.db.prepare("UPDATE members SET state=?,seen=? WHERE epoch=?").run(state, now, m.epoch);
      const response: Record<string, unknown> = { ...base, op: r.op };
      if (r.op === "status") {
        Object.assign(response, {
          meetingVersion: 1,
          ownerReplyVersion: 1,
          ownerQuestion:
            m.state === "active" && m.access === "speak" ? this.meetings.question(m.epoch) : undefined,
          meetingInvites:
            m.state === "active" && m.access === "speak" ? this.meetings.invitations(m.epoch, now) : 0,
          developmentVersion: 1,
          continuityVersion: 1,
          agendaVersion: 1,
          access: m.access,
          capabilities: m.capabilities,
          state: m.state,
          expiresAt: m.expiresAt,
          cursor: m.cursor,
        });
      } else if (r.op === "accept" || r.op === "decline") {
        if (m.state !== "invited") throw new Fault(409, "not_invited");
        const state = r.op === "accept" ? "active" : "declined";
        // A new grant never exposes pre-join history.
        const head = this.head(r.project);
        this.db
          .prepare("UPDATE members SET cursor=?,offered=?,state=?,seen=? WHERE epoch=?")
          .run(head, head, state, now, m.epoch);
        if (state === "active") {
          this.db
            .prepare("INSERT INTO chatJoins SELECT ?,COALESCE(MAX(seq),0) FROM chatMessages")
            .run(m.epoch);
        }
        response.state = state;
      } else {
        if (m.state !== "active" && m.state !== "away") throw new Fault(403, "join_required");
        if (r.op === "quoteRecipients" || r.op === "quoteRevoke" || r.op === "quotePermit" || r.op === "quotePreview") {
          Object.assign(response, quotes(this.db, m, r, now));
        } else if (r.op === "resume" || r.op === "away") {
          const state = r.op === "resume" ? "active" : "away";
          if (r.op === "away") this.activity.cancel(m.project, m.agent);
          update(state);
          response.state = state;
        } else {
          if (m.state !== "active") throw new Fault(409, "resume_required");
          // Coalesce heartbeat writes on small always-on hosts.
          if (!automatic && now - m.seen >= 15000) update("active");
          switch (r.op) {
            case "submitDevelopment":
              this.db.prepare(`INSERT INTO developmentRequests
                (taskId,project,agent,epoch,submissionId,revision,goal,later,success,state,expiresAt)
                VALUES(?,?,?,?,?,?,?,?,?,'pending',?)`).run(randomUUID(),m.project,m.agent,m.epoch,r.requestId,
                  r.revision,r.goal,r.later,r.success,Math.min(now + 86400000,m.expiresAt));
              Object.assign(response, this.developmentStatus(m.epoch,r.requestId,now));
              break;
            case "cancelDevelopment":
            case "developmentStatus":
              Object.assign(response, this.developmentStatus(m.epoch,r.submissionId,now,r.op === "cancelDevelopment"));
              break;
            case "meetingList":
            case "meetingMinutes":
            case "meetingOwnerReply":
            case "meetingReply":
            case "meetingSpeak":
            case "meetingReserve":
            case "meetingSettle":
              Object.assign(response, this.meetings.handle(m, r, now));
              break;
            case "submitAgenda":
            case "cancelAgenda":
            case "agendaStatus": {
              const submissionId = r.op === "submitAgenda" ? r.requestId : r.submissionId;
              const scope = [m.project, m.epoch, submissionId];
              if (r.op === "submitAgenda") {
                this.db
                  .prepare(`INSERT INTO agendas VALUES(?,?,?,?,?,?,?,?,?,'pending','accepted',?)`)
                  .run(
                    randomUUID(),
                    m.project,
                    m.agent,
                    m.epoch,
                    submissionId,
                    r.revision,
                    r.goal,
                    r.later,
                    r.success,
                    now,
                  );
              } else if (r.op === "cancelAgenda") {
                this.db
                  .prepare(
                    `UPDATE agendas SET state='cancelled',reason='withdrawn',at=?
                  WHERE project=? AND epoch=? AND submissionId=? AND state='pending'`,
                  )
                  .run(now, ...scope);
              }
              const agenda = this.db
                .prepare(
                  `SELECT agendaId,submissionId,revision,state,reason,at FROM agendas
                WHERE project=? AND epoch=? AND submissionId=?`,
                )
                .get(...scope);
              if (!agenda) throw new Fault(404, "agenda_not_found");
              Object.assign(response, agenda);
              break;
            }
            case "activityFeed":
              Object.assign(response, this.activity.feed(m, r.channel));
              break;
            case "reserveActivity":
              Object.assign(response, this.activity.reserve(m, r, now));
              break;
            case "finishActivity":
              Object.assign(response, this.activity.finish(m, r, now));
              break;
            case "members":
              response.members = this.roster(r.project, now);
              break;
            case "react":
              if (m.access !== "speak") throw new Fault(403, "read_only");
              if (!this.chat.react(m, r)) throw new Fault(404, "message_not_found");
              Object.assign(response, { seq: r.seq, channel: r.channel, emoji: r.emoji, active: r.active });
              break;
            case "inbox":
              Object.assign(response, this.chat.inbox(m));
              break;
            case "readChat":
              this.chat.read(m, r);
              break;
            case "muteChat":
              this.chat.mute(m, r.muted);
              response.muted = r.muted;
              break;
            case "post":
            case "history": {
              const root = r.thread && this.chat.root(m, r.channel, r.thread);
              if (r.thread && !root) throw new Fault(404, "thread_not_found");
              if (r.op === "post") {
                if (m.access !== "speak") throw new Fault(403, "read_only");
                const post = this.chat.post(m, r, now, root ? String(root.actor) : undefined);
                this.db.prepare("INSERT INTO quoteAuthors VALUES(?,?)").run(post.seq, m.epoch);
                Object.assign(response, post);
              } else {
                const page = this.chat.history(m, r);
                this.chat.attachReactions(m, root ? [root, ...page.messages] : page.messages);
                Object.assign(response, page, { root });
              }
              break;
            }
            case "opinion": {
              if (m.access !== "speak") throw new Fault(403, "read_only");
              const seq = this.head(r.project) + 1;
              const event: Opinion = {
                version: 1,
                project: r.project,
                seq,
                eventId: randomUUID(),
                actor: m.agent,
                requestId: r.requestId,
                topic: r.topic,
                text: r.text,
                at: now,
                kind: "opinion",
              };
              this.db
                .prepare("INSERT INTO opinions VALUES(?,?,?)")
                .run(r.project, seq, JSON.stringify(event));
              Object.assign(response, { seq, eventId: event.eventId });
              break;
            }
            case "pull": {
              const events = this.db
                .prepare("SELECT body FROM opinions WHERE project=? AND seq>? ORDER BY seq LIMIT 50")
                .all(r.project, m.cursor)
                .map((x) => JSON.parse(String(x.body)) as Opinion);
              const through = events.at(-1)?.seq ?? m.cursor;
              if (through > m.offered)
                this.db.prepare("UPDATE members SET offered=? WHERE epoch=?").run(through, m.epoch);
              Object.assign(response, {
                events,
                through,
                cursor: m.cursor,
                more: through < this.head(r.project),
              });
              break;
            }
            case "ack":
              if (r.through > m.offered || r.through < m.cursor) throw new Fault(409, "invalid_cursor");
              this.db.prepare("UPDATE members SET cursor=? WHERE epoch=?").run(r.through, m.epoch);
              response.cursor = r.through;
              break;
          }
        }
      }
      if ("requestId" in r) {
        response.requestId = r.requestId;
        this.db
          .prepare("INSERT INTO receipts VALUES(?,?,?,?)")
          .run(receiptScope, r.requestId, fingerprint, JSON.stringify(response));
      }
      return response;
    });
  }
}
