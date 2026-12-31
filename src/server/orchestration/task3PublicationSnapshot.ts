// A previously committed local task may depend on unpublished work. Only
// export the final contents of its signed paths, on top of the GitHub tree.
import {execFileSync} from "node:child_process";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";

const messages={
  branch:"GitHubの同名ブランチに別のコミットがあります。上書きせずに停止しました。既存の変更と今回の成果を確認してください。",
  base:"基準コミットが見つかりません。元の作業ブランチがGitHubにあるか確認してください。",
  overlap:"GitHub側でも対象ファイルが変わっています。両方の変更を残して停止しました。差分を統合してから検証してください。",
  changed:"確認後に送信条件が変わりました。送信先と変更内容をもう一度確認してください。",
  empty:"送信する差分がありません。GitHubの作業ブランチに反映済みか確認してください。",
  diff:"全差分をこの画面で確認できません。ファイルの種類と差分の大きさを確認してください。",
};
// Never return Git stderr, paths outside the task or the contents of unrelated files.
export class PublicationConflict extends Error {
  constructor(reason:keyof typeof messages){super(messages[reason]);}
}
const oid=/^[a-f0-9]{40}$/;
export async function publicationSnapshot(input:{
  repository:string; dir:string; options:string[]; env:NodeJS.ProcessEnv;
  head:string; upstream:string; files:string[]; message:string;
}){
  const {repository,dir,options,env,head,upstream,files,message}=input;
  const git=(args:string[],extra:NodeJS.ProcessEnv={})=>execFileSync("git",[...options,...args],{
    cwd:repository,env:{...env,...extra},stdio:"pipe",encoding:"utf8",windowsHide:true,timeout:15000,maxBuffer:1_000_000});
  let common:string;
  try{common=git(["merge-base","--all",head,upstream]).trim();}
  catch{throw new PublicationConflict("base");}
  if(!oid.test(common))throw new PublicationConflict("base");
  const diff=["diff","--no-ext-diff","--no-textconv","--no-color","--no-renames","--ignore-submodules=none"];
  // Refuse a concurrent edit even when Git could auto-merge it. The reviewed
  // file contents must be the exact bytes published on this branch.
  if(git([...diff,"--name-only","-z",common,upstream,"--",...files]))throw new PublicationConflict("overlap");
  const stage=await mkdtemp(join(dir,".publish-"));
  try{
    const index={GIT_INDEX_FILE:join(stage,"index")};
    git(["read-tree",upstream],index);
    git(["restore","--staged","--source="+head,"--",...files],index);
    const tree=git(["write-tree"],index).trim();
    if(!oid.test(tree))throw new PublicationConflict("diff");
    git([...diff,"--quiet",head,tree,"--",...files]);
    const changed=git([...diff,"--name-only","-z",upstream,tree]).split("\0").filter(Boolean);
    if(!changed.length)throw new PublicationConflict("empty");
    if(changed.some(path=>!files.includes(path))||/^-\t-\t/m.test(git([...diff,"--numstat",upstream,tree])))
      throw new PublicationConflict("diff");
    const patch=git(["-c","core.quotePath=false",...diff,"--full-index","--src-prefix=a/","--dst-prefix=b/",upstream,tree]);
    if(!patch||patch.includes("\ufffd")||patch.includes("\0")||Buffer.byteLength(patch)>160_000)
      throw new PublicationConflict("diff");
    // Reconstruct the same commit after a lost push response without a new
    // journal. Only the explicit GitHub base is a parent, never local history.
    const date=git(["show","-s","--format=%ct",head]).trim()+" +0000";
    const commit=git(["commit-tree",tree,"-p",upstream,"-m",message],{GIT_AUTHOR_DATE:date,GIT_COMMITTER_DATE:date}).trim();
    if(!oid.test(commit))throw new PublicationConflict("diff");
    const ahead=Number(git(["rev-list","--count",common+".."+head]));
    return {commit,base:upstream,sourceCommit:head,common,ahead,patch};
  }finally{await rm(stage,{force:true,recursive:true});}
}
