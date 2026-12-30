const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const API='https://enc-dec.app/api';
const H={'User-Agent':UA,'Accept':'*/*','Origin':'https://cinejoy.pk','Referer':'https://cinejoy.pk/'};
const b64u=(b)=>Buffer.from(b).toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function jget(u,o){for(let i=0;i<3;i++){try{const r=await fetch(u,{...o,signal:AbortSignal.timeout(25000)});const t=await r.text();try{return JSON.parse(t)}catch(e){if(i===2)return {status:r.status,error:'nonjson:'+t.slice(0,80)}}}catch(e){if(i===2)return {status:0,error:e.message}}await new Promise(r=>setTimeout(r,2000));}}
async function getStream(q){
  const url=`https://api.wing.st/?${q}`;
  const e=await jget(`${API}/enc-cinejoy?url=${encodeURIComponent(url)}`);
  if(!e||e.status!==200)return {err:'enc '+JSON.stringify(e).slice(0,120)};
  const raw=Buffer.from(e.result.data.replace(/-/g,'+').replace(/_/g,'/'),'base64');
  const r=await fetch('https://api.wing.st/g',{method:'POST',headers:{...H,'Content-Type':'text/plain;charset=UTF-8'},body:raw,signal:AbortSignal.timeout(30000)});
  const enc=Buffer.from(await r.arrayBuffer());
  const d=await jget(`${API}/dec-cinejoy`,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({text:b64u(enc),state:e.result.state})});
  return d&&d.status===200?d.result:d;
}
(async()=>{
  const srv=process.argv[2]||'Light';
  const d=await getStream(`title=Inception&type=movie&year=2010&imdb=tt1375666&tmdb=27205&server=${srv}`);
  console.log('movie',srv,JSON.stringify(d).slice(0,500));
  const tv=await getStream(`title=Breaking%20Bad&type=series&year=2008&imdb=tt0903747&tmdb=1396&server=${srv}&season=1&episode=1`);
  console.log('tv',srv,JSON.stringify(tv).slice(0,500));
})();
