const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const H={'User-Agent':UA,'Origin':'https://meowtv.ru','Referer':'https://meowtv.ru/'};
(async()=>{
  for(const s of ['english','acme','dcloud','tik']){
    const tk=await fetch('https://api.meowtv.ru/streams/ticket',{method:'POST',headers:H});const tj=await tk.json().catch(e=>({}));
    if(!tj.ticket){console.log(s,'no ticket',JSON.stringify(tj));continue;}
    const url=`https://api.meowtv.ru/streams/movie/27205?s=${s}`;
    const r=await fetch(url,{headers:{...H,'X-Stream-Ticket':tj.ticket}});const t=await r.text();
    console.log(s,'streams',r.status,'len',t.length,t.slice(0,80));
    if(r.status!==200)continue;
    for(let i=0;i<2;i++){
      const d=await fetch('https://enc-dec.app/api/dec-meowtv',{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({data:JSON.parse(t)})});
      const dj=await d.json().catch(e=>({}));
      console.log(s,'dec',d.status,dj.result?JSON.stringify(dj.result).slice(0,1000):JSON.stringify(dj).slice(0,250));
      if(d.status===200)break;
    }
  }
})().catch(e=>console.log('ERR',e.message));
