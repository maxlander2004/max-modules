// Probe one module zip: search -> details -> episodes -> stream, with timing.
// usage: node probe_new.cjs <zipName> <movie|tv|live> "<query>" [outJson]
const fs=require('fs'),vm=require('vm'),path=require('path'),cp=require('child_process');
const zip=process.argv[2], mode=process.argv[3]||'tv', q=process.argv[4]||'one piece', outFile=process.argv[5];
const root=path.join(__dirname,'..');
const dir=path.join(__dirname,'probe',path.basename(zip,'.zip'));
if(!fs.existsSync(path.join(dir,'index.js'))){
  fs.mkdirSync(dir,{recursive:true});
  cp.execFileSync('unzip',['-o','-q',path.join(root,'synthetiq','modules',zip),'-d',dir]);
}
const code=fs.readFileSync(path.join(dir,'index.js'),'utf8');
let meta={};try{meta=JSON.parse(fs.readFileSync(path.join(dir,'module.json'),'utf8'));}catch(e){}
const t0=Date.now();
async function raw(url,headers,method,body){
  try{const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);
  const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t);
  return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false,err:String(e&&e.message||e)};}
}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:(...a)=>console.error('[LOG]',...a),warn:(...a)=>console.error('[WARN]',...a),error:(...a)=>console.error('[ERR]',...a)},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
const tmo=(p,ms,l)=>Promise.race([Promise.resolve(p),new Promise((_,r)=>setTimeout(()=>r(new Error('timeout '+l)),ms))]);
const out={zip,id:meta.id,name:meta.name,version:meta.moduleVersion,mode,q,steps:{},ms:{}};
(async()=>{try{
  vm.runInContext(code,ctx,{timeout:8000});
  if(typeof sb.searchResults!=='function'){out.err='no searchResults';return finish();}
  let ts=Date.now();
  let s=await tmo(sb.searchResults(q),30000,'search');
  out.ms.search=Date.now()-ts;
  s=Array.isArray(s)?s:(s&&s.items)||[];
  out.steps.search=s.length;
  if(!s.length){return finish();}
  const s0=s[0];out.pick=String(s0.title||s0.name||s0.href||'').slice(0,70);
  const href=s0.href||s0.url||s0.id;
  let ts2=Date.now();
  let d=await tmo(sb.extractDetails(href),30000,'details');
  out.ms.details=Date.now()-ts2;
  out.steps.details=!!d;
  const dh=(d&&(d.href||d.id||d.url))||href;
  let ts3=Date.now();
  let e=await tmo(sb.extractEpisodes(dh),30000,'episodes');
  out.ms.episodes=Date.now()-ts3;
  let eps=Array.isArray(e)?e:((e&&e.episodes)||[]);
  out.steps.episodes=eps.length;
  let ep=null;
  if(mode==='live') ep=eps[0]||{href:dh};
  else if(mode==='movie') ep=eps[0]||{href:dh};
  else ep=eps[0];
  if(!ep){return finish();}
  out.epPick=String(ep.title||ep.name||ep.href||'').slice(0,70);
  const eh=ep.href||ep.url||ep.id||dh;
  let ts4=Date.now();
  let st=await tmo(sb.extractStreamUrl(eh),60000,'stream');
  out.ms.stream=Date.now()-ts4;
  out.ms.total=Date.now()-t0;
  if(!st){out.steps.stream='null';return finish();}
  const srcs=Array.isArray(st)?st:(st.sources||st.streams||(st.url?[st]:[]));
  out.steps.stream=srcs.length||(st.url?1:0);
  out.streamErr=st.error||null;
  out.sources=srcs.map(x=>({url:String(x.url||'').slice(0,160),quality:x.quality||x.label||'',height:x.height||null,headers:!!(x.headers&&Object.keys(x.headers).length),streamType:x.streamType||x.type||''}));
  if(Array.isArray(st)&&st[0]&&st[0].url) { out.first=st[0].url; }
  finish();
}catch(err){out.err=String(err&&err.message||err).slice(0,200);finish();}})();
function finish(){
  out.totalMs=Date.now()-t0;
  const s=JSON.stringify(out);
  if(outFile) fs.writeFileSync(outFile,s);
  console.log(s);
  process.exit(0);
}
