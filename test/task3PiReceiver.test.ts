import {test} from "node:test";
import assert from "node:assert/strict";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mkdir,mkdtemp,realpath,rm,writeFile} from "node:fs/promises";
import {createPiReceiver} from "../src/server/orchestration/task3PiReceiver.ts";

test("Pi receiver requires an explicit local ChatGPT login and never sends a turn at startup",
  {skip:process.platform!=="linux"},async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),"pi-receiver-")));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const executable=join(root,"codex"),codexHome=join(root,"home");
  await mkdir(codexHome);
  const peer={mode:"receive",hostname:"127.0.0.1",port:43001,ca:root,cert:root,key:root,
    peerSha256:"e".repeat(64),target:{host:"pi",agent:"codex"},project:"walk",repositoryId:"walk",
    repository:root,checkoutRoot:root,hooksRoot:root,receiptRoot:root};
  const profile={project:"walk",repository:root,allowedPaths:["walk.mjs"],executable,codexHome,
    model:"example",effort:"medium",verification:[{requirement:"test",program:process.execPath,args:[],timeoutMs:1000}]};
  await writeFile(executable,`#!${process.execPath}
if(process.argv[2]==="--version"){console.log("codex-cli 0.180.0");process.exit(0)}
if(process.env.OPENAI_API_KEY||process.env.CODEX_API_KEY||!process.argv.includes("--forced-login-method"))process.exit(1)
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
  const {id,method}=JSON.parse(line)
  if(method==="initialized")return
  if(method!=="initialize"&&method!=="account/read")process.exit(2)
  const result=method==="initialize"?{userAgent:"negi_teams_connection/0.180.0"}:
    {requiresOpenaiAuth:true,account:{type:require("node:fs").existsSync(process.env.CODEX_HOME+"/login")?"chatgpt":"apiKey",email:"trial@example.invalid",planType:"plus"}}
  console.log(JSON.stringify({id,result}))
})
`,{mode:0o700});
  await assert.rejects(createPiReceiver(peer,profile,()=>false));
  await writeFile(join(codexHome,"login"),"");
  await assert.rejects(createPiReceiver({...peer,mode:"send"},profile,()=>false));
  await assert.rejects(createPiReceiver(peer,{...profile,repository:codexHome},()=>false));
  await assert.rejects(createPiReceiver(peer,profile,()=>true));
  const receiver=await createPiReceiver(peer,profile,()=>false);
  assert.deepEqual(receiver.info(),{project:"walk",mode:"receive",target:peer.target});
  receiver.close();
  assert.equal(receiver.info(),undefined);
});
