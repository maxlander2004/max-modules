const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const H={'User-Agent':UA,'Origin':'https://meowtv.ru','Referer':'https://meowtv.ru/'};
(async()=>{
  for(const path of ['movie/27205','tv/1396/1/1']){
    const tk=await (await fetch('https://api.meowtv.ru/streams/ticket',{method:'POST',headers:H})).json();
    const r=await fetch(`https://api.meowtv.ru/streams/${path}?s=english`,{headers:{...H,'X-Stream-Ticket':tk.ticket}});
    const txt=await r.text();
    console.log(path,r.status,'ctype',r.headers.get('content-type'),'len',txt.length,'head',txt.slice(0,80));
    let j=null;try{j=JSON.parse(txt)}catch(e){}
    console.log('  parsed type',typeof j,j&&typeof j==='object'?Object.keys(j):'');
  }
})().catch(e=>console.log('ERR',e.message));
