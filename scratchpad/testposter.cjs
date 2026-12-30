const fs=require('fs'),vm=require('vm');
const name=process.argv[2], q=process.argv[3]||'continuum';
const code=fs.readFileSync('mods/'+name+'/index.js','utf8');
async function raw(url,headers,method,body){try{const c=new AbortController();const t=setTimeout(()=>c.abort(),20000);const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t);return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false};}}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
vm.runInContext(code,ctx,{timeout:8000});
(async function(){
  try{
    const s=await sb.searchResults(q);
    if(!Array.isArray(s)){console.log('NOTARRAY',typeof s);process.exit(0);}
    console.log('count',s.length);
    s.forEach(function(x){
      var p=(x.poster||x.image)?'yes':'no';
      console.log((x.title||x.name)+' | '+(x.year||'')+' | poster='+p);
    });
  }catch(e){console.log('FAIL',e.message.slice(0,200));}
  process.exit(0);
})();