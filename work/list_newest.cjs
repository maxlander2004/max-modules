// List newest zip per base module name in synthetiq/modules, minus live modules.
const fs=require('fs'),path=require('path');
const dir=path.join(__dirname,'..','synthetiq','modules');
const live=['meowtv','raptor','plaviohd','moviezz','yastream','tubi','movy','xstream','justanime','animeav1','animeheaven','animesama','shahiid','anikoto','dramacool','dramafun','moviedb','toontales','alphamovies','animeworld','documentaryarea'];
function parseVer(f){
  // name-1.2.3-beta.4.zip
  const m=f.match(/^(.*?)-(\d+)\.(\d+)\.(\d+)(?:-([A-Za-z]+)\.?(\d+)?)?\.zip$/);
  if(!m) return {base:f.replace(/\.zip$/,''),v:[-1,-1,-1,-1,-1,-1]};
  const pre=m[5]||'zzz';
  return {base:m[1],v:[+m[2],+m[3],+m[4],pre==='zzz'?1:0,pre==='beta'?1:pre==='alpha'?0:0,+(m[6]||0)]};
}
function cmp(a,b){for(let i=0;i<a.length;i++){if(a[i]!==b[i])return a[i]-b[i];}return 0;}
const best={};
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.zip'))){
  const p=parseVer(f);
  if(!best[p.base]||cmp(p.v,best[p.base].v)>0) best[p.base]={v:p.v,f};
}
const rows=Object.entries(best).map(([b,o])=>({base:b,file:o.f,ver:o.v.join('.')}));
rows.sort((a,b)=>a.base.localeCompare(b.base));
const nonLive=rows.filter(r=>!live.includes(r.base.toLowerCase().replace(/[^a-z0-9]/g,'')));
for(const r of rows) console.log((live.includes(r.base.toLowerCase().replace(/[^a-z0-9]/g,''))?'[LIVE] ':'       ')+r.file);
console.error('total bases',rows.length,'non-live',nonLive.length);
