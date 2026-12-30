const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const H={'User-Agent':UA,'Referer':'https://nexa.mov/'};
(async()=>{
  const st=await (await fetch('https://providers.nexa.mov/v1/status',{headers:H})).json();
  console.log('sources',st.sources.map(s=>s.codename+(s.working?'':'(down)')).join(','));
  for(const srv of st.sources.filter(s=>s.working).slice(0,3)){
    const url=`https://providers.nexa.mov/?platform=tmdb&id=27205&server=${srv.codename}`;
    const er=await (await fetch('https://enc-dec.app/api/enc-nexa?url='+encodeURIComponent(url))).json();
    if(er.status!==200){console.log(srv.codename,'enc err',JSON.stringify(er).slice(0,150));continue;}
    const buf=Buffer.from(er.result,'base64');
    const pr=await fetch('https://providers.nexa.mov/v1/playlist',{method:'POST',headers:{...H,'Content-Type':'application/octet-stream'},body:buf});
    const hex=Buffer.from(await pr.arrayBuffer()).toString('hex');
    console.log(srv.codename,'playlist',pr.status,'hexlen',hex.length);
    if(pr.status!==200)continue;
    const dr=await (await fetch('https://enc-dec.app/api/dec-nexa',{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({text:hex,server:srv.codename})})).json();
    console.log(srv.codename,'dec',dr.status,dr.result?JSON.stringify(dr.result).slice(0,900):JSON.stringify(dr).slice(0,200));
  }
})().catch(e=>console.log('ERR',e.message));
