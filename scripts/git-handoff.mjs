// Local operator tool. Use only with trusted local registrations in private
// directories. Nothing from a packet selects the project, host or destination.
import { open, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { exportGitHandoff, inspectGitHandoff, restoreGitHandoff } from '../src/server/orchestration/task3GitHandoff.ts';

const [op,config,checkpoint,file,...extra]=process.argv.slice(2);
if(!config || extra.length || !(op==='inspect' ? checkpoint===undefined :
    ['restore','export'].includes(op) && file && /^[a-f0-9]{64}$/.test(checkpoint)))
  throw Error('inspect LOCAL.json | export LOCAL.json CHECKPOINT NEW.packet | restore LOCAL.json CHECKPOINT INPUT.packet');
const local=JSON.parse(await readFile(config,'utf8'));
const directories=[local.repository,local.checkout,local.hooksRoot];
for(const dir of directories) if(!isAbsolute(dir))throw Error('absolute local paths required');

async function run(){
  if(op==='inspect')return inspectGitHandoff(local.scope,local);
  const packet=join(await realpath(dirname(resolve(file))),basename(resolve(file)));
  for(const dir of directories){
    const root=dir===local.checkout && op==='restore'
      ? join(await realpath(dirname(dir)),basename(dir)) : await realpath(dir);
    const part=relative(root,packet);
    if(!isAbsolute(part)&&part!=='..'&&!part.startsWith('..'+sep))
      throw Error('packet must be outside all work directories');
  }
  if(op==='export'){
    const data=await exportGitHandoff(local.scope,local,checkpoint);
    const fd=await open(packet,'wx',0o600);
    try {await fd.writeFile(data);await fd.sync();} finally {await fd.close();}
    return {checkpoint,bytes:data.length};
  }
  const fd=await open(packet,'r');
  try {
    const st=await fd.stat();
    if(!st.isFile()||st.size>24*1024*1024)throw Error('invalid packet file');
    const data=Buffer.alloc(st.size);
    let offset=0;
    while(offset<data.length){
      const {bytesRead}=await fd.read(data,offset,data.length-offset,offset);
      if(!bytesRead)throw Error('truncated packet');
      offset+=bytesRead;
    }
    if((await fd.stat()).size!==offset)throw Error('packet changed');
    return await restoreGitHandoff(local.scope,local,checkpoint,data);
  } finally {await fd.close();}
}
console.log(JSON.stringify(await run(),null,2));
