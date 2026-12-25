// A Pi can suggest text for a received edit without being a Windows execution
// authority. Only the operator's local registration selects paths and commands.
import {spawn,execFile} from "node:child_process";
import {createHash,randomUUID} from "node:crypto";
import {lstat,mkdtemp,realpath,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {isAbsolute,join} from "node:path";
import {promisify} from "node:util";
import {z} from "zod";
import {cliEnvironment,codexConnectionArgs,codexInitialize,matchesCodexVersion,officialVersion} from "../backends/officialCli.ts";
import {AppServerTransport} from "../master/appServerTransport.ts";
import {OfficialTask3Plan} from "./officialTask3Plan.ts";
import {localChecks} from "./task3TransferVerification.ts";
import {reviewPath} from "./transferProposal.ts";
import {createPair} from "./task3Pair.ts";

const path=z.string().refine(isAbsolute);
const registration=z.strictObject({
  project:z.string().min(1),repository:path,allowedPaths:z.array(reviewPath).min(1),
  verification:localChecks,executable:path,codexHome:path,model:z.string().min(1),effort:z.string().min(1)
});
const account=z.object({requiresOpenaiAuth:z.literal(true),account:z.object({
  type:z.literal("chatgpt"),email:z.string().min(1),planType:z.string().min(1)
})});
function check(ok:unknown):asserts ok{if(!ok)throw Error("Pi subscription unavailable");}

export async function createPiReceiver(pair:unknown,raw:unknown,held:()=>boolean){
  const c=registration.parse(raw);
  const peer=z.object({mode:z.literal("receive"),project:z.literal(c.project),repository:z.literal(c.repository).default(c.repository)}).parse(pair);
  check(process.platform==="linux" && !held() && (await lstat(c.executable)).isFile() &&
    await realpath(c.codexHome)===c.codexHome && (await lstat(c.codexHome)).isDirectory());
  const profile={active:true,project:peer.project,repository:peer.repository,
    allowedPaths:c.allowedPaths,config:{verification:c.verification}};
  const selectionRef=randomUUID();
  let busy=false,closed=false;
  let stop:(()=>void)|undefined;
  const blocked=()=>closed||held();
  async function session<T>(work:(rpc:AppServerTransport,turn:OfficialTask3Plan,identity:()=>Promise<string>,cwd:string)=>Promise<T>){
    check(!blocked()&&!busy);
    busy=true;
    let cwd:string|undefined;
    try{
      cwd=await mkdtemp(join(tmpdir(),"negi-pi-draft-"));
      const env=cliEnvironment(c.executable,c.codexHome,cwd);
      const {stdout}=await promisify(execFile)(c.executable,["--version"],{cwd,env,timeout:5000,maxBuffer:4096});
      const version=officialVersion("codex",stdout);
      check(version&&!blocked());
      const child=spawn(c.executable,[...codexConnectionArgs(),"--forced-login-method","chatgpt"],{cwd,env,stdio:"pipe"});
      const exited=new Promise<boolean>(resolve=>child.once("close",code=>resolve(code===0)));
      child.stderr.resume();
      const turn=new OfficialTask3Plan();
      const rpc=new AppServerTransport(child.stdout,child.stdin,{onNotification:turn.observe,onClose:turn.reject,
        onServerRequest(){turn.reject();rpc.close();}});
      child.once("error",()=>rpc.close());
      stop=()=>{rpc.close();child.stdin.end();};
      try{
        const init=codexInitialize();init.capabilities.experimentalApi=true;
        const reply=z.object({userAgent:z.string()}).parse(await rpc.request("initialize",init));
        check(matchesCodexVersion(reply.userAgent,version));
        rpc.notify("initialized",{});
        const identity=async()=>{
          const {account:a}=account.parse(await rpc.request("account/read",{refreshToken:false}));
          return createHash("sha256").update(JSON.stringify([selectionRef,version,a.email,a.planType])).digest("hex");
        };
        return await work(rpc,turn,identity,cwd);
      }finally{
        stop();stop=undefined;
        const timer=setTimeout(()=>child.kill("SIGKILL"),5000);
        const ok=await exited;clearTimeout(timer);
        if(!ok)closed=true;
        check(ok);
      }
    }finally{
      if(cwd)await rm(cwd,{recursive:true,force:true});
      busy=false;
    }
  }
  const selected=await session(async(_rpc,_turn,identity)=>identity());
  const pairService=createPair(pair,blocked,null,{
    status:()=>({selectedAccount:blocked()?undefined:{ready:true,selectionRef}}),
    async suggestHandoff(input,beforeSend){
      check(input.model===c.model&&input.effort===c.effort);
      return session(async(rpc,turn,identity,cwd)=>{
        check(await identity()===selected);
        return turn.draft(rpc,{...input,cwd},async()=>{
          check(!blocked()&&await identity()===selected);
          await beforeSend();
          check(!blocked()&&await identity()===selected);
        });
      });
    }
  },[profile]);
  return {...pairService,close(){closed=true;stop?.();pairService.close();}};
}
