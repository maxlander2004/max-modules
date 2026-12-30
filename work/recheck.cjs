const fs=require('fs'),path=require('path');
const dir=path.join(__dirname,'collect');
const only=process.argv[2];
function expInfo(url){try{const u=new URL(url);const e=u.searchParams.get('e')||u.searchParams.get('exp')||u.searchParams.get('expires')||'';
  const s=u.searchParams.get('s')||u.searchParams.get('t')||'';
  let out={params:[...u.searchParams.keys()]};
  if(/^\d+$/.test(e)){const n=Number(e);out.e=n;out.eType=n>1e9?'epoch':'durationSeconds';if(n>1e9)out.expiresInSec=Math.round(n-Date.now()/1000);}
  const m=String(s).match(/(\d{10})/);if(m){out.sEpoch=Number(m[1]);out.sInSec=Math.round(Number(m[1])-Date.now()/1000);}
  if(u.searchParams.get('t')&&!/^\d+$/.test(s)===false){}
  return out;}catch(e){return {};}}
async function probe(url,headers){
  const c=new AbortController();const t=setTimeout(()=>c.abort(),20000);
  try{const r=await fetch(url,{headers:Object.assign({Range:'bytes=0-1023'},headers||{}),signal:c.signal});
    const rd=r.body&&r.body.getReader();let n=0,buf='';
    if(rd){while(n<4096){const {done,value}=await rd.read();if(done)break;n+=value.length;if(n<=4096)buf+=Buffer.from(value).toString('utf8');}try{await rd.cancel()}catch(e){}}
    return {status:r.status,ctype:(r.headers.get('content-type')||'').split(';')[0],acceptRanges:r.headers.get('accept-ranges')||'',contentRange:r.headers.get('content-range')||'',isM3u:/^#EXTM3U/.test(buf.trim()),bytes:n};
  }catch(e){return {status:0,err:String(e&&e.message||e)}}finally{clearTimeout(t)}}
(async()=>{
 const rows=[];
 for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.json')).sort()){
  if(only&&!f.startsWith(only))continue;
  const j=JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
  for(const s of j.sources||[]){
    if(!s.url)continue;
    const p=await probe(s.url,s.headers);
    const rec={tag:j.tag,module:j.name,label:s.label,kind:s.kind,firstRange:s.rangeStatus,recheckStatus:p.status,recheckCtype:p.ctype,acceptRanges:p.acceptRanges,contentRange:p.contentRange,alive:p.status>=200&&p.status<300,minsSinceFirst:((Date.now()-j.at)/60000).toFixed(1),exp:expInfo(s.url)};
    if(s.kind==='hls-master'&&p.isM3u){
      // also recheck top variant
      const c=await (await fetch(s.url,{headers:s.headers})).text();
      const m=[...c.matchAll(/#EXT-X-STREAM-INF:([^\n]*)\n([^\n#][^\n]*)/g)].map(x=>{const h=(x[1].match(/RESOLUTION=(\d+)x(\d+)/)||[])[2];return {h:h?Number(h):null,u:x[2].trim()}}).sort((a,b)=>(b.h||0)-(a.h||0))[0];
      if(m){const vu=new URL(m.u,s.url).toString();const vp=await probe(vu,s.headers);rec.topVariant={h:m.h,status:vp.status,isM3u:vp.isM3u};}
    }
    if(s.kind==='progressive'||s.kind==='other'){
      // also plain accept-ranges HEAD-ish
    }
    rows.push(rec);
  }
 }
 fs.writeFileSync(path.join(__dirname,'recheck-'+Date.now()+'.json'),JSON.stringify(rows,null,1));
 for(const r of rows) console.log([r.tag.padEnd(18),(r.label||'-').slice(0,18).padEnd(18),r.kind.padEnd(11),'first:'+r.firstRange,'now:'+r.recheckStatus,'AR:'+(r.acceptRanges||'-'),'CR:'+(r.contentRange||'-').slice(0,24),'alive:'+r.alive,'+'+r.minsSinceFirst+'min','exp:'+JSON.stringify(r.exp)].join(' | '));
 process.exit(0);
})();
