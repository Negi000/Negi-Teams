import {readFile} from "node:fs/promises";
import {previewResume,executeResume,recoverResume} from "../src/server/orchestration/task3Resume.ts";
const [op,path,approval,...extra]=process.argv.slice(2);
if(!path||extra.length||!(op==="execute"?approval:["preview","recover"].includes(op)&&!approval))
  throw Error("preview LOCAL.json | execute LOCAL.json APPROVAL | recover LOCAL.json");
const config=JSON.parse(await readFile(path,"utf8"));
console.log(JSON.stringify(await (op==="preview"?previewResume(config):
  op==="execute"?executeResume(config,approval):recoverResume(config)),null,2));
