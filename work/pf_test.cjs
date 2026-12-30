const UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SITE='https://popcornflix.com/';
const H={'User-Agent':UA,'Referer':SITE,'Origin':'https://popcornflix.com','Accept':'application/json, text/plain, */*'};
const qs=(o)=>new URLSearchParams(o).toString();
(async()=>{
  const hp=await fetch(SITE,{headers:{'User-Agent':UA}});const html=await hp.text();
  const m=html.match(/new\/(v\d+)\/assets/);console.log('home',hp.status,'build',m&&m[1]);
  const build=m?m[1]:'v444';const base=`https://popcornflix.com/home/new/${build}/api/`;
  const common={appId:'9',siteId:'1518','auth-token':'1217575',platform_id:'1217575',deviceId:require('crypto').randomUUID(),apiEnv:'production'};
  const tr=await fetch(base+'getSecurityToken.php?'+qs(common),{headers:H});const tj=await tr.json().catch(e=>null);console.log('token',tr.status,tj&&Object.keys(tj),tj&&tj.securityToken&&tj.securityToken.slice(0,20));
  if(!tj||!tj.securityToken)return;
  const tok=tj.securityToken;
  const get=async(file,params)=>{const u=base+file+'?'+qs({...common,...params});const r=await fetch(u,{headers:{...H,token:tok}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch(e){}return {status:r.status,j,t};};
  const s=await get('recipes.php',{searchType:'search',keys:'inception','start-index':0});console.log('search',s.status,s.j&&s.j.status,'results',s.j&&(Array.isArray(s.j.results)?s.j.results.length:Object.keys(s.j.results||{}).length));
  let items=s.j&&s.j.results?(Array.isArray(s.j.results)?s.j.results:Object.values(s.j.results)):[];
  for(const it of items.slice(0,5))console.log('  ',it.node_id,'|',it.title,'|',it.video_hls_url&&it.video_hls_url.slice(0,50),'|',it.video_url&&it.video_url.slice(0,50));
  let pick=items.find(i=>/inception/i.test(i.title||''))||items[0];
  if(pick){const d=await get('recipes.php',{searchType:'nodeid',nid:pick.node_id,gridstyle:'flat-movie','max-results':1,dltype:1,'start-index':0});const di=(Array.isArray(d.j.results)?d.j.results:Object.values(d.j.results||{}))[0]||{};
    console.log('detail keys',Object.keys(di).slice(0,40).join(','));
    console.log('detail',di.title,'|',di.year,'|',di.duration||di.runtime,'| hls',di.video_hls_url,'| url',(di.video_url||'').slice(0,80),'| format',di.video_format,'| drm',di.drm);
    const su=di.video_hls_url||di.video_url;
    if(su){const vr=await fetch(su,{headers:{...H,Referer:SITE}});const vt=await vr.text();console.log('stream',vr.status,vr.headers.get('content-type'),'len',vt.length,'head',vt.slice(0,200).replace(/\n/g,' | '));
      const res=[...vt.matchAll(/RESOLUTION=(\d+x\d+)/g)].map(x=>x[1]);const bw=[...vt.matchAll(/BANDWIDTH=(\d+)/g)].map(x=>x[1]);console.log('variants',res,bw.slice(0,8));}
  }
  const se=await get('recipes.php',{searchType:'search',keys:'dragnet','start-index':0});let si=se.j&&se.j.results?(Array.isArray(se.j.results)?se.j.results:Object.values(se.j.results)):[];
  for(const it of si.slice(0,6))console.log('  show?',it.node_id,'|',it.title,'|',it.series_name||'','|',(it.url||'').slice(0,60));
  const show=si.find(i=>/shows\.php|listoflist/.test(i.url||''));
  if(show){const sh=await get('shows.php',{searchType:'listoflist',keys:(show.url.match(/listoflist-(\d+)/)||[])[1]||show.node_id});console.log('show',sh.status,sh.j&&Object.keys(sh.j),JSON.stringify(sh.j&&(sh.j.channels||sh.j.results)).slice(0,400));}
})().catch(e=>console.log('ERR',e.message));
