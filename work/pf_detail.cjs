const UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SITE='https://popcornflix.com/';
const H={'User-Agent':UA,'Referer':SITE,'Origin':'https://popcornflix.com','Accept':'application/json, text/plain, */*'};
const qs=(o)=>new URLSearchParams(o).toString();
(async()=>{
  const base='https://popcornflix.com/home/new/v444/api/';
  const common={appId:'9',siteId:'1518','auth-token':'1217575',platform_id:'1217575',deviceId:require('crypto').randomUUID(),apiEnv:'production'};
  const tok=(await (await fetch(base+'getSecurityToken.php?'+qs(common),{headers:H})).json()).securityToken;
  const get=async(file,params)=>{const r=await fetch(base+file+'?'+qs({...common,...params}),{headers:{...H,token:tok}});return await r.json().catch(e=>null);};
  for(const nid of ['10721821','10617242','10596030']){
    const d=await get('recipes.php',{searchType:'nodeid',nid,gridstyle:'flat-movie','max-results':1,dltype:1,'start-index':0});
    const di=(Array.isArray(d.results)?d.results:Object.values(d.results||{}))[0]||{};
    console.log('===',di.node_id,di.title,'| year',di.year,'| type',di.type,'| runtime',di.runtime,'| hls',di.video_hls_url);
    const interesting=Object.keys(di).filter(k=>/res|qual|hd|width|height|video|hls|format|bitrate/i.test(k));for(const k of interesting)console.log('  ',k,'=',JSON.stringify(di[k]).slice(0,160));
    const m=await (await fetch(di.video_hls_url,{headers:H})).text();console.log('  master:',m.replace(/\n/g,' | ').slice(0,300));
  }
})().catch(e=>console.log('ERR',e.message));
