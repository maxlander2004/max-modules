const crypto=require('crypto');
const CID=crypto.randomUUID();
const BH={'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs=o=>new URLSearchParams(o).toString();
(async()=>{
  const tok=(await (await fetch('https://plex.tv/api/v2/users/anonymous',{method:'POST',headers:BH})).json()).authToken;
  const H={...BH,'X-Plex-Token':tok};
  const g=async(u)=>{const r=await fetch(u,{headers:H});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch(e){};return {status:r.status,j,t};};
  const hubs=await g('https://vod.provider.plex.tv/hubs');console.log('hubs',hubs.status,(hubs.j.MediaContainer.Hub||[]).map(h=>h.title+' ['+h.key+']').slice(0,14).join(' | '));
  const lst=await g('https://vod.provider.plex.tv/library/sections/movies/all?'+qs({availabilityType:'free','X-Plex-Container-Start':0,'X-Plex-Container-Size':25}));
  console.log('movies list',lst.status,(lst.j.MediaContainer.Metadata||[]).length,'total',lst.j.MediaContainer.totalSize);
  const m0=(lst.j.MediaContainer.Metadata||[])[0];console.log('first',m0.title,m0.year,m0.ratingKey,JSON.stringify(Object.keys(m0)).slice(0,300));
  // inspect metadata with Media
  let tested=0;
  for(const m of (lst.j.MediaContainer.Metadata||[]).slice(0,25)){
    const md=await g(`https://vod.provider.plex.tv/library/metadata/${m.ratingKey}?includeMarkers=1`);
    const it=(md.j.MediaContainer.Metadata||[])[0]; if(!it)continue;
    const medias=it.Media||[]; if(!medias.length)continue;
    const clear=medias.find(x=>!x.drm&&x.protocol==='hls');
    console.log(`- ${it.title} (${it.year}) type=${it.type} media=${medias.map(x=>x.protocol+':drm='+x.drm+':res='+x.videoResolution+':bitrate='+x.bitrate).join(',')}`);
    if(clear&&tested<2){
      tested++;
      const part=(clear.Part||[])[0];const url='https://vod.provider.plex.tv'+part.key;
      const mr=await fetch(url,{headers:H});const txt=await mr.text();console.log('  manifest',mr.status,txt.replace(/\n/g,'\n    ').slice(0,700));
      const segs=[...txt.matchAll(/URI="([^"]+)"/g)].map(x=>x[1]).filter(u=>/\.m3u8|\.mp4|\.ts|\.m4s|\/segment/i.test(u));console.log('  uris',segs.slice(0,2).map(u=>u.slice(0,130)));
    }
  }
})().catch(e=>console.log('ERR',e.stack));
