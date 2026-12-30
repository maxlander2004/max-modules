const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('mods/goojara/index.js','utf8');
const sb={console:{log:(...a)=>console.log(...a),warn:(...a)=>console.log('WARN',...a),error:(...a)=>console.log('ERR',...a)},fetch:globalThis.fetch,URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
  const sr=await ctx.searchResults('avatar');
  const su=await ctx.extractStreamUrl(sr[0].id);
  console.log('DBG',JSON.stringify(ctx.globalThis.__GJ_DBG));
  console.log('FINAL',JSON.stringify(su).slice(0,500));
})();
