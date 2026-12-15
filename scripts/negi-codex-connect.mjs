// Local connection/progress console using the same production routes. It does not
// start the Master, legacy PTYs, project writers or the Task scheduler.
// Run: node --import tsx scripts/negi-codex-connect.mjs
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { CodexSubscriptionConnection, locateSubscriptionCodex } from "../src/server/orchestration/codexSubscription.ts";
import { createCodexSubscriptionHttp } from "../src/server/orchestration/codexSubscriptionHttp.ts";
const root=process.env.NEGI_CODEX_CONNECTION_ROOT??"D:\\NegiTeamsData\\codex-connection";
const service=new CodexSubscriptionConnection({executable:await locateSubscriptionCodex(),dataRoot:root});
const auth={token:randomBytes(32).toString("hex")};
const cookieName="negi_connection_"+randomBytes(8).toString("hex");
const route=createCodexSubscriptionHttp(service,auth,cookieName);
let expectedHost="",closing=false;
const server=createServer(async(req,res)=>{
  if(req.headers.host!==expectedHost||!["127.0.0.1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress??"")){
    res.writeHead(403);res.end();return;
  }
  if(req.method==="GET"&&["/","/login","/codex-connection","/development-progress"].includes((req.url??"").split("?")[0])){
    // This stand-alone console binds only a random local port with an exact Host.
    // Use a per-process name: cookies ignore ports, so reusing ebi_auth would
    // overwrite the existing main application's login in the same browser.
    res.setHeader("Set-Cookie",`${cookieName}=${auth.token}; HttpOnly; SameSite=Strict; Path=/`);
    req.headers.cookie=`${cookieName}=${auth.token}`;
  }
  try{
    const url=new URL(req.url??"/",`http://${expectedHost}`);
    if(url.pathname==="/login"&&req.method==="GET"){const destination=url.searchParams.get("returnTo");res.writeHead(302,{Location:destination==="/development-progress"?destination:"/codex-connection","Cache-Control":"no-store"});res.end();return;}
    if(url.pathname==="/negi-icon.svg"&&req.method==="GET"){res.writeHead(200,{"Content-Type":"image/svg+xml"});res.end(await readFile(new URL("../public/negi-icon.svg",import.meta.url)));return;}
    if(url.pathname==="/"){res.writeHead(302,{Location:"/codex-connection"});res.end();return;}
    if(!await route(req,res,url)){res.writeHead(404);res.end();}
  }catch{if(!res.headersSent)res.writeHead(500);res.end();}
});
await new Promise(ready=>server.listen(Number(process.env.NEGI_CONNECT_PORT??0),"127.0.0.1",ready));
expectedHost=`127.0.0.1:${server.address().port}`;
console.log(JSON.stringify({url:`http://${expectedHost}/codex-connection`,progressUrl:`http://${expectedHost}/development-progress`,dataRoot:root}));
async function stop(){if(closing)return;closing=true;server.close();await service.stop();server.closeAllConnections();}
process.on("SIGINT",()=>{void stop();});process.on("SIGTERM",()=>{void stop();});
