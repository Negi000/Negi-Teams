import type { IncomingMessage, ServerResponse } from "node:http";
import { parseCookie, tokenMatches, type AuthConfig } from "../auth.ts";
import type { AccountIdentityService } from "./accountIdentityService.ts";
import { accountIdentityPageHtml } from "./accountIdentityPage.ts";

/** Readiness is local-only. An explicit authenticated action can observe the
 * preselected source; paths, keys and account identifiers never come from HTTP. */
export function createAccountIdentityHttp(service: Pick<AccountIdentityService, "inspect"> & Partial<Pick<AccountIdentityService,"observeSelected">>, auth: AuthConfig) {
  const token = auth.token;
  return async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    if (!["/account-identity","/api/account-identity/status","/api/account-identity/observe"].includes(url.pathname)) return false;
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      res.end(JSON.stringify(value));
    };
    if (!token) { json(503, { error: "Account status requires server authentication" }); return true; }
    const cookie = parseCookie(req.headers.cookie, "ebi_auth");
    if (!cookie || !tokenMatches(cookie, token)) {
      if(url.pathname==="/account-identity"&&req.method==="GET"){res.writeHead(302,{Location:"/login?returnTo=/account-identity","Cache-Control":"no-store"});res.end();}
      else json(401, { error: "Authentication required" });return true;
    }
    if(url.pathname==="/account-identity"&&req.method==="GET"){
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"});res.end(accountIdentityPageHtml());return true;
    }
    const observing=url.pathname.endsWith("/observe"),method=observing?"POST":"GET";
    if (req.method !== method) { res.setHeader("Allow", method); json(405, { error: "Method not allowed" }); return true; }
    if(!observing){try { json(200, await service.inspect()); } catch { json(503, { error: "Account status unavailable" }); }return true;}
    let origin:URL|null=null;try{origin=new URL(String(req.headers.origin));}catch{/* reject */}
    if(!origin||!["http:","https:"].includes(origin.protocol)||origin.origin!==req.headers.origin||origin.host!==req.headers.host){
      json(403,{error:"同じ画面から操作してください。"});return true;
    }
    try{
      if(!service.observeSelected||req.headers["content-type"]?.split(";",1)[0]?.trim()!=="application/json")throw Error();
      const chunks:Buffer[]=[];let size=0;
      for await(const part of req){const bytes=Buffer.from(part);size+=bytes.length;if(size>2048)throw Error();chunks.push(bytes);}
      const input:unknown=JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).length!==1||!("selectionRef" in input)||
        typeof input.selectionRef!=="string"||!/^source-[a-f0-9]{64}$/.test(input.selectionRef))throw Error();
      const result=await service.observeSelected(input.selectionRef);
      // This JSON is a display result. It deliberately excludes process proof
      // and cannot recreate the private observation brand or Task authority.
      json(200,{schema:result.schema,observedAt:result.at,selectionRef:result.sourceRef,sourceVersion:result.sourceVersion,
        selectedAccountMatched:result.selectedAccountMatched,taskProvenance:"none",registered:false,executionEnabled:false,
        accountProvenanceVerified:false,configuredAccountMatched:false,originalDispatchAccountVerified:false,
        canClose:false,schedulerSettled:false,automaticResend:false});
    }catch{json(409,{error:"アカウントを照合できませんでした。選択元と保存状態を確認してください。"});}
    return true;
  };
}
