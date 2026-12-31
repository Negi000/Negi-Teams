// Publish only the exact applied result. A private index and a create-only
// branch keep the user's HEAD, staging area and local undo independent.
import {execFile,execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {isDeepStrictEqual as same,promisify} from "node:util";
import {canonicalTaskBindingHash as hash} from "./taskModelBinding.ts";
import {captureVersionedGitResult,VERSIONED_GIT_READ_OPTIONS,versionedGitReadEnvironment,type VersionedGitResult} from "./versionedTaskReview.ts";
import type {HumanReviewProofStore} from "./humanReviewProof.ts";
import {assertApplicationUndoHostState} from "./taskApplicationUndoPreview.ts";
import {readCommittedResult} from "./task3CommittedResult.ts";
import {finishPublishedCheckout} from "./task3PublicationFinish.ts";
import {publicationSnapshot,PublicationConflict} from "./task3PublicationSnapshot.ts";
export {PublicationConflict};
export type Publication="publication"|"commit"|"remote"|"push";
export type LocalPublication=Publication|"finish";
function check(ok:unknown):asserts ok{if(!ok)throw Error("Task publication held");}
const oid=/^[0-9a-f]{40}$/;
const github=/^(?:https:\/\/github\.com\/|git@github\.com:)[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
// Local configuration only. Re-read at publication, never trust a UI preview.
export async function githubDestination(repository:string){
  const git=async(...args:string[])=>(await promisify(execFile)("git",[...VERSIONED_GIT_READ_OPTIONS,...args],{
    cwd:repository,env:versionedGitReadEnvironment(),timeout:5000,windowsHide:true,encoding:"utf8"
  })).stdout.trim();
  try{
    if(!(await git("remote")).split("\n").includes("origin"))return null;
    if((await git("config","--name-only","--list")).split("\n").some(k=>/^url\..*\.(push)?insteadof$/i.test(k)))return null;
    const url=await git("remote","get-url","--push","--all","origin");
    return github.test(url)&&await git("remote","get-url","--all","origin")===url?url:null;
  }catch{return null;}
}
export async function publishTaskResult(input:{
  previewSha256?:string;taskId:string;receiptSha256:string;application:string;
  proofs:HumanReviewProofStore;runId:string;repository:string;dir:string;checkout:string;
  fresh:()=>void;
} & ({operation:Publication;result:VersionedGitResult}|{operation:LocalPublication;history:Parameters<typeof assertApplicationUndoHostState>[0]})){
  const {operation,previewSha256,taskId,receiptSha256,application,proofs,runId,repository,dir,checkout,fresh}=input;
  // The handoff has a separate collected tree. Local publication reads the
  // signed postimage directly, including its original Git identity and pins.
  const history="history" in input?input.history:undefined;
  const workRef=history?.intent.manifest.target.ref;
  const readTarget=async()=>{
    if(!history)return captureVersionedGitResult(repository);
    const recorded=await readCommittedResult(history);
    if(!recorded)return (await assertApplicationUndoHostState(history,"applied")).result;
    const {target,files}=history.intent.manifest;
    return {recorded,baseSha:target.head,files:files.map(f=>({path:f.path,sha256:f.after?.sha256??null}))};
  };
  const result=await readTarget();
  if("result" in input)check(same(result,input.result));
  const branch="negi/task-"+taskId,ref="refs/heads/"+branch,base=result.baseSha;
  check(/^[0-9a-f-]{36}$/.test(taskId)&&oid.test(base)&&result.files.length);
  const message="Apply verified Teams task "+taskId;
  const env={...versionedGitReadEnvironment(),GIT_TERMINAL_PROMPT:"0",GCM_INTERACTIVE:"never"};
  const options=[...VERSIONED_GIT_READ_OPTIONS,"-c","core.hooksPath="+join(dir,"hooks"),"-c","http.followRedirects=false"];
  function git(args:string[],bytes?:Buffer,index?:string){
    return execFileSync("git",[...options,...args],{cwd:repository,encoding:"utf8",input:bytes,timeout:15000,
      stdio:"pipe",env:index?{...env,GIT_INDEX_FILE:index}:env}).trim();
  }
  const local=()=>git(["for-each-ref","--format=%(refname) %(objectname) %(symref)",ref]);
  const checkIndex=()=>{
    git(["diff","--cached","--quiet","HEAD","--"]);
    check(git(["symbolic-ref","HEAD"])!==ref);
    fresh();
  };
  checkIndex();
  const validate=async()=>{
    check(same(await readTarget(),result));
    checkIndex();
  };
  const domain="task3-transfer-commit/1",h=hash({domain,taskId});
  const id=[h.slice(0,8),h.slice(8,12),"5"+h.slice(13,16),"a"+h.slice(17,20),h.slice(20,32)].join("-");
  const proof={id,action:"operation" as const,caseId:domain+":"+taskId,runId,artifactSha256:receiptSha256,verificationRef:null};
  const author=git(["var","GIT_AUTHOR_IDENT"]).replace(/ [0-9]+ [+-][0-9]{4}$/,"");
  check(author && author===git(["var","GIT_COMMITTER_IDENT"]).replace(/ [0-9]+ [+-][0-9]{4}$/,""));
  const binding=hash({domain,receiptSha256,application,base,branch,message,author,files:result.files.map(x=>[x.path,x.sha256])});
  const files=result.files.map(x=>x.path);
  const saved=await proofs.readTaskAuthorityReceipt(id);
  const recorded="recorded" in result?result.recorded:undefined;
  let commit:string;
  if(saved){
    const {schema,at,source,data,...identity}=saved.receipt;
    check(same(proof,identity)&&source==="authenticated-browser"&&data.binding===binding&&oid.test(data.commit));
    commit=data.commit;
    check(git(["rev-parse","--verify",commit+"^{commit}"])===commit);
    check(!recorded||recorded===commit);
  }else if(recorded){
    // A separate Git client already committed this approved postimage.
    // Do not add that history or its original metadata to the public branch.
    commit=recorded;
  }else{
    check(!local());
    if(operation==="publication")return {status:"commit_ready",branch,base,message,author,files,previewSha256:binding};
    check(operation==="commit"&&previewSha256===binding);
    const stage=await mkdtemp(join(dir,".publish-"));
    try{
      const index=join(stage,"index");
      git(["read-tree",base],undefined,index);
      for(const file of result.files){
        if(file.sha256===null){
          git(["update-index","--force-remove","--",file.path],undefined,index);
          continue;
        }
        const bytes=await readFile(join(checkout,file.path));
        check(createHash("sha256").update(bytes).digest("hex")===file.sha256);
        // Git for Windows may store LF even when the approved file uses
        // CRLF. Let Git choose its line ending policy but no other conversion.
        const text=bytes.includes("\r\n")&&!bytes.includes(0)&&Buffer.from(bytes.toString()).equals(bytes);
        if(text){
          const attrs=git(["check-attr","-z","filter","working-tree-encoding","ident","--",file.path]).split("\0");
          check(attrs.length===10&&[2,5,8].every(n=>["unspecified","unset"].includes(attrs[n])));
        }
        const blob=git(["hash-object","-w",...(text?["--path="+file.path]:[]),"--stdin"],bytes,index);
        check(oid.test(blob));
        if(text){
          const raw=git(["hash-object","--stdin"],bytes);
          check(blob===raw||blob===git(["hash-object","--stdin"],Buffer.from(bytes.toString().replace(/\r\n/g,"\n"))));
        }
        // A text edit must not silently remove the executable bit on a script.
        const entry=git(["ls-files","--stage","-z","--",file.path],undefined,index);
        const mode=entry?entry.split(" ")[0]:"100644";
        check(mode==="100644"||mode==="100755");
        git(["update-index","--add","--cacheinfo",mode,blob,file.path],undefined,index);
      }
      const tree=git(["write-tree"],undefined,index);
      check(oid.test(tree));
      git(["diff","--quiet","--no-ext-diff","--"],undefined,index);
      await validate();
      commit=git(["commit-tree",tree,"-p",base,"-m",message]);
      check(oid.test(commit));
      await proofs.createCommitted({...proof,data:{binding,commit}});
    }finally{await rm(stage,{recursive:true,force:true});}
  }
  if(!recorded&&!local()){
    if(operation==="publication")return {status:"commit_ready",branch,base,message,author,files,previewSha256:binding};
    check(operation==="commit"&&previewSha256===binding);
    await validate();
    git(["update-ref","--no-deref",ref,commit,"0".repeat(40)]);
  }else check(operation!=="commit");
  const validLocal=()=>recorded&&!saved ? !local() : local()===ref+" "+commit;
  check(validLocal());
  const workBranch=workRef?.startsWith("refs/heads/")?workRef.slice(11):undefined;
  const committed={branch,base,message,author,files,commit,...(workBranch?{workBranch,clean:!!recorded}:{})};
  const destination=()=>githubDestination(repository);
  const url=await destination();
  const pin=hash({binding,commit,url,recorded:!!recorded});
  if(operation==="publication"||operation==="commit")return {...committed,status:"committed",url,previewSha256:pin};
  check(url && await destination()===url);
  if(operation==="remote")check(previewSha256===pin);
  check(git(["ls-remote","--get-url",url])===url);
  const network=async(args:string[])=>{
    const r=await promisify(execFile)("git",[...options,...args],{cwd:repository,env,timeout:30000,maxBuffer:2000000,windowsHide:true});
    return r.stdout.trim();
  };
  const heads=async()=>new Map((await network(["ls-remote","--heads",url])).split("\n").map(row=>{
    const [sha,name]=row.split("\t");
    return [name,sha] as const;
  }));
  // Prefer the named working branch when it exists. A tag or a different
  // branch still pointing at the old base cannot excuse a conflicting edit.
  const matchesBase=(refs:Map<string,string>)=>workRef&&refs.has(workRef)
    ? refs.get(workRef)===base : [...refs.values()].includes(base);
  const refs=await heads(),remote=refs.get(ref);
  const direct=!!saved&&(remote===commit||matchesBase(refs));
  if(remote&&remote!==commit&&(!history||direct))throw new PublicationConflict("branch");
  let snapshot:Awaited<ReturnType<typeof publicationSnapshot>>|undefined;
  if(!direct){
    const tip=workRef&&refs.get(workRef);
    if(!history||!tip||!oid.test(tip))throw new PublicationConflict("base");
    // Fetch objects only. Leave tracking refs, FETCH_HEAD and the signed Git
    // index in place. Neither the ref nor the URL comes from the request body.
    const fetchTip=async(sha:string)=>{
      try{git(["cat-file","-e",sha+"^{commit}"]);}catch{
        await network(["-c","fetch.writeCommitGraph=false","fetch","--no-tags","--no-auto-maintenance",
          "--no-recurse-submodules","--no-write-fetch-head","--refmap=",url,sha]);
      }
    };
    await fetchTip(tip);
    let upstream=tip;
    if(remote){
      check(oid.test(remote));
      await fetchTip(remote);
      const parents=git(["show","-s","--format=%P",remote]);
      if(!oid.test(parents)||git(["merge-base",parents,tip])!==parents)throw new PublicationConflict("branch");
      upstream=parents;
    }
    snapshot=await publicationSnapshot({repository,dir,options,env,head:commit,upstream,files,message});
    if(remote&&remote!==snapshot.commit)throw new PublicationConflict("branch");
  }
  const sending={...committed,...snapshot,url};
  const pushPin=hash({pin,absent:ref,send:sending.commit,base:sending.base,patch:snapshot?.patch??null});
  const finishPin=hash({pin,published:sending.commit,workRef:workRef??null});
  if(operation==="finish"){
    check(history&&!recorded&&workRef&&workBranch&&remote===sending.commit&&previewSha256===finishPin);
    await validate();
    check(await destination()===url&&validLocal());
    await finishPublishedCheckout({repository,base,commit,ref:workRef,fresh});
    return {...sending,status:"published",clean:true};
  }
  if(operation==="push"&&previewSha256!==pushPin)throw new PublicationConflict("changed");
  if(!remote){
    if(operation==="remote")return {...sending,status:"push_ready",previewSha256:pushPin};
    await validate();
    check(await destination()===url&&validLocal());
    if(snapshot){
      const latest=await heads();
      if(latest.has(ref)||latest.get(workRef!)!==sending.base)throw new PublicationConflict("changed");
    }
    fresh();
    // Empty expected old ID: never advance or replace an existing tip.
    await network(["push","--force-with-lease="+ref+":","--no-force","--no-follow-tags","--recurse-submodules=no",url,sending.commit+":"+ref]);
    check((await heads()).get(ref)===sending.commit);
  }
  return {...sending,status:"published",...(workBranch&&!recorded?{previewSha256:finishPin}:{})};
}
