const fs=require('fs'),vm=require('vm'),path=require('path');
const name=process.argv[2], q=process.argv[3];
const code=fs.readFileSync(path.join(__dirname,'..','mods',name,'index.js'),'utf8');
async function raw(url,headers,method,body){try{const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);
const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t);
return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false};}}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);vm.runInContext(code,ctx,{timeout:8000});
async function probe(url,hdr){const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);try{
 const r=await fetch(url,{headers:Object.assign({Range:'bytes=0-1023'},hdr||{}),signal:c.signal});
 const buf=Buffer.from(await r.arrayBuffer());
 return {status:r.status,ctype:r.headers.get('content-type'),len:buf.length,head:buf.toString('utf8',0,60).replace(/\n/g,'\\n')};
}catch(e){return {status:0,err:String(e.message||e)}}finally{clearTimeout(t)}}
(async()=>{const o={name,q};try{
const s=await sb.searchResults(q);o.search=s.length;o.first=String(s[0].title||s[0].name||'').slice(0,50);
const href=s[0].href||s[0].url||s[0].id||s[0];
const d=await sb.extractDetails(href);o.details=!!d && !!d.title;
const e=await sb.extractEpisodes(d.href||d.id||href);const eps=Array.isArray(e)?e:(e&&e.episodes)||[];o.episodes=eps.length;o.ep1=String(eps[0]&&(eps[0].title||eps[0].name||'')).slice(0,50);
const ehref=eps[0].href||eps[0].url||eps[0].id||eps[0];
const st=await sb.extractStreamUrl(ehref);
const list=Array.isArray(st)?st:((st.url)?[st]:(Array.isArray(st.streams)&&st.streams.length?st.streams:[st]));
if(st&&st.url){list[0]=Object.assign({},st);}
const good=[];
for(const x of list){if(!x||!x.url)continue;const p=await probe(x.url,x.headers||st.headers);good.push({label:x.label||x.quality||'',url:x.url.slice(0,90),...p,playlist:/mpegurl/i.test(p.ctype||'')?/^#EXTM3U/.test(p.head):undefined,video:/video\//i.test(p.ctype||'')?true:undefined});if(good.length>=2)break;}
o.streams=good;o.err=st&&st.error&&st.error.message;if(!good.length)o.raw=JSON.stringify(st).slice(0,400);
}catch(err){o.error=String(err.message||err).slice(0,200)}console.log(JSON.stringify(o));process.exit(0)})();
