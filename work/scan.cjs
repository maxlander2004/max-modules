const fs=require('fs'),vm=require('vm'),path=require('path'),cp=require('child_process');
const zip=process.argv[2], q=process.argv[3]||'one piece', q2=process.argv[4]||'';
const name=path.basename(zip,'.zip');
const dir=path.join(__dirname,'scan',name);
if(!fs.existsSync(dir)){fs.mkdirSync(dir,{recursive:true});cp.execFileSync('unzip',['-o','-q',path.join(__dirname,'..','synthetiq','modules',zip),'-d',dir]);}
const code=fs.readFileSync(path.join(dir,'index.js'),'utf8');
async function raw(url,headers,method,body){try{const c=new AbortController();const t=setTimeout(()=>c.abort(),25000);
const r=await fetch(url,{method:method||'GET',headers:headers||{},body:body||undefined,signal:c.signal});const txt=await r.text();clearTimeout(t);
return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),text:txt,finalUrl:r.url};}catch(e){return {status:0,text:'',headers:{},finalUrl:url,ok:false};}}
const wrap=r=>({status:r.status,ok:r.ok,headers:r.headers,finalUrl:r.finalUrl,bodyDropped:false,bodyBytes:r.text.length,body:r.text,text:async()=>r.text,json:async()=>JSON.parse(r.text)});
const sb={console:{log:()=>{},warn:()=>{},error:()=>{}},fetch:async(u,o={})=>wrap(await raw(u,o.headers,o.method,o.body)),fetchv2:async(u,h,m,b)=>wrap(await raw(u,h,m,b)),URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);
const out={zip,steps:{}};
function timeout(p,ms,l){return Promise.race([Promise.resolve(p),new Promise((_,r)=>setTimeout(()=>r(new Error('timeout '+l)),ms))]);}
(async()=>{try{
 vm.runInContext(code,ctx,{timeout:8000});
 let s=await timeout(sb.searchResults(q),30000,'search');
 out.steps.search=Array.isArray(s)?s.length:typeof s;
 if(!s||!s.length){console.log(JSON.stringify(out));return;}
 const href=s[0].href||s[0].url||s[0].id||s[0];
 out.first=String(s[0].title||s[0].name||href).slice(0,60);
 let d=await timeout(sb.extractDetails(href),30000,'details');
 out.steps.details=!!d;
 const dhref=(d&&(d.href||d.id||d.url))||href;
 let e=await timeout(sb.extractEpisodes(dhref),30000,'episodes');
 out.steps.episodes=Array.isArray(e)?e.length:(e&&e.episodes?e.episodes.length:typeof e);
 let eps=Array.isArray(e)?e:(e&&e.episodes)||[];
 if(eps.length){
   const ehref=eps[0].href||eps[0].url||eps[0].id||eps[0];
   let st=await timeout(sb.extractStreamUrl(ehref),45000,'stream');
   let url=st&&(Array.isArray(st)?st[0]?.url:st.url||(st.streams&&st.streams[0]&&st.streams[0].url))||null;
   out.steps.stream=url?String(url).slice(0,110):JSON.stringify(st||null).slice(0,140);
   if(url){const hdr=(st.headers)||(Array.isArray(st)?st[0]?.headers:null)||{};const r=await raw(url,hdr);out.steps.media=r.status+' '+(r.headers['content-type']||'').split(';')[0]+' len='+r.text.length+' head='+JSON.stringify(r.text.slice(0,30));}
 }
}catch(err){out.error=String(err&&err.message||err).slice(0,160);}
console.log(JSON.stringify(out));process.exit(0)})();
