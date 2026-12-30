const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('mods/goojara/index.js','utf8');
async function raw(url,headers,method,body,opts={}){const ac=new AbortController();const t=setTimeout(()=>ac.abort(),opts.timeout||25000);try{const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:ac.signal,redirect:opts.redirect||'follow'});const txt=await r.text();return{status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return{status:0,text:'',headers:{},finalUrl:url,ok:false,err:String(e&&e.message||e)};}finally{clearTimeout(t);}}
const wrap=(r)=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:(...a)=>console.log('[MOD]',...a),warn:(...a)=>console.log('[MOD-W]',...a),error:(...a)=>console.log('[MOD-E]',...a)},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body,{redirect:o.redirect})),fetchv2:async(u,h,m,b,o={})=>wrap(await raw(u,h,m,b,{redirect:o.followRedirects===false?'manual':'follow'})),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;sb.__GJ_DBG=[];const ctx=vm.createContext(sb);ctx.globalThis.__GJ_DBG=sb.__GJ_DBG;vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
  const e=await ctx.extractEpisodes('https://ww1.goojara.to/tYB4QR');
  console.log('eps count', Array.isArray(e)?e.length:e);
  console.log('first', Array.isArray(e)&&e[0]?JSON.stringify(e[0]).slice(0,200):'none');
  console.log('DBG',JSON.stringify(ctx.globalThis.__GJ_DBG));
})();
