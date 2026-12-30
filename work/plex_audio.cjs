const crypto=require('crypto');
const CID=crypto.randomUUID();
const BH={'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs=o=>new URLSearchParams(o).toString();
(async()=>{
  const tok=(await (await fetch('https://plex.tv/api/v2/users/anonymous',{method:'POST',headers:BH})).json()).authToken;
  const H={...BH,'X-Plex-Token':tok};
  const st=require('./collect/plex-movie.json');
  const sr=st.sources[0];
  const m=await (await fetch(sr.url,{headers:sr.headers})).text();
  console.log('master lines:');console.log(m.split('\n').filter(l=>l.startsWith('#EXT-X-MEDIA')||l.startsWith('#EXT-X-STREAM')||(l&&!l.startsWith('#'))).map(l=>l.slice(0,150)).join('\n'));
  const varUrl=m.split('\n').find((l,i,arr)=>l&&!l.startsWith('#')&&arr.slice(0,i).some(x=>x.startsWith('#EXT-X-STREAM')));
  // take first variant url after first stream-inf
  let vu=null;for(let i=0;i<m.split('\n').length;i++){const L=m.split('\n');if(L[i].startsWith('#EXT-X-STREAM-INF')){vu=L[i+1];break;}}
  const vt=await (await fetch(vu)).text();
  console.log('variant playlist (first 500):',vt.slice(0,500).replace(/\n/g,' | '));
  const audio=m.split('\n').find(l=>l.startsWith('#EXT-X-MEDIA:TYPE=AUDIO'));
  const au=(audio.match(/URI="([^"]+)"/)||[])[1];
  if(au){const at=await (await fetch(au)).text();console.log('audio playlist (first 300):',at.slice(0,300).replace(/\n/g,' | '));}
})().catch(e=>console.log('ERR',e.message));
