const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const H={'User-Agent':UA,'Origin':'https://meowtv.ru','Referer':'https://meowtv.ru/'};
const fs=require('fs');
async function dec(data){for(let i=0;i<3;i++){try{const d=await fetch('https://enc-dec.app/api/dec-meowtv',{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({data}),signal:AbortSignal.timeout(25000)});if(d.status===200)return await d.json();}catch(e){}await new Promise(r=>setTimeout(r,1500));}return null;}
async function one(path,s){const tk=await (await fetch('https://api.meowtv.ru/streams/ticket',{method:'POST',headers:H,signal:AbortSignal.timeout(15000)})).json();const r=await fetch(`https://api.meowtv.ru/streams/${path}?s=${s}`,{headers:{...H,'X-Stream-Ticket':tk.ticket},signal:AbortSignal.timeout(20000)});if(r.status!==200)return {s,err:r.status};const j=await r.json();const d=await dec(j);return {s,url:d&&d.result&&d.result.url,lang:d&&d.result&&d.result.language,raw:d&&JSON.stringify(d.result).slice(0,300)};}
(async()=>{
  const out={movie:{},tv:{}};
  for(const s of ['english','acme','dcloud','tik']){out.movie[s]=await one('movie/27205',s);console.log('movie',s,JSON.stringify(out.movie[s]).slice(0,260));}
  for(const s of ['english','acme']){out.tv[s]=await one('tv/1396/1/1',s);console.log('tv',s,JSON.stringify(out.tv[s]).slice(0,260));}
  fs.writeFileSync('work/meow_out.json',JSON.stringify(out,null,1));
})().catch(e=>console.log('ERR',e.message));
