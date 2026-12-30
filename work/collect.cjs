// Collect stream sources for one test case.
// node work/collect.cjs <zip|dir> <movie|tv> "<query>" <outTag>
const fs=require('fs'),vm=require('vm'),path=require('path'),cp=require('child_process');
const zip=process.argv[2], mode=process.argv[3], q=process.argv[4], tag=process.argv[5];
const root=path.join(__dirname,'..');
let dir;
if(zip.endsWith('.zip')){dir=path.join(__dirname,'scan2',path.basename(zip,'.zip'));if(!fs.existsSync(dir)){fs.mkdirSync(dir,{recursive:true});cp.execFileSync('unzip',['-o','-q',path.join(root,'synthetiq','modules',zip),'-d',dir]);}}else dir=zip;
const code=fs.readFileSync(path.join(dir,'index.js'),'utf8');
const meta=JSON.parse(fs.readFileSync(path.join(dir,'module.json'),'utf8'));

async function readHead(url, headers, ms=25000){
  const c=new AbortController();const t=setTimeout(()=>c.abort(),ms);
  try{
    const r=await fetch(url,{headers:headers||{},signal:c.signal,redirect:'follow'});
    const reader=r.body&&r.body.getReader();let chunks=[],total=0,truncated=false;
    if(reader){while(total<4096){const {done,value}=await reader.read();if(done)break;chunks.push(Buffer.from(value));total+=value.length;}try{await reader.cancel();}catch(e){}
      const buf=Buffer.concat(chunks);const max=Math.min(buf.length,65536);
      return {status:r.status,headers:Object.fromEntries(r.headers),url:r.url,body:buf.subarray(0,max).toString('utf8'),bytesRead:buf.length,truncated};
    }
    return {status:r.status,headers:Object.fromEntries(r.headers),url:r.url,body:''};
  }catch(e){return {status:0,headers:{},url,body:'',err:String(e&&e.message||e)};}
  finally{clearTimeout(t);}
}
async function raw(url,headers,method,body){const r=await readHead(url,headers,25000);return {status:r.status,ok:r.status>=200&&r.status<300,headers:r.headers,text:r.body,finalUrl:r.url};}
// For module API calls we may need full JSON bodies (larger than 4KB). Use normal fetch with cap.
async function rawFull(url,headers,method,body){
  const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);
  try{const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();
    return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}
  catch(e){return {status:0,ok:false,headers:{},text:'',finalUrl:url};}finally{clearTimeout(t);}
}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await rawFull(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await rawFull(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
const tmo=(p,ms,l)=>Promise.race([Promise.resolve(p),new Promise((_,r)=>setTimeout(()=>r(new Error('timeout '+l)),ms))]);
const out={tag,id:meta.id,name:meta.name,version:meta.moduleVersion,mode,q,at:Date.now(),sources:[]};
function qualityOf(label,height,streamUrl){const m=String(label||'').match(/(\d{3,4})p/i);if(m)return Number(m[1]);if(height)return height;return null;}
async function probe(src){
  const url=src.url; const hdr=Object.assign({},src.headers||{});
  // range first (safe: no full download)
  const rr=await readHead(url,Object.assign({Range:'bytes=0-1023'},hdr));
  const st=rr.status; const ar=rr.headers['accept-ranges']||''; const ct=(rr.headers['content-type']||'').split(';')[0];
  const body=rr.body||''; const isM3u=/^#EXTM3U/.test(body.trim())||/mpegurl/i.test(ct);
  const rec={label:src.label||src.quality||src.serverName||'', declaredQuality:src.quality||null, height:src.height||null, quality:qualityOf(src.label,src.height),
    url, headers:src.headers||{}, streamType:src.streamType||src.type||'', host:(()=>{try{return new URL(url).host}catch(e){return ''}})(),
    kind:isM3u?(/#EXT-X-STREAM-INF/.test(body)?'hls-master':'hls-media'):(/video\//i.test(ct)?'progressive':'other'),
    ctype:ct, acceptRanges:ar, rangeStatus:st, contentRange:rr.headers['content-range']||'', rangeBytes:Buffer.byteLength(body)};
  if(isM3u){
    const full=await readHead(url,hdr);const txt=full.body;
    if(/#EXT-X-STREAM-INF/.test(txt)){
      const vars=[...txt.matchAll(/#EXT-X-STREAM-INF:([^\n]*)\n([^\n#][^\n]*)/g)].map(m=>({res:(m[1].match(/RESOLUTION=(\d+)x(\d+)/)||[])[0]||'',height:(m[1].match(/RESOLUTION=(\d+)x(\d+)/)||[])[2]?Number((m[1].match(/RESOLUTION=(\d+)x(\d+)/)||[])[2]):null,bw:(m[1].match(/BANDWIDTH=(\d+)/)||[])[1]||'',url:m[2].trim()}));
      rec.variants=vars.map(v=>({height:v.height,bw:v.bw,res:v.res}));
      if(vars.length){const top=vars.slice().sort((a,b)=>(b.height||0)-(a.height||0))[0];const vu=new URL(top.url,url).toString();const vr=await readHead(vu,Object.assign({Range:'bytes=0-1023'},hdr));
        rec.topVariant={height:top.height,status:vr.status,ctype:(vr.headers['content-type']||'').split(';')[0],isM3u:/^#EXTM3U/.test((vr.body||'').trim()),segments:((vr.body||'').match(/\.ts|\.m4s|\.mp4/g)||[]).length,acceptRanges:vr.headers['accept-ranges']||'',rangeStatus:vr.status};}
    }
  }
  // expiry hints
  try{const u=new URL(url);rec.params=[...u.searchParams.keys()];
    const e=u.searchParams.get('e')||u.searchParams.get('exp')||u.searchParams.get('expires')||u.searchParams.get('expiry');
    if(e&&/^\d{9,12}$/.test(e)){const sec=Number(e)>1e12?Number(e)/1000:Number(e);rec.expiresInSec=Math.round(sec-Date.now()/1000);}
    const tok=u.searchParams.get('s')||u.searchParams.get('t')||'';
    const tm=tok.match(/(\d{10})/);if(tm&&!rec.expiresInSec){const sec=Number(tm[1]);rec.tokenTime=sec;rec.expiresInSec=Math.round(sec-Date.now()/1000);}
  }catch(e){}
  return rec;
}
(async()=>{try{
  vm.runInContext(code,ctx,{timeout:8000});
  const s=await tmo(sb.searchResults(q),35000,'search');out.search=Array.isArray(s)?s.length:0;
  const s0=s&&s[0];if(!s0){console.log(JSON.stringify(out));return;}
  const href=s0.href||s0.url||s0.id||s0;out.pick=String(s0.title||s0.name||href).slice(0,70);
  let d;try{d=await tmo(sb.extractDetails(href),35000,'details');}catch(e){out.err='details: '+String(e.message||e);console.log(JSON.stringify(out));return;}
  out.details=!!d;const dh=(d&&(d.href||d.id||d.url))||href;
  let e;try{e=await tmo(sb.extractEpisodes(dh),35000,'episodes');}catch(e2){out.epErr=String(e2.message||e2);}
  let eps=Array.isArray(e)?e:((e&&e.episodes)||[]);out.episodes=eps.length;
  let epObj=null;
  if(mode==='tv'){epObj=eps[0]||null;out.epPick=epObj?String(epObj.title||epObj.name||'').slice(0,70):null;}
  else{epObj=eps[0]||null;out.epPick=epObj?'(movie) '+String(epObj.title||epObj.name||'').slice(0,50):'(direct movie)';}
  const eh=epObj?((typeof epObj==='string')?epObj:(epObj.href||epObj.url||epObj.id||dh)):dh;
  let st;try{st=await tmo(sb.extractStreamUrl(eh),60000,'stream');}catch(e3){out.err='stream: '+String(e3.message||e3);console.log(JSON.stringify(out));return;}
  out.streamErr=st&&st.error&&(st.error.message||st.error)||null;
  const list=Array.isArray(st)?st:(st&&Array.isArray(st.streams)&&st.streams.length&&typeof st.streams[0]==='object'?st.streams:(st&&typeof st.url==='string'?[st]:[]));
  out.declared=list.map((x,i)=>x&&x.url?{i,label:x.label||x.quality||x.serverName||'',quality:x.quality||'',height:x.height||null,type:x.streamType||x.type||''}:null).filter(Boolean);
  const seen=new Set();
  for(const src of list){if(!src||!src.url||seen.has(src.url))continue;seen.add(src.url);if(out.sources.length>=10)break;try{out.sources.push(await probe(src));}catch(er){out.sources.push({url:src.url,err:String(er.message||er)});}}
}catch(err){out.err=String(err&&err.message||err).slice(0,200);}
const f=path.join(__dirname,'collect',tag+'.json');fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(out,null,1));
console.log(JSON.stringify(out,(k,v)=>k==='headers'||k==='body'?undefined:v));
process.exit(0);})();
