const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const API='https://enc-dec.app/api';
const H={'User-Agent':UA,'Accept':'*/*','Origin':'https://cinejoy.pk','Referer':'https://cinejoy.pk/'};
const b64u=(b)=>Buffer.from(b).toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
(async()=>{
  const sv=await (await fetch('https://api.wing.st/servers',{headers:H})).json();
  console.log('servers',JSON.stringify(sv).slice(0,400));
  const name=(sv.servers&&sv.servers[0]&&(sv.servers[0].name||sv.servers[0].id))||'Light';
  const url=`https://api.wing.st/?title=${encodeURIComponent('Inception')}&type=movie&year=2010&imdb=tt1375666&tmdb=27205&server=${encodeURIComponent(name)}`;
  const e=await (await fetch(`${API}/enc-cinejoy?url=${encodeURIComponent(url)}`)).json();
  console.log('enc',e.status,JSON.stringify(e.result||e.error).slice(0,200));
  if(e.status!==200)return;
  const raw=Buffer.from(e.result.data.replace(/-/g,'+').replace(/_/g,'/'),'base64');
  const r=await fetch('https://api.wing.st/g',{method:'POST',headers:{...H,'Content-Type':'text/plain;charset=UTF-8'},body:raw,signal:AbortSignal.timeout(30000)});
  const enc=Buffer.from(await r.arrayBuffer());console.log('g',r.status,enc.length,enc.subarray(0,60).toString('utf8').replace(/\n/g,' '));
  const d=await (await fetch(`${API}/dec-cinejoy`,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({text:b64u(enc),state:e.result.state})})).json();
  console.log('dec',d.status,d.result?JSON.stringify(d.result).slice(0,900):JSON.stringify(d).slice(0,200));
})().catch(e=>console.log('ERR',e.message));
