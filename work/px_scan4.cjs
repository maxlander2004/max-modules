// Test discover-only search: resolution rate and exact-title ranking.
const crypto = require('crypto');
const CID = crypto.randomUUID();
const BH = {'Accept':'application/json','X-Plex-Client-Identifier':CID,'X-Plex-Product':'Plex Web','X-Plex-Version':'4.145.1','X-Plex-Platform':'Chrome','X-Plex-Platform-Version':'131.0','X-Plex-Device':'Linux','X-Plex-Device-Name':'Chrome','X-Plex-Language':'en'};
const qs = o => new URLSearchParams(o).toString();
(async () => {
  const tok = (await (await fetch('https://plex.tv/api/v2/users/anonymous', {method:'POST', headers:BH})).json()).authToken;
  const H = {...BH, 'X-Plex-Token': tok};
  const g = async (u) => { const r = await fetch(u, {headers:H}); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {} return {status:r.status, mc:(j && j.MediaContainer) || {}}; };
  const q = 'Breaking Bad';
  const s = await g('https://discover.provider.plex.tv/library/search?' + qs({query:q, searchTypes:'movies,tv', searchProviders:'discover', includeMetadata:1, limit:50}));
  const rows = []; for (const sr of (s.mc.SearchResults || [])) for (const r of (sr.SearchResult || [])) { const m = r && r.Metadata; if (m && m.ratingKey) rows.push(m); }
  console.log('discover-only count', rows.length);
  let ok = 0, no = 0;
  for (const m of rows) {
    const md = await g('https://vod.provider.plex.tv/library/metadata/' + m.ratingKey + '?includeMarkers=1');
    const resolves = md.status === 200 && (md.mc.Metadata || []).length > 0;
    if (resolves) ok++; else no++;
    if (m.title.toLowerCase().includes('breaking bad')) console.log('  BB entry:', m.title, m.year, 'rk', m.ratingKey, resolves ? 'RESOLVES' : 'NORESOLVE');
  }
  console.log('resolved', ok, 'of', rows.length, '| not resolved', no);
  // total unique titles for "the office" maybe show count
  const q2 = 'The Office';
  const s2 = await g('https://discover.provider.plex.tv/library/search?' + qs({query:q2, searchTypes:'movies,tv', searchProviders:'discover', includeMetadata:1, limit:50}));
  const rows2 = []; for (const sr of (s2.mc.SearchResults || [])) for (const r of (sr.SearchResult || [])) { const m = r && r.Metadata; if (m && m.ratingKey) rows2.push(m); }
  console.log(q2, 'discover count', rows2.length);
  for (const m of rows2) if (m.title.toLowerCase().includes('the office')) console.log('  office entry:', m.title, m.year, m.type, m.ratingKey);
})().catch(e => console.log('ERR', e.stack));
