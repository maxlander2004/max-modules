const fs=require('fs'),vm=require('vm'),path=require('path');
const base='/workspace/chats/b175e3474d031e36aca7239e';
const mod=process.argv[2];
const title=process.argv[3];
const code=fs.readFileSync(path.join(base,'mods',mod,'index.js'),'utf8');
async function raw(url,headers,method,body){try{const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t);return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false,error:String(e.message)};}}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
  let out={mod,title,search:0,details:'',episodes:0,stream:0,playable:false,err:''};
  try {
    const s=await sb.searchResults(title);
    out.search=Array.isArray(s)?s.length:0;
    if(!Array.isArray(s)||!s.length){ console.log(JSON.stringify(out)); process.exit(0);}
    const d=await sb.extractDetails(s[0].href||s[0]);
    out.details=(d&&d.title)||'';
    let ep=null;
    if(typeof sb.extractEpisodes==='function'){
      const e=await sb.extractEpisodes((d&& (d.href||d.id)) || s[0].href||s[0]);
      out.episodes=Array.isArray(e)?e.length:0;
      if(Array.isArray(e)&&e.length) ep=e[0];
    }
    const target = ep ? (ep.href||ep) : (d&&(d.href||d.id)) || s[0].href||s[0];
    const st=await sb.extractStreamUrl(target);
    const streams=st&&st.streams?st.streams:(st&&st.url?[st]:[]);
    out.stream=streams.length;
    out.playable=streams.some(x=> (typeof x==='string') || (x&&x.url));
  } catch(e){ out.err=String(e.message).slice(0,120); }
  console.log(JSON.stringify(out));
  process.exit(0);
})();
