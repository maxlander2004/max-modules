const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const crypto=require('crypto');
const Q='appName=web&appVersion=na&clientID='+crypto.randomUUID()+'&clientModelNumber=na&serverSideAds=false&deviceMake=unknown&deviceModel=web&deviceType=web&deviceVersion=unknown&sid='+crypto.randomUUID();
(async()=>{
  for(const slug of ['tyler-perrys-madeas-big-happy-family-2011-1-1','crazy-ex-girlfriend-ptv4','the-joy-of-painting-with-bob-ross','dances-with-wolves-1990-1-1','the-339-steps']){
    const r=await fetch(`https://service-vod.clusters.pluto.tv/v3/vod/slugs/${slug}?${Q}`,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(20000)});
    const t=await r.text();let j=null;try{j=JSON.parse(t)}catch(e){}
    console.log(slug,r.status,j?j.name+' type='+j.type+' seasons='+(j.seasons?j.seasons.length:0)+' url='+((j.stitched&&j.stitched.urls&&j.stitched.urls[0]||{}).url||'').slice(0,90):t.slice(0,60));
  }
  const se=await (await fetch(`https://service-vod.clusters.pluto.tv/v3/vod/slugs/crazy-ex-girlfriend-ptv4?${Q}`,{headers:{'User-Agent':UA}})).json();
  if(se.seasons){console.log('seasons',se.seasons.length,JSON.stringify(se.seasons[0]).slice(0,300));const s0=se.seasons[0];if(s0&&s0.episodes){const e=s0.episodes[0];console.log('ep keys',Object.keys(e));console.log('ep stitched',JSON.stringify(e.stitched).slice(0,300));}}
})().catch(e=>console.log('ERR',e.message));
