const crypto = require('crypto');
const CID = crypto.randomUUID();
const BH = {'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs = o => new URLSearchParams(o).toString();
(async () => {
  const tok = (await (await fetch('https://plex.tv/api/v2/users/anonymous', {method:'POST', headers:BH})).json()).authToken;
  const H = {...BH, 'X-Plex-Token': tok};
  const g = async (u) => { const r = await fetch(u, {headers:H}); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {} return {status:r.status, mc:(j && j.MediaContainer) || {}}; };
  const candidates = [
    'https://vod.provider.plex.tv/search?' + qs({query:'Inception'}),
    'https://vod.provider.plex.tv/library/search?' + qs({query:'Inception', includeMetadata:1, limit:20}),
    'https://vod.provider.plex.tv/hubs/search?' + qs({query:'Inception'}),
    'https://discover.provider.plex.tv/search?' + qs({query:'Inception'}),
  ];
  for (const u of candidates) {
    const r = await g(u);
    const n = (r.mc.SearchResults || []).reduce((a, s) => a + (s.SearchResult || []).length, 0) || (r.mc.Metadata || []).length;
    console.log(r.status, u, '-> n=' + n);
  }
})().catch(e => console.log('ERR', e.stack));
