const crypto=require('crypto');
const CID=crypto.randomUUID();
const BH={'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs=o=>new URLSearchParams(o).toString();
(async()=>{
  const tok=(await (await fetch('https://plex.tv/api/v2/users/anonymous',{method:'POST',headers:BH})).json()).authToken;
  const H={...BH,'X-Plex-Token':tok};
  const g=async(u,h)=>{const r=await fetch(u,{headers:h||H});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch(e){};return {status:r.status,j,t};};
  const meds=async(rk)=>{const md=await g(`https://vod.provider.plex.tv/library/metadata/${rk}?includeMarkers=1`);const it=(md.j.MediaContainer.Metadata||[])[0];return it;};
  // TV episode
  const ep=await meds('5d9c0aad08fddd001f2b8fde'); // Halt and Catch Fire S1E1
  console.log('EP',ep.title,'type',ep.type,'show',ep.grandparentTitle,'S',ep.parentIndex,'E',ep.index,'summary:',(ep.summary||'').slice(0,60));
  console.log('  media:',(ep.Media||[]).map(m=>`${m.protocol}:drm=${m.drm}:res=${m.videoResolution}:key=${(m.Part||[])[0]&&m.Part[0].key}`).join(' | '));
  const clr=(ep.Media||[]).find(m=>!m.drm&&m.protocol==='hls');
  if(clr){const u='https://vod.provider.plex.tv'+clr.Part[0].key;const m=await fetch(u,{headers:H});const t=await m.text();console.log('  manifest',m.status,'streams:',t.split('\n').filter(l=>l.startsWith('#EXT-X-STREAM')||l.startsWith('#EXT-X-MEDIA:TYPE=AUDIO')).join('\n   ').slice(0,900));
    const segs=[...t.matchAll(/(https?:[^\s"]+\.m3u8)/g)].map(x=>x[1]);}
  // TV show seasons for Hannibal
  const hann=(await g('https://discover.provider.plex.tv/library/search?'+qs({query:'halt and catch fire',searchTypes:'tv',searchProviders:'plexAVOD',includeMetadata:1,limit:5}))).j;
  for(const sec of hann.MediaContainer.SearchResults||[]){for(const r of sec.SearchResult||[]){const m=r.Metadata;if(m)console.log('search tv:',m.type,m.title,m.year,'rk='+m.ratingKey,'keys:',Object.keys(m).join(','));}}
  // hub metadata fields
  const hub=await g('https://vod.provider.plex.tv/hubs/sections/movies/trending?'+qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':3}));
  const hm=hub.j.MediaContainer.Metadata||[];console.log('hub trending n',hub.j.MediaContainer.totalSize,'first keys:',Object.keys(hm[0]||{}).join(','));console.log('hub item sample:',JSON.stringify(hm[0]).slice(0,500));
  // find clear movie with 1080p among first 60 of popular listing
  const pop=await g('https://vod.provider.plex.tv/hubs/sections/movies/trending?'+qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':40}));
  let hi=null;
  for(const m of (pop.j.MediaContainer.Metadata||[]).slice(0,25)){const it=await meds(m.ratingKey);if(!it)continue;const c=(it.Media||[]).filter(x=>!x.drm&&x.protocol==='hls').map(x=>x.videoResolution);if(c.length&&Math.max(...c.map(Number))>=1080){hi={t:it.title,rk:it.ratingKey,res:c};break;}}
  console.log('1080p clear candidate:',JSON.stringify(hi));
  if(hi){const it=await meds(hi.rk);const c=(it.Media||[]).find(x=>!x.drm&&x.protocol==='hls');const u='https://vod.provider.plex.tv'+c.Part[0].key;const t=await (await fetch(u,{headers:H})).text();console.log(' 1080p manifest variants:',t.split('\n').filter(l=>l.startsWith('#EXT-X-STREAM')).join(' || ').slice(0,700));}
})().catch(e=>console.log('ERR',e.stack));
