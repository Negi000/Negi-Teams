import { spawn } from "node:child_process";
import { mkdir, lstat, realpath } from "node:fs/promises";
import { join, dirname } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { coreStateDirectory } from "../coreStatePaths.ts";
import { attestedSupervisorCommand } from "./windowsRootAttestation.ts";
import { accountRuntimeLocation } from "./accountRuntimePackage.ts";
import { directoryChain, assertDirectoryChain, pathIdentity, type DirectoryIdentity } from "./accountCandidatePaths.ts";

type CleanupDirectory = Readonly<{ path:string;dev:bigint;ino:bigint }>;
const source=String.raw`
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;
public static class NegiJob {
  const uint READ=0x80000000,DELETE=0x10000,SHARE_READ=1,OPEN=3,BACKUP=0x02000000,NOFOLLOW=0x00200000;
  [StructLayout(LayoutKind.Sequential)] struct INFO {public uint attributes;public System.Runtime.InteropServices.ComTypes.FILETIME created,accessed,written;public uint volume,sizeHigh,sizeLow,links,indexHigh,indexLow;}
  [StructLayout(LayoutKind.Sequential)] struct DISPOSITION {[MarshalAs(UnmanagedType.Bool)] public bool delete;}
  [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct FIND_DATA {public uint attributes;public System.Runtime.InteropServices.ComTypes.FILETIME created,accessed,written;public uint sizeHigh,sizeLow,reserved0,reserved1;[MarshalAs(UnmanagedType.ByValTStr,SizeConst=260)]public string name;[MarshalAs(UnmanagedType.ByValTStr,SizeConst=14)]public string alternate;}
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateFile(string path,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetFileInformationByHandle(SafeFileHandle handle,out INFO info);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern uint GetFinalPathNameByHandle(SafeFileHandle handle,StringBuilder value,uint size,uint flags);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetFileInformationByHandle(SafeFileHandle handle,int kind,ref DISPOSITION value,uint size);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr FindFirstFile(string pattern,out FIND_DATA value);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool FindNextFile(IntPtr handle,out FIND_DATA value);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool FindClose(IntPtr handle);
  static void Require(bool value){if(!value)throw new InvalidOperationException("Owned cleanup held");}
  static string Final(SafeFileHandle handle){var text=new StringBuilder(32768);uint n=GetFinalPathNameByHandle(handle,text,(uint)text.Capacity,0);Require(n>0&&n<text.Capacity);string path=text.ToString();if(path.StartsWith(@"\\?\"))path=path.Substring(4);return path;}
  static bool Same(string a,string b){return String.Equals(a.TrimEnd('\\'),b.TrimEnd('\\'),StringComparison.OrdinalIgnoreCase);}
  static string NativePath(string path){return path.StartsWith(@"\\?\")?path:@"\\?\"+path;}
  static string Parent(string path){int slash=path.LastIndexOf('\\');Require(slash>=2);return slash==2?path.Substring(0,3):path.Substring(0,slash);}
  static string Leaf(string path){return path.Substring(path.LastIndexOf('\\')+1);}
  static bool Canonical(string path){
    if(path==null||path.Length<3||path.Length>4096||!Char.IsLetter(path[0])||path[1]!=':'||path[2]!='\\')return false;
    if(path.Length==3)return true;
    foreach(string part in path.Substring(3).Split('\\')){
      if(part.Length==0||part=="."||part==".."||part.EndsWith(".")||part.EndsWith(" ")||System.Text.RegularExpressions.Regex.IsMatch(part,@"[\x00-\x1f\x7f/<>""|?*:]|^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)",System.Text.RegularExpressions.RegexOptions.IgnoreCase))return false;
    }return true;
  }
  static INFO Inspect(SafeFileHandle handle,string path){INFO info;Require(GetFileInformationByHandle(handle,out info));Require(Same(Final(handle),path));Require((info.attributes&0x400)==0);return info;}
  static SafeFileHandle Open(string path,bool deleting){var handle=CreateFile(NativePath(path),READ|(deleting?DELETE:0),SHARE_READ,IntPtr.Zero,OPEN,BACKUP|NOFOLLOW,IntPtr.Zero);Require(!handle.IsInvalid);return handle;}
  static void Mark(SafeFileHandle handle){var value=new DISPOSITION{delete=true};Require(SetFileInformationByHandle(handle,4,ref value,(uint)Marshal.SizeOf(typeof(DISPOSITION))));}
  static int entries=0;
  static IEnumerable<string> Children(string path){
    FIND_DATA data;var search=FindFirstFile(NativePath(path)+@"\*",out data);
    if(search==new IntPtr(-1)){Require(Marshal.GetLastWin32Error()==2);yield break;}
    try{do{if(data.name!="."&&data.name!=".."){Require(data.name!=null&&data.name.Length>0&&!data.name.Contains("\\")&&!data.name.Contains("/"));yield return path+"\\"+data.name;}}while(FindNextFile(search,out data));Require(Marshal.GetLastWin32Error()==18);}
    finally{FindClose(search);}
  }
  static void Empty(string path,SafeFileHandle handle,int depth){
    Require(depth<64);
    foreach(string entry in Children(path)){
      Require(++entries<=4096);
      using(var child=Open(entry,true)){
        var info=Inspect(child,entry);
        if((info.attributes&0x10)!=0)Empty(entry,child,depth+1);
        else Require(info.links==1);
        Mark(child);
      }
    }
    // The parent directory remains pinned without delete sharing while every
    // child is opened no-follow and pinned through its handle disposition.
    Inspect(handle,path);
  }
  static ulong Parse(object value){ulong n;Require(value is string&&UInt64.TryParse((string)value,out n));return UInt64.Parse((string)value);}
  public static int Run(string[] args){
    var pins=new List<SafeFileHandle>();
    try{
      // ASCII bootstrap avoids redirected-console code pages for Unicode paths.
      string line=Console.ReadLine();Require(line!=null&&line.Length<=699052);byte[] bytes=Convert.FromBase64String(line);Require(bytes.Length<=524288&&Convert.ToBase64String(bytes)==line);
      var json=new JavaScriptSerializer();json.MaxJsonLength=524288;
      var config=json.Deserialize<Dictionary<string,object>>(new UTF8Encoding(false,true).GetString(bytes));Require(config.Count==3&&config.ContainsKey("directories")&&config.ContainsKey("nonce")&&config.ContainsKey("target"));
      string nonce=config["nonce"] as string,target=config["target"] as string;Require(nonce!=null&&System.Text.RegularExpressions.Regex.IsMatch(nonce,"^[a-f0-9]{64}$"));
      var rows=config["directories"] as System.Collections.IList;Require(rows!=null&&rows.Count>=2&&rows.Count<=64);string previous=null;
      for(int index=0;index<rows.Count;index++){
        var row=rows[index] as Dictionary<string,object>;Require(row!=null&&row.Count==3&&row.ContainsKey("path")&&row.ContainsKey("dev")&&row.ContainsKey("ino"));
        string path=row["path"] as string;Require(Canonical(path));
        if(index==0)Require(path.Length==3);else Require(Same(Parent(path),previous));
        bool last=index==rows.Count-1;var handle=Open(path,last);pins.Add(handle);var info=Inspect(handle,path);Require((info.attributes&0x10)!=0);
        ulong ino=((ulong)info.indexHigh<<32)|info.indexLow;Require(info.volume==Parse(row["dev"])&&ino==Parse(row["ino"]));previous=path;
      }
      Require(Same(previous,target)&&System.Text.RegularExpressions.Regex.IsMatch(Leaf(target),"^run-[a-f0-9]{32}$")&&String.Equals(Leaf(Parent(target)),"runs",StringComparison.OrdinalIgnoreCase));
      // No destructive operation runs until the original target and complete
      // ancestry have been opened and matched. Pins deny concurrent rename.
      var owned=pins[pins.Count-1];Empty(target,owned,0);Mark(owned);
      for(int i=pins.Count-1;i>=0;i--)pins[i].Dispose();pins.Clear();
      Console.WriteLine("{\"deleted\":true,\"nonce\":\""+nonce+"\"}");return 0;
    }catch{Console.Error.WriteLine("Owned cleanup unavailable");return 1;}
    finally{for(int i=pins.Count-1;i>=0;i--)pins[i].Dispose();}
  }
}`;

let tempRootPromise:Promise<Readonly<{path:string;chain:readonly DirectoryIdentity[]}>>|null=null;
async function helperTempRoot():Promise<string>{
  if(!tempRootPromise)tempRootPromise=(async()=>{
    const state=coreStateDirectory(accountRuntimeLocation().applicationRoot);
    await directoryChain(dirname(state));
    for(const path of [state,join(state,"account-cleanup")]){
      try{await lstat(path);}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;
        try{await mkdir(path);}catch(created){if((created as NodeJS.ErrnoException).code!=="EEXIST")throw created;}}
      await directoryChain(path);if(pathIdentity(await realpath(path))!==pathIdentity(path))throw Error();
    }
    const path=join(state,"account-cleanup");
    return Object.freeze({path,chain:await directoryChain(path)});
  })();
  const root=await tempRootPromise;await assertDirectoryChain(root.path,root.chain);return root.path;
}

/** Internal selected-run owner only. The native helper pins the exact target
 * with DELETE access and no delete/write sharing, traverses no reparse points,
 * and applies disposition to the same handles. No pathname recursive delete. */
export async function removeOwnedWindowsRun(target:string,chain:readonly CleanupDirectory[]):Promise<void>{
  try{
    if(process.platform!=="win32"||chain.length<2||chain.length>64||chain[0]?.path!==target||dirname(target)===target)throw Error();
    const temp=await helperTempRoot(),command=await attestedSupervisorCommand(source,"negi-job-"+randomUUID()),nonce=randomBytes(32).toString("hex");
    const directories=[...chain].reverse().map(row=>({path:row.path,dev:row.dev.toString(),ino:row.ino.toString()}));
    const input=JSON.stringify({target,nonce,directories});if(Buffer.byteLength(input)>524288)throw Error();
    await new Promise<void>((resolve,reject)=>{
      const env={HOME:temp,USERPROFILE:temp,TEMP:temp,TMP:temp,APPDATA:temp,LOCALAPPDATA:temp,
        PATH:"C:\\Windows\\System32;C:\\Windows",SystemRoot:"C:\\Windows",WINDIR:"C:\\Windows",PSModuleAnalysisCachePath:"NUL",PSDisableModuleAnalysisCacheCleanup:"1"};
      const child=spawn(command.executable,command.args,{cwd:temp,env,stdio:["pipe","pipe","pipe"],windowsHide:true,shell:false});
      let output="",errorBytes=0,failed=false;
      const fail=()=>{failed=true;child.kill();};const timer=setTimeout(fail,15000);
      child.stdout.on("data",chunk=>{output+=chunk.toString();if(Buffer.byteLength(output)>1024)fail();});
      child.stderr.on("data",chunk=>{errorBytes+=chunk.length;if(errorBytes>65536)fail();});
      child.on("error",()=>{clearTimeout(timer);reject(Error());});child.stdin.on("error",fail);
      child.on("close",code=>{clearTimeout(timer);try{const result=JSON.parse(output);if(failed||code!==0||result.deleted!==true||result.nonce!==nonce||Object.keys(result).sort().join(",")!=="deleted,nonce")throw Error();resolve();}catch{reject(Error());}});
      child.stdin.end(Buffer.from(input,"utf8").toString("base64")+"\n","ascii");
    });
  }catch{throw Error("Owned run cleanup unavailable");}
}
