const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const fs=require('fs');
const M='https://nc-cf.tubi.video/44c29b88-b42b-4e6c-9d39-4db127d3b48f/521uhk2olf.m3u8?token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJjZG5fcHJlZml4IjoiaHR0cHM6Ly9uYy1jZi50dWJpLnZpZGVvIiwiZXhwIjoxNzk4OTIwMDAwLCJtZWRpYV9zaWciOjk1NTA2MDV9.D0eiv1T7o_4KtYh9EjkB3enbVIsYQ7Ive2d9do-bGE0';
(async()=>{
  const r=await fetch(M,{headers:{'User-Agent':UA,'Referer':'https://tubitv.com/'}});
  console.log('master status',r.status,[...r.headers].filter(([k])=>/content|type|cache/.test(k)));
  const t=await r.text();fs.writeFileSync('work/tb_master.m3u8',t);
  console.log('len',t.length,'lines',t.split('\n').length);
  const infos=[...t.matchAll(/#EXT-X-STREAM-INF:([^\n]+)\n([^\n#]+)/g)].map(m=>({inf:m[1],uri:m[2]}));
  const by={};for(const i of infos){const res=(i.inf.match(/RESOLUTION=(\d+x\d+)/)||[])[1];const bw=(i.inf.match(/[,:]BANDWIDTH=(\d+)/)||[])[1];const key=res+'@'+bw;if(!by[key])by[key]=i.uri;}
  console.log('unique variants',Object.keys(by).length);for(const k of Object.keys(by).slice(0,15))console.log(' ',k,by[k].slice(0,40));
  const first=Object.values(by)[0];const vu=new URL(first,M).toString();
  const vr=await fetch(vu,{headers:{'User-Agent':UA,'Referer':'https://tubitv.com/'}});const vt=await vr.text();
  console.log('variant',vr.status,'len',vt.length,vt.split('\n').slice(0,8).join(' | ').slice(0,300));
  const seg=vt.split('\n').find(l=>l&&!l.startsWith('#'));
  if(seg){const su=new URL(seg,vu).toString();const sr=await fetch(su,{headers:{'User-Agent':UA,'Referer':'https://tubitv.com/','Range':'bytes=0-1023'}});const b=Buffer.from(await sr.arrayBuffer());
    console.log('seg',sr.status,'CR',sr.headers.get('content-range'),'AR',sr.headers.get('accept-ranges'),'ct',sr.headers.get('content-type'),'bytes',b.subarray(0,8).toString('hex'));}
})().catch(e=>console.log('ERR',e.message));
