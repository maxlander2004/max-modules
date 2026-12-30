const fs=require('fs'),vm=require('vm'),path=require('path');
const dir=path.join(__dirname,'scan2','DocumentaryArea-1.0.0-beta.2');
const code=fs.readFileSync(path.join(dir,'index.js'),'utf8');
async function raw(url,headers,method,body){try{const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t);return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false};}}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
(async()=>{vm.runInContext(code,ctx,{timeout:8000});
const s=await sb.searchResults('The Social Dilemma');console.log('s0',JSON.stringify(s[0]));
const href=s[0].href||s[0].id;const d=await sb.extractDetails(href);console.log('d',JSON.stringify(d).slice(0,300));
const e=await sb.extractEpisodes(href);console.log('e',JSON.stringify(e).slice(0,300));
const st=await sb.extractStreamUrl(e[0].href);console.log('st',JSON.stringify({url:st.url,streams:st.streams,servers:st.servers&&st.servers.length,label:st.label,quality:st.quality}).slice(0,500));
process.exit(0)})();
