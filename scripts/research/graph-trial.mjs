// Run only with an explicitly supplied, trusted build of SpannerCG.
// This experiment uses the library's local staging index, no agent settings.
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
const [root]=process.argv.slice(2);
if(!root)throw Error("Pass the built SpannerCG checkout");
const {CodeGraph}=await import(pathToFileURL(resolve(root,"dist/index.js")));
const repo=await mkdtemp(join(tmpdir(),"negi-graph-"));
const editor=name=>writeFile(join(repo,"worker.ts"),
  `import {checkStep} from "./policy";\nexport function ${name}(n:number){ return checkStep(n); }\n`);
let graph;
try{
  await writeFile(join(repo,"policy.ts"),"export function checkStep(n:number){return n>0;}\n");
  await editor("firstWorker");
  graph=await CodeGraph.init(repo);
  const index=await graph.indexAll();
  assert.equal(index.success,true,JSON.stringify(index.errors));
  const callers=async()=>{
    const nodes=await graph.getNodesByName("checkStep");
    const target=nodes.find(n=>n.kind==="function");
    assert.ok(target);
    return [...new Set((await graph.getCallers(target.id)).filter(hit=>hit.node.kind==="function").map(hit=>hit.node.name))].sort();
  };
  const initial=await callers();
  assert.deepEqual(initial,["firstWorker"]);
  await editor("replacementWorker");
  const stale=await callers();
  assert.deepEqual(stale,initial);
  await graph.sync();
  const refreshed=await callers();
  assert.deepEqual(refreshed,["replacementWorker"]);
  console.log(JSON.stringify({initial,stale,refreshed}));
}finally{
  try{graph?.destroy();}finally{await rm(repo,{recursive:true,force:true});}
}
