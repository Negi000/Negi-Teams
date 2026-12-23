// Core operator only. Never expose this CLI through the participant server.
import {join} from "node:path";
import {readFile,stat} from "node:fs/promises";
import {Participants} from "../src/server/participants/store.ts";
const [op,arg,...extra]=process.argv.slice(2);
if(!process.env.EBI_PARTICIPANTS_DIR||!arg||extra.length||!["status","confirm","stage"].includes(op))
  throw Error("Set EBI_PARTICIPANTS_DIR. status TASK_ID | stage PREVIEW.json | confirm LOCAL_DECISION.json");
const path=join(process.env.EBI_PARTICIPANTS_DIR,"participants.sqlite");
if(!(await stat(path)).isFile())throw Error("existing Core required");
const db=new Participants(path);
try{
  const run=op==="status"?db.transferStatus(arg):op==="stage"?db.stageTransferReview(JSON.parse(await readFile(arg,"utf8"))):db.decideTransfer(JSON.parse(await readFile(arg,"utf8")));
  if(!run)throw Error("transfer unavailable");
  const {evidence,approval,...info}=run;
  console.log(JSON.stringify(info,null,2));
}finally{db.close();}
