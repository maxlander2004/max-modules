const fs=require('fs'),vm=require('vm'),path=require('path');
const name=process.argv[2], q=process.argv[3]||'one piece';
const code=fs.readFileSync(path.join(__dirname,'mods',name,'index.js'),'utf8');
async function raw(url,headers,method,body){
  try{const c=new AbortController();const t=setTimeout(()=>c.abort(),20000);
  const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t);
  return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false};}
}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
 try{
  const s=await sb.searchResults(q); console.log('search',Array.isArray(s)?s.length:typeof s, (JSON.stringify(s&&s[0])||'').slice(0,500));
  if(!s||!s.length){process.exit(0)}
  const d=await sb.extractDetails(s[0].href||s[0]); console.log('details',(JSON.stringify(d)||'').slice(0,200));
  const e=await sb.extractEpisodes(typeof d==='object'&&d?(d.href||d.id||s[0].href):s[0].href); console.log('episodes',Array.isArray(e)?e.length:typeof e, (JSON.stringify(e&&e[0])||'').slice(0,160));
  if(Array.isArray(e)&&e.length){const st=await sb.extractStreamUrl(e[0].href||e[0]); console.log('stream',(JSON.stringify(st)||'').slice(0,300));}
 }catch(err){console.log('FAIL',String(err.message).slice(0,200))}
 process.exit(0)})();
