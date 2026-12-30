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
  const html=pg.html;
  console.log('len',html.length);
  const re=/<a class=[\"']bcg[\"']\s+href=[\"']([^\"']+)[\"'][^>]*>([^<]*(?:<span>[^<]*<\/span>)?)/g;
  let m; const links=[];
  while((m=re.exec(html))){ links.push(m[1]+' | '+m[2]); }
  console.log('found',links.length);
  console.log(links.slice(0,5));
  // fallback: find bcg
  console.log('bcg occurrences', (html.match(/bcg/g)||[]).length);
  const idx=html.indexOf('bcg');
  console.log(html.slice(Math.max(0,idx-120), idx+200));
 }catch(err){console.log('FAIL',String(err&&err.stack||err).slice(0,500))}
 process.exit(0)})();
