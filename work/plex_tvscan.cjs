const crypto=require('crypto');
const CID=crypto.randomUUID();
const BH={'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs=o=>new URLSearchParams(o).toString();
(async()=>{
  const tok=(await (await fetch('https://plex.tv/api/v2/users/anonymous',{method:'POST',headers:BH})).json()).authToken;
  const H={...BH,'X-Plex-Token':tok};
  const g=async(u)=>{const r=await fetch(u,{headers:H});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch(e){};return {status:r.status,j,t};};
  const tv=await g('https://vod.provider.plex.tv/library/sections?'+qs({}));console.log('sections',tv.status,tv.t.slice(0,300));
  const secs=(tv.j&&tv.j.MediaContainer&&tv.j.MediaContainer.Directory)||[];console.log('dirs',secs.map(s=>s.key+':'+s.title+':'+s.type).join(' | '));
  // use hubs of shows: /hubs/sections/tv/... find
  const h=await g('https://vod.provider.plex.tv/hubs');const hubs=h.j.MediaContainer.Hub||[];
  let shows=[];const hubKeys=hubs.filter(x=>/show|tv|series|binge/i.test(x.key)).map(x=>x.key);console.log('show-ish hubs',hubKeys.join(' '));
  for(const k of hubKeys){const r=await g('https://vod.provider.plex.tv'+k+'?'+qs({'X-Plex-Container-Start':0,'X-Plex-Container-Size':25}));const ms=(r.j&&r.j.MediaContainer&&r.j.MediaContainer.Metadata)||[];for(const m of ms)if(m.type==='show'&&!shows.find(s=>s.ratingKey===m.ratingKey))shows.push(m);}
  console.log('shows',shows.length,shows.slice(0,12).map(s=>s.title).join(' | '));
  let found=0,checked=0;
  for(const s of shows){
    if(found>=3||checked>=16)break;
    const ch=await g(`https://vod.provider.plex.tv/library/metadata/${s.ratingKey}/children`);const seas=(ch.j&&ch.j.MediaContainer&&ch.j.MediaContainer.Metadata)||[];const se=seas.filter(x=>x.type==='season')[0];if(!se)continue;
    const ep=await g(`https://vod.provider.plex.tv/library/metadata/${se.ratingKey}/children`);const eps=(ep.j&&ep.j.MediaContainer&&ep.j.MediaContainer.Metadata)||[];const e=eps[0];if(!e)continue;
    checked++;
    const md=await g(`https://vod.provider.plex.tv/library/metadata/${e.ratingKey}?includeMarkers=1`);const it=(md.j.MediaContainer.Metadata||[])[0];if(!it)continue;
    const media=(it.Media||[]);const clear=media.find(m=>!m.drm&&m.protocol==='hls');
    console.log((clear?'CLEAR ':'drm   ')+s.title+' S'+e.parentIndex+'E'+e.index+' '+JSON.stringify(e.title)+' '+media.map(m=>m.protocol+':'+m.drm+':'+m.videoResolution).join(',')+' rk='+e.ratingKey);
    if(clear){found++;const u='https://vod.provider.plex.tv'+clear.Part[0].key;const m=await fetch(u,{headers:H});const t=await m.text();console.log('   manifest',m.status,t.split('\n').filter(l=>l.startsWith('#EXT-X-STREAM')).map(l=>l.match(/BANDWIDTH=(\d+).*RESOLUTION=([\dx]+)/)).filter(Boolean).map(x=>x[2]+'@'+(x[1]/1000|0)+'k').join(' '),t.split('\n').filter(l=>l.startsWith('#EXT-X-STREAM')).length,'variants');}
  }
  console.log('checked',checked,'found',found);
})().catch(e=>console.log('ERR',e.stack));
