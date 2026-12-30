const fs=require('fs'),vm=require('vm'),path=require('path');
const base=process.argv[2]; const name=process.argv[3];
const code=fs.readFileSync(path.join(base,'mods',name,'index.js'),'utf8');
async function raw(url,headers,method,body){ try{const c=new AbortController();const t=setTimeout(()=>c.abort(),20000); const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t); return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false,error:String(e.message)}}; }
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
try { vm.runInContext(code,ctx,{timeout:8000}); } catch(e){ console.log(name,'LOAD_FAIL',String(e.message).slice(0,120)); process.exit(0); }
(async()=>{
  let out={name};
  if(typeof sb.searchResults==='function'){ try{ const r=await sb.searchResults('one piece'); out.search=Array.isArray(r)?r.length:(r&&r.items?r.items.length:typeof r); }catch(e){ out.search='ERR '+String(e.message).slice(0,80);} }
  if(typeof sb.discoveryHome==='function'){ try{ const r=await sb.discoveryHome(); out.home=Array.isArray(r&&r.sections)?r.sections.length:(r&&r.items?r.items.length:typeof r); }catch(e){ out.home='ERR '+String(e.message).slice(0,80);} }
  console.log(JSON.stringify(out));
  process.exit(0);
})();