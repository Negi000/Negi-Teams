// Fixed trial verifier. Only the host selects this file. Evaluate the submitted
// module without imports or host objects. The caller also limits process time,
// memory and file permissions. VM contexts alone are not a security boundary.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createContext, SourceTextModule, runInContext} from "node:vm";
import {createHash} from "node:crypto";

const bytes=readFileSync("mood.mjs");
assert(bytes.length>0 && bytes.length<=8192);
const code=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
const ctx=createContext(Object.create(null),{
  codeGeneration:{strings:false,wasm:false},microtaskMode:"afterEvaluate"
});
const keys=()=>runInContext("Reflect.ownKeys(globalThis).map(String).sort().join(',')",ctx,{timeout:200});
const initial=keys();
const module=new SourceTextModule(code,{context:ctx,identifier:"mood.mjs"});
assert.equal(module.moduleRequests.length,0);
await module.link(()=>{throw Error("No imports");});
await module.evaluate({timeout:200});
assert.deepEqual(Object.keys(module.namespace),["mood"]);
assert.equal(typeof module.namespace.mood,"function");
Object.defineProperty(ctx,"__candidate",{value:module.namespace.mood,configurable:true});
const cases=[
  ["0","rest"],["999","rest"],["1000","walk"],["4999","walk"],["5000","run"],
  ["9007199254740991","run"],["-1","invalid"],["1.5","invalid"],["'1000'","invalid"],
  ["null","invalid"],["NaN","invalid"],["Infinity","invalid"],["9007199254740992","invalid"],
  ["true","invalid"],["undefined","invalid"],["[]","invalid"]
];
for(const [input,expected] of cases){
  const ok=runInContext(`__candidate(${input})===${JSON.stringify(expected)}`,ctx,{timeout:200});
  assert.equal(ok,true,`case failed: ${input}`);
}
delete ctx.__candidate;
assert.equal(keys(),initial);
console.log(JSON.stringify({passed:cases.length,sha256:createHash("sha256").update(bytes).digest("hex")}));
