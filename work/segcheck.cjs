const fs=require('fs'),path=require('path');
const dir=path.join(__dirname,'collect');
(async()=>{
 for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.json')).sort()){
  const j=JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
  for(const s of j.sources||[]){
    if(!s.url||!/hls/.test(s.kind))continue;
    let purl=s.url;const hdr=s.headers||{};
    const r=await fetch(purl,{headers:hdr});let t=await r.text();
    if(/#EXT-X-STREAM-INF/.test(t)){const m=[...t.matchAll(/#EXT-X-STREAM-INF:([^\n]*)\n([^\n#][^\n]*)/g)].sort((a,b)=>((b[1].match(/RESOLUTION=(\d+)x(\d+)/)||[])[2]||0)-((a[1].match(/RESOLUTION=(\d+)x(\d+)/)||[])[2]||0))[0];if(m){purl=new URL(m[2].trim(),purl).toString();const r2=await fetch(purl,{headers:hdr});t=await r2.text();}}
    const seg=(t.match(/^(https?:\/\/[^\n#]+|\/[^\n#]+)/m)||[])[1];
    if(!seg){console.log(j.tag.padEnd(18),'no segment found');continue;}
    const su=new URL(seg,purl).toString();
    const c=new AbortController();const tm=setTimeout(()=>c.abort(),20000);
    try{const sr=await fetch(su,{headers:Object.assign({Range:'bytes=0-1023'},hdr),signal:c.signal});const rd=sr.body.getReader();let n=0;while(n<1024){const {done,value}=await rd.read();if(done)break;n+=value.length;}try{await rd.cancel()}catch(e){}
      console.log(j.tag.padEnd(18),(s.label||'-').slice(0,14).padEnd(14),'seg:',sr.status,'AR:'+(sr.headers.get('accept-ranges')||'-'),'CR:'+(sr.headers.get('content-range')||'-').slice(0,26),'ct:'+(sr.headers.get('content-type')||'').split(';')[0],'bytes:'+n);
    }catch(e){console.log(j.tag.padEnd(18),'seg err',String(e.message||e));}finally{clearTimeout(tm);}
    break; // one per case
  }
 }
 process.exit(0);
})();
