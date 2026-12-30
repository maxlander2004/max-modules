const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('work/goojara_debug.js','utf8');
async function raw(url,headers,method,body){
  const c=new AbortController();const t=setTimeout(()=>c.abort(),30000);
  try{const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal,redirect:'follow'});const txt=await r.text();clearTimeout(t);return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){clearTimeout(t);return {status:0,text:'',headers:{},finalUrl:url,ok:false,error:String(e)};}
}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:(...a)=>console.log(...a),warn:(...a)=>console.log('WARN',...a),error:(...a)=>console.log('ERR',...a)},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;
const ctx=vm.createContext(sb);
vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
  try{
    const q='the uprising';
    const s=await sb.searchResults(q);
    console.log('search',Array.isArray(s)?s.length:typeof s, JSON.stringify(s&&s[0]).slice(0,200));
    if(!s||!s.length){process.exit(0)}
    const d=await sb.extractDetails(s[0].href||s[0]);
    console.log('details',JSON.stringify(d).slice(0,200));
    const epInput = (d && (d.href||d.id)) || s[0].href;
    console.log('epInput',epInput);
    const e=await sb.extractEpisodes(epInput);
    console.log('episodes',Array.isArray(e)?e.length:typeof e, JSON.stringify(e&&e[0]).slice(0,200));
    if(Array.isArray(e)&&e.length){
      const st=await sb.extractStreamUrl(e[0].href||e[0]);
      console.log('stream',JSON.stringify(st).slice(0,300));
    }
  }catch(err){console.log('FAIL',String(err.message).slice(0,500))}
  process.exit(0);
})();
