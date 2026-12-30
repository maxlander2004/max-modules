const fs=require('fs'),vm=require('vm'),path=require('path');
const base='/workspace/chats/b175e3474d031e36aca7239e';
const name=process.argv[2];
const fn=process.argv[3];
const arg=process.argv[4];
const code=fs.readFileSync(path.join(base,'mods',name,'index.js'),'utf8');
async function raw(url,headers,method,body){try{const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t);return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false,error:String(e.message)};}}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
  try{
    if(fn==='search'){const r=await sb.searchResults(arg); console.log(JSON.stringify(r));}
    else if(fn==='details'){const r=await sb.extractDetails(arg); console.log(JSON.stringify(r));}
    else if(fn==='episodes'){const r=await sb.extractEpisodes(arg); console.log(JSON.stringify(r));}
    else if(fn==='stream'){const r=await sb.extractStreamUrl(arg); console.log(JSON.stringify(r));}
    else if(fn==='home'){const r=await sb.discoveryHome(); console.log(JSON.stringify(r).slice(0,3000));}
  }catch(e){console.log('FAIL',String(e.message).slice(0,300));}
  process.exit(0);
})();