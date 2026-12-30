const fs=require('fs'),vm=require('vm'),path=require('path');
const dir=process.argv[2];
const code=fs.readFileSync(path.join(__dirname,'probe',dir,'index.js'),'utf8');
async function raw(url,headers,method,body){try{const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t);return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false};}}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
(async()=>{try{
 vm.runInContext(code,ctx,{timeout:8000});
 const t0=Date.now();
 let h=await Promise.race([sb.liveHome(),new Promise((_,r)=>setTimeout(()=>r(new Error('timeout')),40000))]);
 const items=(h&&h.items)||h||[];
 console.log('liveHome count',items.length,'ms',Date.now()-t0,'sample',JSON.stringify(items.slice(0,2)).slice(0,300));
 if(items.length){
   const it=items[0];
   const id=it.id||it.href;
   const d=await sb.extractDetails(id);
   const e=await sb.extractEpisodes((d&&(d.href||d.id))||id);
   console.log('details',!!d,'episodes',Array.isArray(e)?e.length:0);
   const ep=(Array.isArray(e)&&e[0])||{href:id};
   const t1=Date.now();
   const st=await sb.extractStreamUrl(ep.href||ep.id||id);
   const srcs=Array.isArray(st)?st:(st.sources||st.streams||(st.url?[st]:[]));
   console.log('stream',srcs.length,'ms',Date.now()-t1,JSON.stringify(srcs[0]||st).slice(0,300));
 }
}catch(e){console.log('ERR',String(e&&e.message||e).slice(0,200));}process.exit(0);})();
