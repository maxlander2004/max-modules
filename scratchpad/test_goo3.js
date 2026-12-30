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
  const pg=await sb.fetchPage('https://ww1.goojara.to/mobQEq');
  console.log('cookie',pg.cookie);
  console.log('html len',pg.html.length);
  const html=pg.html;
  // print bcg links
  const re=/<a class="bcg" href="([^"]+)">([^<]*(?:<span>[^<]*<\/span>)?)/g;
  let m; while((m=re.exec(html))) { console.log('BCG',m[1], '|', m[2].replace(/<[^>]+>/g,' ').trim()); }
  // print any go.php
  console.log('go.php count', (html.match(/go\.php/g)||[]).length);
  console.log('iframe count', (html.match(/iframe/g)||[]).length);
  console.log('snippet around bcg:', html.slice(html.indexOf('bcg')-200, html.indexOf('bcg')+300));
 }catch(err){console.log('FAIL',String(err&&err.stack||err).slice(0,500))}
 process.exit(0)})();
