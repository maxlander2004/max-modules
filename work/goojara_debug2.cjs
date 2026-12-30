const fs=require('fs'),vm=require('vm');
const code=fs.readFileSync('mods/goojara/index.js','utf8');
const sb={console:{log:(...a)=>console.log(...a),warn:()=>{},error:(...a)=>console.log('ERR',...a)},fetch:globalThis.fetch,URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,AbortSignal,crypto:globalThis.crypto,Response,Request,Headers};
sb.globalThis=sb;sb.self=sb;const ctx=vm.createContext(sb);vm.runInContext(code,ctx,{timeout:8000});
(async()=>{
  // replicate fetchPage + drl parsing
  const r=await sb.fetch('https://ww1.goojara.to/mAKLVo',{headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0','Accept':'*/*','Referer':'https://ww1.goojara.to/'}});
  const html=await r.text();
  const sc=r.headers.get('set-cookie');
  console.log('set-cookie',sc);
  const aGooz=sc.match(/aGooz=([^;]+)/)[1];
  const ck=html.match(/_3chk\('([^']+)','([^']+)'\)/);
  const cookie='aGooz='+aGooz+'; '+ck[1]+'='+ck[2];
  console.log('cookie',cookie);
  // drl links
  const re=/<a class="bcg" href="([^"]+)">([^<]*(?:<span>[^<]*<\/span>)?)/g;
  let m; const links=[];
  while((m=re.exec(html))){ links.push({href:m[1],label:m[2].replace(/<[^>]+>/g,' ').trim()}); }
  console.log('num drl links',links.length);
  console.log(JSON.stringify(links.slice(0,3)));
  // try first
  const l=links[0];
  const full='https://ww1.goojara.to'+(l.href.startsWith('/')?l.href:'/'+l.href);
  console.log('fetching',full);
  const r2=await sb.fetch(full,{headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0','Accept':'*/*','Referer':'https://ww1.goojara.to/','Cookie':cookie},redirect:'manual'});
  console.log('go.php status',r2.status,'finalUrl',r2.url);
  console.log('location hdr', r2.headers.get('location'));
  const loc=r2.headers.get('location');
  console.log('loc',loc);
})();
