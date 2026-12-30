const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 OPR/129.0.0.0 (Edition std-2)';
const API='https://enc-dec.app/api';
const H={'User-Agent':UA,'Referer':'https://hexa.su/','Accept':'text/plain','X-Fingerprint-Lite':'e9136c41504646444'};
const fs=require('fs');
async function txt(u,o){const r=await fetch(u,{...o,signal:AbortSignal.timeout(30000)});return {status:r.status,t:await r.text()}}
async function jpost(u,body,headers){for(let i=0;i<4;i++){try{const r=await txt(u,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA,...headers},body:JSON.stringify(body)});if(r.status===200&&r.t.startsWith('{'))return {status:200,j:JSON.parse(r.t)};if(i===3)return {status:r.status,t:r.t.slice(0,120)};}catch(e){if(i===3)return {status:0,t:e.message}}await new Promise(r=>setTimeout(r,3000));}}
(async()=>{
  const ch=JSON.parse((await txt('https://cap.hexa.su/15d2cf0395/challenge',{method:'POST',headers:{'accept-language':'en-US,en;q=0.9','origin':'https://hexa.su','referer':'https://hexa.su/','user-agent':UA}})).t);
  const e=await jpost(`${API}/enc-hexa`,{challenge_data:ch});
  const rd=JSON.parse((await txt('https://cap.hexa.su/15d2cf0395/redeem',{method:'POST',headers:{'content-type':'application/json','User-Agent':UA,'Origin':'https://hexa.su','Referer':'https://hexa.su/'},body:JSON.stringify(e.j.result)})).t);
  console.log('token expires',new Date(rd.expires).toISOString());
  const key=require('crypto').randomBytes(32).toString('hex');
  const r=await txt('https://theemoviedb.hexa.su/api/tmdb/movie/27205/images',{headers:{...H,'X-Cap-Token':rd.token,'X-Api-Key':key}});
  const d=await jpost(`${API}/dec-hexa`,{text:r.t,key});
  fs.writeFileSync('work/hexa_movie.json',JSON.stringify(d.j,null,1));
  console.log('result keys',Object.keys(d.j.result||{}));
  const srcs=(d.j.result&&d.j.result.sources)||[];
  console.log('sources',srcs.map(s=>s.server+' '+(s.url||'').slice(0,60)));
  if(d.j.result&&d.j.result.subtitles)console.log('subs',d.j.result.subtitles.length);
  for(const s of srcs.slice(0,4)){
    try{const pr=await txt(s.url,{headers:{'User-Agent':UA,'Referer':'https://hexa.su/'}});const t=pr.t;
      console.log('==',s.server,pr.status,'len',t.length,'head',t.slice(0,120).replace(/\n/g,' | '));
      const res=[...t.matchAll(/RESOLUTION=(\d+x\d+)/g)].map(x=>x[1]);const bw=[...t.matchAll(/BANDWIDTH=(\d+)/g)].map(x=>x[1]);console.log('   variants',res,'bw',bw.slice(0,8));
    }catch(er){console.log('==',s.server,'ERR',er.message)}
  }
})();
