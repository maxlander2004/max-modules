const crypto=require('crypto');
const CID=crypto.randomUUID();
const BH={'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs=o=>new URLSearchParams(o).toString();
(async()=>{
  const r=await fetch('https://plex.tv/api/v2/users/anonymous',{method:'POST',headers:BH});
  const j=await r.json().catch(e=>null); const tok=j&&j.authToken; console.log('anon',r.status,tok?tok.slice(0,8)+'…':'none',j&&Object.keys(j||{}));
  const H={...BH,'X-Plex-Token':tok};
  const s=await fetch('https://discover.provider.plex.tv/library/search?'+qs({query:'inception',searchTypes:'movies,tv',searchProviders:'discover,plexAVOD',includeMetadata:1,limit:20}),{headers:H});
  const sj=await s.json(); const secs=(sj.MediaContainer.SearchResults||[]); console.log('search',s.status,secs.map(x=>x.id+':'+(x.SearchResult||[]).length));
  let metas=[];for(const sec of secs)for(const it of sec.SearchResult||[]){if(it.Metadata)metas.push(it.Metadata);}
  console.log('first',metas.slice(0,6).map(m=>`${m.type}:${m.title} (${m.year}) key=${m.ratingKey} avod=${JSON.stringify((m.availability||{}).type)}`).join('\n  '));
  const pick=metas.find(m=>/inception/i.test(m.title))||metas[0];
  if(!pick){console.log('no met');return;}
  const md=await (await fetch(`https://vod.provider.plex.tv/library/metadata/${pick.ratingKey}?includeMarkers=1`,{headers:H})).json();
  const item=md.MediaContainer.Metadata[0];
  console.log('meta',item.title,item.type,'medias:',(item.Media||[]).map(m=>`${m.protocol} drm=${m.drm} v=${m.videoResolution||''} key=${(m.Part||[])[0]&&m.Part[0].key}`).join(' | '));
  for(const m of (item.Media||[])){
    const part=(m.Part||[])[0]; if(!part)continue;
    const url=part.key.startsWith('http')?part.key:'https://vod.provider.plex.tv'+part.key;
    const mr=await fetch(url,{headers:H}); console.log(' manifest',m.protocol,'drm',m.drm,mr.status,mr.headers.get('content-type')); const txt=await mr.text();
    if(mr.status!==200){console.log('  body',txt.slice(0,150));continue;}
    console.log('  '+txt.replace(/\n/g,'\n  ').slice(0,900));
    const segs=[...txt.matchAll(/URI="([^"]+)"/g)].map(x=>x[1]).slice(0,3);
    for(const u of segs.slice(0,1)){try{const sr=await fetch(u,{headers:{Range:'bytes=0-1023'}});console.log('  sub-fetch',sr.status,sr.headers.get('content-range'),u.slice(0,90));}catch(e){console.log('  sub-err',e.message)}}
  }
})().catch(e=>console.log('ERR',e.message));
