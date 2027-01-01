import fs from 'node:fs'; import path from 'node:path';
const root=process.cwd(); const scriptPath=path.join(root,'scripts/build_repository.mjs');
let script=fs.readFileSync(scriptPath,'utf8');
const repo=JSON.parse(fs.readFileSync(path.join(root,'repository.json'),'utf8'));
const pub=new Map(repo.modules.map(m=>[m.moduleId,m.packagePath.replace(/^modules\//,'')]));
const oldVer=new Map(repo.modules.map(m=>[m.moduleId,m.version]));
const dirs={};
for(const d of fs.readdirSync(path.join(root,'mods'))){
  const f=path.join(root,'mods',d,'module.json'); if(!fs.existsSync(f)) continue;
  const j=JSON.parse(fs.readFileSync(f,'utf8')); dirs[j.id]=d;
}
const unpublished=new Set(['alpha-movies','castletv-v1','justanime-v1','raptor-v1']);
const notes={
  'meowtv-v1':'New MeowTV per-source stream API, fresh single-use ticket, pure-JS asset decryptor, Acme multi-stream list and multi-source retries; version 1.1.5.',
  'dramafun-v3':'Catalogue search now sends a full browser User-Agent so the site search endpoint answers; version 4.0.4.',
  'toontales-v1':'Live stream audit fixes; short items keep their range/size checks; version 4.0.0-beta.3.',
};
const zipMap={}; const bumped=[];
for(const [id,oldZip] of pub){
  if(unpublished.has(id)) continue;
  const j=JSON.parse(fs.readFileSync(path.join(root,'mods',dirs[id],'module.json'),'utf8'));
  const newV=j.moduleVersion||j.version;
  const prefix=oldZip.slice(0, oldZip.length - ('-'+oldVer.get(id)+'.zip').length);
  const newZip=`${prefix}-${newV}.zip`;
  if(newZip!==oldZip){ zipMap[oldZip]=newZip; bumped.push(id); }
  if(!fs.existsSync(path.join(root,'modules',newZip))) throw new Error('missing '+newZip);
}
const arrM=script.match(/const MODULES = (\[[\s\S]*?\n\]);/); if(!arrM) throw new Error('MODULES not found');
const arr=eval(arrM[1]);
const oldZipToId={}; for(const [id,z] of pub) oldZipToId[z]=id;
const newArr=arr.filter(x=>!unpublished.has(oldZipToId[x.zip])).map(x=>({...x, zip:zipMap[x.zip]||x.zip}));
script=script.replace(arrM[0], 'const MODULES = '+JSON.stringify(newArr,null,2)+';');
for(const id of bumped){
  const j=JSON.parse(fs.readFileSync(path.join(root,'mods',dirs[id],'module.json'),'utf8'));
  const note=notes[id]||`Live stream audit fixes; version ${j.moduleVersion}.`;
  const esc=id.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const re=new RegExp(`(  '${esc}': \\[)`);
  if(re.test(script)) script=script.replace(re, `$1\n    ${JSON.stringify(note)},`);
  else console.log('no changelog key',id);
}
fs.writeFileSync(scriptPath,script);
console.log('bumped',bumped.length,'kept',newArr.length,'removed',arr.length-newArr.length);
console.log('removed zips', arr.filter(x=>unpublished.has(oldZipToId[x.zip])).map(x=>x.zip));
