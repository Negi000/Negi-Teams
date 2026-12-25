// Single private draft per destination step. A reconnect changes the offer
// deadline, so only restore the text, never the consent or approval.
import {createHash,randomUUID} from "node:crypto";
import {lstat,open,rename,rm} from "node:fs/promises";
import {z} from "zod";

const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
const saved=z.strictObject({binding:z.string(),replacement:z.string(),digest:z.string()});

export async function localDraft(path:string,binding:string,replacement?:string){
  if(replacement!==undefined){
    const temp=path+"."+randomUUID()+".tmp";
    const handle=await open(temp,"wx",0o600);
    try{
      try{
        await handle.writeFile(JSON.stringify({binding,replacement,digest:sha(binding+replacement)}));
        await handle.sync();
      }finally{await handle.close();}
      await rename(temp,path);
    }finally{await rm(temp,{force:true});}
    return;
  }
  const stat=await lstat(path).catch((e:NodeJS.ErrnoException)=>{
    if(e.code!=="ENOENT")throw e;
  });
  if(!stat)return;
  if(!stat.isFile()||stat.nlink!==1||stat.size>400000)throw Error("Invalid local draft");
  const handle=await open(path,"r");
  try{
    const current=await handle.stat();
    if(current.dev!==stat.dev||current.ino!==stat.ino||current.size!==stat.size)throw Error("Draft changed");
    const row=saved.parse(JSON.parse(await handle.readFile("utf8")));
    if(row.binding!==binding||row.digest!==sha(binding+row.replacement))throw Error("Draft mismatch");
    return row.replacement;
  }finally{await handle.close();}
}
