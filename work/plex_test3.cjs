const crypto=require('crypto');
const CID=crypto.randomUUID();
const BH={'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs=o=>new URLSearchParams(o).toString();
(async()=>{
  const tok=(await (await fetch('https://plex.tv/api/v2/users/anonymous',{method:'POST',headers:BH})).json()).authToken;
  const H={...BH,'X-Plex-Token':tok};
  const g=async(u,h)=>{const r=await fetch(u,{headers:h||H});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch(e){};return {status:r.status,j,t};};
  const lst=await g('https://vod.provider.plex.tv/library/sections/movies/all?'+qs({availabilityType:'free','X-Plex-Container-Start':0,'X-Plex-Container-Size':5,sort:'addedAt:desc'}));
  let shown=0;
  for(const m of lst.j.MediaContainer.Metadata){
    const md=await g(`https://vod.provider.plex.tv/library/metadata/${m.ratingKey}?includeMarkers=1`);
    const it=md.j.MediaContainer.Metadata[0]; const clear=(it.Media||[]).find(x=>!x.drm&&x.protocol==='hls'); if(!clear)continue;
    const url='https://vod.provider.plex.tv'+clear.Part[0].key;
    const mr=await fetch(url,{headers:H});const txt=await mr.text();
    console.log('=== '+it.title,'| manifest',mr.status,'| bytes',txt.length);console.log(txt.split('\n').filter(l=>l.startsWith('#EXT-X-STREAM')||l.startsWith('#EXT-X-MEDIA')&&/AUDIO/.test(l)||(l&&!l.startsWith('#'))).join('\n'));
    if(shown++>=1)break;
    // probe variant + segment without token
    const infos=txt.split('\n');let firstVar=null;
    for(let i=0;i<infos.length;i++){ if(infos[i].startsWith('#EXT-X-STREAM-INF')&&infos[i+1]&&!infos[i+1].startsWith('#')){firstVar=infos[i+1];console.log('  stream-inf:',infos[i]);break;} }
    if(firstVar){const vu=new URL(firstVar,url).toString();const vr=await fetch(vu,{headers:H});const vt=await vr.text();console.log('  variant',vr.status,'no-hdr',(await fetch(vu)).status,vt.split('\n').slice(0,8).join(' | ').slice(0,300));
      const seg=vt.split('\n').find(l=>l&&!l.startsWith('#')); const su=new URL(seg,vu).toString();
      const sr=await fetch(su,{headers:{Range:'bytes=0-1023'}});console.log('  seg (no token)',sr.status,sr.headers.get('content-range'),sr.headers.get('content-type'),'len',(await sr.arrayBuffer()).byteLength,su.slice(0,120));
    }
  }
  // TV: hub binge-worthy-shows
  const hub=await g('https://vod.provider.plex.tv/hubs/sections/movies/binge-worthy-shows?'+qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':10}));
  const shows=(hub.j.MediaContainer.Metadata||[]); console.log('hub shows',shows.map(s=>s.type+':'+s.title+' ['+s.ratingKey+']').join(' | '));
  const show=shows.find(s=>s.type==='show')||shows[0];
  if(show){
    const ch=await g(`https://vod.provider.plex.tv/library/metadata/${show.ratingKey}/children`);console.log('show',show.title,'children',(ch.j.MediaContainer.Metadata||[]).map(x=>x.type+':'+x.title+' idx='+x.index+' n='+(x.leafCount||x.childrenCount)+' key='+x.ratingKey).join(' | ').slice(0,400));
    const season=(ch.j.MediaContainer.Metadata||[]).find(x=>x.type==='season');
    if(season){const ep=await g(`https://vod.provider.plex.tv/library/metadata/${season.ratingKey}/children`);const eps=(ep.j.MediaContainer.Metadata||[]);console.log(' season',season.title,'eps',eps.length,eps.slice(0,3).map(e=>`${e.index}:${e.title} [${e.ratingKey}]`).join(' | '));}
  }
})().catch(e=>console.log('ERR',e.stack));
