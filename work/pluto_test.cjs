const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const crypto=require('crypto');
const Q='appName=web&appVersion=na&clientID='+crypto.randomUUID()+'&clientModelNumber=na&serverSideAds=false&deviceMake=unknown&deviceModel=web&deviceType=web&deviceVersion=unknown&sid='+crypto.randomUUID();
async function j(u){const r=await fetch(u,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(30000)});return {status:r.status,j:await r.json().catch(e=>null)}}
(async()=>{
  for(const slug of ['arrival-2015-1-1','attack-of-the-killer-tomatoes-1977-1-1-ptv1']){
    const d=await j(`https://service-vod.clusters.pluto.tv/v3/vod/slugs/${slug}?${Q}`);
    console.log('===',slug,d.status,d.j?Object.keys(d.j):'null');
    if(!d.j)continue;
    console.log('name',d.j.name,'seasons',d.j.seasons?d.j.seasons.length:0,'stitched keys',d.j.stitched?Object.keys(d.j.stitched):null);
    if(d.j.stitched){console.log('urls',JSON.stringify(d.j.stitched.urls).slice(0,700));}
    if(d.j.seasons){const ep=d.j.seasons[0].episodes[0];console.log('ep0',ep.name,'stitched',JSON.stringify(ep.stitched).slice(0,400));}
  }
  const se=await j(`https://service-vod.clusters.pluto.tv/v3/vod/slugs/i-love-money?${Q}`);
  console.log('series',se.status,se.j?Object.keys(se.j):'null',se.j&&se.j.seasons&&se.j.seasons.length,se.j&&se.j.seasons&&JSON.stringify(se.j.seasons[0].episodes[0].stitched).slice(0,400));
})().catch(e=>console.log('ERR',e.message));
