const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('mods/tubi/index.js','utf8');
const mk=(u,o={})=>fetch(u,o).then(async r=>{const t=await r.text();console.log('>>',o.method||'GET',u.slice(0,130),'->',r.status,t.length,'chars',t.slice(0,80).replace(/\n/g,' '));return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),body:t,text:async()=>t,json:async()=>JSON.parse(t)};});
const sb={console,URL,URLSearchParams,TextEncoder,TextDecoder,setTimeout,clearTimeout,crypto:globalThis.crypto,fetch:mk,fetchv2:(u,h,m,b)=>mk(u,{method:m||'GET',headers:h||{},body:b||undefined})};
sb.globalThis=sb;vm.runInContext(code,vm.createContext(sb));
(async()=>{try{const r=await sb.searchResults('The 39 Steps');const h=r[0].href;console.log('pick',h);const st=await sb.extractStreamUrl(h);console.log('labels',st.streams.map(x=>x.label));}catch(e){console.log('ERR',e.message);}})();
