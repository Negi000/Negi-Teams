import {lstat,mkdir,realpath} from "node:fs/promises";
import {join} from "node:path";
import {directoryChain,assertDirectoryChain,pathIdentity,pathsOverlap,type DirectoryIdentity} from "./accountCandidatePaths.ts";

type Workspace=Readonly<{path:string;chain:readonly DirectoryIdentity[]}>;
let workspace:Promise<Workspace>|null=null;
/** Code-owned compiler workspace: PowerShell/CodeDom cannot use an arbitrary
 * long Task cwd or evidence path as its own cwd/TEMP. No bootstrap key is saved. */
export async function prepareWindowsTaskSupervisorWorkspace(excluded:readonly string[]):Promise<Readonly<{path:string;assertUnchanged:()=>Promise<void>}>> {
  const captured=[...excluded];
  // Generated compiler output uses the user-selected D volume. This is a
  // code-owned location, never a Task/model/environment supplied directory.
  const planned=join("D:\\NegiTeamsBuild","windows-task-supervisor");
  if(captured.some(path=>pathsOverlap(path,planned)))throw Error("Task supervisor workspace overlaps Task or credential paths");
  if(!workspace)workspace=(async()=>{
    let path="D:\\";await directoryChain(path);
    for(const part of ["NegiTeamsBuild","windows-task-supervisor"]){
      const child=join(path,part);
      try{await lstat(child);}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;await mkdir(child);}
      await directoryChain(child);if(pathIdentity(await realpath(child))!==pathIdentity(child))throw Error("Task supervisor workspace changed");path=child;
    }
    return Object.freeze({path,chain:await directoryChain(path)});
  })();
  const value=await workspace;
  if(captured.some(path=>pathsOverlap(path,value.path)))throw Error("Task supervisor workspace overlaps Task or credential paths");
  await assertDirectoryChain(value.path,value.chain);
  return Object.freeze({path:value.path,assertUnchanged:()=>assertDirectoryChain(value.path,value.chain)});
}
