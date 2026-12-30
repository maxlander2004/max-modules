const fs=require('fs'),vm=require('vm'),path=require('path');
const base=process.argv[2]; const name=process.argv[3]; const q=process.argv[4]||'Inception';
const code=fs.readFileSync(path.join(base,'mods',name,'index.js'),'utf8');
async function raw(url,headers,method,body){ try{const c=new AbortController();const t=setTimeout(()=>c.abort(),25000); const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t); return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false,error:String(e.message)}}; }
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
 try{
  const s=await sb.searchResults(q);
  const pick=s.find(x=>/inception/i.test(x.title))||s[0];
  const d=await sb.extractDetails(pick.href||pick);
  const e=await sb.extractEpisodes(typeof d==='object'&&d?(d.href||d.id||pick.href):pick.href);
  const st=await sb.extractStreamUrl(e[0].href||e[0]);
  console.log('TOP KEYS:', Object.keys(st));
  console.log('streams count:', (st.streams||[]).length);
  if(st.streams&&st.streams[0]) console.log('ENTRY:', JSON.stringify(st.streams[0]).slice(0,400));
 }catch(err){console.log('FAIL',String(err.message).slice(0,300))}
 process.exit(0)
})();
