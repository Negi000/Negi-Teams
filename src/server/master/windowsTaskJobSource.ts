// Explicit opt-in supervisor version. Keep the legacy /2 and /3 source bytes
// unchanged; each extension anchor must occur exactly once or startup fails.
import { windowsJobSource } from "./windowsJobSource.ts";

function replaceOnce(source: string, before: string, after: string): string {
  const offset = source.indexOf(before);
  if (offset < 0 || source.indexOf(before, offset + before.length) >= 0)
    throw Error("Task supervisor extension requires source revalidation");
  return source.slice(0, offset) + after + source.slice(offset + before.length);
}

const taskMethods = String.raw`
  sealed class TaskDirectoryState {
    public string path,fileId;public List<CredentialDirectoryPin> ancestors=new List<CredentialDirectoryPin>();
  }
  sealed class TaskPathsState {
    public TaskDirectoryState cwd,checkout,output,evidence;public CredentialPinState credential;
  }
  static TaskPathsState taskPaths;
  static bool TaskCanonicalPath(string path) {
    if(path==null||path.Length<3||path.Length>4096||!System.Text.RegularExpressions.Regex.IsMatch(path,@"^[A-Za-z]:\\"))return false;
    if(path.Length==3)return true;
    foreach(string part in path.Substring(3).Split('\\')) {
      if(part.Length==0||part=="."||part==".."||part.EndsWith(".")||part.EndsWith(" ")||
        System.Text.RegularExpressions.Regex.IsMatch(part,@"[\x00-\x1f\x7f/<>""|?*:]|^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)",System.Text.RegularExpressions.RegexOptions.IgnoreCase))return false;
    }return true;
  }
  static string TaskParent(string path) {int slash=path.LastIndexOf('\\');if(slash<2)throw new Exception("Task parent invalid");return slash==2?path.Substring(0,3):path.Substring(0,slash);}
  static bool TaskOverlap(string a,string b) {a=NormalizePath(a);b=NormalizePath(b);return a==b||a.StartsWith(b+"\\",StringComparison.Ordinal)||b.StartsWith(a+"\\",StringComparison.Ordinal);}
  static TaskDirectoryState PinTaskDirectory(Dictionary<string,object> value,List<IntPtr> pins) {
    CredentialFields(value,"path","fileId");var state=new TaskDirectoryState{path=RequiredString(value,"path"),fileId=RequiredString(value,"fileId")};
    if(!TaskCanonicalPath(state.path)||state.path.Length==3)throw new Exception("Task directory path invalid");CredentialFileId(state.fileId);
    for(string current=state.path;;current=TaskParent(current)) {
      if(state.ancestors.Count>=64)throw new Exception("Task ancestry too deep");state.ancestors.Add(new CredentialDirectoryPin{path=current});if(current.Length==3)break;
    }
    for(int i=state.ancestors.Count-1;i>=0;i--) {
      var row=state.ancestors[i];row.handle=CreateFile(NativePath(row.path),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,IntPtr.Zero,OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,IntPtr.Zero);
      if(Invalid(row.handle))throw new Win32Exception(Marshal.GetLastWin32Error(),"Pin Task directory");pins.Add(row.handle);
      BY_HANDLE_FILE_INFORMATION info;Check(GetFileInformationByHandle(row.handle,out info),"Inspect Task directory");
      if((info.attributes&0x10)==0||(info.attributes&FILE_ATTRIBUTE_REPARSE_POINT)!=0||!SamePath(FinalPath(row.handle),row.path))throw new Exception("Task directory alias rejected");row.fileId=FileId(info);
    }
    if(state.ancestors[0].fileId!=state.fileId)throw new Exception("Task directory identity differs");return state;
  }
  static bool TaskContains(TaskDirectoryState container,TaskDirectoryState child) {foreach(var row in child.ancestors)if(row.fileId==container.fileId)return true;return false;}
  static void TaskSeparation(TaskPathsState state) {
    var rows=new[]{state.cwd,state.checkout,state.output,state.evidence};
    if(state.credential==null)throw new Exception("Task credential pin unavailable");
    for(int i=0;i<rows.Length;i++) {
      if(TaskOverlap(rows[i].path,state.credential.home))throw new Exception("Task credential scope overlaps");
      foreach(var row in rows[i].ancestors)if(row.fileId==state.credential.ancestors[0].fileId)throw new Exception("Task directory inside credential home");
      foreach(var row in state.credential.ancestors)if(row.fileId==rows[i].fileId)throw new Exception("Credential home inside Task directory");
      for(int j=0;j<i;j++)if(TaskOverlap(rows[i].path,rows[j].path)||TaskContains(rows[i],rows[j])||TaskContains(rows[j],rows[i]))throw new Exception("Task directories overlap");
    }
  }
  static TaskPathsState PinTaskPaths(Dictionary<string,object> expected,string cwd,string evidence,List<IntPtr> pins) {
    var value=expected["taskPaths"] as Dictionary<string,object>;CredentialFields(value,"mode","cwd","checkout","output","evidence");
    if(RequiredString(value,"mode")!="split-task-paths-v1")throw new Exception("Task path mode invalid");
    var state=new TaskPathsState{cwd=PinTaskDirectory(value["cwd"] as Dictionary<string,object>,pins),checkout=PinTaskDirectory(value["checkout"] as Dictionary<string,object>,pins),output=PinTaskDirectory(value["output"] as Dictionary<string,object>,pins),evidence=PinTaskDirectory(value["evidence"] as Dictionary<string,object>,pins)};
    if(state.cwd.path.Length>259||state.checkout.path.Length>2048||!SamePath(state.cwd.path,cwd)||!SamePath(state.evidence.path,evidence))throw new Exception("Task launch roots differ");return state;
  }
  static void VerifyTaskPaths(TaskPathsState state) {
    if(state==null)throw new Exception("Task paths unavailable");
    foreach(var scope in new[]{state.cwd,state.checkout,state.output,state.evidence})foreach(var row in scope.ancestors) {
      BY_HANDLE_FILE_INFORMATION info;Check(GetFileInformationByHandle(row.handle,out info),"Renew Task path");
      if((info.attributes&0x10)==0||(info.attributes&FILE_ATTRIBUTE_REPARSE_POINT)!=0||FileId(info)!=row.fileId||!SamePath(FinalPath(row.handle),row.path))throw new Exception("Task directory changed");
    }TaskSeparation(state);
  }
  static string TaskDirectoryJson(TaskDirectoryState state) {return "{\"path\":"+Json(state.path)+",\"fileId\":"+Json(state.fileId)+"}";}
  static string TaskPathsJson(TaskPathsState state) {
    VerifyTaskPaths(state);string value="{\"mode\":\"split-task-paths-v1\",\"cwd\":"+TaskDirectoryJson(state.cwd)+",\"checkout\":"+TaskDirectoryJson(state.checkout)+",\"output\":"+TaskDirectoryJson(state.output)+",\"evidence\":"+TaskDirectoryJson(state.evidence)+"}";
    if(Encoding.UTF8.GetByteCount(value)>8192)throw new Exception("Task paths too large");return value;
  }
`;

function extend(): string {
  let source = windowsJobSource;
  const edits: [string, string][] = [
    ['  static string ControlLine(', taskMethods + '\n  static string ControlLine('],
    ['string proofSchema=credentialPin==null?"negi-windows-root-launch/2":"negi-windows-root-launch/3";', 'string proofSchema="negi-windows-root-launch/4";'],
    ['Json(credentialPin==null?"direct-sanitized-v1":"credential-direct-sanitized-v1")', 'Json("credential-task-direct-sanitized-v1")'],
    [String.raw`CredentialPinJson(credentialPin))+"}";`, String.raw`CredentialPinJson(credentialPin))+",\"taskPaths\":"+TaskPathsJson(taskPaths)+"}";`],
    ['if(bytes.Length>32768)throw new Exception("Launch proof too large");', 'if(bytes.Length>65536)throw new Exception("Launch proof too large");'],
    ['new StringBuilder(1024);uint length=GetFinalPathNameByHandle', 'new StringBuilder(32768);uint length=GetFinalPathNameByHandle'],
    ['if(expected.Count!=(expected.ContainsKey("credentialPin")?4:3))throw new Exception("Attested expectation fields invalid");', 'CredentialFields(expected,"imageSha256","abi","descriptor","credentialPin","taskPaths");'],
    ['PinDirectories(cwd,pins);PinDirectories(rootPath,pins);if(variables.ContainsKey("CODEX_HOME"))PinDirectories((string)variables["CODEX_HOME"],pins);if(expected.ContainsKey("credentialPin"))credentialPin=PinCredential(expected,variables,rootPath,pins);', 'taskPaths=PinTaskPaths(expected,cwd,rootPath,pins);credentialPin=PinCredential(expected,variables,taskPaths.output.path,pins);taskPaths.credential=credentialPin;VerifyTaskPaths(taskPaths);'],
    ['if(credentialPin!=null)VerifyCredentialPin(credentialPin);', 'if(credentialPin!=null)VerifyCredentialPin(credentialPin);VerifyTaskPaths(taskPaths);'],
    [String.raw`if(value==null||value.Length==0||value.Length>4096||value.IndexOf('\0')>=0||value.IndexOf('\r')>=0||value.IndexOf('\n')>=0||
      !System.Text.RegularExpressions.Regex.IsMatch(value,@"^[A-Za-z]:\\")||
      !String.Equals(Path.GetFullPath(value),value,StringComparison.OrdinalIgnoreCase))`, 'if(!TaskCanonicalPath(value))'],
    ['string current=Path.GetFullPath(path);for(int depth=0;current!=null;depth++)', 'if(!TaskCanonicalPath(path))throw new Exception("Image ancestry path invalid");string current=path;for(int depth=0;current!=null;depth++)'],
    ['if(SamePath(current,Path.GetPathRoot(current)))break;', 'if(current.Length==3)break;'],
    [String.raw`current=Path.GetDirectoryName(current.TrimEnd('\\'));`, 'current=TaskParent(current);'],
    ['!Path.IsPathRooted(path)', '!TaskCanonicalPath(path)'],
    ['Path.GetDirectoryName(Path.GetFullPath(path))', 'TaskParent(path)'],
    ['SamePath(previous,Path.GetPathRoot(previous))||!SamePath(Path.GetDirectoryName(previous),path)', 'previous.Length==3||!SamePath(TaskParent(previous),path)'],
    ['Path.GetPathRoot(state.home)', 'state.home.Substring(0,3)'],
    ['Path.Combine(state.home,"auth.json")', String.raw`state.home+@"\auth.json"`],
    ['Path.Combine(rootPath,leaf)', String.raw`rootPath+@"\"+leaf`],
    ['Path.Combine(rootPath,pending)', String.raw`rootPath+@"\"+pending`],
  ];
  for (const [before, after] of edits) source = replaceOnce(source, before, after);
  return source;
}

let prepared: string | undefined;
export function getWindowsTaskJobSource(): string { return prepared ??= extend(); }
