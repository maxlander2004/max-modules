// Download the first N seconds of a live HLS stream and save as concatenated TS.
// usage: node hls_dl.cjs <masterUrl> <out.ts> [seconds] [userAgent]
const fs=require('fs');
const master=process.argv[2], out=process.argv[3], secs=Number(process.argv[4]||15);
const UA=process.argv[5]||'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
async function getText(url){ const r=await fetch(url,{headers:{'User-Agent':UA},redirect:'follow'}); if(!r.ok) throw new Error('HTTP '+r.status+' '+url.slice(0,80)); return await r.text(); }
async function getBuf(url){ const r=await fetch(url,{headers:{'User-Agent':UA},redirect:'follow'}); if(!r.ok) throw new Error('HTTP '+r.status+' '+url.slice(0,80)); return Buffer.from(await r.arrayBuffer()); }
(async()=>{
  const m=await getText(master);
  let mediaUrl=master, mediaTxt=m;
  if(/#EXT-X-STREAM-INF/.test(m)){
    const lines=m.split(/\r?\n/); const variants=[];
    for(let i=0;i<lines.length-1;i++){ if(lines[i].startsWith('#EXT-X-STREAM-INF')){ const h=Number((lines[i].match(/RESOLUTION=\d+x(\d+)/)||[])[1]||0); const bw=Number((lines[i].match(/BANDWIDTH=(\d+)/)||[])[1]||0); variants.push({h,bw,u:lines[i+1].trim()}); } }
    variants.sort((a,b)=>(b.h-a.h)||(b.bw-a.bw));
    const pick=variants[0]; if(!pick) throw new Error('no variants');
    mediaUrl=new URL(pick.u,master).toString(); mediaTxt=await getText(mediaUrl);
    console.log('variant',pick.h+'p',pick.bw,'kbps',mediaUrl.slice(0,100));
  }
  const segs=[]; let dur=0, pendingDur=0;
  for(const line of mediaTxt.split(/\r?\n/)){
    const t=line.trim();
    if(t.startsWith('#EXTINF:')){ pendingDur=parseFloat(t.slice(8))||6; continue; }
    if(t && !t.startsWith('#')){ segs.push({u:new URL(t,mediaUrl).toString(),d:pendingDur||6}); pendingDur=0; }
  }
  if(!segs.length) throw new Error('no segments found');
  console.log('segments in playlist',segs.length,'first',segs[0].u.slice(0,100));
  const bufs=[]; let total=0;
  for(const s of segs){ if(total>=secs) break; const b=await getBuf(s.u); bufs.push(b); total+=s.d; }
  const all=Buffer.concat(bufs); fs.writeFileSync(out,all);
  console.log('saved',out,all.length,'bytes approxSeconds',total);
  process.exit(0);
})().catch(e=>{ console.error('ERR',String(e&&e.message||e).slice(0,200)); process.exit(1); });
