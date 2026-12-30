const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 OPR/129.0.0.0 (Edition std-2)';
const API='https://enc-dec.app/api';
const H={'User-Agent':UA,'Referer':'https://hexa.su/','Accept':'text/plain','X-Fingerprint-Lite':'e9136c41504646444'};
async function txt(u,o){const r=await fetch(u,{...o,signal:AbortSignal.timeout(30000)});return {status:r.status,t:await r.text()}}
async function jpost(u,body,headers){for(let i=0;i<4;i++){try{const r=await txt(u,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA,...headers},body:JSON.stringify(body)});if(r.status===200&&r.t.startsWith('{'))return {status:200,j:JSON.parse(r.t)};if(i===3)return {status:r.status,t:r.t.slice(0,120)};}catch(e){if(i===3)return {status:0,t:e.message}}await new Promise(r=>setTimeout(r,3000));}}
(async()=>{
  const ch=await txt('https://cap.hexa.su/15d2cf0395/challenge',{method:'POST',headers:{'accept-language':'en-US,en;q=0.9','origin':'https://hexa.su','referer':'https://hexa.su/','user-agent':UA}});
  console.log('challenge',ch.status,ch.t.slice(0,60));if(ch.status!==200)return;
  const e=await jpost(`${API}/enc-hexa`,{challenge_data:JSON.parse(ch.t)});console.log('enc',e.status);
  if(e.status!==200)return;
  const rd=await txt('https://cap.hexa.su/15d2cf0395/redeem',{method:'POST',headers:{'content-type':'application/json','User-Agent':UA,'Origin':'https://hexa.su','Referer':'https://hexa.su/'},body:JSON.stringify(e.j.result)});
  console.log('redeem',rd.status,rd.t.slice(0,80));if(rd.status!==200)return;
  const rj=JSON.parse(rd.t);const key=require('crypto').randomBytes(32).toString('hex');
  const r=await txt('https://theemoviedb.hexa.su/api/tmdb/movie/27205/images',{headers:{...H,'X-Cap-Token':rj.token,'X-Api-Key':key}});console.log('images',r.status,r.t.length);
  const d=await jpost(`${API}/dec-hexa`,{text:r.t,key});console.log('dec',d.status,d.j?JSON.stringify(d.j.result).slice(0,800):d.t);
})();
