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

export type Publication="publication"|"commit"|"remote"|"push";
// Only fixed operator guidance may cross the HTTP boundary. Never include Git stderr.
export class PublicationConflict extends Error {
  constructor(reason:"branch"|"base"){
    super(reason==="branch"?
      "GitHubの同名ブランチに別のコミットがあります。上書きせずに停止しました。既存の変更と今回の成果を確認してください。":
      "基準コミットがGitHubのどのブランチの先頭とも一致しません。未送信の履歴や他の人の更新を確認してください。");
  }
}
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
  operation:Publication;previewSha256?:string;taskId:string;receiptSha256:string;application:string;
  proofs:HumanReviewProofStore;runId:string;repository:string;dir:string;checkout:string;
  fresh:()=>void;
} & ({result:VersionedGitResult}|{readApplied:()=>Promise<VersionedGitResult>})){
  const {operation,previewSha256,taskId,receiptSha256,application,proofs,runId,repository,dir,checkout,fresh}=input;
  // The handoff has a separate collected tree. Local publication reads the
  // signed postimage directly, including its original Git identity and pins.
  const readTarget="readApplied" in input?input.readApplied:()=>captureVersionedGitResult(repository);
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
  let commit:string;
  if(saved){
    const {schema,at,source,data,...identity}=saved.receipt;
    check(same(proof,identity)&&source==="authenticated-browser"&&data.binding===binding&&oid.test(data.commit));
    commit=data.commit;
    check(git(["rev-parse","--verify",commit+"^{commit}"])===commit);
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
        const blob=git(["hash-object","-w","--stdin"],bytes);
        check(oid.test(blob));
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
  if(!local()){
    if(operation==="publication")return {status:"commit_ready",branch,base,message,author,files,previewSha256:binding};
    check(operation==="commit"&&previewSha256===binding);
    await validate();
    git(["update-ref","--no-deref",ref,commit,"0".repeat(40)]);
  }else check(operation!=="commit");
  check(local()===ref+" "+commit);
  const committed={branch,base,message,author,files,commit};
  const destination=()=>githubDestination(repository);
  const url=await destination();
  const pin=hash({binding,commit,url});
  if(operation==="publication"||operation==="commit")return {...committed,status:"committed",url,previewSha256:pin};
  check(url && await destination()===url);
  // Do not let a second URL rewrite redirect a literal, reviewed URL.
  check(git(["ls-remote","--get-url",url])===url);
  const network=async(args:string[])=>{
    const r=await promisify(execFile)("git",[...options,...args],{cwd:repository,env,timeout:30000,maxBuffer:2000000});
    return r.stdout.trim();
  };
  const remote=async()=>{
    const heads=(await network(["ls-remote","--heads",url])).split("\n");
    if(heads.includes(commit+"\t"+ref))return true;
    if(heads.some(x=>x.endsWith("\t"+ref)))throw new PublicationConflict("branch");
    if(!heads.some(x=>x.startsWith(base+"\trefs/heads/")))throw new PublicationConflict("base");
    return false;
  };
  const pushPin=hash({pin,absent:ref});
  check(previewSha256===(operation==="remote"?pin:pushPin));
  if(!await remote()){
    if(operation==="remote")return {...committed,status:"push_ready",url,previewSha256:pushPin};
    await validate();
    check(await destination()===url&&local()===ref+" "+commit);
    // An empty expected old ID means create only, even if a branch appears
    // after ls-remote. No existing tip may be advanced or replaced.
    await network(["push","--force-with-lease="+ref+":","--no-force","--no-follow-tags","--recurse-submodules=no",url,commit+":"+ref]);
    check(await remote());
  }
  return {...committed,status:"published",url};
}
