const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('mods/goojara/index.js','utf8');
async function raw(url,headers,method,body,opts={}){const ac=new AbortController();const t=setTimeout(()=>ac.abort(),opts.timeout||25000);try{const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:ac.signal,redirect:opts.redirect||'follow'});const txt=await r.text();return{status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return{status:0,text:'',headers:{},finalUrl:url,ok:false,err:String(e&&e.message||e)};}finally{clearTimeout(t);}}
const wrap=(r)=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={
 console:{log:(...a)=>console.log('[MOD]',...a),warn:(...a)=>console.log('[MOD-W]',...a),error:(...a)=>console.log('[MOD-E]',...a)},
 fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body,{redirect:o.redirect})),
 fetchv2:async(u,h,m,b,o={})=>wrap(await raw(u,h,m,b,{redirect:o.followRedirects===false?'manual':'follow'})),
 URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers,
};
sb.globalThis=sb;sb.self=sb;sb.__GJ_DBG=[];const ctx=vm.createContext(sb);ctx.globalThis.__GJ_DBG=sb.__GJ_DBG;vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
  const q='avatar';
  const s=await ctx.searchResults(q);
  console.log('searchCount',s.length);
  const href=s[0].href||s[0].url||s[0].id;
  console.log('href',href);
  const d=await ctx.extractDetails(href);
  console.log('details',!!d,'d.href',d.href,'d.id',d.id,'d.url',d.url);
  const dhref=(d&&(d.href||d.id||d.url))||href;
  const e=await ctx.extractEpisodes(dhref);
  const eps=Array.isArray(e)?e:(e&&e.episodes)||[];
  console.log('eps',eps.length, eps[0]&&eps[0].href);
  const ehref=eps[0]?(typeof eps[0]==='string'?eps[0]:(eps[0].href||eps[0].url||eps[0].id)):dhref;
  console.log('ehref',ehref);
  const st=await ctx.extractStreamUrl(ehref);
  console.log('DBG',JSON.stringify(ctx.globalThis.__GJ_DBG));
  console.log('streamErr',st&&st.error&&(st.error.message||st.error));
  console.log('sourceCount',st&&Array.isArray(st.streams)?st.streams.length:(Array.isArray(st)?st.length:0));
})();