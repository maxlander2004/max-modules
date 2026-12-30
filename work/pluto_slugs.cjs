const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const crypto=require('crypto');
const Q='appName=web&appVersion=na&clientID='+crypto.randomUUID()+'&clientModelNumber=na&serverSideAds=false&deviceMake=unknown&deviceModel=web&deviceType=web&deviceVersion=unknown&sid='+crypto.randomUUID();
(async()=>{
  for(const slug of ['the-terminator-1984-1-1','blade-runner-1982-1-1','attack-of-the-killer-tomatoes-1977-1-1-ptv1','the-39-steps-1935-1-1','license-to-kill-1989-1-1','dances-with-wolves-1990-1-1']){
    try{const r=await fetch(`https://service-vod.clusters.pluto.tv/v3/vod/slugs/${slug}?${Q}`,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(20000)});
    const t=await r.text();let j=null;try{j=JSON.parse(t)}catch(e){}
    if(!j){console.log(slug,r.status,t.slice(0,60));continue;}
    const u=j.stitched&&j.stitched.urls&&j.stitched.urls[0]&&j.stitched.urls[0].url;
    console.log(slug,r.status,j.name,'|',u&&u.slice(0,130));
    }catch(e){console.log(slug,'ERR',e.message)}
  }
})();
