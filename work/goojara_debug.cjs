const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('mods/goojara/index.js','utf8');
const sb={console:{log:(...a)=>console.log(...a),warn:()=>{},error:(...a)=>console.log('ERR',...a)},fetch:globalThis.fetch,URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
  const sr=await ctx.searchResults('avatar');
  const pick=sr[0];
  console.log('pick',pick.id);
  const su=await ctx.extractStreamUrl(pick.id);
  console.log('stream',JSON.stringify(su).slice(0,800));
})();
