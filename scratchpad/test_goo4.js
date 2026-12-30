const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('/workspace/chats/b175e3474d031e36aca7239e/scratchpad/goo_dbg.js','utf8');
async function raw(url,headers,method,body){
  try{const c=new AbortController();const t=setTimeout(()=>c.abort(),30000);
  const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal,redirect:'follow'});
  const txt=await r.text();clearTimeout(t);
  return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false,error:String(e)};}
}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
 try{
  const s=await sb.searchResults('The Uprising');
  for(const item of s){
    const pg=await sb.fetchPage(item.href||item.id);
    const html=pg.html;
    const re=/<a class='bcg' href='([^']+)'[^>]*>([^<]*)/g;
    let m; const links=[];
    while((m=re.exec(html))){ links.push(m[2].trim()||'link'); }
    // fallback double quotes
    const re2=/<a class="bcg" href="([^"]+)">([^<]*)/g;
    while((m=re2.exec(html))){ links.push(m[2].trim()||'link'); }
    console.log(item.title,'=>',links.join(', ')||'NONE');
    await new Promise(r=>setTimeout(r,1500));
  }
 }catch(err){console.log('FAIL',String(err&&err.stack||err).slice(0,500))}
 process.exit(0)})();
