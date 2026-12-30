const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 OPR/129.0.0.0 (Edition std-2)';
const API='https://enc-dec.app/api';
const H={'User-Agent':UA,'Referer':'https://hexa.su/','Accept':'text/plain','X-Fingerprint-Lite':'e9136c41504646444'};
(async()=>{
  const ch=await fetch('https://cap.hexa.su/15d2cf0395/challenge',{method:'POST',headers:{'accept-language':'en-US,en;q=0.9','origin':'https://hexa.su','referer':'https://hexa.su/','user-agent':UA},signal:AbortSignal.timeout(20000)});
  const cj=await ch.json().catch(e=>null);console.log('challenge',ch.status,JSON.stringify(cj).slice(0,150));
  if(!cj)return;
  const e=await (await fetch(`${API}/enc-hexa`,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({challenge_data:cj}),signal:AbortSignal.timeout(20000)})).json();
  console.log('enc-hexa',e.status,JSON.stringify(e.result||e.error).slice(0,150));
  if(e.status!==200)return;
  const rd=await fetch('https://cap.hexa.su/15d2cf0395/redeem',{method:'POST',headers:{'content-type':'application/json','User-Agent':UA,'Origin':'https://hexa.su','Referer':'https://hexa.su/'},body:JSON.stringify(e.result),signal:AbortSignal.timeout(20000)});
  const rj=await rd.json().catch(e=>null);console.log('redeem',rd.status,JSON.stringify(rj).slice(0,120));
  if(!rj||!rj.token)return;
  const key=require('crypto').randomBytes(32).toString('hex');
  const r=await fetch('https://theemoviedb.hexa.su/api/tmdb/movie/27205/images',{headers:{...H,'X-Cap-Token':rj.token,'X-Api-Key':key},signal:AbortSignal.timeout(25000)});
  const t=await r.text();console.log('images',r.status,t.length,t.slice(0,80));
  const d=await (await fetch(`${API}/dec-hexa`,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({text:t,key})})).json();
  console.log('dec',d.status,JSON.stringify(d.result).slice(0,900));
})().catch(e=>console.log('ERR',e.message));
