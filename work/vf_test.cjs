const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const API='https://enc-dec.app/api';
const host=process.argv[2]||'https://vidfast.vc';
const H={'User-Agent':UA,'Referer':host+'/','X-Requested-With':'XMLHttpRequest'};
const J=async(u,o)=>{const r=await fetch(u,{...o,signal:AbortSignal.timeout(30000)});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch(e){}return {status:r.status,t,j}};
(async()=>{
  const page=await fetch(`${host}/movie/27205/`,{headers:{'User-Agent':UA,'Referer':host+'/'}});const html=await page.text();
  console.log('page',page.status,'len',html.length);
  const m=html.match(/\\"(?:en|token)\\":\\"(.*?)\\"/);
  console.log('en match',m&&m[1]&&m[1].slice(0,60));
  if(!m){console.log(html.slice(0,300));return;}
  const s1=await J(`${API}/enc-${host.includes('vidfast')?'vidfast':'vidup'}?text=${m[1]}&stage=1`);
  console.log('stage1',s1.status,JSON.stringify(s1.j).slice(0,200));if(!s1.j||s1.j.status!==200)return;
  H['X-CSRF-Token']=s1.j.result?s1.j.result.token:s1.j.token;
  const parts=s1.j.result||s1.j;
  const r1=await fetch(parts.stage1,{method:'POST',headers:H,signal:AbortSignal.timeout(30000)});const t1=await r1.text();console.log('stage1 resp',r1.status,t1.length,t1.slice(0,60));
  const s2=await J(`${API}/enc-${host.includes('vidfast')?'vidfast':'vidup'}?text=${t1}&stage=2`);
  console.log('stage2',s2.status,JSON.stringify(s2.j).slice(0,400));if(!s2.j||s2.j.status!==200)return;
  const p2=s2.j.result||s2.j;H['X-CSRF-Token']=p2.token;
  const r2=await fetch(p2.servers,{method:'POST',headers:H,signal:AbortSignal.timeout(30000)});const t2=await r2.text();console.log('servers enc',r2.status,t2.length);
  const d2=await J(`${API}/dec-${host.includes('vidfast')?'vidfast':'vidup'}`,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({text:t2})});
  console.log('servers dec',d2.status,JSON.stringify(d2.j&&d2.j.result).slice(0,500));
  const servers=d2.j&&d2.j.result;if(Array.isArray(servers)){
    for(const sv of servers.slice(0,3)){
      const rr=await fetch(`${p2.stream}/${sv.data}`,{method:'POST',headers:H,signal:AbortSignal.timeout(30000)});const tt=await rr.text();
      const dd=await J(`${API}/dec-${host.includes('vidfast')?'vidfast':'vidup'}`,{method:'POST',headers:{'content-type':'application/json','User-Agent':UA},body:JSON.stringify({text:tt})});
      console.log('stream',JSON.stringify(sv).slice(0,80),'->',dd.status,JSON.stringify(dd.j&&dd.j.result).slice(0,400));
    }
  }
})().catch(e=>console.log('ERR',e.message));
