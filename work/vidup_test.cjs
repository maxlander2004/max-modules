const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const API='https://enc-dec.app/api';
const host=process.argv[2]||'https://vidup.to';const tag=host.includes('vidfast')?'vidfast':'vidup';
const H={'User-Agent':UA,'Referer':host+'/','X-Requested-With':'XMLHttpRequest'};
async function txt(u,o){const r=await fetch(u,{...o,signal:AbortSignal.timeout(60000)});return {status:r.status,t:await r.text()}}
async function js(u,o){const x=await txt(u,o);try{return {status:x.status,j:JSON.parse(x.t)}}catch(e){return {status:x.status,t:x.t}}}
(async()=>{
  const page=await txt(`${host}/movie/27205/`,{headers:{'User-Agent':UA,'Referer':host+'/'}});
  const m=page.t.match(/\\"(?:en|token)\\":\\"(.*?)\\"/);
  console.log('page',page.status,'en',m&&m[1].slice(0,30));
  if(!m)return;
  const s1=await js(`${API}/enc-${tag}?text=${m[1]}&stage=1`);console.log('s1',s1.status,JSON.stringify(s1.j||s1.t).slice(0,180));
  if(!s1.j||s1.j.status!==200)return;
  const p1=s1.j.result||s1.j;H['X-CSRF-Token']=p1.token;
  const r1=await txt(p1.stage1,{method:'POST',headers:H});console.log('stage1 POST',r1.status,r1.t.length,r1.t.slice(0,80));
  let body=r1.t;
  if(r1.status!==200||body.length<20){const g=await txt(p1.stage1,{method:'GET',headers:H});console.log('stage1 GET',g.status,g.t.length,g.t.slice(0,80));body=g.t;}
  if(body.length<20)return;
  const s2=await js(`${API}/enc-${tag}?text=${body}&stage=2`);console.log('s2',s2.status,JSON.stringify(s2.j||s2.t).slice(0,300));
})();
