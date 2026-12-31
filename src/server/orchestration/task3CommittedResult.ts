import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {lstat} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual as same,promisify} from "node:util";
import type {assertApplicationUndoHostState} from "./taskApplicationUndoPreview.ts";
import {applicationPathSafe,captureTaskCorrectionDispatchTarget,taskApplicationGitPins} from "./versionedTaskApplication.ts";
import {readVersionedReviewFile,VERSIONED_GIT_READ_OPTIONS,versionedGitReadEnvironment} from "./versionedTaskReview.ts";

function check(ok:unknown):asserts ok{if(!ok)throw Error("Task commit differs from the accepted application");}
const exec=promisify(execFile);

// A manual commit changes the index and the current branch tip. It does not
// authorize another parent, a different checkout or a new set of Git settings.
export async function readCommittedResult(history:Parameters<typeof assertApplicationUndoHostState>[0]):Promise<string|undefined>{
  const {manifest:{target,files},gitPins}=history.intent;
  const cwd=target.repository,env={...versionedGitReadEnvironment(),GIT_NO_LAZY_FETCH:"1"};
  const git=async(...args:string[])=>(await exec("git",[...VERSIONED_GIT_READ_OPTIONS,...args],
    {cwd,env,encoding:"buffer",windowsHide:true,timeout:20000,maxBuffer:10_000_000})).stdout;
  const head=(await git("rev-parse","--verify","HEAD")).toString().trim();
  if(head===target.head)return;
  check(/^[a-f0-9]{40}$/.test(head)&&target.ref&&target.ref.startsWith("refs/heads/")&&files.length>0);
  const mutable=[join(target.gitDirectory,"index"),join(target.commonDirectory,target.ref)];
  const stable=(pins:typeof gitPins)=>pins.filter(pin=>!mutable.includes(pin.path));
  const pins=await taskApplicationGitPins(target);
  check(same(stable(pins),stable(gitPins)));

  // Read the actual object header, even with grafts or shallow history.
  const header=(await git("cat-file","commit",head)).toString("latin1").split("\n\n",1)[0];
  check(same(header.split("\n").filter(s=>s.startsWith("parent ")),["parent "+target.head]));
  const raw=await git("diff-tree","--raw","-r","-z","--no-commit-id","--no-abbrev","--no-renames",
    "--no-ext-diff","--no-textconv","--ignore-submodules=none",target.head,head,"--");
  const entries=new TextDecoder("utf-8",{fatal:true}).decode(raw).split("\0");
  const expected=new Map(files.map(file=>[file.path,file]));
  check(entries.pop()===""&&entries.length===2*files.length&&expected.size===files.length);
  for(let i=0;i<entries.length;i+=2){
    const path=entries[i+1],file=expected.get(path);
    const change=/^:(100644|100755|000000) (100644|100755|000000) ([a-f0-9]{40}) ([a-f0-9]{40}) ([AMD])$/.exec(entries[i]);
    check(change&&file&&applicationPathSafe(path));
    expected.delete(path);
    const {before,after,operation}=file;
    check(change[1]===(before?.mode??"000000")&&change[2]===(after?.mode??"000000")&&
      change[3]===(before?.blob??"0".repeat(40))&&change[5]===({add:"A",modify:"M",delete:"D"})[operation]);
    if(!after){
      check(await lstat(join(cwd,path)).then(()=>false,(e:NodeJS.ErrnoException)=>e.code==="ENOENT"));
      continue;
    }
    const attrs=(await git("check-attr","--cached","-z","filter","working-tree-encoding","ident","--",path)).toString().split("\0");
    check(attrs.length===10&&[2,5,8].every(n=>["unspecified","unset"].includes(attrs[n])));
    const bytes=await readVersionedReviewFile(join(cwd,path),10_000_000);
    check(bytes.length===after.bytes&&createHash("sha256").update(bytes).digest("hex")===after.sha256);
    const blob=await git("cat-file","blob",change[4]);
    if(!blob.equals(bytes)){
      const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);
      check(!bytes.includes(0)&&blob.equals(Buffer.from(text.replace(/\r\n/g,"\n"))));
    }
  }
  const live=await captureTaskCorrectionDispatchTarget(cwd);
  check(live.head===head&&live.ref===target.ref&&live.identitySha256===target.identitySha256&&
    live.gitDirectory===target.gitDirectory&&live.commonDirectory===target.commonDirectory);
  check(!(await git("status","--porcelain=v1","-z","--untracked-files=all","--ignore-submodules=none")).length);
  check(same(await taskApplicationGitPins(target),pins));
  return head;
}
