const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const API='https://enc-dec.app/api';
const H={'User-Agent':UA,'Accept':'*/*','Origin':'https://cinejoy.pk','Referer':'https://cinejoy.pk/'};
const b64u=(b)=>Buffer.from(b).toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function jget(u,o){for(let i=0;i<4;i++){try{const r=await fetch(u,{...o,signal:AbortSignal.timeout(25000)});const t=await r.text();try{return JSON.parse(t)}catch(e){if(i===3)return {status:r.status,error:'nonjson:'+t.slice(0,80)}}}catch(e){if(i===3)return {status:0,error:e.message}}await new Promise(r=>setTimeout(r,2500));}}
(async()=>{
  const q=`title=Inception&type=movie&year=2010&imdb=tt1375666&tmdb=27205&server=Light`;
  const url=`https://api.wing.st/?${q}`;
  const e=await jget(`${API}/enc-cinejoy?url=${encodeURIComponent(url)}`);console.log('enc',e.status);
  const raw=Buffer.from(e.result.data.replace(/-/g,'+').replace(/_/g,'/'),'base64');
  const r=await fetch('https://api.wing.st/g',{method:'POST',headers:{...H,'Content-Type':'text/plain;charset=UTF-8'},body:raw,signal:AbortSignal.timeout(30000)});
  const enc=Buffer.from(await r.arrayBuffer());
  const d=await jget(`${API}/dec-cinejoy`,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({text:b64u(enc),state:e.result.state})});
  console.log('dec',d.status,JSON.stringify(d.result).slice(0,400));
  const pl=d.result&&d.result.data&&d.result.data.stream&&d.result.data.stream[0]&&d.result.data.stream[0].playlist;
  if(!pl)return;
  for(const [name,h] of [['plain',{'User-Agent':UA}],['referer',{'User-Agent':UA,'Referer':'https://cinejoy.pk/','Origin':'https://cinejoy.pk'}]]){
    const pr=await fetch(pl,{headers:h,signal:AbortSignal.timeout(20000)});const t=await pr.text();
    console.log(name,'master',pr.status,'len',t.length,JSON.stringify(t.slice(0,500)));
  }
})();
