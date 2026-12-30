const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const H={'User-Agent':UA,'Referer':'https://nexa.mov/'};
(async()=>{
  for(const srv of ['nova','flux','tokyo','hokkaido','fuji','kyoto','andromeda']){
    const url=`https://providers.nexa.mov/?platform=tmdb&id=1396&server=${srv}&season=1&episode=1`;
    const er=await (await fetch('https://enc-dec.app/api/enc-nexa?url='+encodeURIComponent(url),{signal:AbortSignal.timeout(20000)})).json();
    if(er.status!==200){console.log(srv,'enc',JSON.stringify(er.error).slice(0,60));continue;}
    const buf=Buffer.from(er.result,'base64');
    const pr=await fetch('https://providers.nexa.mov/v1/playlist',{method:'POST',headers:{...H,'Content-Type':'application/octet-stream'},body:buf,signal:AbortSignal.timeout(20000)});
    const t=await pr.text();console.log(srv,'playlist',pr.status,t.slice(0,100));
    if(pr.status!==200)continue;
    const hex=Buffer.from(t,'latin1').toString('hex');
    const dr=await (await fetch('https://enc-dec.app/api/dec-nexa',{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({text:hex,server:srv}),signal:AbortSignal.timeout(20000)})).json();
    console.log(srv,'dec',dr.status,JSON.stringify(dr.result).slice(0,400));
  }
})().catch(e=>console.log('ERR',e.message));
