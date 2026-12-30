const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('mods/tubi/index.js','utf8');
const sb={console,URL,URLSearchParams,TextEncoder,TextDecoder,setTimeout,clearTimeout,crypto:globalThis.crypto,
  fetch:async(u,o={})=>{const r=await fetch(u,o);const t=await r.text();console.log('>>',o.method||'GET',u.slice(0,120),'->',r.status,t.slice(0,150).replace(/\n/g,' '));return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),body:t,text:async()=>t,json:async()=>JSON.parse(t)};},
  fetchv2:async(u,h,m,b)=>{const r=await fetch(u,{method:m||'GET',headers:h||{},body:b||undefined});const t=await r.text();console.log('>>',m||'GET',u.slice(0,120),'->',r.status,t.slice(0,150).replace(/\n/g,' '));return {status:r.status,ok:r.ok,headers:Object.fromEntries(r.headers),body:t,text:async()=>t,json:async()=>JSON.parse(t)};}};
sb.globalThis=sb;const ctx=vm.createContext(sb);vm.runInContext(code,ctx);
(async()=>{try{const r=await sb.searchResults('The 39 Steps');console.log('results',r.length,r.slice(0,2));}catch(e){console.log('ERR',e.message);}})();
