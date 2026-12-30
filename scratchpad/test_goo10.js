const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('/workspace/chats/b175e3474d031e36aca7239e/scratchpad/goo_dbg.js','utf8');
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
  const pg=await sb.fetchPage('https://ww1.goojara.to/mEQmxD');
  const link='https://ww1.goojara.to/go.php?url=RzYxaDVCS3crRUpDR003UndsQzlreG54NHNWYkkrVHJ3UlVQMVBjNFlEcjdQbjZnS0NYZ2lKeWVna25VelcxQw';
  const headers={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0','Accept':'*/*','Referer':'https://ww1.goojara.to/','Cookie':pg.cookie};
  for(const method of ['GET','POST']){
    let r; try { r=await raw(link,headers,method,null);} catch(e){ console.log('caught',e); return; }
    const t=r.text;
    console.log(method,'status',r.status,'finalUrl',r.finalUrl,'bodylen',t.length,'err',r.error,'snippet',t.slice(0,300));
  }
 }catch(err){console.log('FAIL',String(err&&err.stack||err).slice(0,500))}
 process.exit(0)})();
