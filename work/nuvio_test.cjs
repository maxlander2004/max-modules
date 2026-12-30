// Load a nuvio-style provider script in a sandbox and call getStreams.
// usage: node nuvio_test.cjs <file.js> <tmdbId> <movie|tv> [season] [episode]
const fs=require('fs'),vm=require('vm'),path=require('path');
const file=process.argv[2], id=Number(process.argv[3]||550), type=process.argv[4]||'movie';
const s=Number(process.argv[5]||1), e=Number(process.argv[6]||1);
const code=fs.readFileSync(file,'utf8');
const calls=[];
async function rawFetch(url,opts={}){
  const u=String(url);
  let host=''; try{host=new URL(u).host;}catch(_){}
  const rec={host,url:u.slice(0,140),method:(opts&&opts.method)||'GET'};
  calls.push(rec);
  try{
    const c=new AbortController(); const t=setTimeout(()=>c.abort(),20000);
    const r=await fetch(u,{method:rec.method,headers:opts.headers||{},body:opts.body,signal:c.signal,redirect:'follow'});
    const txt=await r.text(); clearTimeout(t);
    rec.status=r.status; rec.len=txt.length; rec.snip=txt.slice(0,120).replace(/\n/g,' ');
    return {ok:r.ok,status:r.status,url:r.url,headers:r.headers,text:txt,json:async()=>JSON.parse(txt),text_fn:async()=>txt};
  }catch(err){ rec.status=0; rec.err=String(err&&err.message||err).slice(0,80); return {ok:false,status:0,url:u,headers:new Headers(),text:'',json:async()=>null}; }
}
function wrapFetch(u,o){
  return rawFetch(u,o).then(r=>{
    const h={get:(k)=>r.headers.get(k),getSetCookie:()=>r.headers.getSetCookie?r.headers.getSetCookie():[],...Object.fromEntries(r.headers.entries())};
    return {ok:r.ok,status:r.status,url:r.url,headers:{get:(k)=>r.headers.get(k),getSetCookie:()=>r.headers.getSetCookie?r.headers.getSetCookie():[]},text:async()=>r.text,json:async()=>{try{return JSON.parse(r.text)}catch(_){return null}},arrayBuffer:async()=>Buffer.from(r.text)};
  });
}
const moduleStub={exports:{}};
const sandbox={
  console:{log:(...a)=>{},warn:()=>{},error:(...a)=>{},info:()=>{}},
  fetch:wrapFetch, fetchv2:wrapFetch,
  URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers,
  module:moduleStub, exports:moduleStub.exports,
  require:(name)=>{ throw new Error('require not available: '+name); },
  Buffer,
};
sandbox.globalThis=sandbox; sandbox.self=sandbox; sandbox.global=sandbox;
const ctx=vm.createContext(sandbox);
function finish(out){ out.hosts=[...new Set(calls.map(c=>c.host))].slice(0,12); out.calls=calls.length; out.detail=calls.slice(0,10).map(c=>c.host+' '+c.method+' '+(c.status||c.err||'')+' '+String(c.len||'')+' '+(c.status>=400||!c.status?String(c.snip||'').slice(0,80):'')); console.log(JSON.stringify(out)); process.exit(0); }
(async()=>{
  const out={file:path.basename(file),id,type};
  try{ vm.runInContext(code,ctx,{timeout:10000}); }catch(err){ out.err='load: '+String(err.message||err).slice(0,150); return finish(out); }
  let fn=sandbox.getStreams || (moduleStub.exports&&moduleStub.exports.getStreams);
  out.fn=typeof fn;
  if(typeof fn!=='function'){ return finish(out); }
  try{
    const t0=Date.now();
    const p = type==='tv' ? fn(id,'tv',s,e) : fn(id,'movie');
    const res=await Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout 45s')),45000))]);
    out.ms=Date.now()-t0;
    const arr=Array.isArray(res)?res:(res&&(res.streams||res.sources||res.links))||[];
    out.count=arr.length;
    out.streams=arr.slice(0,6).map(x=>({quality:x.quality||x.label||'',url:String(x.url||x.link||'').slice(0,150),name:x.name||x.title||''}));
  }catch(err){ out.err='run: '+String(err.message||err).slice(0,200); }
  finish(out);
})();
