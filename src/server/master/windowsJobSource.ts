// Trusted supervisor source, compiled by the parent into its private run output.
// Windows 10+ JOB_LIST assigns containment atomically at CreateProcess, avoiding
// the suspended-but-unassigned orphan window. No shell or breakaway is enabled.
import { WINDOWS_ATTESTED_SUPERVISOR } from "./windowsRootAttestation.ts";

export const windowsJobSource = String.raw`
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

public class NegiJob {
  const uint INVALID_HANDLE_VALUE=0xffffffff;
  const uint CREATE_NEW=1,OPEN_EXISTING=3;
  const uint GENERIC_READ=0x80000000,GENERIC_WRITE=0x40000000,DELETE_ACCESS=0x00010000,SYNCHRONIZE=0x00100000;
  const uint FILE_SHARE_READ=1,FILE_SHARE_WRITE=2,FILE_SHARE_DELETE=4;
  const uint FILE_ATTRIBUTE_NORMAL=0x80,FILE_ATTRIBUTE_REPARSE_POINT=0x400;
  const uint FILE_FLAG_BACKUP_SEMANTICS=0x02000000,FILE_FLAG_OPEN_REPARSE_POINT=0x00200000;
  const uint FILE_FLAG_WRITE_THROUGH=0x80000000;
  const uint PROCESS_QUERY_LIMITED_INFORMATION=0x1000;
  const int ERROR_FILE_NOT_FOUND=2,ERROR_PATH_NOT_FOUND=3,ERROR_INVALID_PARAMETER=87;
  [StructLayout(LayoutKind.Sequential)] struct IO_COUNTERS { public ulong a,b,c,d,e,f; }
  [StructLayout(LayoutKind.Sequential)] struct BASIC_LIMIT {
    public long a,b; public uint flags; public UIntPtr min,max; public uint active;
    public UIntPtr affinity; public uint priority,scheduling;
  }
  [StructLayout(LayoutKind.Sequential)] struct EXT_LIMIT {
    public BASIC_LIMIT basic; public IO_COUNTERS io; public UIntPtr process,job,peakProcess,peakJob;
  }
  [StructLayout(LayoutKind.Sequential)] struct ACCOUNT {
    public long a,b,c,d; public uint faults,total,active,terminated;
  }
  [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct STARTUP {
    public uint cb; public string reserved,desktop,title; public uint x,y,w,h,charsX,charsY,fill,flags;
    public ushort show,reserved2; public IntPtr reservedPtr,input,output,error;
  }
  [StructLayout(LayoutKind.Sequential)] struct STARTUP_EX { public STARTUP startup; public IntPtr attributes; }
  [StructLayout(LayoutKind.Sequential)] struct PROCESS { public IntPtr process,thread; public uint pid,tid; }
  [StructLayout(LayoutKind.Sequential)] struct FILETIME_NATIVE { public uint low,high; }
  [StructLayout(LayoutKind.Sequential)] struct BY_HANDLE_FILE_INFORMATION {
    public uint attributes,creationLow,creationHigh,lastAccessLow,lastAccessHigh,lastWriteLow,lastWriteHigh;
    public uint volumeSerial,fileSizeHigh,fileSizeLow,numberOfLinks,fileIndexHigh,fileIndexLow;
  }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attrs,string name);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int type,ref EXT_LIMIT value,uint size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int type,out ACCOUNT value,uint size,IntPtr length);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,uint flags,ref IntPtr size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr attr,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
  [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref STARTUP_EX startup,out PROCESS process);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int id);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool DuplicateHandle(IntPtr source,IntPtr handle,IntPtr target,out IntPtr duplicate,uint access,bool inherit,uint options);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle,uint ms);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool PeekNamedPipe(IntPtr pipe,IntPtr buffer,uint size,IntPtr read,out uint available,IntPtr remaining);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateFile(string name,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetFileInformationByHandle(IntPtr handle,out BY_HANDLE_FILE_INFORMATION information);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern uint GetFinalPathNameByHandle(IntPtr handle,StringBuilder path,uint length,uint flags);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetFileInformationByHandle(IntPtr file,int kind,IntPtr information,uint size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool WriteFile(IntPtr file,byte[] buffer,uint bytes,out uint written,IntPtr overlapped);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool FlushFileBuffers(IntPtr file);
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,uint pid);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetProcessTimes(IntPtr process,out FILETIME_NATIVE creation,out FILETIME_NATIVE exit,out FILETIME_NATIVE kernel,out FILETIME_NATIVE user);


  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool QueryFullProcessImageName(IntPtr process,uint flags,StringBuilder name,ref uint length);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr process,IntPtr job,out bool inside);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetNamedPipeServerProcessId(IntPtr pipe,out uint pid);

  static void Check(bool ok,string operation) { if(!ok) { int error=Marshal.GetLastWin32Error(); throw new Win32Exception(error,operation+" ("+error+")"); } }
  static bool Invalid(IntPtr value) { return value==IntPtr.Zero||value.ToInt64()==-1; }
  static string Quote(string value) {
    var b=new StringBuilder("\""); int slashes=0;
    foreach(char c in value) {
      if(c=='\\') {slashes++;continue;}
      if(c=='\"') b.Append('\\',slashes*2+1); else b.Append('\\',slashes);
      slashes=0;b.Append(c);
    }
    return b.Append('\\',slashes*2).Append('\"').ToString();
  }
  static uint Active(IntPtr job) {
    ACCOUNT a; Check(QueryInformationJobObject(job,1,out a,(uint)Marshal.SizeOf(typeof(ACCOUNT)),IntPtr.Zero),"QueryJob"); return a.active;
  }
  static byte[] DecodeBase64Url(string value) {
    var text=value.Replace('-','+').Replace('_','/');switch(text.Length%4){case 2:text+="==";break;case 3:text+="=";break;case 1:throw new Exception("Private key encoding invalid");}
    return Convert.FromBase64String(text);
  }
  static byte[] RequiredBytes(Dictionary<string,object> map,string key) {
    object value;if(!map.TryGetValue(key,out value)||!(value is string))throw new Exception("Private key field invalid");return DecodeBase64Url((string)value);
  }
  static byte[] RequiredBytes(Dictionary<string,object> map,string key,int width) {
    byte[] value=RequiredBytes(map,key);if(value.Length>width)throw new Exception("Private key field length invalid");if(value.Length==width)return value;byte[] padded=new byte[width];Buffer.BlockCopy(value,0,padded,width-value.Length,value.Length);return padded;
  }
  static string RequiredString(Dictionary<string,object> map,string key) {
    object value;if(!map.TryGetValue(key,out value)||!(value is string)||String.IsNullOrEmpty((string)value))throw new Exception("Control field invalid");return (string)value;
  }
  static string NativePath(string value){value=value.Replace('/','\\');if(value.StartsWith("\\\\?\\"))return value;if(value.StartsWith("\\\\"))return "\\\\?\\UNC\\"+value.Substring(2);return "\\\\?\\"+value;}
  static string NormalizePath(string value){value=value.Replace('/','\\');if(value.StartsWith("\\\\?\\UNC\\",StringComparison.OrdinalIgnoreCase))value="\\\\"+value.Substring(8);else if(value.StartsWith("\\\\?\\"))value=value.Substring(4);return value.TrimEnd('\\').ToUpperInvariant();}
  static bool SamePath(string left,string right) { return NormalizePath(left)==NormalizePath(right); }
  static string FinalPath(IntPtr handle) {
    var value=new StringBuilder(1024);uint length=GetFinalPathNameByHandle(handle,value,(uint)value.Capacity,0);if(length==0||length>=value.Capacity)throw new Win32Exception(Marshal.GetLastWin32Error(),"GetFinalPath");return value.ToString();
  }
  static IntPtr OpenDirectory(string path) {
    var handle=CreateFile(NativePath(path),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,IntPtr.Zero,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS,IntPtr.Zero);if(Invalid(handle))throw new Win32Exception(Marshal.GetLastWin32Error(),"OpenTrustedRoot");
    BY_HANDLE_FILE_INFORMATION info;if(!GetFileInformationByHandle(handle,out info)||((info.attributes&0x400)!=0)||info.numberOfLinks!=1){CloseHandle(handle);throw new Exception("Trusted root is unsafe");}
    if(!SamePath(FinalPath(handle),path)){CloseHandle(handle);throw new Exception("Trusted root canonical path changed");}return handle;
  }
  static void CheckRoot(IntPtr root,string expected) {
    BY_HANDLE_FILE_INFORMATION info;if(!GetFileInformationByHandle(root,out info)||((info.attributes&0x400)!=0)||info.numberOfLinks!=1)throw new Exception("Trusted root changed");
    if(!SamePath(FinalPath(root),expected))throw new Exception("Trusted root canonical path changed");
  }
  static void CheckFile(IntPtr file,string rootPath) {
    BY_HANDLE_FILE_INFORMATION info;if(!GetFileInformationByHandle(file,out info)||((info.attributes&0x400)!=0)||info.numberOfLinks!=1)throw new Exception("Exit evidence file unsafe");
    // FinalPath is already an absolute native path. Avoid the legacy managed
    // Path parser's MAX_PATH check while comparing the exact pinned parent.
    string final=FinalPath(file);int slash=final.LastIndexOf('\\');if(slash<=0||!SamePath(final.Substring(0,slash),rootPath))throw new Exception("Exit evidence parent changed");
  }
  static bool ExistingUnsafeOrPresent(string path,string rootPath) {
    IntPtr file=CreateFile(NativePath(path),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,IntPtr.Zero,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,IntPtr.Zero);
    if(Invalid(file)){int error=Marshal.GetLastWin32Error();if(error==ERROR_FILE_NOT_FOUND||error==ERROR_PATH_NOT_FOUND)return false;throw new Win32Exception(error,"Inspect exit evidence");}
    try{CheckFile(file,rootPath);return true;}finally{CloseHandle(file);}
  }
  static void WriteAll(IntPtr file,byte[] bytes) {
    uint written;Check(WriteFile(file,bytes,(uint)bytes.Length,out written,IntPtr.Zero),"Write exit evidence");if(written!=(uint)bytes.Length)throw new Exception("Exit evidence write made no progress");Check(FlushFileBuffers(file),"Flush exit evidence");
  }
  static void RenameNoReplace(IntPtr file,string absoluteLeaf) {
    byte[] name=Encoding.Unicode.GetBytes(NativePath(absoluteLeaf));int rootOffset=IntPtr.Size==8?8:4,lengthOffset=rootOffset+IntPtr.Size,nameOffset=lengthOffset+4,size=nameOffset+name.Length+2+(IntPtr.Size==8?4:0);IntPtr info=Marshal.AllocHGlobal(size);try{for(int i=0;i<size;i++)Marshal.WriteByte(info,i,0);Marshal.WriteInt32(info,0,0);Marshal.WriteIntPtr(info,rootOffset,IntPtr.Zero);Marshal.WriteInt32(info,lengthOffset,name.Length);Marshal.Copy(name,0,IntPtr.Add(info,nameOffset),name.Length);Check(SetFileInformationByHandle(file,3,info,(uint)size),"Publish exit evidence rename");}finally{Marshal.FreeHGlobal(info);}
  }

  static string FileId(BY_HANDLE_FILE_INFORMATION info) {
    return info.volumeSerial.ToString("x8",CultureInfo.InvariantCulture)+":"+(((ulong)info.fileIndexHigh<<32)|info.fileIndexLow).ToString("x16",CultureInfo.InvariantCulture);
  }
  static string StartToken(IntPtr process) {
    FILETIME_NATIVE creation,exit,kernel,user;Check(GetProcessTimes(process,out creation,out exit,out kernel,out user),"ReadCreationTime");
    ulong ticks=((ulong)creation.high<<32)|creation.low;if(ticks==0)throw new Exception("Process creation time invalid");return ticks.ToString(CultureInfo.InvariantCulture);
  }
  static string ProcessImage(IntPtr process) {
    var path=new StringBuilder(32768);uint length=32768;Check(QueryFullProcessImageName(process,0,path,ref length),"QueryActualImage");return path.ToString();
  }
  static void PinDirectories(string path,List<IntPtr> pins) {
    string current=Path.GetFullPath(path);for(int depth=0;current!=null;depth++) {
      if(depth>=64)throw new Exception("Image ancestry too deep");
      IntPtr handle=CreateFile(NativePath(current),0,FILE_SHARE_READ|FILE_SHARE_WRITE,IntPtr.Zero,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,IntPtr.Zero);
      if(Invalid(handle))throw new Win32Exception(Marshal.GetLastWin32Error(),"Pin image directory");pins.Add(handle);
      BY_HANDLE_FILE_INFORMATION info;Check(GetFileInformationByHandle(handle,out info),"Inspect pinned directory");
      if((info.attributes&0x10)==0||(info.attributes&FILE_ATTRIBUTE_REPARSE_POINT)!=0||!SamePath(FinalPath(handle),current))throw new Exception("Image directory alias or link rejected");
      if(SamePath(current,Path.GetPathRoot(current)))break;
      current=Path.GetDirectoryName(current.TrimEnd('\\'));
    }
  }
  static IntPtr PinImage(string path,List<IntPtr> pins,bool systemImage) {
    if(!Path.IsPathRooted(path)||!path.EndsWith(".exe",StringComparison.OrdinalIgnoreCase))throw new Exception("Image path invalid");
    PinDirectories(Path.GetDirectoryName(Path.GetFullPath(path)),pins);
    IntPtr handle=CreateFile(NativePath(path),GENERIC_READ,FILE_SHARE_READ,IntPtr.Zero,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,IntPtr.Zero);
    if(Invalid(handle))throw new Win32Exception(Marshal.GetLastWin32Error(),"Pin executable");pins.Add(handle);
    BY_HANDLE_FILE_INFORMATION info;Check(GetFileInformationByHandle(handle,out info),"Inspect executable");
    ulong length=((ulong)info.fileSizeHigh<<32)|info.fileSizeLow;
    if((info.attributes&(FILE_ATTRIBUTE_REPARSE_POINT|0x10))!=0||(!systemImage&&info.numberOfLinks!=1)||length==0||length>512UL*1024*1024||!SamePath(FinalPath(handle),path))throw new Exception("Executable identity invalid");
    return handle;
  }
  static string ImageHash(IntPtr handle) {
    using(var stream=new FileStream(new Microsoft.Win32.SafeHandles.SafeFileHandle(handle,false),FileAccess.Read))
    using(var sha=SHA256.Create()){stream.Position=0;return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();}
  }
  static string InformationId(IntPtr handle) {
    BY_HANDLE_FILE_INFORMATION info;Check(GetFileInformationByHandle(handle,out info),"Read image file identity");return FileId(info);
  }
  static string EnvironmentHash(Dictionary<string,object> env) {
    var names=new List<string>(env.Keys);names.Sort(StringComparer.Ordinal);var pairs=new StringBuilder("[");bool first=true;
    var unique=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach(string name in names) {
      if(!unique.Add(name)||name.Length==0||name.IndexOf('=')>=0||name.IndexOf('\0')>=0||!(env[name] is string)||((string)env[name]).IndexOf('\0')>=0)throw new Exception("Attested environment invalid");
      if(!first)pairs.Append(',');first=false;pairs.Append('[').Append(Json(name)).Append(',').Append(Json((string)env[name])).Append(']');
    }
    pairs.Append(']');using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(pairs.ToString()))).Replace("-","").ToLowerInvariant();
  }
  sealed class CredentialDirectoryPin {
    public string path,fileId;public IntPtr handle;
  }
  sealed class CredentialPinState {
    public string home,authPath,authFileId,authSha256;public ulong authSize;public IntPtr auth;
    public List<CredentialDirectoryPin> ancestors=new List<CredentialDirectoryPin>();
  }
  static void CredentialFields(Dictionary<string,object> value,params string[] fields) {
    if(value==null||value.Count!=fields.Length)throw new Exception("Credential fields invalid");
    foreach(string field in fields)if(!value.ContainsKey(field))throw new Exception("Credential fields invalid");
  }
  static void CredentialPath(string value) {
    if(value==null||value.Length==0||value.Length>4096||value.IndexOf('\0')>=0||value.IndexOf('\r')>=0||value.IndexOf('\n')>=0||
      !System.Text.RegularExpressions.Regex.IsMatch(value,@"^[A-Za-z]:\\")||
      !String.Equals(Path.GetFullPath(value),value,StringComparison.OrdinalIgnoreCase))
      throw new Exception("Credential path invalid");
  }
  static void CredentialFileId(string value) {
    if(!System.Text.RegularExpressions.Regex.IsMatch(value,"^[a-f0-9]{8}:[a-f0-9]{16}$"))throw new Exception("Credential identity invalid");
  }
  static void CredentialEnvironment(Dictionary<string,object> env,string home,string output) {
    CredentialFields(env,"CODEX_HOME","HOME","USERPROFILE","TEMP","TMP","APPDATA","LOCALAPPDATA","PATH","SystemRoot","WINDIR");
    if(!SamePath(RequiredString(env,"CODEX_HOME"),home)||RequiredString(env,"PATH")!=@"C:\Windows\System32;C:\Windows"||
      RequiredString(env,"SystemRoot")!=@"C:\Windows"||RequiredString(env,"WINDIR")!=@"C:\Windows")
      throw new Exception("Credential environment invalid");
    foreach(string name in new[]{"HOME","USERPROFILE","TEMP","TMP","APPDATA","LOCALAPPDATA"})
      if(!SamePath(RequiredString(env,name),output))throw new Exception("Credential output environment invalid");
  }
  static CredentialPinState PinCredential(Dictionary<string,object> expected,Dictionary<string,object> env,string output,List<IntPtr> pins) {
    var value=expected["credentialPin"] as Dictionary<string,object>;CredentialFields(value,"mode","home","ancestors","auth");
    if(RequiredString(value,"mode")!="file-auth-readonly-v1")throw new Exception("Credential mode invalid");
    var state=new CredentialPinState();state.home=RequiredString(value,"home");CredentialPath(state.home);CredentialEnvironment(env,state.home,output);
    object sequence=value["ancestors"];
    if(!(sequence is object[])&&!(sequence is System.Collections.ArrayList))throw new Exception("Credential ancestry invalid");
    foreach(object entry in (System.Collections.IEnumerable)sequence) {
      var directory=entry as Dictionary<string,object>;CredentialFields(directory,"path","fileId");
      string path=RequiredString(directory,"path"),fileId=RequiredString(directory,"fileId");CredentialPath(path);CredentialFileId(fileId);
      if(state.ancestors.Count>=64)throw new Exception("Credential ancestry too deep");
      if(state.ancestors.Count==0){if(!SamePath(path,state.home))throw new Exception("Credential ancestry home differs");}
      else {
        string previous=state.ancestors[state.ancestors.Count-1].path;
        if(SamePath(previous,Path.GetPathRoot(previous))||!SamePath(Path.GetDirectoryName(previous),path))throw new Exception("Credential ancestry is not contiguous");
      }
      state.ancestors.Add(new CredentialDirectoryPin{path=path,fileId=fileId});
    }
    if(state.ancestors.Count==0||!SamePath(state.ancestors[state.ancestors.Count-1].path,Path.GetPathRoot(state.home)))
      throw new Exception("Credential ancestry lacks volume root");
    // Lock the path from the volume root down before opening any credential.
    for(int index=state.ancestors.Count-1;index>=0;index--) {
      var directory=state.ancestors[index];
      directory.handle=CreateFile(NativePath(directory.path),GENERIC_READ,FILE_SHARE_READ,IntPtr.Zero,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,IntPtr.Zero);
      if(Invalid(directory.handle))throw new Win32Exception(Marshal.GetLastWin32Error(),"Pin credential directory");pins.Add(directory.handle);
      BY_HANDLE_FILE_INFORMATION info;Check(GetFileInformationByHandle(directory.handle,out info),"Inspect credential directory");
      if((info.attributes&0x10)==0||(info.attributes&FILE_ATTRIBUTE_REPARSE_POINT)!=0||
        FileId(info)!=directory.fileId||!SamePath(FinalPath(directory.handle),directory.path))throw new Exception("Credential directory identity differs");
    }
    var auth=value["auth"] as Dictionary<string,object>;CredentialFields(auth,"path","fileId","sha256","sizeBytes");
    state.authPath=RequiredString(auth,"path");CredentialPath(state.authPath);
    if(!SamePath(state.authPath,Path.Combine(state.home,"auth.json")))throw new Exception("Credential leaf differs");
    state.authFileId=RequiredString(auth,"fileId");CredentialFileId(state.authFileId);
    state.authSha256=RequiredString(auth,"sha256");
    if(!System.Text.RegularExpressions.Regex.IsMatch(state.authSha256,"^[a-f0-9]{64}$")||
      (!(auth["sizeBytes"] is int)&&!(auth["sizeBytes"] is long)))throw new Exception("Credential metadata invalid");
    long size=Convert.ToInt64(auth["sizeBytes"],CultureInfo.InvariantCulture);
    if(size<1||size>1024*1024)throw new Exception("Credential size invalid");state.authSize=(ulong)size;
    state.auth=CreateFile(NativePath(state.authPath),GENERIC_READ,FILE_SHARE_READ,IntPtr.Zero,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,IntPtr.Zero);
    if(Invalid(state.auth))throw new Win32Exception(Marshal.GetLastWin32Error(),"Pin credential file");pins.Add(state.auth);
    VerifyCredentialPin(state);return state;
  }
  static void VerifyCredentialPin(CredentialPinState state) {
    foreach(var directory in state.ancestors) {
      BY_HANDLE_FILE_INFORMATION info;Check(GetFileInformationByHandle(directory.handle,out info),"Renew credential directory");
      if((info.attributes&0x10)==0||(info.attributes&FILE_ATTRIBUTE_REPARSE_POINT)!=0||
        FileId(info)!=directory.fileId||!SamePath(FinalPath(directory.handle),directory.path))throw new Exception("Credential ancestry changed");
    }
    BY_HANDLE_FILE_INFORMATION file;Check(GetFileInformationByHandle(state.auth,out file),"Renew credential file");
    if((file.attributes&(0x10|FILE_ATTRIBUTE_REPARSE_POINT))!=0||file.numberOfLinks!=1||FileId(file)!=state.authFileId||
      (((ulong)file.fileSizeHigh<<32)|file.fileSizeLow)!=state.authSize||
      !SamePath(FinalPath(state.auth),state.authPath)||ImageHash(state.auth)!=state.authSha256)
      throw new Exception("Credential file identity or content changed");
  }
  static string CredentialPinJson(CredentialPinState state) {
    VerifyCredentialPin(state);var paths=new StringBuilder("[");
    for(int index=0;index<state.ancestors.Count;index++) {
      if(index>0)paths.Append(',');var directory=state.ancestors[index];
      paths.Append("{\"path\":").Append(Json(directory.path)).Append(",\"fileId\":").Append(Json(directory.fileId)).Append('}');
    }
    paths.Append(']');
    string value="{\"mode\":\"file-auth-readonly-v1\",\"home\":"+Json(state.home)+",\"ancestors\":"+paths+
      ",\"auth\":{\"path\":"+Json(state.authPath)+",\"fileId\":"+Json(state.authFileId)+",\"sha256\":"+Json(state.authSha256)+
      ",\"sizeBytes\":"+state.authSize.ToString(CultureInfo.InvariantCulture)+"}}";
    if(Encoding.UTF8.GetByteCount(value)>16000)throw new Exception("Credential proof too large");
    return value;
  }

  static string ControlLine(NamedPipeClientStream pipe,int seconds) {
    var value=new StringBuilder();DateTime deadline=DateTime.UtcNow.AddSeconds(seconds);
    while(DateTime.UtcNow<deadline) {
      uint available;if(!PeekNamedPipe(pipe.SafePipeHandle.DangerousGetHandle(),IntPtr.Zero,0,IntPtr.Zero,out available,IntPtr.Zero))throw new Exception("Control lost before resume");
      if(available==0){Thread.Sleep(10);continue;}int next=pipe.ReadByte();if(next<0)throw new Exception("Control EOF before resume");
      if(next==10)return value.ToString();if(next<32||next>126||value.Length>=100)throw new Exception("Resume control invalid");value.Append((char)next);
    }
    throw new Exception("Resume acknowledgment timed out");
  }
  static ulong ImageSize(IntPtr image) { BY_HANDLE_FILE_INFORMATION info;Check(GetFileInformationByHandle(image,out info),"Read pinned image size");return ((ulong)info.fileSizeHigh<<32)|info.fileSizeLow; }
  static object LaunchProof(Dictionary<string,object> config,PROCESS process,IntPtr image,IntPtr supervisor,List<string> args,string cwd,string envHash,bool resumed,RSACryptoServiceProvider signer,string probeNonce=null,CredentialPinState credentialPin=null) {
    var expected=(Dictionary<string,object>)config["rootAttestation"];
    if(expected.ContainsKey("credentialPin")!=(credentialPin!=null))throw new Exception("Credential pin state unavailable");
    string proofSchema=credentialPin==null?"negi-windows-root-launch/2":"negi-windows-root-launch/3";
    var argv=new StringBuilder("[");for(int i=0;i<args.Count;i++){if(i>0)argv.Append(',');argv.Append(Json(args[i]));}argv.Append(']');
    uint parentPid=Convert.ToUInt32(config["parentPid"],CultureInfo.InvariantCulture);
    IntPtr parent=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,false,parentPid);if(Invalid(parent))throw new Exception("Owned parent unavailable");string parentStart;try{Check(WaitForSingleObject(parent,0)==0x102,"Owned parent live");parentStart=StartToken(parent);}finally{CloseHandle(parent);}
    string proof="{\"schema\":"+Json(proofSchema)+",\"id\":"+Json(RequiredString(config,"id"))+",\"rootPid\":"+process.pid+",\"supervisorPid\":"+GetCurrentProcessId()+",\"helperSha256\":"+Json(RequiredString(config,"helperSha256"))+",\"publicKey\":"+Json(RequiredString(config,"publicKey"))+",\"supervisorSourceSha256\":"+Json(RequiredString(config,"supervisorSourceSha256"))+",\"parentPid\":"+parentPid+",\"parentStartToken\":"+Json(parentStart)+",\"supervisorStartToken\":"+Json(StartToken(GetCurrentProcess()))+",\"supervisorImageFileId\":"+Json(InformationId(supervisor))+",\"nonce\":"+Json(RequiredString(config,"launchNonce"))+",\"probeNonce\":"+(probeNonce==null?"null":Json(probeNonce))+",\"startToken\":"+Json(StartToken(process.process))+",\"imagePath\":"+Json(FinalPath(image))+",\"imageFileId\":"+Json(InformationId(image))+",\"imageSha256\":"+Json(RequiredString(expected,"imageSha256"))+",\"imageSizeBytes\":"+ImageSize(image).ToString(CultureInfo.InvariantCulture)+",\"args\":"+argv+",\"cwd\":"+Json(cwd)+",\"abi\":"+Json(RequiredString(expected,"abi"))+",\"descriptor\":"+Json(RequiredString(expected,"descriptor"))+",\"envPolicy\":"+Json(credentialPin==null?"direct-sanitized-v1":"credential-direct-sanitized-v1")+",\"envSha256\":"+Json(envHash)+",\"jobAssigned\":true,\"resumed\":"+(resumed?"true":"false")+",\"at\":"+Json(DateTime.UtcNow.ToString("o",CultureInfo.InvariantCulture))+(credentialPin==null?"":",\"credentialPin\":"+CredentialPinJson(credentialPin))+"}";
    byte[] bytes=Encoding.UTF8.GetBytes(proof);if(bytes.Length>32768)throw new Exception("Launch proof too large");
    return new {schema=proofSchema,proof=Convert.ToBase64String(bytes),signature=Convert.ToBase64String(signer.SignData(bytes,CryptoConfig.MapNameToOID("SHA256")))};
  }

  static string Json(string value) {
    var b=new StringBuilder("\"");foreach(char c in value){switch(c){case '\\':b.Append("\\\\");break;case '\"':b.Append("\\\"");break;case '\b':b.Append("\\b");break;case '\f':b.Append("\\f");break;case '\n':b.Append("\\n");break;case '\r':b.Append("\\r");break;case '\t':b.Append("\\t");break;default:if(c<32)b.Append("\\u").Append(((int)c).ToString("x4",CultureInfo.InvariantCulture));else b.Append(c);break;}}return b.Append('\"').ToString();
  }
  static byte[] PublishEvidence(IntPtr root,string rootPath,string id,uint rootPid,string helperSha256,string publicKey,uint rootCode,RSACryptoServiceProvider signer) {
    CheckRoot(root,rootPath);string leaf="job-exit-"+id+".json",pending=leaf+".pending";string leafPath=Path.Combine(rootPath,leaf),pendingPath=Path.Combine(rootPath,pending);
    if(ExistingUnsafeOrPresent(leafPath,rootPath))throw new Exception("Exit evidence already exists");if(ExistingUnsafeOrPresent(pendingPath,rootPath))throw new Exception("Exit evidence pending file exists");
    string at=DateTime.UtcNow.ToString("o",CultureInfo.InvariantCulture);string receipt="{\"schema\":\"negi-windows-job/2\",\"id\":"+Json(id)+",\"rootPid\":"+rootPid+",\"supervisorPid\":"+GetCurrentProcessId()+",\"helperSha256\":"+Json(helperSha256)+",\"publicKey\":"+Json(publicKey)+",\"activeProcesses\":0,\"rootCode\":"+rootCode+",\"at\":"+Json(at)+"}";
    byte[] receiptBytes=Encoding.UTF8.GetBytes(receipt),signature=signer.SignData(receiptBytes,CryptoConfig.MapNameToOID("SHA256"));byte[] envelope=Encoding.UTF8.GetBytes("{\"schema\":\"negi-windows-job-exit/1\",\"receipt\":"+Json(Convert.ToBase64String(receiptBytes))+",\"signature\":"+Json(Convert.ToBase64String(signature))+"}");if(envelope.Length>64*1024)throw new Exception("Exit evidence too large");
    IntPtr file=CreateFile(NativePath(pendingPath),GENERIC_WRITE|DELETE_ACCESS,0,IntPtr.Zero,CREATE_NEW,FILE_ATTRIBUTE_NORMAL|FILE_FLAG_WRITE_THROUGH,IntPtr.Zero);if(Invalid(file))throw new Win32Exception(Marshal.GetLastWin32Error(),"Create exit evidence pending");
    try{WriteAll(file,envelope);CheckFile(file,rootPath);CheckRoot(root,rootPath);RenameNoReplace(file,leafPath);CheckFile(file,rootPath);CheckRoot(root,rootPath);}finally{CloseHandle(file);}
    file=CreateFile(NativePath(leafPath),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,IntPtr.Zero,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,IntPtr.Zero);if(Invalid(file))throw new Win32Exception(Marshal.GetLastWin32Error(),"Open published exit evidence");try{CheckFile(file,rootPath);}finally{CloseHandle(file);}CheckRoot(root,rootPath);return receiptBytes;
  }
  static void TerminateAndWait(IntPtr job,IntPtr process) {
    try{TerminateJobObject(job,143);}catch{}DateTime until=DateTime.UtcNow.AddSeconds(10);while(WaitForSingleObject(process,50)==0x102){if(DateTime.UtcNow>until)throw new Exception("Root process remains active");}until=DateTime.UtcNow.AddSeconds(10);while(Active(job)>0){if(DateTime.UtcNow>until)throw new Exception("Job remains active");Thread.Sleep(10);}
  }
  static int IdentityMode(string[] args) {
    if(args.Length!=2||args[0]!="--identity")return 2;uint pid;if(!UInt32.TryParse(args[1],out pid)||pid==0)return 2;IntPtr process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,false,pid);if(Invalid(process)){int error=Marshal.GetLastWin32Error();if(error==ERROR_INVALID_PARAMETER||error==ERROR_PATH_NOT_FOUND){Console.WriteLine("{\"state\":\"missing\",\"pid\":"+pid+"}");return 0;}Console.WriteLine("{\"state\":\"unknown\",\"error\":"+error+"}");return 0;}
    try{FILETIME_NATIVE creation,exit,kernel,user;if(!GetProcessTimes(process,out creation,out exit,out kernel,out user)){int error=Marshal.GetLastWin32Error();Console.WriteLine("{\"state\":\"unknown\",\"error\":"+error+"}");return 0;}ulong ticks=((ulong)creation.high<<32)|creation.low;string token=ticks.ToString(CultureInfo.InvariantCulture);uint state=WaitForSingleObject(process,0);if(state==0){Console.WriteLine("{\"state\":\"dead\",\"pid\":"+pid+",\"startToken\":\""+token+"\"}");return 0;}if(state!=0x102){Console.WriteLine("{\"state\":\"unknown\",\"error\":\"WaitForProcess\"}");return 0;}Console.WriteLine("{\"state\":\"ok\",\"pid\":"+pid+",\"startToken\":\""+token+"\"}");return 0;}finally{CloseHandle(process);}
  }
  static int Main(string[] args) { return Run(args); }
  public static int Run(string[] args) {
    if(args.Length>0&&args[0]=="--identity")return IdentityMode(args);var json=new JavaScriptSerializer{MaxJsonLength=1000000};
    IntPtr job=IntPtr.Zero,attributes=IntPtr.Zero,jobs=IntPtr.Zero,handles=IntPtr.Zero,environment=IntPtr.Zero,rootHandle=IntPtr.Zero;IntPtr[] duplicates=new IntPtr[3];PROCESS process=new PROCESS();bool created=false,attributesInitialized=false,published=false;
    StreamWriter writer=null;NamedPipeClientStream pipe=null;var rootPath="";var id="";var publicKey="";var helperSha256="";var rootPid=0u;var controlLost=false;RSACryptoServiceProvider signer=null;
    var pins=new List<IntPtr>();IntPtr imagePin=IntPtr.Zero,supervisorPin=IntPtr.Zero;bool attested=args.Length==2&&args[1]=="--stdin-config";Dictionary<string,object> ownedConfig=null;CredentialPinState credentialPin=null;
    try {
      if(attested){string bootstrap=Console.In.ReadLine();if(bootstrap==null||bootstrap.Length>700000)throw new Exception("Owned bootstrap missing or too large");byte[] bootstrapBytes=Convert.FromBase64String(bootstrap);if(Convert.ToBase64String(bootstrapBytes)!=bootstrap||bootstrapBytes.Length>500000)throw new Exception("Owned bootstrap invalid");ownedConfig=json.Deserialize<Dictionary<string,object>>(new UTF8Encoding(false,true).GetString(bootstrapBytes));}
      if(args.Length!=1&&!attested)throw new Exception("Supervisor arguments invalid");pipe=new NamedPipeClientStream(".",args[0],PipeDirection.InOut);pipe.Connect(10000);var reader=new StreamReader(pipe,new UTF8Encoding(false),false,4096,true);writer=new StreamWriter(pipe,new UTF8Encoding(false),4096,true){AutoFlush=true};string token=Environment.GetEnvironmentVariable("NEGI_JOB_TOKEN");if(attested){uint serverPid;Check(GetNamedPipeServerProcessId(pipe.SafePipeHandle.DangerousGetHandle(),out serverPid),"Read control server identity");if(serverPid!=Convert.ToUInt32(ownedConfig["parentPid"],CultureInfo.InvariantCulture))throw new Exception("Control server differs from owned parent");}writer.WriteLine(json.Serialize(new{kind="hello",token=token}));string line=attested?null:reader.ReadLine();if(!attested&&line==null)throw new Exception("Control configuration missing");var config=attested?ownedConfig:json.Deserialize<Dictionary<string,object>>(line);
      string executable=RequiredString(config,"executable"),cwd=RequiredString(config,"cwd");rootPath=RequiredString(config,"trustedRoot");id=RequiredString(config,"id");publicKey=RequiredString(config,"publicKey");helperSha256=RequiredString(config,"helperSha256");var privateKey=(Dictionary<string,object>)config["privateKey"];var parameters=new RSAParameters{Modulus=RequiredBytes(privateKey,"n",256),Exponent=RequiredBytes(privateKey,"e"),D=RequiredBytes(privateKey,"d",256),P=RequiredBytes(privateKey,"p",128),Q=RequiredBytes(privateKey,"q",128),DP=RequiredBytes(privateKey,"dp",128),DQ=RequiredBytes(privateKey,"dq",128),InverseQ=RequiredBytes(privateKey,"qi",128)};signer=new RSACryptoServiceProvider(new CspParameters{Flags=CspProviderFlags.CreateEphemeralKey});signer.ImportParameters(parameters);signer.PersistKeyInCsp=false;rootHandle=OpenDirectory(rootPath);CheckRoot(rootHandle,rootPath);
      var argv=(System.Collections.IEnumerable)config["args"];var exactArgs=new List<string>();foreach(object value in argv)exactArgs.Add((string)value);var variables=(Dictionary<string,object>)config["env"];var command=new StringBuilder(Quote(executable));foreach(object a in argv)command.Append(' ').Append(Quote((string)a));if(command.Length>30000)throw new Exception("Command line too long");job=CreateJobObject(IntPtr.Zero,null);if(Invalid(job))throw new Win32Exception();var limits=new EXT_LIMIT();limits.basic.flags=0x2000;Check(SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(typeof(EXT_LIMIT))),"SetJobLimits");IntPtr bytes=IntPtr.Zero;InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref bytes);attributes=Marshal.AllocHGlobal(bytes);Check(InitializeProcThreadAttributeList(attributes,2,0,ref bytes),"InitializeAttributes");attributesInitialized=true;jobs=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(jobs,job);Check(UpdateProcThreadAttribute(attributes,0,new IntPtr(0x2000d),jobs,new IntPtr(IntPtr.Size),IntPtr.Zero,IntPtr.Zero),"SetJobList");
      handles=Marshal.AllocHGlobal(IntPtr.Size*3);for(int i=0;i<3;i++){Check(DuplicateHandle(GetCurrentProcess(),GetStdHandle(-10-i),GetCurrentProcess(),out duplicates[i],0,true,2),"DuplicateStdio");Marshal.WriteIntPtr(handles,i*IntPtr.Size,duplicates[i]);}Check(UpdateProcThreadAttribute(attributes,0,new IntPtr(0x20002),handles,new IntPtr(IntPtr.Size*3),IntPtr.Zero,IntPtr.Zero),"SetHandleList");var env=new StringBuilder();var keys=new List<string>(variables.Keys);keys.Sort(StringComparer.OrdinalIgnoreCase);foreach(string k in keys){if(k.IndexOf('=')>=0||k.IndexOf('\0')>=0)throw new Exception("Environment key invalid");env.Append(k).Append('=').Append((string)variables[k]).Append('\0');}env.Append('\0');environment=Marshal.StringToHGlobalUni(env.ToString());
      string envHash=attested?EnvironmentHash(variables):null;
      if(attested){var expected=(Dictionary<string,object>)config["rootAttestation"];if(expected.Count!=(expected.ContainsKey("credentialPin")?4:3))throw new Exception("Attested expectation fields invalid");supervisorPin=PinImage(ProcessImage(GetCurrentProcess()),pins,true);if(!SamePath(FinalPath(supervisorPin),@"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe")||ImageHash(supervisorPin)!="${WINDOWS_ATTESTED_SUPERVISOR.sha256}"||helperSha256!="${WINDOWS_ATTESTED_SUPERVISOR.sha256}")throw new Exception("Actual supervisor image differs");imagePin=PinImage(executable,pins,false);if(ImageHash(imagePin)!=RequiredString(expected,"imageSha256"))throw new Exception("Root image hash differs");PinDirectories(cwd,pins);PinDirectories(rootPath,pins);if(variables.ContainsKey("CODEX_HOME"))PinDirectories((string)variables["CODEX_HOME"],pins);if(expected.ContainsKey("credentialPin"))credentialPin=PinCredential(expected,variables,rootPath,pins);}
      var startup=new STARTUP_EX();startup.startup.cb=(uint)Marshal.SizeOf(typeof(STARTUP_EX));startup.attributes=attributes;startup.startup.flags=0x100;startup.startup.input=duplicates[0];startup.startup.output=duplicates[1];startup.startup.error=duplicates[2];Check(CreateProcess(executable,command,IntPtr.Zero,IntPtr.Zero,true,0x80000|0x400|0x08000000|(attested?4u:0u),environment,cwd,ref startup,out process),"CreateContainedProcess");created=true;rootPid=process.pid;for(int i=0;i<3;i++){CloseHandle(duplicates[i]);duplicates[i]=IntPtr.Zero;}if(attested){bool inside;Check(IsProcessInJob(process.process,job,out inside)&&inside,"Actual root assigned to Job");IntPtr actual=PinImage(ProcessImage(process.process),pins,false);if(InformationId(actual)!=InformationId(imagePin)||!SamePath(FinalPath(actual),FinalPath(imagePin)))throw new Exception("Actual root image differs");Check(WaitForSingleObject(process.process,0)==0x102,"Suspended root live");writer.WriteLine(json.Serialize(new{kind="prepared",rootPid=process.pid,launchProof=LaunchProof(config,process,imagePin,supervisorPin,exactArgs,cwd,envHash,false,signer,null,credentialPin)}));if(ControlLine(pipe,10)!="resume:"+RequiredString(config,"launchNonce"))throw new Exception("Resume acknowledgment invalid");Check(ResumeThread(process.thread)==1,"Resume verified root");writer.WriteLine(json.Serialize(new{kind="started",rootPid=process.pid,launchProof=LaunchProof(config,process,imagePin,supervisorPin,exactArgs,cwd,envHash,true,signer,null,credentialPin)}));}else writer.WriteLine(json.Serialize(new{kind="started",rootPid=process.pid}));
      uint wait;while((wait=WaitForSingleObject(process.process,50))==0x102){uint available;if(!PeekNamedPipe(pipe.SafePipeHandle.DangerousGetHandle(),IntPtr.Zero,0,IntPtr.Zero,out available,IntPtr.Zero)){controlLost=true;TerminateAndWait(job,process.process);break;}if(available>0){string commandLine=ControlLine(pipe,3);if(attested&&commandLine.StartsWith("probe:",StringComparison.Ordinal)&&commandLine.Length==70&&System.Text.RegularExpressions.Regex.IsMatch(commandLine.Substring(6),"^[a-f0-9]{64}$")){bool inside;Check(WaitForSingleObject(process.process,0)==0x102,"Fresh root live");Check(IsProcessInJob(process.process,job,out inside)&&inside&&Active(job)>0,"Fresh root Job membership");writer.WriteLine(json.Serialize(new{kind="live",rootPid=process.pid,launchProof=LaunchProof(config,process,imagePin,supervisorPin,exactArgs,cwd,envHash,true,signer,commandLine.Substring(6),credentialPin)}));continue;}if(commandLine!="stop")throw new Exception("Control command invalid");TerminateAndWait(job,process.process);break;}}while(WaitForSingleObject(process.process,0)==0x102){Thread.Sleep(10);}uint exitCode;Check(GetExitCodeProcess(process.process,out exitCode),"ReadRootExit");if(Active(job)>0)TerminateAndWait(job,process.process);DateTime until=DateTime.UtcNow.AddSeconds(10);while(Active(job)>0){if(DateTime.UtcNow>until)throw new Exception("Job remains active");Thread.Sleep(10);}
      if(credentialPin!=null)VerifyCredentialPin(credentialPin);
      PublishEvidence(rootHandle,rootPath,id,rootPid,helperSha256,publicKey,exitCode,signer);published=true;try{writer.WriteLine(json.Serialize(new{kind="empty",rootPid=process.pid,active=0,rootCode=exitCode}));}catch{controlLost=true;}if(controlLost)return 1;
      until=DateTime.UtcNow.AddSeconds(10);var acknowledgment=new StringBuilder();bool acknowledged=false;while(!acknowledged){uint available;if(!PeekNamedPipe(pipe.SafePipeHandle.DangerousGetHandle(),IntPtr.Zero,0,IntPtr.Zero,out available,IntPtr.Zero)){controlLost=true;break;}if(available==0){if(DateTime.UtcNow>until)throw new Exception("Parent acknowledgment timed out");Thread.Sleep(10);continue;}int value=pipe.ReadByte();if(value<0){controlLost=true;break;}if(value==10){acknowledged=acknowledgment.ToString()=="ack";acknowledgment.Clear();}else{acknowledgment.Append((char)value);if(acknowledgment.Length>100)throw new Exception("Parent control invalid");}}return acknowledged?0:1;
    }catch(Exception e){if(created&&!published){try{TerminateAndWait(job,process.process);Check(WaitForSingleObject(process.process,0)==0,"ConfirmRootExit");uint actualExitCode;Check(GetExitCodeProcess(process.process,out actualExitCode),"ReadRootExitAfterFailure");PublishEvidence(rootHandle,rootPath,id,rootPid,helperSha256,publicKey,actualExitCode,signer);}catch{}}if(writer!=null){try{writer.WriteLine(json.Serialize(new{kind="error",error=e.GetType().Name+": "+e.Message}));}catch{}}else if(attested){Console.Error.WriteLine("Supervisor failed before control: "+e.GetType().Name+": "+e.Message);}return 1;
    }finally{if(job!=IntPtr.Zero)CloseHandle(job);for(int i=pins.Count-1;i>=0;i--)CloseHandle(pins[i]);if(rootHandle!=IntPtr.Zero)CloseHandle(rootHandle);if(pipe!=null)pipe.Dispose();if(created){CloseHandle(process.thread);CloseHandle(process.process);}if(attributes!=IntPtr.Zero){if(attributesInitialized)DeleteProcThreadAttributeList(attributes);Marshal.FreeHGlobal(attributes);}if(jobs!=IntPtr.Zero)Marshal.FreeHGlobal(jobs);if(handles!=IntPtr.Zero)Marshal.FreeHGlobal(handles);if(environment!=IntPtr.Zero)Marshal.FreeHGlobal(environment);foreach(IntPtr h in duplicates)if(h!=IntPtr.Zero)CloseHandle(h);if(signer!=null)signer.Dispose();}
  }
}
`;
