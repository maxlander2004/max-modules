import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root=process.cwd();
const scriptPath=path.join(root,'scripts/build_repository.mjs');
let script=fs.readFileSync(scriptPath,'utf8');
const repo=JSON.parse(fs.readFileSync(path.join(root,'repository.json'),'utf8'));
const pub=new Map(repo.modules.map(m=>[m.moduleId,m.packagePath]));
const dirs={};
for(const d of fs.readdirSync(path.join(root,'mods'))){
  const f=path.join(root,'mods',d,'module.json');
  if(!fs.existsSync(f)) continue;
  const j=JSON.parse(fs.readFileSync(f,'utf8'));
  dirs[j.id]=d;
}
const unpublished=new Set(['alpha-movies','castletv-v1','justanime-v1','raptor-v1']);
const changed=execFileSync('git',['diff','--name-only','mods'],{encoding:'utf8'}).split('\n').filter(x=>/^mods\/[^/]+\/index\.js$/.test(x));
const changedIds=new Set(changed.map(p=>{const d=p.split('/')[1]; const j=JSON.parse(fs.readFileSync(path.join(root,'mods',d,'module.json'),'utf8')); return j.id;}));
const bumpIds=[...changedIds].filter(id=>pub.has(id)&&!unpublished.has(id));
const zipMap={};
const notes={
  'meowtv-v1':'New MeowTV per-source stream API, fresh single-use ticket, pure-JS asset decryptor, Acme multi-stream list and multi-source retries; version 1.1.5.',
  'dramafun-v3':'Catalogue search now sends a full browser User-Agent so the site search endpoint answers; version 4.0.4.',
  'toontales-v1':'Live stream audit fixes; short items keep their range/size checks; version 4.0.0-beta.3.',
};
function bump(v){
  let m=v.match(/^(\d+\.\d+\.\d+)(?:-beta\.(\d+))?$/);
  if(!m) throw new Error('bad version '+v);
  if(m[2]!==undefined) return m[1]+'-beta.'+(Number(m[2])+1);
  return m[1].replace(/(\d+)$/, (_,n)=>String(Number(n)+1));
}
for(const id of bumpIds){
  const d=dirs[id]; const mp=path.join(root,'mods',d,'module.json');
  const j=JSON.parse(fs.readFileSync(mp,'utf8'));
  const oldV=j.moduleVersion||j.version; const newV=bump(oldV);
  j.moduleVersion=newV; j.version=newV;
  fs.writeFileSync(mp, JSON.stringify(j,null,2)+'\n');
  const oldZip=pub.get(id).replace(/^modules\//,'');
  const prefix=oldZip.slice(0, oldZip.length-('-'+oldV+'.zip').length);
  const newZip=`${prefix}-${newV}.zip`;
  const out=path.join(root,'modules',newZip);
  execFileSync('zip',['-q','-X','-j',out,'module.json','index.js'],{cwd:path.join(root,'mods',d)});
  zipMap[oldZip]=newZip;
  console.log('bumped',id,oldV,'->',newV,oldZip,'->',newZip);
}
// rewrite MODULES
const arrM=script.match(/const MODULES = (\[[\s\S]*?\n\]);/);
if(!arrM) throw new Error('MODULES not found');
const arr=eval(arrM[1]);
const newArr=arr.filter(x=>!unpublished.has(repo.modules.find(m=>m.packagePath==='modules/'+x.zip)?.release.moduleId) && ![...unpublished].some(id=>{const pp=pub.get(id); return pp && pp.replace(/^modules\//,'')===x.zip;})).map(x=>({...x, zip:zipMap[x.zip]||x.zip}));
script=script.replace(arrM[0], 'const MODULES = '+JSON.stringify(newArr,null,2)+';');
// changelogs
for(const id of bumpIds){
  const j=JSON.parse(fs.readFileSync(path.join(root,'mods',dirs[id],'module.json'),'utf8'));
  const note=notes[id]||`Live stream audit fixes; version ${j.moduleVersion}.`;
  const re=new RegExp(`(  '${id.replace(/[.*+?^${}()|[\\]\\\\]/g,'\\\\$&')}': \\[)`);
  if(re.test(script)) script=script.replace(re, `$1\n    ${JSON.stringify(note)},`);
  else console.log('no changelog key',id);
}
fs.writeFileSync(scriptPath,script);
console.log('published kept',newArr.length,'removed',arr.length-newArr.length);
