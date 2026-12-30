const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('/tmp/scratchpad/fibwatch.min.js','utf8');
async function raw(url,headers,method,body){
  const c=new AbortController();const t=setTimeout(()=>c.abort(),30000);
  try{const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal,redirect:'follow'});const txt=await r.text();clearTimeout(t);return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){clearTimeout(t);return {status:0,text:'',headers:{},finalUrl:url,ok:false,error:String(e)};}
}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:(...a)=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;
const ctx=vm.createContext(sb);
try{vm.runInContext(code,ctx,{timeout:8000});console.log('loaded');}catch(e){console.log('load fail',e.message);process.exit(1);}
(async()=>{try{const s=await sb.searchResults('inception');console.log('search',Array.isArray(s)?s.length:typeof s);}catch(e){console.log('FAIL',e.message.slice(0,200));}process.exit(0);})();
