const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const H={'User-Agent':UA,'Origin':'https://meowtv.ru','Referer':'https://meowtv.ru/'};
(async()=>{
  for(const path of ['movie/27205','tv/1396/1/1','movie/27205']){
    const t0=Date.now();
    const tk=await (await fetch('https://api.meowtv.ru/streams/ticket',{method:'POST',headers:H,signal:AbortSignal.timeout(10000)})).json();
    const r=await fetch(`https://api.meowtv.ru/streams/${path}?s=english`,{headers:{...H,'X-Stream-Ticket':tk.ticket},signal:AbortSignal.timeout(15000)});
    const data=await r.json();console.log(path,'stream',r.status,'ticket',!!tk.ticket,'data keys',Object.keys(data||{}));
    try{const d=await fetch('https://enc-dec.app/api/dec-meowtv',{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({data}),signal:AbortSignal.timeout(20000)});const t=await d.text();console.log('  enc-dec',d.status,(Date.now()-t0)+'ms',t.slice(0,160));}catch(e){console.log('  enc-dec ERR',e.name,e.message,(Date.now()-t0)+'ms');}
  }
})();
