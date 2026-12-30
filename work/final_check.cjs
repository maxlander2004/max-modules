const fs=require('fs'),vm=require('vm'),path=require('path');
const name=process.argv[2];
const dir=path.join(__dirname,'..','mods2',name);
const code=fs.readFileSync(path.join(dir,'index.js'),'utf8');
async function raw(url,headers,method,body){try{const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t);return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false};}}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
(async()=>{const o={name};try{vm.runInContext(code,ctx,{timeout:8000});
const s=await sb.searchResults('one piece');o.search=s.length;o.home=((await sb.discoveryHome())||[]).length;
const res=[];for(const x of s.slice(0,2)){try{const d=await sb.extractDetails(x.href||x.id);const e=await sb.extractEpisodes(d.href||d.id||x.href);res.push(!!d&&Array.isArray(e)&&e.length>0)}catch(e){res.push(false)}}o.detailsEpisodes=res;
}catch(e){o.err=String(e.message||e).slice(0,100)}console.log(JSON.stringify(o));process.exit(0)})();
