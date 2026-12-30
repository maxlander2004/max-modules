const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 OPR/129.0.0.0 (Edition std-2)';
const API='https://enc-dec.app/api';
const H={'User-Agent':UA,'Referer':'https://hexa.su/','Accept':'text/plain','X-Fingerprint-Lite':'e9136c41504646444'};
async function txt(u,o){const r=await fetch(u,{...o,signal:AbortSignal.timeout(30000)});return {status:r.status,t:await r.text()}}
(async()=>{
  const ch=await (await fetch('https://cap.hexa.su/15d2cf0395/challenge',{method:'POST',headers:{'accept-language':'en-US,en;q=0.9','origin':'https://hexa.su','referer':'https://hexa.su/','user-agent':UA}})).json();
  const e=await (await fetch(`${API}/enc-hexa`,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({challenge_data:ch})})).json();
  const rd=await (await fetch('https://cap.hexa.su/15d2cf0395/redeem',{method:'POST',headers:{'content-type':'application/json','User-Agent':UA,'Origin':'https://hexa.su','Referer':'https://hexa.su/'},body:JSON.stringify(e.result)})).json();
  console.log('redeem exp',rd.expires,new Date(rd.expires).toISOString());
  const key=require('crypto').randomBytes(32).toString('hex');
  const r=await txt('https://theemoviedb.hexa.su/api/tmdb/movie/27205/images',{headers:{...H,'X-Cap-Token':rd.token,'X-Api-Key':key}});
  console.log('images',r.status,r.t.length);
  for(let i=0;i<5;i++){
    try{const dr=await fetch(`${API}/dec-hexa`,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({text:r.t,key}),signal:AbortSignal.timeout(30000)});const dt=await dr.text();console.log('dec try',i,dr.status,dt.slice(0,500));if(dr.status===200)break;}catch(er){console.log('dec err',er.message)}
    await new Promise(x=>setTimeout(x,3000));
  }
})();
