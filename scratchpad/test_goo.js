const fs=require('fs'),vm=require('vm'),path=require('path');
const code=fs.readFileSync('/workspace/chats/b175e3474d031e36aca7239e/mods/goojara/index.js','utf8');
async function raw(url,headers,method,body){
  try{const c=new AbortController();const t=setTimeout(()=>c.abort(),30000);
  const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal,redirect:'follow'});
  const txt=await r.text();clearTimeout(t);
  return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false,error:String(e)};}
}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:(...a)=>console.log(...a),warn:()=>{},error:(...a)=>console.log('ERR',...a)},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
 try{
  const s=await sb.searchResults('The Uprising'); console.log('search count',Array.isArray(s)?s.length:typeof s); console.log(JSON.stringify(s&&s.slice(0,5)));
  if(!s||!s.length){process.exit(0)}
  const item=s.find(x=>/uprising/i.test(x.title))||s[0];
  console.log('chosen',JSON.stringify(item));
  const d=await sb.extractDetails(item.href||item.id); console.log('details',JSON.stringify(d));
  const e=await sb.extractEpisodes(item.href||item.id); console.log('episodes',Array.isArray(e)?e.length:typeof e, JSON.stringify(e));
  if(Array.isArray(e)&&e.length){const st=await sb.extractStreamUrl(e[0].href||e[0].id); console.log('stream',JSON.stringify(st).slice(0,1000));}
 }catch(err){console.log('FAIL',String(err&&err.stack||err).slice(0,500))}
 process.exit(0)})();
